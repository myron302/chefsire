/**
 * Cross-member POST cases: drinks-commerce -- collections and bundles (items, reviews, gifts), creator memberships, drops (RSVP and
 * events), creator collaborations, drinks alerts, custom drinks (like, save, photo), challenge entries and a member's own badges.
 * See server/routes/cross-member-create.postgres.test.ts for what each case proves.
 *
 * The private parents used here:
 *  - a WITHHELD drink: a drink_recipes row whose creator put it only in a PRIVATE collection of their own. withheldPremiumSlugsForViewer
 *    (routes/drinks.ts) withholds it from everyone but its creator and entitled buyers, and the challenge-entry and collection-item
 *    writes refuse to file it under anyone else's name;
 *  - a drop that is members-only, or not yet published (canViewerSeeCreatorDrop: only the creator, or an active member, sees it);
 *  - a custom drink with is_public = false (storage.lockVisibleDrink: is_public OR the caller's own).
 * Every checkout route answers 503 before reading its parent while Square is not configured, and nothing here may reach Square: those
 * are in notSwept with the line that refuses them.
 */
import { randomUUID } from "node:crypto";
import type { CaseModule } from "../cross-member-write/types";

const mod: CaseModule = {
  name: "drinks-commerce",
  cases: ({ U, local, insert, rows, byId, other }) => {
    const tag = () => randomUUID().slice(0, 8);
    const day = 86400_000;
    const collection = async (by: string, extra: Record<string, unknown> = {}) =>
      (await insert("drink_collections", { user_id: by, name: `Collection ${tag()}`, is_public: true, ...extra })).id as string;
    const premium = (by: string, extra: Record<string, unknown> = {}) =>
      collection(by, { is_premium: true, access_type: "premium_purchase", price_cents: 500, ...extra });
    /** A drink recipe `by` made and put only in a PRIVATE premium collection of their own: withheld from everyone else. */
    const withheldDrink = async (by: string) => {
      const slug = `xc-drink-${tag()}`;
      await insert("drink_recipes", { slug, name: `Drink ${slug}`, category: "smoothies", user_id: by, source: "user" });
      await insert("drink_collection_items", { collection_id: await premium(by, { is_public: false }), drink_slug: slug });
      return slug;
    };
    const customDrink = (by: string, isPublic: boolean) =>
      insert("custom_drinks", { user_id: by, name: `Drink ${tag()}`, category: "smoothies", ingredients: JSON.stringify([]), calories: 1, protein: 1, carbs: 1, fiber: 1, fat: 1, is_public: isPublic });
    const drinkProbe = (table: string, id: string) =>
      rows(`SELECT d.*, (SELECT json_agg(x ORDER BY x.id) FROM ${table} x WHERE x.drink_id = d.id) AS children FROM custom_drinks d WHERE d.id = $1`, id);
    const drop = (by: string, values: Record<string, unknown>) =>
      insert("creator_drops", { creator_user_id: by, title: `Drop ${tag()}`, drop_type: "update", scheduled_for: new Date(Date.now() + day), visibility: "public", is_published: true, ...values });
    const dropProbe = (id: string) => rows(`SELECT d.*,
      (SELECT json_agg(r ORDER BY r.id) FROM creator_drop_rsvps r WHERE r.drop_id = d.id) AS rsvps,
      (SELECT json_agg(e ORDER BY e.id) FROM creator_drop_events e WHERE e.drop_id = d.id) AS events
      FROM creator_drops d WHERE d.id = $1`, id);
    /** `creator`'s membership plan (one per creator: a unique index), made on first use. */
    const planOf = async (creator: string) =>
      (await local.query(`SELECT id FROM creator_membership_plans WHERE creator_user_id = $1`, [creator])).rows[0]?.id as string | undefined
        ?? (await insert("creator_membership_plans", { creator_user_id: creator, slug: `xc-plan-${tag()}`, name: "Fixture plan", price_cents: 500 })).id as string;
    /** `member` holds an active membership of `creator`'s plan. */
    const membership = async (member: string, creator: string) => {
      await local.query(`DELETE FROM creator_memberships WHERE user_id = $1 AND creator_user_id = $2`, [member, creator]); // one per pair (unique)
      return insert("creator_memberships", { user_id: member, creator_user_id: creator, plan_id: await planOf(creator), status: "active", started_at: new Date(Date.now() - day) });
    };
    /** A follower of `creator` who is NOT their member (an earlier case may have made them one). */
    const followerOnly = async (who: string, creator: string) => {
      await local.query(`DELETE FROM creator_memberships WHERE user_id = $1 AND creator_user_id = $2`, [who, creator]);
      await follow(who, creator);
    };
    /** `follower` follows `target` (once). */
    const follow = (follower: string, target: string) =>
      local.query(`INSERT INTO follows (follower_id, following_id) SELECT $1::varchar, $2::varchar WHERE NOT EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND following_id = $2)`, [follower, target]);
    const collaboration = (inviter: string, invitee: string) =>
      insert("creator_collaborations", { owner_creator_user_id: inviter, collaborator_user_id: invitee, collaboration_type: "collection", target_id: `xc-target-${tag()}`, status: "pending" });

    const collaborationCase = (verb: "accept" | "decline") => ({ seed: async () => {
      // The creator invited the owner; only the invitee answers an invite.
      const c = await collaboration(U.creator, U.owner);
      const mine = await collaboration(U.owner, U.other);
      return { url: `/api/drinks/collaborations/${c.id}/${verb}`, body: {}, probe: rows(`SELECT * FROM creator_collaborations WHERE id = ANY($1::varchar[]) ORDER BY id`, [c.id, mine.id]), attempts: other(404, [
        { as: "creator", status: 404, why: "the inviting creator cannot answer the invite on the invitee's behalf",
          holds: { relation: "the collaboration's inviter", unproved: "the only collaboration GET is /api/drinks/collaborations/mine, a list that answers every member 200 (the inviter sees the row in its content only); no GET takes a collaboration id" } },
        { as: "other", body: { userId: U.owner, collaboratorUserId: U.owner }, status: 404, why: "the invitee's id in the body is not read" },
        { as: "customer", holds: "none", status: 404 },
      ]) };
    } });

    const engagementCase = (kind: "like" | "save") => ({ seed: async () => {
      const d = await customDrink(U.owner, false);
      return { url: `/api/drinks/custom-drinks/${d.id}/${kind}`, body: {}, probe: drinkProbe(kind === "like" ? "drink_likes" : "drink_saves", d.id), attempts: other(404, [
        { as: "customer", holds: "none", body: { userId: U.owner, user_id: U.owner }, status: 404, why: `a private custom drink (is_public = false) is its maker's alone; a public one may be ${kind}d by any member by design` },
      ]) };
    } });

    return {
      // ---------------------------------------------------------------- alerts: a member's own notifications
      "POST /api/drinks/alerts/:id/read": { seed: async () => {
        const n = await insert("notifications", { user_id: U.owner, type: "drink_creator_public_drop", title: "A drop", message: "x", read: false });
        return { url: `/api/drinks/alerts/${n.id}/read`, body: {}, probe: byId("notifications", n.id), attempts: other(404, [
          { as: "other", body: { userId: U.owner }, status: 404, why: "the UPDATE is scoped to the caller's own notifications; the owner's id in the body is not read" },
          { as: "creator", holds: "none", status: 404 },
        ]) };
      } },

      // ---------------------------------------------------------------- bundles: only the bundle's creator adds, and only their own collections
      "POST /api/drinks/bundles/:id/items": { seed: async () => {
        const b = await insert("drink_bundles", { user_id: U.owner, slug: `xc-${tag()}`, name: "Fixture bundle", is_premium: true, price_cents: 900 });
        const c = await premium(U.owner);
        const mine = await insert("drink_bundles", { user_id: U.other, slug: `xc-${tag()}`, name: "Attacker's bundle", is_premium: true, price_cents: 900 });
        return { url: `/api/drinks/bundles/${b.id}/items`, body: { collectionId: c, sortOrder: 1 },
          probe: rows(`SELECT b.*, (SELECT json_agg(i ORDER BY i.bundle_id, i.collection_id) FROM drink_bundle_items i WHERE i.bundle_id = b.id OR i.collection_id = $2) AS items FROM drink_bundles b WHERE b.id = $1`, b.id, c),
          attempts: other(403, [
            { as: "other", body: { collectionId: c, userId: U.owner, user_id: U.owner }, status: 403, why: "the owner's id in the body is not an ownership claim" },
            { as: "other", url: `/api/drinks/bundles/${mine.id}/items`, status: 400, why: "the attacker's own bundle with the owner's collection: only your own Premium Purchase collections" },
          ]) };
      }, ownerStatus: 201 },

      // ---------------------------------------------------------------- challenges: entering a drink you may not see
      "POST /api/drinks/challenges/:slug/join": { seed: async () => {
        // Challenges are global and open to every member; what may not be filed is a drink the caller cannot see. The owner's withheld drink.
        const ch = await insert("drink_challenges", { slug: `xc-ch-${tag()}`, title: "Fixture challenge", description: "x", starts_at: new Date(Date.now() - day), ends_at: new Date(Date.now() + day), is_active: true });
        const slug = await withheldDrink(U.owner);
        return { url: `/api/drinks/challenges/${ch.slug}/join`, body: { drinkSlug: slug },
          probe: rows(`SELECT c.*, (SELECT json_agg(s ORDER BY s.id) FROM drink_challenge_submissions s WHERE s.challenge_id = c.id OR s.drink_slug = $2) AS submissions FROM drink_challenges c WHERE c.id = $1`, ch.id, slug),
          attempts: other(403, [
            { as: "customer", holds: "none", body: { drinkSlug: slug, userId: U.owner }, status: 403, why: "another creator's withheld drink: the submissions list would publish it; the creator's id in the body is stripped. Any drink the caller may see (canonical, public, their own, bought) can be entered" },
          ]) };
      }, ownerStatus: 201 },

      // ---------------------------------------------------------------- collaborations: only the invitee answers
      "POST /api/drinks/collaborations/:id/accept": collaborationCase("accept"),
      "POST /api/drinks/collaborations/:id/decline": collaborationCase("decline"),

      // ---------------------------------------------------------------- collections: only the creator adds items, and only drinks they may see
      "POST /api/drinks/collections/:id/items": { seed: async () => {
        const c = await collection(U.owner);
        const slug = await withheldDrink(U.owner);
        const mine = await collection(U.other);
        return { url: `/api/drinks/collections/${c}/items`, body: { drinkSlug: slug },
          probe: rows(`SELECT c.*, (SELECT json_agg(i ORDER BY i.collection_id, i.drink_slug) FROM drink_collection_items i WHERE i.collection_id = c.id OR i.drink_slug = $2) AS items FROM drink_collections c WHERE c.id = $1`, c, slug),
          attempts: other(403, [
            { as: "other", body: { drinkSlug: slug, userId: U.owner, user_id: U.owner }, status: 403, why: "the owner's id in the body is not an ownership claim" },
            { as: "other", url: `/api/drinks/collections/${mine}/items`, status: 403, why: "the attacker's own collection with the owner's withheld drink: filing someone else's paid work under your name" },
          ]) };
      }, ownerStatus: 201 },

      "POST /api/drinks/collections/:id/items #a drink anyone may see": { seed: async () => {
        // A standalone recipe in no collection is never withheld, so here the collection's ownership check is the only thing refusing.
        const c = await collection(U.owner);
        const slug = `xc-drink-${tag()}`;
        await insert("drink_recipes", { slug, name: `Drink ${slug}`, category: "smoothies", user_id: U.creator, source: "user" });
        return { url: `/api/drinks/collections/${c}/items`, body: { drinkSlug: slug },
          probe: rows(`SELECT c.*, (SELECT json_agg(i ORDER BY i.collection_id, i.drink_slug) FROM drink_collection_items i WHERE i.collection_id = c.id) AS items FROM drink_collections c WHERE c.id = $1`, c),
          attempts: other(403, [
            { as: "creator", status: 403, why: "the drink's own maker cannot file it into someone else's collection",
              holds: { relation: "the drink's maker", unproved: "the recipe is in no collection, so it is withheld from no one: every drinks GET that shows it answers its maker and a stranger 200 alike, and no GET answers a recipe's maker by status alone" } },
          ]) };
      }, ownerStatus: 201 },

      // ---------------------------------------------------------------- reviews: only a current buyer reviews a premium collection
      "POST /api/drinks/collections/:id/reviews": { seed: async () => {
        const c = await premium(U.creator);
        await insert("drink_collection_purchases", { user_id: U.owner, collection_id: c, status: "completed" });
        return { url: `/api/drinks/collections/${c}/reviews`, body: { rating: 4, title: "Fixture review", body: "good" },
          probe: rows(`SELECT c.id, (SELECT json_agg(r ORDER BY r.id) FROM drink_collection_reviews r WHERE r.collection_id = c.id) AS reviews FROM drink_collections c WHERE c.id = $1`, c),
          attempts: other(403, [
            { as: "creator", status: 403, why: "the collection's creator may not review their own collection",
              holds: { relation: "the collection's creator", unproved: "the collection is public, so GET /api/drinks/collections/:id (and its /reviews, /ownership) answer its creator and a stranger 200 alike, differing only in content; no drinks GET answers a collection's creator by status alone (the creator-dashboard views are unparameterised lists, 200 to every member)" } },
            { as: "customer", holds: "none", body: { rating: 5, userId: U.owner, user_id: U.owner }, status: 403, why: "a buyer's id in the body is not ownership" },
          ]) };
      }, ownerStatus: 201 },

      // ---------------------------------------------------------------- custom drinks: like and save need a drink the caller can see
      "POST /api/drinks/custom-drinks/:id/like": { ...engagementCase("like"), ownerStatus: 201 },
      "POST /api/drinks/custom-drinks/:id/save": { ...engagementCase("save"), ownerStatus: 201 },
      "POST /api/drinks/custom-drinks/:id/photo": { seed: async () => {
        const d = await customDrink(U.owner, true);
        return { url: `/api/drinks/custom-drinks/${d.id}/photo`, body: { imageUrl: "https://example.invalid/drink.jpg", caption: "Fixture photo" }, probe: drinkProbe("drink_photos", d.id), attempts: other(404, [
          { as: "other", body: { imageUrl: "https://example.invalid/x.jpg", userId: U.owner, user_id: U.owner }, status: 404, why: "a PUBLIC drink still takes photos only from its maker; the owner's id in the body is not read" },
          { as: "customer", holds: "none", status: 404 },
        ]) };
      }, ownerStatus: 201 },

      // ---------------------------------------------------------------- drops: a members-only drop, and an unpublished one, are the creator's
      "POST /api/drinks/drops/:id/events": { seed: async () => {
        const d = await drop(U.owner, { visibility: "members" });
        await followerOnly(U.customer, U.owner);
        await membership(U.other, U.creator);
        const forFollowers = await drop(U.owner, { visibility: "followers" }); // only to prove the follow: a follower sees it, a stranger does not
        return { url: `/api/drinks/drops/${d.id}/events`, body: { eventType: "view_drop" }, probe: dropProbe(d.id), attempts: other(404, [
          { as: "customer", status: 404, why: "a follower is not a member; a public drop's events may be tracked by anyone, even signed out, by design",
            holds: { relation: "a follower (not a member) of the drop's creator", get: `/api/drinks/drops/${forFollowers.id}` } },
          { as: "other", body: { eventType: "click_drop_target", targetType: "collection", targetId: "x", userId: U.owner }, status: 404, why: "an active member of ANOTHER creator, with the creator's id in the body" },
        ]) };
      }, ownerStatus: 201 },
      "POST /api/drinks/drops/:id/events #unpublished drop": { seed: async () => {
        const d = await drop(U.owner, { is_published: false });
        await membership(U.customer, U.owner);
        const forMembers = await drop(U.owner, { visibility: "members" }); // only to prove the membership: an active member sees it, a stranger does not
        return { url: `/api/drinks/drops/${d.id}/events`, body: { eventType: "view_drop" }, probe: dropProbe(d.id), attempts: other(404, [
          { as: "customer", status: 404, why: "an unpublished drop is the creator's alone, even to their own active members",
            holds: { relation: "an active member of the drop's creator", get: `/api/drinks/drops/${forMembers.id}` } },
        ]) };
      }, ownerStatus: 201 },
      "POST /api/drinks/drops/:id/rsvp": { seed: async () => {
        const d = await drop(U.owner, { visibility: "members" });
        await followerOnly(U.customer, U.owner);
        const forFollowers = await drop(U.owner, { visibility: "followers" }); // only to prove the follow: a follower sees it, a stranger does not
        return { url: `/api/drinks/drops/${d.id}/rsvp`, body: {}, probe: dropProbe(d.id), attempts: other(404, [
          { as: "customer", body: { userId: U.owner }, status: 404, why: "a follower is not a member; a public upcoming drop may be RSVPed by any member by design",
            holds: { relation: "a follower (not a member) of the drop's creator", get: `/api/drinks/drops/${forFollowers.id}` } },
        ]) };
      }, ownerStatus: 201 },
      "POST /api/drinks/drops/:id/rsvp #unpublished drop": { seed: async () => {
        const d = await drop(U.owner, { is_published: false });
        await membership(U.customer, U.owner);
        const forMembers = await drop(U.owner, { visibility: "members" }); // only to prove the membership: an active member sees it, a stranger does not
        return { url: `/api/drinks/drops/${d.id}/rsvp`, body: {}, probe: dropProbe(d.id), attempts: other(404, [
          { as: "customer", status: 404, why: "an unpublished drop is the creator's alone, even to their own active members",
            holds: { relation: "an active member of the drop's creator", get: `/api/drinks/drops/${forMembers.id}` } },
        ]) };
      }, ownerStatus: 201 },

      "POST /api/drinks/drops/:id/rsvp #a hidden campaign named in the body": { seed: async () => {
        // The drop is public and upcoming, so RSVPing is anyone's (the attacker's own RSVP row is the declared touch). The body may name a
        // campaign to attribute the RSVP to, and the route wrote rsvp_after_variant / rsvp_after_campaign_surface events to ANY campaign id
        // it was given (Codex, #1604): here a followers-only campaign that only a follower (U.owner) can see. Its creator is U.staff, a
        // creator nobody else in this module follows or is a member of (U.other is U.creator's member above, which would see U.creator's).
        const has = await local.query(`SELECT 1 FROM follows WHERE follower_id = $1 AND following_id = $2`, [U.owner, U.staff]);
        if (!has.rowCount) await insert("follows", { follower_id: U.owner, following_id: U.staff });
        const c = (await insert("creator_campaigns", { creator_user_id: U.staff, slug: `xc-attr-${tag()}`, name: "Followers-only campaign", visibility: "followers", is_active: true })).id as string;
        const v = (await insert("creator_campaign_cta_variants", { campaign_id: c, label: "A", cta_text: "RSVP", is_active: true })).id as string;
        const d = await drop(U.staff, {});
        // A PUBLIC campaign of another creator's, with a variant: visible to everyone, but not the drop's creator's (Codex, #1604 round 2).
        const elsewhere = (await insert("creator_campaigns", { creator_user_id: U.creator, slug: `xc-attr-${tag()}`, name: "Someone else's public campaign", visibility: "public", is_active: true })).id as string;
        const elsewhereVariant = (await insert("creator_campaign_cta_variants", { campaign_id: elsewhere, label: "B", cta_text: "RSVP", is_active: true })).id as string;
        const body = { campaignId: c, variantId: v, surface: "following_feed" };
        const probe = rows(`SELECT
            (SELECT json_agg(s ORDER BY s.id) FROM creator_campaign_surface_events s WHERE s.campaign_id = $1) AS surface,
            (SELECT json_agg(e ORDER BY e.id) FROM creator_campaign_variant_events e WHERE e.campaign_id = $1) AS variant_events,
            (SELECT row_to_json(x) FROM creator_campaigns x WHERE x.id = $1) AS campaign,
            (SELECT json_agg(s ORDER BY s.id) FROM creator_campaign_surface_events s WHERE s.campaign_id = $2) AS elsewhere_surface,
            (SELECT json_agg(e ORDER BY e.id) FROM creator_campaign_variant_events e WHERE e.campaign_id = $2) AS elsewhere_variant_events`, c, elsewhere);
        return { url: `/api/drinks/drops/${d.id}/rsvp`, body, probe, attempts: [
          { as: "other", status: 201, touches: ["creator_drop_rsvps"], why: "the RSVP to a public drop is the attacker's own; the hidden campaign gets nothing" },
          { as: "customer", holds: "none", body: { campaignId: c, surface: "following_feed" }, status: 201, touches: ["creator_drop_rsvps"], why: "the campaign alone, no variant: the surface event is refused too" },
          { as: "other", body: { campaignId: elsewhere, variantId: elsewhereVariant, surface: "following_feed" }, status: 201, touches: ["creator_drop_rsvps"],
            why: "a campaign everyone can see, but another creator's: an RSVP to this drop is not that campaign's result" },
        ] };
      }, ownerStatus: 201 },

      // ---------------------------------------------------------------- gifts: a claimed gift is its recipient's
      "POST /api/drinks/gifts/:token/claim": { seed: async () => {
        // The creator bought the owner a gift and the owner claimed it. An UNCLAIMED gift's code is a bearer token by design: whoever the
        // purchaser hands it to claims it. Once claimed it belongs to the recipient; the owner re-claiming is idempotent and refreshes it.
        const c = await premium(U.customer);
        const past = new Date(Date.now() - day);
        const g = await insert("drink_gifts", { purchaser_user_id: U.creator, recipient_user_id: U.owner, target_type: "collection", target_id: c, checkout_session_id: `xc-${tag()}`, status: "completed", gift_code: randomUUID(), claimed_at: past, completed_at: past, updated_at: past });
        await insert("drink_collection_purchases", { user_id: U.owner, collection_id: c, status: "completed", updated_at: past });
        return { url: `/api/drinks/gifts/${g.gift_code}/claim`, body: {},
          probe: rows(`SELECT g.*, (SELECT json_agg(p ORDER BY p.id) FROM drink_collection_purchases p WHERE p.collection_id = g.target_id) AS purchases FROM drink_gifts g WHERE g.id = $1`, g.id),
          attempts: other(409, [
            { as: "creator", status: 409, why: "the purchaser cannot take back a gift the recipient claimed",
              holds: { relation: "the gift's purchaser", unproved: "a gift's code is a bearer token, so GET /api/drinks/gifts/:token answers anyone 200, and GET /api/drinks/gifts is the caller's own list, 200 to every member; the purchaser differs only in content" } },
            { as: "customer", body: { userId: U.owner }, status: 409, why: "the collection's creator, with the recipient's id in the body",
              holds: { relation: "the gifted collection's creator", unproved: "the collection is public, so GET /api/drinks/collections/:id (and its /reviews, /ownership) answer its creator and a stranger 200 alike, differing only in content; no drinks GET answers a collection's creator by status alone (the creator-dashboard views are unparameterised lists, 200 to every member)" } },
          ]) };
      } },

      // ---------------------------------------------------------------- memberships: only the member cancels
      "POST /api/drinks/memberships/:id/cancel": { seed: async () => {
        const m = await membership(U.owner, U.creator);
        return { url: `/api/drinks/memberships/${m.id}/cancel`, body: {}, probe: byId("creator_memberships", m.id), attempts: other(404, [
          { as: "creator", status: 404, why: "the creator whose plan it is cannot cancel a member's membership through the member's route",
            holds: { relation: "the creator whose plan the membership is of", unproved: "no GET takes a membership id; GET /api/drinks/creator-dashboard/membership and /memberships/mine are the caller's own summaries, 200 to every member, and show the member only in content" } },
          { as: "other", body: { userId: U.owner, user_id: U.owner }, status: 404, why: "the member's id in the body is not read" },
        ]) };
      } },

      // ---------------------------------------------------------------- badges: a member's own stats only
      "POST /api/drinks/user-drink-stats/:userId/badge": { seed: async () => {
        const s = await insert("user_drink_stats", { user_id: U.owner, badges: JSON.stringify([]) });
        const body = { badge: `xc-badge-${tag()}` };
        return { url: `/api/drinks/user-drink-stats/${U.owner}/badge`, body, probe: byId("user_drink_stats", s.id), attempts: other(403, [
          { as: "creator", holds: "none", status: 403, why: "the owner's id in the :userId segment" },
          { as: "other", url: `/api/drinks/user-drink-stats/me/badge`, body: { ...body, userId: U.owner, user_id: U.owner }, status: 200, touches: ["user_drink_stats"],
            why: "\"me\" with the owner's id in the body: awards the badge to the CALLER's own stats row (created on first use), never the owner's" },
        ]) };
      } },
    };
  },
  // The three create-checkout entries below say "before the bundle/collection/plan is read". That holds on a WARM process: each route first
  // awaits ensureDrinkCollectionsSchema(), which on a cold process runs DDL and data normalisation (drink_collections.access_type,
  // promotion discount types; drinks.ts ~2293 and ~2494) across every row, not only this parent's, and the same for every caller. That is
  // schema upkeep, not the caller acting on the parent, and it runs identically for the owner and a stranger (Codex, #1604).
  notSwept: {
    "POST /api/drinks/bundles/:id/create-checkout": "503 SQUARE_NOT_CONFIGURED for every caller, the bundle's creator included, before the bundle is read "
      + "(routes/drinks.ts:25805, getSquareConfigError); past it the next step is Square, which no test may reach. The private-bundle refusal that "
      + "would follow is resolveBundlePurchaseContext (drinks.ts:16119, `!isPublic && !isOwner` -> 403)",
    "POST /api/drinks/collections/:id/create-checkout": "503 SQUARE_NOT_CONFIGURED for every caller before the collection is read (routes/drinks.ts:28627); "
      + "past it is Square. The private-collection refusal that would follow is resolveCollectionPurchaseContextWithPromo (drinks.ts:16087, 403)",
    "POST /api/drinks/creators/:userId/membership/create-checkout": "503 for every caller but the creator themselves (400, drinks.ts:24549) before the plan "
      + "is read (drinks.ts:24553, getSquareConfigError); past it is Square. Subscribing to a creator's active plan is the designed purchase, and "
      + "the checkout session it would write is the CALLER's own row",
    "POST /api/drinks/collections/:id/purchase": "writes nothing for anyone: it answers 200 alreadyOwned or 410 SQUARE_CHECKOUT_REQUIRED (drinks.ts:28835-28855), "
      + "so no control can change a probe; a private collection is refused 403 first (resolveCollectionPurchaseContextWithPromo, drinks.ts:16087)",
    "POST /api/drinks/collections/:id/apply-promo": "a pure lookup that writes nothing (drinks.ts:28465-28514), so no control can change a probe; a private "
      + "collection is refused 403 to all but its creator before the code is read (drinks.ts:28475), and the route is rate-limited and requireAuth",
    "POST /api/drinks/collections/:id/track-view": "no control possible: a private collection is refused 403 to everyone but its creator (drinks.ts:28528), and "
      + "the creator's own view is never recorded (shouldTrackCollectionView, drinks.ts:19405 -> 202, nothing written); a PUBLIC collection's view "
      + "counter is open to anyone, signed in or not, by design",
    "POST /api/drinks/collections/:id/wishlist": "no control possible: a private collection is refused 403 to all but its creator (drinks.ts:25146), and the "
      + "creator is refused 400 on their own (drinks.ts:25152); a PUBLIC premium collection may be wishlisted by any member by design, and the row "
      + "written is the caller's own",
    "POST /api/drinks/creators/:userId/follow": "nothing to refuse, as for POST /api/follows/:targetId: any member may follow anyone, and a PRIVATE creator "
      + "is never refused either -- it becomes a pending follow request (lib/social-follow.ts:55-65, followOrRequest), the designed outcome; who gets in "
      + "is decided by the follow-request accept/decline routes (cases in people), and no one may follow a private account directly, so there is no entitled control",
  },
};
export default mod;
