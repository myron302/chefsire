import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Built-in recipe data (drinks, pet food, baby food) carries invented rating, review-count and "trending" values.
 * None of it may be shown, used to rank recipes, or turned into a popularity claim. Real review data lives in other
 * pages (excluded below) and in the database.
 */
const PAGES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.resolve(PAGES, "..");
const DIRS = ["drinks", "pet-food", "recipes/baby-food"].map((d) => path.join(PAGES, d));
// Shared code that surfaces built-in drinks outside those folders.
const SHARED = ["components/UniversalSearch.tsx", "contexts/DrinksContext.tsx"].map((f) => path.join(SRC, f));
// Pages in these folders that show REAL, user-submitted reviews.
const REAL_REVIEW_PAGES = new Set(["collection-detail.tsx", "creator-dashboard.tsx"]);

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) tsxFiles(full, out);
    else if (entry.endsWith(".tsx") && !REAL_REVIEW_PAGES.has(entry)) out.push(full);
  }
  return out;
}

const files = [...DIRS.flatMap((d) => tsxFiles(d)), ...SHARED];
const rel = (f: string) => path.relative(SRC, f);

const RULES: Array<[RegExp, string]> = [
  // Ranking by invented values.
  [/<option value="(rating|trending)"/, "rating/trending sort option"],
  [/useState(<[^>]*>)?\((['"])(rating|trending)\2\)/, "defaults to a rating/trending sort"],
  [/\b[ab]\.(rating|reviews)\b[^;\n]*-\s*\(?\s*[ab]\.(rating|reviews)\b/, "sorts by rating or review count"],
  [/includes\((['"])trending\1\)/, "trending filter"],
  // Labels and claims.
  [/Highest Rated|Top Rated|Sort by Rating|Most Popular This Week|Avg Rating|Average Rating/, "rating/popularity label"],
  [/\d\.\d\s*★/, "hardcoded star rating"],
  [/\.trending\s*&&/, "Trending badge"],
  // Rendered values.
  [/\{[\w.?]+\.rating\}|\{[\w.?]+\.metadata\.rating\}/, "renders a rating value"],
  [/\{[\w.?]+\.reviews\}|\breviews<\/span>/, "renders a review count"],
  // A member's own numbers written into the page: the drinks hub showed every visitor "Recipes Created 23, Favorites Saved 89,
  // Recipe Views 2,431, Day Streak 7" from `const userStats = { recipesCreated: 23, ... }` (2026-12-26).
  [/\bconst\s+\w*[Ss]tats\s*=\s*\{\s*\w+\s*:\s*\d/, "hard-coded stats object"],
];

test("built-in recipe pages and shared drink code never rank by, label, or show invented ratings/popularity", () => {
  assert.ok(files.length > 40, `scanned ${files.length} files`);
  const offenders: string[] = [];
  for (const f of files) {
    const s = readFileSync(f, "utf8");
    for (const [re, what] of RULES) if (re.test(s)) offenders.push(`${rel(f)}: ${what}`);
  }
  assert.deepEqual(offenders, []);
});

test("the rules catch the forms that slipped through before", () => {
  const samples = [
    "{cocktail.trending && <Badge className=\"x\">Trending</Badge>}",
    "<div className=\"t\">4.6★</div><div>Avg Rating</div>",
    "{drink.rating}",
    "<span>{drink.reviews} reviews</span>",
    ".sort((a, b) => (b.reviews || 0) - (a.reviews || 0))",
    "if (activeFilters.includes('trending')) {",
    "const userStats = {\n  recipesCreated: 23,",
  ];
  for (const sample of samples) assert.ok(RULES.some(([re]) => re.test(sample)), sample);
});

test("a visitor's drink progress starts at nothing, and the invented starting values are no longer read", async () => {
  const ctx = await import("../../contexts/DrinksContext");
  assert.deepEqual(ctx.INITIAL_USER_PROGRESS, {
    totalDrinksMade: 0, totalPoints: 0, level: 1, currentStreak: 0, achievements: [], favoriteCategories: [], dailyGoalProgress: 0,
  });
  assert.notEqual(ctx.USER_PROGRESS_STORAGE_KEY, "userProgress", "the old key holds the invented values plus later additions");
});

test("the provider leaves legacy progress untouched and restores genuine v2 activity before saving", async () => {
  const React = (await import("react")).default;
  const { act, create } = await import("react-test-renderer");
  const ctx = await import("../../contexts/DrinksContext");
  const legacy = '{"totalDrinksMade":52,"totalPoints":3000,"level":13,"achievements":["First Drink","Real action"]}';
  const storage = new Map<string, string>([["userProgress", legacy]]);
  const reads: string[] = [];
  const writes: Array<[string, string]> = [];
  const removals: string[] = [];
  const priorStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem(key: string) {
        reads.push(key);
        return storage.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        writes.push([key, value]);
        storage.set(key, value);
      },
      removeItem(key: string) {
        removals.push(key);
        storage.delete(key);
      },
    },
  });
  let view: ReturnType<typeof create> | undefined;
  let observed: ReturnType<typeof ctx.useDrinks> | undefined;
  function Probe() {
    observed = ctx.useDrinks();
    return null;
  }
  const mount = () => act(() => {
    view = create(React.createElement(React.StrictMode, null,
      React.createElement(ctx.DrinksProvider, { children: React.createElement(Probe) })));
  });
  const unmount = () => {
    act(() => view?.unmount());
    view = undefined;
  };
  try {
    mount();
    assert.deepEqual(observed?.userProgress, ctx.INITIAL_USER_PROGRESS, "legacy data is not displayed as genuine v2 progress");
    act(() => {
      observed!.addPoints(25);
      observed!.incrementDrinksMade();
    });
    assert.equal(observed?.userProgress.totalPoints, 75); // 25 explicit + 50 for making a drink
    assert.equal(observed?.userProgress.totalDrinksMade, 1);
    const saved = storage.get(ctx.USER_PROGRESS_STORAGE_KEY);
    assert.ok(saved, "genuine v2 progress is saved");
    unmount();
    const writesBeforeRemount = writes.length;
    mount();
    assert.deepEqual(observed?.userProgress, JSON.parse(saved), "genuine v2 progress survives a fresh provider mount");
    const v2Writes = writes.slice(writesBeforeRemount).filter(([key]) => key === ctx.USER_PROGRESS_STORAGE_KEY);
    assert.ok(v2Writes.length > 0);
    for (const [, value] of v2Writes) assert.equal(value, saved, "remount never saves a false zero over v2");
    assert.equal(storage.get("userProgress"), legacy, "mixed legacy bytes are not deleted or rewritten");
    assert.ok(!reads.includes("userProgress"), "legacy progress is never trusted or read");
    assert.ok(!removals.includes("userProgress"), "legacy progress is never removed");
    assert.ok(!writes.some(([key]) => key === "userProgress"), "legacy progress is never overwritten");
  } finally {
    unmount();
    if (priorStorage) Object.defineProperty(globalThis, "localStorage", priorStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
