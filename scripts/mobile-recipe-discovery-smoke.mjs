import assert from "node:assert/strict";
import { chromium, devices, webkit } from "playwright";

// CHE-8: public recipe discovery on a measured touch viewport. Never use identity or mutate production.
const origin = "https://chefsire.com";
const engine = process.env.QA_BROWSER ?? "chromium";
assert.ok(engine === "chromium" || engine === "webkit", "Unsupported QA browser");
const browser = await (engine === "webkit" ? webkit : chromium).launch();
const context = await browser.newContext({ ...devices["iPhone 13"], serviceWorkers: "block" });
const blockedWrites = [];
const layoutFailures = [];
let stopping = false;
const recipeReads = [];
try {
  await context.routeWebSocket("**/*", ws => ws.close());
  await context.route("**/*", async route => {
    try {
      const request = route.request();
      const url = new URL(request.url());
      // A blob: URL can expose the page origin but is not an HTTPS endpoint.
      if (url.protocol !== "https:" || url.origin !== origin) return await route.abort();
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
        blockedWrites.push(request.method() + " " + url.pathname);
        return await route.abort();
      }
      if (stopping) return await route.abort();
      // Do not let an allowed URL send the browser to another origin via an invisible redirect hop.
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout: 15_000 });
      if (response.status() >= 300 && response.status() < 400) return await route.abort();
      if (url.pathname.startsWith("/api/recipes/")) {
        recipeReads.push({ path: url.pathname, q: url.searchParams.get("q"), status: response.status() });
      }
      return await route.fulfill({ response });
    } catch (error) {
      if (!stopping) throw error;
      // Closing can cancel an in-flight GET (e.g. optional reviews). Keep every guard installed.
    }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const checkURL = expected => {
    const url = new URL(page.url());
    assert.equal(url.origin, origin);
    assert.ok(expected.includes(url.pathname), "Unexpected page " + url.pathname);
  };
  const measure = async (step, control) => {
    await control.waitFor({ state: "visible" });
    await control.scrollIntoViewIfNeeded();
    const dimensions = await page.evaluate(() => ({
      viewport: window.innerWidth, dpr: window.devicePixelRatio,
      touch: navigator.maxTouchPoints,
      coarse: window.matchMedia("(pointer: coarse)").matches,
      document: document.documentElement.scrollWidth,
      body: document.body?.scrollWidth ?? 0,
    }));
    const box = await control.boundingBox();
    console.log(JSON.stringify({ engine, step, url: page.url(), ...dimensions, targetX: box?.x, targetWidth: box?.width }));
    // Linux WebKit's phone-emulation port dispatches Playwright taps and
    // reports a coarse pointer, but does not expose physical touch point counts.
    // The count stays visible in logs; never claim physical-device validation.
    if (dimensions.viewport !== 390 || !dimensions.coarse) {
      layoutFailures.push(step + ": expected a 390 CSS px coarse-pointer viewport");
    }
    if (engine === "chromium" && dimensions.touch < 1) {
      layoutFailures.push(step + ": Chromium did not report touch points");
    }
    if (Math.max(dimensions.document, dimensions.body) > dimensions.viewport + 2) {
      layoutFailures.push(step + ": unexpected page overflow");
    }
    if (!box || box.x < -1 || box.x + box.width > dimensions.viewport + 1) {
      layoutFailures.push(step + ": horizontally clipped control");
    }
  };

  const home = await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
  assert.ok(home?.ok(), "Guest home request failed");
  checkURL(["/", "/feed"]);
  const nav = page.getByRole("navigation").getByRole("link", { name: "Recipes", exact: true });
  await measure("home-recipe-nav", nav);
  await nav.tap();

  const field = page.getByRole("textbox", { name: "Search recipes", exact: true });
  const search = page.getByRole("button", { name: "Search", exact: true });
  await measure("recipes-search-field", field);
  checkURL(["/recipes"]);
  // The UI ignores another search while the initial random results are loading.
  await page.getByRole("button", { name: "View Full Recipe", exact: true })
    .first().waitFor({ state: "visible" });
  const beforeSearch = recipeReads.length;
  await field.fill("Carrot Cake");
  await measure("recipes-search-submit", search);
  await search.tap();

  const result = page.getByRole("heading", { level: 3, name: /^carrot cake$/i }).first();
  await result.waitFor();
  const completedReads = recipeReads.slice(beforeSearch);
  assert.ok(completedReads.some(entry => entry.path === "/api/recipes/search"
    && entry.q?.trim().toLowerCase() === "carrot cake" && entry.status >= 200 && entry.status < 300),
  "No successful Carrot Cake GET observed: " + JSON.stringify(completedReads));
  const article = result.locator("xpath=ancestor::*[.//button[normalize-space()='View Full Recipe']][1]");
  const fullRecipe = article.getByRole("button", { name: "View Full Recipe", exact: true });
  await measure("matching-result-full-recipe", fullRecipe);
  await fullRecipe.tap();

  const title = page.getByRole("heading", { level: 2, name: /^carrot cake$/i });
  await measure("open-recipe-title", title);
  const instructions = page.getByRole("heading", { level: 3, name: "Instructions:", exact: true });
  await measure("recipe-instructions-heading", instructions);
  const body = instructions.locator("..").locator("p");
  await measure("recipe-instructions-text", body);
  const words = [...new Intl.Segmenter("en", { granularity: "word" }).segment(await body.innerText())]
    .filter(segment => segment.isWordLike).length;
  assert.ok(words >= 12, "Recipe instructions missing or too short");
  console.log(JSON.stringify({ engine, recipe: "Carrot Cake", instructionsWordCount: words, writes: blockedWrites.length }));
  assert.deepEqual(layoutFailures, [], "Guest recipe phone layout failed");
} finally {
  stopping = true;
  await browser.close();
  assert.deepEqual(blockedWrites, [], "A page attempted a same-origin write; it was blocked");
}
