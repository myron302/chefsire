/**
 * The recipe filters page, in real Chromium, on the BUILT client (dist/public, which CI builds first), through the app's
 * real routes, with every recipe API request recorded. It must be the real app: `/recipes/filters` is its own route in
 * `App.tsx`, and until this change the filters provider lived inside the list's section, so it was replaced on every move
 * between the two pages and nothing chosen on the filters page ever reached the list (Greptile, #1893). A test that put
 * both pages under one provider of its own passed while that was broken.
 *
 * GPT reproduced on the live site (2026-12-20 18:36 ET, #1536): search "lobster", pick Shellfish under "Exclude Allergens",
 * Apply. The list came back with a blank search and 24 unrelated recipes, including a shrimp dish, while the page had promised
 * to "exclude ingredients across all recipes". The server reads only `q`, `cuisines`, `diets` and `mealTypes`
 * (`server/routes/recipes/search-params.ts`), so allergens, difficulty, cook time, spoons, only-recipes and sort were all ignored.
 *
 * This proves, at desktop and phone width:
 *   F1  the page offers no allergen exclusion and no control the server ignores, and makes no exclusion promise; nor a Halal or
 *       Kosher choice, which nothing certifies (GPT, #1536, 2026-12-25 17:36 ET);
 *   F2  Apply carries the typed search to the list (the address and the box), and the list asks the server for exactly it,
 *       with the chosen filter, and does NOT load the unfiltered random list;
 *   F3  the list shows which filters are applied, and "Clear filters" asks again without them;
 *   F4  Back from the list returns to the filters page with the search and filter still chosen, and the Filters link from
 *       the list carries a search typed in the list's own box;
 *   F5  filters with no search still search (never the random list), and clearing them returns to the random list;
 *   F6  "Clear filters" pressed before the filtered answer arrives shows the default list, never the late filtered answer;
 *   F7  a search made in the list's own box goes into the address, so Back from the filters page and a reload keep it;
 *   F8  "Random" loads unfiltered recipes, so the "Filtered by" bar goes with it;
 *   F9  the chosen source stays in the address through a search, so a reload keeps it;
 *   F11 arriving at the list with no search in the address clears the saved search, so the filters page cannot revive it;
 *   F10 in development, React StrictMode's repeated mount does not replace an address search with the random list.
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
const UNSUPPORTED = [/-free\b/i, /diabetic/i, /heart-healthy/i, /fodmap/i, /allergen/i, /exclude/i, /difficulty/i, /cook time/i, /spoons/i, /sort by/i, /only recipes/i, /across all recipes/i, /halal/i, /kosher/i];
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };
const built = fs.existsSync(path.join(DIST, "index.html"));
if (!built) console.log("# dist/public/index.html is missing (run `npm run build` first) -- recipe filters check skipped");
const browserTest = built ? test : test.skip;

/** Serves the built client with SPA fallback, as client/public/.htaccess does. The browser answers the recipe API itself. */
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

const recipe = (id: string, title: string) => ({ id, title, imageUrl: null, source: "external" });

async function open(page: Page, opts: { slowFilteredAnswer?: boolean } = {}) {
  const api: URL[] = [];
  await page.route("**/api/recipes/**", async (route) => {
    const url = new URL(route.request().url());
    api.push(url);
    if (url.pathname === "/api/recipes/search") {
      const q = url.searchParams.get("q");
      // Held long enough for the member to press "Clear filters" before it arrives.
      if (opts.slowFilteredAnswer && url.searchParams.get("diets")) await new Promise((r) => setTimeout(r, 1500));
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, items: [recipe("s1", q ? `Search result for ${q}` : "Filtered result")] }) });
    }
    if (url.pathname === "/api/recipes/random") {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, items: [recipe("r1", "Random recipe")] }) });
    }
    return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
  });
  return {
    searches: () => api.filter((u) => u.pathname === "/api/recipes/search"),
    randoms: () => api.filter((u) => u.pathname === "/api/recipes/random"),
  };
}

