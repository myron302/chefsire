/**
 * Cross-member POST cases: content -- recipes, remixes, recipe reviews, meal-plan blueprints (publish, review, like/save/comment) and
 * the allergy checks. See server/routes/cross-member-create.postgres.test.ts for what each case proves.
 *
 * The private parents used here:
 *  - a recipe created for a PRIVATE club (recipes.origin_club_id; lib/recipe-visibility.ts): visible only to the club's creator and
 *    members, so its saves and its reviews' helpful votes are refused to everyone else;
 *  - a remix with is_public = false, or one whose recipe is such a private-club recipe (the remix read routes in remixes.ts filter on both);
 *  - a DRAFT meal-plan blueprint: it exists only for its creator and holders of an entitlement (meal-social.ts mealPlanExists,
 *    lib/meal-plan-access.ts "none: indistinguishable from one that does not exist").
 */
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import type { CaseModule } from "../cross-member-write/types";

/** A real, tiny PNG in a multipart form: the review photo route verifies and stores what it is sent, so the bytes must be an image. */
const photoForm = async () => {
  const form = new FormData();
  form.set("caption", "fixture photo");
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#3c3" } }).png().toBuffer();
  form.set("photo", new Blob([png], { type: "image/png" }), "fixture.png");
  return form;
};

const mod: CaseModule = {
  name: "content",
  async before({ call }) {
    // meal-social.ts creates meal_plan_likes / _saves / _comments on first use; create them now so a probe can read them before any call.
    // Any route behind requireMealSocialSchema does; a made-up plan id answers 404 after the tables exist.
    const r = await call("GET", "/api/meal-plans/xc-no-such-plan/comments", "staff");
    if (r.status !== 404) throw new Error(`initialising the meal-social tables: ${r.status} ${r.text}`);
  },
  cases: ({ U, local, insert, rows, other }) => {
    const tag = () => Math.random().toString(36).slice(2, 8);
    const recipe = async (values: Record<string, unknown> = {}) => (await insert("recipes", { title: `Recipe ${tag()}`, ingredients: JSON.stringify(["egg"]), instructions: JSON.stringify(["cook"]), ...values })).id as string;
    /** A private club U.owner created (and is the owner-member of), plus a recipe created for it. */
    const privateClubRecipe = async () => {
      const club = await insert("clubs", { creator_id: U.owner, name: `Private club ${tag()}`, is_public: false });
      await insert("club_memberships", { club_id: club.id, user_id: U.owner, role: "owner" });
      return { club: club.id as string, recipe: await recipe({ origin_club_id: club.id }) };
    };
    /** A private club the attacker runs, so "a member of SOME private club" is shown not to be enough. */
    const attackersOwnClub = async () => {
      const club = await insert("clubs", { creator_id: U.other, name: `Attacker's club ${tag()}`, is_public: false });
      await insert("club_memberships", { club_id: club.id, user_id: U.other, role: "owner" });
      return club.id as string;
    };
    const blueprint = (status: "draft" | "published", values: Record<string, unknown> = {}) =>
      insert("meal_plan_blueprints", { creator_id: U.owner, title: `Fixture ${status} blueprint ${tag()}`, price_in_cents: 0, status, ...values });
    /** A meal_plan_purchases row that is NOT an entitlement (legacy, unverified): it must open nothing. */
    const unverifiedPurchase = (userId: string, blueprintId: string) =>
      insert("meal_plan_purchases", { user_id: userId, blueprint_id: blueprintId, price_paid_cents: 500, payment_status: "unverified", acquisition_type: "legacy_unverified" });
    const freeEntitlement = (userId: string, blueprintId: string) =>
      insert("meal_plan_purchases", { user_id: userId, blueprint_id: blueprintId, price_paid_cents: 0, payment_status: "free_acquired", acquisition_type: "free" });
    const blueprintProbe = (table: string, id: string) =>
      rows(`SELECT b.id, b.status, b.creator_id, (SELECT coalesce(json_agg(x.* ORDER BY x.id), '[]') FROM ${table} x WHERE x.blueprint_id = b.id) AS children FROM meal_plan_blueprints b WHERE b.id = $1`, id);
    const remixProbe = (table: string, id: string) =>
      rows(`SELECT r.id, r.is_public, r.likes_count, r.saves_count, (SELECT coalesce(json_agg(x.* ORDER BY x.id), '[]') FROM ${table} x WHERE x.remix_id = r.id) AS children FROM recipe_remixes r WHERE r.id = $1`, id);

    // ---------------------------------------------------------------- remixes: like / save (caller-relation; the public remix is open by design)
    const remixCase = (kind: "like" | "save", variant: "private" | "club") => ({ seed: async () => {
      const remixed = variant === "club" ? (await privateClubRecipe()).recipe : await recipe();
      const rm = await insert("recipe_remixes", { original_recipe_id: await recipe(), remixed_recipe_id: remixed, user_id: U.owner, is_public: variant === "club" });
      const why = variant === "private"
        ? "a private remix (is_public = false) is the author's alone; every remix read route filters it out, so liking or saving it must too"
        : "a public remix of a recipe made for a private club is hidden by the remix read routes' recipeVisibleToViewer filter";
      return {
        url: `/api/remixes/${rm.id}/${kind}`, body: {}, probe: remixProbe(kind === "like" ? "remix_likes" : "remix_saves", rm.id),
        attempts: [
          { as: "other" as const, status: 404, why: `${why}; a public remix is open to any member by design` },
          { as: "customer" as const, status: 404, holds: "none" as const },
          { as: "other" as const, body: { userId: U.owner }, status: 404, why: "a userId in the body is not read; the actor is the session" },
        ],
      };
    } });

    return {
      // ---------------------------------------------------------------- recipes: save (caller-relation)
      "POST /api/recipes/:id/save": { ownerStatus: 201, seed: async () => {
        const { recipe: r } = await privateClubRecipe();
        await attackersOwnClub();
        return {
          url: `/api/recipes/${r}/save`, body: {},
          probe: rows(`SELECT r.id, r.origin_club_id, (SELECT coalesce(json_agg(s.* ORDER BY s.id), '[]') FROM recipe_saves s WHERE s.recipe_id = r.id) AS saves FROM recipes r WHERE r.id = $1`, r),
          attempts: [
            { as: "other", status: 404, why: "a recipe made for a private club is a missing recipe to a non-member (recipes.ts canViewRecipe); an ordinary or public-club recipe may be saved by anyone" },
            { as: "other", body: { userId: U.owner }, status: 403, why: "a body userId naming the club's creator is refused, not obeyed (recipes/auth.ts)" },
            { as: "other", url: `/api/recipes/${r}/save?userId=${U.owner}`, status: 403, why: "the same as a query parameter" },
            { as: "customer", status: 404, holds: "none" },
          ],
        };
      } },

      "POST /api/remixes/:id/like": remixCase("like", "private"),
      "POST /api/remixes/:id/like #private-club recipe": remixCase("like", "club"),
      "POST /api/remixes/:id/save": remixCase("save", "private"),
      "POST /api/remixes/:id/save #private-club recipe": remixCase("save", "club"),

      // ---------------------------------------------------------------- recipe reviews: only the review's AUTHOR adds photos (multipart)
      "POST /api/reviews/:reviewId/photos": { seed: async () => {
        // A review of an ordinary public recipe: anyone may read it, so the refusal here is about authorship, not visibility (the
        // private-recipe refusal is reviews-recipe-privacy.postgres.test.ts's). Every attempt and the owner's control send the same form.
        const r = (await insert("recipes", { title: `xc photo recipe ${randomUUID().slice(0, 6)}`, ingredients: JSON.stringify(["egg"]), instructions: JSON.stringify(["cook"]) })).id;
        const rv = await insert("recipe_reviews", { user_id: U.owner, recipe_id: r, rating: 5, review_text: "fixture review with photos" });
        // The owner really follows the creator, so "someone the owner follows" below is a relation the fixture gives.
        await local.query(`INSERT INTO follows (follower_id, following_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [U.owner, U.creator]);
        return {
          url: `/api/reviews/${rv.id}/photos`, body: await photoForm(),
          probe: rows(`SELECT r.*, (SELECT coalesce(json_agg(p.* ORDER BY p.id), '[]') FROM recipe_review_photos p WHERE p.review_id = r.id) AS photos FROM recipe_reviews r WHERE r.id = $1`, rv.id),
          attempts: other(403, [
            { as: "customer", status: 403, holds: "none" },
            { as: "creator", status: 403, why: "someone the owner follows is no closer to the owner's review",
              holds: { relation: "someone the owner follows", unproved: "the follow is the OWNER's, and the creator's account is public: no GET answers the followed member differently by status (follows.ts /status/:targetId and posts.ts /follows/:a/:b report only the caller's own outgoing follow, 200 to anyone; /requests/incoming lists pending requests only). The follows row is inserted directly above" } },
          ]),
        };
      }, ownerStatus: 201 },

      // ---------------------------------------------------------------- recipe reviews: helpful (caller-relation)
      "POST /api/reviews/:reviewId/helpful": { seed: async () => {
        const { club, recipe: r } = await privateClubRecipe();
        await insert("club_memberships", { club_id: club, user_id: U.creator, role: "member" });
        await attackersOwnClub();
        const rv = await insert("recipe_reviews", { user_id: U.creator, recipe_id: r, rating: 4, review_text: "fixture review" });
        return {
          url: `/api/reviews/${rv.id}/helpful`, body: {},
          probe: rows(`SELECT r.id, r.helpful_count, (SELECT coalesce(json_agg(h.* ORDER BY h.id), '[]') FROM review_helpful h WHERE h.review_id = r.id) AS votes FROM recipe_reviews r WHERE r.id = $1`, rv.id),
          attempts: [
            { as: "other", status: 404, why: "a review of a private-club recipe is a missing review to a non-member (reviews.ts reviewRecipeReadable); a review of a public recipe may be voted on by anyone" },
            { as: "customer", status: 404, holds: "none" },
            { as: "other", body: { userId: U.owner }, status: 404, why: "a userId in the body is not read" },
          ],
        };
      } },

      // ---------------------------------------------------------------- meal-plan blueprints: owner-only publish / unpublish
      "POST /api/meal-plans/:id/publish": { seed: async () => {
        const b = await blueprint("draft");
        await freeEntitlement(U.customer, b.id);
        return {
          url: `/api/meal-plans/${b.id}/publish`, body: {},
          probe: rows(`SELECT id, status, creator_id FROM meal_plan_blueprints WHERE id = $1`, b.id),
          attempts: [
            { as: "other", status: 404 },
            { as: "customer", status: 404, why: "holding an entitlement to the plan does not make you its creator",
              holds: { relation: "a holder of a free entitlement to the draft plan", get: `/api/meal-plans/${b.id}` } },
            { as: "other", body: { creatorId: U.owner, userId: U.owner }, status: 404, why: "a creatorId/userId in the body is not read" },
          ],
        };
      } },
      "POST /api/meal-plans/:id/unpublish": { seed: async () => {
        const b = await blueprint("published");
        await freeEntitlement(U.customer, b.id);
        return {
          url: `/api/meal-plans/${b.id}/unpublish`, body: {},
          probe: rows(`SELECT id, status, creator_id FROM meal_plan_blueprints WHERE id = $1`, b.id),
          attempts: [
            { as: "other", status: 404 },
            { as: "customer", status: 404, why: "a buyer cannot pull the plan off the storefront",
              holds: { relation: "a holder of a free entitlement to the published plan", unproved: "the plan is published, so GET /api/meal-plans/:id answers every member 200 (the entitled get the contents, others the preview: the same status) and no other GET is gated on the entitlement; the same freeEntitlement row IS proved an entitlement on a draft by the publish case" } },
            { as: "other", body: { creatorId: U.owner, userId: U.owner }, status: 404, why: "a creatorId/userId in the body is not read" },
          ],
        };
      } },

      // ---------------------------------------------------------------- meal-plan review (entitlement holders only; the entitled party is the buyer)
      "POST /api/meal-plans/:id/review": { seed: async () => {
        const b = await blueprint("published");
        await freeEntitlement(U.customer, b.id);
        await unverifiedPurchase(U.other, b.id);
        return {
          owner: "customer", url: `/api/meal-plans/${b.id}/review`, body: { rating: 5, comment: "fixture review" },
          probe: blueprintProbe("meal_plan_reviews", b.id),
          attempts: [
            { as: "other", status: 403, why: "only a holder of an entitlement (free_acquired / verified_paid) may review; other's legacy unverified purchase row is not one" },
            { as: "owner", status: 403, why: "the plan's creator holds no entitlement and cannot review their own plan",
              holds: { relation: "the plan's creator", unproved: "the plan is published, so GET /api/meal-plans/:id answers its creator and a stranger 200 alike, and the creator-only reads (/my-plans, /analytics) answer every member 200 about their own plans; creator_id is inserted directly above" } },
            { as: "creator", status: 403, holds: "none" },
            { as: "other", body: { rating: 5, comment: "fixture review", userId: U.customer }, status: 403, why: "a userId naming the buyer is not read" },
          ],
        };
      } },

      // ---------------------------------------------------------------- meal-plan like / save / comments (caller-relation on a DRAFT)
      ...Object.fromEntries((["like", "save", "comments"] as const).map((kind) => [`POST /api/meal-plans/:id/${kind}`, {
        ownerStatus: kind === "comments" ? 201 : 200,
        seed: async () => {
          const b = await blueprint("draft");
          await unverifiedPurchase(U.other, b.id);
          return {
            url: `/api/meal-plans/${b.id}/${kind}`, body: kind === "comments" ? { comment: "fixture comment" } : {},
            probe: blueprintProbe(kind === "like" ? "meal_plan_likes" : kind === "save" ? "meal_plan_saves" : "meal_plan_comments", b.id),
            attempts: [
              { as: "other" as const, status: 404, why: "a draft exists only for its creator and entitlement holders (meal-social.ts mealPlanExists); other's unverified purchase row is not an entitlement. A published plan is open to every member by design" },
              { as: "customer" as const, status: 404, holds: "none" as const },
              { as: "other" as const, body: { ...(kind === "comments" ? { comment: "fixture comment" } : {}), userId: U.owner, creatorId: U.owner }, status: 404, why: "a userId/creatorId in the body is not read" },
            ],
          };
        },
      }])),
    };
  },
  notSwept: {
    "POST /api/allergies/check-barcode/:barcode": "a pure lookup with no private parent: product_allergens is one global, ownerless table keyed by barcode (shared/schema/domains/pantry-allergens-community.ts productAllergens), and the answer is computed from the CALLER's own family members (allergies.ts:584); it writes nothing, so there is no owner to refuse and no control",
    "POST /api/allergies/check-recipe/:recipeId": "a pure lookup that writes nothing, so no entitled call can change a probe. Its private parent (a recipe made for a private club) IS guarded: allergies.ts check-recipe answers 404 for a local recipe the caller cannot see (classifyLocalRecipeRefs), added in this sweep and held by X3 in the suite -- before, any member learned a private-club recipe's allergens through their own family's warnings",
    "POST /api/meal-planner/week/shared/:token/comments": "the only non-public variant (a share switched back to private keeps its token, meal-planner-week.ts:593) is refused to EVERYONE, the week's own owner included (meal-social.ts:197 publicSharedWeekExists has no owner exception), so no entitled party exists for a control; the public share is open to any member by design. The private-share refusal of these routes is covered by meal-plan-access.postgres.test.ts",
    "POST /api/meal-planner/week/shared/:token/like": "same as shared/:token/comments: a private share is refused to everyone including its owner (meal-social.ts:197), so no control exists; the public share is open by design",
    "POST /api/meal-planner/week/shared/:token/save": "same as shared/:token/comments: a private share is refused to everyone including its owner (meal-social.ts:197), so no control exists; the public share is open by design",
    "POST /api/meal-planner/week/shared/:token/copy": "copies a PUBLIC share into the CALLER's own planner (writes only the caller's rows). A private share is 404 for everyone (meal-planner-week.ts:913) and the share's owner is refused on their own week (400, :917), so no entitled party exists for a private parent and no control is possible",
    "POST /api/meal-plans/:id/purchase": "the only private variant, a draft, is unpurchasable by everyone, so no control exists: its creator and entitlement holders get 400 and everyone else the missing-id 404 (#1605; held by meal-plan-access.postgres.test.ts), both before any write; a published free plan is open to any member by design and a paid one is 503 for everyone (no verified checkout)",
  },
};
export default mod;
