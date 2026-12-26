/**
 * Drink progress lives in this browser only. Real Chromium, on the BUILT client (dist/public, which CI builds first), through the
 * app's real drinks routes. GPT's scope correction on #1927: #1927 removed the legacy `userProgress` key on every visit. That key holds
 * the invented starting values (47 drinks, level 12, a 5-day streak) plus whatever a visitor really did on top, and erasing it
 * destroyed the real part too, and anything a rollback would look for.
 *
 * This proves, at desktop and phone width:
 *   S1 a browser holding the legacy key keeps it byte for byte, across a visit, a reload and a second drinks page;
 *   S2 a fresh v2 key starts from nothing (streak 0 on the page, zeros stored), never from the legacy values;
 *   S3 progress already in the v2 key survives a remount and a reload, and is what the page shows.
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
if (!built) console.log("# dist/public/index.html is missing (run `npm run build` first) -- drink progress storage check skipped");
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

// The exact text an old visit saved: the invented seed, plus a sixth achievement and 150 points the visitor really earned.
const LEGACY = '{"totalDrinksMade":48,"totalPoints":3000,"level":13,"currentStreak":5,"achievements":["First Drink","Green Goddess","Protein Master","Week Warrior","Real One"],"favoriteCategories":["smoothies","protein-shakes"],"dailyGoalProgress":100}';
const V2 = "drinksUserProgress.v2";
const ZERO = { totalDrinksMade: 0, totalPoints: 0, level: 1, currentStreak: 0, achievements: [], favoriteCategories: [], dailyGoalProgress: 0 };

const read = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);
/** The Smoothies hub's "Day Streak" number, which comes from the progress the provider holds. */
const streak = async (page: Page) => {
  const card = page.locator("div", { has: page.getByText("Day Streak", { exact: true }) }).filter({ has: page.locator("div.text-2xl") }).last();
  await card.waitFor({ timeout: 60_000 });
  return (await card.locator("div.text-2xl").first().innerText()).trim();
};

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  browserTest(`drink progress: the legacy key is left alone, v2 starts at zero and keeps what it holds (${viewport.width}px)`, async () => {
    const { chromium } = await import("playwright");
    const site = await serveDist();
    const browser = await chromium.launch();
    try {
      // S1, S2
      {
        const context = await browser.newContext({ viewport });
        const page = await context.newPage();
        await page.goto(`${site.baseUrl}/terms`); // same origin, outside the drinks provider, to seed storage before it mounts
        await page.evaluate((v) => { localStorage.clear(); localStorage.setItem("userProgress", v); }, LEGACY);
        await page.goto(`${site.baseUrl}/drinks/smoothies`);
        assert.equal(await streak(page), "0", "the page shows the zero start, not the legacy streak of 5");
        await page.waitForTimeout(500);
        assert.equal(await read(page, "userProgress"), LEGACY, "the legacy key is unchanged after a visit");
        assert.deepEqual(JSON.parse((await read(page, V2)) ?? "null"), ZERO, "v2 starts from nothing");
        await page.reload();
        assert.equal(await streak(page), "0");
        await page.goto(`${site.baseUrl}/drinks/caffeinated`);
        await page.getByText("Day Streak", { exact: true }).first().waitFor({ timeout: 60_000 });
        await page.waitForTimeout(500);
        assert.equal(await read(page, "userProgress"), LEGACY, "the legacy key is unchanged after a reload and another page");
        await context.close();
      }
      // S3
      {
        const context = await browser.newContext({ viewport });
        const page = await context.newPage();
        const earned = { ...ZERO, totalDrinksMade: 2, totalPoints: 100, currentStreak: 3, achievements: ["First Drink"] };
        await page.goto(`${site.baseUrl}/terms`);
        await page.evaluate(([k, v]) => { localStorage.clear(); localStorage.setItem(k, v); }, [V2, JSON.stringify(earned)] as const);
        await page.goto(`${site.baseUrl}/drinks/smoothies`);
        assert.equal(await streak(page), "3", "the page shows what v2 holds");
        await page.goto(`${site.baseUrl}/drinks`); // leaves the hub: the hub page unmounts
        await page.goto(`${site.baseUrl}/drinks/smoothies`);
        await page.reload();
        assert.equal(await streak(page), "3", "it survives a remount and a reload");
        assert.deepEqual(JSON.parse((await read(page, V2)) ?? "null"), earned, "and is stored unchanged");
        assert.equal(await read(page, "userProgress"), null, "nothing writes the legacy key");
        await context.close();
      }
    } finally {
      await browser.close();
      await site.close();
    }
  });
}
