/**
 * "Resend Email" on /verify-email worked only from the address signup left in sessionStorage (GPT, #1536, 2026-12-20 16:36 ET).
 * With no stored address (a new tab, a closed tab, a link from login) it said "Email not found. Please sign up again" and sent
 * nothing; with storage refused it said "Failed to resend email" and sent nothing. Signing up again cannot help: the username is
 * taken, and a repeat signup with the same address is answered with the generic success and sends nothing. Login had no way there.
 *
 * Now the page asks for the address when no stored one is usable, sends it to the unchanged rate-limited, generic endpoint with the
 * validated checkout return, and never puts the address in the URL or stores it. Login links to the page.
 *
 *  E1  `storedVerificationEmail` is null for a missing, blank or refused value, and the trimmed address otherwise;
 *  E2  the real page in Chromium at 320, 390 and 1280 px, with storage EMPTY, REFUSED (throws) and SEEDED:
 *      - empty or refused: an email field is shown; submitting it blank or malformed shows an inline message and sends nothing;
 *        a typed address is sent exactly once, with the checkout return from `?next=`, and the generic confirmation shows;
 *      - seeded: no field; one click sends the stored address;
 *      - a 429, a 500 and a network failure each show an inline message (never an alert), and the button works again after;
 *      - the address never appears in the URL, nothing is written to storage, and nothing overflows sideways;
 *  E3  the real login page links to /verify-email, carrying a validated `?next=` and nothing else.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { storedVerificationEmail } from "./verify-email";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const ORIGIN = "https://chefsire.test";
const NEXT = "/checkout?productId=product-id&quantity=2";
const GENERIC = "If verification is needed, look for a link in your inbox or spam folder.";
// The layout checks need the real stylesheet: without it the page's padding, flex layout and responsive classes never apply, and
// an unstyled page can fit where the styled one does not (Greptile on #1899). So the fixture loads the BUILT client's CSS, as CI
// builds it before this step, and the browser tests are skipped (which run-ci-batch fails) when there is no build.
const ASSETS = path.join(ROOT, "dist", "public", "assets");
const CSS = fs.existsSync(ASSETS) ? fs.readdirSync(ASSETS).filter((f) => f.endsWith(".css")).map((f) => fs.readFileSync(path.join(ASSETS, f), "utf8")).join("\n") : "";
if (!CSS) console.log("# dist/public/assets has no stylesheet (run `npm run build` first) -- E2 and E3 skipped");
const browserTest = CSS ? test : test.skip;
const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>`;

test("E1: the stored address is read safely", () => {
  assert.equal(storedVerificationEmail(() => null), null);
  assert.equal(storedVerificationEmail(() => "   "), null);
  assert.equal(storedVerificationEmail(() => { throw new DOMException("denied", "SecurityError"); }), null);
  assert.equal(storedVerificationEmail(() => "  member@example.test "), "member@example.test");
});

async function bundle(entry: string) {
  const esbuild = await import("esbuild");
  const built = await esbuild.build({
    stdin: { contents: entry, resolveDir: path.join(ROOT, "client/src"), loader: "tsx" },
    bundle: true, write: false, format: "iife", jsx: "automatic", platform: "browser",
    alias: { "@": path.join(ROOT, "client/src"), "@shared": path.join(ROOT, "shared") },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" }, logLevel: "silent",
    loader: { ".png": "dataurl", ".svg": "dataurl", ".jpg": "dataurl", ".webp": "dataurl" },
  });
  return built.outputFiles[0].text;
}

type Storage = "empty" | "refused" | "seeded";
// Init scripts are strings: tsx compiles functions with keepNames, and the `__name(...)` that adds does not exist in the page.
const storageScript = (mode: Storage) => `
  window.__alerts = [];
  window.alert = (m) => { window.__alerts.push(String(m)); };
  window.__writes = [];
  const real = window.sessionStorage;
  const wrap = (s) => ({
    getItem: (k) => s.getItem(k), removeItem: (k) => s.removeItem(k), clear: () => s.clear(), key: (i) => s.key(i),
    get length() { return s.length; },
    setItem: (k, v) => { window.__writes.push(k + "=" + v); s.setItem(k, v); },
  });
  ${mode === "refused"
    ? `Object.defineProperty(window, "sessionStorage", { configurable: true, get() { throw new DOMException("The operation is insecure.", "SecurityError"); } });`
    : `Object.defineProperty(window, "sessionStorage", { configurable: true, value: wrap(real) });`}
  ${mode === "seeded" ? `real.setItem("pendingVerificationEmail", "stored@example.test");` : ""}
  const origLocalSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) { if (this === window.localStorage) window.__writes.push("local:" + k + "=" + v); return origLocalSet.call(this, k, v); };
`;

browserTest("E2: the page resends with a typed address when none is stored, and with the stored one otherwise, at 320, 390 and 1280 px", async () => {
  const script = await bundle(`
    import React from "react";
    import { createRoot } from "react-dom/client";
    import VerifyEmailPage from "@/pages/auth/verify-email";
    createRoot(document.getElementById("root")).render(React.createElement(VerifyEmailPage));
  `);
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    for (const width of [320, 390, 1280]) {
      for (const mode of ["empty", "refused", "seeded"] as Storage[]) {
        const where = `${mode} storage at ${width}px`;
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const sent: any[] = [];
        let answer: "ok" | "429" | "500" | "abort" = "ok";
        await page.addInitScript(storageScript(mode));
        await page.route("**/*", async (route) => {
          const req = route.request();
          const url = new URL(req.url());
          if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
          if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: CSS });
          if (url.pathname === "/api/auth/resend-verification" && req.method() === "POST") {
            sent.push(JSON.parse(req.postData() ?? "null"));
            if (answer === "abort") return route.abort("failed");
            if (answer === "429") return route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: "Too many requests. Please try again later." }) });
            if (answer === "500") return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Failed" }) });
            return route.fulfill({ contentType: "application/json", body: JSON.stringify({ message: `Check your email. ${GENERIC}` }) });
          }
          if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
          return route.fulfill({ contentType: "text/html", body: PAGE });
        });
        const start = `${ORIGIN}/verify-email?next=${encodeURIComponent(NEXT)}`;
        await page.goto(start);
        const button = page.locator('[data-testid="button-resend-email"]');
        await button.waitFor({ timeout: 15_000 });
        const field = page.locator('[data-testid="input-resend-email"]');
        const problem = page.locator('[data-testid="text-resend-problem"]');
        // Its own selector: the same words are also in the page's standing instructions, visible before any request (Greptile).
        const confirmation = page.locator('[data-testid="text-resend-sent"]');
        // The words themselves must be on screen, not only their box: the page's wrapper has overflow-hidden, so text running past
        // the edge is clipped without making the page scroll (found by an independent review of #1899).
        const textOnScreen = async (selector: string, what: string) => {
          const r = await page.evaluate(`(() => {
            const el = document.querySelector(${JSON.stringify(selector)});
            const range = document.createRange(); range.selectNodeContents(el);
            const rects = [...range.getClientRects()];
            return { viewport: window.innerWidth, left: Math.min(...rects.map((x) => x.left)), right: Math.max(...rects.map((x) => x.right)),
              clipped: el.scrollWidth > el.clientWidth + 1 };
          })()`) as { viewport: number; left: number; right: number; clipped: boolean };
          assert.ok(r.left >= 0 && r.right <= r.viewport && !r.clipped, `${what} runs off screen (${JSON.stringify(r)})`);
        };
        const styled = await page.evaluate(`getComputedStyle(document.querySelector('[data-testid="button-resend-email"]')).borderTopWidth`);
        assert.equal(styled, "1px", `${where}: the built stylesheet is applied`);

        if (mode === "seeded") {
          assert.equal(await field.count(), 0, `${where}: no field when an address is stored`);
        } else {
          assert.equal(await field.isVisible(), true, `${where}: the page asks for the address`);
          // Blank, then malformed: an inline message, and nothing sent.
          await button.click();
          await problem.waitFor({ timeout: 5_000 });
          await field.fill("not-an-address");
          await button.click();
          assert.match(await problem.innerText(), /email address you signed up with/i, `${where}: a malformed address is refused inline`);
          assert.equal(sent.length, 0, `${where}: nothing is sent for a blank or malformed address`);
          await field.fill("  typed@example.test ");
        }
        const address = mode === "seeded" ? "stored@example.test" : "typed@example.test";

        // Each failure shows an inline message, sends once, and leaves the button usable.
        for (const [kind, words] of [["429", /too many requests/i], ["500", /couldn't send/i], ["abort", /check your connection/i]] as const) {
          answer = kind;
          const before = sent.length;
          await button.click();
          await page.waitForFunction((src) => new RegExp(src, "i").test(document.querySelector('[data-testid="text-resend-problem"]')?.textContent ?? ""), words.source, { timeout: 5_000 });
          assert.equal(sent.length, before + 1, `${where}: a ${kind} answer came from exactly one request`);
          assert.equal(await problem.getAttribute("role"), "alert", `${where}: the ${kind} message is announced`);
          await textOnScreen('[data-testid="text-resend-problem"]', `${where}: the ${kind} message`);
          assert.equal(await button.isEnabled(), true, `${where}: the button works again after a ${kind}`);
        }

        answer = "ok";
        const before = sent.length;
        assert.equal(await confirmation.count(), 0, `${where}: no confirmation before a resend succeeds`);
        // With a field, submit it the way a member would on a phone keyboard: Enter in the field.
        if (mode === "seeded") await button.click();
        else await field.press("Enter");
        await confirmation.waitFor({ timeout: 5_000 });
        assert.match(await confirmation.innerText(), new RegExp(GENERIC.replace(/[.]/g, "\\.")), `${where}: the generic confirmation`);
        assert.equal(sent.length, before + 1, `${where}: one request`);
        assert.deepEqual(sent.at(-1), { email: address, checkoutReturn: NEXT }, `${where}: the address and the validated checkout return`);
        assert.equal(await confirmation.getAttribute("role"), "status", `${where}: the confirmation is announced`);
        await textOnScreen('[data-testid="text-resend-sent"]', `${where}: the confirmation`);
        // Nothing more goes out afterwards (a late duplicate would not be counted by the check just above).
        await page.waitForTimeout(800);
        assert.equal(sent.length, before + 1, `${where}: exactly one request, even after a pause`);
        assert.equal(await problem.count(), 0, `${where}: no problem shown after success`);

        assert.equal(page.url(), start, `${where}: the URL is unchanged`);
        assert.ok(!page.url().includes("example.test"), `${where}: the address is not in the URL`);
        const leftovers = await page.evaluate(`({ alerts: window.__alerts, writes: window.__writes })`) as { alerts: string[]; writes: string[] };
        assert.deepEqual(leftovers.alerts, [], `${where}: no alert`);
        assert.deepEqual(leftovers.writes, [], `${where}: nothing written to storage through setItem`);
        // And by any other route: a property write to storage, history state, a cookie, or the page's own address. The seeded
        // address is in sessionStorage because the test put it there; anywhere else, or any trace of a typed one, is a leak.
        const kept = await page.evaluate(`(() => {
          let session = "";
          try { session = JSON.stringify(Object.fromEntries(Object.entries(window.sessionStorage))); } catch (e) { session = "(refused)"; }
          return { local: JSON.stringify(Object.fromEntries(Object.entries(window.localStorage))), session,
            history: JSON.stringify(history.state ?? null), cookie: document.cookie, href: location.href, length: history.length };
        })()`) as Record<string, string | number>;
        const seeded = JSON.stringify({ pendingVerificationEmail: "stored@example.test" });
        for (const [key, value] of Object.entries(kept)) {
          if (key === "length") continue;
          const text = key === "session" && mode === "seeded" ? String(value).replace(seeded, "{}") : String(value);
          assert.ok(!/(typed|stored)@example\.test|typed%40|stored%40/.test(text), `${where}: the address is kept in ${key}: ${text}`);
        }
        const layout = await page.evaluate(`({ viewport: window.innerWidth, scroll: document.documentElement.scrollWidth,
          right: Math.max(...[...document.querySelectorAll('[data-testid="button-resend-email"], [data-testid="input-resend-email"]')].map((e) => e.getBoundingClientRect().right)) })`) as { viewport: number; scroll: number; right: number };
        assert.ok(layout.scroll <= layout.viewport, `${where}: the page scrolls sideways (${layout.scroll} > ${layout.viewport})`);
        assert.ok(layout.right <= layout.viewport, `${where}: the field or button runs off screen (${layout.right} > ${layout.viewport})`);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});

