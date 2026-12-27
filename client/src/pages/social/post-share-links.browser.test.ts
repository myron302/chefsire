/**
 * Share links that opened ChefSire's 404.
 *
 * GPT's signed-out QA (#1536, 2026-12-20 13:36 ET) opened a public creator's gallery, took a real post id, and navigated to the exact
 * address `client/src/lib/share.ts:getPostShareUrl` built (`/posts/<id>`): a fresh load rendered "404 Page Not Found". The app has
 * no `/posts/:id` page. Feed and profile open a post only from in-page state, so there is no existing post-specific destination that
 * applies the post's visibility rules, and GPT's bound was then to fail closed rather than advertise success for a 404 (and not to add
 * a public id lookup). Four controls did advertise it: PostCard's "Share" menu item and its 📤 button (with a hard-coded count of 0),
 * the owner's "Share" item on Profile's Photos and Bites grids, and the Reviews page's "Copy link" button, which built the same URL by
 * hand. All of them said "Link copied" or "Post shared successfully!". `getRecipeShareUrl` built `/recipes/<id>`, which has no page
 * either (App.tsx redirects it to the plain list, so the recipe shared is not the one opened), and had no caller; it is removed too.
 * Two in-app links of that `/recipes/<id>` shape remain (SearchAutocomplete, RemixesPage): they are navigation, not sharing, so they
 * are reported on #1897 as found, not fixed. Profile's owner menu also held a "Like" item that toasted "Like added!" and
 * sent nothing; it is removed too, as the same false success in the same menu.
 *
 * L1  no client source builds an in-app `/posts/<id>` link, and the removed helpers are gone (a source guard, so a
 *     new caller is covered too); the guard recognises the shapes it was written for;
 * L2  every share address the client still builds from the page's origin (every form L1 recognises) opens, on the BUILT client
 *     (dist/public, as CI builds it), the content it names: not NotFound, not a redirect, not the page's own "not found" for a missing
 *     target. Each shape has a real fixture, and the removed /posts/ and /recipes/ shapes and a missing drink must fail the same check;
 * L3  the real Feed, Profile and Reviews pages, bundled and rendered in Chromium, offer no post share or copy-link control to a guest,
 *     to another member, or to the post's owner; the owner's menus hold exactly Edit and Delete; a guest and another member get no
 *     empty "..." menu; and clicking every button on each page writes nothing to the clipboard, calls no share sheet, and announces
 *     no copy or share.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await sources(full)));
    else if (/\.(tsx?|jsx?)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(full);
  }
  return out;
}

// An in-app page address for one post by id: "/posts/<expr>" or "posts/<expr>" (resolved against the origin), as a template or a
// concatenation, not under /api.
const DEAD_LINK = /(?<![A-Za-z0-9_/])(?:\$\{[^}]*\}\/?|["'`]\/?)posts\/(?:\$\{|["'`]\s*\+)/;
const REMOVED_HELPER = /\b(getPostShareUrl|getRecipeShareUrl)\b/;

/**
 * The ways client source builds an address from the page's origin, each with the path it appends. A line that mentions the origin
 * in any OTHER way fails L1 until it is added here or to ORIGIN_PASSED_ON, so L2 cannot silently miss a new kind of share link.
 */
