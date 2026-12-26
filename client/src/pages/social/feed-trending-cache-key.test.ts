/**
 * The feed's Trending box never caches one member's answer where a guest or another member will be shown it.
 *
 * Since 2026-12-25 (#1921), `GET /api/recipes/trending` answers per viewer (a private account's followers, a private club's members).
 * The client cache never goes stale by itself (`staleTime: Infinity`), and sign-out does not clear it. Two windows made a key without
 * the member unsafe, and the second made a key WITH the member insufficient (Greptile, #1921):
 *   - Feed mounts before the session check finishes: the cookie is sent while `currentUserId` is still "".
 *   - Sign-out publishes "signed out" before the server drops the cookie (session-controller.ts `logout()`).
 * So the request is keyed by the member, and sent with no cookie whenever the page believes nobody is signed in.
 *
 *  K1  the key carries the member, and differs between a guest and each member
 *  K2  a request made while the page believes nobody is signed in sends no cookie, so a server that answers per cookie gives the
 *      public answer even while a member's cookie is still in the jar; a signed-in member's request does send it
 *  K3  the feed builds its trending query from these, and no other client code fetches or caches /api/recipes/trending
 *  K4  the page's member can lag the cookie (a cached profile A while another tab signed in as B; Codex and Greptile, #1921): an
 *      answer the server made for anyone but the member the key names is refused, and the real QueryClient caches nothing for it
 */
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { QueryClient } from "@tanstack/react-query";
import { fetchTrendingRecipes, TrendingViewerMismatch, trendingQueryKey, trendingRequest } from "../../lib/trending-recipes";

const CLIENT_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await sources(full)));
    else if (/\.(tsx?|jsx?)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(full);
  }
  return out;
}

test("K1 the trending cache key carries the member", () => {
  assert.deepEqual(trendingQueryKey(""), ["/api/recipes/trending", ""]);
  assert.notDeepEqual(trendingQueryKey(""), trendingQueryKey("member-a"));
  assert.notDeepEqual(trendingQueryKey("member-a"), trendingQueryKey("member-b"));
});

test("K2 with nobody signed in on the page, the request carries no cookie, even while a member's cookie is still in the jar", async () => {
  // A stand-in for the server: it answers as the member whose cookie arrives, and the jar still holds member A's cookie
  // (the session check has not finished, or sign-out has been published but not yet confirmed).
  const seen: RequestInit[] = [];
  const server = (async (_url: string, init: RequestInit = {}) => {
    seen.push(init);
    const asMember = init.credentials === "include" || init.credentials === "same-origin" || init.credentials === undefined;
    const recipes = asMember ? [{ title: "PUBLIC" }, { title: "A-ONLY" }] : [{ title: "PUBLIC" }];
    return new Response(JSON.stringify({ ok: true, viewerId: asMember ? "member-a" : null, recipes }), { status: 200 });
  }) as typeof fetch;

  assert.deepEqual((await fetchTrendingRecipes<{ title: string }>("", server)).map((r) => r.title), ["PUBLIC"]);
  assert.equal(seen.at(-1)!.credentials, "omit");
  assert.deepEqual((await fetchTrendingRecipes<{ title: string }>("member-a", server)).map((r) => r.title), ["PUBLIC", "A-ONLY"]);
  assert.equal(seen.at(-1)!.credentials, "include");
  assert.equal(trendingRequest("")[1].credentials, "omit");
});

test("K3 the feed uses these, and nothing else in the client fetches or caches trending recipes", async () => {
  const feed = await readFile(path.join(CLIENT_SRC, "pages", "social", "feed.tsx"), "utf8");
  assert.match(feed, /queryKey:\s*trendingQueryKey\(currentUserId\)/);
  assert.match(feed, /queryFn:\s*\(\)\s*=>\s*fetchTrendingRecipes<[^>]*>\(currentUserId\)/);
  const others: string[] = [];
  for (const file of await sources(CLIENT_SRC)) {
    if (file.endsWith(path.join("lib", "trending-recipes.ts"))) continue;
    if ((await readFile(file, "utf8")).includes("/api/recipes/trending")) others.push(path.relative(CLIENT_SRC, file));
  }
  assert.deepEqual(others, [], "another client file names /api/recipes/trending");
});

test("K4 an answer made for another viewer than the key names is refused, and nothing is cached for it", async () => {
  // The jar holds B's cookie (another tab signed in as B); this page still shows A's cached profile.
  const cookieIsB = (async (_url: string, init: RequestInit = {}) => {
    const sent = init.credentials !== "omit";
    const body = sent ? { ok: true, viewerId: "member-b", recipes: [{ title: "PUBLIC" }, { title: "B-ONLY" }] } : { ok: true, viewerId: null, recipes: [{ title: "PUBLIC" }] };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  await assert.rejects(fetchTrendingRecipes("member-a", cookieIsB), TrendingViewerMismatch);
  // The feed's own cache settings: nothing goes stale by itself.
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  await assert.rejects(client.fetchQuery({ queryKey: trendingQueryKey("member-a"), queryFn: () => fetchTrendingRecipes("member-a", cookieIsB) }));
  assert.equal(client.getQueryData(trendingQueryKey("member-a")), undefined, "B's answer was cached under A's key");
  // A guest-keyed request still gets, and caches, the public answer (no cookie is sent).
  const guest = await client.fetchQuery({ queryKey: trendingQueryKey(""), queryFn: () => fetchTrendingRecipes<{ title: string }>("", cookieIsB) });
  assert.deepEqual(guest.map((r) => r.title), ["PUBLIC"]);
  // An answer with no viewer at all (an older server) is refused too: absence is not agreement.
  const noViewer = (async () => new Response(JSON.stringify({ ok: true, recipes: [{ title: "X" }] }), { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(fetchTrendingRecipes("member-a", noViewer), TrendingViewerMismatch);
  client.clear();
});
