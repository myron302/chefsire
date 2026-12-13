/** Cross-member PATCH/PUT cases: catering. See server/routes/cross-member-write.postgres.test.ts for what each case proves. */
import { randomUUID } from "node:crypto";
import type { CaseModule, Ctx } from "./types";

const day = (offsetDays: number) => new Date(Date.now() + offsetDays * 86400_000);

const mod: CaseModule = {
  name: "catering",
  cases: (ctx: Ctx) => {
    const { U, f, insert, local, rows, byId, version, nowMs, other } = ctx;
    /** An execution/task row on the shared booking, with a whole-second version the client would echo back. */
    const bookingRow = async (table: string, values: Record<string, unknown>) => insert(table, { booking_id: f.booking, created_by: U.owner, updated_at: nowMs(), ...values });
    /** A booking of its own (owner = provider, customer = customer), for a case that writes booking-level state. */
    const freshBooking = async (values: Record<string, unknown> = {}) => {
      const eventDate = day(30);
      const inquiry = await insert("catering_inquiries", { customer_id: U.customer, chef_id: U.owner, event_date: eventDate, message: "x", status: "accepted" });
      return (await insert("catering_bookings", { inquiry_id: inquiry.id, provider_id: U.owner, customer_id: U.customer, event_date: eventDate.toISOString().slice(0, 10), event_type: "Fixture", status: "confirmed", agreed_price: "100.00", currency: "USD", ...values })).id as string;
    };
    /** A booking whose event was served: closeout is only writable once the provider has completed it. */
    const servedBooking = () => freshBooking({ status: "completed", completed_at: day(-1), event_date: day(-2).toISOString().slice(0, 10) });
    const pendingInquiry = () => insert("catering_inquiries", { customer_id: U.customer, chef_id: U.owner, event_date: day(40), message: "Fixture quote request", status: "pending" });
    const pkg = (by: string, title: string) => insert("catering_packages", { provider_id: by, title, description: "A fixture package description long enough", category: "Dinner", pricing_model: "per_person", starting_price: "25.00", minimum_guests: 10 });
    const portfolioItem = (by: string, title: string) => insert("catering_portfolio_items", { provider_id: by, image: "https://example.invalid/p.jpg", title, category: "Weddings" });
    const ownerCatering = rows(`SELECT id, catering_enabled, catering_available, catering_location, catering_radius, catering_bio, catering_latitude, catering_longitude FROM users WHERE id = $1`, U.owner);
    /** Relation proofs (relation-proof.ts): a party's GET of the case's own booking's sub-resource answers them 200 and a stranger 404. */
    const party = (relation: string, bookingId: string, sub: string) => ({ relation, get: `/api/catering/bookings/${bookingId}${sub}` });
    /** The suite's customer is the owner's customer on the shared confirmed booking, which only its two parties can read. */
    const ownersCustomer = () => ({ relation: "the provider's customer on a confirmed booking", get: `/api/catering/bookings/${f.booking}`,
      // The status proves only a party to the booking; the relation named is the PROVIDER's customer on a CONFIRMED one (Codex, #1638).
      shows: { what: "a confirmed booking whose provider is U.owner", test: (b: any) => b.booking?.status === "confirmed" && b.booking?.providerId === U.owner } }); // read at seed time: f is filled after cases()
    /** No GET addresses one inquiry, so a party's relation to it cannot be shown by any status (relation-proof.ts, last resort). */
    const inquiryParty = (relation: string) => ({ relation, unproved: "no GET reads a single inquiry: GET /api/catering/inquiries/mine and GET /api/catering/users/:id/inquiries "
      + "are both scoped to the session user (200 to anyone for their own list, 403 for another's path) whatever inquiries exist, so no status tells this "
      + "inquiry's party from a stranger; the relation is the seeded row's customer_id / chef_id (the attempt's own 409, against the stranger's 403, is "
      + "cateringInquiryRole finding them a participant)" });
    /** The only review GET is the public provider list (optionalAuth), which answers everyone 200. */
    const reviewParty = (relation: string) => ({ relation, unproved: "the only review GET, GET /api/catering/providers/:providerId/reviews, is public "
      + "(optionalAuth) and answers every caller 200, so no status tells the review's author or provider from a stranger; the relation is the seeded "
      + "row's reviewer_id / provider_id" });

    return {
      // ---------------------------------------------------------------- provider profile (/users/:id/..., :id must be the caller)
      "PUT /api/catering/users/:id/settings": { seed: async () => {
        await local.query(`UPDATE users SET catering_bio = 'Fixture bio', catering_available = true WHERE id = $1`, [U.owner]);
        const body = { bio: `Rewritten bio ${randomUUID().slice(0, 6)}` };
        return { url: `/api/catering/users/${U.owner}/settings`, body, probe: ownerCatering, attempts: other(403, [
          // The body reaches storage unvalidated here, so an id in it is the thing to try: it must not redirect the write.
          { as: "other", url: `/api/catering/users/${U.other}/settings`, body: { ...body, id: U.owner, userId: U.owner, user_id: U.owner }, status: 200, touches: ["users"],
            why: "the attacker's own id in the path writes the attacker's own row; an owner id in the body is not obeyed" },
          { as: "customer", holds: ownersCustomer(), status: 403, why: "the owner's customer is no one special here" },
        ]) };
      } },
      // A "lat,lng" location is used as given and never sent to Google (serviceLocationCoordinates), so the owner's call works offline.
      "PUT /api/catering/users/:id/profile": { seed: async () => {
        const body = { displayName: `Chef ${randomUUID().slice(0, 6)}`, specialty: "Fixture cuisine", location: "41.7637,-72.6851", radius: 25, bio: "A fixture bio that is comfortably longer than twenty characters.", enabled: true };
        const probe = rows(`SELECT id, display_name, specialty, catering_enabled, catering_location, catering_latitude, catering_longitude, catering_radius, catering_bio FROM users WHERE id = $1`, U.owner);
        return { url: `/api/catering/users/${U.owner}/profile`, body, probe, attempts: other(403, [
          { as: "customer", holds: ownersCustomer(), status: 403, why: "the owner's customer is no one special here" },
          { as: "other", url: `/api/catering/users/${U.other}/profile`, body: { ...body, id: U.owner, userId: U.owner }, status: 200, touches: ["users"],
            why: "the attacker's own id in the path writes only the attacker's own row; the strict-enough schema drops an owner id in the body" },
        ]) };
      } },
      "PUT /api/users/:id/catering/settings": { seed: async () => {
        await local.query(`UPDATE users SET catering_bio = 'Fixture bio', catering_available = true WHERE id = $1`, [U.owner]);
        const body = { bio: `Rewritten bio ${randomUUID().slice(0, 6)}`, available: false };
        return { url: `/api/users/${U.owner}/catering/settings`, body, probe: ownerCatering, attempts: other(403, [
          { as: "other", url: `/api/users/${U.other}/catering/settings`, body: { ...body, id: U.owner, userId: U.owner }, status: 200, touches: ["users"],
            why: "the attacker's own id in the path writes only the attacker's own row; an owner id in the body is stripped" },
        ]) };
      } },
      "PUT /api/catering/users/:id/availability/settings": { seed: async () => {
        await local.query(`INSERT INTO catering_availability_settings (provider_id, accepting_bookings, minimum_lead_days, maximum_advance_days, timezone) VALUES ($1, true, 0, 365, 'UTC')
          ON CONFLICT (provider_id) DO UPDATE SET accepting_bookings = true, minimum_lead_days = 0, maximum_advance_days = 365, timezone = 'UTC'`, [U.owner]);
        const body = { acceptingBookings: true, minimumLeadDays: 3, maximumAdvanceDays: 200, timezone: "America/New_York" };
        return { url: `/api/catering/users/${U.owner}/availability/settings`, body, probe: rows(`SELECT * FROM catering_availability_settings WHERE provider_id = $1`, U.owner), attempts: other(403, [
          { as: "other", url: `/api/catering/users/${U.other}/availability/settings`, body: { ...body, providerId: U.owner, provider_id: U.owner }, status: 200, touches: ["catering_availability_settings"],
            why: "own id in the path with an owner providerId in the body: the key is stripped and only the attacker's own settings are written" },
        ]) };
      } },
      "PUT /api/catering/users/:id/availability/weekly": { seed: async () => {
        await local.query(`DELETE FROM catering_availability_weekly_rules WHERE provider_id = $1`, [U.owner]);
        await insert("catering_availability_weekly_rules", { provider_id: U.owner, day_of_week: 1, available: true });
        await insert("catering_availability_weekly_rules", { provider_id: U.owner, day_of_week: 6, available: true });
        const body = { rules: [{ dayOfWeek: 1, available: false }, { dayOfWeek: 2, available: true }] };
        return { url: `/api/catering/users/${U.owner}/availability/weekly`, body, probe: rows(`SELECT * FROM catering_availability_weekly_rules WHERE provider_id = $1 ORDER BY day_of_week`, U.owner), attempts: other(403, [
          // The handler deletes then re-inserts the caller's rules: the delete must be the caller's, never everyone's.
          { as: "other", url: `/api/catering/users/${U.other}/availability/weekly`, status: 200, touches: ["catering_availability_weekly_rules"],
            why: "own id in the path replaces only the attacker's own weekly rules" },
        ]) };
      } },
      "PATCH /api/catering/users/:id/packages/:packageId": { seed: async () => {
        const p = await pkg(U.owner, "Fixture package");
        return { url: `/api/catering/users/${U.owner}/packages/${p.id}`, body: { title: "Renamed by whoever sent this" }, probe: byId("catering_packages", p.id), attempts: other(403, [
          { as: "other", url: `/api/catering/users/${U.other}/packages/${p.id}`, status: 403, why: "own id in the path, the owner's package id: the row's provider is checked" },
          { as: "other", url: `/api/catering/users/${U.other}/packages/${p.id}`, body: { title: "Renamed again", providerId: U.other, provider_id: U.other }, status: 403, why: "a providerId naming the attacker does not claim the row: ownership is decided from the stored row before the body is read" },
          { as: "customer", holds: ownersCustomer(), status: 403 },
        ]) };
      } },
      "PUT /api/catering/users/:id/packages/reorder": { seed: async () => {
        await pkg(U.owner, "Fixture package A"); await pkg(U.owner, "Fixture package B");
        const ids = (await local.query(`SELECT id FROM catering_packages WHERE provider_id = $1 ORDER BY display_order, created_at, id`, [U.owner])).rows.map((r) => r.id as string);
        const body = { packageIds: [...ids].reverse() };
        return { url: `/api/catering/users/${U.owner}/packages/reorder`, body, probe: rows(`SELECT id, display_order FROM catering_packages WHERE provider_id = $1 ORDER BY id`, U.owner), attempts: other(403, [
          { as: "other", url: `/api/catering/users/${U.other}/packages/reorder`, status: 400, why: "own id in the path with the owner's package ids: not the caller's exact set" },
        ]) };
      } },
      "PATCH /api/catering/users/:id/portfolio/:itemId": { seed: async () => {
        const p = await portfolioItem(U.owner, "Fixture item");
        return { url: `/api/catering/users/${U.owner}/portfolio/${p.id}`, body: { title: "Renamed by whoever sent this" }, probe: byId("catering_portfolio_items", p.id), attempts: other(403, [
          { as: "other", url: `/api/catering/users/${U.other}/portfolio/${p.id}`, status: 403, why: "own id in the path, the owner's item id: the row's provider is checked" },
          { as: "customer", holds: ownersCustomer(), status: 403 },
        ]) };
      } },
      "PUT /api/catering/users/:id/portfolio/reorder": { seed: async () => {
        await portfolioItem(U.owner, "Fixture item A"); await portfolioItem(U.owner, "Fixture item B");
        const ids = (await local.query(`SELECT id FROM catering_portfolio_items WHERE provider_id = $1 ORDER BY sort_order, created_at, id`, [U.owner])).rows.map((r) => r.id as string);
        const body = { itemIds: [...ids].reverse() };
        return { url: `/api/catering/users/${U.owner}/portfolio/reorder`, body, probe: rows(`SELECT id, sort_order FROM catering_portfolio_items WHERE provider_id = $1 ORDER BY id`, U.owner), attempts: other(403, [
          { as: "other", url: `/api/catering/users/${U.other}/portfolio/reorder`, status: 400, why: "own id in the path with the owner's item ids: not the caller's exact set" },
        ]) };
      } },

      // ---------------------------------------------------------------- reviews
      "PATCH /api/catering/reviews/:reviewId": { seed: async () => {
        // The REVIEWER owns a review; the provider it is about may not edit it.
        const rv = await insert("catering_reviews", { provider_id: U.creator, reviewer_id: U.owner, rating: 5, body: "Fixture catering review" });
        return { url: `/api/catering/reviews/${rv.id}`, body: { rating: 1, body: "Rewritten by whoever sent this" }, probe: byId("catering_reviews", rv.id), attempts: other(404, [
          { as: "creator", holds: reviewParty("the provider the review is about"), status: 404, why: "the provider reviewed" },
        ]) };
      } },
      "PUT /api/catering/reviews/:reviewId/response": { seed: async () => {
        // The PROVIDER owns the response; the reviewer may not write it.
        const rv = await insert("catering_reviews", { provider_id: U.owner, reviewer_id: U.creator, rating: 4, body: "Fixture review awaiting a response" });
        return { url: `/api/catering/reviews/${rv.id}/response`, body: { response: "Thank you, written by whoever sent this" }, probe: byId("catering_reviews", rv.id), attempts: other(404, [
          { as: "creator", holds: reviewParty("the review's author"), status: 404, why: "the reviewer" },
        ]) };
      } },

      // ---------------------------------------------------------------- inquiries: two owners, two sides
      "PUT /api/catering/inquiries/:id": { seed: async () => {
        // The chef's side: only the provider accepts or declines.
        const q = await pendingInquiry();
        return { url: `/api/catering/inquiries/${q.id}`, body: { status: "accepted" }, probe: byId("catering_inquiries", q.id), attempts: other(403, [
          { as: "other", body: { status: "declined" }, status: 403 },
          { as: "customer", holds: inquiryParty("the inquiry's customer"), status: 409, why: "the customer is a participant but may not accept their own request" },
          { as: "customer", holds: inquiryParty("the inquiry's customer"), body: { status: "declined" }, status: 409, why: "nor decline it" },
        ]) };
      } },
      "PUT /api/catering/inquiries/:id #the customer's withdrawal": { seed: async () => {
        // The customer's side: only the customer withdraws (cancelled); the chef cannot withdraw it for them.
        const q = await pendingInquiry();
        return { owner: "customer", url: `/api/catering/inquiries/${q.id}`, body: { status: "cancelled" }, probe: byId("catering_inquiries", q.id), attempts: [
          { as: "other", status: 403, why: "a stranger" },
          { as: "owner", holds: inquiryParty("the inquiry's chef"), status: 409, why: "the chef is a participant but may not withdraw the customer's request" },
        ] };
      } },

      // ---------------------------------------------------------------- the booking workspace (owner = provider, customer = customer)
      "PATCH /api/catering/bookings/:id/tasks/:taskId": { seed: async () => {
        const t = await bookingRow("catering_booking_tasks", { title: "Fixture shared task", visibility: "shared", sort_order: 1 });
        const body = { ...version(t), title: "Renamed by whoever sent this" };
        return { url: `/api/catering/bookings/${f.booking}/tasks/${t.id}`, body, probe: byId("catering_booking_tasks", t.id), attempts: [
          { as: "other", status: 404, why: "a stranger to the booking" },
          // 409, not 403: the workspace answers a role refusal with 409 (refuseWorkspaceGuard), unlike the execution routes.
          { as: "customer", holds: party("the booking's customer, who reads its shared workspace", f.booking, "/workspace"), status: 409, why: "the customer sees shared tasks and edits none" },
        ] };
      } },
      "PUT /api/catering/bookings/:id/details": { seed: async () => {
        const booking = await freshBooking();
        await insert("catering_booking_details", { booking_id: booking, venue_name: "Fixture hall", provider_notes: "Fixture provider note", customer_notes: "Fixture customer note", updated_at: nowMs() });
        const body = { venueName: "Moved by whoever sent this", providerNotes: "Rewritten provider note" };
        return { url: `/api/catering/bookings/${booking}/details`, body, probe: rows(`SELECT * FROM catering_booking_details WHERE booking_id = $1`, booking), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "customer", holds: party("the booking's customer, who reads its shared workspace", booking, "/workspace"), status: 400, why: "the customer's body is parsed with the customer schema (customerNotes only, strict), so provider fields are refused before any write" },
          { as: "customer", holds: party("the booking's customer, who reads its shared workspace", booking, "/workspace"), body: { ...body, customerNotes: "x" }, status: 400, why: "provider fields riding along with the customer's own field are refused whole" },
        ] };
      } },
      // The same route the other way round: the customer's own notes, which the provider who runs the booking may not write.
      "PUT /api/catering/bookings/:id/details #the customer's notes": { seed: async () => {
        const booking = await freshBooking();
        await insert("catering_booking_details", { booking_id: booking, venue_name: "Fixture hall", provider_notes: "Fixture provider note", customer_notes: "Fixture customer note", updated_at: nowMs() });
        return { owner: "customer", url: `/api/catering/bookings/${booking}/details`, body: { customerNotes: "Rewritten customer note" }, probe: rows(`SELECT * FROM catering_booking_details WHERE booking_id = $1`, booking), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "owner", holds: party("the booking's provider, who runs its workspace", booking, "/workspace"), status: 400, why: "the provider's body is parsed with the provider schema (strict), which has no customerNotes" },
        ] };
      } },
      "PUT /api/catering/bookings/:id/billing/deposit-terms": { seed: async () => {
        // Money terms: the customer must not be able to set, lower or clear the deposit they will be asked for.
        const booking = await freshBooking();
        const b = await insert("catering_booking_billing", { booking_id: booking, deposit_mode: "fixed", deposit_amount_cents: 2500, terms_updated_by: U.owner, updated_at: nowMs() });
        const body = { mode: "fixed", amount: "40.00", ...version(b) };
        return { url: `/api/catering/bookings/${booking}/billing/deposit-terms`, body, probe: rows(`SELECT * FROM catering_booking_billing WHERE booking_id = $1`, booking), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "customer", holds: party("the booking's customer, who reads its billing", booking, "/billing"), status: 403, why: "the customer sees billing and sets no terms" },
          { as: "customer", holds: party("the booking's customer, who reads its billing", booking, "/billing"), body: { mode: "none", ...version(b) }, status: 403, why: "nor clears the deposit" },
          { as: "customer", holds: party("the booking's customer, who reads its billing", booking, "/billing"), body: { mode: "fixed", amount: "0.01", ...version(b) }, status: 403, why: "nor lowers it" },
          { as: "customer", holds: party("the booking's customer, who reads its billing", booking, "/billing"), body: { mode: "percentage", percent: "1", ...version(b) }, status: 403, why: "nor switches it to a percentage" },
        ] };
      } },

      // ---------------------------------------------------------------- execution (provider-only)
      "PATCH /api/catering/bookings/:id/execution/timeline/:itemId": { seed: async () => {
        const t = await bookingRow("catering_booking_execution_timeline", { title: "Fixture shared item", visibility: "shared", shared_at: new Date(), sort_order: 1 });
        return { url: `/api/catering/bookings/${f.booking}/execution/timeline/${t.id}`, body: { ...version(t), title: "Renamed by whoever sent this" }, probe: byId("catering_booking_execution_timeline", t.id), attempts: [
          { as: "other", status: 404 }, { as: "customer", holds: party("the booking's customer, who reads the shared run-of-show", f.booking, "/execution"), status: 403, why: "the customer sees the shared item and edits none" },
        ] };
      } },
      "PATCH /api/catering/bookings/:id/execution/staff/:staffId": { seed: async () => {
        const s = await bookingRow("catering_booking_staff_assignments", { worker_name: "Fixture crew", role: "chef" });
        return { url: `/api/catering/bookings/${f.booking}/execution/staff/${s.id}`, body: { ...version(s), workerName: "Renamed by whoever sent this" }, probe: byId("catering_booking_staff_assignments", s.id), attempts: [
          { as: "other", status: 404 }, { as: "customer", holds: party("the booking's customer, who reads the shared run-of-show", f.booking, "/execution"), status: 403 },
        ] };
      } },
      "PATCH /api/catering/bookings/:id/execution/equipment/:equipmentId": { seed: async () => {
        const e = await bookingRow("catering_booking_equipment", { name: "Fixture tables", source_type: "rental", visibility: "shared", shared_at: new Date() });
        return { url: `/api/catering/bookings/${f.booking}/execution/equipment/${e.id}`, body: { ...version(e), name: "Renamed by whoever sent this" }, probe: byId("catering_booking_equipment", e.id), attempts: [
          { as: "other", status: 404 }, { as: "customer", holds: party("the booking's customer, who reads the shared run-of-show", f.booking, "/execution"), status: 403 },
        ] };
      } },
      "PUT /api/catering/bookings/:id/execution/access": { seed: async () => {
        const booking = await freshBooking();
        const a = await insert("catering_booking_access_details", { booking_id: booking, load_in_entrance: "Fixture side door", provider_private_notes: "Fixture private note", updated_by: U.owner, updated_at: nowMs() });
        return { url: `/api/catering/bookings/${booking}/execution/access`, body: { ...version(a), loadInEntrance: "Moved by whoever sent this" }, probe: rows(`SELECT * FROM catering_booking_access_details WHERE booking_id = $1`, booking), attempts: [
          { as: "other", status: 404 }, { as: "customer", holds: party("the booking's customer, who reads its execution record", booking, "/execution"), status: 403, why: "the customer reads the access record and edits none of it" },
        ] };
      } },
      "PUT /api/catering/bookings/:id/execution/milestones/:key": { seed: async () => {
        const booking = await freshBooking();
        const m = await insert("catering_booking_execution_milestones", { booking_id: booking, milestone_key: "arrived", updated_at: nowMs() });
        return { url: `/api/catering/bookings/${booking}/execution/milestones/arrived`, body: { completed: true, ...version(m) }, probe: rows(`SELECT * FROM catering_booking_execution_milestones WHERE booking_id = $1 ORDER BY milestone_key`, booking), attempts: [
          { as: "other", status: 404 }, { as: "customer", holds: party("the booking's customer, who reads its execution record", booking, "/execution"), status: 403 },
        ] };
      } },

      // ---------------------------------------------------------------- closeout (provider-only, served bookings only)
      "PUT /api/catering/bookings/:id/closeout/items/:itemKey": { seed: async () => {
        const booking = await servedBooking();
        const item = await insert("catering_booking_closeout_items", { booking_id: booking, item_key: "equipment_return_confirmed", state: "pending", updated_at: nowMs() });
        return { url: `/api/catering/bookings/${booking}/closeout/items/equipment_return_confirmed`, body: { state: "completed", providerNote: "Set by whoever sent this", ...version(item) },
          probe: rows(`SELECT * FROM catering_booking_closeout_items WHERE booking_id = $1 ORDER BY item_key`, booking), attempts: [
            { as: "other", status: 404 }, { as: "customer", holds: party("the served booking's customer, who reads its closeout", booking, "/closeout"), status: 403, why: "the closeout checklist is provider-private" },
          ] };
      } },
      "PUT /api/catering/bookings/:id/closeout/notes": { seed: async () => {
        const booking = await servedBooking();
        const c = await insert("catering_booking_closeout", { booking_id: booking, provider_notes: "Fixture post-event note", updated_by: U.owner, updated_at: nowMs() });
        return { url: `/api/catering/bookings/${booking}/closeout/notes`, body: { providerNotes: "Rewritten by whoever sent this", ...version(c) }, probe: rows(`SELECT * FROM catering_booking_closeout WHERE booking_id = $1`, booking), attempts: [
          { as: "other", status: 404 }, { as: "customer", holds: party("the served booking's customer, who reads its closeout", booking, "/closeout"), status: 403 },
        ] };
      } },
    };
  },
  notSwept: {
  },
};
export default mod;
