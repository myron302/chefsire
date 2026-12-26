/**
 * The Recipes list follows its address, and the header search's recipe results land on that recipe. Real Chromium, on the
 * BUILT client (dist/public, which CI builds first), through the app's real routes and its real header, with every recipe
 * API request recorded.
 *
 * Measured on `main` at a68564eb (2026-12-25, `…KhTCM4`) before this change:
 *   - On `/recipes?q=apple`, a header search for "lobster" changed the address to `/recipes?q=lobster` and sent no request:
 *     the list kept showing apple. `/recipes?q=a` and `/recipes?q=b` are one route, so the page stayed mounted, and it read
 *     `?q=` only when it mounted.
 *   - A recipe in the header's suggestions went to `/recipes/<id>`. No page serves that address; the catch-all redirected to
 *     `/recipes`, the unfiltered random list.
 *
 * This proves, at desktop and phone width:
 *   A1  a header search made while on the list runs that search, and the list's box shows it;
 *   A2  Back and Forward between two searches show each search again;
 *   A3  a search in the list's own box, and a change of source, each send exactly one request (the address they write is not
 *       loaded a second time), and the source buttons show the address's source;
 *   A5  "Random" clears the search from the box and the address, so a later header search for that same term runs it;
 *   A6  a recipe suggestion opened with a saved filter clears it, so the recipe is not hidden (a diet matches no ChefSire
 *       recipe), and sends one request;
 *   A4  a recipe suggestion lands on a search for that recipe's title in its own source, with the recipe on the page, and
 *       never on `/recipes/<id>` or the random list.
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
if (!built) console.log("# dist/public/index.html is missing (run `npm run build` first) -- recipe search address check skipped");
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

const SUGGESTED = [
  { id: "52772", title: "Teriyaki Chicken Casserole", source: "external", type: "recipe" },
  { id: "cs-41", title: "Grandma's Apple Pie", source: "chefsire", type: "recipe" },
];

async function open(page: Page) {
  const api: URL[] = [];
  let randomId = 0;
  await page.route("**/api/search/autocomplete**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ users: [], recipes: SUGGESTED, drinks: [], reviews: [], petFoods: [] }),
  }));
  await page.route("**/api/recipes/**", async (route) => {
    const url = new URL(route.request().url());
    api.push(url);
    if (url.pathname === "/api/recipes/search") {
      const q = url.searchParams.get("q");
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, items: [{ id: `s-${q}`, title: `Search result for ${q}`, imageUrl: null, source: "external" }] }) });
    }
    if (url.pathname === "/api/recipes/random") {
      // A fresh id each time, as the real endpoint gives: the list loads random pages without end, and repeated ids would be
      // duplicate React keys, which can leave stale cards on the page.
      randomId += 1;
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, items: [{ id: `r${randomId}`, title: "Random recipe", imageUrl: null, source: "external" }] }) });
    }
    return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
  });
  return {
    searches: () => api.filter((u) => u.pathname === "/api/recipes/search"),
    randoms: () => api.filter((u) => u.pathname === "/api/recipes/random"),
  };
}

