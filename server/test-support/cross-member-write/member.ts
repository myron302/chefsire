/**
 * Cross-member PATCH/PUT cases: everything outside catering and drinks -- posts, recipes, reviews, remixes, meal planning, pantry,
 * allergies, marketplace, stores, orders, notifications, users, clubs, wedding. See server/routes/cross-member-write.postgres.test.ts.
 */
import { randomUUID } from "node:crypto";
import type { CaseModule } from "./types";

const mod: CaseModule = {
  name: "member",
  cases: (ctx) => {
    const { U, local, insert, rows, byId, other } = ctx;
    const tag = () => randomUUID().slice(0, 8);
    /** The block and mute tables are runtime DDL (lib/member-relations.ts): created by the app's own init before a fixture row goes in. */
    const relationsReady = async () => (await import("../../lib/member-relations")).memberRelationsInit.ensure();
    const recipe = async (values: Record<string, unknown> = {}) => (await insert("recipes", { title: `Recipe ${tag()}`, ingredients: JSON.stringify(["egg"]), instructions: JSON.stringify(["cook"]), ...values })).id as string;
    /** stores.user_id is UNIQUE: one store per member, reused across the store cases (each body still changes it). */
    const store = async (by: string) => {
      const existing = (await local.query(`SELECT id FROM stores WHERE user_id = $1`, [by])).rows[0];
      if (existing) return existing.id as string;
      return (await insert("stores", { user_id: by, handle: `xw-store-${tag()}`, name: "Fixture store", published: true })).id as string;
    };
    const storeProbe = (id: string) => rows(`SELECT id, user_id, handle, name, bio, theme, layout, published, view_count FROM stores WHERE id = $1`, id);
    const product = async (by: string) => (await insert("products", { seller_id: by, name: "Fixture product", price: "5.00", category: "spices", is_active: true, inventory: 5 })).id as string;
    /** A trusted-checkout order the owner SELLS to the customer: the buyer is the second party on it. */
    const order = async (values: Record<string, unknown>) => insert("orders", {
      buyer_id: U.customer, seller_id: U.owner, product_id: await product(U.owner), quantity: 1, total_amount: "5.00", platform_fee: "0.50", seller_amount: "4.50",
      checkout_idempotency_key: `xw-${randomUUID()}`, seller_tier_snapshot: "free", commission_rate_snapshot: "10.00", delivery_method: "shipped", fulfillment_method: "shipped", ...values,
    });
    const subProbe = rows(`SELECT id, subscription_tier, subscription_status, subscription_ends_at, monthly_revenue, wedding_tier, vendor_tier FROM users WHERE id = ANY($1) ORDER BY id`, [U.owner, U.other]);

    const cases: ReturnType<CaseModule["cases"]> = {
      "PATCH /api/posts/:id": { seed: async () => {
        const p = await insert("posts", { user_id: U.owner, image_url: "https://example.invalid/p.jpg", caption: "fixture post" });
        return { url: `/api/posts/${p.id}`, body: { caption: "rewritten by whoever sent this" }, probe: byId("posts", p.id), attempts: other(404, [
          { as: "other", body: { caption: "x", userId: U.other, user_id: U.other }, status: 404, why: "a userId in the body is not an ownership claim" },
        ]) };
      } },

      // ---------------------------------------------------------------- clubs: only the post's AUTHOR edits it -- not the club's creator/moderators
      "PATCH /api/clubs/:id/posts/:postId": { seed: async () => {
        const club = await insert("clubs", { creator_id: U.creator, name: `Club ${tag()}`, is_public: true });
        await insert("club_memberships", { club_id: club.id, user_id: U.creator, role: "owner" });
        await insert("club_memberships", { club_id: club.id, user_id: U.owner, role: "member" });
        const p = await insert("club_posts", { club_id: club.id, user_id: U.owner, content: "fixture club post" });
        const theirs = await insert("clubs", { creator_id: U.other, name: `Club ${tag()}`, is_public: true });
        return { url: `/api/clubs/${club.id}/posts/${p.id}`, body: { caption: `edited ${tag()}` }, probe: byId("club_posts", p.id), attempts: other(403, [
          { as: "creator", status: 403, why: "the club's creator (owner role) moderates the club but may not rewrite a member's post",
            holds: { relation: "the club's creator, in its owner role", unproved: "the club is public, and every club GET (clubs.ts /:id, /:id/posts, /challenges, /my-clubs) answers any member 200 -- none is gated on membership or role for a public club, so no status tells the club's owner from a stranger; the creator_id and owner-role membership are inserted directly above" } },
          { as: "other", url: `/api/clubs/${theirs.id}/posts/${p.id}`, status: 404, why: "the attacker's own club with the owner's post id: the post is looked up within the path's club" },
          { as: "other", body: { content: "x", userId: U.other }, status: 403, why: "a userId in the body is ignored" },
        ]) };
      } },

      // ---------------------------------------------------------------- orders: the SELLER moves fulfillment; the buyer and strangers may not
      "PATCH /api/orders/:id/status": { seed: async () => {
        const o = await order({ status: "pending", payment_status: "unverified", inventory_status: "unreserved" });
        const buyer = { relation: "the order's buyer", get: `/api/orders/${o.id}` };
        return { url: `/api/orders/${o.id}/status`, body: { status: "cancelled" }, probe: byId("orders", o.id), attempts: other(403, [
          { as: "customer", status: 403, why: "the BUYER: fulfillment status is the seller's; a buyer cancelling goes through no route here", holds: buyer },
          { as: "customer", body: { status: "processing" }, status: 403, why: "nor may the buyer push their own order into fulfillment", holds: buyer },
        ]) };
      } },
      "PATCH /api/orders/:id/status #ship a paid order": { seed: async () => {
        const o = await order({
          status: "processing", payment_status: "captured", inventory_status: "sold", payment_provider: "square", square_payment_id: `sq-${tag()}`,
          capture_idempotency_key: `cap-${tag()}`, provider_payment_status: "COMPLETED", payment_captured_at: new Date(), seller_revenue_status: "credited",
        });
        const buyer = { relation: "the buyer of the paid order", get: `/api/orders/${o.id}` };
        return { url: `/api/orders/${o.id}/status`, body: { status: "shipped", trackingNumber: `1Z${tag()}` }, probe: byId("orders", o.id), attempts: other(403, [
          { as: "customer", status: 403, why: "the buyer of a paid order may not mark it shipped (or add tracking)", holds: buyer },
          { as: "customer", body: { status: "delivered" }, status: 403, why: "nor mark it delivered", holds: buyer },
          { as: "customer", body: { status: "cancelled" }, status: 403, why: "nor cancel a captured order", holds: buyer },
        ]) };
      } },

      // ---------------------------------------------------------------- recipes: a post-linked recipe belongs to the post's author
      "PATCH /api/recipes/:id": { seed: async () => {
        const p = await insert("posts", { user_id: U.owner, image_url: "https://example.invalid/p.jpg", caption: "fixture post" });
        const r = await recipe({ post_id: p.id });
        return { url: `/api/recipes/${r}`, body: { title: `Retitled ${tag()}`, servings: 3 }, probe: byId("recipes", r), attempts: other(403, [
          { as: "other", body: { title: "x", userId: U.other, postId: p.id }, status: 403, why: "a userId/postId in the body is not an ownership claim" },
        ]) };
      } },

      // ---------------------------------------------------------------- stores: one per member, owner-only edits
      "PATCH /api/stores/:id": { seed: async () => {
        const id = await store(U.owner);
        return { url: `/api/stores/${id}`, body: { name: `Store ${tag()}`, bio: "rewritten" }, probe: storeProbe(id), attempts: other(403, [
          { as: "other", body: { name: "x", userId: U.other, user_id: U.other }, status: 403, why: "a userId in the body is ignored" },
        ]) };
      } },
      "PATCH /api/stores/:id/layout": { seed: async () => {
        const id = await store(U.owner);
        return { url: `/api/stores/${id}/layout`, body: { builder: { ROOT: { type: "Container", fixture: tag() } } }, probe: storeProbe(id), attempts: other(403) };
      } },
      "PATCH /api/stores/:id/publish": { seed: async () => {
        const id = await store(U.owner);
        await local.query(`UPDATE stores SET published = false WHERE id = $1`, [id]);
        return { url: `/api/stores/${id}/publish`, body: { published: true }, probe: storeProbe(id), attempts: other(403, [
          { as: "other", body: {}, status: 403, why: "the toggle form (no body) is refused too" },
        ]) };
      } },

      // ---------------------------------------------------------------- wedding vendor listings: status is STAFF moderation
      // The case's owner is U.staff (the suite's one staff member, see the suite's before()); the listing's own vendor (U.owner) is an
      // attacker here, like everyone else.
      "PATCH /api/wedding/vendor-listings/:id/status": { seed: async () => {
        // The table is created on first use by the app (it is not in the production-shaped schema). Create it now, through the app's own
        // function, with the background open-data import held off for that one call -- it would otherwise upsert hundreds of listings
        // into this table in the middle of the attempts below. ensure() schedules the import only once, so nothing runs it later.
        const previousImport = process.env.WEDDING_VENDOR_IMPORT;
        process.env.WEDDING_VENDOR_IMPORT = "off";
        try { await (await import("../../routes/wedding-vendor-listings")).ensureWeddingVendorListingsTable(); }
        finally { if (previousImport === undefined) delete process.env.WEDDING_VENDOR_IMPORT; else process.env.WEDDING_VENDOR_IMPORT = previousImport; }
        const l = await insert("wedding_vendor_listings", { user_id: U.owner, business_name: `Vendor ${tag()}`, category: "catering", city: "Hartford", state: "CT", plan: "basic", status: "pending" });
        const vendor = { relation: "the listing's own vendor", unproved: "no GET shows a vendor their own listing: GET /api/wedding/vendor-listings/:id and /vendor-listings are requireAdmin, and /vendor-listings/public lists only published listings to everyone; the listing's user_id is inserted directly above" };
        return { owner: "staff", url: `/api/wedding/vendor-listings/${l.id}/status`, body: { status: "published" }, probe: byId("wedding_vendor_listings", l.id), attempts: [
          { as: "owner", status: 403, why: "the listing's own vendor may not approve/publish their own listing: moderation is staff-only", holds: vendor },
          { as: "other", status: 403 },
          { as: "owner", body: { status: "published", userId: U.owner }, status: 403, why: "a userId in the body is not staff authority", holds: vendor },
        ] };
      } },

      // ---------------------------------------------------------------- marketplace
      "PUT /api/marketplace/products/:id": { seed: async () => {
        const id = await product(U.owner);
        // The customer has really bought from this seller -- this very product, paid and captured -- so "has bought" below is a relation the
        // fixture gives, not a claim about a second stranger.
        const bought = await order({
          product_id: id, status: "delivered", payment_status: "captured", inventory_status: "sold", payment_provider: "square", square_payment_id: `sq-${tag()}`,
          capture_idempotency_key: `cap-${tag()}`, provider_payment_status: "COMPLETED", payment_captured_at: new Date(), seller_revenue_status: "credited",
        });
        return { url: `/api/marketplace/products/${id}`, body: { name: `Renamed ${tag()}`, price: "7.25" }, probe: byId("products", id), attempts: other(403, [
          { as: "other", body: { name: "x", sellerId: U.other, seller_id: U.other }, status: 403, why: "a sellerId in the body is not an ownership claim" },
          { as: "customer", status: 403, why: "a member who has bought from this seller is no closer to their product",
            // The status proves only that the customer is a party to AN order (orders.ts answers buyer or seller alike); `shows` proves it is a
            // verified-paid order of THIS product, bought from this seller (Codex, #1638).
            holds: { relation: "a paying buyer of this seller's product", get: `/api/orders/${bought.id}`, shows: {
              what: "a verified-paid order of this product, bought from U.owner",
              test: (b: any) => b.verifiedPaid === true && b.order?.order?.buyerId === U.customer && b.order?.order?.sellerId === U.owner && b.order?.product?.id === id,
            } } },
        ]) };
      } },

      // ---------------------------------------------------------------- notifications, remixes, reviews
      "PUT /api/notifications/:id/read": { seed: async () => {
        const n = await insert("notifications", { user_id: U.owner, type: "fixture", title: "t", message: "m", read: false });
        return { url: `/api/notifications/${n.id}/read`, body: {}, probe: byId("notifications", n.id), attempts: other(404, [
          { as: "other", body: { userId: U.owner }, status: 404, why: "the owner's userId in the body is ignored" },
        ]) };
      } },
      "PUT /api/remixes/:id": { seed: async () => {
        const rm = await insert("recipe_remixes", { original_recipe_id: await recipe(), remixed_recipe_id: await recipe(), user_id: U.owner, is_public: true });
        return { url: `/api/remixes/${rm.id}`, body: { isPublic: false }, probe: byId("recipe_remixes", rm.id), attempts: other(404, [
          { as: "other", body: { isPublic: false, userId: U.other }, status: 400, why: "the strict contract refuses a userId outright" },
        ]) };
      } },
      "PUT /api/reviews/:reviewId": { seed: async () => {
        const r = await recipe();
        const rv = await insert("recipe_reviews", { user_id: U.owner, recipe_id: r, rating: 4, review_text: "fixture review" });
        // The recipe's aggregate rating is recomputed on an edit, so it is probed too.
        return { url: `/api/reviews/${rv.id}`, body: { rating: 2, reviewText: `edited ${tag()}` },
          probe: rows(`SELECT rv.*, row_to_json(r) AS recipe FROM recipe_reviews rv JOIN recipes r ON r.id = rv.recipe_id WHERE rv.id = $1`, rv.id), attempts: other(403, [
            { as: "other", body: { rating: 1, userId: U.other }, status: 403, why: "a userId in the body is ignored" },
          ]) };
      } },

      // ---------------------------------------------------------------- blocks and mutes: the CALLER's own row, never the target's
      "PUT /api/relations/blocks/:userId": { seed: async () => {
        // The owner follows the creator; the owner blocking the creator ends that follow. Another member blocking the creator writes only
        // their own block, and the owner's follow is untouched.
        await relationsReady();
        await insert("follows", { follower_id: U.owner, following_id: U.creator });
        return { url: `/api/relations/blocks/${U.creator}`, body: {}, probe: rows(`SELECT follower_id, following_id FROM follows WHERE follower_id = $1`, U.owner), attempts: [
          { as: "other", status: 200, touches: ["member_blocks"], why: "the attacker's own block of the same member; the owner's follow must survive it" },
        ] };
      } },
      "PUT /api/relations/mutes/:userId": { seed: async () => {
        await relationsReady();
        await insert("member_mutes", { muter_id: U.owner, muted_id: U.customer });
        return { url: `/api/relations/mutes/${U.creator}`, body: {}, probe: rows(`SELECT muter_id, muted_id FROM member_mutes WHERE muter_id = $1 ORDER BY muted_id`, U.owner), attempts: [
          { as: "other", status: 200, touches: ["member_mutes"], why: "the attacker's own mute of the same member, never one of the owner's" },
        ] };
      } },

      // ---------------------------------------------------------------- users: the path id IS the ownership claim
      "PUT /api/users/:id": { seed: async () => {
        // The other member's own subscription/entitlement columns are probed too: smuggling them into a profile edit must not stick.
        const probe = rows(`SELECT u.*, (SELECT row_to_json(o) FROM (SELECT subscription_tier, subscription_status, subscription_ends_at, monthly_revenue, wedding_tier, vendor_tier, email, email_verified_at, email_verified_via, catering_enabled FROM users WHERE id = $2) o) AS other_entitlements FROM users u WHERE u.id = $1`, U.owner, U.other);
        return { url: `/api/users/${U.owner}`, body: { displayName: `Renamed ${tag()}`, bio: "rewritten" }, probe, attempts: other(403, [
          { as: "other", body: { displayName: "x", id: U.other, userId: U.other }, status: 403, why: "an id in the body does not override the path" },
          { as: "other", url: `/api/users/${U.other}`, body: { bio: `own bio ${tag()}`, subscriptionTier: "premium_plus", subscriptionStatus: "active", weddingTier: "premium", vendorTier: "pro", monthlyRevenue: "99999", email: `${U.owner}@test.invalid`, emailVerifiedVia: "google", cateringEnabled: true },
            status: 200, touches: ["users"], why: "the attacker's OWN profile edit succeeds for the bio and drops every entitlement field (probed above)" },
        ]) };
      } },
      "PUT /api/users/:id/subscription": { seed: async () => {
        await local.query(`UPDATE users SET subscription_tier = 'starter', subscription_status = 'cancelled', subscription_ends_at = NOW() + interval '20 days' WHERE id = $1`, [U.owner]);
        return { url: `/api/users/${U.owner}/subscription`, body: { tier: "free" }, probe: subProbe, attempts: other(403, [
          { as: "other", body: { tier: "premium_plus" }, status: 403, why: "nor to a paid tier" },
          { as: "other", url: `/api/users/${U.other}/subscription`, body: { tier: "premium_plus" }, status: 503, why: "a member may not give THEMSELVES a paid tier: no billing evidence, refused, nothing written" },
          { as: "other", url: `/api/users/${U.other}/subscription`, body: { tier: "free", subscriptionTier: "premium_plus" }, status: 503, why: "smuggling a tier beside the free downgrade is refused by the strict schema" },
        ]) };
      } },
    };
    return cases;
  },
  notSwept: {
    "PATCH /api/stores/:id/increment-view": "a public view counter by design (stores-crud.ts: no auth, no owner; the campaign record says anyone may bump it) -- it has no owner to refuse; a case would need an owner-only counter, which would break the public storefront",
  },
};
export default mod;
