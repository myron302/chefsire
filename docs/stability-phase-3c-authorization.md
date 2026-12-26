# Stability Phase 3C — Authorization and private-data protection

Scope: meal plans, private clubs, seller revenue. Facebook/TikTok/Instagram OAuth, payments, hosting and production data are untouched.

## Confirmed on `main` (68436a4) and reproduced by the new suites

| Finding | Reproduction (baseline) |
| --- | --- |
| `GET /api/meal-plans/:id` returned draft plans and `version.mealStructure` of paid plans to anyone, including anonymous callers | meal-plan suite: 5 of 7 access tests fail on baseline |
| Same plan reachable through `GET/POST /meal-plans/:id/comments|like|save`, `GET /me/saved-meal-planner-items`, `POST /meal-planner/events` | included in the same suite |
| `GET /api/clubs/:id` and `GET /api/clubs/:id/posts` served private clubs (details, posts, linked recipes) to guests and non-members; `PATCH /:id/posts/:postId` ignored membership | clubs suite: 3 of 6 fail on baseline |
| `GET /api/marketplace/sellers/:sellerId/analytics` returned `monthlyRevenue`, sales and tier with no authentication | analytics suite: 4 of 7 fail on baseline |
| **Found while testing:** every public product read (`/products`, `/products/:id`, `/sellers/:id/products`, `/storefront/:username`) embedded the seller's full `users` row (password hash, email, `monthlyRevenue`, provider ids) | public-read test fails on baseline |

## Rules now enforced

Meal plans (`server/lib/meal-plan-access.ts`)
- creator: full access, any status.
- holder of a `verified_paid` / `free_acquired` entitlement: full access (kept if the creator later unpublishes — they paid for it).
- anyone else, published plan: storefront preview (`version: null`, `access.contentLocked: true`).
- anyone else, draft/unpublished plan: 404 identical to a missing id.
- `legacy_unverified` rows, likes, saves and comments are not entitlements. Free plans need the existing one-click free acquisition (`POST /meal-plans/:id/purchase`).
- Social actions, comments, analytics events and the saved-items list apply the same visibility rule.

Clubs: `is_public = true` clubs are unchanged. Otherwise (including NULL) details and posts require a `club_memberships` row or being the creator; others get `403 {code: "CLUB_PRIVATE"}` with no club data. Pending join requests are not memberships. Editing a post requires current access.

Seller analytics: `requireAuth`; only the seller (session id === `:sellerId`) or a current administrator (`hasCurrentAdminAuthority`) may read. Other callers get the same 403 whether or not the seller exists. Public product/storefront responses embed `serializePublicUser(seller)` only.

## Recipe visibility (review follow-up)

Codex noted that excluding "any recipe a private-club post references" from search hides public recipes that were merely shared into a private club (reproduced: a public recipe shared by a member vanished from search), and lets any member suppress someone else's recipe by referencing its id.