/** The header's search box that is on screen at this width (the layout renders one for desktop and one for phones). */
const headerSearch = (page: Page) => page.getByPlaceholder("Search users, recipes, reviews, drinks, pet food…").locator("visible=true").first();
const listSearch = (page: Page) => page.getByRole("textbox", { name: "Search recipes" });
const settle = (page: Page) => page.waitForTimeout(400);

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  browserTest(`the recipe list follows its address, and recipe suggestions land on the recipe (${viewport.width}px)`, async () => {
    const { chromium } = await import("playwright");
    const site = await serveDist();
    const browser = await chromium.launch();
    try {
      {
        const page = await browser.newPage({ viewport });
        const { searches, randoms } = await open(page);
        await page.goto(`${site.baseUrl}/recipes?q=apple`);
        await page.getByText("Search result for apple").waitFor({ timeout: 60_000 });
        assert.equal(searches().length, 1);

        // A1
        await headerSearch(page).fill("lobster");
        await page.getByText("Teriyaki Chicken Casserole").first().waitFor({ timeout: 10_000 }); // suggestions are open
        await headerSearch(page).press("Enter");
        await page.waitForURL(`${site.baseUrl}/recipes?q=lobster`, { timeout: 10_000 });
        await page.getByText("Search result for lobster").waitFor({ timeout: 10_000 });
        assert.equal(await page.getByText("Search result for apple").count(), 0, "the old search's results must go");
        assert.equal(searches().at(-1)!.searchParams.get("q"), "lobster");
        assert.equal(await listSearch(page).inputValue(), "lobster", "the list's box shows the search on screen");
        assert.equal(searches().length, 2, `one request for the header search: ${searches().join(", ")}`);

        // A2
        await page.goBack();
        await page.waitForURL(`${site.baseUrl}/recipes?q=apple`, { timeout: 10_000 });
        await page.getByText("Search result for apple").waitFor({ timeout: 10_000 });
        assert.equal(await listSearch(page).inputValue(), "apple");
        await page.goForward();
        await page.getByText("Search result for lobster").waitFor({ timeout: 10_000 });

        // A3: the list's own box writes the address and loads once.
        const beforeOwn = searches().length;
        await listSearch(page).fill("pasta");
        await listSearch(page).press("Enter");
        await page.waitForURL(`${site.baseUrl}/recipes?q=pasta`, { timeout: 10_000 });
        await page.getByText("Search result for pasta").waitFor({ timeout: 10_000 });
        await settle(page);
        assert.equal(searches().length - beforeOwn, 1, `the list's own search is sent once: ${searches().slice(beforeOwn).join(", ")}`);
        assert.equal(randoms().length, 0, "no random list while a search is in the address");

        // A3: a change of source writes the address and loads once.
        const beforeSource = searches().length;
        await page.getByRole("button", { name: "ChefSire", exact: true }).click();
        await page.waitForURL(`${site.baseUrl}/recipes?q=pasta&source=chefsire`, { timeout: 10_000 });
        await settle(page);
        assert.equal(searches().length - beforeSource, 1, `a source change is sent once: ${searches().slice(beforeSource).join(", ")}`);
        assert.equal(searches().at(-1)!.searchParams.get("source"), "chefsire");
        assert.equal(await page.getByRole("button", { name: "ChefSire", exact: true }).getAttribute("aria-pressed"), "true");

        // A5
        await page.getByRole("button", { name: "Random", exact: true }).click();
        await page.waitForURL(`${site.baseUrl}/recipes?source=chefsire`, { timeout: 10_000 });
        await page.getByText("Random recipe").first().waitFor({ timeout: 10_000 });
        assert.equal(await listSearch(page).inputValue(), "", "Random takes the search out of the box");
        const beforeAgain = searches().length;
        // The pointer is still where the Random click left it. A suggestion that opens under it is "selected" by hover, and
        // Enter would open that suggestion instead of searching; a member typing does not hover the list.
        await page.mouse.move(0, 0);
        await headerSearch(page).fill("pasta");
        await page.getByText("Teriyaki Chicken Casserole").first().waitFor({ timeout: 10_000 });
        await headerSearch(page).press("Enter");
        await page.getByText("Search result for pasta").waitFor({ timeout: 10_000 });
        assert.equal(searches().length - beforeAgain, 1, "a header search for the term Random cleared runs it");
        assert.equal(await listSearch(page).inputValue(), "pasta");
        // The header's own search carries no source, so the address's source is All again, and the buttons say so.
        assert.equal(searches().at(-1)!.searchParams.get("source"), "all");
        assert.equal(await page.getByRole("button", { name: "All", exact: true }).getAttribute("aria-pressed"), "true");
        await page.close();
      }

      // A4: each suggestion, from the random list and from a search.
      for (const [start, item, source] of [["/recipes", SUGGESTED[0], "external"], [`/recipes?q=${encodeURIComponent(SUGGESTED[1].title)}`, SUGGESTED[1], "chefsire"]] as const) {
        const page = await browser.newPage({ viewport });
        const { searches } = await open(page);
        await page.goto(`${site.baseUrl}${start}`);
        await page.getByText(start === "/recipes" ? "Random recipe" : `Search result for ${item.title}`).first().waitFor({ timeout: 60_000 });
        const before = searches().length;
        const pathsSeen: string[] = [];
        await page.exposeFunction("__recordPath", (p: string) => pathsSeen.push(p));
        await page.evaluate(`(() => {
          for (const name of ["pushState", "replaceState"]) {
            const original = history[name].bind(history);
            history[name] = (state, title, url) => { if (url != null) window.__recordPath(String(url)); return original(state, title, url); };
          }
        })()`);
        await headerSearch(page).fill("te");
        const suggestion = page.getByText(item.title, { exact: true }).locator("visible=true").first();
        await suggestion.waitFor({ timeout: 10_000 });
        await suggestion.click();
        await page.waitForURL((url) => url.pathname === "/recipes" && url.searchParams.get("q") === item.title
          && url.searchParams.get("source") === source, { timeout: 10_000 });
        assert.equal(new URL(page.url()).searchParams.get("source"), source, `the suggestion keeps its own source: ${page.url()}`);
        await page.getByText(`Search result for ${item.title}`).waitFor({ timeout: 10_000 });
        // The second case starts on a search for the same title in All: only the source changes, and that must load too.
        await settle(page);
        assert.equal(searches().length - before, 1, `the suggestion sends one search: ${searches().slice(before).join(", ")}`);
        const sent = searches().at(-1)!;
        assert.equal(sent.searchParams.get("q"), item.title);
        assert.equal(sent.searchParams.get("source"), source);
        const label = source === "chefsire" ? "ChefSire" : "External";
        assert.equal(await page.getByRole("button", { name: label, exact: true }).getAttribute("aria-pressed"), "true", "the source buttons show the suggestion's source");
        assert.ok(!pathsSeen.some((p) => /\/recipes\/[^/?]+/.test(p)), `never the dead /recipes/<id>: ${pathsSeen.join(", ")}`);
        assert.equal(await page.getByText("Random recipe").count(), 0, "never the unfiltered list");
        await page.close();
      }

      // A6 (Greptile, #1904): a saved diet would hide the ChefSire recipe the member clicked.
      {
        const page = await browser.newPage({ viewport });
        const { searches } = await open(page);
        await page.goto(`${site.baseUrl}/recipes/filters`);
        await page.getByRole("heading", { name: "Recipe Filters" }).waitFor({ timeout: 60_000 });
        await page.getByRole("button", { name: "Vegan", exact: true }).click();
        await page.getByRole("button", { name: "Apply", exact: true }).first().click();
        await page.getByTestId("recipes-applied-filters").waitFor({ timeout: 10_000 });
        assert.equal(searches().at(-1)!.searchParams.get("diets"), "Vegan");
        const before = searches().length;
        await page.mouse.move(0, 0);
        await headerSearch(page).fill("apple");
        const suggestion = page.getByText(SUGGESTED[1].title, { exact: true }).locator("visible=true").first();
        await suggestion.waitFor({ timeout: 10_000 });
        await suggestion.click();
        await page.getByText(`Search result for ${SUGGESTED[1].title}`).waitFor({ timeout: 10_000 });
        await settle(page);
        const sent = searches().slice(before);
        assert.equal(sent.length, 1, `one request for the suggestion: ${sent.join(", ")}`);
        assert.equal(sent[0].searchParams.get("q"), SUGGESTED[1].title);
        assert.equal(sent[0].searchParams.get("diets"), null, "the saved diet must not hide the suggested recipe");
        assert.equal(await page.getByTestId("recipes-applied-filters").count(), 0, "no \"Filtered by\" bar for a cleared filter");
        await page.close();
      }
    } finally {
      await browser.close();
      await site.close();
    }
  });
}
