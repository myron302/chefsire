/**
 * Allergen wording on Pantry and Allergy Profiles: no promise of a safety check that does not exist, and no failed or empty check
 * that looks like a clean result. Real Chromium, on the BUILT client (dist/public, which CI builds first), through the app's real
 * routes and its real session check; the browser answers the API, so no account anywhere is read or changed.
 *
 * GPT, #1536, 2026-12-26 09:40 ET (after accepting #1952). On `main` at ebc76fd4:
 *   - Allergy Profiles said "Manage allergen profiles for your family and check recipe safety", and its info card promised
 *     "safety warnings when viewing recipes or scanning product barcodes". No page calls either check; the page manages records.
 *   - Pantry's only allergen check (`GET /api/allergies/pantry/check`) is a text match against each item's name and notes, and
 *     the page said nothing about that, so an item with no badge read as checked and clear.
 *   - `fetchAllergenWarnings` turned any failed answer into `{ warnings: [] }`, so a 500 showed every item with no badge, exactly
 *     as if the check had run and found nothing.
 *
 * This proves, at 320, 390 and 1280 px:
 *   P1 a listed match still shows its badge on that item only, and the limits note is on screen, uncovered, with no sideways scroll;
 *   P2 a failed check (500) says it failed, shows no badge, and "Try again" asks again and shows the badge once the check works;
 *   P3 a check that runs and matches nothing shows no failure, and the limits note still says no badge does not mean safe;
 *   P4 a 200 answer without a warnings list is a failure, not "no warnings";
 *   P5 a check that worked and then a refresh that fails keeps the earlier badge and still says the check failed;
 *   A1 Allergy Profiles promises no recipe or barcode check and says what the badges are, on screen, with no sideways scroll.
 * Every page is also checked for affirmative safety wording.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { Locator, Page } from "playwright";
import {
  ALLERGY_PROFILES_INFO,
  ALLERGY_PROFILES_SUBTITLE,
  PANTRY_ALLERGEN_CHECK_FAILED,
  PANTRY_ALLERGEN_MATCH_LIMITS,
} from "../../lib/allergen-warning-copy";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const DIST = path.join(ROOT, "dist", "public");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };
const built = fs.existsSync(path.join(DIST, "index.html"));
if (!built) console.log("# dist/public/index.html is missing (run `npm run build` first) -- allergen wording check skipped");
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

const MEMBER = {
  id: "member-synthetic-allergen", username: "synthpantry", email: "synthpantry@example.test", displayName: "Synth Pantry", bio: "",
  avatar: null, isPrivate: false, isChef: false, createdAt: "2026-12-01T00:00:00.000Z",
};
const ITEMS = [
  { id: "item-peanut", userId: MEMBER.id, name: "Peanut butter", category: "Spreads", quantity: "1", unit: "jar", location: "Pantry", expirationDate: null, notes: null, isRunningLow: false, householdId: null },
  { id: "item-rice", userId: MEMBER.id, name: "Rice", category: "Grains", quantity: "2", unit: "kg", location: "Pantry", expirationDate: null, notes: null, isRunningLow: false, householdId: null },
];
const MATCH = { warnings: [{ itemId: "item-peanut", itemName: "Peanut butter", allergen: "Peanuts", severity: "severe", memberName: "Sam", memberId: "fm-1" }] };
const BADGE = "Peanuts (Sam)";

/** Affirmative safety wording no allergen surface may carry. A "does not mean … safe" clause is a denial and is removed first. */
const AFFIRMATIVE = /\b(is|are|looks?) safe\b|\bsafe (for|to eat)\b|\ballergen[- ]free\b|\bno allergens\b|\bcheck (recipe|product)s? safety\b|\bsafety warnings when\b|\bwhen viewing recipes\b|\bscanning product barcodes\b/i;

type Check = { status: number; body: unknown };

async function open(browser: import("playwright").Browser, baseUrl: string, viewport: { width: number; height: number }, url: string, checks: Check[], options: { clock?: boolean } = {}) {
  const context = await browser.newContext({ viewport, baseURL: baseUrl });
  const page = await context.newPage();
  // With a controllable clock the page's one-minute refresh can be brought forward instead of waited for.
  if (options.clock) await page.clock.install();
  let checkCalls = 0;
  await page.route("**/api/**", (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (p === "/api/auth/me") return json({ success: true, user: MEMBER });
    if (p === "/api/pantry/items") return json({ items: ITEMS });
    if (p === "/api/pantry/household") return json({ household: null });
    if (p === "/api/pantry/expiring-soon") return json({ items: [] });
    if (p === "/api/allergies/family-members") return json({ members: [] });
    if (p === "/api/allergies/pantry/check") {
      const answer = checks[Math.min(checkCalls, checks.length - 1)];
      checkCalls += 1;
      return json(answer.body, answer.status);
    }
    return route.fulfill({ contentType: "application/json", body: "[]" });
  });
  await page.goto(url);
  return { context, page, checkCalls: () => checkCalls };
}

