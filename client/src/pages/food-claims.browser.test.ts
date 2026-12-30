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
 * Extended 2026-12-26 (`…KhTD1h`, GPT's 07:38 UTC answer on #1536, Q1): certification and verification badges, counters, selectors
 * and statements that nothing behind them supports. The recipe shakes carried a `certifications` list ("MSC Certified", "Lab Tested",
 * "Third-Party Tested", "Hormone-Free", "Fair Trade", "Organic", "Non-GMO", …) shown as badges; a beef shake was "Paleo Certified"
 * (also a filter button); the Baby Food pages had "Organic" badges, an "Organic" filter, "Organic Options" counters (the hub's a
 * literal "60%") and "Show Organic Only"; the detox hub said "100% organic fruits, herbs, and vegetables". A recipe that lists
 * "1 medium organic sweet potato" as an ingredient is an instruction, not a claim, and stays; so does advice such as "Choose organic
 * ingredients when possible".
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
import { DETOX_RENAMED_STORED_NAMES, detoxDisplayName, detoxRecordDisplayName } from "../data/drinks/detoxes/display-names";
import { DETOX_INSTRUCTIONS_PROJECTED, detoxInstructionDisplay } from "../data/drinks/detoxes/instruction-display";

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
    // Certification or verification (GPT, #1536 07:38 UTC). "Organic" and "Non-GMO" alone are badges only when they stand alone; see
    // CERT_BADGE.
    // "Paleo Approved" and "Non-GMO Verified" too (Codex and Greptile on #1947: the first version knew only "… Certified").
    String.raw`\b(msc|usda|paleo|keto|vegan|kosher|halal|gluten[- ]free|non[- ]gmo|organic|fair[- ]trade)[- ](certified|approved|verified)\b`,
    String.raw`\b(lab|third[- ]party|clinically|independently)[- ]tested\b`,
    String.raw`\b(hormone|antibiotic)[- ]free\b`,
    String.raw`\bquality[- ]assured\b`,
    String.raw`\b100%\s*(organic|natural)\b`,
    String.raw`\borganic options\b`,
    String.raw`\bshow organic only\b`,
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

// A certification word standing alone is a badge: a whole rendered line, a whole JSX text line, or a whole string literal ('Organic',
// 'Fair Trade', 'Non-GMO'). Inside an ingredient ("1 medium organic sweet potato", 'Organic Pea Protein Isolate') or advice ("Choose
// organic ingredients when possible") it is not matched. Case-sensitive "Fair Trade" keeps a code comment's "a fair trade for" out.
const CERT_WORD = String.raw`(?:(?:certified\s+)?organic|non[- ]gmo|fair[- ]trade|certified)`;
// Decoration around the word (a check mark, an emoji, a bullet) does not make it an ingredient: "✓ Organic" and "🌱 Non-GMO" are badges
// (Codex on #1947). Anything with a letter or digit beside it ("Organic Pea Protein Isolate", "4 medium organic carrots") is not.
const DECOR = String.raw`[^\p{L}\p{N}'"\x60<>]*`;
const CERT_BADGE_LINE = new RegExp(String.raw`^${DECOR}${CERT_WORD}${DECOR}$`, "iu");
const CERT_BADGE_LITERAL = new RegExp(String.raw`['"\x60>]${DECOR}${CERT_WORD}${DECOR}['"\x60<]`, "iu");
// The data shapes that fed those badges: a `certifications` list, an `organic` flag, and the Organic filter's state.
const CERT_FIELD = /\bcertifications\??\s*:|\.certifications\b|\borganic\s*:\s*(true|false)\b|\.organic\b|\bshowOrganic\b/;

test("C1: no client source states a blanket safety, testing or approval claim about food", async () => {
  const files = await sources(path.join(ROOT, "client/src"));
  assert.ok(files.length > 100, `walked the client sources (${files.length})`);
  const found: string[] = [];
  for (const file of files) {
    const lines = (await readFile(file, "utf8")).split("\n");
    lines.forEach((line, i) => {
      if (CLAIM.test(line) || BARE_SAFE_BADGE.test(line) || CERT_BADGE_LINE.test(line) || CERT_BADGE_LITERAL.test(line) || CERT_FIELD.test(line)) found.push(`${path.relative(ROOT, file)}:${i + 1}: ${line.trim()}`);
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
  // The certification shapes this guard was extended for (#1536 07:38 UTC), each as it was written in the source.
  const isCertClaim = (line: string) => CLAIM.test(line) || CERT_BADGE_LINE.test(line) || CERT_BADGE_LITERAL.test(line) || CERT_FIELD.test(line);
  for (const shape of ["certifications: ['Wild-Caught', 'MSC Certified', 'Sustainable'],", "'MSC Certified'", "'Paleo Certified'", "'Lab Tested'", "'Third-Party Tested'",
    "'Hormone-Free'", "'Antibiotic-Free'", "'Quality Assured'", "    certifications: ['Organic', 'Fair Trade', 'Vegan', 'Sprouted'],", "'Organic'", "'Non-GMO'", "'Fair Trade'",
    "                        Organic", "<Badge>Organic</Badge>", "    organic: true,", "{recipe.organic && (", "const [showOrganic, setShowOrganic] = useState(false);",
    "{shake.certifications.map((cert: string) => (", "certifications?: string[];", "Organic Options", "Show Organic Only",
    "description: '100% organic fruits, herbs, and vegetables'", "Certified Organic",
    "'Paleo Approved'", "<Badge>✓ Organic</Badge>", "✓ Organic", "🌱 Non-GMO", "Organic ✔", "<Badge>Non-GMO Verified</Badge>", "Non-GMO Verified", "'Fair Trade Certified'"]) {
    assert.ok(isCertClaim(shape), shape);
  }
  for (const advice of ["'1 medium organic sweet potato',", "ingredients: ['Organic Pea Protein Isolate', 'Natural Vanilla'],", "<li>• Choose organic ingredients when possible</li>",
    "// which is a fair trade for a", "'Vegan'", "'Gluten-Free'", "name: 'Organic Sweet Potato Puree',", "Freezable", "Vegetarian",
    "'4 medium organic carrots',", "Payment verified. Your bundle is unlocked.", "<Badge variant=\"secondary\">Verified purchase</Badge>", "Verified buyer"]) {
    assert.ok(!isCertClaim(advice), advice);
  }
});

/** `tabs`: buttons to click after the page loads, each followed by the same claim check (Greptile on #1938: the removed benefit labels
 * were under "Protein Types", which the default view never shows). */
const PAGES: { route: string; expect: RegExp[]; absent?: RegExp[]; tabs?: { button: string; expect: RegExp }[] }[] = [
  { route: "/recipes/baby-food", expect: [/Safety Tips/, /Freezable/], absent: [/^Organic$/m, /Organic Options/, /Show Organic Only/, /^60%$/m] },
  // Until 2026-12-26 this expected "Organic", the badge GPT's Q1 removes. The neutral label that stays is "Freezable", and "Organic" as
  // a badge, a filter button or a counter must be gone (the ingredient "1 medium organic sweet potato" is not looked at: it is in the modal).
  { route: "/recipes/baby-food/purees", expect: [/Freezable/, /Vegetarian/], absent: [/^Organic$/m, /Organic Options/] },
  { route: "/recipes/baby-food/finger-foods", expect: [/Total Recipes/, /Vegetarian/], absent: [/^Organic$/m] },
  { route: "/recipes/baby-food/mashed", expect: [/Total Recipes/, /Vegetarian/], absent: [/^Organic$/m] },
  { route: "/recipes/baby-food/toddler", expect: [/Total Recipes/, /Vegetarian/], absent: [/^Organic$/m] },
  { route: "/drinks/protein-shakes/collagen", expect: [/Open Recipe/], tabs: [{ button: "Featured", expect: /Featured Collagen/ }], absent: [/MSC Certified/, /Lab Tested/, /Third-Party Tested/, /Hormone-Free/, /Quality Assured/, /^Non-GMO$/m, /^Organic$/m] },
  { route: "/drinks/protein-shakes/beef", expect: [/Open Recipe/], absent: [/Paleo Certified/, /Paleo Approved/] },
  { route: "/drinks/detoxes", expect: [/Simple Ingredients/], absent: [/100% organic/i, /Natural Ingredients/] },
  { route: "/drinks/protein-shakes/plant-based", expect: [/Blend with ancient grains/], absent: [/^Organic$/m, /^Non-GMO$/m, /^Fair Trade$/m], tabs: [{ button: "Protein Types", expect: /Ancient grain blend/ }, { button: "Featured", expect: /Featured Plant Protein/ }] },
  { route: "/pet-food", expect: [/Ask Your Vet/, /Before Switching Diets/, /Tips on Every Page/] },
  { route: "/pet-food/dogs", expect: [/Ask Your Vet/, /Before Switching Diets/] },
  { route: "/pet-food/cats", expect: [/Taurine/] },
  { route: "/pet-food/birds", expect: [/Fresh Foods/] },
  { route: "/pet-food/small-pets", expect: [/High Fiber/] },
];
/** Every rendered element whose whole text is a certification badge. Lines are not enough: inline badges share a line with their
 * neighbours ("Featured Collagen✓ Organic"), so a badge built at run time passed a line check (#1947, found by mutation). Text nodes are
 * not enough either: `<Badge><span>Org</span><span>anic</span></Badge>` has no text node that matches (Codex on #1947). An element's
 * whole text is: the badge's is "Organic", while its card's and an ingredient line's are longer and do not match. */
async function certBadgeTexts(page: import("playwright").Page): Promise<string[]> {
  return page.evaluate(({ source, flags }) => {
    const re = new RegExp(source, flags);
    const found = new Set<string>();
    for (const el of Array.from(document.body.querySelectorAll("*"))) {
      if (el.tagName === "SCRIPT" || el.tagName === "STYLE" || el.tagName === "NOSCRIPT") continue;
      const text = (el.textContent ?? "").trim();
      if (text && text.length < 60 && re.test(text)) found.add(`${el.tagName.toLowerCase()}: ${text}`);
    }
    return Array.from(found);
  }, { source: CERT_BADGE_LINE.source, flags: CERT_BADGE_LINE.flags });
}

const DIST = path.join(ROOT, "dist", "public");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };
const built = fs.existsSync(path.join(DIST, "index.html"));
if (!built) console.log("# dist/public/index.html is missing (run `npm run build` first) -- C2 skipped");

/** Serves the built client with SPA fallback, as client/public/.htaccess does; the API answers as it would to a stranger. */
function serveDist(api: Record<string, unknown> = {}): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
    // `api`: a fixed JSON answer for a named API path (C7); every other API call answers as it would to a stranger.
    if (Object.prototype.hasOwnProperty.call(api, pathname)) { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(api[pathname])); return; }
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
        assert.deepEqual(text.split("\n").filter((line) => CLAIM.test(line) || CERT_BADGE_LINE.test(line)), [], `${p.route} at ${width}px shows a blanket claim`);
        for (const want of p.expect) assert.match(text, want, `${p.route} at ${width}px shows its label`);
        for (const gone of p.absent ?? []) assert.doesNotMatch(text, gone, `${p.route} at ${width}px still shows ${gone}`);
        assert.deepEqual(await certBadgeTexts(page), [], `${p.route} at ${width}px renders a certification badge`);
        for (const tab of p.tabs ?? []) {
          await page.getByRole("button", { name: tab.button }).first().click();
          await page.waitForFunction((src) => new RegExp(src).test(document.body?.innerText ?? ""), tab.expect.source, { timeout: 30_000 });
          const tabText = await page.locator("body").innerText();
          assert.deepEqual(tabText.split("\n").filter((line) => CLAIM.test(line) || CERT_BADGE_LINE.test(line)), [], `${p.route} "${tab.button}" at ${width}px shows a blanket claim`);
          for (const gone of p.absent ?? []) assert.doesNotMatch(tabText, gone, `${p.route} "${tab.button}" at ${width}px still shows ${gone}`);
          assert.deepEqual(await certBadgeTexts(page), [], `${p.route} "${tab.button}" at ${width}px renders a certification badge`);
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

/**
 * C4/C5 (GPT's Q2 on #1536, 2026-12-26 07:38 UTC; `…KhTD1h`): the detox pages make no affirmative claim that a drink detoxifies or
 * cleanses the body or an organ, removes toxins or heavy metals, cures, heals, treats, relieves or prevents a condition, boosts immunity
 * or metabolism, burns fat, or gives a weight outcome. Bounded to `/drinks/detoxes` and its juice, tea and water pages, and their data.
 *
 * Kept, as GPT said: route and category identifiers ("Detox", "Cleanse Programs"), recipe names and slugs, ingredients, preparation,
 * sensory wording, and advice to consult a clinician. Left for explicit review and listed below, NOT enforced: recipe names that state a
 * claim ("Liver Flush Tonic", "Rooibos Immune Defense", …), and the filter/category labels whose values are identifiers ("Liver Support",
 * "Immune Support", "Anti-inflammatory", "Immune", "Liver"). Removing an entry from LEFT_FOR_REVIEW makes the guard enforce it.
 *
 * 2026-12-26 (GPT's 17:37 UTC decision, `…KhTDiS`): those names are now shown through `detoxDisplayName` and the focus selectors and
 * badges are removed, so LEFT_FOR_REVIEW is empty and all five labels are enforced. The stored names stay exempt here only because
 * they are identities; C6 below proves none of them is rendered.
 */
const HEALTH_CLAIM = new RegExp(
  [
    String.raw`\bdetoxif\w*`,
    String.raw`\btoxins?\b`,
    String.raw`\bheavy metals?\b`,
    String.raw`\bchelat\w*`,
    String.raw`\bcleans\w*\s+(the |your )?(body|liver|kidneys?|colon|blood|system|organs?)\b`,
    String.raw`\b(liver|kidney|gallbladder|adrenal|organ|immune|immunity|nervous system)[- ](support\w*|health|function|cleans\w*|detox\w*|boost\w*|defen[cs]e|fortification)\b`,
    String.raw`\b(blood|liver|kidney)[- ]purif\w*`,
    String.raw`\b(immune|immunity|metabolism|metabolic)[- ](boost\w*|enhanc\w*|support)\b`,
    String.raw`\bboosts?\s+(your\s+)?(immun\w*|metabolism)\b`,
    String.raw`\bmetabolism\b`,
    String.raw`\bfat[- ]burn\w*|\bburns?\s+fat\b`,
    String.raw`\b(weight (loss|support|management)|healthy weight)\b`,
    String.raw`\bheal(s|ing|ed)?\b`,
    String.raw`\bcures?\b`,
    String.raw`\banti[- ]?inflammatory\b|\binflammation\b`,
    String.raw`\bantiviral\b`,
    String.raw`\b(pain|allergy|bloating) relief\b`,
    String.raw`\banti[- ]anxiety\b`,
    String.raw`\bleaky gut\b`,
    String.raw`\bhormone regulation\b`,
    String.raw`\bblood (pressure|sugar)\b`,
    String.raw`\bsedative\b`,
    String.raw`\bcellular (protection|detox\w*|cleans\w*)\b`,
    String.raw`\bfull[- ](body|system) reset\b`,
    String.raw`\btotal transformation\b`,
    String.raw`\bmaximum detox\b`,
    String.raw`\bdeep (cellular )?cleansing\b`,
    String.raw`\btherapeutic\b`,
    String.raw`\bcollagen (production|support)\b`,
  ].join("|"),
  "i",
);
const DETOX_SOURCES = [
  "client/src/data/drinks/detoxes/juice.ts", "client/src/data/drinks/detoxes/tea.ts", "client/src/data/drinks/detoxes/water.ts",
  "client/src/pages/drinks/data/detoxes.ts", "client/src/pages/drinks/detoxes/index.tsx", "client/src/pages/drinks/detoxes/juice/index.tsx",
  "client/src/pages/drinks/detoxes/tea/index.tsx", "client/src/pages/drinks/detoxes/water/index.tsx",
];
// Category labels whose values are identifiers (filters and the card's focus badge). Left for GPT's or Myron's review, not enforced.
const LEFT_FOR_REVIEW = new Set<string>([]);
// A source line that only names a recipe, a slug, a route or one of those identifiers is not copy and is not checked.
const NOT_COPY = /^\s*(name|id|slug|route|detoxFocus|detoxType):\s|\{\s*time:\s*'[^']*',\s*drink:|<option value=|\bdetox(Focus|Type|Level|Intensity)\b/;

async function recipeNames(): Promise<string[]> {
  const names = new Set<string>();
  for (const file of DETOX_SOURCES) {
    const text = await readFile(path.join(ROOT, file), "utf8");
    // The whole value and, for a schedule line ("A + B"), each part: each is exempt only where it is an element's or text node's WHOLE text.
    for (const m of text.matchAll(/\b(?:name|drink):\s*'([^']+)'/g)) { names.add(m[1].trim()); for (const part of m[1].split(" + ")) names.add(part.trim()); }
  }
  return [...names];
}

/**
 * Every rendered piece of text that makes a health claim. A text node or element whose WHOLE text is an exempt recipe name or label is
 * taken out; nothing else is (Codex on #1948: deleting name substrings from a line let "Enjoy a Metabolic Boost every morning" pass, since
 * "Metabolic Boost" is a category name). Then each element's remaining text is tested, so a claim split across spans is seen as well.
 */
async function healthClaimsOnPage(page: import("playwright").Page, exempt: string[]): Promise<string[]> {
  // tsx names the arrow functions below with an `__name` helper that the page does not have; a string is not transformed.
  await page.evaluate("globalThis.__name = globalThis.__name || ((f) => f)");
  return page.evaluate(({ source, flags, exempt }) => {
    const re = new RegExp(source, flags);
    const ok = new Set(exempt);
    const skip = (el: Element | null) => !!el && (el.tagName === "SCRIPT" || el.tagName === "STYLE" || el.tagName === "NOSCRIPT");
    const isExempt = (node: Node) => {
      const own = (node.nodeValue ?? "").trim();
      if (ok.has(own)) return true;
      for (let el = node.parentElement; el && el !== document.body; el = el.parentElement) {
        const whole = (el.textContent ?? "").trim();
        if (whole.length > own.length + 80) break;
        if (ok.has(whole)) return true;
      }
      return false;
    };
    const textOf = new Map<Element, string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (skip(node.parentElement) || isExempt(node)) continue;
      for (let el = node.parentElement; el; el = el.parentElement) textOf.set(el, (textOf.get(el) ?? "") + (node.nodeValue ?? ""));
    }
    const found = new Set<string>();
    for (const [el, raw] of textOf) {
      const text = raw.replace(/\s+/g, " ").trim();
      if (text && text.length <= 240 && re.test(text)) found.add(`${el.tagName.toLowerCase()}: ${text}`);
    }
    return [...found];
  }, { source: HEALTH_CLAIM.source, flags: HEALTH_CLAIM.flags, exempt });
}

test("C4: the detox pages' source makes no affirmative health claim", async () => {
  const found: string[] = [];
  for (const file of DETOX_SOURCES) {
    const lines = (await readFile(path.join(ROOT, file), "utf8")).split("\n");
    lines.forEach((line, i) => {
      if (!NOT_COPY.test(line) && HEALTH_CLAIM.test(line)) found.push(`${file}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(found, []);
  // The guard recognises the shapes it was written for, each as it was on `main`.
  for (const shape of ["description: 'Flush toxins with optimal hydration'", "'Liver detoxification'", "'Heavy metal chelation'", "'Blood purification'",
    "description: 'Gentle diuretic blend to support kidney function and flush toxins',", "'Immune boosting'", "'Immune Support'", "'Metabolism Boost'",
    "'Fat burning'", "'Gut healing'", "'Anti-inflammatory'", "'Antiviral'", "'Pain relief'", "'Anti-anxiety'", "'Leaky gut support'", "'Blood Sugar Balance'",
    "'Steep longer for stronger sedative effects'", "description: 'Comprehensive detox for full body reset',", "'Total transformation'", "'Maximum detox'",
    "description: 'Powerful chlorophyll-rich blend for deep cellular cleansing',", "description: 'Jumpstart healthy weight goals'", "'Therapeutic'",
    "'Collagen production'", "description: 'Liver-cleansing herbal tea with dandelion and burdock',", "description: 'Calming bedtime tea for restful sleep and nervous system support',"]) {
    assert.match(shape, HEALTH_CLAIM, shape);
  }
  for (const neutral of ["description: 'Infused waters and juices for everyday sipping'", "<li>• Consult your doctor before starting</li>", "'Antioxidant rich'",
    "Detox Hub", "Popular Cleanse Programs", "'Digestive aid'", "<li>• Continue healthy eating habits</li>", "'Hydration'", "'Sleep support'",
    "specialInstructions: 'Consult a healthcare provider before starting any cleanse'"]) {
    assert.doesNotMatch(neutral, HEALTH_CLAIM, neutral);
  }
});

/** `views`: buttons to press after the page loads, one at a time, each followed by the same check (Greptile on #1948: the type tabs and the
 * hub's program details were never opened). `reload` puts the page back between views (the program modal has no labelled close). */
const DETOX_PAGES: { route: string; expect: RegExp; absent: RegExp[]; views?: { button: string; expect: RegExp; reload?: boolean }[] }[] = [
  { route: "/drinks/detoxes", expect: /About These Drinks/, absent: [/Flush toxins/, /Organ Support/, /Weight Management/, /Full body reset/, /Total transformation/, /Detox Benefits/],
    // No views: the three "Start N-Day Cleanse" buttons and their modals are removed (GPT, #1959 review, 18:38 UTC). C8 proves they are absent.
  },
  { route: "/drinks/detoxes/juice", expect: /Cucumber Watermelon Celery Juice/, absent: [/flush toxins/i, /Heavy metal chelation/i, /environmental toxins/i, /Toxin elimination/, /Immune boosting/, /Antiviral/],
    views: [{ button: "Detox Types", expect: /Mild juices with light flavors/ }, { button: "Featured", expect: /Kale Cucumber Apple Juice/ }] },
  { route: "/drinks/detoxes/tea", expect: /Chamomile Lavender Tea/, absent: [/Fat burning/i, /Liver detoxification/, /sedative/i, /Anti-anxiety/],
    views: [{ button: "Tea Types", expect: /Catechin-rich green teas/ }, { button: "Featured", expect: /Chamomile Lavender Tea|Matcha Almond Milk Tea|Green Tea with Lemon and Honey/ }] },
  { route: "/drinks/detoxes/water", expect: /Lemon Ginger Detox/, absent: [/Metabolism Boost$/m, /Blood Sugar Balance/, /Immune Support$/m],
    views: [{ button: "Water Types", expect: /Lemon, ginger and herb infusions/ }, { button: "Featured", expect: /Lemon Ginger Detox|Cucumber Mint Refresher/ }] },
  // The drink pages read the same data (through the generated canonical file), so a description fixed on the card is fixed here too.
  { route: "/drinks/recipe/kidney-cleanser-elixir", expect: /Light, hydrating juice blend/, absent: [/flush toxins/i, /kidney function/i] },
  { route: "/drinks/recipe/heavy-metal-cleanse", expect: /Strong green juice with herbs/, absent: [/environmental toxins/i, /Chelating/i] },
  { route: "/drinks/recipe/lemon-ginger-detox", expect: /Warming lemon and ginger infusion/, absent: [/metabolism support/i] },
];

(built ? test : test.skip)("C5: the built detox pages show no affirmative health claim at 320, 390 and 1280 px", async () => {
  const names = await recipeNames();
  // The hub's program schedule ("Beet & Carrot Liver Flush", …) is gone with the programs (C8), so the read is proved on recipe names alone.
  assert.ok(names.includes("Liver Flush Tonic") && names.includes("Lemon Ginger Detox"), "recipe names were read");
  const exempt = [...names, ...LEFT_FOR_REVIEW];
  const { chromium } = await import("playwright");
  const site = await serveDist();
  const browser = await chromium.launch();
  try {
    // The checker itself: a claim beside an exempt name, inside a sentence that holds a category name, or split across spans, is seen; the
    // exact name alone is not (Codex on #1948).
    const probe = await browser.newPage();
    await probe.setContent(`<main><h3>Green Tea Metabolism Boost</h3><p>Enjoy a Metabolic Boost every morning</p><p>Benefits: Green Tea Metabolism Boost</p>
      <div><span>Liver Flush Tonic</span> <span>flushes toxins</span></div><p><span>Metabol</span><span>ism boost</span></p><select><option>Liver Support</option></select></main>`);
    const probed = await healthClaimsOnPage(probe, exempt);
    for (const want of ["p: Enjoy a Metabolic Boost every morning", "p: Benefits: Green Tea Metabolism Boost", "span: flushes toxins", "p: Metabolism boost", "option: Liver Support"]) {
      assert.ok(probed.includes(want), `the checker misses "${want}": ${JSON.stringify(probed)}`);
    }
    assert.ok(!probed.some((t) => t === "h3: Green Tea Metabolism Boost"), `an exempt name was flagged: ${JSON.stringify(probed)}`);
    await probe.close();

    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      for (const p of DETOX_PAGES) {
        const load = async () => {
          await page.goto(`${site.baseUrl}${p.route}`);
          await page.waitForFunction((src) => new RegExp(src).test(document.body?.innerText ?? ""), p.expect.source, { timeout: 60_000 });
        };
        const check = async (where: string) => {
          assert.deepEqual(await healthClaimsOnPage(page, exempt), [], `${where} at ${width}px shows a health claim`);
          const text = await page.locator("body").innerText();
          for (const gone of p.absent) assert.doesNotMatch(text, gone, `${where} at ${width}px still shows ${gone}`);
        };
        await load();
        await check(p.route);
        for (const view of p.views ?? []) {
          await page.getByRole("button", { name: view.button }).first().click();
          await page.waitForFunction((src) => new RegExp(src).test(document.body?.innerText ?? ""), view.expect.source, { timeout: 30_000 });
          await check(`${p.route} "${view.button}"`);
          if (view.reload) await load();
        }
      }
      await page.close();
    }
  } finally {
    await browser.close();
    await site.close();
  }
});

/**
 * C6 (GPT's 17:37 UTC decision on #1536, 2026-12-26; `…KhTDiS`): the detox juices and teas whose stored names state a health claim
 * are shown under neutral ingredient names, and nothing else about them changes.
 *
 * - The stored `name` is an identity (slugs are derived from it, the drink index dedups by it, member rows hold those slugs), so it is
 *   unchanged in the data and in the generated canonical file, and every old `/drinks/recipe/<slug>` link still opens its drink.
 * - What a member reads changes: cards, Featured, share and copy text, the hub's picks and the canonical drink page. None of the 20
 *   stored names is rendered, at 320, 390 and 1280 px.
 * - The therapeutic focus selectors and badges ("Liver Support", "Immune", …) are removed, not relabelled; tea type, category,
 *   intensity, caffeine, calories and sort stay. The "Duration" rows (a number of days or weeks, or "Medical supervision required")
 *   and "Start Cleanse" are gone, because they read as a course of treatment.
 * - GPT's exact-head review of #1959 (2026-12-26 18:38 UTC, `pullrequestreview-6516393423`; `…KhTCFm`): the "Best Time" rows go too
 *   (juice browse, juice Featured, tea browse), because values such as "when feeling run down", "during stress" and "(empty stomach)"
 *   are not taste or preparation, and the Moderate Reset card no longer says "once a week" or "Weekly". The stored `bestTime` field is
 *   unchanged. The check reads visible text and attributes, on every tab, so a restored row, value or frequency is red wherever it lands.
 * - Exact keys only: an unknown name passes through, and a canonical record from any other page, or a member's own recipe, is not renamed.
 */
const RENAMED = DETOX_RENAMED_STORED_NAMES.map((stored) => ({ stored, shown: detoxDisplayName(stored) }));
const FOCUS_LABELS = /^(All Detox Types|All Focus Areas|Deep Cleanse|Liver Support|Liver|Digestive|Immune Support|Immune|Beauty Detox|Stress Support|Metabolic|Relaxation|Anti-inflammatory|Energy|Antioxidant)$/;
const TREATMENT_COPY = /\bDuration\b|Start Cleanse|Featured Cleanse|Medical supervision required|\b\d+\s*-\s*\d+\s*(days|weeks)\b|\bBest Time\b|once a week|\bWeekly\b|feeling run down|during stress|\(empty stomach\)/i;

test("C6a: the display map is exact-key, total over the 20 approved names, and leaves every identity alone", async () => {
  assert.equal(RENAMED.length, 20, "eleven juice and tea names from 15:4x plus GPT's nine from 17:37");
  for (const { stored, shown } of RENAMED) assert.notEqual(shown, stored, `${stored} has a display name`);
  // Unknown names, near misses and other types pass through unchanged.
  for (const other of ["Sunset Serenity Juice", "liver flush tonic", "Liver Flush Tonic ", "Lemon Ginger Detox", "Matcha Energy Latte", ""]) {
    assert.equal(detoxDisplayName(other), other, `"${other}" passes through`);
  }
  assert.equal(detoxDisplayName(undefined), undefined);
  assert.equal(detoxDisplayName("constructor"), "constructor", "no prototype key is a display name");
  // A canonical record is projected only when it comes from the detox juice or tea page.
  assert.equal(detoxRecordDisplayName({ name: "Liver Flush Tonic", sourceRoute: "/drinks/detoxes/juice" }), "Grapefruit Beet Citrus Juice");
  assert.equal(detoxRecordDisplayName({ name: "Rooibos Immune Defense", sourceRoute: "/drinks/detoxes/tea" }), "Rooibos Ginger Lemon Tea");
  for (const sourceRoute of ["/drinks/smoothies", "/drinks/detoxes/water", "/drinks/detoxes", undefined, null]) {
    assert.equal(detoxRecordDisplayName({ name: "Liver Flush Tonic", sourceRoute }), "Liver Flush Tonic", `not projected from ${sourceRoute}`);
  }
  // No display name collides with any drink's stored name, and every stored name, slug and source page is unchanged.
  const canonical = JSON.parse(await readFile(path.join(ROOT, "client/src/generated/drink-canonical.json"), "utf8"));
  const storedNames = new Set<string>(canonical.entries.map((e: { name: string }) => e.name.toLowerCase()));
  for (const { stored, shown } of RENAMED) {
    assert.ok(!storedNames.has(shown.toLowerCase()), `${shown} is not another drink's name`);
    const slug = stored.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const entry = canonical.entries.find((e: { slug: string }) => e.slug === slug);
    assert.ok(entry, `${slug} is still a canonical slug`);
    assert.equal(entry.name, stored, `${slug} keeps its stored name`);
    assert.match(entry.sourceRoute, /^\/drinks\/detoxes\/(juice|tea)$/, `${slug} is still a detox juice or tea`);
  }
  const index = JSON.parse(await readFile(path.join(ROOT, "server/generated/drink-index.json"), "utf8"));
  const indexed = JSON.stringify(index);
  for (const { stored } of RENAMED) assert.ok(indexed.includes(JSON.stringify(stored)), `the server index still holds "${stored}"`);
});

(built ? test : test.skip)("C6b: the built detox pages show the display names, no focus labels and no course-of-treatment copy, and keep every link", async () => {
  const { chromium } = await import("playwright");
  const site = await serveDist();
  const browser = await chromium.launch();
  const juices = ["Grapefruit Beet Citrus Juice", "Cucumber Watermelon Celery Juice", "Cabbage Pear Kefir Juice", "Sunset Serenity Juice"];
  const teas = ["Green Tea with Lemon and Honey", "Hibiscus Orange Mint Tea", "Rooibos Ginger Lemon Tea", "Chamomile Lavender Tea"];
  const noStoredName = (text: string, where: string) => {
    for (const { stored } of RENAMED) assert.ok(!text.includes(stored), `${where} shows the stored name "${stored}"`);
  };
  try {
    for (const width of [320, 390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      // Share and copy are recorded, not performed. A string, because tsx would wrap named functions in an `__name` the page lacks.
      await context.addInitScript(`
        window.__shared = [];
        Object.defineProperty(navigator, "share", { configurable: true, value: async (data) => { window.__shared.push(data); } });
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { window.__shared.push(t); } } });
        window.alert = () => {};
      `);
      const page = await context.newPage();
      // Visible text plus the attributes a member or a screen reader gets (alt, title, aria-label, placeholder) and the tab title.
      const body = async () => (await page.locator("body").innerText()) + "\n" + await page.evaluate(
        "document.title + '\\n' + Array.from(document.querySelectorAll('[alt],[title],[aria-label],[placeholder]')).map((el) => ['alt', 'title', 'aria-label', 'placeholder'].map((a) => el.getAttribute(a) || '').join(' ')).join('\\n')",
      );
      const options = async () => (await page.locator("select option").allInnerTexts()).map((o) => o.trim());

      for (const route of ["/drinks/detoxes/juice", "/drinks/detoxes/tea"]) {
        const want = route.endsWith("juice") ? juices : teas;
        await page.goto(`${site.baseUrl}${route}`);
        await page.getByText(want[0]).first().waitFor({ timeout: 60_000 });
        const text = await body();
        for (const name of want) assert.ok(text.includes(name), `${route} at ${width}px shows "${name}"`);
        noStoredName(text, `${route} at ${width}px`);
        assert.doesNotMatch(text, TREATMENT_COPY, `${route} at ${width}px shows course-of-treatment copy`);
        const opts = await options();
        assert.deepEqual(opts.filter((o) => FOCUS_LABELS.test(o)), [], `${route} at ${width}px offers a focus option`);
        assert.ok(opts.includes(route.endsWith("juice") ? "All Categories" : "All Tea Types") && opts.includes("Sort by Name"), `${route} keeps its other filters: ${opts.join(" | ")}`);
        const badges = (await page.locator(".inline-flex").allInnerTexts()).map((b) => b.trim());
        assert.deepEqual(badges.filter((b) => FOCUS_LABELS.test(b)), [], `${route} at ${width}px shows a focus badge`);

        // Search finds a drink by the name a member reads and by its stored name.
        const search = page.getByPlaceholder(route.endsWith("juice") ? "Search detox juices..." : "Search detox teas...");
        const target = route.endsWith("juice") ? { shown: "Grapefruit Beet Citrus Juice", stored: "liver flush", other: "Cabbage Pear Kefir Juice" }
          : { shown: "Rooibos Ginger Lemon Tea", stored: "rooibos immune", other: "Chamomile Lavender Tea" };
        for (const q of [target.shown.split(" ")[0].toLowerCase(), target.stored]) {
          await search.fill(q);
          await page.waitForFunction((n) => !document.body.innerText.includes(n), target.other, { timeout: 10_000 });
          assert.ok((await body()).includes(target.shown), `${route}: "${q}" finds ${target.shown}`);
        }
        await search.fill(target.shown.split(" ")[0].toLowerCase());

        // Share and Copy use the display name, and no focus label.
        await page.evaluate(() => { (window as unknown as { __shared: unknown[] }).__shared.length = 0; });
        await page.getByRole("button", { name: "Share", exact: true }).first().click();
        await page.getByRole("button", { name: "Copy", exact: true }).first().click();
        await page.waitForFunction(() => (window as unknown as { __shared: unknown[] }).__shared.length >= 2, undefined, { timeout: 10_000 });
        const shared = JSON.stringify(await page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared));
        assert.ok(shared.includes(target.shown), `${route} share/copy names ${target.shown}: ${shared}`);
        noStoredName(shared, `${route} share/copy`);
        for (const label of ["Liver Support", "Immune", "Deep Cleanse"]) assert.ok(!shared.includes(label), `${route} share/copy says ${label}`);

        // Every other tab, too.
        for (const tab of route.endsWith("juice") ? ["Detox Types", "Featured"] : ["Tea Types", "Featured"]) {
          await page.getByRole("button", { name: tab }).first().click();
          await page.waitForTimeout(300);
          const tabText = await body();
          noStoredName(tabText, `${route} "${tab}" at ${width}px`);
          assert.doesNotMatch(tabText, TREATMENT_COPY, `${route} "${tab}" at ${width}px shows course-of-treatment copy`);
        }

        // Opening the card still lands on the stored slug's page, which shows the display name.
        await page.getByRole("button", { name: "Browse All" }).first().click();
        await search.fill(target.shown.split(" ")[0].toLowerCase());
        await page.getByText(target.shown).first().click();
        const slug = target.stored.includes("liver") ? "liver-flush-tonic" : "rooibos-immune-defense";
        await page.waitForURL(`**/drinks/recipe/${slug}`, { timeout: 30_000 });
        await page.getByText(target.shown).first().waitFor({ timeout: 30_000 });
        noStoredName(await body(), `/drinks/recipe/${slug} at ${width}px`);
      }

      // The check itself sees a stored name that is only in an attribute.
      await page.evaluate("document.body.insertAdjacentHTML('beforeend', '<img alt=\"Liver Flush Tonic\" id=\"c6-probe\">')");
      assert.ok((await body()).includes("Liver Flush Tonic"), "a stored name in an alt attribute is seen");
      await page.evaluate("document.getElementById('c6-probe').remove()");
      // And a treatment-like Best Time value that is only in an attribute.
      await page.evaluate("document.body.insertAdjacentHTML('beforeend', '<span title=\"Morning or when feeling run down\" id=\"c6-probe-time\"></span>')");
      assert.match(await body(), TREATMENT_COPY, "a Best Time value in a title attribute is seen");
      await page.evaluate("document.getElementById('c6-probe-time').remove()");

      // Old links: every renamed record's page opens and shows its display name.
      for (const { stored, shown } of RENAMED) {
        const slug = stored.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
        await page.goto(`${site.baseUrl}/drinks/recipe/${slug}`);
        await page.getByText(shown).first().waitFor({ timeout: 30_000 });
        noStoredName(await body(), `/drinks/recipe/${slug} at ${width}px`);
      }

      // The hub's picks read the display names and keep their links.
      await page.goto(`${site.baseUrl}/drinks/detoxes`);
      await page.getByText("Detox Picks").first().waitFor({ timeout: 60_000 });
      for (const [shown, href] of [["Kale Cucumber Apple Juice", "/drinks/recipe/green-cleanse-elixir"], ["Dandelion Burdock Tea", "/drinks/recipe/dandelion-root-cleanse"]]) {
        const link = page.locator(`a[href="${href}"]`);
        assert.equal(await link.count(), 1, `the hub still links ${href}`);
        assert.ok((await link.innerText()).includes(shown), `the hub's ${href} reads "${shown}"`);
      }
      assert.ok(!(await body()).includes("Green Cleanse Elixir") && !(await body()).includes("Dandelion Root Cleanse"), `the hub at ${width}px shows a stored name`);
      await context.close();
    }
  } finally {
    await browser.close();
    await site.close();
  }
});

/**
 * C8 (GPT's exact-head review of #1959, item 2, 2026-12-26 18:38 UTC, `pullrequestreview-6516393423`; `…KhTCFm`): the detox hub offers
 * no cleanse program. Its 1-, 3- and 7-day plans (a schedule, "6 servings per day", "Slowly reintroduce solid foods") read as a course
 * of treatment, and starting one awarded 100–500 points and stored the program's id. For launch they are hidden, not replaced:
 *
 * - no program card, start button, schedule, modal, tips for "your cleanse", or the hard-coded "12 Cleanse Programs" tile;
 * - the category cards keep Calories, not "Duration" ("1-3 days") or "Guided";
 * - pressing every button left on the page, as a guest and as a member, sends no write, awards no points, and does not start a program;
 * - nothing a member already has is touched: a stored `detox-started-programs` (guest) is left exactly as it was, the member's
 *   `activeCleanseProgramIds` is never written, and their points stay what they were;
 * - browsing still works: every category card links to its page, which lists its drinks, and the search box takes input.
 */
const PROGRAM_COPY = /Cleanse Programs?\b|Start \d-Day Cleanse|Start Program|Program Active|Program Started|XP earned|servings per day|juice servings|During Your Cleanse|After Completing|Before You Start|reintroduce solid foods|mini-cleanses|Herbal regimen|\bDuration\b|\bGuided\b/i;
// Progress already earned before this change (Greptile on #1966): it must survive loading the hub and pressing every button.
const C8_EARNED = { totalDrinksMade: 7, totalPoints: 340, level: 2, currentStreak: 1, achievements: [], favoriteCategories: [], dailyGoalProgress: 20 };
const C8_MEMBER = {
  id: "c8-member", username: "c8member", email: "c8member@example.test", displayName: "C8 Member", bio: "", avatar: null,
  isPrivate: false, isChef: false, specialty: null, cateringEnabled: false, cateringLocation: null, cateringLatitude: null,
  cateringLongitude: null, cateringRadius: null, cateringBio: null, cateringAvailable: false, createdAt: "2026-12-01T00:00:00.000Z",
};

(built ? test : test.skip)("C8: the detox hub offers no cleanse program, cannot start one or award points, leaves stored programs alone, and still browses", async () => {
  const { chromium } = await import("playwright");
  const site = await serveDist();
  const browser = await chromium.launch();
  try {
    for (const width of [320, 390, 1280]) {
      for (const who of ["guest", "member"] as const) {
        const context = await browser.newContext({ viewport: { width, height: 900 } });
        await context.addInitScript(`
          if (!sessionStorage.getItem("c8-seeded")) {
            sessionStorage.setItem("c8-seeded", "1");
            localStorage.setItem("detox-started-programs", JSON.stringify(["1-day"]));
            localStorage.setItem("drinksUserProgress.v2", JSON.stringify(${JSON.stringify(C8_EARNED)}));
          }
        `);
        const page = await context.newPage();
        const writes: string[] = [];
        let statsReads = 0;
        await page.route("**/api/**", (route) => {
          const req = route.request();
          const p = new URL(req.url()).pathname;
          if (req.method() !== "GET") writes.push(`${req.method()} ${p}`);
          if (p === "/api/auth/me") {
            return who === "member"
              ? route.fulfill({ contentType: "application/json", body: JSON.stringify({ success: true, user: C8_MEMBER }) })
              : route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
          }
          if (p === `/api/drinks/user-drink-stats/${C8_MEMBER.id}`) {
            statsReads++;
            return route.fulfill({ contentType: "application/json", body: JSON.stringify({ stats: { activeCleanseProgramIds: ["3-day"] } }) });
          }
          return route.fulfill({ contentType: "application/json", body: "[]" });
        });
        const body = async () => (await page.locator("body").innerText()) + "\n" + await page.evaluate(
          "document.title + '\\n' + Array.from(document.querySelectorAll('[alt],[title],[aria-label],[placeholder]')).map((el) => ['alt', 'title', 'aria-label', 'placeholder'].map((a) => el.getAttribute(a) || '').join(' ')).join('\\n')",
        );
        const where = `/drinks/detoxes as a ${who} at ${width}px`;

        await page.goto(`${site.baseUrl}/drinks/detoxes`);
        await page.getByText("Detox Picks").first().waitFor({ timeout: 60_000 });
        await page.getByText("Browse Detox Types").first().waitFor({ timeout: 30_000 });
        await page.waitForTimeout(500);
        const before = await page.evaluate("JSON.stringify({ programs: localStorage.getItem('detox-started-programs'), progress: JSON.parse(localStorage.getItem('drinksUserProgress.v2') || 'null') })");

        assert.doesNotMatch(await body(), PROGRAM_COPY, `${where} shows program copy`);
        assert.equal(await page.locator(".fixed.inset-0").count(), 0, `${where} has a modal open`);

        // Press every visible button that is not a link to another page, each on a freshly loaded hub so that a menu or overlay one
        // button opens cannot block the next (Greptile on #1966). A button that cannot be pressed fails the test.
        const buttons = page.locator("button:not(a button)");
        const n = await buttons.count();
        let pressed = 0;
        for (let i = 0; i < n; i++) {
          if (i > 0) { await page.goto(`${site.baseUrl}/drinks/detoxes`); await page.getByText("Browse Detox Types").first().waitFor({ timeout: 30_000 }); }
          const b = buttons.nth(i);
          if (!(await b.isVisible())) continue;
          const label = ((await b.innerText()) || (await b.getAttribute("aria-label")) || `button ${i}`).trim();
          await b.click({ timeout: 5_000 }).catch((e: Error) => { throw new Error(`${where}: could not press "${label}": ${e.message.split("\n")[0]}`); });
          pressed++;
          await page.waitForTimeout(200);
          assert.doesNotMatch(await body(), PROGRAM_COPY, `${where}: pressing "${label}" showed program copy`);
          assert.equal(await page.locator(".fixed.inset-0").filter({ hasText: /Cleanse|Program|Schedule/i }).count(), 0, `${where}: pressing "${label}" opened a program modal`);
        }
        assert.ok(pressed >= 1, `${where}: pressed no button`);
        await page.goto(`${site.baseUrl}/drinks/detoxes`);
        await page.getByText("Browse Detox Types").first().waitFor({ timeout: 30_000 });
        await page.waitForTimeout(500);
        assert.doesNotMatch(await body(), PROGRAM_COPY, `${where} shows program copy after pressing every button`);
        assert.equal(await page.locator(".fixed.inset-0").count(), 0, `${where} opened a modal`);
        assert.deepEqual(writes, [], `${where} sent a write`);
        const after = await page.evaluate("JSON.stringify({ programs: localStorage.getItem('detox-started-programs'), progress: JSON.parse(localStorage.getItem('drinksUserProgress.v2') || 'null') })");
        const b4 = JSON.parse(before as string), af = JSON.parse(after as string);
        assert.equal(af.programs, JSON.stringify(["1-day"]), `${where}: a stored program list is left exactly as it was`);
        assert.equal(b4.progress?.totalPoints, C8_EARNED.totalPoints, `${where}: points already earned were changed on load`);
        assert.equal(b4.progress?.totalDrinksMade, C8_EARNED.totalDrinksMade, `${where}: drinks already made were changed on load`);
        assert.equal(af.progress?.totalPoints, C8_EARNED.totalPoints, `${where} awarded points`);
        assert.equal(af.progress?.totalDrinksMade, C8_EARNED.totalDrinksMade, `${where} counted a drink made`);
        // The member's stored program ids are not even read any more; they stay in the database as they are.
        assert.equal(statsReads, 0, `${where} read the member's cleanse programs`);

        // Browsing still works: each category card links to its page, which lists drinks; the search box takes input.
        for (const [href, drink] of [["/drinks/detoxes/juice", "Sunset Serenity Juice"], ["/drinks/detoxes/tea", "Search detox teas..."], ["/drinks/detoxes/water", "Lemon Ginger Detox"]]) {
          await page.goto(`${site.baseUrl}/drinks/detoxes`);
          await page.getByText("Browse Detox Types").first().waitFor({ timeout: 30_000 });
          // The category card itself (its badge reads "N recipes"); the header menu also links these pages, hidden at narrow widths.
          const link = page.locator(`a[href="${href}"]`).filter({ hasText: /\d+ recipes/ });
          assert.equal(await link.count(), 1, `${where} links ${href}`);
          await link.click();
          await page.waitForURL(`**${href}`, { timeout: 30_000 });
          await page.getByText(drink).or(page.getByPlaceholder(drink)).first().waitFor({ timeout: 60_000 });
        }
        await page.goto(`${site.baseUrl}/drinks/detoxes`);
        const search = page.getByPlaceholder("Search all drinks or find detox inspiration...");
        await search.fill("ginger");
        assert.equal(await search.inputValue(), "ginger", `${where}: the search box takes input`);
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await site.close();
  }
});

/**
 * C7 (GPT's 17:37 UTC decision, second slice; `…KhTDiS`): the drinks hub's "Continue where you left off", "Because of your activity" and
 * "For you" rows and the remix page read canonical drinks by slug, so they show a renamed detox drink under its display name; the
 * stored slugs in the browser are untouched. (Collections, trending, challenges and search are projected on the server and tested in
 * `drink-collection-premium-access` S and `search-drink-enter-routing` E4.)
 */
(built ? test : test.skip)("C7: the drinks hub's personal rows and the remix page show display names for renamed detox drinks", async () => {
  const { chromium } = await import("playwright");
  const slugOf = (stored: string) => stored.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const recent = RENAMED.slice(0, 10);
  // "Because of your activity" takes the server's recommendations first (three renamed drinks), then fills from the browser's own
  // remixed drinks (three more renamed ones), so both of its paths render a renamed drink.
  const recommended = RENAMED.slice(10, 13);
  const remixed = RENAMED.slice(13, 16);
  const site = await serveDist({ "/api/drinks/recommended": { items: recommended.map((r) => ({ slug: slugOf(r.stored) })) } });
  const browser = await chromium.launch();
  try {
    for (const width of [320, 390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const seeded = JSON.stringify(recent.map((r) => slugOf(r.stored)));
      const activity = JSON.stringify({ streakDays: 1, lastActiveDate: new Date().toISOString().slice(0, 10), recentViewedSlugs: recent.map((r) => slugOf(r.stored)),
        recentViewedCategories: [], recentViewedCreators: [], recentRemixedSlugs: remixed.map((r) => slugOf(r.stored)) });
      await context.addInitScript(`
        if (!sessionStorage.getItem("c7-seeded")) {
          localStorage.setItem("chefsire:drinks:recently-viewed", ${JSON.stringify(seeded)});
          localStorage.setItem("chefsire:drinks:activity", ${JSON.stringify(activity)});
          sessionStorage.setItem("c7-seeded", "1");
        }
      `);
      const page = await context.newPage();
      const pageText = async () => (await page.locator("body").innerText()) + "\n" + await page.evaluate(
        "Array.from(document.querySelectorAll('[alt],[title],[aria-label]')).map((el) => ['alt', 'title', 'aria-label'].map((a) => el.getAttribute(a) || '').join(' ')).join('\\\\n')",
      );
      await page.goto(`${site.baseUrl}/drinks`);
      await page.getByText("Continue where you left off").first().waitFor({ timeout: 60_000 });
      await page.getByText(recent[0].shown).first().waitFor({ timeout: 30_000 });
      await page.waitForTimeout(1_000);
      const text = await pageText();
      for (const { shown } of recent) assert.ok(text.includes(shown), `/drinks at ${width}px shows "${shown}" in recently viewed`);
      const because = await page.locator("div.rounded-lg, div.rounded-xl").filter({ has: page.getByText("Because of your activity", { exact: true }) }).last().innerText();
      for (const { shown } of [...recommended, ...remixed]) assert.ok(because.includes(shown), `"Because of your activity" at ${width}px shows "${shown}": ${because}`);
      for (const { stored } of RENAMED) assert.ok(!text.includes(stored), `/drinks at ${width}px shows the stored name "${stored}"`);
      // The saved slugs are what they were.
      assert.equal(await page.evaluate(`localStorage.getItem("chefsire:drinks:recently-viewed")`), seeded);

      await page.goto(`${site.baseUrl}/drinks/submit?remix=liver-flush-tonic`);
      await page.getByText("Original drink: Grapefruit Beet Citrus Juice").first().waitFor({ timeout: 60_000 });
      const remixText = await pageText();
      assert.ok(!remixText.includes("Liver Flush Tonic"), `the remix page at ${width}px shows the stored name`);
      const values = await page.locator("input").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
      assert.ok(values.some((v) => v.startsWith("Grapefruit Beet Citrus Juice")), `the draft's default name: ${JSON.stringify(values)}`);
      assert.ok(!values.some((v) => v.includes("Liver Flush Tonic")), `a draft field holds the stored name: ${JSON.stringify(values)}`);
      await context.close();
    }
  } finally {
    await browser.close();
    await site.close();
  }
});

/**
 * C9 (GPT's 21:38 UTC follow-up on #1536, 2026-12-26; `…KhTCFm`): no timing, frequency or absorption copy that reads as a course of
 * treatment, anywhere a member can read the detox drinks.
 *
 * - The water page's "Best Time" and "Duration" rows are gone (they were on every card). The stored fields are unchanged.
 * - The juice page's Gentle card names no frequency ("everyday drinking", "Everyday"), only taste.
 * - A juice's or tea's `specialInstructions` is shown through one exact-key projection: timing around meals, stress or sleep, "2-3 times
 *   daily during cleanse" and "for maximum absorption" are not shown; a preparation step keeps its step and loses its claim; cautions
 *   ("Consult a healthcare provider …", "Stain alert …") and every unlisted instruction pass through as stored.
 *   "after meals" alone is not matched: "Soothing mint tea for after meals" is a description #1948's claims review kept (put to GPT).
 *   Measured 2026-12-26 on `main` (`3d0ca4cb`): no page shows these instructions today. "Open Recipe" always goes to the canonical page,
 *   whose steps are generic, so the pages' own RecipeKit cannot open. The projection is what keeps them out if that changes; C9a proves it.
 */
const TIMING_CLAIMS = /\bBest Time\b|\bDuration\b|\d+ hours? after meals|before main meals|during cleanse|stressful events|empty stomach|before bedtime|enzyme activity|fiber benefits|probiotic benefits|turmeric absorption|everyday drinking|\bEveryday\b/i;

test("C9a: the instruction projection drops treatment timing and claims, keeps preparation and cautions, and passes the rest through", async () => {
  const juice = await readFile(path.join(ROOT, "client/src/data/drinks/detoxes/juice.ts"), "utf8");
  const tea = await readFile(path.join(ROOT, "client/src/data/drinks/detoxes/tea.ts"), "utf8");
  const stored = [...(juice + tea).matchAll(/specialInstructions:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.equal(stored.length, 21, "twelve juice and nine tea instructions were read");
  for (const key of DETOX_INSTRUCTIONS_PROJECTED) assert.ok(stored.includes(key), `"${key}" is a stored instruction (exact key)`);
  for (const s of stored) {
    const shown = detoxInstructionDisplay(s);
    if (shown !== null) assert.doesNotMatch(shown, TIMING_CLAIMS, `"${s}" is shown as "${shown}"`);
  }
  // Preparation kept, claim gone.
  assert.equal(detoxInstructionDisplay("Add kefir after juicing for probiotic benefits"), "Add kefir after juicing");
  assert.equal(detoxInstructionDisplay("Add black pepper to enhance turmeric absorption"), "Add a pinch of black pepper");
  // All four, so that no preparation step can be dropped to null unnoticed (Greptile on #1971).
  assert.equal(detoxInstructionDisplay("Add chia seeds after juicing for fiber benefits"), "Add chia seeds after juicing");
  assert.equal(detoxInstructionDisplay("Drink immediately after juicing for maximum enzyme activity"), "Drink immediately after juicing");
  const steps = DETOX_INSTRUCTIONS_PROJECTED.filter((k) => detoxInstructionDisplay(k) !== null);
  assert.equal(steps.length, 4, `four preparation steps are kept: ${steps.join(" | ")}`);
  // Cautions and plain preparation pass through exactly.
  for (const keep of ["Consult a healthcare provider before starting any cleanse", "Stain alert: beet juice can temporarily color urine", "Do not oversteep to avoid bitterness", "Best fresh; drink soon after juicing"]) {
    assert.ok(stored.includes(keep), `"${keep}" is stored`);
    assert.equal(detoxInstructionDisplay(keep), keep, `"${keep}" passes through`);
  }
  for (const other of ["", "Best consumed 2 hours after meals ", "constructor", "toString"]) {
    assert.equal(detoxInstructionDisplay(other), other || null, `"${other}" passes through`);
  }
  assert.equal(detoxInstructionDisplay(undefined), null);
  // Both pages build their RecipeKit steps through it, and nothing else renders the stored field.
  for (const page of ["juice", "tea"]) {
    const src = await readFile(path.join(ROOT, `client/src/pages/drinks/detoxes/${page}/index.tsx`), "utf8");
    assert.match(src, new RegExp(`detoxInstructionDisplay\\(${page}\\.specialInstructions\\)`), `${page} projects its instructions`);
    assert.doesNotMatch(src.replace(/detoxInstructionDisplay\([a-z]+\.specialInstructions\)/g, ""), /\.specialInstructions\b(?!\s*\?)/, `${page} renders specialInstructions directly`);
  }
});

(built ? test : test.skip)("C9b: the built detox pages and their drinks' pages show no treatment timing, frequency or absorption copy", async () => {
  const { chromium } = await import("playwright");
  const site = await serveDist();
  const browser = await chromium.launch();
  const canonical = JSON.parse(await readFile(path.join(ROOT, "client/src/generated/drink-canonical.json"), "utf8")).entries
    .filter((e: { sourceRoute?: string }) => /^\/drinks\/detoxes\/(juice|tea|water)$/.test(e.sourceRoute ?? "")) as { slug: string; sourceRoute: string }[];
  assert.ok(canonical.length >= 21, `the detox drinks' pages were read: ${canonical.length}`);
  try {
    for (const width of [320, 390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      const body = async () => (await page.locator("body").innerText()) + "\n" + await page.evaluate(
        "Array.from(document.querySelectorAll('[alt],[title],[aria-label],[placeholder]')).map((el) => ['alt', 'title', 'aria-label', 'placeholder'].map((a) => el.getAttribute(a) || '').join(' ')).join('\\n')",
      );
      for (const [route, ready, tabs] of [
        ["/drinks/detoxes/water", "Lemon Ginger Detox", ["Water Types", "Featured"]],
        ["/drinks/detoxes/juice", "Sunset Serenity Juice", ["Detox Types", "Featured"]],
        ["/drinks/detoxes/tea", "Chamomile Lavender Tea", ["Tea Types", "Featured"]],
      ] as const) {
        await page.goto(`${site.baseUrl}${route}`);
        await page.getByText(ready).first().waitFor({ timeout: 60_000 });
        assert.doesNotMatch(await body(), TIMING_CLAIMS, `${route} at ${width}px`);
        for (const tab of tabs) {
          await page.getByRole("button", { name: tab }).first().click();
          await page.waitForTimeout(300);
          assert.doesNotMatch(await body(), TIMING_CLAIMS, `${route} "${tab}" at ${width}px`);
        }
      }
      // The Gentle card still names its taste.
      await page.goto(`${site.baseUrl}/drinks/detoxes/juice`);
      await page.getByRole("button", { name: "Detox Types" }).first().click();
      await page.getByText("Mild juices with light flavors").first().waitFor({ timeout: 30_000 });
      if (width === 390) {
        for (const { slug } of canonical) {
          await page.goto(`${site.baseUrl}/drinks/recipe/${slug}`);
          await page.locator("h1, h2").first().waitFor({ timeout: 30_000 });
          await page.waitForTimeout(200);
          assert.doesNotMatch(await body(), TIMING_CLAIMS, `/drinks/recipe/${slug}`);
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
    await site.close();
  }
});

// CHE-6: navigating to the submit form without its remix query must not publish
// the prior source or its pending photo. All requests here use disposable fixtures.
(built ? test : test.skip)("drink remix photo and attribution follow the current submit query at phone width", async () => {
  const { chromium } = await import("playwright");
  const site = await serveDist();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, serviceWorkers: "block" });
  let releaseUpload: () => void = () => {};
  let releaseSource: () => void = () => {};
  let releaseSuccess: () => void = () => {};
  let releaseFailure: () => void = () => {};
  try {
    await context.routeWebSocket("**/*", socket => socket.close());
    const page = await context.newPage();
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4TcAAAAASUVORK5CYII=", "base64");
    const posts: Record<string, unknown>[] = [];
    const heldUpload = new Promise<void>(resolve => { releaseUpload = resolve; });
    const heldSource = new Promise<void>(resolve => { releaseSource = resolve; });
    const heldSuccess = new Promise<void>(resolve => { releaseSuccess = resolve; });
    const heldFailure = new Promise<void>(resolve => { releaseFailure = resolve; });
    let uploadStarted = false;
    let sourceStarted = false;
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== site.baseUrl) return route.abort();
      if (url.pathname === "/approved.png") return route.fulfill({ contentType: "image/png", body: png });
      if (url.pathname.startsWith("/api/drinks/user/")) {
        const slug = url.pathname.split("/").pop();
        if (slug === "held-source") {
          sourceStarted = true;
          await heldSource;
        }
        return route.fulfill({ json: { ok: true, recipe: {
          slug, name: slug, category: "smoothies", ingredients: ["fruit"], instructions: ["blend"],
          image: "/approved.png", imageReusable: slug === "public-fixture",
        } } });
      }
      if (url.pathname === "/api/upload/image") {
        assert.ok(request.postDataBuffer()?.includes(png), "real picker sends PNG bytes");
        uploadStarted = true;
        await heldUpload;
        return route.fulfill({ json: { url: "/uploads/stale-fixture.png" } });
      }
      if (url.pathname === "/api/drinks/submit") {
        const payload = request.postDataJSON();
        posts.push(payload);
        if (payload.name === "held-source") {
          await heldSuccess;
          return route.fulfill({ json: { recipe: { slug: "older-success" } } });
        }
        if (payload.name === "Old challenge draft") {
          await heldFailure;
          return route.fulfill({ status: 400, json: { error: "Old draft failed" } });
        }
        return route.fulfill({ json: { recipe: { slug: "submitted-fixture" } } });
      }
      if (url.pathname === "/api/auth/me") return route.fulfill({ json: { success: true, user: C8_MEMBER } });
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 401, json: {} });
      if (request.method() !== "GET") return route.abort();
      return route.continue();
    });
    const name = page.locator("input[required]").first();
    await page.goto(site.baseUrl + "/drinks/recipe/public-fixture?community=1");
    await page.getByRole("button", { name: "Remix", exact: true }).tap();
    await page.getByText("Reuse the original photo if it is publicly available.").waitFor();
    const chooserPromise = page.waitForEvent("filechooser");
    await page.locator("#drink-photo").tap();
    await (await chooserPromise).setFiles({ name: "fixture.png", mimeType: "image/png", buffer: png });
    await page.getByText("Uploading photo…").waitFor();
    await page.getByRole("button", { name: "Submit a Drink Recipe", exact: true }).tap();
    await page.waitForURL(site.baseUrl + "/drinks/submit");
    await page.getByText("Original drink changed. Your previous draft and photo were cleared.").waitFor();
    assert.equal(await name.inputValue(), "");
    await page.goBack();
    await page.getByText("Reuse the original photo if it is publicly available.").waitFor();
    assert.equal(await name.inputValue(), "public-fixture");
    await page.goForward();
    await page.waitForURL(site.baseUrl + "/drinks/submit");
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("input[required]")?.value === "");
    assert.ok(uploadStarted);
    const response = page.waitForResponse("**/api/upload/image");
    releaseUpload();
    await response;
    await name.fill("New manual draft");
    // A challenge-only query update is not a change of original and must keep manual text.
    await page.evaluate(() => history.pushState({}, "", "/drinks/submit?challenge=fixture-challenge"));
    await page.getByText("Challenge:", { exact: false }).waitFor();
    assert.equal(await name.inputValue(), "New manual draft");
    await page.getByRole("button", { name: "Submit Recipe", exact: true }).tap();
    await page.waitForURL(site.baseUrl + "/drinks/recipe/submitted-fixture");
    assert.equal(posts.length, 1);
    assert.equal(posts[0].name, "New manual draft");
    assert.equal(posts[0].remixedFromSlug, undefined);
    assert.equal(posts[0].challengeSlug, "fixture-challenge");
    assert.equal(posts[0].image, "");
    assert.equal(posts[0].inheritImage, false);

    // A pending original must not accept edits that its response will overwrite.
    const sourceRequest = page.waitForRequest("**/api/drinks/user/held-source");
    await page.goto(site.baseUrl + "/drinks/submit?remix=held-source");
    await sourceRequest;
    await page.getByText("Loading remix template…").waitFor();
    assert.ok(sourceStarted);
    const controls = page.locator("form").filter({ has: page.locator("#drink-photo") }).locator("input, textarea, button");
    assert.ok((await controls.count()) > 10);
    assert.ok(await controls.evaluateAll(els => els.every(el => el.matches(":disabled"))));
    releaseSource();
    await page.getByText("Original drink: held-source").waitFor();
    assert.ok(await name.isEnabled());
    assert.equal(await name.inputValue(), "held-source");

    // Already-sent POST may succeed; its late result cannot navigate the newer draft away.
    const successRequest = page.waitForRequest("**/api/drinks/submit");
    await page.getByRole("button", { name: "Submit Recipe", exact: true }).tap();
    await successRequest;
    await page.getByRole("button", { name: "Submit a Drink Recipe", exact: true }).tap();
    await page.getByText("Your earlier submission may still complete.", { exact: false }).waitFor();
    assert.equal(await name.inputValue(), "");
    assert.ok(await name.isEnabled());
    await name.fill("Old challenge draft");
    const successResponse = page.waitForResponse("**/api/drinks/submit");
    releaseSuccess();
    await (await successResponse).finished();
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>("input[required]")?.value === "Old challenge draft");
    assert.equal(page.url(), site.baseUrl + "/drinks/submit");

    // A stale failure from a challenge-only change must not set the current error/lock,
    // and the manual text must survive the challenge navigation.
    const failureRequest = page.waitForRequest("**/api/drinks/submit");
    await page.getByRole("button", { name: "Submit Recipe", exact: true }).tap();
    await failureRequest;
    await page.evaluate(() => history.pushState({}, "", "/drinks/submit?challenge=new-challenge"));
    await page.getByText("new-challenge", { exact: true }).waitFor();
    assert.equal(await name.inputValue(), "Old challenge draft");
    await name.fill("New challenge draft");
    const failureResponse = page.waitForResponse("**/api/drinks/submit");
    releaseFailure();
    await (await failureResponse).finished();
    // Two animation frames let React commit the completion before inspecting the UI.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.equal(await page.getByText("Old draft failed", { exact: true }).count(), 0);
    assert.equal(await name.inputValue(), "New challenge draft");
    await page.getByRole("button", { name: "Submit Recipe", exact: true }).tap();
    await page.waitForURL(site.baseUrl + "/drinks/recipe/submitted-fixture");
    assert.equal(posts.length, 4);
    assert.equal(posts[3].challengeSlug, "new-challenge");
    assert.equal(posts[3].name, "New challenge draft");
  } finally {
    releaseUpload();
    releaseSource();
    releaseSuccess();
    releaseFailure();
    await context.close();
    await browser.close();
    await site.close();
  }
});
