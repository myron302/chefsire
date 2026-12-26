/**
 * Blanket safety and approval claims on the Baby Food and Pet Food pages.
 *
 * GPT's signed-out QA (#1536, 2026-12-20 08:36 ET) found `/recipes/baby-food` showing "100% Safe & Tested", `/pet-food`
 * "100% Vet-Approved" and `/pet-food/dogs` "Vet-Approved / Safe & Balanced", with no professional review or testing behind
 * them anywhere in the repository. A search for the same shape found "Safe Ingredients Only", "Healthy & Safe", "Fresh & Safe"
 * and "Made with certified organic ingredients". These are claims about the safety of food for babies and animals that ChefSire
 * cannot stand behind. The pages' own advice ("consult your veterinarian", "consult your pediatrician") is guidance, not a
 * claim, and stays.
 *
 * Extended 2026-12-26 (`…KhTCAB`, GPT's 2026-12-25 17:36 ET bounded copy-only item): the Finger Foods page rated every recipe
 * "Low Risk" for choking and counted them in a "Low Choking Risk" tile, with nothing behind the rating; and three protein shakes were
 * "Hypoallergenic" or "Allergen-Free". Advice about choking hazards (the toddler and baby-food tips) is guidance, not a rating, and stays.
 *
 * C1  no client source states one of these claims (a source guard, so a new page is covered too);
 * C2  the real pages, on the BUILT client (dist/public, as CI builds it), in Chromium at 320, 390 and 1280 px, show none of them, show their neutral labels instead, and
 *     the new labels do not overflow the page sideways.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

// Professional approval, testing or certification of food, or a blanket "safe" badge.
const CLAIM = new RegExp(
  [
    String.raw`\b(vet|veterinarian|pediatrician|doctor|dietitian|nutritionist)[- ](approved|tested|certified|recommended)\b`,
    String.raw`\bsafe\s*(&|and)\s*(tested|balanced)\b`,
    String.raw`\b(healthy|fresh)\s*(&|and)\s*safe\b`,
    String.raw`\b100%\s*safe\b`,
    String.raw`\bcertified organic\b`,
    String.raw`\b(fda|aafco)[- ]approved\b`,
    // A choking-risk rating, not advice about hazards.
    String.raw`\b(low|no|zero|minimal|reduced)\s+choking[- ]risk\b`,
    String.raw`\bchokingRisk\b`,
    String.raw`\bhypoallergenic\b`,
    // "Allergen-Free" anywhere, in source or rendered text, unless negated ("does not mean allergen-free", "No allergen-free
    // choices"). "Dairy-Free" and the like name an ingredient left out and are not matched. (Codex and Greptile on #1938: the first
    // version required quotes around it, so it missed a bare JSX label and every rendered page.)
    String.raw`(?<!(not mean|\bno) )\ballergen[- ]free\b`,
  ].join("|"),
  "i",
);

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await sources(full)));
    else if (/\.(tsx?|jsx?)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(full);
  }
  return out;
}

// A stat tile is two elements, a big value and a small caption, so "Safe" / "Ingredients Only" never shares a line. A text node
// that is exactly "Safe" (or "100% Safe", "Guaranteed Safe", ...) is a badge whatever caption sits under it. Advice such as
// "✓ Safe for Dogs:" or "Important Safety Tips" is not a bare word and is not matched.
const BARE_SAFE_BADGE = />\s*(100%\s*|guaranteed\s*|totally\s*|completely\s*)?safe!?\s*</i;

test("C1: no client source states a blanket safety, testing or approval claim about food", async () => {
  const files = await sources(path.join(ROOT, "client/src"));
  assert.ok(files.length > 100, `walked the client sources (${files.length})`);
  const found: string[] = [];
  for (const file of files) {
    const lines = (await readFile(file, "utf8")).split("\n");
    lines.forEach((line, i) => {
      if (CLAIM.test(line) || BARE_SAFE_BADGE.test(line)) found.push(`${path.relative(ROOT, file)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(found, []);
  // The guard itself must recognise the shapes it was written for.
  for (const shape of ["100% Safe & Tested", "Vet-Approved", "Safe & Balanced", "Healthy & Safe", "Fresh & Safe", "Made with certified organic ingredients", "Pediatrician approved",
    "Low Choking Risk", "chokingRisk: 'Low',", "Hypoallergenic blend", "benefits: ['Easy Digestion', 'Allergen-Free']",
    "<Badge>Allergen-Free</Badge>", "All Allergen-Free", "Allergen-Free"]) {
    assert.match(shape, CLAIM, shape);
  }
  for (const advice of ["Always consult your veterinarian before switching", "Ask Your Vet", "Safety Tips", "Important Safety Tips for Dogs",
    "avoid high choking-risk foods", "Choking Hazards", "Dairy-Free", "an unlisted warning does not mean allergen-free",
    "// No allergen-free choices (\"Gluten-Free\", ...)"]) {
    assert.doesNotMatch(advice, CLAIM, advice);
  }
  // The split tile this PR removed from /pet-food, and the advice that must stay allowed.
  for (const badge of [`<div className="text-3xl font-bold">Safe</div>`, `<span>100% Safe</span>`, `<b> Guaranteed Safe </b>`]) {
    assert.match(badge, BARE_SAFE_BADGE, badge);
  }
  for (const advice of [`<div className="font-semibold">✓ Safe for Dogs:</div>`, `<h3>Important Safety Tips</h3>`, `<div>Safety</div>`]) {
    assert.doesNotMatch(advice, BARE_SAFE_BADGE, advice);
  }
});

/** `tabs`: buttons to click after the page loads, each followed by the same claim check (Greptile on #1938: the removed benefit labels
 * were under "Protein Types", which the default view never shows). */