browserTest("E3: the login page links to /verify-email, carrying a validated next and nothing else", async () => {
  const script = await bundle(`
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { UserContext } from "@/contexts/UserContext";
    import Login from "@/pages/auth/login";
    const noop = () => {};
    const value = { user: null, loading: false, login: async () => ({ ok: true }), logout: noop, signup: async () => ({ ok: true }),
      updateUser: noop, refreshUser: async () => {}, sessionStatus: "anonymous", retrySession: noop };
    createRoot(document.getElementById("root")).render(React.createElement(UserContext.Provider, { value }, React.createElement(Login)));
  `);
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const cases: [string, string][] = [
      ["/login", "/verify-email"],
      [`/login?next=${encodeURIComponent(NEXT)}`, `/verify-email?next=${encodeURIComponent(NEXT)}`],
      ["/login?next=https%3A%2F%2Fevil.example%2F&email=member%40example.test", "/verify-email"],
    ];
    for (const width of [320, 1280]) {
      for (const [from, want] of cases) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        await page.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
          if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: CSS });
          if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
          return route.fulfill({ contentType: "text/html", body: PAGE });
        });
        await page.goto(`${ORIGIN}${from}`);
        const link = page.locator('[data-testid="link-resend-verification"]');
        await link.waitFor({ timeout: 15_000 });
        assert.equal(await link.getAttribute("href"), want, `${from} at ${width}px`);
        assert.equal(await link.isVisible(), true, `${from} at ${width}px: the link is visible`);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});
