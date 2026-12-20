/**
 * Which stored image addresses a page may hand to the browser, per field. Shared by the client (which renders) and the server (which
 * serves `/api/users/:id/avatar` and `/api/media/sources`), so both apply one rule.
 *
 * Why (GPT 2026-12-19 17:39, "existing-page render privacy"). #1807 stopped members WRITING outside image addresses, but rows written
 * before it still hold them, and an `<img src>` pointing at a member's own server tells that server every viewer's IP address and
 * browser. So an address renders only when it is one of:
 *  - a first-party shape: `/uploads/<key>`, `${R2 public base}/<key>`, an inline raster `data:image/...`, or (avatars only) ChefSire's
 *    own `/api/users/<id>/avatar?v=<version>`;
 *  - or an `https://` address on a provider host that has a NAMED writer for THIS field (provenance, not "whatever was observed"):
 *      avatar: `lh3.googleusercontent.com` (Google sign-in) and `api.dicebear.com` (seed data).
 *    Facebook and TikTok sign-in avatars are not listed: their hosts are not in the code and none was observed in production (GPT's
 *    count), so they render as the placeholder until a host is confirmed from provenance.
 * Anything else renders as the placeholder, and NO request is made for it.
 */

/** One path segment of a generated media key: no leading dot, so `.` and `..` are impossible (the server's member-media rule). */
const KEY_PATH = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const UPLOADS = "/uploads/";
/** A raster inline image. SVG is excluded: an SVG can reference outside resources. */
const INLINE_RASTER = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const OWN_AVATAR_ROUTE = /^\/api\/users\/[A-Za-z0-9_-]{1,200}\/avatar(?:\?v=[A-Za-z0-9_-]{1,128})?$/;

export type ImageField = "avatar";

export const PROVIDER_IMAGE_HOSTS: Readonly<Record<ImageField, readonly string[]>> = Object.freeze({
  avatar: Object.freeze(["lh3.googleusercontent.com", "api.dicebear.com"]),
});

/**
 * The R2 public base exactly as the server's `publicUrl` uses it (no trailing slash), or null when unset or unusable: https or http,
 * no credentials, query or fragment.
 */
export function normalizeR2PublicBase(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const base = raw.trim().replace(/\/$/, "");
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  return base;
}

/** True when `value` is a ChefSire upload: `/uploads/<key>` or `${r2Base}/<key>`. */
export function isFirstPartyUpload(value: string, r2Base: string | null): boolean {
  if (value.startsWith(UPLOADS)) return KEY_PATH.test(value.slice(UPLOADS.length));
  if (r2Base && value.startsWith(`${r2Base}/`)) return KEY_PATH.test(value.slice(r2Base.length + 1));
  return false;
}

/** `value` when the page may load it for `field`, else null (render the placeholder, request nothing). */
export function renderableImageSrc(value: unknown, field: ImageField, r2Base: string | null): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  if (isFirstPartyUpload(value, r2Base)) return value;
  if (field === "avatar" && OWN_AVATAR_ROUTE.test(value)) return value;
  if (value.startsWith("data:")) return value.length <= 4_000_000 && INLINE_RASTER.test(value) ? value : null;
  if (value.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
  // Exact spelling only: the string must itself begin `https://<listed host>/`, so no backslash, case or userinfo variant slips through.
  return PROVIDER_IMAGE_HOSTS[field].some((host) => parsed.hostname === host && value.startsWith(`https://${host}/`)) ? value : null;
}
