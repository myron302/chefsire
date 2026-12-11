/**
 * Cross-member POST cases: catering-booking -- a booking's lifecycle (customer-confirm, cancel, complete), its amendments (propose and the
 * three responses) and its Phase 2L/2P billing (invoices, payments, adjustments, and their voids/reversals). See
 * server/routes/cross-member-create.postgres.test.ts for what each case proves.
 *
 * Every case seeds a FRESH booking (provider = U.owner, customer = U.customer) so no case's control call can disturb another's. Children
 * (amendments, invoices, payments, adjustments) are created through the app's own routes by their entitled party, so each seeded row is one
 * the app itself would write. The probe is the booking plus every child a POST here could write: amendments, offer revisions, invoices,
 * payments, adjustments, deposit terms, activity, and both parties' catering notifications.
 *
 * Walk-arounds used throughout:
 *  - THEIRS: a booking where U.other is the PROVIDER (customer U.creator), so the attacker is a real party on the booking in the path and
 *    only the child id (the owner's amendment, invoice, payment or entry) is foreign;
 *  - SIBLING: a booking of the same provider whose customer is U.creator, so the caller's own booking in the path carries a child of a
 *    different booking (the case's own customer cannot be used: the entitled party is never an attacker, whatever the URL);
 *  - ids smuggled in the body: every body schema here is .strict(), so a providerId/customerId/bookingId key is refused whole with 400.
 *
 * Status codes differ by router for the same refusal, and are pinned as measured: a booking-party role refusal is 403 in billing and
 * adjustments, 403 (not_counterparty / not_proposer) in amendments, but 404 in catering-bookings.ts (customer-confirm filters on
 * customer_id, complete on provider_id, so the other party simply gets no row).
 */
import { randomUUID } from "node:crypto";
import type { CaseModule, Ctx, Who } from "../cross-member-write/types";

const day = (offsetDays: number) => new Date(Date.now() + offsetDays * 86400_000);
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

