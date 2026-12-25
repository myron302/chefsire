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
 *        Facebook and TikTok sign-in avatars are not listed: their hosts are not in the code and none was observed in production
 *        (GPT's count), so they render as the placeholder until a host is confirmed from provenance.
 *      notification (`notifications.image_url`): a snapshot taken when the notice was written, never refreshed. Its writers copy the
 *        actor's `users.avatar` (notification-service.ts, drinks.ts) or a product's first image (store-drops.ts, first-party since
 *        #1807), so it gets exactly the avatar hosts and no more.
 *      post (`posts.image_url`, `posts.additional_images`, picture or video): only `server/seed.ts`, which writes
 *        `https://images.unsplash.com/photo-<id>?...`. That exact path shape is allowed, nothing else on that host.
 *      recipe (`recipes.image_url`, and the planner's `meal_plan_entries.source_recipe_image_url` snapshot of it): TheMealDB import
 *        (`recipe.service.ts`, `recipes-service.ts`: `strMealThumb`, `https://www.themealdb.com/images/media/meals/<name>.<ext>`) and
 *        `server/seed.ts` (`https://images.unsplash.com/photo-<id>`), each in exactly that path shape. Paprika import is not listed:
 *        it is paused (#1795) and took any host. The planner snapshot accepts any string on write, so the render rule is what holds.
 *      clubPost (`club_posts.image_url`, picture or video): no outside writer at all (the club post route, and the legacy media
 *        remediation, which rewrites to R2), so first-party only.
 *      product (`products.images`, every entry, and its snapshots: the drops list's `productImages`, an order's `product.images`):
 *        written only by the Marketplace create and update routes, upload-only since #1807 (an update keeps the entries the product
 *        already had, so a pre-#1807 outside address can survive there), and by the legacy media remediation, which rewrites to R2.
 *        `server/seed.ts`'s sample products set `imageUrl`, which is not a column of `products`, so the seed writes no product
 *        picture. First-party only.
 *      story (`stories.image_url`, a Bite's picture or video): `POST /api/bites` (upload-only, inline data persisted to an upload),
 *        `server/scripts/migrate-base64-images.ts` (rewrites to an upload) and `server/seed.ts`, which writes
 *        `https://images.unsplash.com/photo-<id>?...`. So first-party plus exactly the seed's Unsplash shape, as for posts.
 *      duet (`recipe_duets.duet_image_url`, `duet_video_url`): only `POST /api/duets` (upload-only since #1807) and the legacy media
 *        remediation (rewrites to R2). No seed. First-party only.
 *      reviewPhoto (`recipe_review_photos.photo_url`): only the review photo upload (`storeVerifiedImage`, folder `reviews`) and the
 *        remediation. First-party only.
 *      storeMedia (a store's `layout.customization.logo` and `bannerImage`): only `PUT /api/stores/:id` (upload-only since #1807; it
 *        keeps the store's current logo and banner as they are), and no seed or template sets either. First-party only.
 *      catering (`catering_packages.cover_image` and `gallery_images`, `catering_portfolio_items.image`): the package routes
 *        (`coverImage`/`galleryImages` upload-only since #1807; the cover upload route stores an upload), the portfolio upload route
 *        (stores an upload; the portfolio PATCH cannot change the image), and the legacy media remediation (rewrites to R2). No seed.
 *        First-party only.
 *      competitionPhoto (`competition_participants.final_dish_photo_url`): the competition submit route (upload-only since #1807,
 *        `competition-requests.ts`) and `server/scripts/seed-competitions.ts`, which writes `https://images.unsplash.com/photo-<id>?...`.
 *        So first-party plus exactly that seed shape.
 *      clubCover (`clubs.cover_image`): no route writes it (club create takes no picture, and nothing updates a club), and the legacy
 *        media remediation rewrites to R2. First-party only.
 * Anything else renders as the placeholder, and NO request is made for it. The rule is the same for `<video src>`: a video is
 * fetched by the viewer's browser exactly like a picture.
 */

/** One path segment of a generated media key: no leading dot, so `.` and `..` are impossible (the server's member-media rule). */
const KEY_PATH = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const UPLOADS = "/uploads/";
/** A raster inline image. SVG is excluded: an SVG can reference outside resources. */
const INLINE_RASTER = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const OWN_AVATAR_ROUTE = /^\/api\/users\/[A-Za-z0-9_-]{1,200}\/avatar(?:\?v=[A-Za-z0-9_-]{1,128})?$/;

export type ImageField = "avatar" | "notification" | "post" | "clubPost" | "recipe" | "product" | "clubCover" | "story" | "duet" | "reviewPhoto" | "storeMedia" | "catering" | "competitionPhoto";

/** A provider host with a named writer for a field, and (when the writer only ever produces one shape) the path it writes. */
type ProviderRule = { readonly host: string; readonly path?: RegExp };

const AVATAR_PROVIDERS: readonly ProviderRule[] = Object.freeze([
  { host: "lh3.googleusercontent.com" },
  { host: "api.dicebear.com" },
]);

/** `server/seed.ts` writes only `https://images.unsplash.com/photo-<id>?<sizing>`, so nothing else on that host is allowed. */
const SEED_UNSPLASH: ProviderRule = Object.freeze({ host: "images.unsplash.com", path: /^\/photo-[A-Za-z0-9-]{1,100}$/ });

export const PROVIDER_IMAGE_RULES: Readonly<Record<ImageField, readonly ProviderRule[]>> = Object.freeze({
  avatar: AVATAR_PROVIDERS,
  notification: AVATAR_PROVIDERS,
  post: Object.freeze([SEED_UNSPLASH]),
  recipe: Object.freeze([
    { host: "www.themealdb.com", path: /^\/images\/media\/meals\/[A-Za-z0-9_-]{1,100}\.(?:jpg|jpeg|png)$/ },
    SEED_UNSPLASH,
  ]),
  clubPost: Object.freeze([]),
  product: Object.freeze([]),
  clubCover: Object.freeze([]),
  story: Object.freeze([SEED_UNSPLASH]),
  duet: Object.freeze([]),
  reviewPhoto: Object.freeze([]),
  storeMedia: Object.freeze([]),
  catering: Object.freeze([]),
  competitionPhoto: Object.freeze([SEED_UNSPLASH]),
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
  if ((field === "avatar" || field === "notification") && OWN_AVATAR_ROUTE.test(value)) return value;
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
  if (!Object.prototype.hasOwnProperty.call(PROVIDER_IMAGE_RULES, field)) return null;
  const rules = PROVIDER_IMAGE_RULES[field];
  return rules.some(
    (rule) =>
      parsed.hostname === rule.host && value.startsWith(`https://${rule.host}/`) && (!rule.path || rule.path.test(parsed.pathname)),
  )
    ? value
    : null;
}