const PAGES: { route: string; expect: RegExp[]; tabs?: { button: string; expect: RegExp }[] }[] = [
  { route: "/recipes/baby-food", expect: [/Safety Tips/] },
  { route: "/recipes/baby-food/purees", expect: [/Organic/] },
  { route: "/recipes/baby-food/finger-foods", expect: [/Total Recipes/] },
  { route: "/drinks/protein-shakes/plant-based", expect: [/Blend with ancient grains/], tabs: [{ button: "Protein Types", expect: /Ancient grain blend/ }] },
  { route: "/pet-food", expect: [/Ask Your Vet/, /Before Switching Diets/, /Tips on Every Page/] },
  { route: "/pet-food/dogs", expect: [/Ask Your Vet/, /Before Switching Diets/] },
  { route: "/pet-food/cats", expect: [/Taurine/] },
  { route: "/pet-food/birds", expect: [/Fresh Foods/] },
  { route: "/pet-food/small-pets", expect: [/High Fiber/] },
];
const DIST = path.join(ROOT, "dist", "public");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };
const built = fs.existsSync(path.join(DIST, "index.html"));
if (!built) console.log("# dist/public/index.html is missing (run `npm run build` first) -- C2 skipped");

/** Serves the built client with SPA fallback, as client/public/.htaccess does; the API answers as it would to a stranger. */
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

