/**
 * Cross-member POST cases: catering-workspace -- the booking workspace's POSTs: closeout, execution (run-of-show, crew, equipment),
 * tasks, booking messages and read state, and offer negotiation. See server/routes/cross-member-create.postgres.test.ts for what each
 * case proves.
 *
 * Every route here resolves the booking with `ownedCateringBooking` (or the negotiation's own provider/customer check), so a stranger
 * always meets 404. The other party's refusal differs by router and is pinned as measured, not unified:
 *   execution and closeout answer the customer 403; the task workspace answers 409 (refuseWorkspaceGuard); the negotiation answers the
 *   wrong side 404 ("Booking not found"), the same as a stranger.
 * Messages and read state belong to BOTH parties, so there the customer is entitled and is never the attacker on the owner's rows.
 *
 * Each case seeds its own booking, so no case's control call changes another case's parent. The attacker's OWN booking (U.other as the
 * provider, or as the customer) is seeded where a walk-around needs one: the owner's child ids, revision ids, message ids or retry tokens
 * replayed under a parent the attacker really is party to.
 */
import { randomUUID } from "node:crypto";
import type { CaseModule, Ctx } from "../cross-member-write/types";

const day = (offsetDays: number) => new Date(Date.now() + offsetDays * 86400_000);
const REQUIRED_CLOSEOUT_ITEMS = ["equipment_return_confirmed", "final_documents_delivered", "incident_follow_up_resolved", "final_admin_review_completed"];

