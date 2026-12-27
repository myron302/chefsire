/**
 * Ratings written into source code, shown as if members had given them.
 *
 * Codex on #1980 found the Baby Food hub's stage cards showing a bare "4.9" over the word "Rating". GPT scoped the slice on #1536
 * (2026-12-27 03:39 UTC): suppress unverified visible ratings and review counts, split-label tiles included, keep real API-backed
 * ratings, change no data or schema. Measured 2026-12-27 (`…KhTBgx`) on `b70106e4`:
 *  - six hub pages drew a hard-coded rating tile on every card: /drinks/smoothies "4.8", /drinks/caffeinated "4.7",
 *    /drinks/protein-shakes "4.8", /drinks/potent-potables "4.9", /pet-food "4.9", /recipes/baby-food "4.9". Each tile is removed and its
 *    grid goes from three columns to two; nothing replaces it.
 *  - /services/wedding-planning offered a "Highest Rated" vendor sort. No vendor has a rating and the select has no handler, so it
 *    sorted nothing. The whole control is removed (GPT allowed it, 04:39 UTC): none of its options sorted anything.
 *  - Codex on #1986: a literal `rating={5}` prop (the planner's testimonials, removed by #1980) is caught too.
 *  - The drink catalogue's `rating: 4.8` / `reviews: 234` data (584 and 561 literals) is NOT rendered by any page: it rides into
 *    favourites and recently-viewed and is never drawn. It is left as data, as GPT asked. R1's third shape is what would catch a page
 *    that started drawing it.
 *
 * R1  no client source writes a rating into the page: no bare "N.N" text beside a "Rating" label (the split tile), no "Highest/Top Rated"
 *     option or handler-less sort control, no literal `rating={N}` prop, and no page that renders a static catalogue's `.rating` or
 *     `.reviews` field as text. Real
 *     ratings computed from data (`{avg.toFixed(1)}`, `{product.rating}` from the API) are not matched;
 * R2  the built hub pages, in Chromium at 390 and 1280 px, draw their cards (their neighbouring "Prep Time" tile is there) and show no
 *     "Rating" tile and no bare rating line. Potent Potables is visited as someone past its 21+ gate. The wedding vendor sort is R1's
 *     alone: its section renders only with vendor data, which a signed-out visitor with no API does not get, so a render check of it
 *     would assert nothing.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const SHAPES: Array<[string, RegExp]> = [
  // A literal rating in a JSX text node, followed within a few lines by a label that says Rating. The removed tiles were exactly this.
  ["a written-in rating over a 'Rating' label", />\s*[0-5]\.\d\s*<\/[a-z]+>[\s\S]{0,200}?>\s*(Avg\.?\s+|Average\s+)?Rating\s*</],
  // The wedding vendor sort's dead option.
  ["a 'Highest Rated' / 'Top Rated' vendor sort", /<SelectItem value="rating">\s*(Highest|Top) Rated\s*</],
  // The wedding vendor sort itself, which had no handler (GPT allowed removing the whole dead control, 04:39 UTC): a sort Select with
  // only a defaultValue, no value and no onValueChange, offering "Featured" first.
  ["a sort control with no handler", /<Select defaultValue="featured">\s*<SelectTrigger/],
  // A rating passed as a literal prop: `rating={5}`, `rating={4.8}` (Codex on #1986). The planner's three named testimonials did exactly
  // this until #1980. A rating from data (`rating={review.rating}`) is an expression and is not matched.
  ["a literal rating passed as a prop", /\brating=\{\s*[0-5](\.\d)?\s*\}/],
  // A static catalogue's rating or review count drawn as text: `{shake.rating}`, `{recipe.reviews} reviews`. The API-backed pages name
  // their objects differently (product, plan, review, store, v, rv, det, facts, collection), so they are not matched.
  // Formatted too: `{shake.rating.toFixed(1)}`, `{recipe.reviews.toLocaleString()}`, `{drink.rating ?? 0}` (Greptile on #1986).
  ["a catalogue item's .rating or .reviews drawn as text", /\{\s*(shake|smoothie|drink|recipe|stage|category|item|potion|pet|meal|juice|tea)\.(rating|reviews|reviewCount)\b[^}]*\}/],
];

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await sources(full)));
    else if (/\.(tsx?|jsx?)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(full);
  }
  return out;
}

const HUBS = [
  "client/src/pages/drinks/smoothies/index.tsx", "client/src/pages/drinks/caffeinated/index.tsx", "client/src/pages/drinks/protein-shakes/index.tsx",
  "client/src/pages/drinks/potent-potables/index.tsx", "client/src/pages/pet-food/index.tsx", "client/src/pages/recipes/baby-food/index.tsx",
];

test("R1: no client source writes a rating into the page", async () => {
  const files = await sources(path.join(ROOT, "client", "src"));
  assert.ok(files.length > 300, `walked only ${files.length} client source files`);
  for (const must of [...HUBS, "client/src/pages/services/wedding-planning/components/WeddingPlanningVendorFilters.tsx"]) {
    assert.ok(files.includes(path.join(ROOT, must)), `${must} was not scanned`);
  }
  const found: string[] = [];
  for (const file of files) {
    const text = await readFile(file, "utf8");
    for (const [what, re] of SHAPES) if (re.test(text)) found.push(`${path.relative(ROOT, file)}: ${what}`);
  }
  assert.deepEqual(found, [], "a written-in rating is back in client source");
});

test("R1 self-check: the shapes catch what was removed, and leave real ratings alone", () => {
  const hit = (src: string) => SHAPES.filter(([, re]) => re.test(src)).map(([what]) => what);
  const tile = `<div className="text-center">\n  <div className="flex items-center justify-center gap-1 mb-1">\n    <Trophy className="h-4 w-4 text-yellow-500" />\n    <span className="text-sm font-bold">4.8</span>\n  </div>\n  <div className="text-xs text-gray-500">Rating</div>\n</div>`;
  assert.deepEqual(hit(tile), ["a written-in rating over a 'Rating' label"]);
  assert.deepEqual(hit(`<span>4.9</span><p>Average Rating</p>`), ["a written-in rating over a 'Rating' label"]);
  assert.deepEqual(hit(`<SelectItem value="rating">Highest Rated</SelectItem>`), ["a 'Highest Rated' / 'Top Rated' vendor sort"]);
  assert.deepEqual(hit(`<span>{shake.rating}</span> <span>({recipe.reviews} reviews)</span>`), ["a catalogue item's .rating or .reviews drawn as text"]);
  for (const formatted of ["{shake.rating.toFixed(1)}", "{recipe.reviews.toLocaleString()}", "{drink.rating ?? 0}", "{ item.reviewCount }"]) {
    assert.deepEqual(hit(`<span>${formatted}</span>`), ["a catalogue item's .rating or .reviews drawn as text"], formatted);
  }
  // Real ratings, from data the API returns: untouched.
  assert.deepEqual(hit(`<span>{review.rating.toFixed(1)}★</span><span>{product.rating || 0}</span><span>({product.reviewCount || 0} reviews)</span>`), []);
  assert.deepEqual(hit(`<span>{Number(plan.avgRating || 0).toFixed(1)}</span><span>Rating</span>`), []);
  // A number that is not a rating beside the word: "Calories 4.5" is not a tile with a Rating label.
  assert.deepEqual(hit(`<span className="text-sm font-bold">{category.avgCalories}</span><div>Calories</div>`), []);
  assert.deepEqual(hit(`<Testimonial name="A" text="B" rating={5} />`), ["a literal rating passed as a prop"]);
  assert.deepEqual(hit(`<Stars rating={4.8} />`), ["a literal rating passed as a prop"]);
  assert.deepEqual(hit(`<Stars rating={review.rating} /><StarDisplay rating={parsed.rating} />`), []);
  assert.deepEqual(hit(`<Select defaultValue="featured">\n  <SelectTrigger className="w-40">`), ["a sort control with no handler"]);
  assert.deepEqual(hit(`<Select value={sort} onValueChange={setSort}>\n  <SelectTrigger>`), []);
  // Passing a rating into favourites is data, not drawing it.
  assert.deepEqual(hit(`const drinkData = { name: shake.name, rating: shake.rating };`), []);
});

const DIST = path.join(ROOT, "dist", "public");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };
const built = fs.existsSync(path.join(DIST, "index.html"));
if (!built) console.log("# dist/public/index.html is missing (run `npm run build` first) -- R2 skipped");

/** Serves the built client with SPA fallback, as client/public/.htaccess does; every API call answers as it would to a stranger. */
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