Model: `recipes.origin_club_id` (migration `server/migrations/20261019_recipe_origin_club.sql`, additive and idempotent, passes the Phase 3B destructive-SQL guard) records the club a recipe was **created for**. It is written once, when `POST /clubs/:id/posts` creates a recipe from an inline template, and never by referencing an existing recipe.
- `origin_club_id IS NULL`: ordinary recipe, never restricted, however many club posts share it.
- set: visible to everyone while that club is public; otherwise only to the club's creator and members.
- Sharing an existing recipe only links it. The id is validated (unknown or unreadable: 404), and a recipe private to another club cannot be pushed into this one (403).
- **Added 2026-12-26 (GPT, #1536, 2026-12-25 20:36 ET): the author's account.** A recipe linked to its author's own post (`recipes.post_id`) also follows that author's account, by the rule posts use: the author always sees it; nobody else sees a suspended, deactivated or closed account's; a private account's is open only to approved followers. Unlinked rows (imports, catalogue) are unchanged. Nothing is stored; going public or accepting a follow shows it at once. A conservative launch choice, not a new privacy setting; no stored consent to publish a private member's recipe exists to conflict with it.
- One rule (`server/lib/recipe-visibility.ts`) is applied by public search, club posts, recipe saves and saved lists, suggestions, duets, cook-together, remixes (create and lists) and the meal planner (pool, add entry, AI plan).
- Legacy backfill touches only rows with no post and no external source that a club post references. The club of the earliest referencing post is taken as the creating club; ties or missing timestamps resolve to a private referencing club, never to public. Unreferenced or post-linked recipes are left untouched.
- Apply the migration before (or with) the deploy: recipe reads select the new column.

## Meal-planner recipe references and shared weeks (review follow-up)

Two further findings: `POST /week/entry` rejected external provider recipes (`sourceRecipeId: "mealdb_123"`) because it treated every reference as a local id, and a shared week could carry private-club recipe data to people who were never entitled to it.

- **Local vs external** is decided by the recipes table (`classifyLocalRecipeRefs`), not by how an id looks. `recipeId` (the foreign key) must be a local recipe the actor can see (else the same 404 `Recipe not found`). `sourceRecipeId` is provenance text: if it matches a local recipe that recipe must be visible; otherwise it is stored as external metadata. A private recipe cannot be disguised as external, because its real id always matches its row. `assistant-apply` follows the same rules and now accepts external provenance (it used to demand a local row).
- **Reads re-check access every time** (`redactUnavailableRecipes`): own week, shared preview, copy responses, generate response and the public summary totals. A reader who is not currently entitled gets the slot with the recipe row, recipe link, recipe-derived name and item list removed (`recipeUnavailable: true`, name `Recipe unavailable`). This also covers a member who later leaves the club. Nothing is snapshotted in the share row.
- **Copying** omits entries whose local recipe the receiver cannot see and reports `skippedUnavailableRecipesCount` (also in `copy-impact`). If nothing is copyable the request is refused with `SHARED_WEEK_NOTHING_COPYABLE` before the target week is touched. Public, external and custom entries are copied as before; a share grants no membership.
- Recommendation generation and the stored-recommendation list in `meal-planner-advanced.ts` use the same visibility rule. Week generation's recipe pool already did.
- No migration beyond the one above.

## Autocomplete and meal-plan comment deletion (review follow-up)

- `GET /api/search/autocomplete` now passes the session viewer (`viewerIdFrom(req)`, from `optionalAuth`, never a query parameter) to `searchRecipes()`. Before, members and owners were treated as anonymous and could not find their own private-club recipes. `/api/recipes/search` and `/random` already forwarded the viewer; the unused `storage.searchLocalRecipes` now applies the same visibility rule so it cannot become an unfiltered entry point.
- `DELETE /meal-plans/:id/comments/:commentId` runs `mealPlanExists(planId, viewerId)` first: an inaccessible plan is the plain `Meal plan not found` 404, the comment is not touched and no engagement counts are returned. Ownership of the comment is still enforced.
- The shared-week `DELETE` routes (like, save, comment) returned engagement stats for a week that is no longer public, unlike their POST/GET siblings. They now use the same `publicSharedWeekExists` gate.

## Stored AI suggestions (review follow-up)

`ai_suggestions` rows keep the recipe id and a title/reason written from the recipe's title, so a suggestion made while a user was a club member kept exposing that recipe after membership was removed.
- `GET /api/suggestions/today` (and `POST /generate`) re-check every recipe-backed suggestion against the user's current rights (`filterVisibleRecipeIds`, the shared rule) and omit inaccessible ones whole. Stored rows are never deleted or edited, so history and usage counters survive and access restored later brings the suggestion back. New suggestions are generated only when nothing is stored for today, so an inaccessible row does not cause regeneration.
- `accept` and `dismiss` put the same visibility check inside the UPDATE's own WHERE clause (evaluated at write time). An inaccessible suggestion is the same plain 404 as a missing one: no metadata, no mutation.
- Drink, nutrition, weather and other recipe-less suggestions are unaffected. Visibility is never taken from the client.

## Reviews, club challenges, club-post recipe ids (review follow-up)

- **Recipe reviews** are exactly as visible as their recipe. `GET /api/reviews/recipe/:id` (now behind `optionalAuth`) and `POST /api/reviews` resolve the canonical recipe first, then check every linked id against the shared recipe rule; a restricted recipe is the plain `Recipe not found` 404 (nothing read, nothing written, no rating/count change). Editing a review, adding a photo and voting a review helpful re-check the review's recipe; a removed member gets `Review not found`. Deleting or withdrawing your own contribution stays possible.
- **Club challenges** (`challenges.club_id`): list, detail, join and progress use one shared club read rule (`server/lib/club-visibility.ts`, also now the basis of recipe visibility, so there is a single membership rule). Challenges with no club or a public club are unchanged; a private club's challenges exist only for its creator and members, a hidden detail is the same 404 as a missing one, and join/progress re-verify membership on every call.
- **Club posts** redact an unreadable recipe reference as a whole: `recipeId`, the nested `recipe`, and the `recipe` post type derived from it. This applies to the list and the PATCH response. The stored link is never rewritten; authorized viewers and public recipes shared into private clubs are unchanged.

## Cook Together and duets (review follow-up)

Both features hang off a recipe, so they follow the recipe's CURRENT visibility.
- **Cook Together:** `join` looks the session up with the recipe-visibility predicate in the same query, so a user who cannot read the recipe gets the plain `Session not found` 404 before capacity, status or participation are looked at and before anything is written (no slot used, no status change). Session detail, the `active` and `scheduled` lists and the user's history apply the same predicate. `leave`, `complete` (host) and `rate` (your own participation row) are cleanup on your own data and do not require recipe access.
- **Duets:** `like` (toggle) resolves the duet and checks its recipe first, for liking and unliking alike; an unknown duet or a restricted recipe is one 404 with no like row, counter change or notification. The by-recipe, by-user, feed and trending reads filter by the same predicate. Deleting your own duet remains available.
- Pre-existing and unchanged: the duet like/feed routes use `likes.target_type/target_id` and `follows.followed_id`, which the Drizzle schema does not declare; the new tests build tables in that shape.

## Running the new suites

They use a real local PostgreSQL, like the other `*.postgres.test.ts` suites, and recreate the tables they need. Run them one file at a time (they share table names):

    CS_TEST_PG_URL=postgres://postgres@127.0.0.1:5432/chefsire_test npx tsx --test server/routes/meal-plan-access.postgres.test.ts