const card = (page: Page, name: string) => page.locator("div.overflow-hidden", { has: page.getByRole("heading", { name, exact: true }) });

async function onScreenAndUncovered(page: Page, locator: Locator, what: string, width: number) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  assert.ok(box, `${what} has a box`);
  assert.ok(box!.x >= 0 && box!.x + box!.width <= width + 0.5, `${what} fits the width: ${JSON.stringify(box)}`);
  const hit = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && (el === top || el.contains(top));
  });
  assert.ok(hit, `${what} is not covered by anything`);
}

async function noSidewaysScroll(page: Page, where: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 0, `${where} scrolls sideways by ${overflow}px`);
}

/** The affirmative safety wording in `text`, or null. Only the exact denial "does not mean a(n) food/item is safe (for anyone)" is
 *  dropped first, so a claim placed beside a looser denial ("this does not mean anything; rice is safe") is still caught. */
function affirmativeSafety(text: string): string | null {
  const judged = text.replace(/\bdoes not mean an? (?:item|food) is safe(?: for anyone)?(?=[.:;,]|\s|$)/gi, " ");
  return judged.match(AFFIRMATIVE)?.[0] ?? null;
}

async function noAffirmativeSafety(page: Page, where: string) {
  const hit = affirmativeSafety(await page.locator("body").innerText());
  assert.equal(hit, null, `${where} must not say anything is safe or promise a safety check: "${hit}"`);
}

test("the safety-wording scan drops only the exact denial", () => {
  assert.equal(affirmativeSafety(PANTRY_ALLERGEN_MATCH_LIMITS), null);
  assert.equal(affirmativeSafety(ALLERGY_PROFILES_INFO), null);
  assert.equal(affirmativeSafety(PANTRY_ALLERGEN_CHECK_FAILED), null);
  assert.equal(affirmativeSafety("This does not mean anything; rice is safe."), "is safe");
  assert.equal(affirmativeSafety("No badge does not mean an item is safe. Rice is safe for all family members."), "is safe");
  assert.equal(affirmativeSafety("This product is allergen-free"), "allergen-free");
});