const heading = (page: Page) => page.getByRole("heading", { name: "Recipe Filters" });
const filterSearch = (page: Page) => page.getByPlaceholder("Search recipe titles or keywords…");
const apply = (page: Page) => page.getByRole("button", { name: "Apply", exact: true }).first();

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  browserTest(`recipe filters are honest and keep the search, on the real routes (${viewport.width}px)`, async () => {
    const { chromium } = await import("playwright");
    const site = await serveDist();
    const browser = await chromium.launch();
    try {
      // GPT's repro, arriving directly at the filters page.
      {
        const page = await browser.newPage({ viewport });
        const { searches, randoms } = await open(page);
        await page.goto(`${site.baseUrl}/recipes/filters`);
        await heading(page).waitFor({ timeout: 60_000 });

        // F1
        const main = await page.locator("main, #root").first().innerText();
        const filtersText = main.slice(main.indexOf("Recipe Filters"));
        for (const pattern of UNSUPPORTED) assert.doesNotMatch(filtersText, pattern, `the filters page must not offer ${pattern}`);
        assert.equal(await page.getByRole("button", { name: /shellfish|gluten|nut-free|dairy/i }).count(), 0, "no allergen or allergen-free chip");

        // F2
        await filterSearch(page).fill("lobster");
        await page.getByRole("button", { name: "Seafood", exact: true }).click();
        await apply(page).click();
        await page.waitForURL(`${site.baseUrl}/recipes?q=lobster`, { timeout: 10_000 });
        await page.getByText("Search result for lobster").waitFor({ timeout: 10_000 });
        assert.equal(await page.getByRole("textbox", { name: "Search recipes" }).inputValue(), "lobster", "the search box keeps the search");
        assert.equal(randoms().length, 0, `Apply must not load the unfiltered random list: ${randoms().join(", ")}`);
        const applied = searches().at(-1)!;
        assert.equal(applied.searchParams.get("q"), "lobster");
        assert.equal(applied.searchParams.get("cuisines"), "Seafood");

        // F3
        const marker = page.getByTestId("recipes-applied-filters");
        assert.match(await marker.innerText(), /Filtered by[\s\S]*Cuisines: Seafood/);

        // F4: Back keeps the search and the choice.
        await page.goBack();
        await heading(page).waitFor({ timeout: 10_000 });
        assert.equal(await filterSearch(page).inputValue(), "lobster");
        assert.equal(await page.getByRole("button", { name: "Seafood", exact: true }).getAttribute("aria-pressed"), "true");
        await page.goForward();
        await page.getByTestId("recipes-applied-filters").waitFor({ timeout: 10_000 });

        const before = searches().length;
        await page.getByTestId("recipes-applied-filters").getByRole("button", { name: "Clear filters" }).click();
        await page.waitForFunction(() => !document.querySelector('[data-testid="recipes-applied-filters"]'));
        await page.waitForTimeout(300);
        const cleared = searches().slice(before);
        assert.ok(cleared.length >= 1, "clearing asks again");
        assert.equal(cleared.at(-1)!.searchParams.get("q"), "lobster");
        assert.equal(cleared.at(-1)!.searchParams.get("cuisines"), null);
        assert.equal(randoms().length, 0, "the search is kept, so the random list is not loaded");
        await page.close();
      }

      // From the list: a search typed in the list's own box reaches the filters page through its link, and back.
      {
        const page = await browser.newPage({ viewport });
        const { searches, randoms } = await open(page);
        await page.goto(`${site.baseUrl}/recipes`);
        await page.getByText("Random recipe").first().waitFor({ timeout: 60_000 });
        await page.getByRole("textbox", { name: "Search recipes" }).fill("lobster");
        await page.getByRole("link", { name: "Filters", exact: true }).click();
        await heading(page).waitFor({ timeout: 10_000 });
        assert.equal(await filterSearch(page).inputValue(), "lobster", "the list's search reaches the filters page");
        await page.getByRole("button", { name: "Vegan", exact: true }).click();
        const before = searches().length;
        const randomBefore = randoms().length;
        await apply(page).click();
        await page.waitForURL(`${site.baseUrl}/recipes?q=lobster`, { timeout: 10_000 });
        await page.getByText("Search result for lobster").waitFor({ timeout: 10_000 });
        const sent = searches().slice(before).at(-1)!;
        assert.equal(sent.searchParams.get("q"), "lobster");
        assert.equal(sent.searchParams.get("diets"), "Vegan", "a filter chosen on the filters page reaches the list");
        assert.equal(randoms().length, randomBefore, "no random list after Apply");
        assert.match(await page.getByTestId("recipes-applied-filters").innerText(), /Dietary: Vegan/);

        // F5: filters with no search still search; clearing them returns to the random list.
        await page.getByRole("link", { name: "Filters", exact: true }).click();
        await heading(page).waitFor({ timeout: 10_000 });
        await filterSearch(page).fill("");
        const beforeF5 = searches().length;
        const randomF5 = randoms().length;
        await apply(page).click();
        await page.waitForURL(`${site.baseUrl}/recipes`, { timeout: 10_000 });
        await page.getByText("Filtered result").waitFor({ timeout: 10_000 });
        const dietOnly = searches().slice(beforeF5).at(-1)!;
        assert.equal(dietOnly.searchParams.get("q"), null);
        assert.equal(dietOnly.searchParams.get("diets"), "Vegan");
        assert.equal(randoms().length, randomF5, "filters alone search; they never show the random list as filtered");
        await page.getByTestId("recipes-applied-filters").getByRole("button", { name: "Clear filters" }).click();
        await page.getByText("Random recipe").first().waitFor({ timeout: 10_000 });
        // At least one: the random list scrolls without end, so its sentinel may ask for a second page at once.
        assert.ok(randoms().length > randomF5, "with no search and no filter, the default list returns");
        await page.close();
      }
      // F6: the late filtered answer must not land under no "Filtered by" bar.
      {
        const page = await browser.newPage({ viewport });
        const { randoms } = await open(page, { slowFilteredAnswer: true });
        await page.goto(`${site.baseUrl}/recipes/filters`);
        await heading(page).waitFor({ timeout: 60_000 });
        await page.getByRole("button", { name: "Vegan", exact: true }).click();
        await apply(page).click();
        await page.getByTestId("recipes-applied-filters").getByRole("button", { name: "Clear filters" }).click();
        await page.getByText("Random recipe").first().waitFor({ timeout: 10_000 });
        assert.ok(randoms().length >= 1, "clearing during the filtered request loads the default list");
        await page.waitForTimeout(2_000); // past the held answer
        assert.equal(await page.getByText("Filtered result").count(), 0, "the late filtered answer was shown as unfiltered results");
        assert.equal(await page.getByTestId("recipes-applied-filters").count(), 0);
        await page.close();
      }

      // F9
      {
        const page = await browser.newPage({ viewport });
        const { searches } = await open(page);
        await page.goto(`${site.baseUrl}/recipes?q=lobster&source=external`);
        await page.getByText("Search result for lobster").waitFor({ timeout: 60_000 });
        const box = page.getByRole("textbox", { name: "Search recipes" });
        await box.fill("crab");
        await box.press("Enter");
        await page.waitForURL(`${site.baseUrl}/recipes?q=crab&source=external`, { timeout: 10_000 });
        await page.getByRole("button", { name: "ChefSire", exact: true }).click();
        await page.waitForURL(`${site.baseUrl}/recipes?q=crab&source=chefsire`, { timeout: 10_000 });
        await page.reload();
        await page.getByText("Search result for crab").waitFor({ timeout: 60_000 });
        assert.equal(searches().at(-1)!.searchParams.get("source"), "chefsire", "a reload kept the chosen source");
        await page.close();
      }

      // F11
      {
        const page = await browser.newPage({ viewport });
        await open(page);
        await page.goto(`${site.baseUrl}/recipes?q=lobster`);
        await page.getByText("Search result for lobster").waitFor({ timeout: 60_000 });
        await page.evaluate(() => { history.pushState(null, "", "/about"); dispatchEvent(new PopStateEvent("popstate")); });
        await page.waitForURL(`${site.baseUrl}/about`);
        await page.getByRole("heading", { name: "About ChefSire" }).waitFor({ timeout: 10_000 }); // the list has really unmounted
        await page.evaluate(() => { history.pushState(null, "", "/recipes"); dispatchEvent(new PopStateEvent("popstate")); });
        await page.getByText("Random recipe").first().waitFor({ timeout: 10_000 });
        await page.getByRole("link", { name: "Filters", exact: true }).click();
        await heading(page).waitFor({ timeout: 10_000 });
        assert.equal(await filterSearch(page).inputValue(), "", "an old search came back on the filters page");
        await page.close();
      }

      // F8
      {
        const page = await browser.newPage({ viewport });
        await open(page);
        await page.goto(`${site.baseUrl}/recipes/filters`);
        await heading(page).waitFor({ timeout: 60_000 });
        await page.getByRole("button", { name: "Vegan", exact: true }).click();
        await apply(page).click();
        await page.getByText("Filtered result").waitFor({ timeout: 10_000 });
        await page.getByTestId("recipes-applied-filters").waitFor();
        await page.getByRole("button", { name: "Random", exact: true }).click();
        await page.getByText("Random recipe").first().waitFor({ timeout: 10_000 });
        assert.equal(await page.getByTestId("recipes-applied-filters").count(), 0, "unfiltered random recipes shown under \"Filtered by\"");
        await page.close();
      }

      // F7: a search in the list's own box is the address's search too.
      {
        const page = await browser.newPage({ viewport });
        await open(page);
        await page.goto(`${site.baseUrl}/recipes?q=lobster`);
        await page.getByText("Search result for lobster").waitFor({ timeout: 60_000 });
        const box = page.getByRole("textbox", { name: "Search recipes" });
        await box.fill("crab");
        await box.press("Enter");
        await page.getByText("Search result for crab").waitFor({ timeout: 10_000 });
        await page.waitForURL(`${site.baseUrl}/recipes?q=crab`, { timeout: 10_000 });
        await page.getByRole("link", { name: "Filters", exact: true }).click();
        await heading(page).waitFor({ timeout: 10_000 });
        assert.equal(await filterSearch(page).inputValue(), "crab");
        await page.goBack();
        await page.getByText("Search result for crab").waitFor({ timeout: 10_000 });
        assert.equal(await page.getByRole("textbox", { name: "Search recipes" }).inputValue(), "crab", "Back restored an older search");
        await page.reload();
        await page.getByText("Search result for crab").waitFor({ timeout: 60_000 });
        await page.close();
      }
    } finally {
      await browser.close();
      await site.close();
    }
  });
}

