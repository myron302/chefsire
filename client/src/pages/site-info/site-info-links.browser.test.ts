/**
 * The signed-out destinations every visitor is pointed at, followed in a real browser on the BUILT client.
 *
 * Why: signup requires a checkbox agreeing to the Terms and Privacy links beside it, and both links -- plus About and
 * Contact in its footer, and Contact on the verify-email page a member reads when the email never arrives -- fell
 * through to "404 Page Not Found" (audit #1276 finding 2.7; reconfirmed in a public browser on 2026-12-19). The home
 * page linked to none of them at all. Nothing caught it: every link was a plain <a href>, and no test followed one.
 *
 * So this serves dist/public exactly as production does (any unknown path falls back to index.html, which is what
 * client/public/.htaccess does), and at desktop and phone width:
 *   1. on /signup, /verify-email and /, every one of the four destinations has a link a visitor can see and reach
 *      without scrolling sideways, and the signup agreement's own two links point at /terms and /privacy;
 *   2. following a link actually lands on the page (clicked, not typed);
 *   3. each of the four routes renders its own heading, not NotFound, without sideways scrolling.
 *
 * It deliberately does NOT pin the Terms or Privacy wording: no approved text exists yet, and when Myron approves
 * one, this test must keep passing unchanged. What it pins is that the page exists and is not the 404.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const DIST = path.join(ROOT, "dist", "public");

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".map": "application/json",
};

/** Serves the built client with SPA fallback. API calls get a 404 JSON answer, as a signed-out visitor's would fail. */
function serveDist(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
    if (pathname.startsWith("/api/")) {
      res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "Not signed in" }));
      return;
    }
    let file = path.join(DIST, pathname);
    if (!path.resolve(file).startsWith(DIST)) { res.writeHead(403).end(); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
    res.writeHead(200, { "content-type": CONTENT_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({ baseUrl: `http://127.0.0.1:${port}`, close: () => new Promise((done) => server.close(() => done())) });
    });
  });
}

const DESTINATIONS: Record<string, RegExp> = {
  "/terms": /^Terms of Service$/,
  "/privacy": /^Privacy Policy$/,
  "/about": /^About ChefSire$/,
  "/contact": /^Contact ChefSire$/,
};
const START_PAGES = ["/signup", "/verify-email", "/"];
const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 900, isMobile: false },
  { name: "phone", width: 390, height: 844, isMobile: true },
];
const NOT_FOUND = /404 Page Not Found/;

const available = fs.existsSync(path.join(DIST, "index.html"));
if (!available) console.log("# dist/public/index.html is missing (run `npm run build` first) -- site-info link check skipped");
const browserTest = available ? test : test.skip;

/** Waits until some <h1> on the page matches (the header logo is an <h1> too, so "the first h1" is not the page's). */
async function waitForHeading(page: Page, heading: RegExp) {
  await page.waitForFunction(
    (source) => Array.from(document.querySelectorAll("h1")).some((h) => new RegExp(source).test((h.textContent ?? "").trim())),
    heading.source,
    { timeout: 60_000 },
  );
}

async function waitForApp(page: Page) {
  await page.waitForFunction(() => (document.body?.innerText ?? "").trim().length > 20, undefined, { timeout: 60_000 });
}

/** Every <a> on the page whose path is one of the destinations, with whether a visitor could see and reach it. */
async function destinationLinks(page: Page, viewportWidth: number) {
  return page.evaluate(({ destinations, viewportWidth }) => {
    return Array.from(document.querySelectorAll("a[href]")).flatMap((el) => {
      const url = new URL((el as HTMLAnchorElement).href, location.href);
      if (url.origin !== location.origin || !destinations.includes(url.pathname)) return [];
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const left = box.left + window.scrollX;
      return [{
        path: url.pathname,
        visible: box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) !== 0,
        // Reachable without sideways scrolling: the link lies inside the page's own width.
        inside: left >= 0 && left + box.width <= viewportWidth + 1,
        inAgreement: Boolean(el.closest("label[for='terms']")),
      }];
    });
  }, { destinations: Object.keys(DESTINATIONS), viewportWidth });
}

