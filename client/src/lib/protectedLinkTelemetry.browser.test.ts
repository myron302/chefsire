/**
 * Regression using the lockfile's actual Sentry SDK and exact app init
 * stanza. No app/user/provider connection: Playwright intercepts all
 * fixture and envelope requests. The unmitigated baseline was verified
 * in CI-only #2032, including the raw marker in every error envelope.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";

test("CHE-6 actual SDK keeps ordinary telemetry and drops protected-link envelopes", { timeout: 120_000 }, async () => {
  const root = process.cwd();
  const source = await readFile(path.join(root, "client/src/main.tsx"), "utf8");
  const start = source.indexOf("if (SENTRY_DSN) {");
  const stop = source.indexOf("\n  });\n}", start);
  assert.ok(start >= 0 && stop > start, "extract the exact existing Sentry initialization");
  const initialization = source.slice(start, stop + "\n  });\n}".length);
  assert.match(initialization, /Sentry\.init\(/);
  assert.match(initialization, /Sentry\.browserTracingIntegration\(\)/);
  const out = await build({
    stdin: {
      resolveDir: root,
      sourcefile: "che6-sentry-fixture.ts",
      loader: "ts",
      contents: [
        'import * as Sentry from "@sentry/react";',
        'import { isChunkLoadError } from "./client/src/lib/chunkLoadError";',
        'import { suppressProtectedLinkTelemetry } from "./client/src/lib/protectedLinkTelemetry";',
        'const SENTRY_DSN = "https://syntheticpublic@che6-telemetry.invalid/1";',
        initialization,
        `window.__che6Probe = async (navigate) => {
          const original = window.location.href;
          if (navigate) {
            history.pushState({}, "", "/recipes");
            Sentry.addBreadcrumb({ category: "navigation", data: { from: original, to: "/recipes" } });
          }
          Sentry.captureException(new Error("CHE6_SYNTHETIC_EXCEPTION"));
          // Synthetic transaction shape, real SDK transport. Not a claim
          // about probabilistic browser tracing sampling.
          const transport = Sentry.getClient()?.getTransport();
          if (!transport) throw new Error("No Sentry transport");
          await transport.send([{}, [[{ type: "transaction" }, {
            type: "transaction", transaction: "CHE6_SYNTHETIC_TRACE",
            spans: [{ data: { "url.full": original } }]
          }]]]);
          return await Sentry.flush(5000);
        };`,
      ].join("\n"),
    },
    bundle: true, write: false, platform: "browser", format: "iife",
    define: { "import.meta.env.MODE": '"production"', "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  assert.equal(out.outputFiles.length, 1);
  const js = out.outputFiles[0].text;
  const browser = await chromium.launch({ headless: true });
  const fixtures = [
    { name: "ordinary", url: "/recipes", marker: "/recipes", navigate: false },
    { name: "ordinary-gift-list", url: "/drinks/gifts", marker: "/drinks/gifts", navigate: false },
    { name: "gift-claim-path", url: "/drinks/gifts/CHE6_SYNTHETIC_GIFT_LINK", marker: "CHE6_SYNTHETIC_GIFT_LINK", navigate: false },
    { name: "gift-after-navigation", url: "/drinks/gifts/CHE6_SYNTHETIC_GIFT_NAV", marker: "CHE6_SYNTHETIC_GIFT_NAV", navigate: true },
    { name: "cook-unlisted-path", url: "/cook-together/CHE6_SYNTHETIC_COOK_LINK", marker: "CHE6_SYNTHETIC_COOK_LINK", navigate: false },
    { name: "cook-after-navigation", url: "/cook-together/CHE6_SYNTHETIC_NAV_LINK", marker: "CHE6_SYNTHETIC_NAV_LINK", navigate: true },
    { name: "shared-week-path", url: "/meal-planner/shared/CHE6_SYNTHETIC_WEEK_LINK", marker: "CHE6_SYNTHETIC_WEEK_LINK", navigate: false },
    { name: "vendor-claim-query", url: "/services/vendor-claim?token=CHE6_SYNTHETIC_CLAIM_LINK", marker: "CHE6_SYNTHETIC_CLAIM_LINK", navigate: false },
  ];
  try {
    for (const fixture of fixtures) {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const envelopes: string[] = [];
      const blocked: string[] = [];
      try {
        await context.route("**/*", async route => {
          const req = route.request();
          const u = new URL(req.url());
          if (u.origin === "http://che6-app.invalid" && req.method() === "GET") {
            if (u.pathname === "/favicon.ico") return route.fulfill({ status: 204, body: "" });
            if (u.pathname === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: js });
            if (u.pathname === new URL(fixture.url, u.origin).pathname) return route.fulfill({
              contentType: "text/html",
              body: '<!doctype html><html><head><meta charset="utf-8"></head><body><script src="/fixture.js"></script></body></html>',
            });
          }
          if (u.origin === "https://che6-telemetry.invalid" && u.pathname === "/api/1/envelope/") {
            const headers = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "*" };
            if (req.method() === "POST") {
              envelopes.push(req.postDataBuffer()?.toString("utf8") ?? "");
              return route.fulfill({ status: 200, headers, contentType: "application/json", body: "{}" });
            }
            if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers, body: "" });
          }
          // No outbound network, no actual application host, no external provider.
          blocked.push(u.origin + u.pathname);
          return route.abort();
        });
        const page = await context.newPage();
        await page.goto("http://che6-app.invalid" + fixture.url, { waitUntil: "load" });
        await page.waitForFunction(() => typeof (window as any).__che6Probe === "function");
        const flushed = await page.evaluate(navigate => (window as any).__che6Probe(navigate), fixture.navigate);
        assert.equal(flushed, true, fixture.name + ": SDK flush completed");
        const event = envelopes.find(e => e.includes("CHE6_SYNTHETIC_EXCEPTION"));
        const trace = envelopes.find(e => e.includes("CHE6_SYNTHETIC_TRACE"));
        const raw = envelopes.some(e => e.includes(fixture.marker));
        assert.equal(blocked.length, 0, fixture.name + ": no attempted non-fixture requests");
        if (fixture.name === "ordinary" || fixture.name === "ordinary-gift-list") {
          assert.ok(event && event.includes(fixture.marker), "ordinary exception and URL still delivered");
          assert.ok(trace && trace.includes(fixture.marker), "ordinary synthetic transaction still delivered");
        } else {
          assert.equal(raw, false, fixture.name + ": raw protected marker must not reach the transport endpoint");
          assert.equal(event, undefined, fixture.name + ": protected exception envelope dropped");
          assert.equal(trace, undefined, fixture.name + ": protected transaction envelope dropped");
        }
        console.log("CHE6 SENTRY PROTECTED " + fixture.name + " error=" + Boolean(event) + " trace=" + Boolean(trace) + " raw-marker=" + raw);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
});