const mod: CaseModule = {
  name: "catering-booking",
  cases: (ctx: Ctx) => {
    const { U, insert, local, call, version } = ctx;
    const B = (id: string) => `/api/catering/bookings/${id}`;
    /** Relation proofs (relation-proof.ts): a GET of the case's own booking (or a child list of it) answers a party 200 and a stranger 404. */
    const customerOf = (b: string, get = B(b)) => ({ relation: "the booking's customer", get });
    const providerOf = (b: string, get = B(b)) => ({ relation: "the booking's provider", get });
    const billingCustomer = (b: string) => ({ relation: "the booking's customer, who reads its billing", get: `${B(b)}/billing` });
    /** SIBLING: U.creator is the customer of the sibling booking the attempt puts in the path. */
    // The status proves only that U.creator is a party to the sibling; `shows` proves the sibling has the SAME provider as the booking
    // carrying the amendment, which is the scenario (an amendment lookup scoped by provider instead of booking) this attempt exists for.
    const siblingCustomer = (sibling: string) => ({ relation: "the customer of the sibling booking in the path (same provider)", get: B(sibling),
      shows: { what: "a sibling booking with the same provider, U.owner", test: (b: any) => b.booking?.providerId === U.owner } });

    /** A booking of its own. Defaults: provider U.owner, customer U.customer, confirmed, 100.00 USD, event in 30 days. */
    const freshBooking = async (values: Record<string, unknown> = {}, provider = U.owner, customer = U.customer) => {
      const eventDate = (values.event_date as string | undefined) ?? dateOnly(day(30));
      const inquiry = await insert("catering_inquiries", { customer_id: customer, chef_id: provider, event_date: new Date(`${eventDate}T12:00:00Z`), message: "x", status: "accepted" });
      return (await insert("catering_bookings", { inquiry_id: inquiry.id, provider_id: provider, customer_id: customer, event_date: eventDate, event_type: "Fixture", status: "confirmed", agreed_price: "100.00", currency: "USD", ...values })).id as string;
    };
    /** THEIRS: a confirmed booking where the attacker (U.other) is the provider. */
    const theirs = () => freshBooking({}, U.other, U.creator);

    /** Seeds through the real route and fails the seed loudly if the entitled party's own call did not land. */
    const via = async (as: Who, path: string, body: unknown) => {
      const r = await call("POST", path, as, body);
      if (r.status < 200 || r.status > 201) throw new Error(`seeding POST ${path} as ${as} -> ${r.status}: ${r.text}`);
    };
    const latest = async (table: string, bookingId: string) =>
      (await local.query(`SELECT id FROM ${table} WHERE booking_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [bookingId])).rows[0].id as string;

    const propose = async (bookingId: string, as: Who, guestCount: number) => {
      await via(as, `${B(bookingId)}/amendments`, { expectedBaseAmendmentId: null, clientRequestId: randomUUID(), guestCount });
      return latest("catering_booking_amendments", bookingId);
    };
    const issue = async (bookingId: string, as: Who = "owner") => {
      await via(as, `${B(bookingId)}/billing/invoices`, { kind: "balance" });
      return latest("catering_booking_invoices", bookingId);
    };
    const receivedOn = () => dateOnly(day(-1));
    const paymentBody = (invoiceId: string, amount = "10.00") => ({ invoiceId, amount, method: "bank_transfer", receivedOn: receivedOn(), idempotencyKey: `xc-${randomUUID()}` });
    const pay = async (bookingId: string, invoiceId: string, as: Who = "owner") => {
      await via(as, `${B(bookingId)}/billing/payments`, paymentBody(invoiceId));
      return latest("catering_booking_payments", bookingId);
    };
    const chargeBody = () => ({ kind: "charge", amountCents: 500, currency: "USD", reason: "Fixture extra service", idempotencyKey: `xc-${randomUUID()}` });
    const charge = async (bookingId: string) => {
      await via("owner", `${B(bookingId)}/billing/adjustments`, chargeBody());
      return latest("catering_booking_adjustments", bookingId);
    };

    /** The booking and every child a POST in this module could write, plus both parties' catering notifications. */
    const probe = (bookingId: string) => async () => {
      const one = async (sql: string, ...params: unknown[]) => (await local.query(sql, params)).rows;
      return JSON.stringify({
        booking: await one(`SELECT * FROM catering_bookings WHERE id = $1`, bookingId),
        amendments: await one(`SELECT * FROM catering_booking_amendments WHERE booking_id = $1 ORDER BY id`, bookingId),
        revisions: await one(`SELECT * FROM catering_offer_revisions WHERE booking_id = $1 ORDER BY id`, bookingId),
        terms: await one(`SELECT * FROM catering_booking_billing WHERE booking_id = $1`, bookingId),
        invoices: await one(`SELECT * FROM catering_booking_invoices WHERE booking_id = $1 ORDER BY id`, bookingId),
        payments: await one(`SELECT * FROM catering_booking_payments WHERE booking_id = $1 ORDER BY id`, bookingId),
        adjustments: await one(`SELECT * FROM catering_booking_adjustments WHERE booking_id = $1 ORDER BY id`, bookingId),
        activity: await one(`SELECT * FROM catering_booking_activity WHERE booking_id = $1 ORDER BY id`, bookingId),
        notes: await one(`SELECT id, user_id, type, title, link_url FROM notifications WHERE user_id IN ($1, $2) AND type LIKE 'catering%' ORDER BY id`, U.owner, U.customer),
      });
    };

    return {
      // ---------------------------------------------------------------- lifecycle
      "POST /api/catering/bookings/:id/customer-confirm": { seed: async () => {
        // A provider's legacy offer (no revisions) awaiting the customer's explicit acceptance: only the customer confirms.
        const b = await freshBooking({ status: "pending_confirmation", provider_confirmed_at: day(-1) });
        return { owner: "customer", url: `${B(b)}/customer-confirm`, body: {}, probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "owner", holds: providerOf(b), status: 404, why: "the provider is a party but not the customer: the lookup is by customer_id, so no row (404 here, not 403)" },
          { as: "other", body: { customerId: U.customer, bookingId: b }, status: 400, why: "the customer's id in the body: strict schema, refused whole" },
          { as: "owner", holds: providerOf(b), body: { customerId: U.customer }, status: 400, why: "nor can the provider name the customer" },
        ] };
      } },
      "POST /api/catering/bookings/:id/cancel": { seed: async () => {
        // Either party may cancel (mayCancel + bookingActor), so the customer is not an attacker here; a stranger is.
        const b = await freshBooking();
        return { url: `${B(b)}/cancel`, body: { reason: "Fixture cancellation" }, probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "creator", holds: "none", status: 404, why: "another member with no part in this booking" },
          { as: "other", body: { reason: "x", providerId: U.owner, customerId: U.customer }, status: 400, why: "party ids in the body: strict schema" },
        ] };
      } },
      "POST /api/catering/bookings/:id/complete": { seed: async () => {
        // A confirmed booking whose event date has passed: only the provider marks it complete.
        const b = await freshBooking({ event_date: dateOnly(day(-2)) });
        return { url: `${B(b)}/complete`, body: {}, probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "customer", holds: customerOf(b), status: 404, why: "the customer is a party but not the provider: the lookup is by provider_id, so no row (404 here, not 403)" },
          { as: "customer", holds: customerOf(b), body: { providerId: U.owner }, status: 404, why: "the body is not read: an owner id in it changes nothing" },
        ] };
      } },

      // ---------------------------------------------------------------- amendments
      "POST /api/catering/bookings/:id/amendments": { seed: async () => {
        // Either party may propose; a stranger may not, and the body can name no booking or party.
        const b = await freshBooking();
        const body = { expectedBaseAmendmentId: null, clientRequestId: randomUUID(), guestCount: 42 };
        return { url: `${B(b)}/amendments`, body, probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "creator", holds: "none", body: { ...body, clientRequestId: randomUUID() }, status: 404, why: "another stranger, fresh request id" },
          { as: "other", body: { ...body, bookingId: b, providerId: U.owner }, status: 400, why: "a booking or party id in the body: strict schema" },
        ] };
      }, ownerStatus: 201 },
      "POST /api/catering/bookings/:id/amendments/:amendmentId/accept": { seed: async () => {
        // The provider proposed; only the CUSTOMER (the counterparty) accepts.
        const b = await freshBooking();
        const a = await propose(b, "owner", 60);
        const sibling = await freshBooking({}, U.owner, U.creator);
        const mine = await theirs();
        return { owner: "customer", url: `${B(b)}/amendments/${a}/accept`, body: {}, probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "owner", holds: providerOf(b, `${B(b)}/amendments`), status: 403, why: "the proposer cannot accept their own proposal (not_counterparty)" },
          { as: "other", url: `${B(mine)}/amendments/${a}/accept`, status: 404, why: "the attacker's OWN booking in the path with this amendment's id: looked up only among that booking's amendments" },
          { as: "creator", holds: siblingCustomer(sibling), url: `${B(sibling)}/amendments/${a}/accept`, status: 404, why: "SIBLING: the caller's own booking with the same provider in the path, carrying this booking's amendment: a child of a different booking is not found" },
          { as: "other", body: { userId: U.customer }, status: 400, why: "the customer's id in the body: the response body must be empty (strict)" },
        ] };
      } },
      "POST /api/catering/bookings/:id/amendments/:amendmentId/accept #the provider accepting the customer's proposal": { seed: async () => {
        const b = await freshBooking();
        const a = await propose(b, "customer", 70);
        return { url: `${B(b)}/amendments/${a}/accept`, body: {}, probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "customer", holds: customerOf(b, `${B(b)}/amendments`), status: 403, why: "the customer proposed it and cannot accept it themselves" },
        ] };
      } },
      "POST /api/catering/bookings/:id/amendments/:amendmentId/decline": { seed: async () => {
        const b = await freshBooking();
        const a = await propose(b, "owner", 61);
        const sibling = await freshBooking({}, U.owner, U.creator);
        const mine = await theirs();
        return { owner: "customer", url: `${B(b)}/amendments/${a}/decline`, body: {}, probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "owner", holds: providerOf(b, `${B(b)}/amendments`), status: 403, why: "the proposer cannot decline their own proposal (not_counterparty); withdraw is theirs" },
          { as: "other", url: `${B(mine)}/amendments/${a}/decline`, status: 404, why: "the attacker's own booking with this amendment's id" },
          { as: "creator", holds: siblingCustomer(sibling), url: `${B(sibling)}/amendments/${a}/decline`, status: 404, why: "SIBLING: the caller's own booking with the same provider, carrying a child of a different booking" },
        ] };
      } },
      "POST /api/catering/bookings/:id/amendments/:amendmentId/withdraw": { seed: async () => {
        // Only the proposer (here the provider) withdraws.
        const b = await freshBooking();
        const a = await propose(b, "owner", 62);
        const mine = await theirs();
        return { url: `${B(b)}/amendments/${a}/withdraw`, body: {}, probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "customer", holds: customerOf(b, `${B(b)}/amendments`), status: 403, why: "the counterparty cannot withdraw someone else's proposal (not_proposer)" },
          { as: "other", url: `${B(mine)}/amendments/${a}/withdraw`, status: 404, why: "the attacker's own booking with this amendment's id" },
        ] };
      } },

      // ---------------------------------------------------------------- billing: invoices (provider-only)
      "POST /api/catering/bookings/:id/billing/invoices": { seed: async () => {
        const b = await freshBooking();
        return { url: `${B(b)}/billing/invoices`, body: { kind: "balance" }, probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "customer", holds: billingCustomer(b), status: 403, why: "the customer reads billing and issues nothing" },
          { as: "customer", holds: billingCustomer(b), body: { kind: "deposit" }, status: 403, why: "nor a deposit request" },
          // 404, not 400: billing resolves the caller's role on the booking BEFORE it parses the body, so the smuggled ids are never read.
          { as: "other", body: { kind: "balance", bookingId: b, providerId: U.owner }, status: 404, why: "ids in the body: the participant check runs first and refuses the stranger" },
          { as: "customer", holds: billingCustomer(b), body: { kind: "balance", providerId: U.owner }, status: 403, why: "the provider's id in the customer's body: still the customer's role" },
        ] };
      } },
      "POST /api/catering/bookings/:id/billing/invoices/:invoiceId/void": { seed: async () => {
        const b = await freshBooking();
        const inv = await issue(b);
        const mine = await theirs();
        const row = (await local.query(`SELECT * FROM catering_booking_invoices WHERE id = $1`, [inv])).rows[0];
        return { url: `${B(b)}/billing/invoices/${inv}/void`, body: { reason: "Fixture withdrawal", ...version(row) }, probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "customer", holds: billingCustomer(b), status: 403, why: "the customer cannot withdraw a request for payment" },
          { as: "other", url: `${B(mine)}/billing/invoices/${inv}/void`, status: 404, why: "the attacker's own booking (they are its provider) with the owner's invoice id: looked up only among that booking's invoices" },
        ] };
      } },
      "POST /api/catering/bookings/:id/billing/payments": { seed: async () => {
        const b = await freshBooking();
        const inv = await issue(b);
        const mine = await theirs();
        const body = paymentBody(inv);
        return { url: `${B(b)}/billing/payments`, body, probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "customer", holds: billingCustomer(b), status: 403, why: "the customer cannot record that they paid" },
          { as: "other", url: `${B(mine)}/billing/payments`, status: 409, why: "the attacker's own booking with the owner's invoice id in the body: the invoice is not on that booking (catering_billing_state), nothing written" },
        ] };
      } },
      "POST /api/catering/bookings/:id/billing/payments/:paymentId/void": { seed: async () => {
        const b = await freshBooking();
        const p = await pay(b, await issue(b));
        const mine = await theirs();
        return { url: `${B(b)}/billing/payments/${p}/void`, body: { reason: "Recorded in error" }, probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "customer", holds: billingCustomer(b), status: 403, why: "the customer cannot take back a recorded payment" },
          { as: "other", url: `${B(mine)}/billing/payments/${p}/void`, status: 404, why: "the attacker's own booking with the owner's payment id: scoped to that booking" },
        ] };
      } },

      // ---------------------------------------------------------------- billing: adjustments (provider-only)
      "POST /api/catering/bookings/:id/billing/adjustments": { seed: async () => {
        const b = await freshBooking();
        const ownersPayment = await pay(b, await issue(b));
        // The attacker's own booking with money on it, so a refund there gets past the received-money ceiling to the payment lookup.
        const mine = await theirs();
        await pay(mine, await issue(mine, "other"), "other");
        return { url: `${B(b)}/billing/adjustments`, body: chargeBody(), probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "customer", holds: billingCustomer(b), status: 403, why: "the customer cannot charge, credit or refund" },
          { as: "customer", holds: billingCustomer(b), body: { ...chargeBody(), kind: "credit" }, status: 403, why: "in particular cannot credit themselves" },
          { as: "other", url: `${B(mine)}/billing/adjustments`, body: { kind: "refund", amountCents: 100, currency: "USD", reason: "x", paymentId: ownersPayment, idempotencyKey: `xc-${randomUUID()}` }, status: 409,
            why: "a refund on the attacker's own booking naming the owner's payment: payment_not_found, nothing written" },
          { as: "other", body: { ...chargeBody(), bookingId: b }, status: 404, why: "a booking id in the body: the participant check runs before the body is parsed" },
        ] };
      }, ownerStatus: 201 },
      "POST /api/catering/bookings/:id/billing/adjustments/:entryId/reverse": { seed: async () => {
        const b = await freshBooking();
        const e = await charge(b);
        const mine = await theirs();
        return { url: `${B(b)}/billing/adjustments/${e}/reverse`, body: { reason: "Entered in error" }, probe: probe(b), attempts: [
          { as: "other", status: 404, why: "a stranger" },
          { as: "customer", holds: billingCustomer(b), status: 403, why: "the customer cannot reverse a charge to lower what they owe" },
          { as: "other", url: `${B(mine)}/billing/adjustments/${e}/reverse`, status: 404, why: "the attacker's own booking with the owner's entry id: scoped to that booking" },
        ] };
      } },
    };
  },
  notSwept: {
    "POST /api/catering/bookings/:id/billing/invoices/:invoiceId/pay": "needs Square: the entitled customer's call creates a hosted checkout under the provider's "
      + "connected Square account (services/catering-square-payments.ts createPayment -> connections.getReadyConnectedCredentials and checkout.createPaymentLink), "
      + "and with Square not configured offline (cateringSquarePaymentsEnabled false) the route answers 503 to EVERY caller before it reads the booking, so no "
      + "control can change the probe. Its guards (not_found for a non-party, forbidden for the provider, an invoice of another booking not_found before any "
      + "Square call) are in createPayment lines 221-229",
  },
};
export default mod;
