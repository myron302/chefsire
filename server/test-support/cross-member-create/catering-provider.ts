/**
 * Cross-member POST cases: catering-provider -- the provider's own listing (enable/disable, availability exceptions, packages) and the two
 * inquiry intents (the customer's withdrawal, the provider's first offer). See server/routes/cross-member-create.postgres.test.ts for what
 * each case proves.
 *
 * Every /users/:id/... route here is "the caller IS :id": the path names whose listing it is, and the session must match it. So the
 * walk-around worth trying is the attacker's OWN id in the path with the owner's child id or an owner id in the body.
 */
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import type { CaseModule, Ctx } from "../cross-member-write/types";

const day = (offsetDays: number) => new Date(Date.now() + offsetDays * 86400_000);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** A real, tiny PNG: the upload routes decode and re-encode what they are sent, so the bytes must be an image. */
const png = () => sharp({ create: { width: 4, height: 4, channels: 3, background: "#c33" } }).png().toBuffer();
/** A multipart body the suite's call() sends as such; every attempt and then the owner's control sends this same form. */
const imageForm = async (fields: Record<string, string> = {}) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  form.set("image", new Blob([await png()], { type: "image/png" }), "fixture.png");
  return form;
};

const mod: CaseModule = {
  name: "catering-provider",
  cases: (ctx: Ctx) => {
    const { U, insert, local, rows } = ctx;
    const tag = () => randomUUID().slice(0, 8);
    /** The provider must be listed for packages and offers; disable/enable cases flip it, so each seed that needs it says so. */
    const listOwner = () => local.query(`UPDATE users SET catering_enabled = true, catering_available = true WHERE id = $1`, [U.owner]);
    const ownerCatering = rows(`SELECT id, catering_enabled, catering_available, catering_location, catering_radius, catering_bio, catering_latitude, catering_longitude FROM users WHERE id = $1`, U.owner);
    const pkg = (by: string, title: string) => insert("catering_packages", { provider_id: by, title, description: "A fixture package description long enough", category: "Dinner", pricing_model: "per_person", starting_price: "25.00", minimum_guests: 10 });
    const packageBody = (title: string) => ({ title, description: "A fixture package description that is long enough", category: "Dinner", pricingModel: "per_person", startingPrice: 30, minimumGuests: 10 });
    /** An inquiry of the customer's to the owner, with no booking yet. */
    const inquiry = (status: string) => insert("catering_inquiries", { customer_id: U.customer, chef_id: U.owner, event_date: day(45), message: `Fixture quote request ${tag()}`, status });
    /** The suite's customer is the owner's customer on the shared confirmed booking, which only its two parties can read. */
    const ownersCustomer = () => ({ relation: "the provider's customer on a confirmed booking", get: `/api/catering/bookings/${ctx.f.booking}`,
      // The status proves only a party to the booking; the relation named is the PROVIDER's customer on a CONFIRMED one (Codex, #1638).
      shows: { what: "a confirmed booking whose provider is U.owner", test: (b: any) => b.booking?.status === "confirmed" && b.booking?.providerId === U.owner } }); // read at seed time: f is filled after cases()
    /** No GET addresses one inquiry, so a party's relation to it cannot be shown by any status (relation-proof.ts, last resort). */
    const inquiryParty = (relation: string) => ({ relation, unproved: "no GET reads a single inquiry: GET /api/catering/inquiries/mine and GET /api/catering/users/:id/inquiries "
      + "are both scoped to the session user (200 to anyone for their own list, 403 for another's path) whatever inquiries exist, so no status tells this "
      + "inquiry's party from a stranger; the relation is the seeded row's customer_id / chef_id" });

    return {
      // ---------------------------------------------------------------- uploads (multipart). The ownership checks run before multer reads the body.
      "POST /api/catering/users/:id/packages/:packageId/cover": { seed: async () => {
        await listOwner();
        const p = await pkg(U.owner, `Fixture cover package ${tag()}`);
        const theirs = await pkg(U.other, `Attacker's package ${tag()}`);
        return { url: `/api/catering/users/${U.owner}/packages/${p.id}/cover`, body: await imageForm(), probe: ctx.byId("catering_packages", p.id), attempts: [
          { as: "other", status: 403, why: "another member's listing in the path" },
          { as: "customer", holds: ownersCustomer(), status: 403, why: "the owner's customer is no one special here" },
          { as: "other", url: `/api/catering/users/${U.other}/packages/${p.id}/cover`, status: 403, why: "own id in the path, the owner's package id: the stored row's provider is checked" },
          { as: "other", url: `/api/catering/users/${U.other}/packages/${p.id}/cover`, body: await imageForm({ providerId: U.other, provider_id: U.other }), status: 403, why: "a providerId naming the attacker in the form does not claim the row" },
          { as: "other", url: `/api/catering/users/${U.owner}/packages/${theirs.id}/cover`, status: 403, why: "the attacker's OWN package under the owner's path" },
        ] };
      } },
      "POST /api/catering/users/:id/portfolio": { ownerStatus: 201, seed: async () => {
        await listOwner();
        await insert("catering_portfolio_items", { provider_id: U.owner, image: "https://example.invalid/existing.jpg", title: `Existing ${tag()}`, category: "Weddings" });
        const fields = { title: `Fixture photo ${tag()}`, category: "Weddings", sortOrder: "3" };
        return { url: `/api/catering/users/${U.owner}/portfolio`, body: await imageForm(fields),
          probe: rows(`SELECT * FROM catering_portfolio_items WHERE provider_id = $1 OR title = $2 ORDER BY id`, U.owner, fields.title), attempts: [
            { as: "other", status: 403, why: "another member's portfolio in the path" },
            { as: "customer", holds: ownersCustomer(), status: 403 },
            // The handler writes provider_id = :id, never a body field; and the attacker is not a listed caterer, so nothing at all is written.
            { as: "other", url: `/api/catering/users/${U.other}/portfolio`, body: await imageForm({ ...fields, providerId: U.owner }), status: 409, why: "own id in the path with the owner's id in the form: the attacker is not listed, refused before any write" },
          ] };
      } },
      // ---------------------------------------------------------------- availability exceptions (the caller's own calendar)
      "POST /api/catering/users/:id/availability/exceptions": { ownerStatus: 201, seed: async () => {
        // Dates years out, so a block written here never lands on an event date another case offers or confirms.
        const start = day(1500 + Math.floor(Math.random() * 300));
        const body = { startDate: ymd(start), endDate: ymd(new Date(start.getTime() + 86400_000)), type: "blocked", reason: `Fixture block ${tag()}` };
        // An existing exception of the owner's, so the probe is non-empty before any call.
        await insert("catering_availability_exceptions", { provider_id: U.owner, start_date: ymd(day(1400)), end_date: ymd(day(1400)), type: "blocked", reason: "existing" });
        return { url: `/api/catering/users/${U.owner}/availability/exceptions`, body,
          probe: rows(`SELECT * FROM catering_availability_exceptions WHERE provider_id = $1 ORDER BY id`, U.owner), attempts: [
            { as: "other", status: 403 },
            { as: "customer", holds: ownersCustomer(), status: 403, why: "the owner's customer has no say over the provider's calendar" },
            { as: "other", url: `/api/catering/users/${U.other}/availability/exceptions`, body: { ...body, providerId: U.owner, provider_id: U.owner }, status: 201, touches: ["catering_availability_exceptions"],
              why: "own id in the path with an owner providerId in the body: the schema strips it and the block is written on the attacker's own calendar" },
          ] };
      } },

      // ---------------------------------------------------------------- the listing switch (users row)
      // Disable before enable: enable's own call lists the owner again for every case after it.
      "POST /api/catering/users/:id/disable": { seed: async () => {
        await listOwner();
        return { url: `/api/catering/users/${U.owner}/disable`, body: {}, probe: ownerCatering, attempts: [
          { as: "other", status: 403 },
          { as: "customer", holds: ownersCustomer(), status: 403, why: "the customer of a confirmed booking cannot take the provider off the marketplace" },
          { as: "other", url: `/api/catering/users/${U.other}/disable`, body: { userId: U.owner, user_id: U.owner, id: U.owner }, status: 200, touches: ["users"],
            why: "own id in the path with the owner's id in the body: the body is never read, only the attacker's own row is written" },
        ] };
      } },
      // A "lat,lng" location is used as given and never sent to Google (serviceLocationCoordinates), so the owner's call works offline.
      "POST /api/catering/users/:id/enable": { seed: async () => {
        const body = { location: "41.7637,-72.6851", radius: 30, bio: `Enabled by whoever sent this ${tag()}` };
        return { url: `/api/catering/users/${U.owner}/enable`, body, probe: ownerCatering, attempts: [
          { as: "other", status: 403 },
          { as: "customer", holds: ownersCustomer(), status: 403 },
          // creator, not other: this lists the attacker, and `other` must stay an unlisted stranger for the cases after this one.
          { as: "creator", holds: "none", url: `/api/catering/users/${U.creator}/enable`, body: { ...body, userId: U.owner, id: U.owner }, status: 200, touches: ["users"],
            why: "own id in the path lists the attacker's OWN row; the owner's id in the body is not read" },
        ] };
      } },

      // ---------------------------------------------------------------- packages
      "POST /api/catering/users/:id/packages": { ownerStatus: 201, seed: async () => {
        await listOwner();
        // creator is a listed provider of their own, so their own-id walk-around reaches the insert and shows where it lands.
        await local.query(`UPDATE users SET catering_enabled = true WHERE id = $1`, [U.creator]);
        await local.query(`UPDATE users SET catering_enabled = false WHERE id = $1`, [U.other]);
        const title = `Package ${tag()}`;
        const body = packageBody(title);
        await pkg(U.owner, `Existing ${tag()}`); // the probe is non-empty before any call
        return { url: `/api/catering/users/${U.owner}/packages`, body,
          probe: rows(`SELECT * FROM catering_packages WHERE provider_id = $1 OR title = $2 ORDER BY id`, U.owner, title), attempts: [
            { as: "other", status: 403 },
            { as: "customer", holds: ownersCustomer(), status: 403 },
            { as: "other", url: `/api/catering/users/${U.other}/packages`, body: { ...body, providerId: U.owner }, status: 409,
              why: "own id in the path, but the attacker is not a listed provider: refused before the body is parsed" },
            { as: "creator", holds: "none", url: `/api/catering/users/${U.creator}/packages`, body: { ...packageBody(`Creator's own ${tag()}`), providerId: U.owner, provider_id: U.owner }, status: 201, touches: ["catering_packages"],
              why: "a listed provider's own id in the path with the owner's providerId in the body: the schema strips it and the package is the attacker's" },
          ] };
      } },
      "POST /api/catering/users/:id/packages/:packageId/duplicate": { ownerStatus: 201, seed: async () => {
        const title = `Package ${tag()}`;
        const p = await pkg(U.owner, title);
        // The copy keeps the SOURCE's provider_id, so a duplicate that skipped the owner check would add a row to the owner's listing.
        const probe = rows(`SELECT * FROM catering_packages WHERE provider_id = $1 OR title LIKE $2 ORDER BY id`, U.owner, `${title}%`);
        return { url: `/api/catering/users/${U.owner}/packages/${p.id}/duplicate`, body: {}, probe, attempts: [
          { as: "other", status: 403 },
          { as: "customer", holds: ownersCustomer(), status: 403 },
          { as: "other", url: `/api/catering/users/${U.other}/packages/${p.id}/duplicate`, status: 404,
            why: "own id in the path with the owner's package id: the source lookup is scoped to the caller, so it is not found" },
          { as: "other", url: `/api/catering/users/${U.other}/packages/${p.id}/duplicate`, body: { providerId: U.other, provider_id: U.other }, status: 404,
            why: "a providerId naming the attacker does not claim the source: the body is never read" },
        ] };
      } },

      // ---------------------------------------------------------------- inquiries: the customer's withdrawal
      "POST /api/catering/inquiries/:id/withdraw": { seed: async () => {
        const q = await inquiry("pending");
        // The withdrawal also tells the provider; a notification for the owner is part of what a forged withdrawal would write.
        const probe = rows(`SELECT q.*, (SELECT json_agg(n ORDER BY n.id) FROM notifications n WHERE n.user_id = q.chef_id AND n.type = 'catering_inquiry_withdrawn') AS notes,
          (SELECT json_agg(b ORDER BY b.id) FROM catering_bookings b WHERE b.inquiry_id = q.id) AS bookings FROM catering_inquiries q WHERE q.id = $1`, q.id);
        return { owner: "customer", url: `/api/catering/inquiries/${q.id}/withdraw`, body: {}, probe, attempts: [
          { as: "other", status: 404, why: "a stranger: ownership is part of the lookup, so the same 404 as a missing inquiry" },
          { as: "owner", holds: inquiryParty("the inquiry's chef"), status: 404, why: "the chef is a participant but the withdrawal is the customer's alone (the PUT /inquiries/:id route answers the chef 409; this one 404)" },
          { as: "other", body: { customerId: U.customer, customer_id: U.customer, userId: U.customer }, status: 404, why: "the customer's id in the body is never read" },
        ] };
      } },

      // ---------------------------------------------------------------- inquiries: the provider's first offer (creates the booking)
      "POST /api/catering/inquiries/:inquiryId/provider-confirm": { ownerStatus: 201, seed: async () => {
        await listOwner();
        const q = await inquiry("accepted");
        const body = { priceCents: 125_000, guestCount: 40, note: `Offer ${tag()}`, currency: "USD" };
        const probe = rows(`SELECT q.*,
          (SELECT json_agg(b ORDER BY b.id) FROM catering_bookings b WHERE b.inquiry_id = q.id) AS bookings,
          (SELECT json_agg(r ORDER BY r.id) FROM catering_offer_revisions r WHERE r.booking_id IN (SELECT id FROM catering_bookings WHERE inquiry_id = q.id)) AS revisions,
          (SELECT json_agg(a ORDER BY a.id) FROM catering_booking_activity a WHERE a.booking_id IN (SELECT id FROM catering_bookings WHERE inquiry_id = q.id)) AS activity,
          (SELECT json_agg(n ORDER BY n.id) FROM notifications n WHERE n.user_id = q.customer_id AND n.type = 'catering_booking_confirmation') AS notes
          FROM catering_inquiries q WHERE q.id = $1`, q.id);
        return { url: `/api/catering/inquiries/${q.id}/provider-confirm`, body, probe, attempts: [
          { as: "other", status: 404, why: "a stranger: the inquiry's chef_id is checked before anything is locked or written" },
          { as: "customer", holds: inquiryParty("the inquiry's customer"), status: 404, why: "the customer of the inquiry cannot offer terms to themselves" },
          { as: "other", body: { ...body, providerId: U.owner }, status: 400, why: "an owner providerId in the body: the offer schema is strict, refused before the inquiry is read" },
          { as: "customer", holds: inquiryParty("the inquiry's customer"), body: { agreedPrice: 1 }, status: 404, why: "the customer with a token price in the legacy dollar spelling: still not the chef" },
        ] };
      } },
    };
  },
  notSwept: {
  },
};
export default mod;
