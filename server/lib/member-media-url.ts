/**
 * Which image addresses a member may store for other people to see.
 *
 * WHY THIS EXISTS. Every member image field (avatar, post and bite images, recipe and club-post images, products,
 * store logo and banner, catering packages, drink images, duet and competition photos) used to accept any string, and
 * the customer site sends no Content-Security-Policy. A member could point an image at a server they run, and every
 * feed, profile or storefront that showed it made the viewer's browser fetch it: the member then logs each viewer's IP
 * address and browser. `referrerpolicy="no-referrer"` does not help, because the request itself is the leak.
 *
 * THE RULE (GPT's 2026-12-19 13:38 decision on #1536, option (b), narrowly). A NEW value must be an address ChefSire's
 * own upload routes hand out:
 *   - `/uploads/<key>`, the local-storage shape (`uploadUrlPath`), or
 *   - `${R2_PUBLIC_BASE_URL}/<key>`, the R2 shape (`publicUrl`), compared against the configured base exactly.
 * `<key>` is one or more path segments of `[A-Za-z0-9._-]` that do not start with a dot, which is every key
 * `generatedMediaName` / `generatedMediaKey` produce. No query, fragment, percent-encoding, backslash, user-info or
 * dot-segment spelling is accepted, so there is no second spelling of an outside address that normalises into this
 * shape (`/uploads/../x`, `/uploads/%2e%2e/x`, `//evil.example/uploads/x`, `https://media.example@evil.example/x`,
 * `https://media.example.evil/x`, `HTTPS://MEDIA.EXAMPLE/x`).
 *
 * WHAT IT DOES NOT TOUCH. A value equal to the one already stored on that row is kept as it is (`kept`), so a member
 * whose avatar came from Google sign-in, or a product seeded with an outside image, can still save their other
 * fields. Provider content (TheMealDB, TheCocktailDB, seed data, OAuth avatars) is written by the server, not through
 * these member routes. Rendering rows that already hold an outside address is a separate, render-side change.
 */

export const MEMBER_MEDIA_URL_MESSAGE =
  "Images must be uploaded to ChefSire. Links to images on other sites can't be used.";

/** One path segment of a generated media key: no leading dot, so `.` and `..` are impossible. */
const KEY_PATH = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

const LOCAL_PREFIX = "/uploads/";

/** The configured R2 base exactly as `publicUrl` uses it, or null when R2 is not configured or the base is unusable. */
function r2Prefix(env: NodeJS.ProcessEnv): string | null {
  const raw = env.R2_PUBLIC_BASE_URL;
  if (typeof raw !== "string" || !raw.trim()) return null;
  const base = raw.replace(/\/$/, "");
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  return `${base}/`;
}

/** True when `value` is an address one of ChefSire's own upload routes produces. */
export function isFirstPartyMediaUrl(value: unknown, env: NodeJS.ProcessEnv = process.env): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return false;
  if (value.startsWith(LOCAL_PREFIX)) return KEY_PATH.test(value.slice(LOCAL_PREFIX.length));
  const prefix = r2Prefix(env);
  if (prefix && value.startsWith(prefix)) return KEY_PATH.test(value.slice(prefix.length));
  return false;
}

/**
 * Whether a member may store `value` in an image field.
 *
 * - `null`, `undefined` and `""` clear the field (or leave it unset) and are always allowed.
 * - A value equal to one already stored on the same row (`kept`) is allowed unchanged.
 * - Anything else must be `isFirstPartyMediaUrl`.
 */
export function memberMediaUrlAllowed(
  value: unknown,
  kept: Iterable<unknown> = [],
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (typeof value !== "string") return false;
  for (const existing of kept) {
    if (typeof existing === "string" && existing.length > 0 && existing === value) return true;
  }
  return isFirstPartyMediaUrl(value, env);
}

/** Every entry of `values` allowed by `memberMediaUrlAllowed`. */
export function memberMediaUrlsAllowed(
  values: readonly unknown[],
  kept: Iterable<unknown> = [],
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const keptList = [...kept];
  return values.every((value) => memberMediaUrlAllowed(value, keptList, env));
}

/** The 400 body every member media refusal answers. `field` names the body field, never the value. */
export function memberMediaUrlRefusal(field: string) {
  return { message: MEMBER_MEDIA_URL_MESSAGE, code: "MEDIA_URL_NOT_FIRST_PARTY" as const, field };
}
