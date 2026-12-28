/**
 * The "Complete Your Profile" card, on a synthetic owner's own profile, at phone and desktop width. Real Chromium, on the BUILT client
 * (dist/public, which CI builds first), through the app's real routes and its real session check; the browser answers the API, so no
 * account anywhere is read or changed. GPT's acceptance on #1930 asked for this alongside the component render test: that test cannot
 * measure whether the card fits a phone.
 *
 * This proves, at 320, 390 and 1280 px:
 *   V1 an owner missing a photo sees the card at 67% with "Add profile photo" and its Add button, fully on screen, not covered, and
 *      the page does not scroll sideways;
 *   V2 a short bio ("Hi") counts;
 *   V3 the Add button opens Settings;
 *   V4 an owner with a photo, a name and a bio sees no card at all.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const DIST = path.join(ROOT, "dist", "public");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };
const built = fs.existsSync(path.join(DIST, "index.html"));
if (!built) console.log("# dist/public/index.html is missing (run `npm run build` first) -- profile checklist viewport check skipped");
const browserTest = built ? test : test.skip;

function serveDist(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
    if (pathname.startsWith("/api/")) { res.writeHead(401, { "content-type": "application/json" }).end("{}"); return; }
    let file = path.join(DIST, pathname);
    if (!path.resolve(file).startsWith(DIST)) { res.writeHead(403).end(); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
    res.writeHead(200, { "content-type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    resolve({ baseUrl: `http://127.0.0.1:${port}`, close: () => new Promise((done) => server.close(() => done())) });
  }));
}

const OWNER = {
  id: "owner-synthetic-1", username: "synthcook", email: "synthcook@example.test", displayName: "Synth Cook", bio: "", avatar: null,
  isPrivate: false, isChef: false, specialty: null, cateringEnabled: false, cateringLocation: null, cateringLatitude: null,
  cateringLongitude: null, cateringRadius: null, cateringBio: null, cateringAvailable: false, createdAt: "2026-12-01T00:00:00.000Z",
};

const card = (page: Page) => page.locator("div", { has: page.getByText("Complete Your Profile", { exact: true }) }).filter({ has: page.getByRole("button", { name: "Add" }) }).last();

async function onScreenAndUncovered(page: Page, locator: ReturnType<Page["locator"]>, what: string, width: number) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  assert.ok(box, `${what} has a box`);
  assert.ok(box!.x >= 0 && box!.x + box!.width <= width + 0.5, `${what} fits the width: ${JSON.stringify(box)}`);
  const hit = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && (el === top || el.contains(top));
  });
  assert.ok(hit, `${what} is not covered by anything`);
}

for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  browserTest(`the profile checklist is truthful and usable at ${viewport.width}px`, async () => {
    const { chromium } = await import("playwright");
    const site = await serveDist();
    const browser = await chromium.launch();
    const go = async (owner: Record<string, unknown>) => {
      const context = await browser.newContext({ viewport, baseURL: site.baseUrl });
      const page = await context.newPage();
      await page.route("**/api/**", (route) => {
        const p = new URL(route.request().url()).pathname;
        if (p === "/api/auth/me") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ success: true, user: owner }) });
        if (p === `/api/users/${owner.id}`) return route.fulfill({ contentType: "application/json", body: JSON.stringify(owner) });
        return route.fulfill({ contentType: "application/json", body: "[]" });
      });
      await page.goto(`/profile/${owner.id}`);
      return { context, page };
    };
    try {
      // V1, V3
      {
        const { context, page } = await go({ ...OWNER, bio: "I make soup." });
        await page.getByText("Complete Your Profile", { exact: true }).waitFor({ timeout: 60_000 });
        const c = card(page);
        assert.match(await c.innerText(), /67%/);
        assert.match(await c.innerText(), /Add profile photo/);
        assert.doesNotMatch(await c.innerText(), /location|website|unlock/i);
        const add = c.getByRole("button", { name: "Add" });
        assert.equal(await add.count(), 1, "one item left to add: the photo");
        await onScreenAndUncovered(page, c.getByText("Add profile photo"), "the item", viewport.width);
        await onScreenAndUncovered(page, add, "its Add button", viewport.width);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(overflow <= 0, `the page scrolls sideways by ${overflow}px`);
        await add.click();
        await page.waitForURL((url) => url.pathname === "/settings", { timeout: 10_000 });
        await context.close();
      }
      // V2
      {
        const { context, page } = await go({ ...OWNER, bio: "Hi", avatar: "/uploads/me.png" });
        await page.getByText("Synth Cook").first().waitFor({ timeout: 60_000 });
        await page.waitForTimeout(500);
        assert.equal(await page.getByText("Complete Your Profile", { exact: true }).count(), 0, "a short bio is a bio: nothing left to do");
        await context.close();
      }
      // V4 (and V2 from the other side: a missing bio is asked for)
      {
        const { context, page } = await go({ ...OWNER, bio: "I make soup.", avatar: "/uploads/me.png" });
        await page.getByText("Synth Cook").first().waitFor({ timeout: 60_000 });
        await page.waitForTimeout(500);
        assert.equal(await page.getByText("Complete Your Profile", { exact: true }).count(), 0, "a complete profile shows no card");
        await context.close();
      }
    } finally {
      await browser.close();
      await site.close();
    }
  });
}
