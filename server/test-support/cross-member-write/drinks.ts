/** Cross-member PATCH/PUT cases: drinks. See server/routes/cross-member-write.postgres.test.ts for what each case proves. */
import { randomUUID } from "node:crypto";
import type { CaseModule } from "./types";

const mod: CaseModule = {
  name: "drinks",
  cases: ({ U, insert, rows, byId, other }) => {
    const collection = async (by: string, extra: Record<string, unknown> = {}) =>
      (await insert("drink_collections", { user_id: by, name: `Collection ${randomUUID().slice(0, 6)}`, is_public: true, ...extra })).id as string;
    const campaign = async (by: string) =>
      (await insert("creator_campaigns", { creator_user_id: by, slug: `xw-${randomUUID().slice(0, 10)}`, name: "Fixture campaign", visibility: "public", is_active: true })).id as string;
    const campaignProbe = (id: string) => rows(`SELECT c.*, (SELECT json_agg(l ORDER BY l.id) FROM creator_campaign_links l WHERE l.campaign_id = c.id) AS links FROM creator_campaigns c WHERE c.id = $1`, id);
    const bodyClaim = (body: Record<string, unknown>, who: string) => ({ ...body, userId: who, user_id: who });

    return {
      "PATCH /api/drinks/bundles/:id": { seed: async () => {
        const b = await insert("drink_bundles", { user_id: U.owner, slug: `xw-${randomUUID().slice(0, 8)}`, name: "Fixture bundle", is_premium: true, price_cents: 500 });
        const body = { name: "Renamed bundle", isPremium: true, priceCents: 900 };
        return { url: `/api/drinks/bundles/${b.id}`, body, probe: byId("drink_bundles", b.id), attempts: other(403, [
          { as: "other", body: bodyClaim(body, U.other), status: 403, why: "a userId in the body is not an ownership claim (zod strips it)" },
          { as: "other", body: bodyClaim(body, U.owner), status: 403, why: "naming the owner in the body does not make the caller the owner" },
        ]) };
      } },

      "PATCH /api/drinks/campaigns/:id": { seed: async () => {
        const c = await campaign(U.owner);
        const body = { name: "Renamed campaign", description: "rewritten" };
        return { url: `/api/drinks/campaigns/${c}`, body, probe: campaignProbe(c), attempts: other(404, [
          { as: "creator", holds: "none", status: 404 },
          { as: "other", body: bodyClaim(body, U.other), status: 404, why: "a userId in the body is not an ownership claim" },
        ]) };
      } },

      "PATCH /api/drinks/campaigns/:id/experiments/:experimentId": { seed: async () => {
        const c = await campaign(U.owner);
        const e = await insert("creator_campaign_experiments", { campaign_id: c, experiment_type: "strengthen_cta", label: "Fixture experiment" });
        const mine = await campaign(U.other);
        return { url: `/api/drinks/campaigns/${c}/experiments/${e.id}`, body: { label: "Rewritten experiment", status: "completed" }, probe: byId("creator_campaign_experiments", e.id), attempts: other(404, [
          { as: "other", url: `/api/drinks/campaigns/${mine}/experiments/${e.id}`, status: 404, why: "the attacker's own campaign, the owner's experiment id" },
        ]) };
      } },

      "PATCH /api/drinks/campaigns/:id/goals/:goalId": { seed: async () => {
        const c = await campaign(U.owner);
        const g = await insert("creator_campaign_goals", { campaign_id: c, goal_type: "followers", target_value: 10 });
        const mine = await campaign(U.other);
        return { url: `/api/drinks/campaigns/${c}/goals/${g.id}`, body: { targetValue: 99, label: "Rewritten goal" }, probe: byId("creator_campaign_goals", g.id), attempts: other(404, [
          { as: "other", url: `/api/drinks/campaigns/${mine}/goals/${g.id}`, status: 404, why: "the attacker's own campaign, the owner's goal id" },
        ]) };
      } },

      "PATCH /api/drinks/campaigns/:id/rollout": { seed: async () => {
        const c = await campaign(U.owner);
        return { url: `/api/drinks/campaigns/${c}/rollout`, body: { rolloutNotes: "rewritten rollout notes", rolloutMode: "followers_first" }, probe: byId("creator_campaigns", c), attempts: other(404, [
          { as: "creator", holds: "none", status: 404 },
        ]) };
      } },

      "PATCH /api/drinks/campaigns/:id/variants/:variantId": { seed: async () => {
        const c = await campaign(U.owner);
        const v = await insert("creator_campaign_cta_variants", { campaign_id: c, label: "A", cta_text: "Go", is_active: false });
        const sibling = await insert("creator_campaign_cta_variants", { campaign_id: c, label: "B", cta_text: "Go too", is_active: true });
        const mine = await campaign(U.other);
        // isActive:true deactivates every other variant of the campaign first, so the probe covers the whole campaign's variants.
        return { url: `/api/drinks/campaigns/${c}/variants/${v.id}`, body: { label: "Rewritten", ctaText: "Rewritten CTA", isActive: true },
          probe: rows(`SELECT * FROM creator_campaign_cta_variants WHERE id = ANY($1::varchar[]) ORDER BY id`, [v.id, sibling.id]), attempts: other(404, [
            { as: "other", url: `/api/drinks/campaigns/${mine}/variants/${v.id}`, status: 404, why: "the attacker's own campaign, the owner's variant id" },
          ]) };
      } },

      "PATCH /api/drinks/collections/:id": { seed: async () => {
        const c = await collection(U.owner);
        const body = { name: "Renamed collection", description: "rewritten" };
        return { url: `/api/drinks/collections/${c}`, body, probe: byId("drink_collections", c), attempts: other(403, [
          { as: "other", body: bodyClaim(body, U.other), status: 403, why: "a userId in the body is not an ownership claim (zod strips it)" },
          { as: "other", body: { isPremium: true, priceCents: 1 }, status: 403, why: "making someone else's collection paid" },
        ]) };
      } },
      "PATCH /api/drinks/collections/:id #premium and price": { seed: async () => {
        const c = await collection(U.owner, { is_premium: true, access_type: "premium_purchase", price_cents: 1500 });
        const body = { priceCents: 1 };
        return { url: `/api/drinks/collections/${c}`, body, probe: byId("drink_collections", c), attempts: other(403, [
          { as: "other", body: { accessType: "public", isPremium: false }, status: 403, why: "making someone else's paid collection free" },
          { as: "customer", holds: "none", status: 403, why: "a member with no relation to the collection repricing it" },
        ]) };
      } },

      "PATCH /api/drinks/collections/:id/reviews/:reviewId": { seed: async () => {
        // The reviewer (owner) bought the creator's premium collection and reviewed it; the creator must not edit the review either.
        const c = await collection(U.creator, { is_premium: true, access_type: "premium_purchase", price_cents: 500 });
        await insert("drink_collection_purchases", { user_id: U.owner, collection_id: c, status: "completed" });
        const rv = await insert("drink_collection_reviews", { user_id: U.owner, collection_id: c, rating: 5, title: "Great", body: "loved it" });
        const mine = await collection(U.other, { is_premium: true, access_type: "premium_purchase", price_cents: 500 });
        return { url: `/api/drinks/collections/${c}/reviews/${rv.id}`, body: { rating: 1, title: "Rewritten", body: "rewritten" }, probe: byId("drink_collection_reviews", rv.id), attempts: other(403, [
          { as: "creator", status: 403, why: "the collection's creator does not own a buyer's review of it",
            holds: { relation: "the collection's creator", unproved: "the collection is public, so GET /api/drinks/collections/:id (and its /reviews, /ownership) answer the creator and a stranger 200 alike, differing only in content; no drinks GET answers a collection's creator by status alone (the creator-dashboard views are unparameterised lists, 200 to every member)" } },
          { as: "other", url: `/api/drinks/collections/${mine}/reviews/${rv.id}`, status: 404, why: "the attacker's own collection, the owner's review id" },
        ]) };
      } },

      "PATCH /api/drinks/creator-dashboard/campaign-playbook-profiles/:id": { seed: async () => {
        const p = await insert("creator_campaign_playbook_profiles", { creator_user_id: U.owner, name: "Fixture playbook" });
        return { url: `/api/drinks/creator-dashboard/campaign-playbook-profiles/${p.id}`, body: { name: "Rewritten playbook", notes: "rewritten" }, probe: byId("creator_campaign_playbook_profiles", p.id), attempts: other(404) };
      } },

      "PATCH /api/drinks/creator-dashboard/promotions/:id": { seed: async () => {
        const c = await collection(U.owner, { is_premium: true, access_type: "premium_purchase", price_cents: 2000 });
        const p = await insert("drink_collection_promotions", { creator_user_id: U.owner, collection_id: c, code: `XW${randomUUID().slice(0, 6).toUpperCase()}`, discount_type: "percent", discount_value: 10 });
        return { url: `/api/drinks/creator-dashboard/promotions/${p.id}`, body: { discountValue: 50, isActive: false }, probe: byId("drink_collection_promotions", p.id), attempts: other(403) };
      } },

      "PATCH /api/drinks/creator-posts/:id": { seed: async () => {
        const p = await insert("creator_posts", { creator_user_id: U.owner, title: "Fixture creator post", body: "x" });
        return { url: `/api/drinks/creator-posts/${p.id}`, body: { title: "Rewritten post", body: "rewritten" }, probe: byId("creator_posts", p.id), attempts: other(404) };
      } },

      "PATCH /api/drinks/custom-drinks/:id": { seed: async () => {
        const d = await insert("custom_drinks", { user_id: U.owner, name: "Fixture drink", category: "smoothies", ingredients: JSON.stringify([]), calories: 1, protein: 1, carbs: 1, fiber: 1, fat: 1, is_public: true });
        return { url: `/api/drinks/custom-drinks/${d.id}`, body: { name: "Rewritten drink", calories: 250 }, probe: byId("custom_drinks", d.id), attempts: other(404, [
          { as: "other", body: { name: "x", userId: U.other }, status: 400, why: "the owner patch schema is strict: a userId in the body is rejected outright" },
        ]) };
      } },

      "PATCH /api/drinks/drops/:id": { seed: async () => {
        const d = await insert("creator_drops", { creator_user_id: U.owner, title: "Fixture drop", drop_type: "update", scheduled_for: new Date(Date.now() + 86400_000), visibility: "public", is_published: true });
        return { url: `/api/drinks/drops/${d.id}`, body: { title: "Rewritten drop", recapNotes: "rewritten" }, probe: byId("creator_drops", d.id), attempts: other(404) };
      } },

      "PATCH /api/drinks/roadmap/:id": { seed: async () => {
        const p = await insert("creator_roadmap_items", { creator_user_id: U.owner, title: "Fixture roadmap item" });
        return { url: `/api/drinks/roadmap/${p.id}`, body: { title: "Rewritten roadmap item", description: "rewritten" }, probe: byId("creator_roadmap_items", p.id), attempts: other(404) };
      } },

      "PATCH /api/drinks/user-drink-stats/:userId": { seed: async () => {
        const s = await insert("user_drink_stats", { user_id: U.owner, active_cleanse_programs: JSON.stringify([]) });
        const body = { activeCleanseProgramIds: ["fixture-cleanse"] };
        return { url: `/api/drinks/user-drink-stats/${U.owner}`, body, probe: byId("user_drink_stats", s.id), attempts: other(403, [
          { as: "creator", holds: "none", status: 403, why: "the owner's id in the :userId segment" },
          { as: "other", url: `/api/drinks/user-drink-stats/me`, body: { ...body, userId: U.owner }, status: 400, why: "the schema is strict: a userId in the body cannot redirect the write" },
        ]) };
      } },
    };
  },
};
export default mod;
