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
 * Two in-app links of that `/recipes/<id>` shape remain (SearchAutocomplete, RemixesPage): they are navigation, not sharing, and are
 * recorded in docs/ops/launch-campaign.md as found, not fixed. Profile's owner menu also held a "Like" item that toasted "Like added!" and
 * sent nothing; it is removed too, as the same false success in the same menu.
 *
 * L1  no client source builds an in-app `/posts/<id>` link, and the removed helpers are gone (a source guard, so a
 *     new caller is covered too); the guard recognises the shapes it was written for;
 * L2  every share address the client still builds from `window.location.origin` reaches a real page on the BUILT client (dist/public,
 *     as CI builds it): a fresh signed-out load of each shape renders neither NotFound nor a redirect to some other address;
 * L3  the real Feed, Profile and Reviews pages, bundled and rendered in Chromium, offer no post share or copy-link control to a guest,
 *     to another member, or to the post's owner; the owner's menus hold exactly Edit and Delete; a guest and another member get no
 *     empty "..." menu; and nothing on the page writes to the clipboard or calls the share sheet.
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

// An in-app page address for one post by id: "/posts/<expr>" as a template or a concatenation, not under /api.
const DEAD_LINK = /(?<![A-Za-z0-9_/])(?:\$\{[^}]*\}|["'`])\/posts\/(?:\$\{|["'`]\s*\+)/;
const REMOVED_HELPER = /\b(getPostShareUrl|getRecipeShareUrl)\b/;
// A link built for someone else to open: the page's origin followed by a path.
const ORIGIN_LINK = /\$\{\s*window\.location\.origin\s*\}(\/[^`"'\s]*)/g;

test("L1: no client source builds a /posts/<id> page link, and the removed share helpers are gone", async () => {
  const files = await sources(path.join(ROOT, "client/src"));
  assert.ok(files.length > 100, `walked the client sources (${files.length})`);
  const found: string[] = [];
  for (const file of files) {
    const rel = path.relative(ROOT, file);
    (await readFile(file, "utf8")).split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return; // comments may name what was removed, and why
      if (DEAD_LINK.test(line) || REMOVED_HELPER.test(line)) found.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(found, []);
  // The guard must recognise every shape this change removed, and leave the API calls and real pages alone.
  for (const dead of [
    "  return `${window.location.origin}/posts/${postId}`;",
    "`${window.location.origin}/posts/${post.id}`",
    "export function getRecipeShareUrl(recipeId: string): string {",
    "const shareUrl = getPostShareUrl(post.id);",
    'setLocation("/posts/" + post.id)',
    "href={`/posts/${post.id}`}",
  ]) assert.ok(DEAD_LINK.test(dead) || REMOVED_HELPER.test(dead), `the guard misses: ${dead}`);
  for (const fine of [
    "fetch(`/api/posts/${post.id}/likes`)",
    'apiRequest("DELETE", `/api/posts/${post.id}`)',
    "`${window.location.origin}/drinks/recipe/${encodeURIComponent(slug)}`",
    '<Route path="/recipes/filters" component={RecipesFiltersPage} />',
    'navigate("/recipes")',
  ]) assert.ok(!DEAD_LINK.test(fine) && !REMOVED_HELPER.test(fine), `the guard flags a live address: ${fine}`);
});

/** Every `${window.location.origin}/...` address in client source, with each `${...}` replaced by a sample value. */
async function originLinkShapes(): Promise<{ where: string; shape: string }[]> {
  const out: { where: string; shape: string }[] = [];
  for (const file of await sources(path.join(ROOT, "client/src"))) {
    const text = await readFile(file, "utf8");
    for (const m of text.matchAll(ORIGIN_LINK)) {
      const line = text.slice(0, m.index).split("\n").length;
      const shape = m[1].replace(/\$\{[^}]*\}/g, "sample-1").split(/[?#]/)[0];
      out.push({ where: `${path.relative(ROOT, file)}:${line}`, shape });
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

builtTest("L2: every share address the client builds reaches a real page on the built client, not NotFound or a redirect", async () => {
  const shapes = await originLinkShapes();
  assert.ok(shapes.length >= 2, `found the client's share addresses (${JSON.stringify(shapes)})`);
  const { chromium } = await import("playwright");
  const site = await serveDist();
  const browser = await chromium.launch();
  try {
    // The proof that the check can see the defect: the address this change removed renders NotFound on the same build.
    const probes = [...shapes, { where: "removed getPostShareUrl", shape: "/posts/sample-1", expectNotFound: true } as const];
    for (const s of probes) {
      const page = await browser.newPage();
      await page.goto(`${site.baseUrl}${s.shape}`);
      // Wait until the app has rendered something past its loading fallback, then read it.
      await page.waitForFunction(() => (document.body?.innerText ?? "").trim().length > 40, undefined, { timeout: 60_000 });
      await page.waitForLoadState("networkidle");
      const text = await page.locator("body").innerText();
      if ("expectNotFound" in s) assert.match(text, /404 Page Not Found/, `the check cannot see a dead link: ${s.shape} rendered a page`);
      else {
        assert.doesNotMatch(text, /404 Page Not Found/, `${s.where} builds ${s.shape}, which renders NotFound`);
        assert.equal(new URL(page.url()).pathname, s.shape, `${s.where} builds ${s.shape}, which redirects elsewhere`);
      }
      await page.close();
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
      await page.addInitScript((v) => {
        (window as any).__viewer = v;
        (window as any).__shared = [];
        // Anything that would hand a link to someone else is recorded, so "nothing was shared" is a fact and not an absence of toasts.
        const record = (kind: string) => (arg: unknown) => { (window as any).__shared.push({ kind, arg }); return Promise.resolve(); };
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: record("clipboard"), write: record("clipboard") } });
        Object.defineProperty(navigator, "share", { configurable: true, value: record("share") });
        window.confirm = () => false;
      }, viewer);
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

      // No control on the page may be a share or copy-link control, by its text, its title or its accessible name.
      const shareControls = () => page.evaluate(() => Array.from(document.querySelectorAll("button, a, [role=menuitem]"))
        .map((el) => [el.textContent ?? "", el.getAttribute("title") ?? "", el.getAttribute("aria-label") ?? ""].join(" | ").trim())
        .filter((t) => /share|copy link|📤/i.test(t) && !/share (a|your) (first )?recipe/i.test(t)));
      const shared = () => page.evaluate(() => (window as any).__shared as unknown[]);

      // Feed: the post card.
      await page.goto(`${ORIGIN}/feed`);
      await page.waitForSelector(`[data-testid="button-save-${PHOTO.id}"]`, { timeout: 30_000 });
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

      // Profile: the owner's Photos and Bites grids.
      await page.goto(`${ORIGIN}/profile/${OWNER.id}`);
      await page.waitForSelector('[data-testid="tab-photos"]', { timeout: 30_000 });
      await page.waitForFunction((alt) => !!document.querySelector(`img[alt="${alt}"], [data-testid="button-post-options-photo-1"]`) || document.body.innerText.includes(alt), PHOTO.caption, { timeout: 15_000 }).catch(() => {});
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

      // Reviews: the review card.
      await page.goto(`${ORIGIN}/reviews`);
      await page.waitForFunction(() => document.body.innerText.includes("Corner Bistro"), undefined, { timeout: 30_000 });
      assert.deepEqual(await shareControls(), [], `reviews as ${who}: a share or copy-link control is offered`);

      assert.deepEqual(await shared(), [], `as ${who}: something was copied or shared`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
});
