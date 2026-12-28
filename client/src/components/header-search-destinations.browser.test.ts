/**
 * Where the header search sends a member, the page applies what they searched. Real Chromium, on the BUILT client (dist/public,
 * which CI builds first), through the app's real routes and its real header; the API is answered by the browser.
 *
 * Measured on #1924 at 4f32af2f (2026-12-26, `…KhTDPs`) before this change:
 *   - `/drinks?q=tea` and `/reviews?q=tea` showed the unfiltered hub and every review. Both pages split wouter's `useLocation()`
 *     on "?", and in wouter 3 that value is the pathname alone, so neither ever saw a query (Codex P2 and Greptile P1, #1924).
 *   - The header still sends members to both: a review match on Enter goes to `/reviews?q=`, and a drink suggestion with no route
 *     of its own goes to `/drinks?q=`.
 *
 * This proves, at desktop and phone width:
 *   D1  `/drinks?q=` opened directly filters the categories and says what it shows; a query nothing matches says so;
 *   D2  Enter on an ambiguous drink query ("tea": two categories, neither exact) opens neither category; it lands on the
 *       recipes list, which runs that search (the request carries q=tea) and shows its result;
 *   D3  Enter on the one exact, unambiguous category opens it;
 *   D4  a chosen drink suggestion with no route lands on `/drinks?q=<its name>`, filtered to it, and Clear and Back follow the
 *       address;
 *   D5  the drinks community search, which writes `/drinks/search?q=` itself, runs that search when the address is opened directly
 *       (a shared link or a reload), and Back to an earlier search runs it again (the same useLocation split; it was never read);
 *   D6  Back from a search still in flight to the plain `/drinks/search` stops saying "Searching" (Greptile, #1924);
 *   R1  `/reviews?q=` opened directly shows only the reviews that match, and its box shows the query;
 *   R2  Enter on a query a review matches (with non-exact drink matches too) lands on `/reviews?q=`, and the page, already open
 *       on another search, switches to it; Back shows the earlier search again, and the plain address shows every review.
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
if (!built) console.log("# dist/public/index.html is missing (run `npm run build` first) -- header search destinations check skipped");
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

const AUTHOR = { id: "author-1", username: "author1", displayName: "Author One", avatar: null, bio: "", isChef: false };
const reviewPost = (id: string, business: string, body: string) => ({
  id, userId: AUTHOR.id, caption: `📝 Review: ${business}\nRating: 4/5\n${body}`, imageUrl: null, additionalImages: [], tags: ["review"],
  likesCount: 0, commentsCount: 0, isRecipe: false, createdAt: "2026-12-20T12:00:00.000Z", user: AUTHOR,
});
const REVIEWS = [reviewPost("rv-bistro", "Corner Bistro", "Great soup."), reviewPost("rv-tea", "Tea House", "Lovely oolong.")];

/** The autocomplete answers, as the server shapes them (server/routes/search.ts). */
const teaCategory = (id: string, name: string, route: string, exact = false) => ({ id, name, route, type: "drink", matchKind: "category", exact });
const AMBIGUOUS_TEA = [teaCategory("caffeinated-tea", "Tea", "/drinks/caffeinated/tea"), teaCategory("detoxes-tea", "Tea", "/drinks/detoxes/tea")];
function autocomplete(q: string) {
  const empty = { users: [], recipes: [], drinks: [] as unknown[], reviews: [] as unknown[], petFoods: [] };
  if (q === "tea") return { ...empty, drinks: AMBIGUOUS_TEA };
  if (q === "coffee") return { ...empty, drinks: [teaCategory("caffeinated", "Caffeinated Drinks", "/drinks/caffeinated", true), teaCategory("x", "Cold Brew", "/drinks/caffeinated/cold-brew")] };
  if (q === "tea house") return { ...empty, drinks: AMBIGUOUS_TEA, reviews: [{ id: "rv-tea", type: "review", name: "Tea House", route: "/reviews?q=Tea%20House" }] };
  // A chosen external drink with no route of its own: the header falls back to the hub with its name.
  if (q === "protein") return { ...empty, drinks: [{ id: "ext-1", name: "Protein Shakes", type: "drink", matchKind: "external" }] };
  return empty;
}

async function open(page: Page) {
  const recipeSearches: URL[] = [];
  const communitySearches: URL[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/search/autocomplete") {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify(autocomplete((url.searchParams.get("q") ?? "").toLowerCase())) });
    }
    if (url.pathname === "/api/drinks/community-search") {
      communitySearches.push(url);
      const q = url.searchParams.get("q");
      if (q === "slow") return; // never answered: a search still in flight (D6)
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, results: { drinks: [{ slug: `d-${q}`, name: `Community drink for ${q}`, image: null, route: `/drinks/recipe/d-${q}` }], remixes: [], creators: [], challenges: [] } }) });
    }
    if (url.pathname === "/api/posts/explore") return route.fulfill({ contentType: "application/json", body: JSON.stringify(REVIEWS) });
    if (url.pathname === "/api/recipes/search") {
      recipeSearches.push(url);
      const q = url.searchParams.get("q");
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, items: [{ id: `s-${q}`, title: `Search result for ${q}`, imageUrl: null, source: "external" }] }) });
    }
    if (url.pathname === "/api/recipes/random") {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, items: [] }) });
    }
    return route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
  });
  return { recipeSearches, communitySearches };
}

