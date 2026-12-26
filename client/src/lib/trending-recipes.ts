/**
 * The feed's Trending request, kept here so its two privacy rules are one tested unit rather than inline in Feed.
 *
 * `GET /api/recipes/trending` answers per viewer: an approved follower sees a private account's recipe posts, a private club's
 * member sees its recipes. The client cache never goes stale by itself (`staleTime: Infinity`), so:
 *
 *  1. The cache key carries the member the page believes is signed in (`""` for nobody).
 *  2. When the page believes nobody is signed in, the request sends NO cookie. The key alone is not enough: Feed mounts before the
 *     session check finishes (cookie present, `currentUserId` still `""`), and sign-out publishes "signed out" before the server has
 *     dropped the cookie (session-controller.ts `logout()`). In both windows a cookie-bearing request would store a member's answer under
 *     the guest key, where the next guest on this tab would be shown it (Greptile, #1921). Without a cookie, a guest entry can only ever
 *     hold the public answer.
 *  3. The answer says whom the server answered for (`viewerId`), and it is refused unless that is the member the key names. The page's
 *     member can be a cached profile while the cookie already belongs to someone else (another tab signed in as B, and the session
 *     check has not caught up), so a cookie-bearing request keyed A could otherwise cache B's answer for A (Codex and Greptile, #1921).
 *     A refused answer caches nothing; the feed says trending is unavailable.
 */
export const TRENDING_LIMIT = 5;

export function trendingQueryKey(currentUserId: string) {
  return ["/api/recipes/trending", currentUserId] as const;
}

export function trendingRequest(currentUserId: string): [string, RequestInit] {
  return [`/api/recipes/trending?limit=${TRENDING_LIMIT}`, { credentials: currentUserId ? "include" : "omit" }];
}

export async function fetchTrendingRecipes<T>(currentUserId: string, fetcher: typeof fetch = fetch): Promise<T[]> {
  const [url, init] = trendingRequest(currentUserId);
  const res = await fetcher(url, init);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const body = (await res.json()) as { viewerId?: string | null; recipes?: T[] };
  const expected = currentUserId || null;
  if (body.viewerId !== expected) throw new TrendingViewerMismatch();
  return body.recipes ?? [];
}

/** The server answered for a different viewer than the one this page's cache key names. */
export class TrendingViewerMismatch extends Error {
  constructor() {
    super("Trending answered for a different member than the one signed in on this page");
    this.name = "TrendingViewerMismatch";
  }
}
