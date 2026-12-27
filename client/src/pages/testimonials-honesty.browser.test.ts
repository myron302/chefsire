/**
 * Named testimonials that nothing in the repository stands behind.
 *
 * GPT's signed-out planner smoke (#1536, 2026-12-26 21:36 ET) found `/meal-planner` (which redirects to `/nutrition`) showing
 * "Still Not Sure? See what our users are saying" with three named, five-star quotes: "Sarah M.", "Mike R." and "Jessica L.". They
 * were hard-coded in `NutritionMealPlanner.tsx`. No consent, source or provenance for any of them exists in the repository, the
 * planner has never taken a paid subscriber, and one quote praised "the subscription", which cannot be bought. A search for the same
 * shape found a second block on `/services/vendor-listing`: "Vendors love it — Real results from real businesses on our platform",
 * three named vendors and businesses with invented results ("5× more inquiries", "8 weddings in Jan", "3× close rate"). Both are
 * removed, with no replacement. If real members later give quotes with their consent, a page that shows them should read them from
 * a record of that consent, not from source code, and this suite should then be changed to say so.
 *
 * Codex on #1980 found the same page's stats bar: "12,400+ Couples planning weddings", "3,200+ Bookings made last year", "$2.1M+
 * Revenue generated for vendors" and "4.9 ★ Average vendor rating", beside a hero that promised "thousands of couples". ChefSire has not
 * launched; none of these has a source. They are removed too.
 *
 * T1  no client source hard-codes a testimonial: no `<Testimonial` element, no `TESTIMONIALS` list, no object literal carrying both a
 *     `name` and a `quote` string, no written-in rating ("4.9 ★"), no written-in headline figure ("12,400+", "$2.1M+"), no "thousands
 *     of couples", and none of the removed headings, names or figures (a source guard, so a new page is covered too);
 * The same "thousands of couples" was on the wedding-planning page's vendor call-to-action, and is changed the same way.
 *
 * Extended 2026-12-27 (`…KhTBgx`, GPT's 03:39 UTC scope): the vendor page's promises with nothing behind them. "Reviewed within 24
 * hours", "verified within 4 hours", "Funds deposited in 2–3 business days" (online payments are not live), "Start receiving bookings in
 * as little as 24 hours", "Every user is actively planning a wedding", "increases your conversion rate", "3× faster close rates"; and the
 * quote-request toast's "The vendor will respond within 24 hours", a promise made for somebody else. Each is replaced by what is true
 * now, or removed. Billing terms (fees, plans, the money-back guarantee) are not touched here.
 *
 * T2  the real pages, on the BUILT client (dist/public, as CI builds it), in Chromium at 390 and 1280 px, render their neighbouring
 *     content (so the page really drew) and show none of the removed headings, names, quotes, figures or invented results.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

// What was on the two pages, word for word. Each is matched case-insensitively in source and in rendered text.
const REMOVED = [
  /see what our users are saying/i,
  /still not sure\?/i,
  /sarah m\./i,
  /mike r\./i,
  /jessica l\./i,
  /game changer for meal prep/i,
  /worth the subscription/i,
  /vendors love it/i,
  /real results from real businesses/i,
  /maria santos/i,
  /floral dreams by maria/i,
  /kevin tran/i,
  /horizon photography/i,
  /antoine dupont/i,
  /maison dupont/i,
  /5× more inquiries/i,
  /8 weddings in jan/i,
  /3× close rate/i,
  // The vendor page's stats bar (Codex on #1980): platform figures that ChefSire, before launch, does not have.
  /12,400\+/,
  /couples planning weddings/i,
  /3,200\+/,
  /bookings made last year/i,
  /\$2\.1M\+/i,
  /revenue generated for vendors/i,
  /4\.9 ★/,
  /average vendor rating/i,
  /reach thousands of couples/i,
  // The vendor page's promises with nothing behind them (GPT's 03:39 UTC scope on #1536): review and payout times, the audience, results.
  /within 24 hours/i,
  /within 4 hours/i,
  /2[–-]3 business days/i,
  /in as little as 24 hours/i,
  /3× faster/i,
  /every user is actively planning/i,
  /increases your conversion rate/i,
  /qualified couples/i,
  /premium vendors get priority processing/i,
  /will respond within/i,
  // GPT's 04:39 UTC note and Greptile on #1987: two form tips with invented results, a deposit promise beside "payments are not available
  // yet", and a paid-plan guarantee while billing is switched off.
  /2× more clicks/i,
  /3× more quote requests/i,
  /deposits collected automatically/i,
  /money-back guarantee/i,
];

// The shape of a hard-coded testimonial, whatever its names.
const SHAPES: Array<[string, RegExp]> = [
  ["a <Testimonial> element", /<Testimonial\b/],
  ["a TESTIMONIALS list", /\bTESTIMONIALS\s*[=:]/],
  ["a 'users/customers/vendors are saying' or '… love it' heading", /\b(users|members|customers|vendors|couples|chefs|cooks)\s+(are saying|say|love it|love us)\b/i],
  // An object literal with a name string and a quote string within a few lines of each other.
  ["an object with both a name and a quote string", /\bname\s*:\s*["'`][^"'`\n]+["'`]\s*,[^{}]{0,400}?\b(quote|testimonial|review)\s*:\s*["'`]/s],
  // A rating written into the source ("4.9 ★", "4.8 stars", "4.7/5"). NOT covered: a bare "4.9" beside a separate "Rating" label, and
  // the drink catalogue's `rating: 4.8` data (584 literals, measured 2026-12-27; Codex on #1980). That is its own item in the record. A rating computed from data is an expression, not a literal, and a
  // star icon is a component, so neither is matched (Codex on #1980).
  ["a written-in rating such as '4.9 ★'", /\b[0-5]\.\d\s*(★|stars?\b|\/\s*5\b)/i],
  // A headline platform figure written into the source: "12,400+", "$2.1M+", "10K+". Small counts ("10+ years", an age group "30+", a
  // badge "9+") are not matched: a thousands separator or a K/M suffix is what makes it a headline.
  ["a written-in headline figure such as '12,400+' or '$2.1M+'", /["'`>]\s*\$?\d{1,3}(?:,\d{3})+\+|["'`>]\s*\$?\d+(?:\.\d+)?[KkMm]\+/],
  ["'thousands of couples/members/…'", /\b(thousands|millions|hundreds) of (couples|members|users|vendors|cooks|chefs|families|customers|businesses)\b/i],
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

test("T1: no client source hard-codes a testimonial", async () => {
  const files = await sources(path.join(ROOT, "client", "src"));
  // Held against vacuity: the walk must reach the two pages that carried them, and a lot else.
  assert.ok(files.length > 300, `walked only ${files.length} client source files`);
  for (const must of ["client/src/components/NutritionMealPlanner.tsx", "client/src/pages/services/vendor-listing.tsx"]) {
    assert.ok(files.includes(path.join(ROOT, must)), `${must} was not scanned`);
  }
  const found: string[] = [];
  for (const file of files) {
    const text = await readFile(file, "utf8");
    const rel = path.relative(ROOT, file);
    for (const re of REMOVED) if (re.test(text)) found.push(`${rel}: ${re}`);
    for (const [what, re] of SHAPES) if (re.test(text)) found.push(`${rel}: ${what}`);
  }
  assert.deepEqual(found, [], "a hard-coded testimonial is back in client source");
});

test("T1 self-check: the shapes catch what was removed", () => {
  const planner = `<Testimonial\n  name="Sarah M."\n  text="Game changer"\n  rating={5}\n/>`;
  const vendor = `const TESTIMONIALS = [\n  {\n    name: "Maria Santos",\n    business: "Floral Dreams by Maria",\n    category: "Florist",\n    avatar: "MS",\n    color: "from-pink-500 to-rose-400",\n    quote: "I went from 2 bookings",\n  },\n];`;
  const renamed = `const PRAISE = [{ name: "A. Person", business: "Somewhere", quote: "Loved it" }];`;
  const heading = `<p>See what our members are saying</p>`;
  const hit = (src: string) => SHAPES.filter(([, re]) => re.test(src)).map(([what]) => what);
  assert.ok(hit(planner).includes("a <Testimonial> element"));
  assert.ok(hit(vendor).includes("a TESTIMONIALS list"));
  assert.ok(hit(vendor).includes("an object with both a name and a quote string"));
  assert.ok(hit(renamed).includes("an object with both a name and a quote string"));
  assert.ok(hit(heading).length > 0);
  // Ordinary code is not caught: a named object with no quote, and the word "review" with no name beside it.
  assert.deepEqual(hit(`const PLAN = { name: "Featured", price: 49 };`), []);
  assert.deepEqual(hit(`const r = { rating: 5, review: "fine" };`), []);
  // The stats bar Codex found, and what must stay legal beside it.
  const stats = `const STATS = [\n  { icon: Users, value: "12,400+", label: "Couples" },\n  { icon: BarChart3, value: "$2.1M+", label: "Revenue" },\n  { icon: Star, value: "4.9 ★", label: "Average vendor rating" },\n];`;
  assert.ok(hit(stats).includes("a written-in rating such as '4.9 ★'"));
  assert.ok(hit(stats).includes("a written-in headline figure such as '12,400+' or '$2.1M+'"));
  assert.ok(hit(`<p>10K+ members</p>`).includes("a written-in headline figure such as '12,400+' or '$2.1M+'"));
  assert.ok(hit(`Reach thousands of couples`).length > 0);
  assert.deepEqual(hit(`<p>{avg.toFixed(1)} ★</p><Star className="h-4 w-4" /><SelectItem value="10+">10+ years</SelectItem>`), []);
  assert.deepEqual(hit(`{ ageGroup: '30+' } {unreadCount > 9 ? "9+" : unreadCount} <p>8+</p>`), []);
});

const DIST = path.join(ROOT, "dist", "public");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };
const built = fs.existsSync(path.join(DIST, "index.html"));
if (!built) console.log("# dist/public/index.html is missing (run `npm run build` first) -- T2 skipped");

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

// `ready` is text that sits beside where the testimonials were, so a page that failed to draw cannot pass.
const PAGES = [
  { route: "/meal-planner", ready: /Grocery Lists/, alsoShows: [/Auto-generate shopping lists from your meal plan/] },
  { route: "/services/vendor-listing", ready: /Why list with Chefsire\?/, alsoShows: [/Reach couples/, /Grow your wedding/, /Online payments are not available yet/] },
  // The wedding-planning page's vendor call-to-action said "Reach thousands of couples" (found by T1's widened shapes on #1980).
  { route: "/services/wedding-planning", ready: /Are you a wedding vendor\?/, alsoShows: [/List your business with us/] },
];

(built ? test : test.skip)("T2: the built planner, vendor-listing and wedding-planning pages show no testimonial or invented figure, at 390 and 1280 px", async () => {
  const { chromium } = await import("playwright");
  const site = await serveDist();
  const browser = await chromium.launch();
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      for (const p of PAGES) {
        await page.goto(`${site.baseUrl}${p.route}`);
        await page.waitForFunction((src) => new RegExp(src).test(document.body?.innerText ?? ""), p.ready.source, { timeout: 60_000 });
        const text = await page.locator("body").innerText();
        assert.doesNotMatch(text, /404 Page Not Found/, `${p.route} rendered`);
        for (const want of p.alsoShows) assert.match(text, want, `${p.route} at ${width}px shows its neighbouring content`);
        const shown = REMOVED.filter((re) => re.test(text)).map(String);
        assert.deepEqual(shown, [], `${p.route} at ${width}px still shows a testimonial`);
      }
      await page.close();
    }
  } finally {
    await browser.close();
    await site.close();
  }
});