const headerSearch = (page: Page) => page.getByPlaceholder("Search users, recipes, reviews, drinks, pet food…").locator("visible=true").first();
/** The hub's category grid: the section under "Explore Drink Categories", so the header's and sidebar's drinks links do not count. */
const categoryGrid = (page: Page) => page.locator("div.mb-12", { has: page.getByRole("heading", { name: "Explore Drink Categories" }) });
const categoryLinks = async (page: Page) =>
  (await categoryGrid(page).locator("a[href^='/drinks/']").evaluateAll((links) => links.map((a) => a.getAttribute("href")))).sort();
const ALL_CATEGORIES = ["/drinks/caffeinated", "/drinks/detoxes", "/drinks/potent-potables", "/drinks/protein-shakes", "/drinks/smoothies", "/drinks/workout-drinks"];
const reviewBox = (page: Page) => page.getByPlaceholder("Search by business, city, notes, tags…");
const settle = (page: Page) => page.waitForTimeout(400);

async function typeAndEnter(page: Page, text: string) {
  await page.mouse.move(0, 0); // a suggestion under the pointer is "selected" by hover, and Enter would open it instead (#1913)
  await headerSearch(page).fill(text);
  await settle(page); // past the debounce, so Enter decides on this text's own answer
  await headerSearch(page).press("Enter");
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  browserTest(`header search destinations apply the query they were sent (${viewport.width}px)`, async () => {
    const { chromium } = await import("playwright");
    const site = await serveDist();
    const browser = await chromium.launch();
    try {
      // D1
      {
        const page = await browser.newPage({ viewport });
        await open(page);
        await page.goto(`${site.baseUrl}/drinks?q=smoothie`);
        await page.getByRole("heading", { name: "Explore Drink Categories" }).waitFor({ timeout: 60_000 });
        await page.getByText("Showing results for").waitFor({ timeout: 10_000 });
        assert.deepEqual(await categoryLinks(page), ["/drinks/smoothies"], "only the category the query matches");
        await page.goto(`${site.baseUrl}/drinks?q=zzqx`);
        await page.getByText("No categories match “zzqx”.").waitFor({ timeout: 60_000 });
        await page.goto(`${site.baseUrl}/drinks`);
        await page.getByRole("heading", { name: "Explore Drink Categories" }).waitFor({ timeout: 60_000 });
        assert.deepEqual(await categoryLinks(page), ALL_CATEGORIES, "the plain hub lists every category");
        assert.equal(await page.getByText("Showing results for").count(), 0);
        await page.close();
      }

      // D2, D3
      {
        const page = await browser.newPage({ viewport });
        const { recipeSearches } = await open(page);
        await page.goto(`${site.baseUrl}/drinks`);
        await page.getByRole("heading", { name: "Explore Drink Categories" }).waitFor({ timeout: 60_000 });
        await typeAndEnter(page, "tea");
        await page.waitForURL(`${site.baseUrl}/recipes?q=tea`, { timeout: 10_000 });
        await page.getByText("Search result for tea").waitFor({ timeout: 10_000 });
        assert.equal(recipeSearches.at(-1)?.searchParams.get("q"), "tea", "the recipes list runs the submitted query");
        await typeAndEnter(page, "coffee");
        await page.waitForURL(`${site.baseUrl}/drinks/caffeinated`, { timeout: 10_000 });
        await page.close();
      }

      // D4
      {
        const page = await browser.newPage({ viewport });
        await open(page);
        await page.goto(`${site.baseUrl}/drinks`);
        await page.getByRole("heading", { name: "Explore Drink Categories" }).waitFor({ timeout: 60_000 });
        await page.mouse.move(0, 0);
        await headerSearch(page).fill("protein");
        // The suggestion row, not the hub's own card of that name.
        const suggestion = page.locator("button").filter({ hasText: /^Protein Shakes/ }).locator("visible=true").first();
        await suggestion.waitFor({ timeout: 10_000 });
        await suggestion.click();
        await page.waitForURL(`${site.baseUrl}/drinks?q=Protein%20Shakes`, { timeout: 10_000 });
        await page.getByText("Showing results for").waitFor({ timeout: 10_000 });
        assert.deepEqual(await categoryLinks(page), ["/drinks/protein-shakes"], "the hub, already open, filters to the chosen drink");
        await page.getByRole("button", { name: "Clear" }).click();
        await page.waitForURL(`${site.baseUrl}/drinks`, { timeout: 10_000 });
        await settle(page);
        assert.deepEqual(await categoryLinks(page), ALL_CATEGORIES, "Clear shows every category");
        await page.goBack();
        await page.waitForURL(`${site.baseUrl}/drinks?q=Protein%20Shakes`, { timeout: 10_000 });
        await settle(page);
        assert.deepEqual(await categoryLinks(page), ["/drinks/protein-shakes"], "Back shows the search again");
        await page.close();
      }

      // D5
      {
        const page = await browser.newPage({ viewport });
        const { communitySearches } = await open(page);
        await page.goto(`${site.baseUrl}/drinks/search?q=mojito`);
        await page.getByText("Community drink for mojito").first().waitFor({ timeout: 60_000 });
        assert.equal(communitySearches.at(-1)?.searchParams.get("q"), "mojito");
        assert.equal(await page.getByRole("heading", { name: "Drinks Community Search" }).count(), 1);
        const box = page.getByPlaceholder("Search drinks, remixes, creators, challenges...");
        assert.equal(await box.inputValue(), "mojito", "the box shows the address's search");
        await box.fill("negroni");
        await box.press("Enter");
        await page.waitForURL(`${site.baseUrl}/drinks/search?q=negroni`, { timeout: 10_000 });
        await page.getByText("Community drink for negroni").first().waitFor({ timeout: 10_000 });
        await page.goBack();
        await page.waitForURL(`${site.baseUrl}/drinks/search?q=mojito`, { timeout: 10_000 });
        await page.getByText("Community drink for mojito").first().waitFor({ timeout: 10_000 });
        assert.equal(await page.getByText("Community drink for negroni").count(), 0, "Back runs the earlier search again");
        assert.equal(await box.inputValue(), "mojito");
        await page.close();
      }

      // D6
      {
        const page = await browser.newPage({ viewport });
        await open(page);
        await page.goto(`${site.baseUrl}/drinks/search`);
        const box = page.getByPlaceholder("Search drinks, remixes, creators, challenges...");
        await box.waitFor({ timeout: 60_000 });
        await box.fill("slow");
        await box.press("Enter");
        await page.waitForURL(`${site.baseUrl}/drinks/search?q=slow`, { timeout: 10_000 });
        const searching = page.getByText(/Searching community surfaces/);
        await searching.waitFor({ timeout: 10_000 });
        await page.goBack();
        await page.waitForURL(`${site.baseUrl}/drinks/search`, { timeout: 10_000 });
        await searching.waitFor({ state: "detached", timeout: 10_000 });
        assert.equal(await box.inputValue(), "");
        await page.close();
      }

      // R1, R2
      {
        const page = await browser.newPage({ viewport });
        await open(page);
        await page.goto(`${site.baseUrl}/reviews?q=bistro`);
        await page.getByRole("heading", { name: "Reviews" }).waitFor({ timeout: 60_000 });
        // The card shows the business name (the body sits behind the post), so each review is told apart by it.
        const shown = async () => ({
          bistro: await page.getByText("Corner Bistro", { exact: true }).locator("visible=true").count(),
          tea: await page.getByText("Tea House", { exact: true }).locator("visible=true").count(),
        });
        await page.getByText("1 review", { exact: true }).waitFor({ timeout: 10_000 });
        assert.deepEqual(await shown(), { bistro: 1, tea: 0 }, "only the review the query matches");
        assert.equal(await reviewBox(page).inputValue(), "bistro", "the page's box shows the query");

        await typeAndEnter(page, "tea house");
        await page.waitForURL(`${site.baseUrl}/reviews?q=Tea%20House`, { timeout: 10_000 });
        await page.getByText("Tea House", { exact: true }).locator("visible=true").first().waitFor({ timeout: 10_000 });
        assert.deepEqual(await shown(), { bistro: 0, tea: 1 }, "the page, already open, switches to the new search");
        assert.equal(await reviewBox(page).inputValue(), "Tea House");

        await page.goBack();
        await page.waitForURL(`${site.baseUrl}/reviews?q=bistro`, { timeout: 10_000 });
        await page.getByText("Corner Bistro", { exact: true }).locator("visible=true").first().waitFor({ timeout: 10_000 });
        assert.deepEqual(await shown(), { bistro: 1, tea: 0 }, "Back shows the earlier search again");

        await page.evaluate(() => { history.pushState(null, "", "/reviews"); dispatchEvent(new PopStateEvent("popstate")); });
        await page.getByText("2 reviews", { exact: true }).waitFor({ timeout: 10_000 });
        assert.deepEqual(await shown(), { bistro: 1, tea: 1 });
        assert.equal(await reviewBox(page).inputValue(), "", "the plain address shows every review, and no search in the box");
        await page.close();
      }
    } finally {
      await browser.close();
      await site.close();
    }
  });
}