// F10: development only. The built client is a production React, which never repeats effects, so this bundles the list page
// with React's development build inside <StrictMode>, as client/src/main.tsx renders the app.
test("F10: StrictMode's repeated mount keeps an address search", async () => {
  const esbuild = await import("esbuild");
  const entry = `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { RecipesFiltersProvider } from "@/pages/recipes/useRecipesFilters";
    import RecipesListPage from "@/pages/recipes/RecipesListPage";
    const h = React.createElement;
    createRoot(document.getElementById("root")).render(h(React.StrictMode, null, h(RecipesFiltersProvider, null, h(RecipesListPage))));
  `;
  const out = await esbuild.build({
    stdin: { contents: entry, resolveDir: path.join(ROOT, "client/src"), loader: "tsx" },
    bundle: true, write: false, format: "iife", jsx: "automatic", platform: "browser",
    alias: { "@": path.join(ROOT, "client/src"), "@shared": path.join(ROOT, "shared") },
    loader: { ".png": "empty", ".jpg": "empty", ".svg": "empty", ".webp": "empty", ".css": "empty" },
    define: { "process.env.NODE_ENV": '"development"' }, logLevel: "silent",
  });
  const script = out.outputFiles[0].text;
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const { randoms } = await open(page);
    await page.route("https://chefsire.test/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith("/api/recipes/")) return route.fallback();
      if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><div id="root"></div><script src="/app.js"></script>` });
    });
    await page.goto("https://chefsire.test/recipes?q=lobster");
    await page.getByText("Search result for lobster").waitFor({ timeout: 10_000 });
    await page.waitForTimeout(500);
    assert.equal(randoms().length, 0, "the repeated mount started a random load over the address search");
    assert.equal(await page.getByText("Random recipe").count(), 0);
  } finally {
    await browser.close();
  }
});