const mod: CaseModule = {
  name: "catering-workspace",
  cases: (ctx: Ctx) => {
    const { U, insert, local, call, version } = ctx;
    const nowMs = ctx.nowMs;
    /** A booking of its own. provider/customer default to owner/customer. */
    const booking = async (values: Record<string, unknown> = {}, provider = U.owner, customer = U.customer) => {
      const eventDate = day(30);
      const inquiry = await insert("catering_inquiries", { customer_id: customer, chef_id: provider, event_date: eventDate, message: "x", status: "accepted" });
      return (await insert("catering_bookings", { inquiry_id: inquiry.id, provider_id: provider, customer_id: customer, event_date: eventDate.toISOString().slice(0, 10), event_type: "Fixture", status: "confirmed", agreed_price: "100.00", currency: "USD", ...values })).id as string;
    };
    /** Relation proofs (relation-proof.ts): a party's GET of the case's own booking's sub-resource answers them 200 and a stranger 404. */
    const party = (relation: string, bookingId: string, sub: string) => ({ relation, get: `/api/catering/bookings/${bookingId}${sub}` });
    /** A booking whose event was served: closeout is only writable once the provider has completed it. */
    const served = (provider = U.owner, customer = U.customer) => booking({ status: "completed", completed_at: day(-1), event_date: day(-2).toISOString().slice(0, 10) }, provider, customer);
    /** A booking still in negotiation: pending_confirmation and not yet accepted by the customer. */
    const negotiating = (provider = U.owner, customer = U.customer) => booking({ status: "pending_confirmation", provider_confirmed_at: day(-1), agreed_price: "100.00" }, provider, customer);
    const offerRevision = async (bookingId: string, provider = U.owner) => insert("catering_offer_revisions", {
      booking_id: bookingId, revision_number: 1, kind: "offer", proposed_by_user_id: provider, proposed_by_role: "provider", client_request_id: randomUUID(), price_cents: 10000, currency: "USD", guest_count: 20, note: "Fixture offer",
    });
    /**
     * The booking row plus every child table a workspace POST could write under it, the notifications that link to it, and any extra
     * rows the caller names. Rows are ordered by their own text, so "unchanged" is byte-identical.
     */
    const bookingProbe = (id: string, tables: string[], extra: Record<string, () => Promise<unknown>> = {}) => async () => {
      const out: Record<string, unknown> = { booking: (await local.query(`SELECT * FROM catering_bookings WHERE id = $1`, [id])).rows };
      for (const t of tables) out[t] = (await local.query(`SELECT x.* FROM ${t} x WHERE x.booking_id = $1 ORDER BY x::text`, [id])).rows;
      out.notifications = (await local.query(`SELECT user_id, type, title, link_url FROM notifications WHERE link_url LIKE '%' || $1 || '%' ORDER BY id`, [id])).rows;
      for (const [k, fn] of Object.entries(extra)) out[k] = await fn();
      return JSON.stringify(out);
    };
    const EXECUTION = ["catering_booking_execution_timeline", "catering_booking_staff_assignments", "catering_booking_equipment", "catering_booking_execution_create_requests", "catering_booking_activity"];
    const CLOSEOUT = ["catering_booking_closeout", "catering_booking_closeout_items", "catering_booking_activity"];
    const TASKS = ["catering_booking_tasks", "catering_booking_activity"];
    const threadOf = async (bookingId: string) => (await local.query(`SELECT thread_id FROM catering_booking_conversations WHERE booking_id = $1`, [bookingId])).rows[0]?.thread_id as string | undefined;
    /** Sends a real booking message through the route, as a seed step (it creates the conversation the first time). */
    const send = async (bookingId: string, as: "owner" | "customer" | "other" | "creator", text: string, clientRequestId?: string) => {
      const r = await call("POST", `/api/catering/bookings/${bookingId}/messages`, as, { text, ...(clientRequestId ? { clientRequestId } : {}) });
      if (r.status !== 201) throw new Error(`seeding a message as ${as}: ${r.status} ${r.text}`);
      // call() truncates the response text, so the id is read back from the thread rather than parsed from it.
      return (await local.query(`SELECT m.id FROM dm_messages m JOIN catering_booking_conversations c ON c.thread_id = m.thread_id WHERE c.booking_id = $1 AND m.body = $2`, [bookingId, text])).rows[0].id as string;
    };
    /** Creates an execution record through the route with a retry token, so the token is in the durable ledger as the owner's. */
    const executionSeed = async (bookingId: string, path: string, body: Record<string, unknown>) => {
      const r = await call("POST", `/api/catering/bookings/${bookingId}/execution/${path}`, "owner", body);
      if (r.status !== 201) throw new Error(`seeding execution/${path}: ${r.status} ${r.text}`);
    };
    // What the attacker's OWN create on their own booking may write: their own rows, their own activity, a notification to their own
    // customer, and (for messages) their own booking's conversation.
    const OWN_EXECUTION = ["catering_booking_execution_timeline", "catering_booking_staff_assignments", "catering_booking_equipment", "catering_booking_execution_create_requests", "catering_booking_activity", "notifications"];
    const OWN_MESSAGE = ["dm_threads", "dm_participants", "dm_messages", "catering_booking_conversations", "catering_booking_message_requests", "notifications"];

    /** A multipart upload body: a tiny real PDF, as the booking-file route accepts. call() sends a FormData as multipart. */
    const fileForm = (fields: Record<string, string>) => {
      const form = new FormData();
      for (const [k, v] of Object.entries(fields)) form.set(k, v);
      form.set("file", new Blob([`%PDF-1.4\nFixture ${randomUUID()}\n%%EOF\n`], { type: "application/pdf" }), "fixture.pdf");
      return form;
    };

    return {
      // ---------------------------------------------------------------- booking files (multipart). Both parties may upload; the customer only shared.
      "POST /api/catering/bookings/:id/files": { ownerStatus: 201, seed: async () => {
        const b = await booking();
        const theirs = await booking({}, U.other, U.creator);
        const probe = bookingProbe(b, ["catering_booking_files", "catering_booking_activity"]);
        return { url: `/api/catering/bookings/${b}/files`, body: fileForm({ visibility: "provider" }), probe, attempts: [
          { as: "other", status: 404, why: "a stranger to the booking" },
          { as: "creator", holds: "none", status: 404, why: "another stranger" },
          { as: "other", body: fileForm({ visibility: "shared" }), status: 404, why: "the shared visibility a party could use changes nothing for a stranger" },
          { as: "customer", holds: party("the booking's customer, who may list and upload shared files", b, "/files"), status: 403, why: "the customer may upload only shared files: provider-private visibility is refused before any write" },
          { as: "other", body: fileForm({ visibility: "shared", bookingId: theirs }), status: 400, why: "an extra field (here the attacker's own booking id) is refused by the strict fields schema" },
        ] };
      } },
      // ---------------------------------------------------------------- closeout (provider-only, served bookings only)
      "POST /api/catering/bookings/:id/closeout/complete": { seed: async () => {
        const b = await served();
        for (const key of REQUIRED_CLOSEOUT_ITEMS) await insert("catering_booking_closeout_items", { booking_id: b, item_key: key, state: "not_applicable", resolved_at: nowMs(), resolved_by: U.owner, updated_at: nowMs() });
        return { url: `/api/catering/bookings/${b}/closeout/complete`, body: {}, probe: bookingProbe(b, CLOSEOUT), attempts: [
          { as: "other", status: 404, why: "a stranger to the booking" },
          { as: "customer", holds: party("the served booking's customer, who reads its closeout", b, "/closeout"), status: 403, why: "the customer of a served booking: closeout is the provider's" },
          { as: "customer", holds: party("the served booking's customer, who reads its closeout", b, "/closeout"), body: { closedOutBy: U.owner, providerId: U.owner }, status: 403, why: "the provider's id in the body: the role guard runs before the body is read" },
          { as: "other", body: { closedOutBy: U.owner, providerId: U.owner, bookingId: b }, status: 404, why: "the owner's ids in the body do not make the stranger a participant" },
        ] };
      } },
      "POST /api/catering/bookings/:id/closeout/reopen": { seed: async () => {
        const b = await served();
        const c = await insert("catering_booking_closeout", { booking_id: b, closed_out_at: day(-1), closed_out_by: U.owner, updated_by: U.owner, updated_at: nowMs() });
        return { url: `/api/catering/bookings/${b}/closeout/reopen`, body: { ...version(c) }, probe: bookingProbe(b, CLOSEOUT), attempts: [
          { as: "other", status: 404, why: "a stranger, with the record's real version" },
          { as: "customer", holds: party("the served booking's customer, who reads its closeout", b, "/closeout"), status: 403, why: "the customer, with the record's real version: reopening is the provider's" },
        ] };
      } },

      // ---------------------------------------------------------------- execution (provider-only, active bookings)
      "POST /api/catering/bookings/:id/execution/timeline": { ownerStatus: 201, seed: async () => {
        const b = await booking();
        const token = randomUUID();
        await executionSeed(b, "timeline", { title: "Fixture load-in", visibility: "shared", clientRequestId: token });
        const mine = await booking({}, U.other, U.creator);
        return { url: `/api/catering/bookings/${b}/execution/timeline`, body: { title: "Added by whoever sent this", visibility: "shared", clientRequestId: randomUUID() }, probe: bookingProbe(b, EXECUTION), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "customer", holds: party("the booking's customer, who reads the shared run-of-show", b, "/execution"), status: 403, why: "the customer sees the shared run-of-show and adds to none of it" },
          { as: "other", url: `/api/catering/bookings/${mine}/execution/timeline`, body: { title: "Replayed token", visibility: "shared", clientRequestId: token }, status: 201, touches: OWN_EXECUTION,
            why: "the OWNER's spent retry token on the attacker's own booking: a fresh create there (201), never a 200 duplicate handing back the owner's item" },
        ] };
      } },
      "POST /api/catering/bookings/:id/execution/staff": { ownerStatus: 201, seed: async () => {
        const b = await booking();
        const token = randomUUID();
        await executionSeed(b, "staff", { workerName: "Fixture crew", role: "chef", clientRequestId: token });
        const mine = await booking({}, U.other, U.creator);
        return { url: `/api/catering/bookings/${b}/execution/staff`, body: { workerName: "Added by whoever sent this", role: "server", clientRequestId: randomUUID() }, probe: bookingProbe(b, EXECUTION), attempts: [
          { as: "other", status: 404 },
          { as: "customer", holds: party("the booking's customer, who reads the shared run-of-show", b, "/execution"), status: 403, why: "crew is provider-private in every channel" },
          { as: "other", url: `/api/catering/bookings/${mine}/execution/staff`, body: { workerName: "Replayed token", role: "chef", clientRequestId: token }, status: 201, touches: OWN_EXECUTION,
            why: "the owner's spent retry token on the attacker's own booking resolves to a new row there, not the owner's crew member" },
        ] };
      } },
      "POST /api/catering/bookings/:id/execution/equipment": { ownerStatus: 201, seed: async () => {
        const b = await booking();
        const token = randomUUID();
        await executionSeed(b, "equipment", { name: "Fixture chafers", sourceType: "rental", visibility: "shared", clientRequestId: token });
        const mine = await booking({}, U.other, U.creator);
        return { url: `/api/catering/bookings/${b}/execution/equipment`, body: { name: "Added by whoever sent this", sourceType: "provider_owned", visibility: "shared", clientRequestId: randomUUID() }, probe: bookingProbe(b, EXECUTION), attempts: [
          { as: "other", status: 404 },
          { as: "customer", holds: party("the booking's customer, who reads the shared run-of-show", b, "/execution"), status: 403, why: "the customer sees shared equipment and adds none" },
          { as: "other", url: `/api/catering/bookings/${mine}/execution/equipment`, body: { name: "Replayed token", sourceType: "rental", clientRequestId: token }, status: 201, touches: OWN_EXECUTION,
            why: "the owner's spent retry token on the attacker's own booking resolves to a new row there, not the owner's equipment" },
        ] };
      } },
      "POST /api/catering/bookings/:id/execution/timeline/reorder": { seed: async () => {
        const b = await booking();
        const a1 = await insert("catering_booking_execution_timeline", { booking_id: b, created_by: U.owner, title: "Fixture first", visibility: "shared", shared_at: new Date(), sort_order: 0, updated_at: nowMs() });
        const a2 = await insert("catering_booking_execution_timeline", { booking_id: b, created_by: U.owner, title: "Fixture second", visibility: "provider_private", sort_order: 1, updated_at: nowMs() });
        const mine = await booking({}, U.other, U.creator);
        const own = await insert("catering_booking_execution_timeline", { booking_id: mine, created_by: U.other, title: "Attacker's own item", visibility: "provider_private", sort_order: 0, updated_at: nowMs() });
        const body = { items: [{ id: a2.id, ...version(a2) }, { id: a1.id, ...version(a1) }] };
        return { url: `/api/catering/bookings/${b}/execution/timeline/reorder`, body, probe: bookingProbe(b, EXECUTION), attempts: [
          { as: "other", status: 404 },
          { as: "customer", holds: party("the booking's customer, who reads the shared run-of-show", b, "/execution"), status: 403 },
          { as: "other", url: `/api/catering/bookings/${mine}/execution/timeline/reorder`, status: 409, why: "the owner's item ids under the attacker's own booking: not that booking's set (membership refusal), nothing moves" },
          { as: "other", url: `/api/catering/bookings/${mine}/execution/timeline/reorder`, body: { items: [{ id: a1.id, ...version(a1) }, { id: own.id, ...version(own) }] }, status: 409,
            why: "the attacker's own item plus one of the owner's: the set must be exactly the path booking's" },
        ] };
      } },

      // ---------------------------------------------------------------- tasks (provider-only; the workspace answers the customer 409)
      "POST /api/catering/bookings/:id/tasks": { ownerStatus: 201, seed: async () => {
        const b = await booking();
        await insert("catering_booking_tasks", { booking_id: b, created_by: U.owner, title: "Fixture existing task", visibility: "shared", sort_order: 0, updated_at: nowMs() });
        const body = { title: "Added by whoever sent this", visibility: "shared" };
        return { url: `/api/catering/bookings/${b}/tasks`, body, probe: bookingProbe(b, TASKS), attempts: [
          { as: "other", status: 404 },
          // 409, not 403: refuseWorkspaceGuard answers a wrong role 409 in this router (the execution and closeout routers say 403).
          { as: "customer", holds: party("the booking's customer, who reads its shared tasks", b, "/workspace"), status: 409, why: "the customer sees shared tasks and adds none" },
          { as: "customer", holds: party("the booking's customer, who reads its shared tasks", b, "/workspace"), body: { ...body, bookingId: b, createdBy: U.owner, providerId: U.owner }, status: 400, why: "owner ids in the body: the strict schema refuses them before anything is resolved" },
        ] };
      } },
      "POST /api/catering/bookings/:id/tasks/reorder": { seed: async () => {
        const b = await booking();
        const t1 = await insert("catering_booking_tasks", { booking_id: b, created_by: U.owner, title: "Fixture task A", visibility: "shared", sort_order: 0, updated_at: nowMs() });
        const t2 = await insert("catering_booking_tasks", { booking_id: b, created_by: U.owner, title: "Fixture task B", visibility: "provider", sort_order: 1, updated_at: nowMs() });
        const mine = await booking({}, U.other, U.creator);
        const own = await insert("catering_booking_tasks", { booking_id: mine, created_by: U.other, title: "Attacker's own task", visibility: "provider", sort_order: 0, updated_at: nowMs() });
        const body = { tasks: [{ id: t2.id, ...version(t2) }, { id: t1.id, ...version(t1) }] };
        return { url: `/api/catering/bookings/${b}/tasks/reorder`, body, probe: bookingProbe(b, TASKS), attempts: [
          { as: "other", status: 404 },
          { as: "customer", holds: party("the booking's customer, who reads its shared tasks", b, "/workspace"), status: 409, why: "the workspace's role refusal is 409" },
          { as: "other", url: `/api/catering/bookings/${mine}/tasks/reorder`, status: 409, why: "the owner's task ids under the attacker's own booking: membership refusal, nothing moves" },
          { as: "other", url: `/api/catering/bookings/${mine}/tasks/reorder`, body: { tasks: [{ id: t1.id, ...version(t1) }, { id: own.id, ...version(own) }] }, status: 409,
            why: "the attacker's own task plus one of the owner's" },
        ] };
      } },

      // ---------------------------------------------------------------- booking messages (both parties may post and read)
      "POST /api/catering/bookings/:id/messages": { ownerStatus: 201, seed: async () => {
        const b = await booking();
        const token = randomUUID();
        await send(b, "customer", "Fixture opening message", token);
        const thread = (await threadOf(b))!;
        const mine = await booking({}, U.other, U.creator);
        const extra = {
          messages: async () => (await local.query(`SELECT * FROM dm_messages WHERE thread_id = $1 ORDER BY id`, [thread])).rows,
          participants: async () => (await local.query(`SELECT * FROM dm_participants WHERE thread_id = $1 ORDER BY user_id`, [thread])).rows,
        };
        return { url: `/api/catering/bookings/${b}/messages`, body: { text: "Sent by whoever sent this", clientRequestId: randomUUID() },
          probe: bookingProbe(b, ["catering_booking_conversations", "catering_booking_message_requests"], extra), attempts: [
            { as: "other", status: 404, why: "a stranger (the customer is the booking's other entitled sender, so is no attacker here)" },
            { as: "other", body: { text: "x", threadId: thread, senderId: U.owner }, status: 400, why: "the thread and an owner sender in the body: the strict schema refuses them before the booking is resolved" },
            { as: "other", url: `/api/catering/bookings/${mine}/messages`, body: { text: "Replayed token", clientRequestId: token }, status: 201, touches: OWN_MESSAGE,
              why: "the customer's spent retry token on the attacker's own booking: a new message in the attacker's own conversation, never a 200 duplicate of the customer's message" },
          ] };
      } },
      "POST /api/catering/bookings/:id/messages/read": { seed: async () => {
        const b = await booking();
        const msg = await send(b, "customer", "Fixture unread message");
        const thread = (await threadOf(b))!;
        // The attacker's own booking with a conversation of its own, so a foreign message id meets a real thread there.
        const mine = await booking({}, U.other, U.creator);
        await send(mine, "creator", "Fixture message in the attacker's own booking");
        const extra = {
          messages: async () => (await local.query(`SELECT * FROM dm_messages WHERE thread_id = $1 ORDER BY id`, [thread])).rows,
          ownerReadState: async () => (await local.query(`SELECT * FROM dm_participants WHERE thread_id = $1 AND user_id = $2`, [thread, U.owner])).rows,
        };
        return { url: `/api/catering/bookings/${b}/messages/read`, body: { lastReadMessageId: msg }, probe: bookingProbe(b, [], extra), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "other", body: { lastReadMessageId: msg, userId: U.owner }, status: 400, why: "the owner's id in the body: strict schema" },
          { as: "other", url: `/api/catering/bookings/${mine}/messages/read`, status: 400, why: "the owner's booking's message id under the attacker's own booking: it is not in that conversation, so it cannot become a marker anywhere" },
          { as: "customer", holds: party("the booking's customer, a participant in its conversation", b, "/messages"), body: { lastReadMessageId: msg, userId: U.owner }, status: 400, why: "the counterpart naming the owner in the body: strict schema" },
          { as: "customer", holds: party("the booking's customer, a participant in its conversation", b, "/messages"), status: 200, touches: ["dm_participants"], why: "the counterpart's own read advances only the CUSTOMER's participant row, never the owner's (the probe)" },
        ] };
      } },

      // ---------------------------------------------------------------- offer negotiation (pending bookings only)
      "POST /api/catering/bookings/:id/offer/revisions": { ownerStatus: 201, seed: async () => {
        const b = await negotiating();
        const rev = await offerRevision(b);
        const mine = await negotiating(U.other, U.creator);
        const body = { priceCents: 15000, guestCount: 40, note: "Revised by whoever sent this", currency: "USD", expectedRevisionId: rev.id, clientRequestId: randomUUID() };
        const revisedNotes = async () => (await local.query(`SELECT user_id, type, title FROM notifications WHERE user_id = $1 AND type = 'catering_offer_revised' ORDER BY id`, [U.customer])).rows;
        return { url: `/api/catering/bookings/${b}/offer/revisions`, body, probe: bookingProbe(b, ["catering_offer_revisions"], { revisedNotes }), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          // 404, not 403: the negotiation answers the wrong side exactly as a stranger ("Booking not found").
          { as: "customer", holds: party("the pending booking's customer, who reads the offer", b, "/offer"), status: 404, why: "the customer may not set the provider's terms" },
          { as: "customer", holds: party("the pending booking's customer, who reads the offer", b, "/offer"), body: { ...body, providerId: U.owner }, status: 400, why: "the provider's id in the body: strict schema" },
          { as: "other", url: `/api/catering/bookings/${mine}/offer/revisions`, status: 409, why: "the owner's revision id as expectedRevisionId on the attacker's own booking: stale_revision there, nothing written anywhere" },
        ] };
      } },
      "POST /api/catering/bookings/:id/offer/change-requests": { ownerStatus: 201, seed: async () => {
        // The customer's action: only the booking's customer may ask for changes; the provider may not ask on their behalf.
        const b = await negotiating();
        const rev = await offerRevision(b);
        const mine = await negotiating(U.creator, U.other);
        await offerRevision(mine, U.creator);
        const body = { revisionId: rev.id, message: "Asked for by whoever sent this", clientRequestId: randomUUID() };
        const askedNotes = async () => (await local.query(`SELECT user_id, type, title FROM notifications WHERE user_id = $1 AND type = 'catering_offer_change_requested' ORDER BY id`, [U.owner])).rows;
        return { owner: "customer", url: `/api/catering/bookings/${b}/offer/change-requests`, body, probe: bookingProbe(b, ["catering_offer_revisions"], { askedNotes }), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "owner", holds: party("the pending booking's provider, who made the offer", b, "/offer"), status: 404, why: "the provider may not file the customer's change request (same 404 as a stranger)" },
          { as: "owner", holds: party("the pending booking's provider, who made the offer", b, "/offer"), body: { ...body, customerId: U.customer }, status: 400, why: "the customer's id in the body: strict schema" },
          { as: "other", url: `/api/catering/bookings/${mine}/offer/change-requests`, status: 409, why: "the attacker is the CUSTOMER of their own pending booking: the owner's booking's revision id there is stale_revision, nothing written" },
        ] };
      } },
    };
  },
  notSwept: {
  },
};
export default mod;