(built ? test : test.skip)("C2: the built Baby Food and Pet Food pages show no blanket claim, and their neutral labels fit at phone width", async () => {
  const { chromium } = await import("playwright");
  const site = await serveDist();
  const browser = await chromium.launch();
  try {
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      for (const p of PAGES) {
        await page.goto(`${site.baseUrl}${p.route}`);
        await page.waitForFunction(
          (src) => new RegExp(src).test(document.body?.innerText ?? ""), p.expect[0].source, { timeout: 60_000 },
        );
        const text = await page.locator("body").innerText();
        assert.doesNotMatch(text, /404 Page Not Found/, `${p.route} rendered`);
        assert.deepEqual(text.split("\n").filter((line) => CLAIM.test(line)), [], `${p.route} at ${width}px shows a blanket claim`);
        for (const want of p.expect) assert.match(text, want, `${p.route} at ${width}px shows its label`);
        for (const tab of p.tabs ?? []) {
          await page.getByRole("button", { name: tab.button }).first().click();
          await page.waitForFunction((src) => new RegExp(src).test(document.body?.innerText ?? ""), tab.expect.source, { timeout: 30_000 });
          const tabText = await page.locator("body").innerText();
          assert.deepEqual(tabText.split("\n").filter((line) => CLAIM.test(line)), [], `${p.route} "${tab.button}" at ${width}px shows a blanket claim`);
        }
        // The tiles that changed must not run past the screen edge.
        const overflow = await page.evaluate(() => {
          const bad: string[] = [];
          for (const el of Array.from(document.querySelectorAll("div"))) {
            const t = (el as HTMLElement).innerText?.trim();
            if (!t || !/^(Ask Your Vet|Before Switching Diets|Safety|Tips on Every Page|Safety Tips|Fresh Foods|Recipe Focus)$/.test(t)) continue;
            const r = el.getBoundingClientRect();
            if (r.right > window.innerWidth + 1 || el.scrollWidth > el.clientWidth + 1) bad.push(`${t} (right ${Math.round(r.right)}, width ${window.innerWidth}, scroll ${el.scrollWidth}/${el.clientWidth})`);
          }
          return bad;
        });
        assert.deepEqual(overflow, [], `${p.route} at ${width}px: a new label overflows`);
      }
      await page.close();
    }
  } finally {
    await browser.close();
    await site.close();
  }
});

/**
 * C3 (GPT on #1938, 2026-12-26 06:38 UTC): the plant-based shakes' allergen selector is gone. It matched hand-written `allergenFree`
 * tags that the ingredients contradict (shakes tagged nut-free call for almond or cashew milk), so "Nut-Free" could list a shake made
 * with nuts. At each width no Dairy-/Soy-/Gluten-/Nut-Free option exists, and search, protein type and goal still narrow the list.
 */
(built ? test : test.skip)("C3: the plant-based shakes offer no allergen filter, and their other filters still work", async () => {
  const { chromium } = await import("playwright");
  const site = await serveDist();
  const browser = await chromium.launch();
  try {
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.goto(`${site.baseUrl}/drinks/protein-shakes/plant-based`);
      await page.getByText("Hemp Heart Hero").first().waitFor({ timeout: 60_000 });
      const options = await page.locator("select option").allInnerTexts();
      assert.ok(options.includes("All Protein Types") && options.includes("All Goals"), `the other selectors are there at ${width}px: ${options.join(" | ")}`);
      assert.deepEqual(options.filter((o) => /(dairy|soy|gluten|nut|allergen)[- ]?free/i.test(o)), [], `no allergen option at ${width}px`);
      const shown = async () => page.evaluate(() => document.body.innerText);
      const search = page.getByPlaceholder("Search plant-based proteins...");
      await search.fill("hemp");
      await page.waitForFunction(() => !document.body.innerText.includes("Pea Power Green Machine"), undefined, { timeout: 10_000 });
      assert.match(await shown(), /Hemp Heart Hero/, `search still narrows at ${width}px`);
      await search.fill("");
      await page.locator("select").filter({ hasText: "All Protein Types" }).selectOption("soy");
      await page.waitForFunction(() => !document.body.innerText.includes("Hemp Heart Hero"), undefined, { timeout: 10_000 });
      assert.match(await shown(), /Soy Supreme Classic/, `protein type still narrows at ${width}px`);
      await page.locator("select").filter({ hasText: "All Protein Types" }).selectOption("");
      await page.locator("select").filter({ hasText: "All Goals" }).selectOption("Weight Management");
      await page.waitForFunction(() => !document.body.innerText.includes("Pea Power Green Machine"), undefined, { timeout: 10_000 });
      assert.match(await shown(), /Rice & Quinoa Complete/, `goal still narrows at ${width}px`);
      await page.close();
    }
  } finally {
    await browser.close();
    await site.close();
  }
});