// Each hub's cards carry a "Prep Time" tile beside where the Rating tile was, so a page that failed to draw cannot pass.
const HUB_ROUTES = ["/drinks/smoothies", "/drinks/caffeinated", "/drinks/protein-shakes", "/drinks/potent-potables", "/pet-food", "/recipes/baby-food"];

type Site = { baseUrl: string; close: () => Promise<void> };

/**
 * Opens the site, then the browser, and always closes both (Greptile on #1986, 5065138423). The site is closed even when the browser
 * never launches or its close throws, so a failed launch cannot leave a listening server holding the run open until CI times out.
 * The browser is closed only if it launched. When the test body has already failed, a failing browser close does not replace its error.
 */
async function withSiteAndBrowser<B extends { close(): Promise<void> }>(
  open: () => Promise<Site>,
  launch: () => Promise<B>,
  body: (site: Site, browser: B) => Promise<void>,
): Promise<void> {
  const site = await open();
  try {
    const browser = await launch();
    let failed = false;
    try {
      await body(site, browser);
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      try {
        await browser.close();
      } catch (closeError) {
        if (!failed) throw closeError;
      }
    }
  } finally {
    await site.close();
  }
}

/**
 * True when nothing listens at the address any more. Probes an /api/ path, which serveDist answers without reading the build. Each probe
 * opens a NEW connection (`agent: false`): a keep-alive socket from an earlier probe could be reused after the close and answer ECONNRESET,
 * which would read as "still listening" (Codex on #1986, reproduced on Node 24.15).
 */