const ORIGIN_FORMS: RegExp[] = [
  /\$\{\s*(?:window\.)?(?:location\.)?origin\s*\}(\/[^`"'\s]*)/g, // `${window.location.origin}/path` or `${origin}/path`
  /(?:window\.)?location\.origin\s*\+\s*["'`](\/[^"'`]*)["'`]/g, // location.origin + "/path"
  /new URL\(\s*["'`](\/?[^"'`$]*)["'`]\s*,\s*(?:window\.)?location\.origin/g, // new URL("/path", location.origin)
];
// Lines that hand the origin to a builder found by ORIGIN_FORMS, or that build an address L2 cannot sample, each with the page it reaches.
const ORIGIN_PASSED_ON: { file: string; contains: string; why: string }[] = [
  { file: "client/src/components/NutritionMealPlanner.tsx", contains: "origin: typeof window !== 'undefined' ? window.location.origin : ''", why: "passed to buildPlannerDashboardViewModel, whose `${origin}/meal-planner/shared/...` ORIGIN_FORMS finds" },
  { file: "client/src/pages/auth/signup.tsx", contains: 'new URL(authEntryLink("/verify-email", search), window.location.origin)', why: "/verify-email plus the page's own query, which auth-entry tests cover" },
];
const MENTIONS_ORIGIN = /\blocation\.origin\b|\$\{\s*origin\s*\}/;

test("L1: no client source builds a /posts/<id> page link, the removed share helpers are gone, and every origin-built address is one L2 checks", async () => {
  const files = await sources(path.join(ROOT, "client/src"));
  assert.ok(files.length > 100, `walked the client sources (${files.length})`);
  const found: string[] = [];
  const unrecognised: string[] = [];
  for (const file of files) {
    const rel = path.relative(ROOT, file);
    (await readFile(file, "utf8")).split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return; // comments may name what was removed, and why
      if (DEAD_LINK.test(line) || REMOVED_HELPER.test(line)) found.push(`${rel}:${i + 1}: ${line.trim()}`);
      if (MENTIONS_ORIGIN.test(line)
        && !ORIGIN_FORMS.some((form) => new RegExp(form.source).test(line))
        && !ORIGIN_PASSED_ON.some((p) => p.file === rel && line.includes(p.contains))) unrecognised.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(found, []);
  assert.deepEqual(unrecognised, [], "an address is built from the origin in a form L2 does not sample: add the form to ORIGIN_FORMS or the line to ORIGIN_PASSED_ON");
  for (const p of ORIGIN_PASSED_ON) {
    assert.ok((await readFile(path.join(ROOT, p.file), "utf8")).includes(p.contains), `ORIGIN_PASSED_ON is stale: ${p.file} no longer has ${p.contains}`);
  }
  // The guard must recognise every shape this change removed, and leave the API calls and real pages alone.
  for (const dead of [
    "  return `${window.location.origin}/posts/${postId}`;",
    "`${window.location.origin}/posts/${post.id}`",
    "export function getRecipeShareUrl(recipeId: string): string {",
    "const shareUrl = getPostShareUrl(post.id);",
    'setLocation("/posts/" + post.id)',
    "href={`/posts/${post.id}`}",
    'new URL("posts/" + post.id, window.location.origin + "/").href',
    "`${origin}/posts/${id}`",
  ]) assert.ok(DEAD_LINK.test(dead) || REMOVED_HELPER.test(dead), `the guard misses: ${dead}`);
  for (const fine of [
    "fetch(`/api/posts/${post.id}/likes`)",
    'apiRequest("DELETE", `/api/posts/${post.id}`)',
    'fetch("/api/posts/" + id)',
    "`${window.location.origin}/drinks/recipe/${encodeURIComponent(slug)}`",
    '<Route path="/recipes/filters" component={RecipesFiltersPage} />',
    'navigate("/recipes")',
  ]) assert.ok(!DEAD_LINK.test(fine) && !REMOVED_HELPER.test(fine), `the guard flags a live address: ${fine}`);
  // An origin form the shape list does not know is reported, not ignored.
  const odd = 'const u = location.origin.concat("/x/", id);';
  assert.ok(MENTIONS_ORIGIN.test(odd) && !ORIGIN_FORMS.some((form) => new RegExp(form.source).test(odd)), "an unknown origin form would be reported");
});

/** Every address client source builds from the origin (ORIGIN_FORMS), with each `${...}` replaced by a sample value. */
async function originLinkShapes(): Promise<{ where: string; shape: string }[]> {
  const out: { where: string; shape: string }[] = [];
  for (const file of await sources(path.join(ROOT, "client/src"))) {
    const text = await readFile(file, "utf8");
    for (const form of ORIGIN_FORMS) {
      for (const m of text.matchAll(new RegExp(form.source, "g"))) {
        const line = text.slice(0, m.index).split("\n").length;
        let shape = m[1].replace(/\$\{[^}]*\}/g, "sample-1").split(/[?#]/)[0];
        if (!shape.startsWith("/")) shape = `/${shape}`;
        out.push({ where: `${path.relative(ROOT, file)}:${line}`, shape });
      }
    }
  }
  return out;
}

const DIST = path.join(ROOT, "dist", "public");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };
const built = fs.existsSync(path.join(DIST, "index.html"));
if (!built) console.log("# dist/public/index.html is missing (run `npm run build` first) -- L2 skipped");
const builtTest = built ? test : test.skip;

/** Serves the built client with SPA fallback, as client/public/.htaccess does; the API answers as it would to a stranger. */
function serveDist(api: (pathname: string, query: URLSearchParams) => unknown = () => undefined): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const requestUrl = new URL(req.url ?? "/", "http://localhost");
    const pathname = decodeURIComponent(requestUrl.pathname);
    if (pathname.startsWith("/api/")) {
      const body = api(pathname, requestUrl.searchParams);
      if (body === undefined) res.writeHead(401, { "content-type": "application/json" }).end("{}");
      else res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
      return;
    }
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

/**
 * What each share address must open. "Not NotFound and not a redirect" is not enough on its own: a drink page answers a missing
 * recipe with its own "Recipe not found", under the same address (Greptile on #1897). So every shape L1 finds needs an entry here,
 * with a REAL value for each `${...}`, the API answers that destination needs, and words that only the right content shows. A new
 * share shape fails L2 until it has one.
 */
const SHARED_WEEK = {
  weekStart: "2026-12-21", weekEnd: "2026-12-27", weekAnchor: "2026-12-21", sharer: { id: "owner-1", displayName: "Owner One", username: "owner1" },
  plannedMeals: {}, readiness: { status: "ready", plannedSlots: 0, totalSlots: 21, plannedCoveragePct: 0 },
  grocery: { totalItems: 0, purchasedItems: 0, completionPct: 0 }, prep: { status: "none", note: "" },
  nutritionHighlights: { plannedMealsCount: 0, totalCalories: 0, totalProtein: 0, avgCaloriesPerPlannedDay: 0, avgProteinPerPlannedDay: 0 },
};
const DESTINATIONS: Record<string, { open: string; shows: RegExp; api?: Record<string, unknown> }> = {
  "/substitutions": {
    open: "/substitutions?q=Cr%C3%A8me+fra%C3%AEche", shows: /Swaps for Crème fraîche/,
    api: { "/api/substitutions?q=Cr%C3%A8me+fra%C3%AEche": {
      ingredient: "Crème fraîche",
      direct: [{ id: "creme-fixture", ingredient: "Crème fraîche", text: "Sour cream",
        components: [], method: null, ratio: null, context: null, dietTags: [], allergenFlags: [], provenance: [] }],
      related: [], suggestion: null, supportedDietTags: [],
    } },
  },
  "/nutrition/campaigns": { open: "/nutrition/campaigns", shows: /Browse by nutrition goal/ },
  "/drinks/recipe/sample-1": { open: "/drinks/recipe/classic-cold-brew", shows: /Classic Cold Brew/ },
  "/meal-planner/shared/sample-1": {
    open: "/meal-planner/shared/share-token-1", shows: /Public Weekly Meal Plan Snapshot/,
    api: { "/api/meal-planner/week/shared/share-token-1": SHARED_WEEK },
  },
};
// Each of these must FAIL the same checks, or the checks could not see the defect they are for.
const MUST_FAIL: { open: string; why: RegExp; shows: RegExp }[] = [
  { open: "/posts/sample-1", why: /NotFound/, shows: /./ }, // the address this change removed
  { open: "/drinks/recipe/no-such-drink-1", why: /does not show/, shows: /Classic Cold Brew/ }, // a missing drink: the page says "Recipe not found"
  { open: "/recipes/sample-1", why: /redirects/, shows: /./ }, // the removed getRecipeShareUrl's shape
];

builtTest("L2: every share address the client builds opens the content it names on the built client: not NotFound, a redirect or a missing target", async () => {
  const shapes = await originLinkShapes();
  assert.ok(shapes.length >= 3, `found the client's share addresses (${JSON.stringify(shapes)})`);
  const missing = [...new Set(shapes.map((s) => s.shape))].filter((shape) => !DESTINATIONS[shape]);
  assert.deepEqual(missing, [], `share shapes with no DESTINATIONS entry (${shapes.filter((s) => missing.includes(s.shape)).map((s) => s.where).join(", ")})`);
  const unused = Object.keys(DESTINATIONS).filter((shape) => !shapes.some((s) => s.shape === shape));
  assert.deepEqual(unused, [], "DESTINATIONS entries no client source builds any more");

  const apis = Object.assign({}, ...Object.values(DESTINATIONS).map((d) => d.api ?? {}));
  const { chromium } = await import("playwright");
  const site = await serveDist((pathname, query) =>
    pathname === "/api/substitutions" ? apis[pathname + "?" + new URLSearchParams({ q: query.get("q") ?? "" })] : apis[pathname]);
  const browser = await chromium.launch();
  /** Loads an address fresh and says what is wrong with it, or "" when it opened the expected content in place. */
  const problem = async (open: string, shows: RegExp): Promise<string> => {
    const page = await browser.newPage();
    try {
      await page.goto(`${site.baseUrl}${open}`);
      await page.waitForFunction(() => (document.body?.innerText ?? "").trim().length > 40, undefined, { timeout: 60_000 });
      await page.waitForLoadState("networkidle");
      // A page that fetches still settles after the network does; give it until its content appears, but not forever.
      await page.waitForFunction((src) => new RegExp(src).test(document.body?.innerText ?? ""), shows.source, { timeout: 10_000 }).catch(() => {});
      const text = await page.locator("body").innerText();
      if (/404 Page Not Found/.test(text)) return "renders NotFound";
      const actual = new URL(page.url());
      const expected = new URL(open, site.baseUrl);
      if (actual.pathname !== expected.pathname || actual.search !== expected.search) return `redirects to ${actual.pathname}${actual.search}`;
      if (!shows.test(text)) return `does not show ${shows}`;
      return "";
    } finally {
      await page.close();
    }
  };
  try {
    for (const [shape, d] of Object.entries(DESTINATIONS)) {
      const wrong = await problem(d.open, d.shows);
      const where = shapes.filter((s) => s.shape === shape).map((s) => s.where).join(", ");
      assert.equal(wrong, "", `${where} builds ${shape}; ${d.open} ${wrong}`);
    }
    for (const bad of MUST_FAIL) {
      const wrong = await problem(bad.open, bad.shows);
      assert.match(wrong, bad.why, `the check cannot see a dead share: ${bad.open} passed (${JSON.stringify(wrong)})`);
    }
  } finally {
    await browser.close();
    await site.close();
  }
});

const ORIGIN = "https://chefsire.test";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const OWNER = { id: "owner-1", username: "owner1", displayName: "Owner One", email: "owner@example.test", avatar: null, bio: "", isChef: false };
const OTHER = { id: "other-1", username: "other1", displayName: "Other One", email: "other@example.test", avatar: null, bio: "", isChef: false };
const post = (id: string, extra: Record<string, unknown> = {}) => ({
  id, userId: OWNER.id, caption: `Caption of ${id}`, imageUrl: `/uploads/${id}.png`, additionalImages: [], tags: [], likesCount: 2,
  commentsCount: 1, isRecipe: false, createdAt: "2026-12-20T12:00:00.000Z", user: OWNER, ...extra,
});
const PHOTO = post("photo-1");
const BITE = post("bite-1", { imageUrl: "/uploads/bite-1.mp4" });
const REVIEW = post("review-1", { tags: ["review"], caption: "📝 Review: Corner Bistro\nRating: 4/5\nGreat soup." });

test("L3: Feed, Profile and Reviews offer no post share or copy-link control to a guest, another member or the owner", async () => {
  const esbuild = await import("esbuild");
  const entry = `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { Switch, Route } from "wouter";
    import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
    import { UserContext } from "@/contexts/UserContext";
    import { Toaster } from "@/components/ui/toaster";
    import Feed from "@/pages/social/feed";
    import Profile from "@/pages/social/profile";
    import Reviews from "@/pages/social/reviews";
    const h = React.createElement;
    const noop = () => {};
    const user = window.__viewer ?? null;
    const value = { user, loading: false, login: async () => ({ ok: true }), logout: noop, signup: async () => ({ ok: true }),
      updateUser: noop, refreshUser: async () => {}, sessionStatus: user ? "authenticated" : "anonymous", retrySession: noop };
    createRoot(document.getElementById("root")).render(
      h(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
        h(UserContext.Provider, { value },
          h(Switch, null,
            h(Route, { path: "/feed", component: Feed }),
            h(Route, { path: "/profile/:userId?", component: Profile }),
            h(Route, { path: "/reviews", component: Reviews })),
          h(Toaster))));
  `;
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: path.join(ROOT, "client/src"), loader: "tsx" },
    bundle: true, write: false, format: "iife", jsx: "automatic", platform: "browser",
    alias: { "@": path.join(ROOT, "client/src"), "@shared": path.join(ROOT, "shared") },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" }, logLevel: "silent",
    loader: { ".png": "dataurl", ".svg": "dataurl", ".jpg": "dataurl", ".webp": "dataurl" },
  });
  const script = bundle.outputFiles[0].text;

  const api = (url: URL): unknown => {
    const p = url.pathname;
    if (p === "/api/posts/feed") return [PHOTO];
    if (p === "/api/posts/explore") return [REVIEW, PHOTO];
    if (p === `/api/posts/user/${OWNER.id}`) return [PHOTO, BITE];
    if (p === `/api/users/${OWNER.id}`) return OWNER;
    if (p === "/api/recipes/trending") return { ok: true, recipes: [] };
    if (/^\/api\/posts\/[^/]+\/(likes|comments)$/.test(p)) return [];
    if (p.startsWith("/api/follows/status/")) return { isFollowing: false, status: "none" };
    return undefined;
  };

  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    for (const viewer of [null, OTHER, OWNER]) {
      const who = viewer ? viewer.id : "guest";
      const context = await browser.newContext();
      const page = await context.newPage();
      // A plain string, not a function: tsx compiles a callback with esbuild's keepNames, and the `__name(...)` it adds does not exist
      // in the page, so a function here threw before installing anything (found by an independent review of #1897).
      await page.addInitScript(`
        window.__viewer = ${JSON.stringify(viewer)};
        window.__shared = [];
        // Anything that would hand a link to someone else is recorded, so "nothing was shared" is a fact and not an absence of toasts.
        const record = (kind) => (arg) => { window.__shared.push({ kind, arg: String(arg) }); return Promise.resolve(); };
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: record("clipboard"), write: record("clipboard") } });
        Object.defineProperty(navigator, "share", { configurable: true, value: record("share") });
        document.execCommand = (cmd) => { window.__shared.push({ kind: "execCommand", arg: String(cmd) }); return true; };
        window.confirm = () => false;
        window.__recorderInstalled = true;
      `);
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== ORIGIN) return route.fulfill({ status: 404, body: "" });
        if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
        if (url.pathname.startsWith("/uploads/")) return route.fulfill({ contentType: url.pathname.endsWith(".mp4") ? "video/mp4" : "image/png", body: PNG });
        if (url.pathname.startsWith("/api/")) {
          const body = api(url);
          return body === undefined
            ? route.fulfill({ status: 404, contentType: "application/json", body: "{}" })
            : route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
        }
        return route.fulfill({ contentType: "text/html", body: `<!doctype html><div id="root"></div><script src="/app.js"></script>` });
      });

      // No control on the page may be a share or copy-link control: by its text, title or accessible name, or by a share, link or
      // copy icon when it has no words at all.
      const shareControls = () => page.evaluate(() => Array.from(document.querySelectorAll("button, a, [role=menuitem]"))
        .map((el) => {
          const words = [el.textContent ?? "", el.getAttribute("title") ?? "", el.getAttribute("aria-label") ?? ""].join(" | ").trim();
          const icons = Array.from(el.querySelectorAll("svg")).map((svg) => svg.getAttribute("class") ?? "").join(" ");
          return `${words} [${icons}]`;
        })
        .filter((t) => /share|copy link|copy url|📤|lucide-(share|link|copy|send|clipboard)/i.test(t) && !/share (a|your) (first )?recipe/i.test(t)));
      const shared = () => page.evaluate(() => (window as any).__shared as unknown[]);
      // Click every button the page offers (Delete is answered "no" by the stubbed confirm) and fail if any of them copied or shared
      // something, or announced that it had. A control with no recognisable label is still caught this way.
      const clickEverything = async (where: string, ready: string) => {
        const start = page.url();
        const clicked: string[] = [];
        for (let i = 0; i < 120; i++) {
          const buttons = page.locator("button:visible");
          const count = await buttons.count();
          if (i >= count) break;
          const button = buttons.nth(i);
          const label = ((await button.getAttribute("data-testid")) ?? (await button.innerText().catch(() => ""))).trim().slice(0, 40);
          await button.click({ timeout: 2_000, noWaitAfter: true }).catch(() => {});
          clicked.push(label);
          await page.waitForTimeout(60);
          const text = await page.locator("body").innerText();
          assert.doesNotMatch(text, /link copied|copied to clipboard|shared successfully|post shared/i, `${where}: clicking "${label}" claimed a share`);
          await page.keyboard.press("Escape");
          if (page.url() !== start) {
            await page.goto(start);
            await page.waitForSelector(ready, { timeout: 30_000 });
          }
        }
        assert.ok(clicked.length >= 3, `${where}: clicked the page's buttons (${clicked.length})`);
        assert.deepEqual(await shared(), [], `${where}: clicking every button copied or shared something`);
      };

      // Feed: the post card.
      await page.goto(`${ORIGIN}/feed`);
      await page.waitForSelector(`[data-testid="button-save-${PHOTO.id}"]`, { timeout: 30_000 });
      assert.equal(await page.evaluate(() => (window as any).__recorderInstalled === true && String(navigator.clipboard.writeText).includes("__shared")), true,
        "the clipboard recorder is installed, so an empty record means nothing was copied");
      assert.deepEqual(await shareControls(), [], `feed as ${who}: a share control is offered`);
      // The card's "..." menu exists only for the owner, and holds Edit and Delete.
      const cardMenu = page.locator(`[data-testid="button-post-menu-${PHOTO.id}"]`);
      if (viewer?.id === OWNER.id) {
        await cardMenu.click();
        await page.locator(`[data-testid="menu-edit-${PHOTO.id}"]`).waitFor({ timeout: 5_000 });
        const items = await page.locator("ul li button").allInnerTexts();
        assert.deepEqual(items.map((t) => t.trim()), ["Edit Post", "Delete Post"], "feed as owner: the card menu");
      } else {
        assert.equal(await cardMenu.count(), 0, `feed as ${who}: an empty ... menu is offered`);
      }
      await clickEverything(`feed as ${who}`, `[data-testid="button-save-${PHOTO.id}"]`);

      // Profile: the owner's Photos and Bites grids.
      await page.goto(`${ORIGIN}/profile/${OWNER.id}`);
      await page.waitForSelector('[data-testid="tab-photos"]', { timeout: 30_000 });
      // The photo itself must be on screen before its absence of controls means anything.
      await page.waitForSelector(`img[src$="/uploads/${PHOTO.id}.png"]`, { timeout: 15_000 });
      assert.deepEqual(await shareControls(), [], `profile photos as ${who}: a share control is offered`);
      const photoMenu = page.locator(`[data-testid="button-post-options-${PHOTO.id}"]`);
      if (viewer?.id === OWNER.id) {
        await photoMenu.click();
        const items = await page.locator("ul.p-1 li button").allInnerTexts();
        assert.deepEqual(items.map((t) => t.trim()), ["Edit Post", "Delete Post"], "profile photos as owner: the post menu");
        await photoMenu.click();
      } else {
        assert.equal(await photoMenu.count(), 0, `profile photos as ${who}: the owner's menu is offered`);
      }
      await page.locator('[data-testid="tab-bites"]').click();
      // As for the photo: every viewer must see the bite itself before the absence of its controls means anything.
      await page.waitForSelector(`[src$="/uploads/${BITE.id}.mp4"]`, { state: "attached", timeout: 15_000 });
      const biteMenu = page.locator(`[data-testid="button-bite-options-${BITE.id}"]`);
      if (viewer?.id === OWNER.id) {
        await biteMenu.waitFor({ timeout: 10_000 });
        await biteMenu.click();
        const items = await page.locator("ul.p-1 li button").allInnerTexts();
        assert.deepEqual(items.map((t) => t.trim()), ["Edit Post", "Delete Post"], "profile bites as owner: the bite menu");
      } else {
        assert.equal(await biteMenu.count(), 0, `profile bites as ${who}: the owner's menu is offered`);
      }
      assert.deepEqual(await shareControls(), [], `profile bites as ${who}: a share control is offered`);
      await clickEverything(`profile as ${who}`, '[data-testid="tab-photos"]');

      // Reviews: the review card.
      await page.goto(`${ORIGIN}/reviews`);
      await page.waitForFunction(() => document.body.innerText.includes("Corner Bistro"), undefined, { timeout: 30_000 });
      assert.deepEqual(await shareControls(), [], `reviews as ${who}: a share or copy-link control is offered`);
      await clickEverything(`reviews as ${who}`, "body");

      assert.deepEqual(await shared(), [], `as ${who}: something was copied or shared`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
});
