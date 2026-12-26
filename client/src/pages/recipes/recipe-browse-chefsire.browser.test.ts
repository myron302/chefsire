/**
 * The Recipes list with the source set to ChefSire and no search: a finite list that loads page after page to its end, with no
 * duplicate cards and no request after the end. Real Chromium, on the BUILT client (dist/public, which CI builds first), through
 * the app's real route, with every recipe API request recorded.
 *
 * GPT reproduced the defect on production (#1536, 2026-12-26 03:38 ET). On `main` at a15b3fbf, choosing ChefSire with no search
 * loaded `/api/recipes/random?source=chefsire&count=24`. That answered at most three recipes, and the page treated random as endless:
 * every scroll asked again and appended the answer, so the same recipes repeated as duplicate cards, and the list never ended.
 *
 * This proves, at desktop and phone width:
 *   C1  choosing ChefSire asks for the first page of the finite list (`/search`, no term, offset 0), not the random endpoint;
 *   C2  scrolling asks for the next page at the right offset, shows every recipe once, says there are no more, and asks nothing
 *       after that, however far the visitor scrolls;
 *   C3  "Random" under ChefSire is one request for a sample, with a repeated id shown once, and scrolling asks nothing more;
 *   C4  the random list for every source still asks for more as it scrolls, but stops when a page brings nothing new.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const DIST = path.join(ROOT, "dist", "public");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };
const built = fs.existsSync(path.join(DIST, "index.html"));
if (!built) console.log("# dist/public/index.html is missing (run `npm run build` first) -- ChefSire recipe browse check skipped");
const browserTest = built ? test : test.skip;

/** Serves the built client with SPA fallback, as client/public/.htaccess does. The browser answers the API itself. */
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

// 30 visible ChefSire recipes: more than one page of 24, so there is exactly one next page of 6. Some have no picture.
const LOCAL = Array.from({ length: 30 }, (_, i) => {
  const n = String(i + 1).padStart(2, "0");
  return { id: `cs-${n}`, title: `Local recipe ${n}`, imageUrl: i % 3 ? null : `/uploads/recipe-${n}.jpg`, source: "chefsire" };
});

async function open(page: Page) {
  const api: URL[] = [];
  let providerPage = 0;
  await page.route("**/api/recipes/**", async (route) => {
    const url = new URL(route.request().url());
    api.push(url);
    const source = url.searchParams.get("source");
    if (url.pathname === "/api/recipes/search") {
      if (source !== "chefsire" || url.searchParams.get("q")) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, error: "unexpected search" }) });
      const offset = Number(url.searchParams.get("offset"));
      const size = Number(url.searchParams.get("pageSize"));
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, source, total: LOCAL.length, items: LOCAL.slice(offset, offset + size) }) });
    }
    if (url.pathname === "/api/recipes/random") {
      if (source === "chefsire") {
        // A sample, with one id repeated: the page must still show each recipe once.
        const sample = [LOCAL[4], LOCAL[17], LOCAL[4], LOCAL[29]];
        return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, source, total: LOCAL.length, items: sample }) });
      }
      // Every source: two pages of fresh ids, then the provider has nothing new and repeats its last page.
      providerPage = Math.min(providerPage + 1, 3);
      const page = providerPage <= 2 ? providerPage : 2;
      const items = Array.from({ length: 24 }, (_, i) => ({ id: `p${page}-${i}`, title: `Provider recipe ${page}-${i}`, imageUrl: null, source: "external" }));
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, source, total: 1024, items }) });
    }
    return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
  });
  return {
    searches: () => api.filter((u) => u.pathname === "/api/recipes/search"),
    randoms: () => api.filter((u) => u.pathname === "/api/recipes/random"),
  };
}

/** Every card's title on the page, in order. */
const cardTitles = (page: Page) => page.locator("h3, h2, [class*=CardTitle], [class*=font-semibold]")
  .evaluateAll((nodes) => nodes.map((n) => (n.textContent ?? "").trim()).filter((t) => /^(Local|Provider) recipe [\d-]+$/.test(t)));
const scrollToEnd = async (page: Page, times = 4) => {
  for (let i = 0; i < times; i += 1) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(350);
  }
};

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  browserTest(`ChefSire-only recipes are a finite list with no duplicates, and Random is one sample (${viewport.width}px)`, async () => {
    const { chromium } = await import("playwright");
    const site = await serveDist();
    const browser = await chromium.launch();
    try {
      {
        const page = await browser.newPage({ viewport });
        const { searches, randoms } = await open(page);
        await page.goto(`${site.baseUrl}/recipes`);
        await page.getByText("Provider recipe 1-0", { exact: true }).waitFor({ timeout: 60_000 });

        // C1
        const randomBefore = randoms().length;
        await page.getByRole("button", { name: "ChefSire", exact: true }).click();
        await page.waitForURL(`${site.baseUrl}/recipes?source=chefsire`, { timeout: 10_000 });
        await page.getByText("Local recipe 01", { exact: true }).waitFor({ timeout: 10_000 });
        assert.equal(randoms().length, randomBefore, `choosing ChefSire must not load the random endpoint: ${randoms().slice(randomBefore).join(", ")}`);
        const first = searches()[0];
        assert.ok(first, "the finite list was asked for");
        assert.equal(first.searchParams.get("source"), "chefsire");
        assert.equal(first.searchParams.get("q"), null);
        assert.equal(first.searchParams.get("offset"), "0");

        // C2
        await scrollToEnd(page);
        await page.getByText("No more recipes to load").waitFor({ timeout: 10_000 });
        await scrollToEnd(page, 6);
        const titles = await cardTitles(page);
        assert.deepEqual(titles, LOCAL.map((r) => r.title), "every visible recipe once, in the list's order");
        const offsets = searches().map((u) => u.searchParams.get("offset"));
        assert.deepEqual(offsets, ["0", "24"], `one request per page, and none after the end: ${searches().join(", ")}`);
        assert.equal(randoms().length, randomBefore, "never the random endpoint while browsing ChefSire");

        // C3
        await page.getByRole("button", { name: "Random", exact: true }).click();
        await page.getByText("Local recipe 18", { exact: true }).waitFor({ timeout: 10_000 });
        await page.waitForFunction(() => !document.body.textContent?.includes("Local recipe 01"), undefined, { timeout: 10_000 });
        await scrollToEnd(page, 6);
        assert.deepEqual(await cardTitles(page), ["Local recipe 05", "Local recipe 18", "Local recipe 30"], "a repeated id is one card");
        const chefsireRandoms = randoms().slice(randomBefore);
        assert.equal(chefsireRandoms.length, 1, `Random under ChefSire is one request: ${chefsireRandoms.join(", ")}`);
        assert.equal(chefsireRandoms[0].searchParams.get("source"), "chefsire");
        assert.equal(searches().length, 2, "Random does not page the finite list");
        await page.close();
      }

      // C4: the provider's random list still pages, and ends when a page brings nothing new.
      {
        const page = await browser.newPage({ viewport });
        const { randoms } = await open(page);
        await page.goto(`${site.baseUrl}/recipes`);
        await page.getByText("Provider recipe 1-0", { exact: true }).waitFor({ timeout: 60_000 });
        await scrollToEnd(page, 8);
        const titles = await cardTitles(page);
        assert.equal(titles.length, 48, `two pages of fresh recipes: ${titles.length}`);
        assert.equal(new Set(titles).size, titles.length, "no duplicate cards");
        assert.equal(randoms().length, 3, `the third page brings nothing new, so the list stops asking: ${randoms().length}`);
        await page.close();
      }
    } finally {
      await browser.close();
      await site.close();
    }
  });
}
