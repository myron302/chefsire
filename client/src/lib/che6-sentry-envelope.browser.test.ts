/**
 * CHE-6 CI-only diagnostic: use the lockfile's actual Sentry browser SDK
 * and the exact existing Sentry.init stanza. No app/user/token/provider
 * connection: Playwright fulfills the synthetic page and every envelope.
 * Never merge a diagnostic test which measures the unmitigated baseline.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";

test("CHE-6 records actual Sentry error envelopes for synthetic protected-link and ordinary routes", { timeout: 90_000 }, async () => {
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
        'const SENTRY_DSN = "https://syntheticpublic@che6-telemetry.invalid/1";',
        initialization,
        'window.__che6Probe = async () => { Sentry.captureException(new Error("CHE6_SYNTHETIC_EXCEPTION")); return await Sentry.flush(5000); };',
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
    { name: "ordinary", url: "/recipes", marker: "/recipes" },
    { name: "cook-unlisted-path", url: "/cook-together/CHE6_SYNTHETIC_COOK_LINK", marker: "CHE6_SYNTHETIC_COOK_LINK" },
    { name: "shared-week-path", url: "/meal-planner/shared/CHE6_SYNTHETIC_WEEK_LINK", marker: "CHE6_SYNTHETIC_WEEK_LINK" },
    { name: "vendor-claim-query", url: "/services/vendor-claim?token=CHE6_SYNTHETIC_CLAIM_LINK", marker: "CHE6_SYNTHETIC_CLAIM_LINK" },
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
        const flushed = await page.evaluate(() => (window as any).__che6Probe());
        assert.equal(flushed, true, fixture.name + ": SDK flush completed");
        const event = envelopes.find(e => e.includes("CHE6_SYNTHETIC_EXCEPTION"));
        assert.ok(event, fixture.name + ": actual exception envelope observed");
        assert.equal(blocked.length, 0, fixture.name + ": no attempted non-fixture requests");
        // Report only presence, not full event bodies. A false marker is a valid measured result.
        const raw = event.includes(fixture.marker);
        console.log("CHE6 SENTRY WITNESS " + fixture.name + " error-envelope=yes raw-url-marker=" + (raw ? "yes" : "no"));
        if (fixture.name === "ordinary") assert.ok(raw, "control proves URL capture is operational");
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
});