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
  const body = (await res.json()) as { recipes?: T[] };
  return body.recipes ?? [];
}