function refused(baseUrl: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(`${baseUrl}/api/probe`, { agent: false }, (res) => { res.resume(); resolve(false); });
    req.on("error", (error: NodeJS.ErrnoException) => resolve(error.code === "ECONNREFUSED"));
    req.setTimeout(5_000, () => { req.destroy(); resolve(false); });
  });
}

// No build and no browser needed: the real serveDist server, with launches and closes that fail on purpose.
test("R3: the site server is closed when the browser fails to launch, fails to close, or the body and the close both fail", async () => {
  const opened: string[] = [];
  const sites: Site[] = [];
  const open = async () => { const site = await serveDist(); opened.push(site.baseUrl); sites.push(site); return site; };
  const neverCalled = async () => { assert.fail("the body must not run without a browser"); };
  // The assertions below run first; this only stops a regression from hanging the run instead of failing it.
  try {
    // 1. chromium.launch() rejects: the launch error propagates, the body never runs, the server is closed.
    await assert.rejects(withSiteAndBrowser(open, async () => { throw new Error("launch failed"); }, neverCalled), /launch failed/);
    assert.equal(await refused(opened[0]), true, "a failed launch left the site server listening");

    // 2. The body passes and browser.close() rejects: the close error propagates, the server is closed.
    let bodyRan = false;
    const badClose = async () => ({ close: async () => { throw new Error("close failed"); } });
    await assert.rejects(withSiteAndBrowser(open, badClose, async (site) => {
      bodyRan = true;
      assert.equal(await refused(site.baseUrl), false, "the site must be listening while the body runs");
    }), /close failed/);
    assert.equal(bodyRan, true);
    assert.equal(await refused(opened[1]), true, "a failed browser close left the site server listening");

    // 3. The body fails and browser.close() rejects too: the body's error is the one reported, and the server is closed.
    await assert.rejects(withSiteAndBrowser(open, badClose, async () => { throw new Error("body assertion"); }), /body assertion/);
    assert.equal(await refused(opened[2]), true, "a failed body and close left the site server listening");

    // 4. A launched browser is closed exactly once when the body passes.
    let closes = 0;
    await withSiteAndBrowser(open, async () => ({ close: async () => { closes += 1; } }), async () => {});
    assert.equal(closes, 1);
    assert.equal(await refused(opened[3]), true);
  } finally {
    await Promise.all(sites.map((site) => site.close()));
  }
});

(built ? test : test.skip)("R2: the built hubs draw their cards and show no Rating tile or bare rating, at 390 and 1280 px", async () => {
  const { chromium } = await import("playwright");
  await withSiteAndBrowser(serveDist, () => chromium.launch(), async (site, browser) => {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      // Potent Potables is behind the 21+ gate (RequireAgeGate): visit as someone who has already confirmed it (lib/ageGate.ts).
      await page.addInitScript(() => { try { localStorage.setItem("cs_age_verified_at", String(Date.now())); } catch { /* no storage */ } });
      for (const route of HUB_ROUTES) {
        await page.goto(`${site.baseUrl}${route}`);
        await page.waitForFunction(() => /\bPrep Time\b/.test(document.body?.innerText ?? ""), undefined, { timeout: 60_000 });
        const lines = (await page.locator("body").innerText()).split("\n").map((l) => l.trim());
        assert.ok(lines.filter((l) => l === "Prep Time").length >= 1, `${route} at ${width}px drew no card`);
        assert.deepEqual(lines.filter((l) => /^(Avg\.?\s+|Average\s+)?Rating$/i.test(l)), [], `${route} at ${width}px still shows a Rating tile`);
        // No bare rating-shaped line anywhere on the hub (the tile's number was its own line).
        assert.deepEqual(lines.filter((l) => /^[0-5]\.\d$/.test(l)), [], `${route} at ${width}px shows a bare rating`);
      }
      await page.close();
    }
  });
});