browserTest("signup, verify-email and home link to Terms, Privacy, About and Contact, and each one renders", { timeout: 600_000 }, async () => {
  let launch: typeof import("playwright").chromium;
  try {
    ({ chromium: launch } = await import("playwright"));
  } catch (error) {
    assert.fail(`playwright is required for this check but could not be loaded: ${(error as Error).message}`);
  }
  const served = await serveDist();
  let browser: Browser | null = null;
  try {
    browser = await launch.launch();
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: viewport.isMobile,
        hasTouch: viewport.isMobile,
      });
      const page = await context.newPage();
      // Signup is React.lazy and the footer is not, so the footer's text satisfies waitForApp before the form exists. On 2026-12-20 a
      // docs-only PR failed here ("the signup agreement must link to /terms and /privacy", found none) because the links were read in that
      // gap. Every signup chunk is held back a little, so a wait that does not wait for the form fails every run instead of one in many.
      let heldSignupChunks = 0;
      await page.route(/\/assets\/signup-[^/]*\.js$/, async (route) => { heldSignupChunks += 1; await new Promise((resolve) => setTimeout(resolve, 1500)); await route.continue(); });

      // 1. Every start page offers all four, visibly and inside the page's width.
      for (const start of START_PAGES) {
        await page.goto(`${served.baseUrl}${start}`, { waitUntil: "load", timeout: 60_000 });
        await waitForApp(page);
        await page.waitForSelector("footer[data-site-footer]", { timeout: 30_000 }).catch(() => undefined);
        // The agreement is the signup form's own, not the footer's: wait for the form before reading it (see the route above).
        if (start === "/signup") {
          await page.waitForSelector("label[for='terms'] a[href='/terms']", { timeout: 60_000 });
          assert.ok(heldSignupChunks > 0, `${viewport.name}: the signup chunk was never held, so the slow path above is not being tested (was it renamed?)`);
        }
        const links = await destinationLinks(page, viewport.width);
        for (const destination of Object.keys(DESTINATIONS)) {
          const usable = links.filter((link) => link.path === destination && link.visible && link.inside);
          assert.ok(usable.length > 0,
            `${viewport.name} ${start}: no visible link to ${destination} inside the page width `
            + `(found ${JSON.stringify(links.filter((link) => link.path === destination))})`);
        }
        if (start === "/signup") {
          const agreement = links.filter((link) => link.inAgreement).map((link) => link.path).sort();
          assert.deepEqual(agreement, ["/privacy", "/terms"], `${viewport.name}: the signup agreement must link to /terms and /privacy`);
        }
      }

      // 2. Following a link lands on the page: click the agreement's Terms link on signup, and the footer's Contact link.
      await page.goto(`${served.baseUrl}/signup`, { waitUntil: "load", timeout: 60_000 });
      await waitForApp(page);
      const [termsTab] = await Promise.all([
        context.waitForEvent("page", { timeout: 30_000 }),
        page.locator("label[for='terms'] a[href='/terms']").click(),
      ]);
      await termsTab.waitForLoadState("load");
      assert.equal(new URL(termsTab.url()).pathname, "/terms");
      await waitForHeading(termsTab, DESTINATIONS["/terms"]);
      assert.equal(new URL(page.url()).pathname, "/signup", `${viewport.name}: the Terms link must not navigate away from the half-filled form`);
      await termsTab.close();

      await page.locator("footer[data-site-footer] a[href='/contact']").click();
      await page.waitForURL((url) => url.pathname === "/contact", { timeout: 30_000 });
      await waitForHeading(page, DESTINATIONS["/contact"]);

      // 3. Each destination renders its own heading, not NotFound, and needs no sideways scrolling.
      for (const [destination, heading] of Object.entries(DESTINATIONS)) {
        await page.goto(`${served.baseUrl}${destination}`, { waitUntil: "load", timeout: 60_000 });
        // Wait for this page's heading OR the 404, so a regression reports what rendered rather than a timeout.
        await page.waitForFunction(
          (source) => /404 Page Not Found/.test(document.body?.innerText ?? "")
            || Array.from(document.querySelectorAll("h1")).some((h) => new RegExp(source).test((h.textContent ?? "").trim())),
          heading.source,
          { timeout: 60_000 },
        ).catch(() => undefined);
        const seen = await page.evaluate(() => ({
          text: document.body.innerText,
          headings: Array.from(document.querySelectorAll("h1")).map((h) => (h.textContent ?? "").trim()),
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        assert.doesNotMatch(seen.text, NOT_FOUND, `${viewport.name} ${destination} rendered NotFound`);
        assert.ok(seen.headings.some((h) => heading.test(h)), `${viewport.name} ${destination}: expected heading ${heading}, saw ${JSON.stringify(seen.headings)}`);
        assert.ok(seen.scrollWidth <= seen.innerWidth + 1,
          `${viewport.name} ${destination} scrolls sideways (${seen.scrollWidth}px of content in a ${seen.innerWidth}px window)`);
      }
      await context.close();
    }
  } finally {
    await browser?.close().catch(() => undefined);
    await served.close();
  }
});