for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  browserTest(`allergen warnings are honest on Pantry and Allergy Profiles at ${viewport.width}px`, async () => {
    const { chromium } = await import("playwright");
    const site = await serveDist();
    const browser = await chromium.launch();
    try {
      // P1: a listed match.
      {
        const { context, page } = await open(browser, site.baseUrl, viewport, "/pantry", [{ status: 200, body: MATCH }]);
        await card(page, "Peanut butter").getByText(BADGE, { exact: true }).waitFor({ timeout: 60_000 });
        assert.equal(await card(page, "Rice").getByText(BADGE).count(), 0, "the badge is on the matching item only");
        const note = page.getByText(PANTRY_ALLERGEN_MATCH_LIMITS, { exact: true });
        assert.equal(await note.count(), 1, "the limits note is shown");
        await onScreenAndUncovered(page, note, "the limits note", viewport.width);
        assert.equal(await page.getByText(PANTRY_ALLERGEN_CHECK_FAILED).count(), 0, "a check that worked is not called failed");
        await noSidewaysScroll(page, "Pantry with a match");
        await noAffirmativeSafety(page, "Pantry with a match");
        await context.close();
      }
      // P2: the check fails, then works on "Try again".
      {
        const { context, page, checkCalls } = await open(browser, site.baseUrl, viewport, "/pantry", [
          { status: 500, body: { message: "Failed to check pantry items" } },
          { status: 500, body: { message: "Failed to check pantry items" } },
          { status: 200, body: MATCH },
        ]);
        const failed = page.getByRole("alert").filter({ hasText: PANTRY_ALLERGEN_CHECK_FAILED });
        await failed.waitFor({ timeout: 60_000 });
        await card(page, "Peanut butter").waitFor();
        assert.equal(await page.getByText(BADGE).count(), 0, "a failed check shows no badge");
        assert.equal(await page.getByText(PANTRY_ALLERGEN_MATCH_LIMITS, { exact: true }).count(), 1, "the limits note stays");
        await onScreenAndUncovered(page, failed.getByText(PANTRY_ALLERGEN_CHECK_FAILED), "the failure notice", viewport.width);
        const retry = failed.getByRole("button", { name: "Try again" });
        await onScreenAndUncovered(page, retry, "Try again", viewport.width);
        await noSidewaysScroll(page, "Pantry with a failed check");
        await noAffirmativeSafety(page, "Pantry with a failed check");
        const before = checkCalls();
        await retry.click();
        await card(page, "Peanut butter").getByText(BADGE, { exact: true }).waitFor({ timeout: 10_000 });
        assert.ok(checkCalls() > before, "Try again asked the server again");
        assert.equal(await page.getByText(PANTRY_ALLERGEN_CHECK_FAILED).count(), 0, "the failure notice clears once the check works");
        await context.close();
      }
      // P5: a check that worked, then a refresh that fails (Greptile on #1955). The badge from the last good check stays, and the
      // failure is still said: the page must not hide either one.
      {
        const { context, page, checkCalls } = await open(browser, site.baseUrl, viewport, "/pantry", [
          { status: 200, body: MATCH },
          { status: 500, body: { message: "Failed to check pantry items" } },
        ], { clock: true });
        await card(page, "Peanut butter").getByText(BADGE, { exact: true }).waitFor({ timeout: 60_000 });
        assert.equal(checkCalls(), 1, "one good check so far");
        await page.clock.fastForward("01:05"); // the minute's refresh fails
        await page.clock.fastForward("00:05"); // and so does its one retry
        const failed = page.getByRole("alert").filter({ hasText: PANTRY_ALLERGEN_CHECK_FAILED });
        await failed.waitFor({ timeout: 10_000 });
        assert.ok(checkCalls() >= 3, `the refresh and its retry were asked for (${checkCalls()} calls)`);
        assert.equal(await card(page, "Peanut butter").getByText(BADGE, { exact: true }).count(), 1, "the badge from the last good check stays");
        await onScreenAndUncovered(page, failed.getByText(PANTRY_ALLERGEN_CHECK_FAILED), "the failure notice after a good check", viewport.width);
        await noAffirmativeSafety(page, "Pantry after a failed refresh");
        await context.close();
      }
      // P3: the check runs and matches nothing.
      {
        const { context, page, checkCalls } = await open(browser, site.baseUrl, viewport, "/pantry", [{ status: 200, body: { warnings: [] } }]);
        await card(page, "Rice").waitFor({ timeout: 60_000 });
        const deadline = Date.now() + 10_000;
        while (checkCalls() === 0 && Date.now() < deadline) await page.waitForTimeout(100);
        assert.ok(checkCalls() > 0, "the check was asked for");
        await page.waitForTimeout(500);
        assert.equal(await page.getByText(BADGE).count(), 0);
        assert.equal(await page.getByText(PANTRY_ALLERGEN_CHECK_FAILED).count(), 0, "no matches is not a failure");
        const note = page.getByText(PANTRY_ALLERGEN_MATCH_LIMITS, { exact: true });
        assert.equal(await note.count(), 1, "with no badges at all, the note still says no badge does not mean safe");
        assert.match(PANTRY_ALLERGEN_MATCH_LIMITS, /No badge does not mean an item is safe/);
        assert.match(PANTRY_ALLERGEN_MATCH_LIMITS, /name and notes/);
        await noAffirmativeSafety(page, "Pantry with no match");
        await context.close();
      }
      // P4: a 200 without a warnings list.
      {
        const { context, page } = await open(browser, site.baseUrl, viewport, "/pantry", [{ status: 200, body: {} }]);
        await page.getByRole("alert").filter({ hasText: PANTRY_ALLERGEN_CHECK_FAILED }).waitFor({ timeout: 60_000 });
        assert.equal(await page.getByText(BADGE).count(), 0);
        await context.close();
      }
      // A1: Allergy Profiles.
      {
        const { context, page } = await open(browser, site.baseUrl, viewport, "/allergies", [{ status: 200, body: { warnings: [] } }]);
        await page.getByRole("heading", { name: "Allergy Profiles" }).waitFor({ timeout: 60_000 });
        assert.equal(await page.getByText(ALLERGY_PROFILES_SUBTITLE, { exact: true }).count(), 1, "the subtitle describes records only");
        const info = page.getByText(ALLERGY_PROFILES_INFO, { exact: true });
        assert.equal(await info.count(), 1, "the info card says what the badges are");
        await onScreenAndUncovered(page, info, "the info card text", viewport.width);
        assert.match(ALLERGY_PROFILES_INFO, /limited text match/);
        assert.match(ALLERGY_PROFILES_INFO, /no badge does not mean a food is safe/);
        await noSidewaysScroll(page, "Allergy Profiles");
        await noAffirmativeSafety(page, "Allergy Profiles");
        await context.close();
      }
    } finally {
      await browser.close();
      await site.close();
    }
  });
}
