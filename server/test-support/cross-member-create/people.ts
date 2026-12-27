/**
 * Cross-member POST cases: people -- direct messages, follow requests, a member's own account switches (catering, deactivation,
 * Nutrition trial), the pantry and household invites, store drops and AI suggestions. See
 * server/routes/cross-member-create.postgres.test.ts for what each case proves.
 *
 * Several of these act on the member's OWN users row (deactivate, catering, trial). Their controls really change U.owner, so each seed
 * first puts U.owner back the way the suite made it (`resetOwner`): active, auth_version 1 (deactivation bumps it, which would sign the
 * owner out of every later case), catering enabled, public (the follow-request cases make it private).
 */
import { randomUUID } from "node:crypto";
import type { CaseModule } from "../cross-member-write/types";

const mod: CaseModule = {
  name: "people",
  async before({ local }) {
    // production-shaped-database.ts applies the docs/ops SQL that the unmanaged-table REGISTRY names, and that registry is keyed by table,
    // so the deactivation file (it only widens account_status_status_check to allow 'deactivated', no table of its own) is never applied
    // and every deactivation would 500 on the check. Production has it: docs/ops/part3b-neon-live-schema-verification.md, account_status
    // row ("restricted, suspended, deactivated only"). Apply the same file here, as account-deactivation.postgres.test.ts does.
    const { readFile } = await import("node:fs/promises");
    await local.query(await readFile(new URL("../../../docs/ops/2026-11-10-account-deactivation.sql", import.meta.url), "utf8"));
  },
  cases: (ctx) => {
    const { U, f, local, insert, rows, byId, other } = ctx;
    /** The customer on the owner's confirmed catering booking (the suite's shared fixture): only its two parties may read it. */
    const bookingCustomer = () => ({ relation: "the customer on the owner's catering booking", get: `/api/catering/bookings/${f.booking}` });
    const tag = () => randomUUID().slice(0, 8);

    /** Undo what an earlier control in this module did to U.owner's own account, so every case starts from the suite's owner. */
    const resetOwner = async () => {
      await local.query(`DELETE FROM account_status WHERE user_id = $1 AND status = 'deactivated'`, [U.owner]);
      await local.query(`UPDATE users SET auth_version = 1, catering_enabled = true, is_private = false WHERE id = $1`, [U.owner]);
    };
    /** stores.user_id is UNIQUE: one store per member, reused if another case already made it. */
    const store = async (by: string) => {
      const existing = (await local.query(`SELECT id FROM stores WHERE user_id = $1`, [by])).rows[0];
      if (existing) return existing.id as string;
      return (await insert("stores", { user_id: by, handle: `xc-store-${tag()}`, name: "Fixture store", published: true })).id as string;
    };
    const product = async (by: string) => (await insert("products", { seller_id: by, name: "Fixture product", price: "5.00", category: "spices", is_active: true, inventory: 5 })).id as string;
    /** A DM thread between U.owner and U.creator with one message from the creator. */
    const thread = async () => {
      await resetOwner();
      const t = await insert("dm_threads", { is_group: false });
      await insert("dm_participants", { thread_id: t.id, user_id: U.owner, role: "owner" });
      await insert("dm_participants", { thread_id: t.id, user_id: U.creator, role: "member" });
      const m = await insert("dm_messages", { thread_id: t.id, sender_id: U.creator, body: "fixture message" });
      const mine = await insert("dm_threads", { is_group: false });
      await insert("dm_participants", { thread_id: mine.id, user_id: U.other, role: "owner" });
      await insert("dm_participants", { thread_id: mine.id, user_id: U.customer, role: "member" });
      const probe = rows(`SELECT row_to_json(t) AS thread,
          (SELECT json_agg(p ORDER BY p.user_id) FROM dm_participants p WHERE p.thread_id = t.id) AS participants,
          (SELECT json_agg(m ORDER BY m.created_at, m.id) FROM dm_messages m WHERE m.thread_id = t.id) AS messages
        FROM dm_threads t WHERE t.id = $1`, t.id);
      return { id: t.id as string, message: m.id as string, mine: mine.id as string, probe };
    };
    const ownerRow = (extra = "") => rows(`SELECT u.*${extra} FROM users u WHERE u.id = $1`, U.owner);
    /** A household of U.creator's with a pending invite to U.owner (the invitee is the one entitled to answer it). */
    const invite = async () => {
      await resetOwner();
      await (await import("../../routes/pantry/household-schema")).ensureHouseholdSchema();
      const h = randomUUID();
      await local.query(`INSERT INTO pantry_households (id, name, owner_id, invite_code) VALUES ($1, 'Fixture household', $2, $3)`, [h, U.creator, `XC${tag()}`]);
      await local.query(`INSERT INTO pantry_household_members (id, household_id, user_id, role) VALUES ($1, $2, $3, 'owner')`, [randomUUID(), h, U.creator]);
      const i = randomUUID();
      await local.query(`INSERT INTO pantry_household_invites (id, household_id, invited_user_id, invited_by_user_id) VALUES ($1, $2, $3, $4)`, [i, h, U.owner, U.creator]);
      const probe = rows(`SELECT row_to_json(i) AS invite,
          (SELECT json_agg(m ORDER BY m.user_id) FROM pantry_household_members m WHERE m.household_id = i.household_id) AS members
        FROM pantry_household_invites i WHERE i.id = $1`, i);
      return { id: i, household: h, probe };
    };
    /** The inviter owns THIS invite's household: GET /api/pantry/household answers them with it, as its owner, and a stranger household:null.
     * Tied to the seeded household's id, so another household of the creator's (an earlier case's) cannot stand in (Greptile on #1983). */
    const inviterHolds = (household: string) => ({ relation: "the invite's inviter (the household's owner)", get: "/api/pantry/household",
      shows: { what: "this invite's household, with the inviter as its owner",
        test: (b: any) => b?.household?.id === household && b?.household?.ownerId === U.creator && b?.userRole === "owner" } });
    /** A pending follow request from `from` to U.owner -- and ONLY a request: an earlier module's case can leave `from` already following
     * U.owner (drinks-commerce's follower cases do), and a requester who already follows is not the relation the attempts below name. */
    const followRequest = async (from: string) => {
      await resetOwner();
      await local.query(`UPDATE users SET is_private = true WHERE id = $1`, [U.owner]);
      await local.query(`DELETE FROM follows WHERE follower_id = $1 AND following_id = $2`, [from, U.owner]);
      const fr = await insert("follow_requests", { requester_id: from, target_id: U.owner, status: "pending" });
      const probe = rows(`SELECT row_to_json(fr) AS request,
          (SELECT json_agg(f ORDER BY f.follower_id) FROM follows f WHERE f.following_id = fr.target_id) AS followers
        FROM follow_requests fr WHERE fr.id = $1`, fr.id);
      return { id: fr.id as string, probe };
    };
    // Both the requester and a stranger get 200 from the follow status; only the requester's says isRequested (relation-proof `shows`).
    const requester = { relation: "the request's requester", get: `/api/follows/status/${U.owner}`,
      shows: { what: "a pending follow request to U.owner (isRequested)", test: (b: any) => b.isRequested === true && b.isFollowing !== true } };
    const suggestion = async () => {
      await resetOwner();
      const s = await insert("ai_suggestions", { user_id: U.owner, date: new Date(), suggestion_type: "morning_drink", title: "Fixture suggestion", reason: "fixture" });
      return s.id as string;
    };
    const trialProbe = ownerRow(`, (SELECT row_to_json(t) FROM nutrition_intro_trials t WHERE t.user_id = u.id) AS trial`);
    const trialSeed = async (url: string) => {
      await resetOwner();
      await local.query(`DELETE FROM nutrition_intro_trials WHERE user_id = $1`, [U.owner]);
      return { url, body: {}, probe: trialProbe, attempts: other(403, [
        { as: "customer", status: 403, holds: "none" },
        { as: "other", body: { userId: U.owner, id: U.owner }, status: 403, why: "the owner's id in the body is no claim; the path id must be the caller" },
      ]) };
    };

    return {
      // ---------------------------------------------------------------- DMs: only a thread's participants may post or mark it read
      "POST /api/dm/threads/:id/messages": { seed: async () => {
        const t = await thread();
        return { url: `/api/dm/threads/${t.id}/messages`, body: { text: `hello ${tag()}` }, probe: t.probe, attempts: other(403, [
          { as: "customer", status: 403, why: "a member of a different thread (the attacker's own, with U.other) is no closer", holds: "none" },
          { as: "other", body: { text: "x", senderId: U.owner, userId: U.owner, threadId: t.mine }, status: 403, why: "a sender/user id or the attacker's own thread id in the body is not read" },
        ]) };
      } },
      "POST /api/dm/threads/:id/read": { seed: async () => {
        const t = await thread();
        return { url: `/api/dm/threads/${t.id}/read`, body: { lastReadMessageId: t.message }, probe: t.probe, attempts: other(403, [
          { as: "customer", status: 403, holds: "none" },
          { as: "other", url: `/api/dm/threads/${t.mine}/read`, status: 400,
            why: "the attacker's OWN thread with the owner's message id: a read marker must be a message of the thread it marks, so nothing is written (until 2026-12-11 this stored the foreign id on the attacker's own row)" },
        ]) };
      } },

      // ---------------------------------------------------------------- follow requests: only the TARGET answers a request
      "POST /api/follows/requests/:requestId/accept": { seed: async () => {
        const fr = await followRequest(U.creator);
        return { url: `/api/follows/requests/${fr.id}/accept`, body: {}, probe: fr.probe, attempts: other(403, [
          { as: "creator", status: 403, why: "the REQUESTER may not accept their own request into a private account", holds: requester },
          { as: "other", body: { targetId: U.other, userId: U.owner }, status: 403, why: "ids in the body are not read" },
        ]) };
      } },
      "POST /api/follows/requests/:requestId/decline": { seed: async () => {
        const fr = await followRequest(U.customer);
        return { url: `/api/follows/requests/${fr.id}/decline`, body: {}, probe: fr.probe, attempts: other(403, [
          { as: "customer", status: 403, why: "the requester may not resolve (decline) their own request", holds: requester },
        ]) };
      } },

      // ---------------------------------------------------------------- a member's own account switches: the path id must be the caller
      "POST /api/users/:id/catering/disable": { seed: async () => {
        await resetOwner();
        return { url: `/api/users/${U.owner}/catering/disable`, body: {}, probe: ownerRow(), attempts: other(403, [
          { as: "customer", status: 403, why: "the customer on the owner's catering booking may not switch the provider's catering off", holds: bookingCustomer() },
          { as: "other", body: { userId: U.owner }, status: 403 },
        ]) };
      } },
      "POST /api/users/:id/catering/enable": { seed: async () => {
        await resetOwner();
        return { url: `/api/users/${U.owner}/catering/enable`, body: { location: "41.7658,-72.6734", radius: 25, bio: `fixture ${tag()}` }, probe: ownerRow(), attempts: other(403, [
          { as: "customer", status: 403, holds: bookingCustomer() },
        ]) };
      } },
      "POST /api/users/:id/nutrition/trial": { seed: () => trialSeed(`/api/users/${U.owner}/nutrition/trial`) },
      "POST /api/nutrition/users/:id/trial": { seed: () => trialSeed(`/api/nutrition/users/${U.owner}/trial`) },
      "POST /api/users/:id/deactivate": { seed: async () => {
        await resetOwner();
        return { url: `/api/users/${U.owner}/deactivate`, body: {},
          probe: ownerRow(`, (SELECT json_agg(s) FROM account_status s WHERE s.user_id = u.id) AS status`), attempts: other(403, [
            { as: "customer", status: 403, holds: "none" },
            { as: "other", body: { userId: U.owner, id: U.owner }, status: 403 },
          ]) };
      } },

      // ---------------------------------------------------------------- pantry: adding to a pantry by user id
      "POST /api/pantry/users/:id/pantry": { seed: async () => {
        await resetOwner();
        await insert("pantry_items", { user_id: U.owner, name: "Fixture flour" });
        return { url: `/api/pantry/users/${U.owner}/pantry`, body: { name: `Added ${tag()}`, quantity: 2 },
          probe: rows(`SELECT * FROM pantry_items WHERE user_id = $1 ORDER BY id`, U.owner), attempts: other(403, [
            { as: "other", url: `/api/pantry/users/${U.other}/pantry`, body: { name: "own item", userId: U.owner, user_id: U.owner }, status: 201, touches: ["pantry_items"],
              why: "the attacker's OWN pantry with the owner's id in the body: the item lands in the attacker's pantry, never the owner's" },
          ]) };
      }, ownerStatus: 201 },

      // ---------------------------------------------------------------- household invites: only the INVITEE answers
      "POST /api/pantry/household/invites/:inviteId/decline": { seed: async () => {
        const i = await invite();
        return { url: `/api/pantry/household/invites/${i.id}/decline`, body: {}, probe: i.probe, attempts: other(404, [
          { as: "creator", status: 404, why: "the INVITER may not answer for the invitee",
            holds: inviterHolds(i.household) },
          { as: "other", body: { userId: U.owner, invitedUserId: U.owner }, status: 404, why: "ids in the body are not read" },
        ]) };
      } },
      // A case since 2026-12-27 (`…KhTBgx`): until Drizzle gained production's pantry_household_members.created_at, the invitee's own accept
      // answered 500 on this database, so there was no control. Same seed as decline; the invitee (the owner) joins the creator's household.
      "POST /api/pantry/household/invites/:inviteId/accept": { seed: async () => {
        const i = await invite();
        return { url: `/api/pantry/household/invites/${i.id}/accept`, body: {}, probe: i.probe, attempts: other(404, [
          { as: "creator", status: 404, why: "the INVITER may not accept for the invitee", holds: inviterHolds(i.household) },
          { as: "other", body: { userId: U.owner, invitedUserId: U.owner }, status: 404, why: "ids in the body are not read" },
        ]) };
      } },

      // ---------------------------------------------------------------- store drops: only the store's owner, with their own product
      "POST /api/stores/:id/drops": { seed: async () => {
        await resetOwner();
        const s = await store(U.owner);
        const p = await product(U.owner);
        const mine = await store(U.other);
        await local.query(`DELETE FROM store_drops WHERE owner_id = $1`, [U.owner]);
        return { url: `/api/stores/${s}/drops`, body: { productId: p, message: `drop ${tag()}` },
          probe: rows(`SELECT row_to_json(s) AS store, (SELECT json_agg(d ORDER BY d.id) FROM store_drops d WHERE d.store_id = s.id OR d.product_id = $2) AS drops
            FROM stores s WHERE s.id = $1`, s, p), attempts: other(403, [
            { as: "customer", status: 403, holds: "none" },
            { as: "other", body: { productId: p, ownerId: U.owner, userId: U.owner }, status: 403, why: "an owner id in the body is not read" },
            { as: "other", url: `/api/stores/${mine}/drops`, status: 400, why: "the attacker's OWN store with the owner's product: the product must be the caller's" },
          ]) };
      } },

      // ---------------------------------------------------------------- AI suggestions: the suggestion's member only
      "POST /api/suggestions/:id/accept": { seed: async () => {
        const id = await suggestion();
        return { url: `/api/suggestions/${id}/accept`, body: {}, probe: byId("ai_suggestions", id), attempts: other(404, [
          { as: "other", body: { userId: U.owner }, status: 404, why: "a userId in the body is not read" },
        ]) };
      } },
      "POST /api/suggestions/:id/dismiss": { seed: async () => {
        const id = await suggestion();
        return { url: `/api/suggestions/${id}/dismiss`, body: {}, probe: byId("ai_suggestions", id), attempts: other(404, [
          { as: "customer", status: 404, holds: "none" },
        ]) };
      } },
    };
  },
  notSwept: {
    "POST /api/follows/:targetId":
      "nothing to refuse: any member may follow anyone, and a PRIVATE target is never refused either -- it becomes a pending request plus a " +
      "notification to the target (lib/social-follow.ts:55-65, followOrRequest), the designed outcome. Who actually gets in is decided by " +
      "accept/decline, which are cases here; and no one may follow a private account directly, so there is no entitled control",
    "POST /api/stores/drops/:dropId/click":
      "a public, anonymous tap-through counter by design (store-drops.ts:183: no requireAuth, best-effort click_count + 1, always 200 ok); " +
      "it has no owner to refuse",
    "POST /api/wedding/vendor-listings/:id/claim":
      "a claim request on an UNCLAIMED imported listing is open to every signed-in member by design (wedding-vendor-claims.ts:112: it only " +
      "files a pending claim; ownership needs the business-email link or staff approval). A listing someone already manages, or one not " +
      "published, refuses EVERY caller including its own vendor (409 via findUnclaimedListing), so there is no entitled party for a control",
    "POST /api/wedding/vendor-listings/:id/report":
      "a public report form by design (wedding-vendor-claims.ts:200): any member may report any published listing, once (UNIQUE listing_id, " +
      "user_id); an unpublished listing answers 404 to every caller, its vendor included, so there is no entitled control",
  },
};
export default mod;
