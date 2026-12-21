/**
 * Drinks checkout PAST the Square gate: collections, bundles and creator memberships, from the click to the entitlement.
 *
 * Why this exists. Every other suite that reaches these routes runs with Square unconfigured, so all three `create-checkout` routes
 * answer 503 before they read anything (write-path-sweep pins them at 503; cross-member-create names them in notSwept for that reason).
 * The code after the gate -- who may START a checkout, what price is sent to Square, and what a completed payment grants to whom -- had
 * never run in a test. Here it runs end to end: the real app, the real `square` SDK, real SQL on the production-shaped database, and
 * Square replaced by the local fake (test-support/fake-square.ts). No network: every request bound for Square's sandbox host is sent to
 * the fake instead, and a request bound for any other Square host fails the suite.
 *
 * What each test proves, in the order a customer meets it:
 *  Q1  a stranger cannot start a checkout for a PRIVATE collection or bundle: 403, no checkout session row, and NOTHING sent to Square;
 *      a promo code that belongs to another collection is refused opaquely, also before Square. The owner's own checkout of their
 *      collection is "already owned" and sends nothing.
 *  Q2  the price Square is asked to charge is the STORED price (collection, bundle, membership plan), not anything in the body, and the
 *      session records the same amount for the same caller.
 *  Q3  paying the full amount grants the buyer, and only the buyer; paying less than the stored amount grants nothing.
 *  Q4  ONE membership payment buys ONE period. A completed checkout session is spent: once the membership it bought has run out, looking
 *      at the creator's page again (which polls the status route with the latest session) must not grant a fresh period.
 *      Before the fix, `verifyMembershipCheckoutSession` re-read the old, still-COMPLETED Square order on every poll of an expired member
 *      and called `grantCreatorMembership` again, so one payment renewed forever -- and a cancelled membership came back as active.
 *  Q5  a membership checkout cannot be started for a creator's INACTIVE plan, nor by the creator for themselves, and neither reaches Square.
 *  Q6-Q16 gifts, refunds in Square's wire shape, webhook retries, stale holders: see each test's own comment.
 *  Q17-Q21 one purchase row per buyer and item is shared by every sale of it: an owned buyer's unpaid checkout is not recorded as paid;
 *      a refunded buyer can buy again; a refund of one sale keeps what another completed sale (or a claimed gift) paid for; an unpaid
 *      session the old owned branch marked completed is not a sale.
 *  Q22 a promo code is counted once per sale, on its first grant, whatever re-runs that grant or however the grants interleave.
 *  Q23 Q16's holder-token rule on every other branch of both webhook reconcilers.
 *  Q24 a verified mismatch permanently revokes that checkout across webhooks and polling.
 *  Q25 a creator membership is credited by Square's webhook, not only by the member's own poll, on Square's word and never the body's;
 *      a failed delivery is credited on retry (Q25b); a payment refunded before it was credited is never granted (Q25c); a membership
 *      refunded after it was credited ends now, on Square's word, and only the refunded period (Q25d to Q25d4), including while the grant is in flight (Q25d5); an unreadable payment grants nothing and is retried (Q25e); a poll
 *      that read Square before the webhook granted does not un-spend the session (Q25f).
 *  Q26 a membership payment made while the member is already active (two tabs) stacks its period after the current end, on the webhook
 *      and on the poll; a refund of one of two stacked periods takes back only that period, once (Q26b); two grants racing for a member
 *      with no row yet both count (Q26c); and a sale is dated by the app's clock, so a database clock behind it cannot hide a refund (Q26d).
 *      Two deliveries granting ONE payment at once give one period (Q26e); a grant that read the clock before another started the run
 *      still has its period taken back on refund (Q26f).
 *
 * Real HTTP, the real app, real SQL, on the production-shaped database (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { testAuthHeader } from "../test-support/auth-test-env";
import { startFakeSquare } from "../test-support/fake-square";
import { allowSandboxCommerce } from "../test-support/sandbox-commerce-allowlist";
import { createHmac } from "node:crypto";

const PG_URL = process.env.CS_TEST_PG_URL;
const SANDBOX_ORIGIN = "https://connect.squareupsandbox.com";

if (!PG_URL) {
  test("drinks checkout past the Square gate (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const fake = await startFakeSquare();
  // Square is configured for this process, Sandbox only, before anything reads the configuration (squareConfig is read at import).
  process.env.SQUARE_ENV = "sandbox";
  process.env.SQUARE_ACCESS_TOKEN = "drinks-checkout-test-token";
  process.env.SQUARE_LOCATION_ID = "LOC_1";
  process.env.SQUARE_CURRENCY = "USD";
  process.env.APP_BASE_URL = "https://chefsire.test";
  process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = "drinks-checkout-test-webhook-key";
  const realFetch = globalThis.fetch;
  const strayRequests: string[] = [];
  // The SDK resolves the global fetch on every call, so this is where its Sandbox requests are turned towards the fake.
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(SANDBOX_ORIGIN)) return realFetch(fake.baseUrl + url.slice(SANDBOX_ORIGIN.length), init);
    if (/squareup/i.test(url)) {
      strayRequests.push(url);
      throw new Error(`a request left for a real Square host: ${url}`);
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "xcheckout");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@xcheckout.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const insert = makeInsert(local);

  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tag = randomUUID().slice(0, 8);
  const U = { creator: `xq-creator-${tag}`, buyer: `xq-buyer-${tag}`, stranger: `xq-stranger-${tag}` } as const;
  // Every member here who starts a checkout is a named sandbox tester, as an operator would list them. The gate's refusal of an
  // unlisted member is new-commerce-gate.postgres.test.ts's job, not this suite's.
  allowSandboxCommerce("drinks", ...Object.values(U));
  type Who = keyof typeof U;

  async function call(method: string, path: string, as: Who, body?: unknown) {
    const res = await realFetch(base() + path, {
      method, redirect: "manual", signal: AbortSignal.timeout(20_000),
      headers: { ...testAuthHeader(U[as]), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text: text.slice(0, 300) };
  }
  const one = async (sql: string, ...params: unknown[]) => (await local.query(sql, params)).rows[0] ?? null;
  const count = async (sql: string, ...params: unknown[]) => Number((await one(sql, ...params)).n);
  const linkCreates = () => fake.requests.filter((r) => r.method === "POST" && r.path === "/v2/online-checkout/payment-links");
  const lastLinkRequest = () => JSON.parse(linkCreates().at(-1)!.body);

  const t = () => randomUUID().slice(0, 8);
  /** A webhook exactly as Square delivers one: raw snake_case JSON, signed over notification URL + body with the subscription key. */
  const WEBHOOK_PATH = "/api/drinks/collections/payments/square/webhook";
  const webhook = (payload: unknown) => {
    const body = JSON.stringify(payload);
    const signature = createHmac("sha256", process.env.SQUARE_WEBHOOK_SIGNATURE_KEY!).update(`${process.env.APP_BASE_URL}${WEBHOOK_PATH}${body}`).digest("base64");
    return realFetch(base() + WEBHOOK_PATH, { method: "POST", headers: { "content-type": "application/json", "x-square-hmacsha256-signature": signature }, body })
      .then(async (r) => ({ status: r.status, text: (await r.text()).slice(0, 300) }));
  };
  const waitingOnLocks = async (n: number) => {
    let waiting = 0;
    for (let i = 0; i < 400 && waiting < n; i += 1) {
      waiting = Number((await local.query(`SELECT count(*) n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows[0].n);
      if (waiting < n) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return waiting;
  };
  const collection = async (by: string, extra: Record<string, unknown> = {}) =>
    (await insert("drink_collections", { user_id: by, name: `Collection ${t()}`, is_public: true, is_premium: true, access_type: "premium_purchase", price_cents: 700, ...extra })).id as string;
  const bundle = async (by: string, extra: Record<string, unknown> = {}) => {
    const id = (await insert("drink_bundles", { user_id: by, slug: `bundle-${t()}`, name: `Bundle ${t()}`, is_public: true, is_premium: true, price_cents: 1500, ...extra })).id as string;
    await insert("drink_bundle_items", { bundle_id: id, collection_id: await collection(by) });
    return id;
  };

  const legacy = {} as { collection: string; paid: string; unpaid: string };
  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const id of Object.values(U)) await insert("users", { id, username: id, email: `${id}@test.invalid`, display_name: `Display of ${id}` });
    // Production has the ledger's old one-sale-per-membership unique index (created by the runtime schema since 2026-03). Put it back
    // here, so Q4's paid renewal proves the app's own schema upkeep removes it, not merely that a fresh database never had it.
    await local.query(`CREATE UNIQUE INDEX IF NOT EXISTS creator_membership_sales_ledger_membership_idx ON creator_membership_sales_ledger(membership_id) WHERE membership_id IS NOT NULL`);
    // The same for the collection ledger's old one-sale-per-purchase unique index (Q18): production has it, so the app must remove it.
    await local.query(`CREATE UNIQUE INDEX IF NOT EXISTS drink_collection_sales_ledger_purchase_idx ON drink_collection_sales_ledger(purchase_id) WHERE purchase_id IS NOT NULL`);
    // Q20's legacy rows, written BEFORE the first request so the startup ledger backfill (once per process) reads them: a paid,
    // completed session and an UNPAID session the pre-#1665 "already owned" branch marked completed, both for one purchase.
    legacy.collection = await collection(U.creator, { price_cents: 700 });
    await insert("drink_collection_purchases", { user_id: U.buyer, collection_id: legacy.collection, status: "completed" });
    for (const [key, paymentId] of [["paid", `PAY_LEGACY_${tag}`], ["unpaid", null]] as const) {
      legacy[key] = (await insert("drink_collection_checkout_sessions", {
        user_id: U.buyer, collection_id: legacy.collection, status: "completed", amount_cents: 700, square_payment_id: paymentId,
        square_order_id: `ORDER_LEGACY_${key}_${tag}`, provider_reference_id: `drink_collection_checkout:legacy-${key}-${tag}`, verified_at: new Date(),
      })).id as string;
    }
  });

  test.after(async () => {
    globalThis.fetch = realFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
    await fake.close();
    assert.deepEqual(strayRequests, [], "a request was aimed at a real Square host");
  });

  test("Q1 a stranger cannot start a checkout for a private collection or bundle, nor through another collection's promo, and none of it reaches Square", async () => {
    const privateCollection = await collection(U.creator, { is_public: false });
    const privateBundle = await bundle(U.creator, { is_public: false });
    const publicCollection = await collection(U.creator);
    const elsewhere = await collection(U.creator);
    await insert("drink_collection_promotions", { creator_user_id: U.creator, collection_id: elsewhere, code: "ELSEWHERE10", discount_type: "percent", discount_value: 10, is_active: true });
    const before = linkCreates().length;

    const c = await call("POST", `/api/drinks/collections/${privateCollection}/create-checkout`, "stranger", {});
    assert.equal(c.status, 403, c.text);
    const b = await call("POST", `/api/drinks/bundles/${privateBundle}/create-checkout`, "stranger", {});
    assert.equal(b.status, 403, b.text);
    const promo = await call("POST", `/api/drinks/collections/${publicCollection}/create-checkout`, "stranger", { promoCode: "ELSEWHERE10" });
    assert.equal(promo.status, 404, promo.text);
    assert.equal(promo.json?.error, "Promotion code not found for this collection.");
    const own = await call("POST", `/api/drinks/collections/${privateCollection}/create-checkout`, "creator", {});
    assert.equal(own.status, 200, own.text);
    assert.equal(own.json?.alreadyOwned, true);

    assert.equal(linkCreates().length, before, "a refused or already-owned checkout sent a payment-link request to Square");
    assert.equal(await count(`SELECT count(*) n FROM drink_collection_checkout_sessions WHERE collection_id = ANY($1)`, [privateCollection, publicCollection]), 0);
    assert.equal(await count(`SELECT count(*) n FROM drink_bundle_checkout_sessions WHERE bundle_id = $1`, privateBundle), 0);

    // The control: the same stranger on the public collection, with no promo, does reach Square -- so the refusals above are refusals.
    const ok = await call("POST", `/api/drinks/collections/${publicCollection}/create-checkout`, "stranger", {});
    assert.equal(ok.status, 201, ok.text);
    assert.equal(linkCreates().length, before + 1);
  });

  test("Q2 Square is asked for the stored price, whatever the body says, and the session records the same caller and amount", async () => {
    const col = await collection(U.creator, { price_cents: 700 });
    const smuggled = { amountCents: 1, priceCents: 1, price: 1, userId: U.stranger };
    const c = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", smuggled);
    // The body schema is not strict, so these keys are stripped rather than refused: the checkout goes ahead, at the stored price.
    assert.equal(c.status, 201, c.text);
    const sent = lastLinkRequest();
    assert.equal(Number(sent.order.line_items[0].base_price_money.amount), 700);
    assert.equal(sent.order.metadata.userId, U.buyer);
    const session = await one(`SELECT * FROM drink_collection_checkout_sessions WHERE id = $1`, c.json.checkoutSessionId);
    assert.equal(session.user_id, U.buyer);
    assert.equal(session.amount_cents, 700);
    assert.equal(session.square_order_id, c.json.squareOrderId);

    const bun = await bundle(U.creator, { price_cents: 1500 });
    const b = await call("POST", `/api/drinks/bundles/${bun}/create-checkout`, "buyer", {});
    assert.equal(b.status, 201, b.text);
    assert.equal(Number(lastLinkRequest().order.line_items[0].base_price_money.amount), 1500);
    assert.equal((await one(`SELECT amount_cents FROM drink_bundle_checkout_sessions WHERE id = $1`, b.json.checkoutSessionId)).amount_cents, 1500);

    await insert("creator_membership_plans", { creator_user_id: U.creator, slug: `plan-${t()}`, name: "Bar Club", price_cents: 900, billing_interval: "monthly", is_active: true });
    const m = await call("POST", `/api/drinks/creators/${U.creator}/membership/create-checkout`, "buyer", {});
    assert.equal(m.status, 201, m.text);
    assert.equal(Number(lastLinkRequest().quick_pay.price_money.amount), 900);
    assert.equal(m.json.amountCents, 900);
    await local.query(`DELETE FROM creator_membership_checkout_sessions WHERE user_id = $1`, [U.buyer]);
    await local.query(`DELETE FROM creator_membership_plans WHERE creator_user_id = $1`, [U.creator]);
  });

  test("Q3 paying in full grants the buyer and nobody else; paying less grants nothing", async () => {
    const col = await collection(U.creator, { price_cents: 700 });
    const short = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", {});
    assert.equal(short.status, 201, short.text);
    fake.payOrder(short.json.squareOrderId, { amount_money: { amount: 100, currency: "USD" }, total_money: { amount: 100, currency: "USD" } });
    const underpaid = await call("GET", `/api/drinks/collections/checkout-sessions/${short.json.checkoutSessionId}/status`, "buyer");
    assert.equal(underpaid.status, 200, underpaid.text);
    assert.notEqual(underpaid.json.status, "completed");
    assert.equal(await count(`SELECT count(*) n FROM drink_collection_purchases WHERE collection_id = $1`, col), 0, "an underpaid order granted the collection");

    // The stranger cannot even look at the buyer's session, let alone complete it.
    const peek = await call("GET", `/api/drinks/collections/checkout-sessions/${short.json.checkoutSessionId}/status`, "stranger");
    assert.equal(peek.status, 404, peek.text);

    const col2 = await collection(U.creator, { price_cents: 700 });
    const full = await call("POST", `/api/drinks/collections/${col2}/create-checkout`, "buyer", {});
    assert.equal(full.status, 201, full.text);
    fake.payOrder(full.json.squareOrderId);
    const paid = await call("GET", `/api/drinks/collections/checkout-sessions/${full.json.checkoutSessionId}/status`, "buyer");
    assert.equal(paid.json?.status, "completed", paid.text);
    const owners = (await local.query(`SELECT user_id FROM drink_collection_purchases WHERE collection_id = $1 AND status = 'completed'`, [col2])).rows.map((r) => r.user_id);
    assert.deepEqual(owners, [U.buyer]);

    const bun = await bundle(U.creator, { price_cents: 1500 });
    const b = await call("POST", `/api/drinks/bundles/${bun}/create-checkout`, "buyer", {});
    assert.equal(b.status, 201, b.text);
    fake.payOrder(b.json.squareOrderId);
    const bpaid = await call("GET", `/api/drinks/bundles/checkout-sessions/${b.json.checkoutSessionId}/status`, "buyer");
    assert.equal(bpaid.json?.status, "completed", bpaid.text);
    assert.deepEqual((await local.query(`SELECT user_id FROM drink_bundle_purchases WHERE bundle_id = $1`, [bun])).rows.map((r) => r.user_id), [U.buyer]);
  });

  test("Q4 one membership payment buys one period: once it runs out, viewing the creator's page again does not renew it", async () => {
    const creator = `xq-creator-m-${t()}`;
    await insert("users", { id: creator, username: creator, email: `${creator}@test.invalid`, display_name: "Membership creator" });
    await insert("creator_membership_plans", { creator_user_id: creator, slug: `plan-${t()}`, name: "Bar Club", price_cents: 900, billing_interval: "monthly", is_active: true });
    const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    assert.equal(start.status, 201, start.text);
    const session = await one(`SELECT * FROM creator_membership_checkout_sessions WHERE id = $1`, start.json.checkoutSessionId);
    fake.payOrder(session.square_order_id);

    const first = await call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${session.id}`, "buyer");
    assert.equal(first.status, 200, first.text);
    assert.equal(first.json.checkout?.status, "completed", first.text);
    const granted = await one(`SELECT * FROM creator_memberships WHERE user_id = $1 AND creator_user_id = $2`, U.buyer, creator);
    assert.equal(granted?.status, "active", "the paid checkout did not grant a membership");
    assert.ok(new Date(granted.ends_at).getTime() > Date.now() + 25 * 86400_000, "a monthly membership should run about a month");

    // The period runs out (and the member had cancelled). Nothing has been paid since.
    await local.query(`UPDATE creator_memberships SET status = 'canceled', canceled_at = NOW() - interval '40 days', ends_at = NOW() - interval '1 day' WHERE id = $1`, [granted.id]);
    const ordersReadBefore = fake.requests.filter((r) => r.path.startsWith("/v2/orders/")).length;

    // The creator page polls the status route on every visit: with the session in the URL, and without it (the latest session).
    for (const suffix of [`?checkoutSessionId=${session.id}`, ""]) {
      const again = await call("GET", `/api/drinks/creators/${creator}/membership/status${suffix}`, "buyer");
      assert.equal(again.status, 200, again.text);
      const now = await one(`SELECT * FROM creator_memberships WHERE id = $1`, granted.id);
      assert.equal(now.status, "canceled", `polling${suffix ? " with the session" : ""} after the period ended re-activated the membership`);
      assert.ok(new Date(now.ends_at).getTime() < Date.now(), `polling${suffix ? " with the session" : ""} after the period ended granted a new period without a payment`);
      assert.notEqual(again.json.membership?.status, "active", again.text);
      assert.equal(again.json.checkout?.status, "completed", "the spent session still reads as the completed checkout it was");
    }
    assert.equal(await count(`SELECT count(*) n FROM creator_membership_sales_ledger WHERE checkout_session_id = $1`, session.id), 1);
    assert.equal(fake.requests.filter((r) => r.path.startsWith("/v2/orders/")).length, ordersReadBefore, "a spent session was re-verified against Square");

    // The control: a NEW checkout, paid, does renew -- so "not renewed" above is the rule, not a broken grant.
    const renew = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    assert.equal(renew.status, 201, renew.text);
    fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, renew.json.checkoutSessionId)).square_order_id);
    const renewed = await call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${renew.json.checkoutSessionId}`, "buyer");
    assert.equal(renewed.json.membership?.status, "active", renewed.text);
    assert.equal(await count(`SELECT count(*) n FROM creator_membership_sales_ledger WHERE user_id = $1 AND creator_user_id = $2`, U.buyer, creator), 2);
  });

  test("Q4b a membership checkout that has not been paid stays pending and grants nothing, however often it is polled", async () => {
    const creator = `xq-creator-p-${t()}`;
    await insert("users", { id: creator, username: creator, email: `${creator}@test.invalid`, display_name: "Pending creator" });
    await insert("creator_membership_plans", { creator_user_id: creator, slug: `plan-${t()}`, name: "Bar Club", price_cents: 900, billing_interval: "monthly", is_active: true });
    const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    assert.equal(start.status, 201, start.text);
    for (let i = 0; i < 2; i += 1) {
      const poll = await call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${start.json.checkoutSessionId}`, "buyer");
      assert.equal(poll.json.checkout?.status, "pending", poll.text);
    }
    assert.equal(await count(`SELECT count(*) n FROM creator_memberships WHERE user_id = $1 AND creator_user_id = $2`, U.buyer, creator), 0);
    // Paying it afterwards still completes it: a pending session is not spent.
    const session = await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, start.json.checkoutSessionId);
    fake.payOrder(session.square_order_id);
    const paid = await call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${start.json.checkoutSessionId}`, "buyer");
    assert.equal(paid.json.membership?.status, "active", paid.text);
  });

  test("Q4c a second checkout left unpaid while the member is active is not marked spent, so paying it later is still credited", async () => {
    // The walk-around beside Q4's rule: if "already a member" marked an UNPAID session completed, Q4 would then treat it as spent.
    const creator = `xq-creator-d-${t()}`;
    await insert("users", { id: creator, username: creator, email: `${creator}@test.invalid`, display_name: "Double creator" });
    await insert("creator_membership_plans", { creator_user_id: creator, slug: `plan-${t()}`, name: "Bar Club", price_cents: 900, billing_interval: "monthly", is_active: true });
    const unpaid = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    const paid = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    assert.equal(unpaid.status, 201, unpaid.text);
    assert.equal(paid.status, 201, paid.text);
    fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, paid.json.checkoutSessionId)).square_order_id);
    const granted = await call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${paid.json.checkoutSessionId}`, "buyer");
    assert.equal(granted.json.membership?.status, "active", granted.text);

    const whileActive = await call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${unpaid.json.checkoutSessionId}`, "buyer");
    assert.equal(whileActive.json.checkout?.status, "completed", "an active member's checkout reads as done");
    assert.equal((await one(`SELECT status FROM creator_membership_checkout_sessions WHERE id = $1`, unpaid.json.checkoutSessionId)).status, "pending",
      "an unpaid session was recorded as completed because the member was active through another one");

    await local.query(`UPDATE creator_memberships SET ends_at = NOW() - interval '1 day' WHERE user_id = $1 AND creator_user_id = $2`, [U.buyer, creator]);
    fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, unpaid.json.checkoutSessionId)).square_order_id);
    const late = await call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${unpaid.json.checkoutSessionId}`, "buyer");
    assert.equal(late.json.membership?.status, "active", `a payment on the second link was not credited: ${late.text}`);
    assert.equal(await count(`SELECT count(*) n FROM creator_membership_sales_ledger WHERE user_id = $1 AND creator_user_id = $2`, U.buyer, creator), 2);
  });

  test("Q4d a legacy session marked completed without a sale (the old 'already a member' write) is still credited when its payment lands", async () => {
    // Codex P1 on #1643: before this change the "already a member" branch wrote status 'completed' on sessions nobody had paid. Such
    // rows are in production now. "Spent" must mean a recorded sale, or a payment that later lands on one of those links is stranded.
    const creator = `xq-creator-l-${t()}`;
    await insert("users", { id: creator, username: creator, email: `${creator}@test.invalid`, display_name: "Legacy creator" });
    await insert("creator_membership_plans", { creator_user_id: creator, slug: `plan-${t()}`, name: "Bar Club", price_cents: 900, billing_interval: "monthly", is_active: true });
    const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    assert.equal(start.status, 201, start.text);
    // The shape the old code left: completed and verified, no ledger row, no membership.
    await local.query(`UPDATE creator_membership_checkout_sessions SET status = 'completed', verified_at = NOW() WHERE id = $1`, [start.json.checkoutSessionId]);
    assert.equal(await count(`SELECT count(*) n FROM creator_membership_sales_ledger WHERE checkout_session_id = $1`, start.json.checkoutSessionId), 0);

    const unpaid = await call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${start.json.checkoutSessionId}`, "buyer");
    assert.equal(unpaid.status, 200, unpaid.text);
    assert.equal(await count(`SELECT count(*) n FROM creator_memberships WHERE user_id = $1 AND creator_user_id = $2`, U.buyer, creator), 0,
      "an unpaid legacy session granted a membership");

    fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, start.json.checkoutSessionId)).square_order_id);
    const paid = await call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${start.json.checkoutSessionId}`, "buyer");
    assert.equal(paid.json.membership?.status, "active", `the payment on a legacy completed-without-sale session was stranded: ${paid.text}`);
    assert.equal(await count(`SELECT count(*) n FROM creator_membership_sales_ledger WHERE checkout_session_id = $1`, start.json.checkoutSessionId), 1);
  });

  test("Q6 a paid gift is claimed by exactly one account, even when two claim it at once", async () => {
    const third = `xq-third-${t()}`;
    await insert("users", { id: third, username: third, email: `${third}@test.invalid`, display_name: "Third" });
    const col = await collection(U.creator, { price_cents: 700 });
    const start = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", { purchaseType: "gift" });
    assert.equal(start.status, 201, start.text);
    fake.payOrder(start.json.squareOrderId);
    const paid = await call("GET", `/api/drinks/collections/checkout-sessions/${start.json.checkoutSessionId}/status`, "buyer");
    assert.equal(paid.json?.status, "completed", paid.text);
    const code = paid.json?.gift?.giftCode as string;
    assert.ok(code, `no gift code after payment: ${paid.text}`);
    assert.equal(await count(`SELECT count(*) n FROM drink_collection_purchases WHERE collection_id = $1`, col), 0, "a gift purchase granted the purchaser");

    const claim = (id: string) => realFetch(`${base()}/api/drinks/gifts/${encodeURIComponent(code)}/claim`, { method: "POST", headers: testAuthHeader(id) })
      .then(async (r) => ({ status: r.status, text: (await r.text()).slice(0, 200) }));
    // Make the interleaving certain rather than likely: hold the gift row, start both claims, wait until BOTH are blocked inside the
    // database, then let go. A claim that decides before taking the row's lock has then provably decided on a stale read. (A plain
    // Promise.all reproduced the defect 3 of 3 times on the old code but bit only 1 time in 3 under weaker mutations of the fix.)
    const holder = await local.connect();
    let results: Array<{ status: number; text: string }>;
    try {
      await holder.query("BEGIN");
      await holder.query(`SELECT id FROM drink_gifts WHERE gift_code = $1 FOR UPDATE`, [code]);
      const racing = Promise.all([claim(U.stranger), claim(third)]);
      let waiting = 0;
      for (let i = 0; i < 400 && waiting < 2; i += 1) {
        waiting = Number((await local.query(`SELECT count(*) n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows[0].n);
        if (waiting < 2) await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.equal(waiting, 2, "both claims should be waiting inside the database before the gift row is released");
      await holder.query("COMMIT");
      results = await racing;
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409], JSON.stringify(results));
    const holders = (await local.query(`SELECT user_id FROM drink_collection_purchases WHERE collection_id = $1 AND status = 'completed'`, [col])).rows.map((r) => r.user_id);
    assert.equal(holders.length, 1, `one gift was redeemed by ${holders.length} accounts: ${JSON.stringify(results)}`);
    const recipient = (await one(`SELECT recipient_user_id FROM drink_gifts WHERE gift_code = $1`, code)).recipient_user_id;
    assert.deepEqual(holders, [recipient]);
  });

  test("Q7 a revocation that meets a gift claim revokes the claimant: claim and revocation take the gift lock in one order", async () => {
    // Codex P2 on #1645. The revocation path read the gift's recipient WITHOUT a lock and locked the purchase before the gift, while a
    // claim locks the gift first. Two consequences: the two can deadlock, and a revocation that read "no recipient yet" just before a
    // claim committed revoked nobody while the claimant kept the collection. Both paths now take the gift row first.
    const claimant = `xq-claimant-${t()}`;
    await insert("users", { id: claimant, username: claimant, email: `${claimant}@test.invalid`, display_name: "Claimant" });
    const col = await collection(U.creator, { price_cents: 700 });
    const start = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", { purchaseType: "gift" });
    assert.equal(start.status, 201, start.text);
    const payment = fake.payOrder(start.json.squareOrderId);
    const paid = await call("GET", `/api/drinks/collections/checkout-sessions/${start.json.checkoutSessionId}/status`, "buyer");
    const code = paid.json?.gift?.giftCode as string;
    assert.ok(code, paid.text);

    const holder = await local.connect();
    let claimed: { status: number; text: string };
    let revoked: { status: number; text: string };
    try {
      await holder.query("BEGIN");
      await holder.query(`SELECT id FROM drink_gifts WHERE gift_code = $1 FOR UPDATE`, [code]);
      // The claim queues on the gift row first, then the revocation: a real payment.updated event, as Square sends it.
      const claim = realFetch(`${base()}/api/drinks/gifts/${encodeURIComponent(code)}/claim`, { method: "POST", headers: testAuthHeader(claimant) })
        .then(async (r) => ({ status: r.status, text: (await r.text()).slice(0, 300) }));
      assert.equal(await waitingOnLocks(1), 1, "the claim should be waiting on the gift row");
      const revoke = webhook({
        merchant_id: "MERCHANT_1", type: "payment.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
        data: { type: "payment", id: payment.id, object: { payment: { id: payment.id, order_id: start.json.squareOrderId, status: "FAILED", amount_money: { amount: 700, currency: "USD" } } } },
      });
      assert.equal(await waitingOnLocks(2), 2, "the revocation should be waiting behind the claim");
      await holder.query("COMMIT");
      [claimed, revoked] = await Promise.all([claim, revoke]);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
    assert.equal(claimed.status, 200, claimed.text);
    assert.equal(revoked.status, 200, revoked.text);
    assert.equal((await one(`SELECT status FROM drink_gifts WHERE gift_code = $1`, code)).status, "revoked");
    const holders = (await local.query(`SELECT user_id FROM drink_collection_purchases WHERE collection_id = $1 AND status = 'completed'`, [col])).rows;
    assert.deepEqual(holders, [], `the gift was revoked but its claimant kept the collection: ${JSON.stringify(holders)}`);
  });

  test("Q8 a refund Square reports, in Square's own shape, takes the access away: collection and bundle", async () => {
    // Square sends webhook bodies in snake_case (refund.payment_id, refund.order_id). The handler read camelCase from the raw body, so a
    // refund event matched no session, was recorded as ignored, and the refunded buyer kept the collection.
    const col = await collection(U.creator, { price_cents: 700 });
    const c = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", {});
    const cPay = fake.payOrder(c.json.squareOrderId);
    assert.equal((await call("GET", `/api/drinks/collections/checkout-sessions/${c.json.checkoutSessionId}/status`, "buyer")).json?.status, "completed");
    const bun = await bundle(U.creator, { price_cents: 1500 });
    const b = await call("POST", `/api/drinks/bundles/${bun}/create-checkout`, "buyer", {});
    const bPay = fake.payOrder(b.json.squareOrderId);
    assert.equal((await call("GET", `/api/drinks/bundles/checkout-sessions/${b.json.checkoutSessionId}/status`, "buyer")).json?.status, "completed");
    assert.equal(await count(`SELECT count(*) n FROM drink_collection_purchases WHERE collection_id = $1 AND user_id = $2 AND status = 'completed'`, col, U.buyer), 1);
    assert.equal(await count(`SELECT count(*) n FROM drink_bundle_purchases WHERE bundle_id = $1 AND user_id = $2 AND status = 'completed'`, bun, U.buyer), 1);

    const refund = (pay: { id: string; order_id?: string }, amount: number) => ({
      merchant_id: "MERCHANT_1", type: "refund.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
      data: { type: "refund", id: `REFUND_${t()}`, object: { refund: {
        id: `REFUND_${t()}`, status: "COMPLETED", payment_id: pay.id, order_id: pay.order_id, location_id: "LOC_1",
        amount_money: { amount, currency: "USD" }, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      } } },
    });
    const rc = await webhook(refund(cPay, 700));
    assert.equal(rc.status, 200, rc.text);
    const rb = await webhook(refund(bPay, 1500));
    assert.equal(rb.status, 200, rb.text);
    assert.equal((await one(`SELECT status FROM drink_collection_purchases WHERE collection_id = $1 AND user_id = $2`, col, U.buyer)).status, "refunded",
      `a refunded collection purchase kept its access: ${rc.text}`);
    assert.equal((await one(`SELECT status FROM drink_bundle_purchases WHERE bundle_id = $1 AND user_id = $2`, bun, U.buyer)).status, "refunded",
      `a refunded bundle purchase kept its access: ${rb.text}`);
  });

  test("Q9 a refund stays a refund when Square's payment.updated for the same payment arrives after it", async () => {
    // A refund makes Square send refund.* AND payment.updated; the payment's status stays COMPLETED and gains refunded_money, and the
    // two are not delivered in a guaranteed order. The second must not grant the refunded purchase back.
    const col = await collection(U.creator, { price_cents: 700 });
    const c = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", {});
    const pay = fake.payOrder(c.json.squareOrderId);
    assert.equal((await call("GET", `/api/drinks/collections/checkout-sessions/${c.json.checkoutSessionId}/status`, "buyer")).json?.status, "completed");
    const now = () => new Date().toISOString();
    const r = await webhook({ merchant_id: "MERCHANT_1", type: "refund.updated", event_id: `evt-${t()}`, created_at: now(),
      data: { type: "refund", id: `REFUND_${t()}`, object: { refund: { id: `REFUND_${t()}`, status: "COMPLETED", payment_id: pay.id, order_id: pay.order_id, amount_money: { amount: 700, currency: "USD" } } } } });
    assert.equal(r.status, 200, r.text);
    assert.equal((await one(`SELECT status FROM drink_collection_purchases WHERE collection_id = $1 AND user_id = $2`, col, U.buyer)).status, "refunded");

    const p = await webhook({ merchant_id: "MERCHANT_1", type: "payment.updated", event_id: `evt-${t()}`, created_at: now(),
      data: { type: "payment", id: pay.id, object: { payment: { id: pay.id, order_id: pay.order_id, status: "COMPLETED", location_id: "LOC_1",
        amount_money: { amount: 700, currency: "USD" }, total_money: { amount: 700, currency: "USD" }, refunded_money: { amount: 700, currency: "USD" }, refund_ids: ["R1"] } } } });
    assert.equal(p.status, 200, p.text);
    assert.equal((await one(`SELECT status FROM drink_collection_purchases WHERE collection_id = $1 AND user_id = $2`, col, U.buyer)).status, "refunded",
      `a refunded purchase was granted back by the payment.updated that follows a refund: ${p.text}`);

    // The bundle reconciler has its own copy of the same branch.
    const bun = await bundle(U.creator, { price_cents: 1500 });
    const b = await call("POST", `/api/drinks/bundles/${bun}/create-checkout`, "buyer", {});
    const bpay = fake.payOrder(b.json.squareOrderId);
    assert.equal((await call("GET", `/api/drinks/bundles/checkout-sessions/${b.json.checkoutSessionId}/status`, "buyer")).json?.status, "completed");
    assert.equal((await webhook({ merchant_id: "MERCHANT_1", type: "refund.updated", event_id: `evt-${t()}`, created_at: now(),
      data: { type: "refund", id: `REFUND_${t()}`, object: { refund: { id: `REFUND_${t()}`, status: "COMPLETED", payment_id: bpay.id, order_id: bpay.order_id, amount_money: { amount: 1500, currency: "USD" } } } } })).status, 200);
    const bp = await webhook({ merchant_id: "MERCHANT_1", type: "payment.updated", event_id: `evt-${t()}`, created_at: now(),
      data: { type: "payment", id: bpay.id, object: { payment: { id: bpay.id, order_id: bpay.order_id, status: "COMPLETED", location_id: "LOC_1",
        amount_money: { amount: 1500, currency: "USD" }, total_money: { amount: 1500, currency: "USD" }, refunded_money: { amount: 1500, currency: "USD" } } } } });
    assert.equal(bp.status, 200, bp.text);
    assert.equal((await one(`SELECT status FROM drink_bundle_purchases WHERE bundle_id = $1 AND user_id = $2`, bun, U.buyer)).status, "refunded",
      `a refunded bundle purchase was granted back: ${bp.text}`);
  });

  test("Q10 a refund and a payment event for one session delivered at the same moment: the refund still wins", async () => {
    // Codex P2 on #1647. Each reconciler reads the session BEFORE its transaction, so a payment.updated read "completed", passed Q9's
    // guard, and then granted after an overlapping refund had committed. Made certain here: the test holds the session row, the refund
    // queues on it, then the payment event (which has already read "completed") queues behind it, and only then is the row released.
    const col = await collection(U.creator, { price_cents: 700 });
    const c = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", {});
    const pay = fake.payOrder(c.json.squareOrderId);
    assert.equal((await call("GET", `/api/drinks/collections/checkout-sessions/${c.json.checkoutSessionId}/status`, "buyer")).json?.status, "completed");
    const now = () => new Date().toISOString();
    const holder = await local.connect();
    let results: Array<{ status: number; text: string }>;
    try {
      await holder.query("BEGIN");
      // NO KEY UPDATE, not UPDATE: each webhook first writes its event row, whose foreign key to this session takes KEY SHARE. A full
      // UPDATE lock stopped both events THERE, before either had read anything, and released them to race (the first version of this
      // test bit only 1 run in 3 under mutation, for that reason). This lock lets key checks through and queues only real transitions.
      await holder.query(`SELECT id FROM drink_collection_checkout_sessions WHERE id = $1 FOR NO KEY UPDATE`, [c.json.checkoutSessionId]);
      const refund = webhook({ merchant_id: "MERCHANT_1", type: "refund.updated", event_id: `evt-${t()}`, created_at: now(),
        data: { type: "refund", id: `REFUND_${t()}`, object: { refund: { id: `REFUND_${t()}`, status: "COMPLETED", payment_id: pay.id, order_id: pay.order_id, amount_money: { amount: 700, currency: "USD" } } } } });
      assert.equal(await waitingOnLocks(1), 1, "the refund should be waiting on the session row");
      const payment = webhook({ merchant_id: "MERCHANT_1", type: "payment.updated", event_id: `evt-${t()}`, created_at: now(),
        data: { type: "payment", id: pay.id, object: { payment: { id: pay.id, order_id: pay.order_id, status: "COMPLETED", location_id: "LOC_1",
          amount_money: { amount: 700, currency: "USD" }, total_money: { amount: 700, currency: "USD" }, refunded_money: { amount: 700, currency: "USD" } } } } });
      assert.equal(await waitingOnLocks(2), 2, "the payment event should be waiting behind the refund");
      // And both are waiting on the SESSION, not on something before it: otherwise the release would start a race, not a sequence.
      const waiting = (await local.query(`SELECT query FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows.map((r) => String(r.query));
      assert.ok(waiting.every((q) => /drink_collection_checkout_sessions|drink_collection_purchases/.test(q) && !/webhook_events/.test(q)), JSON.stringify(waiting));
      await holder.query("COMMIT");
      results = await Promise.all([refund, payment]);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
    assert.deepEqual(results.map((r) => r.status), [200, 200], JSON.stringify(results));
    assert.equal((await one(`SELECT status FROM drink_collection_checkout_sessions WHERE id = $1`, c.json.checkoutSessionId)).status, "refunded");
    assert.equal((await one(`SELECT status FROM drink_collection_purchases WHERE collection_id = $1 AND user_id = $2`, col, U.buyer)).status, "refunded",
      `an overlapping payment event granted a refunded purchase back: ${JSON.stringify(results)}`);
  });

  test("Q11 a delivery that fails part-way is processed when Square retries it: collection and bundle", async () => {
    // Square retries a delivery that was not answered 2xx, with the SAME event_id. The handler recorded the event id before processing
    // it and treated any second sight of it as a duplicate, so one transient failure (here: the purchase write refused once) meant the
    // retry was acknowledged and dropped. The buyer had paid and was never granted. For a bundle, the collection reconciler's own
    // record of the event stopped the retry from even reaching the bundle reconciler.
    const now = () => new Date().toISOString();
    const paymentUpdated = (pay: { id: string; order_id?: string }, amount: number, eventId: string) => ({
      merchant_id: "MERCHANT_1", type: "payment.updated", event_id: eventId, created_at: now(),
      data: { type: "payment", id: pay.id, object: { payment: { id: pay.id, order_id: pay.order_id, status: "COMPLETED", location_id: "LOC_1",
        amount_money: { amount, currency: "USD" }, total_money: { amount, currency: "USD" } } } },
    });
    const refuseOnce = async (table: string, column: string, id: string) => {
      const fn = `xq_refuse_${t()}`;
      await local.query(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.${column} = '${id}' THEN RAISE EXCEPTION 'transient failure (test)'; END IF; RETURN NEW; END $$`);
      await local.query(`CREATE TRIGGER ${fn} BEFORE INSERT OR UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
      return async () => { await local.query(`DROP TRIGGER ${fn} ON ${table}`); await local.query(`DROP FUNCTION ${fn}()`); };
    };

    const col = await collection(U.creator, { price_cents: 700 });
    const c = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", {});
    assert.equal(c.status, 201, c.text);
    const cPay = fake.payOrder(c.json.squareOrderId);
    const cEvent = paymentUpdated(cPay, 700, `evt-retry-c-${t()}`);
    const restoreC = await refuseOnce("drink_collection_purchases", "collection_id", col);
    try {
      const failed = await webhook(cEvent);
      assert.equal(failed.status, 500, `the failure must reach Square as a non-2xx, or it will not retry: ${failed.text}`);
    } finally { await restoreC(); }
    assert.equal(await count(`SELECT count(*) n FROM drink_collection_purchases WHERE collection_id = $1`, col), 0);
    const retried = await webhook(cEvent);
    assert.equal(retried.status, 200, retried.text);
    assert.equal(await count(`SELECT count(*) n FROM drink_collection_purchases WHERE collection_id = $1 AND user_id = $2 AND status = 'completed'`, col, U.buyer), 1,
      `Square's retry of a failed delivery was dropped and the buyer who paid has nothing: ${retried.text}`);
    // ...and a further copy of the now-processed event is a duplicate, as before.
    const replay = await webhook(cEvent);
    assert.equal(replay.status, 200, replay.text);
    assert.match(replay.text, /"duplicate":true/);

    const bun = await bundle(U.creator, { price_cents: 1500 });
    const b = await call("POST", `/api/drinks/bundles/${bun}/create-checkout`, "buyer", {});
    assert.equal(b.status, 201, b.text);
    const bPay = fake.payOrder(b.json.squareOrderId);
    const bEvent = paymentUpdated(bPay, 1500, `evt-retry-b-${t()}`);
    const restoreB = await refuseOnce("drink_bundle_purchases", "bundle_id", bun);
    try {
      const failed = await webhook(bEvent);
      assert.equal(failed.status, 500, failed.text);
    } finally { await restoreB(); }
    assert.equal(await count(`SELECT count(*) n FROM drink_bundle_purchases WHERE bundle_id = $1`, bun), 0);
    const bRetried = await webhook(bEvent);
    assert.equal(bRetried.status, 200, bRetried.text);
    assert.equal(await count(`SELECT count(*) n FROM drink_bundle_purchases WHERE bundle_id = $1 AND user_id = $2 AND status = 'completed'`, bun, U.buyer), 1,
      `Square's retry of a failed bundle delivery was dropped: ${bRetried.text}`);
  });

  test("Q12 a copy of an event that loses the claim and then fails does not release the claim of the copy still processing", async () => {
    // Codex P2 on #1652. Copy A holds the event ('processing'). Copy B arrives, loses the claim, and fails before it can say
    // "duplicate". If B's failure handler marked the row 'failed', a third copy could reclaim it and reconcile beside A. B's failure is
    // forced at its event insert, which comes before any claim; A is simulated by the row it would have written.
    for (const table of ["drink_collection_square_webhook_events", "drink_bundle_square_webhook_events"] as const) {
      const eventId = `evt-held-${t()}`;
      await local.query(`INSERT INTO ${table} (event_id, event_type, status) VALUES ($1, 'payment.updated', 'processing')`, [eventId]);
      // To reach the bundle reconciler, the collection side must already have found no session for this event.
      if (table === "drink_bundle_square_webhook_events") {
        await local.query(`INSERT INTO drink_collection_square_webhook_events (event_id, event_type, status) VALUES ($1, 'payment.updated', 'ignored')`, [eventId]);
      }
      const fn = `xq_refuse_${t()}`;
      await local.query(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_id = '${eventId}' THEN RAISE EXCEPTION 'transient failure (test)'; END IF; RETURN NEW; END $$`);
      await local.query(`CREATE TRIGGER ${fn} BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
      try {
        const b = await webhook({ merchant_id: "MERCHANT_1", type: "payment.updated", event_id: eventId, created_at: new Date().toISOString(),
          data: { type: "payment", id: `PAY_${t()}`, object: { payment: { id: `PAY_${t()}`, order_id: `ORDER_${t()}`, status: "COMPLETED" } } } });
        assert.equal(b.status, 500, `${table}: ${b.text}`);
      } finally {
        await local.query(`DROP TRIGGER ${fn} ON ${table}`);
        await local.query(`DROP FUNCTION ${fn}()`);
      }
      assert.equal((await one(`SELECT status FROM ${table} WHERE event_id = $1`, eventId)).status, "processing",
        `${table}: a copy that never held the event released the claim of the copy that does`);
    }
  });

  test("Q13 a delivery whose process died mid-flight is processed by a later retry; one still in flight is not acknowledged", async () => {
    // #1652 made a delivery that THROWS retryable: it marks its event 'failed' and the retry reclaims it. A process that DIES mid-flight
    // (a deploy, an out-of-memory kill) marks nothing: its row stays 'received' or 'processing', Square gets no answer and retries, and the
    // retry was acknowledged 200 as a duplicate. Square stops retrying on a 2xx, so the buyer who paid was never granted by the webhook.
    // Two things change. A copy that finds the event held by another and still FRESH answers 503, not 200, so Square keeps retrying; and a
    // hold left STALE (no live reconciler takes minutes) is reclaimed. The crash is simulated by the row it leaves, as Q12 simulates a holder.
    const now = () => new Date().toISOString();
    const paymentUpdated = (pay: { id: string; order_id?: string }, amount: number, eventId: string) => ({
      merchant_id: "MERCHANT_1", type: "payment.updated", event_id: eventId, created_at: now(),
      data: { type: "payment", id: pay.id, object: { payment: { id: pay.id, order_id: pay.order_id, status: "COMPLETED", location_id: "LOC_1",
        amount_money: { amount, currency: "USD" }, total_money: { amount, currency: "USD" } } } },
    });
    const granted = (table: string, column: string, id: string) =>
      count(`SELECT count(*) n FROM ${table} WHERE ${column} = $1 AND user_id = $2 AND status = 'completed'`, id, U.buyer);

    // Collection. First, a copy of the event that is genuinely still in flight elsewhere (held moments ago).
    const col = await collection(U.creator, { price_cents: 700 });
    const c = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", {});
    assert.equal(c.status, 201, c.text);
    const cEvent = paymentUpdated(fake.payOrder(c.json.squareOrderId), 700, `evt-crash-c-${t()}`);
    // Only columns that exist before this change, so the test means the same thing on the old code: a row with no claimed_at is aged by
    // received_at.
    await local.query(`INSERT INTO drink_collection_square_webhook_events (event_id, event_type, checkout_session_id, status, received_at)
      VALUES ($1, 'payment.updated', $2, 'processing', now())`, [cEvent.event_id, c.json.checkoutSessionId]);
    const inFlight = await webhook(cEvent);
    assert.equal(inFlight.status, 503,
      `a copy of an event another delivery is still processing was answered ${inFlight.status}; a 2xx tells Square to stop retrying: ${inFlight.text}`);
    assert.equal(await granted("drink_collection_purchases", "collection_id", col), 0);
    assert.equal((await one(`SELECT status FROM drink_collection_square_webhook_events WHERE event_id = $1`, cEvent.event_id)).status, "processing",
      "a copy that found the event held must leave the holder's row alone");

    // Now the holder is dead: the same row, last touched long ago.
    await local.query(`UPDATE drink_collection_square_webhook_events SET received_at = now() - interval '1 hour' WHERE event_id = $1`, [cEvent.event_id]);
    const afterCrash = await webhook(cEvent);
    assert.equal(afterCrash.status, 200, afterCrash.text);
    assert.equal(await granted("drink_collection_purchases", "collection_id", col), 1,
      `Square's retry of a delivery whose process died was acknowledged and dropped; the buyer who paid has nothing: ${afterCrash.text}`);
    const replay = await webhook(cEvent);
    assert.equal(replay.status, 200, replay.text);
    assert.match(replay.text, /"duplicate":true/, "a finished event is still a duplicate");

    // Bundle: the collection side already found no session for this event; the bundle side died holding it. Its crash was before
    // 'processing', so the row it left says 'received'.
    const bun = await bundle(U.creator, { price_cents: 1500 });
    const b = await call("POST", `/api/drinks/bundles/${bun}/create-checkout`, "buyer", {});
    assert.equal(b.status, 201, b.text);
    const bEvent = paymentUpdated(fake.payOrder(b.json.squareOrderId), 1500, `evt-crash-b-${t()}`);
    await local.query(`INSERT INTO drink_collection_square_webhook_events (event_id, event_type, status) VALUES ($1, 'payment.updated', 'ignored')`, [bEvent.event_id]);
    await local.query(`INSERT INTO drink_bundle_square_webhook_events (event_id, event_type, status, received_at) VALUES ($1, 'payment.updated', 'received', now())`, [bEvent.event_id]);
    const bInFlight = await webhook(bEvent);
    assert.equal(bInFlight.status, 503, `bundle: ${bInFlight.text}`);
    assert.equal(await granted("drink_bundle_purchases", "bundle_id", bun), 0);
    await local.query(`UPDATE drink_bundle_square_webhook_events SET received_at = now() - interval '1 hour' WHERE event_id = $1`, [bEvent.event_id]);
    const bAfterCrash = await webhook(bEvent);
    assert.equal(bAfterCrash.status, 200, bAfterCrash.text);
    assert.equal(await granted("drink_bundle_purchases", "bundle_id", bun), 1, `bundle: the retry after a crash was dropped: ${bAfterCrash.text}`);
  });

  test("Q14 a holder that went stale and was overtaken does not, when it finally fails, release the claim of the copy that overtook it", async () => {
    // Q12's rule, for the claim Q13 adds. Copy A holds the event, then stalls long enough to be presumed dead; copy B reclaims it. If A
    // then throws, its failure handler must not mark B's row 'failed', or a third copy could reclaim it and reconcile beside B. A is real:
    // it waits on the session row the test holds. B is simulated by the row it would have written: a newer claim.
    const col = await collection(U.creator, { price_cents: 700 });
    const c = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", {});
    assert.equal(c.status, 201, c.text);
    const pay = fake.payOrder(c.json.squareOrderId);
    const eventId = `evt-overtaken-${t()}`;
    const fn = `xq_refuse_${t()}`;
    await local.query(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.collection_id = '${col}' THEN RAISE EXCEPTION 'transient failure (test)'; END IF; RETURN NEW; END $$`);
    await local.query(`CREATE TRIGGER ${fn} BEFORE INSERT OR UPDATE ON drink_collection_purchases FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
    const holder = await local.connect();
    try {
      await holder.query("BEGIN");
      // NO KEY UPDATE, as in Q10: A's event row write needs KEY SHARE on this session and must get through; only A's grant waits here.
      await holder.query(`SELECT id FROM drink_collection_checkout_sessions WHERE id = $1 FOR NO KEY UPDATE`, [c.json.checkoutSessionId]);
      const a = webhook({ merchant_id: "MERCHANT_1", type: "payment.updated", event_id: eventId, created_at: new Date().toISOString(),
        data: { type: "payment", id: pay.id, object: { payment: { id: pay.id, order_id: pay.order_id, status: "COMPLETED", location_id: "LOC_1",
          amount_money: { amount: 700, currency: "USD" }, total_money: { amount: 700, currency: "USD" } } } } });
      assert.equal(await waitingOnLocks(1), 1, "copy A should be waiting on the session row");
      const waiting = (await local.query(`SELECT query FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows.map((r) => String(r.query));
      assert.ok(waiting.every((q) => /drink_collection_checkout_sessions/.test(q) && !/webhook_events/.test(q)), JSON.stringify(waiting));
      assert.equal((await one(`SELECT status FROM drink_collection_square_webhook_events WHERE event_id = $1`, eventId)).status, "processing");
      // B overtakes: a newer claim on the same row.
      await local.query(`UPDATE drink_collection_square_webhook_events SET claimed_at = claimed_at + interval '10 minutes' WHERE event_id = $1`, [eventId]);
      await holder.query("COMMIT");
      const aResult = await a;
      assert.equal(aResult.status, 500, `copy A was meant to fail at its purchase write: ${aResult.text}`);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
      await local.query(`DROP TRIGGER ${fn} ON drink_collection_purchases`);
      await local.query(`DROP FUNCTION ${fn}()`);
    }
    assert.equal((await one(`SELECT status FROM drink_collection_square_webhook_events WHERE event_id = $1`, eventId)).status, "processing",
      "a holder that was overtaken released the claim of the copy that overtook it");
  });

  test("Q15 a claimed gift stays claimed, and its claimant keeps access, when a grant re-runs: a further payment event, or a refund that failed", async () => {
    // A grant re-runs for a session on every further payment event Square sends for it (a payment produces several) and on a refund that
    // FAILED (reversesRefund). For a gift it upserted only the gift row, as 'pending'. So a gift somebody had claimed showed 'pending' to
    // its purchaser again; and after a refund failed, Square kept the money and the session went back to 'completed' while the claimant,
    // whom the refund had locked out, stayed locked out. The collection's ledger also lost the claimant's purchase on every re-grant.
    for (const kind of ["collection", "bundle"] as const) {
      const id = kind === "collection" ? await collection(U.creator, { price_cents: 700 }) : await bundle(U.creator, { price_cents: 1500 });
      const amount = kind === "collection" ? 700 : 1500;
      const start = await call("POST", `/api/drinks/${kind}s/${id}/create-checkout`, "buyer", { purchaseType: "gift" });
      assert.equal(start.status, 201, start.text);
      const pay = fake.payOrder(start.json.squareOrderId);
      const paid = await call("GET", `/api/drinks/${kind}s/checkout-sessions/${start.json.checkoutSessionId}/status`, "buyer");
      const code = paid.json?.gift?.giftCode as string;
      assert.ok(code, paid.text);
      const claimed = await realFetch(`${base()}/api/drinks/gifts/${encodeURIComponent(code)}/claim`, { method: "POST", headers: testAuthHeader(U.stranger) });
      assert.equal(claimed.status, 200, `${kind}: ${await claimed.text()}`);

      const gift = () => one(`SELECT status, recipient_user_id FROM drink_gifts WHERE gift_code = $1`, code);
      const access = async () => (await one(`SELECT status FROM drink_${kind}_purchases WHERE ${kind}_id = $1 AND user_id = $2`, id, U.stranger))?.status ?? null;
      const ledgerPurchase = async () => kind === "collection"
        ? (await one(`SELECT purchase_id FROM drink_collection_sales_ledger WHERE checkout_session_id = $1`, start.json.checkoutSessionId)).purchase_id
        : "n/a";
      const claimantPurchase = async () => kind === "collection"
        ? (await one(`SELECT id FROM drink_collection_purchases WHERE collection_id = $1 AND user_id = $2`, id, U.stranger)).id
        : "n/a";
      assert.deepEqual(await gift(), { status: "completed", recipient_user_id: U.stranger });
      assert.equal(await ledgerPurchase(), await claimantPurchase(), `${kind}: the claim links the sale to the claimant's purchase`);

      // A further payment event for the same payment.
      const again = await webhook({ merchant_id: "MERCHANT_1", type: "payment.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
        data: { type: "payment", id: pay.id, object: { payment: { id: pay.id, order_id: pay.order_id, status: "COMPLETED", location_id: "LOC_1",
          amount_money: { amount, currency: "USD" }, total_money: { amount, currency: "USD" } } } } });
      assert.equal(again.status, 200, again.text);
      assert.deepEqual(await gift(), { status: "completed", recipient_user_id: U.stranger }, `${kind}: a re-run grant reset a claimed gift`);
      assert.equal(await access(), "completed");
      assert.equal(await ledgerPurchase(), await claimantPurchase(), `${kind}: a re-run grant unlinked the sale from the claimant's purchase`);
      assert.equal(await count(`SELECT count(*) n FROM drink_${kind}_purchases WHERE ${kind}_id = $1 AND user_id = $2`, id, U.buyer), 0,
        `${kind}: the purchaser of a gift must not be granted it`);

      // A refund that is pending locks the claimant out; when it FAILS, the money stays and so must their access.
      const refundId = `REFUND_${t()}`;
      const refund = (status: string) => webhook({ merchant_id: "MERCHANT_1", type: "refund.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
        data: { type: "refund", id: refundId, object: { refund: { id: refundId, status, payment_id: pay.id, order_id: pay.order_id, amount_money: { amount, currency: "USD" } } } } });
      assert.equal((await refund("PENDING")).status, 200);
      assert.equal(await access(), "refunded_pending");
      assert.equal((await gift()).status, "revoked");
      const failed = await refund("FAILED");
      assert.equal(failed.status, 200, failed.text);
      assert.equal((await one(`SELECT status FROM drink_${kind}_checkout_sessions WHERE id = $1`, start.json.checkoutSessionId)).status, "completed");
      assert.equal(await access(), "completed", `${kind}: a refund failed and Square kept the money, but the gift's claimant is still locked out`);
      assert.deepEqual(await gift(), { status: "completed", recipient_user_id: U.stranger }, `${kind}: after a failed refund`);
      assert.equal(await count(`SELECT count(*) n FROM drink_${kind}_purchases WHERE ${kind}_id = $1 AND user_id = $2`, id, U.buyer), 0);
    }

    // An UNCLAIMED gift is still re-granted as an unclaimed gift: pending, nobody's access.
    const col = await collection(U.creator, { price_cents: 700 });
    const start = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", { purchaseType: "gift" });
    const pay = fake.payOrder(start.json.squareOrderId);
    const code = (await call("GET", `/api/drinks/collections/checkout-sessions/${start.json.checkoutSessionId}/status`, "buyer")).json?.gift?.giftCode;
    assert.ok(code);
    assert.equal((await webhook({ merchant_id: "MERCHANT_1", type: "payment.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
      data: { type: "payment", id: pay.id, object: { payment: { id: pay.id, order_id: pay.order_id, status: "COMPLETED", location_id: "LOC_1",
        amount_money: { amount: 700, currency: "USD" }, total_money: { amount: 700, currency: "USD" } } } } })).status, 200);
    assert.deepEqual(await one(`SELECT status, recipient_user_id FROM drink_gifts WHERE gift_code = $1`, code), { status: "pending", recipient_user_id: null });
    assert.equal(await count(`SELECT count(*) n FROM drink_collection_purchases WHERE collection_id = $1`, col), 0);
  });

  test("Q5 no membership checkout for an inactive plan or for the creator themselves, and neither reaches Square", async () => {
    const creator = `xq-creator-i-${t()}`;
    await insert("users", { id: creator, username: creator, email: `${creator}@test.invalid`, display_name: "Inactive creator" });
    await insert("creator_membership_plans", { creator_user_id: creator, slug: `plan-${t()}`, name: "Closed Club", price_cents: 900, billing_interval: "monthly", is_active: false });
    const before = linkCreates().length;
    const inactive = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    assert.equal(inactive.status, 404, inactive.text);
    const self = await call("POST", `/api/drinks/creators/${U.creator}/membership/create-checkout`, "creator", {});
    assert.equal(self.status, 400, self.text);
    assert.equal(linkCreates().length, before);
    assert.equal(await count(`SELECT count(*) n FROM creator_membership_checkout_sessions WHERE creator_user_id = ANY($1)`, [creator, U.creator]), 0);
  });

  test("Q16 a holder that went stale and was overtaken does not, when it finally SUCCEEDS, write its result over the copy that overtook it", async () => {
    // Q14's rule, for every other write the reconcilers make (Codex P2 on #1662). Q14 covered the 'failed' mark; the 'processed',
    // 'ignored', 'rejected' and 'processing' writes went by event_id alone, so a stale holder that resumed and succeeded marked the
    // reclaimer's row 'processed' while the reclaimer still held it. A copy arriving then was told "duplicate" (200) instead of
    // "in flight" (503). Same shape as Q14: A is real and waits on the session row the test holds; B is the row it would have written.
    const event = (pay: { id: string; order_id?: string }, amount: number, eventId: string) => ({
      merchant_id: "MERCHANT_1", type: "payment.updated", event_id: eventId, created_at: new Date().toISOString(),
      data: { type: "payment", id: pay.id, object: { payment: { id: pay.id, order_id: pay.order_id, status: "COMPLETED", location_id: "LOC_1",
        amount_money: { amount, currency: "USD" }, total_money: { amount, currency: "USD" } } } },
    });
    for (const kind of ["collection", "bundle"] as const) {
      const isBundle = kind === "bundle";
      const events = isBundle ? "drink_bundle_square_webhook_events" : "drink_collection_square_webhook_events";
      const sessions = isBundle ? "drink_bundle_checkout_sessions" : "drink_collection_checkout_sessions";
      const amount = isBundle ? 1500 : 700;
      const id = isBundle ? await bundle(U.creator, { price_cents: amount }) : await collection(U.creator, { price_cents: amount });
      const c = await call("POST", `/api/drinks/${isBundle ? "bundles" : "collections"}/${id}/create-checkout`, "buyer", {});
      assert.equal(c.status, 201, `${kind}: ${c.text}`);
      const eventId = `evt-overtaken-ok-${kind}-${t()}`;
      // To reach the bundle reconciler, the collection side must already have found no session for this event (as in Q12 and Q13).
      if (isBundle) await local.query(`INSERT INTO drink_collection_square_webhook_events (event_id, event_type, status) VALUES ($1, 'payment.updated', 'ignored')`, [eventId]);
      const holder = await local.connect();
      try {
        await holder.query("BEGIN");
        await holder.query(`SELECT id FROM ${sessions} WHERE id = $1 FOR NO KEY UPDATE`, [c.json.checkoutSessionId]);
        const a = webhook(event(fake.payOrder(c.json.squareOrderId), amount, eventId));
        assert.equal(await waitingOnLocks(1), 1, `${kind}: copy A should be waiting on the session row`);
        const waiting = (await local.query(`SELECT query FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows.map((r) => String(r.query));
        assert.ok(waiting.every((q) => q.includes(sessions) && !/webhook_events/.test(q)), `${kind}: ${JSON.stringify(waiting)}`);
        assert.equal((await one(`SELECT status FROM ${events} WHERE event_id = $1`, eventId)).status, "processing");
        // B overtakes: a newer claim on the same row, still processing.
        await local.query(`UPDATE ${events} SET claimed_at = claimed_at + interval '10 minutes' WHERE event_id = $1`, [eventId]);
        await holder.query("COMMIT");
        const aResult = await a;
        assert.equal(aResult.status, 200, `${kind}: copy A was meant to succeed: ${aResult.text}`);
      } finally {
        await holder.query("ROLLBACK").catch(() => undefined);
        holder.release();
      }
      assert.equal((await one(`SELECT status FROM ${events} WHERE event_id = $1`, eventId)).status, "processing",
        `${kind}: a holder that was overtaken wrote its result over the row of the copy that overtook it`);
      // So a further copy is still told the event is in flight, not done.
      const copy = await webhook(event({ id: `PAY_${t()}`, order_id: c.json.squareOrderId }, amount, eventId));
      assert.equal(copy.status, 503, `${kind}: a copy during B's hold was answered ${copy.status}: ${copy.text}`);
    }
  });
  test("Q17 a second checkout polled while the buyer already owns the item is not recorded as paid, so paying it later is still credited: collection and bundle", async () => {
    // Q4c's rule for collections and bundles. Two tabs: the buyer pays in the first, and the second tab's return page polls its own,
    // unpaid session. The "already owned" branch of the status route used to write that session `completed`, so once the buyer stopped
    // owning the item (here a refund of the first payment) the poll answered from the stored status, never asked Square again, and a
    // payment on the second link was credited by nothing but the webhook. And a `completed` collection session whose buyer has a
    // purchase row is what backfillDrinkCollectionSalesLedger turns into a sale on the next process start, unpaid or not.
    const refund = (pay: { id: string; order_id?: string }, amount: number) => ({
      merchant_id: "MERCHANT_1", type: "refund.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
      data: { type: "refund", id: `REFUND_${t()}`, object: { refund: {
        id: `REFUND_${t()}`, status: "COMPLETED", payment_id: pay.id, order_id: pay.order_id, location_id: "LOC_1",
        amount_money: { amount, currency: "USD" }, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      } } },
    });
    for (const kind of ["collection", "bundle"] as const) {
      const amount = kind === "collection" ? 700 : 1500;
      const item = kind === "collection" ? await collection(U.creator, { price_cents: amount }) : await bundle(U.creator, { price_cents: amount });
      const sessions = `drink_${kind}_checkout_sessions`;
      const purchases = `drink_${kind}_purchases`;
      const status = (id: string) => `/api/drinks/${kind}s/checkout-sessions/${id}/status`;
      const first = await call("POST", `/api/drinks/${kind}s/${item}/create-checkout`, "buyer", {});
      const second = await call("POST", `/api/drinks/${kind}s/${item}/create-checkout`, "buyer", {});
      assert.equal(first.status, 201, `${kind}: ${first.text}`);
      assert.equal(second.status, 201, `${kind}: ${second.text}`);
      const firstPay = fake.payOrder(first.json.squareOrderId);
      assert.equal((await call("GET", status(first.json.checkoutSessionId), "buyer")).json?.status, "completed");

      const whileOwned = await call("GET", status(second.json.checkoutSessionId), "buyer");
      assert.equal(whileOwned.status, 200, `${kind}: ${whileOwned.text}`);
      assert.equal(whileOwned.json.status, "completed", `${kind}: a buyer who owns the item is told the checkout is done`);
      assert.equal(whileOwned.json.owned, true, `${kind}: ${whileOwned.text}`);
      assert.equal((await one(`SELECT status FROM ${sessions} WHERE id = $1`, second.json.checkoutSessionId)).status, "pending",
        `${kind}: an unpaid session was recorded as completed because the buyer owned the item through another one`);

      // The first payment is refunded, so the buyer no longer owns the item; then the buyer pays on the second link.
      const r = await webhook(refund(firstPay, amount));
      assert.equal(r.status, 200, `${kind}: ${r.text}`);
      assert.equal((await one(`SELECT status FROM ${purchases} WHERE ${kind}_id = $1 AND user_id = $2`, item, U.buyer)).status, "refunded");
      const secondPay = fake.payOrder(second.json.squareOrderId);
      const late = await call("GET", status(second.json.checkoutSessionId), "buyer");
      assert.equal(late.json?.status, "completed", `${kind}: ${late.text}`);
      assert.equal((await one(`SELECT status FROM ${purchases} WHERE ${kind}_id = $1 AND user_id = $2`, item, U.buyer)).status, "completed",
        `${kind}: a payment on the second link was not credited by the poll: ${late.text}`);
      assert.equal((await one(`SELECT square_payment_id FROM ${sessions} WHERE id = $1`, second.json.checkoutSessionId)).square_payment_id, secondPay.id,
        `${kind}: the second session does not record the payment that landed on it`);
      if (kind === "collection") {
        assert.equal(await count(`SELECT count(*) n FROM drink_collection_sales_ledger WHERE checkout_session_id = $1 AND status = 'completed'`, second.json.checkoutSessionId), 1,
          "collection: the second payment is not in the sales ledger");
      }
    }
  });
  test("Q18 a buyer whose purchase was refunded can buy the collection again, and the history shows both sales as they are", async () => {
    // A purchase row is one per buyer and collection, and a grant reuses it. The sales ledger was unique on purchase_id as well as on
    // checkout_session_id, so the second sale of the same purchase failed inside the grant, with 500, after Square had the money.
    const refund = (pay: { id: string; order_id?: string }, amount: number) => ({
      merchant_id: "MERCHANT_1", type: "refund.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
      data: { type: "refund", id: `REFUND_${t()}`, object: { refund: {
        id: `REFUND_${t()}`, status: "COMPLETED", payment_id: pay.id, order_id: pay.order_id, location_id: "LOC_1",
        amount_money: { amount, currency: "USD" }, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      } } },
    });
    const col = await collection(U.creator, { price_cents: 700 });
    const first = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", {});
    assert.equal(first.status, 201, first.text);
    const firstPay = fake.payOrder(first.json.squareOrderId);
    assert.equal((await call("GET", `/api/drinks/collections/checkout-sessions/${first.json.checkoutSessionId}/status`, "buyer")).json?.status, "completed");
    const r = await webhook(refund(firstPay, 700));
    assert.equal(r.status, 200, r.text);
    assert.equal((await one(`SELECT status FROM drink_collection_purchases WHERE collection_id = $1 AND user_id = $2`, col, U.buyer)).status, "refunded");

    const again = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", {});
    assert.equal(again.status, 201, `a refunded buyer could not start a new checkout: ${again.text}`);
    fake.payOrder(again.json.squareOrderId);
    const paid = await call("GET", `/api/drinks/collections/checkout-sessions/${again.json.checkoutSessionId}/status`, "buyer");
    assert.equal(paid.status, 200, `the second, paid sale of a refunded purchase was not granted: ${paid.text}`);
    assert.equal(paid.json?.status, "completed", paid.text);
    assert.equal((await one(`SELECT status FROM drink_collection_purchases WHERE collection_id = $1 AND user_id = $2`, col, U.buyer)).status, "completed");
    const sales = (await local.query(`SELECT checkout_session_id, status FROM drink_collection_sales_ledger WHERE collection_id = $1 ORDER BY status`, [col])).rows;
    assert.deepEqual(sales, [
      { checkout_session_id: again.json.checkoutSessionId, status: "completed" },
      { checkout_session_id: first.json.checkoutSessionId, status: "refunded" },
    ]);

    // The buyer's order history lists each sale with its own outcome: the refunded one is not owned because the purchase was bought again.
    const history = await call("GET", "/api/drinks/orders", "buyer");
    assert.equal(history.status, 200, history.text);
    const mine = history.json.orders.filter((o: any) => o.collectionId === col).map((o: any) => ({ status: o.status, owned: o.owned })).sort((a: any, b: any) => a.status.localeCompare(b.status));
    assert.deepEqual(mine, [{ status: "completed", owned: true }, { status: "refunded", owned: false }]);
  });
  test("Q19 a refund of an earlier sale that completes after the buyer bought again does not take away what the new sale paid for: collection and bundle", async () => {
    // Codex P1 on #1665. A PENDING refund of sale A takes the access away, so the buyer may check out again; sale B is paid and granted.
    // A's refund then completes. The purchase row is one per buyer and item and both sales share it, so revoking it "for A" locked the
    // buyer out of what B paid for, and B's session, already completed, could not grant it back. A purchase backed by another completed
    // sale keeps its access; the control (B refunded too) shows the revocation still happens when nothing backs it.
    const refund = (pay: { id: string; order_id?: string }, amount: number, status: string) => ({
      merchant_id: "MERCHANT_1", type: "refund.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
      data: { type: "refund", id: `REFUND_${t()}`, object: { refund: {
        id: `REFUND_${t()}`, status, payment_id: pay.id, order_id: pay.order_id, location_id: "LOC_1",
        amount_money: { amount, currency: "USD" }, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      } } },
    });
    for (const kind of ["collection", "bundle"] as const) {
      const amount = kind === "collection" ? 700 : 1500;
      const item = kind === "collection" ? await collection(U.creator, { price_cents: amount }) : await bundle(U.creator, { price_cents: amount });
      const purchase = async () => (await one(`SELECT status FROM drink_${kind}_purchases WHERE ${kind}_id = $1 AND user_id = $2`, item, U.buyer)).status;
      const buy = async (who: Who = "buyer", body: Record<string, unknown> = {}) => {
        const c = await call("POST", `/api/drinks/${kind}s/${item}/create-checkout`, who, body);
        assert.equal(c.status, 201, `${kind}: ${c.text}`);
        const pay = fake.payOrder(c.json.squareOrderId);
        const polled = await call("GET", `/api/drinks/${kind}s/checkout-sessions/${c.json.checkoutSessionId}/status`, who);
        assert.equal(polled.json?.status, "completed", `${kind}: ${polled.text}`);
        return { session: c.json.checkoutSessionId as string, pay };
      };
      const a = await buy();
      assert.equal((await webhook(refund(a.pay, amount, "PENDING"))).status, 200);
      assert.equal(await purchase(), "refunded_pending", `${kind}: a pending refund did not take the access away`);
      const b = await buy();
      assert.equal(await purchase(), "completed");

      const done = await webhook(refund(a.pay, amount, "COMPLETED"));
      assert.equal(done.status, 200, `${kind}: ${done.text}`);
      assert.equal((await one(`SELECT status FROM drink_${kind}_checkout_sessions WHERE id = $1`, a.session)).status, "refunded", `${kind}: sale A is refunded`);
      assert.equal(await purchase(), "completed", `${kind}: the completed refund of sale A took away the access sale B paid for`);
      if (kind === "collection") {
        const sales = (await local.query(`SELECT checkout_session_id, status FROM drink_collection_sales_ledger WHERE collection_id = $1`, [item])).rows;
        assert.deepEqual(Object.fromEntries(sales.map((r) => [r.checkout_session_id, r.status])), { [a.session]: "refunded", [b.session]: "completed" });
      }

      // The control: when B is refunded as well, nothing backs the purchase, and the access goes. Two completed sales of the same item
      // that are NOT this buyer's access stand beside it and must not count: another member's own purchase, and a gift this buyer bought
      // and nobody has claimed.
      await buy("stranger");
      await buy("buyer", { purchaseType: "gift" });
      assert.equal((await webhook(refund(b.pay, amount, "COMPLETED"))).status, 200);
      assert.equal(await purchase(), "refunded", `${kind}: a refund with no other sale behind the purchase did not take the access away`);
    }
  });
  test("Q20 an unpaid session the old owned branch marked completed is not a sale: not in the ledger, and it does not keep a refunded buyer's access", async () => {
    // Codex P2 on #1665. Removing that write stops new rows, but production may hold old ones. Nothing may treat one as paid: not the
    // startup backfill (which made a sale of every completed session whose buyer has a purchase row), and not the Q19 rule that keeps a
    // purchase another completed sale backs. A payment id is the evidence that a session was paid.
    const refund = (paymentId: string, orderId: string, amount: number) => ({
      merchant_id: "MERCHANT_1", type: "refund.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
      data: { type: "refund", id: `REFUND_${t()}`, object: { refund: {
        id: `REFUND_${t()}`, status: "COMPLETED", payment_id: paymentId, order_id: orderId, location_id: "LOC_1",
        amount_money: { amount, currency: "USD" }, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      } } },
    });
    // The backfill ran at this process's first request, after before() wrote the rows: the paid session's sale is there, which shows it.
    const sales = (await local.query(`SELECT checkout_session_id FROM drink_collection_sales_ledger WHERE collection_id = $1`, [legacy.collection])).rows.map((r) => r.checkout_session_id);
    assert.deepEqual(sales, [legacy.paid], "the startup backfill made a sale of an unpaid session, or did not run after the rows were written");
    const rc = await webhook(refund(`PAY_LEGACY_${tag}`, `ORDER_LEGACY_paid_${tag}`, 700));
    assert.equal(rc.status, 200, rc.text);
    assert.equal((await one(`SELECT status FROM drink_collection_purchases WHERE collection_id = $1 AND user_id = $2`, legacy.collection, U.buyer)).status, "refunded",
      `collection: the buyer's only paid sale was refunded and an unpaid legacy session kept the access: ${rc.text}`);

    const bun = await bundle(U.creator, { price_cents: 1500 });
    const b = await call("POST", `/api/drinks/bundles/${bun}/create-checkout`, "buyer", {});
    assert.equal(b.status, 201, b.text);
    const pay = fake.payOrder(b.json.squareOrderId);
    assert.equal((await call("GET", `/api/drinks/bundles/checkout-sessions/${b.json.checkoutSessionId}/status`, "buyer")).json?.status, "completed");
    await insert("drink_bundle_checkout_sessions", {
      user_id: U.buyer, bundle_id: bun, status: "completed", amount_cents: 1500, square_order_id: `ORDER_LEGACY_bundle_${t()}`,
      provider_reference_id: `drink_bundle_checkout:legacy-${t()}`, verified_at: new Date(),
    });
    const rb = await webhook(refund(pay.id, b.json.squareOrderId, 1500));
    assert.equal(rb.status, 200, rb.text);
    assert.equal((await one(`SELECT status FROM drink_bundle_purchases WHERE bundle_id = $1 AND user_id = $2`, bun, U.buyer)).status, "refunded",
      `bundle: the buyer's only paid sale was refunded and an unpaid legacy session kept the access: ${rb.text}`);
  });
  test("Q21 a claimed gift backs its claimant's purchase: refunding the claimant's own earlier sale leaves the access the gift paid for: collection and bundle", async () => {
    // Q19's rule from the gift side. The gift's ledger row is written at payment time, before anyone has claimed it (no purchase_id);
    // the claim fills it in, and only then does the gift count as a sale behind the claimant's purchase. For bundles the backing is the
    // gift's paid session, whose access is the claimant's through drink_gifts. Neither path had a test that would fail without it.
    const refund = (pay: { id: string; order_id?: string }, amount: number) => ({
      merchant_id: "MERCHANT_1", type: "refund.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
      data: { type: "refund", id: `REFUND_${t()}`, object: { refund: {
        id: `REFUND_${t()}`, status: "COMPLETED", payment_id: pay.id, order_id: pay.order_id, location_id: "LOC_1",
        amount_money: { amount, currency: "USD" }, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      } } },
    });
    for (const kind of ["collection", "bundle"] as const) {
      const amount = kind === "collection" ? 700 : 1500;
      const item = kind === "collection" ? await collection(U.creator, { price_cents: amount }) : await bundle(U.creator, { price_cents: amount });
      const purchase = async () => (await one(`SELECT status FROM drink_${kind}_purchases WHERE ${kind}_id = $1 AND user_id = $2`, item, U.buyer)).status;
      const buy = async (who: Who, body: Record<string, unknown> = {}) => {
        const c = await call("POST", `/api/drinks/${kind}s/${item}/create-checkout`, who, body);
        assert.equal(c.status, 201, `${kind}: ${c.text}`);
        const pay = fake.payOrder(c.json.squareOrderId);
        const polled = await call("GET", `/api/drinks/${kind}s/checkout-sessions/${c.json.checkoutSessionId}/status`, who);
        assert.equal(polled.json?.status, "completed", `${kind}: ${polled.text}`);
        return { session: c.json.checkoutSessionId as string, pay, giftCode: polled.json?.gift?.giftCode as string | undefined };
      };
      const own = await buy("buyer");
      const gift = await buy("stranger", { purchaseType: "gift" });
      assert.ok(gift.giftCode, `${kind}: no gift code`);
      const claimed = await realFetch(`${base()}/api/drinks/gifts/${encodeURIComponent(gift.giftCode!)}/claim`, { method: "POST", headers: testAuthHeader(U.buyer) });
      assert.equal(claimed.status, 200, `${kind}: ${await claimed.text()}`);
      if (kind === "collection") {
        const backing = await one(`SELECT l.purchase_id FROM drink_collection_sales_ledger l WHERE l.checkout_session_id = $1`, gift.session);
        const mine = await one(`SELECT id FROM drink_collection_purchases WHERE collection_id = $1 AND user_id = $2`, item, U.buyer);
        assert.equal(backing?.purchase_id, mine.id, "collection: the claim did not tie the gift's sale to the claimant's purchase");
      }

      assert.equal((await webhook(refund(own.pay, amount))).status, 200);
      assert.equal(await purchase(), "completed", `${kind}: refunding the claimant's own sale took away the access a claimed gift paid for`);
      // And when the gift is refunded too, nothing backs the purchase any more.
      assert.equal((await webhook(refund(gift.pay, amount))).status, 200);
      assert.equal(await purchase(), "refunded", `${kind}: with both sales refunded, the claimant kept the access`);
    }
  });

  test("Q22 a promo code is redeemed once per sale: a grant that re-runs (a refund that failed, a further payment event) does not count it again", async () => {
    // grantCollectionPurchase counted a redemption when its pre-transaction snapshot of the session was not 'completed'. A grant re-runs
    // on a refund that FAILED, and then the snapshot is 'refunded_pending', so one sale was counted twice and a code with a limit ran
    // out early: here a two-use code refused its second buyer after one sale.
    const col = await collection(U.creator, { price_cents: 1000 });
    const code = `TWICE${t()}`.toUpperCase();
    const promo = (await insert("drink_collection_promotions", { creator_user_id: U.creator, collection_id: col, code, discount_type: "percent", discount_value: 10, is_active: true, max_redemptions: 2 })).id as string;
    const redemptions = async () => Number((await one(`SELECT redemption_count FROM drink_collection_promotions WHERE id = $1`, promo)).redemption_count);
    const start = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", { promoCode: code });
    assert.equal(start.status, 201, start.text);
    assert.equal(start.json.amountCents, 900);
    const pay = fake.payOrder(start.json.squareOrderId);
    assert.equal((await call("GET", `/api/drinks/collections/checkout-sessions/${start.json.checkoutSessionId}/status`, "buyer")).json?.status, "completed");
    assert.equal(await redemptions(), 1, "the sale was not counted");

    const again = await webhook({ merchant_id: "MERCHANT_1", type: "payment.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
      data: { type: "payment", id: pay.id, object: { payment: { id: pay.id, order_id: pay.order_id, status: "COMPLETED", location_id: "LOC_1",
        amount_money: { amount: 900, currency: "USD" }, total_money: { amount: 900, currency: "USD" } } } } });
    assert.equal(again.status, 200, again.text);
    assert.equal(await redemptions(), 1, "a further payment event counted the same sale again");

    const refundId = `REFUND_${t()}`;
    const refund = (status: string) => webhook({ merchant_id: "MERCHANT_1", type: "refund.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
      data: { type: "refund", id: refundId, object: { refund: { id: refundId, status, payment_id: pay.id, order_id: pay.order_id, amount_money: { amount: 900, currency: "USD" } } } } });
    assert.equal((await refund("PENDING")).status, 200);
    assert.equal((await refund("FAILED")).status, 200);
    assert.equal((await one(`SELECT status FROM drink_collection_purchases WHERE collection_id = $1 AND user_id = $2`, col, U.buyer)).status, "completed", "the failed refund was not reversed");
    assert.equal(await redemptions(), 1, "a refund that failed counted the same sale's redemption a second time");

    // So the code's second use is still there for somebody else.
    const second = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "stranger", { promoCode: code });
    assert.equal(second.status, 201, `a two-use code was refused after one sale: ${second.text}`);
  });

  test("Q22c a sale whose refund was reported before it was ever granted, and then failed, is still counted once", async () => {
    // Codex P2 on #1668: a PENDING refund can reach a session the poll and the payment webhook have not granted yet. When that refund
    // FAILS, the grant that follows is the sale's first, though the status it holds is 'refunded_pending'. "First" therefore means
    // "this sale has no ledger row yet", which every grant writes in the same transaction, not any status.
    const col = await collection(U.creator, { price_cents: 1000 });
    const code = `LATE${t()}`.toUpperCase();
    const promo = (await insert("drink_collection_promotions", { creator_user_id: U.creator, collection_id: col, code, discount_type: "percent", discount_value: 10, is_active: true })).id as string;
    const start = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", { promoCode: code });
    assert.equal(start.status, 201, start.text);
    const pay = fake.payOrder(start.json.squareOrderId);
    const refundId = `REFUND_${t()}`;
    const refund = (status: string) => webhook({ merchant_id: "MERCHANT_1", type: "refund.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
      data: { type: "refund", id: refundId, object: { refund: { id: refundId, status, payment_id: pay.id, order_id: pay.order_id, amount_money: { amount: 900, currency: "USD" } } } } });
    const pending = await refund("PENDING");
    assert.equal(pending.status, 200, pending.text);
    assert.equal((await one(`SELECT status FROM drink_collection_checkout_sessions WHERE id = $1`, start.json.checkoutSessionId)).status, "refunded_pending",
      `the refund did not reach the ungranted session: ${pending.text}`);
    assert.equal((await refund("FAILED")).status, 200);
    assert.equal((await one(`SELECT status FROM drink_collection_purchases WHERE collection_id = $1 AND user_id = $2`, col, U.buyer))?.status, "completed", "the failed refund did not grant the sale");
    assert.equal(Number((await one(`SELECT redemption_count FROM drink_collection_promotions WHERE id = $1`, promo)).redemption_count), 1,
      "a discounted sale granted first by a failed refund's reversal was never counted");
  });

  test("Q22b the poll and the webhook granting one sale at the same moment count its promo redemption once", async () => {
    // Both read the session as 'pending' before their transactions. Made certain as in Q10: the test holds the session row, both grants
    // queue on it having read 'pending', and only then is it released. Deciding on the snapshot counted the sale twice.
    const col = await collection(U.creator, { price_cents: 1000 });
    const code = `ONCE${t()}`.toUpperCase();
    const promo = (await insert("drink_collection_promotions", { creator_user_id: U.creator, collection_id: col, code, discount_type: "percent", discount_value: 10, is_active: true })).id as string;
    const start = await call("POST", `/api/drinks/collections/${col}/create-checkout`, "buyer", { promoCode: code });
    assert.equal(start.status, 201, start.text);
    const pay = fake.payOrder(start.json.squareOrderId);
    const holder = await local.connect();
    try {
      await holder.query("BEGIN");
      await holder.query(`SELECT id FROM drink_collection_checkout_sessions WHERE id = $1 FOR NO KEY UPDATE`, [start.json.checkoutSessionId]);
      const poll = call("GET", `/api/drinks/collections/checkout-sessions/${start.json.checkoutSessionId}/status`, "buyer");
      assert.equal(await waitingOnLocks(1), 1, "the poll's grant should be waiting on the session row");
      const hook = webhook({ merchant_id: "MERCHANT_1", type: "payment.updated", event_id: `evt-${t()}`, created_at: new Date().toISOString(),
        data: { type: "payment", id: pay.id, object: { payment: { id: pay.id, order_id: pay.order_id, status: "COMPLETED", location_id: "LOC_1",
          amount_money: { amount: 900, currency: "USD" }, total_money: { amount: 900, currency: "USD" } } } } });
      assert.equal(await waitingOnLocks(2), 2, "the webhook's grant should be waiting too");
      const waiting = (await local.query(`SELECT query FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows.map((r) => String(r.query));
      assert.ok(waiting.every((q) => /drink_collection_checkout_sessions/.test(q) && !/webhook_events/.test(q)), JSON.stringify(waiting));
      await holder.query("COMMIT");
      const [p, h] = await Promise.all([poll, hook]);
      assert.equal(p.status, 200, p.text);
      assert.equal(h.status, 200, h.text);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
    assert.equal(Number((await one(`SELECT redemption_count FROM drink_collection_promotions WHERE id = $1`, promo)).redemption_count), 1,
      "two grants of one sale counted its promo redemption twice");
  });

  test("Q23 a holder overtaken before it reads the session writes nothing over the copy that overtook it, on every branch: collection and bundle", async () => {
    // Q16 proved the holder token on the payment-COMPLETED write only. The other twenty writes (session not found, item / buyer /
    // amount mismatch, refunded session, payment FAILED and CANCELED, order.*, refund.*, unsupported, and the 'processing' mark) share
    // heldEventRow but had no test: each one, reverted to event_id alone, left the suite green (measured 2026-12-12). Here copy A is
    // paused right after its claim, at the session lookup, by an ACCESS EXCLUSIVE lock on the sessions table; B overtakes the row; A
    // resumes and runs its branch to the end. B's row must come out exactly as B left it: 'processing', with no checkout session.
    // Three writes cannot be reached and so are not covered: the collection reconciler's collection_mismatch and user_mismatch, and
    // the bundle reconciler's user_mismatch. doesWebhookMatchSession already refuses a session whose metadata names another collection
    // or buyer, so those events end as session_not_found (the collection item- and buyer-mismatch cases below end there) and the
    // branches are dead code.
    const body = (type: string, dataType: string, object: Record<string, unknown>, eventId: string) => ({
      merchant_id: "MERCHANT_1", type, event_id: eventId, created_at: new Date().toISOString(), data: { type: dataType, id: String(object.id), object: { [dataType]: object } },
    });
    const payment = (pay: { id: string; order_id?: string }, amount: number, extra: Record<string, unknown> = {}) => ({
      id: pay.id, order_id: pay.order_id, status: "COMPLETED", location_id: "LOC_1",
      amount_money: { amount, currency: "USD" }, total_money: { amount, currency: "USD" }, ...extra,
    });
    type Case = { name: string; event: (ctx: { orderId: string; sessionId: string; amount: number; eventId: string; kind: "collection" | "bundle" }) => Promise<unknown> };
    const cases: Case[] = [
      { name: "session not found", event: async ({ amount, eventId }) =>
        body("payment.updated", "payment", payment({ id: `PAY_NONE_${t()}`, order_id: `ORDER_NONE_${t()}` }, amount), eventId) },
      { name: "item mismatch", event: async ({ orderId, amount, eventId, kind }) =>
        body("payment.updated", "payment", payment(fake.payOrder(orderId), amount, { metadata: { [kind === "bundle" ? "bundleId" : "collectionId"]: randomUUID() } }), eventId) },
      { name: "buyer mismatch", event: async ({ orderId, amount, eventId }) =>
        body("payment.updated", "payment", payment(fake.payOrder(orderId), amount, { metadata: { userId: U.stranger } }), eventId) },
      { name: "amount below the price", event: async ({ orderId, amount, eventId }) =>
        body("payment.updated", "payment", payment(fake.payOrder(orderId), amount - 1), eventId) },
      { name: "session already refunded", event: async ({ orderId, sessionId, amount, eventId, kind }) => {
        await local.query(`UPDATE drink_${kind}_checkout_sessions SET status = 'refunded' WHERE id = $1`, [sessionId]);
        return body("payment.updated", "payment", payment(fake.payOrder(orderId), amount), eventId);
      } },
      { name: "payment FAILED", event: async ({ orderId, amount, eventId }) =>
        body("payment.updated", "payment", payment({ id: `PAY_${t()}`, order_id: orderId }, amount, { status: "FAILED" }), eventId) },
      { name: "payment CANCELED", event: async ({ orderId, amount, eventId }) =>
        body("payment.updated", "payment", payment({ id: `PAY_${t()}`, order_id: orderId }, amount, { status: "CANCELED" }), eventId) },
      { name: "order.updated", event: async ({ orderId, eventId }) =>
        body("order.updated", "order_updated", { id: orderId, order_id: orderId, version: 2, location_id: "LOC_1", state: "OPEN" }, eventId) },
      { name: "refund.updated", event: async ({ orderId, amount, eventId }) => {
        const pay = fake.payOrder(orderId);
        return body("refund.updated", "refund", { id: `REFUND_${t()}`, status: "COMPLETED", payment_id: pay.id, order_id: orderId, location_id: "LOC_1", amount_money: { amount, currency: "USD" } }, eventId);
      } },
      { name: "unsupported event type", event: async ({ orderId, amount, eventId }) =>
        body("invoice.updated", "payment", payment({ id: `PAY_${t()}`, order_id: orderId }, amount), eventId) },
    ];
    for (const kind of ["collection", "bundle"] as const) {
      const isBundle = kind === "bundle";
      const events = `drink_${kind}_square_webhook_events`;
      const sessions = `drink_${kind}_checkout_sessions`;
      const amount = isBundle ? 1500 : 700;
      for (const c of cases) {
        const label = `${kind}, ${c.name}`;
        const id = isBundle ? await bundle(U.creator, { price_cents: amount }) : await collection(U.creator, { price_cents: amount });
        const checkout = await call("POST", `/api/drinks/${kind}s/${id}/create-checkout`, "buyer", {});
        assert.equal(checkout.status, 201, `${label}: ${checkout.text}`);
        const eventId = `evt-overtaken-early-${t()}`;
        const payload = await c.event({ orderId: checkout.json.squareOrderId, sessionId: checkout.json.checkoutSessionId, amount, eventId, kind });
        // To reach the bundle reconciler, the collection side must already have found no session for this event (as in Q16).
        if (isBundle) await local.query(`INSERT INTO drink_collection_square_webhook_events (event_id, event_type, status) VALUES ($1, 'payment.updated', 'ignored')`, [eventId]);
        // A is a retry of a delivery that failed (Q11), so its claim is the reclaiming UPDATE. A first delivery's INSERT would itself wait
        // on the sessions table lock (the row's foreign key), before it held anything.
        await local.query(`INSERT INTO ${events} (event_id, event_type, status) VALUES ($1, $2, 'failed')`, [eventId, (payload as { type: string }).type]);
        const holder = await local.connect();
        try {
          await holder.query("BEGIN");
          await holder.query(`LOCK TABLE ${sessions} IN ACCESS EXCLUSIVE MODE`);
          const a = webhook(payload);
          assert.equal(await waitingOnLocks(1), 1, `${label}: copy A should be waiting on the sessions table`);
          const waiting = (await local.query(`SELECT query FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows.map((r) => String(r.query));
          assert.ok(waiting.every((q) => q.includes(sessions) && !/webhook_events/.test(q)), `${label}: ${JSON.stringify(waiting)}`);
          assert.equal((await one(`SELECT status FROM ${events} WHERE event_id = $1`, eventId))?.status, "received", `${label}: A should hold the row, unread`);
          // B overtakes: a newer claim on the same row, and B has marked it processing but not yet found its session.
          await local.query(`UPDATE ${events} SET claimed_at = claimed_at + interval '10 minutes', status = 'processing' WHERE event_id = $1`, [eventId]);
          await holder.query("COMMIT");
          const aResult = await a;
          assert.equal(aResult.status, 200, `${label}: copy A was meant to run to the end: ${aResult.text}`);
        } finally {
          await holder.query("ROLLBACK").catch(() => undefined);
          holder.release();
        }
        const row = await one(`SELECT status, checkout_session_id FROM ${events} WHERE event_id = $1`, eventId);
        assert.deepEqual({ status: row.status, checkoutSessionId: row.checkout_session_id }, { status: "processing", checkoutSessionId: null },
          `${label}: a holder that was overtaken wrote over the row of the copy that overtook it`);
      }
    }
  });

  test("Q24 a Square mismatch permanently revokes only that checkout, even across status updates, completion and polling", async () => {
    for (const kind of ["collection", "bundle"] as const) {
      const gift = kind === "bundle";
      const id = gift ? await bundle(U.creator) : await collection(U.creator);
      const amount = gift ? 1500 : 700;
      const path = `/api/drinks/${kind}s`;
      const start = await call("POST", `${path}/${id}/create-checkout`, "buyer", gift ? { purchaseType: "gift" } : {});
      assert.equal(start.status, 201, start.text);
      const { checkoutSessionId, squareOrderId } = start.json;
      const pay = fake.payOrder(squareOrderId);
      const poll = (session = checkoutSessionId) => call("GET", `${path}/checkout-sessions/${session}/status`, "buyer");
      const paid = await poll();
      assert.equal(paid.json.status, "completed", paid.text);
      if (gift) {
        const claim = await call("POST", `/api/drinks/gifts/${paid.json.gift.giftCode}/claim`, "stranger");
        assert.equal(claim.status, 200, claim.text);
      }

      const money = { amount, currency: "USD" };
      let refundId = `REFUND_${t()}`;
      const send = async (type: string, object: Record<string, unknown>) => {
        const response = await webhook({
          merchant_id: "MERCHANT_1", type: `${type}.updated`, event_id: `evt-${t()}`, created_at: new Date().toISOString(),
          data: { type, id: object.id, object: { [type]: { order_id: squareOrderId, amount_money: money, ...object } } },
        });
        assert.equal(response.status, 200, response.text);
        return JSON.parse(response.text).result;
      };
      const assertRevoked = async () => {
        assert.equal((await one(`SELECT status FROM drink_${kind}_checkout_sessions WHERE id = $1`, checkoutSessionId)).status, "revoked");
        assert.equal(await count(`SELECT count(*) n FROM drink_${kind}_purchases WHERE ${kind}_id = $1 AND status = 'completed'`, id), 0);
        if (gift) assert.equal((await one("SELECT status FROM drink_gifts WHERE gift_code = $1", paid.json.gift.giftCode)).status, "revoked");
      };
      // The same refund sequence is reversible before a mismatch.
      const refund = (status: string) => send("refund", { id: refundId, payment_id: pay.id, status });
      await refund("PENDING");
      assert.equal((await poll()).json.status, "refunded_pending");
      await refund("FAILED");
      assert.equal((await poll()).json.status, "completed");
      assert.equal(await count(`SELECT count(*) n FROM drink_${kind}_purchases WHERE ${kind}_id = $1 AND user_id = $2 AND status = 'completed'`,
        id, gift ? U.stranger : U.buyer), 1);
      refundId = `REFUND_${t()}`;

      const mismatch = await send("payment", { id: pay.id, status: "COMPLETED",
        amount_money: gift ? { amount, currency: "CAD" } : { amount: amount - 1, currency: "USD" } });
      assert.equal(mismatch.reason, gift ? "currency_mismatch" : "amount_mismatch");
      await assertRevoked();
      for (const status of ["FAILED", "CANCELED"]) {
        assert.equal((await send("payment", { id: pay.id, status })).status, "revoked");
        await assertRevoked();
      }
      await send("order", { id: squareOrderId, state: "CANCELED" });
      await assertRevoked();
      for (const status of ["PENDING", "FAILED", "COMPLETED"]) {
        await refund(status);
        await assertRevoked();
      }
      assert.equal((await send("payment", { id: pay.id, status: "COMPLETED" })).status, "revoked");
      await assertRevoked();
      const order = await send("order", { id: squareOrderId, state: "COMPLETED", tenders: [{ payment_id: pay.id, amount_money: money }] });
      assert.equal(order.status, "revoked");
      await assertRevoked();
      const after = await poll();
      assert.equal(after.json.status, "revoked", after.text);
      assert.equal(after.json.owned, false);
      await assertRevoked();

      // A new payment for the same item still works.
      const fresh = await call("POST", `${path}/${id}/create-checkout`, "buyer", {});
      assert.equal(fresh.status, 201, fresh.text);
      fake.payOrder(fresh.json.squareOrderId);
      const valid = await poll(fresh.json.checkoutSessionId);
      assert.equal(valid.json.status, "completed", valid.text);
      assert.equal(valid.json.owned, true);
      assert.equal((await poll()).json.status, "revoked");
    }
  });

  /** A creator with an active monthly plan, for Q25. */
  const membershipCreator = async (label: string) => {
    const creator = `xq-creator-${label}-${t()}`;
    await insert("users", { id: creator, username: creator, email: `${creator}@test.invalid`, display_name: `Creator ${label}` });
    await insert("creator_membership_plans", { creator_user_id: creator, slug: `plan-${t()}`, name: "Bar Club", price_cents: 900, billing_interval: "monthly", is_active: true });
    return creator;
  };
  /** payment.updated exactly as Square sends one: snake_case, the payment under data.object.payment. */
  const paymentUpdated = (pay: { id: string; order_id?: string; status?: string; refunded_money?: unknown }, eventId = `evt-${t()}`) => ({
    merchant_id: "MERCHANT_1", type: "payment.updated", event_id: eventId, created_at: new Date().toISOString(),
    data: { type: "payment", id: pay.id, object: { payment: {
      id: pay.id, order_id: pay.order_id, status: pay.status ?? "COMPLETED", location_id: "LOC_1",
      amount_money: { amount: 900, currency: "USD" }, total_money: { amount: 900, currency: "USD" },
      ...(pay.refunded_money ? { refunded_money: pay.refunded_money } : {}),
    } } },
  });
  const membershipOf = (creator: string) => one(`SELECT * FROM creator_memberships WHERE user_id = $1 AND creator_user_id = $2`, U.buyer, creator);
  const membershipSales = (creator: string) => count(`SELECT count(*) n FROM creator_membership_sales_ledger WHERE user_id = $1 AND creator_user_id = $2`, U.buyer, creator);

  test("Q25 a membership paid in a tab the member closed is credited by Square's webhook, without the member's browser, and only for what Square says was paid", async () => {
    // Before: only the member's own poll of the status route credited a membership, and that poll reads only the LATEST session. A member
    // who paid, closed the tab, and later opened (and abandoned) a second checkout was never credited at all.
    const creator = await membershipCreator("hook");
    const paid = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    assert.equal(paid.status, 201, paid.text);
    const pay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, paid.json.checkoutSessionId)).square_order_id);
    const later = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    assert.equal(later.status, 201, later.text);
    // The walk-around this closes, shown first: the poll the creator's page makes (no session id) never sees the paid session.
    const poll = await call("GET", `/api/drinks/creators/${creator}/membership/status`, "buyer");
    assert.notEqual(poll.json.membership?.status, "active", `expected the latest-session poll to miss the paid session: ${poll.text}`);
    assert.equal(await membershipSales(creator), 0);

    const eventId = `evt-${t()}`;
    const delivered = await webhook(paymentUpdated(pay, eventId));
    assert.equal(delivered.status, 200, delivered.text);
    const granted = await membershipOf(creator);
    assert.equal(granted?.status, "active", `the webhook did not credit a paid membership: ${delivered.text}`);
    assert.equal(await membershipSales(creator), 1);
    assert.equal((await one(`SELECT status FROM creator_membership_checkout_sessions WHERE id = $1`, paid.json.checkoutSessionId)).status, "completed");

    // Square delivers at least once: the same event again, and a different event for the same payment, change nothing.
    for (const again of [paymentUpdated(pay, eventId), paymentUpdated(pay)]) {
      assert.equal((await webhook(again)).status, 200);
      assert.equal(await membershipSales(creator), 1, "a repeated delivery recorded a second sale");
      assert.equal(new Date((await membershipOf(creator)).ends_at).getTime(), new Date(granted.ends_at).getTime(), "a repeated delivery extended the period");
    }

    // The body is not evidence: a payment.updated claiming COMPLETED for an order Square has not been paid grants nothing.
    const other = await membershipCreator("hook-lie");
    const unpaid = await call("POST", `/api/drinks/creators/${other}/membership/create-checkout`, "buyer", {});
    const orderId = (await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, unpaid.json.checkoutSessionId)).square_order_id;
    const lie = await webhook(paymentUpdated({ id: `PAYMENT_FORGED_${t()}`, order_id: orderId }));
    assert.equal(lie.status, 200, lie.text);
    assert.equal(await membershipOf(other), null, `a webhook body was taken as payment: ${lie.text}`);
    assert.equal(await count(`SELECT count(*) n FROM creator_membership_sales_ledger WHERE creator_user_id = $1`, other), 0);
  });

  test("Q25b a membership delivery that fails part-way is credited when Square retries it", async () => {
    // The collection and bundle reconcilers record every event they see. On the retry the bundle reconciler found its own 'ignored' row
    // and answered "duplicate", so the event never reached the membership reconciler again: one Square blip lost the credit for good.
    const creator = await membershipCreator("retry");
    const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    const pay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, start.json.checkoutSessionId)).square_order_id);
    const event = paymentUpdated(pay);
    fake.state.evidenceFailure = 503;
    let first: { status: number; text: string };
    try {
      first = await webhook(event);
    } finally {
      fake.state.evidenceFailure = undefined;
    }
    assert.equal(first.status, 500, `a delivery whose Square readback failed must not be acknowledged: ${first.text}`);
    assert.equal(await membershipOf(creator), null);

    const retry = await webhook(event);
    assert.equal(retry.status, 200, retry.text);
    assert.equal((await membershipOf(creator))?.status, "active", `Square's retry was not credited: ${retry.text}`);
    assert.equal(await membershipSales(creator), 1);
  });

  test("Q25c a membership payment refunded before it was ever credited is never granted: not by the refund's payment.updated, not by a poll", async () => {
    // A refund leaves the payment COMPLETED and adds refunded_money, and the order stays COMPLETED. The verifier read only those, so the
    // payment.updated that Square sends alongside a refund would have granted the refunded membership (and the member's next poll did).
    const creator = await membershipCreator("refunded");
    const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    const pay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, start.json.checkoutSessionId)).square_order_id);
    fake.payments.get(pay.id)!.refunded_money = { amount: 900, currency: "USD" };

    const hook = await webhook(paymentUpdated({ ...pay, refunded_money: { amount: 900, currency: "USD" } }));
    assert.equal(hook.status, 200, hook.text);
    assert.equal(await membershipOf(creator), null, `a refunded membership payment was granted by the webhook: ${hook.text}`);
    const polled = await call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${start.json.checkoutSessionId}`, "buyer");
    assert.equal(polled.status, 200, polled.text);
    assert.notEqual(polled.json.membership?.status, "active", `a refunded membership payment was granted by the poll: ${polled.text}`);
    assert.equal(polled.json.checkout?.status, "failed", polled.text);
    assert.equal(await membershipOf(creator), null);
    assert.equal(await membershipSales(creator), 0);
  });

  /** A refund Square holds against `pay`, listed on the payment as Square lists it. */
  const squareRefund = (pay: { id: string }, status: string) => {
    const id = `REFUND_M_${t()}`;
    fake.refunds.set(id, { id, payment_id: pay.id, status, amount_money: { amount: 900, currency: "USD" } });
    const payment = fake.payments.get(pay.id)!;
    payment.refund_ids = [...(payment.refund_ids ?? []), id];
    return fake.refunds.get(id)!;
  };
  /** refund.created / refund.updated exactly as Square sends one. `orderId` null leaves order_id out of the body. */
  const refundEvent = (type: "refund.created" | "refund.updated", refund: { id: string; payment_id: string; status: string }, orderId: string | null) => ({
    merchant_id: "MERCHANT_1", type, event_id: `evt-${t()}`, created_at: new Date().toISOString(),
    data: { type: "refund", id: refund.id, object: { refund: {
      id: refund.id, status: refund.status, payment_id: refund.payment_id, ...(orderId ? { order_id: orderId } : {}),
      amount_money: { amount: 900, currency: "USD" },
    } } },
  });
  const membershipSale = (sessionId: string) => one(`SELECT status FROM creator_membership_sales_ledger WHERE checkout_session_id = $1`, sessionId);
  /** Whether the member's membership grants access now, judged in SQL: `ends_at` is UTC wall-clock (as Drizzle writes it), and this raw pool
   *  would parse it as the machine's local time. */
  const accessActive = async (creator: string) => Boolean((await one(
    `SELECT (status IN ('active', 'canceled') AND (ends_at IS NULL OR ends_at > (NOW() AT TIME ZONE 'UTC'))) AS on_now
       FROM creator_memberships WHERE user_id = $1 AND creator_user_id = $2`, U.buyer, creator))?.on_now);

  test("Q25d a membership refunded after it was credited ends now, on Square's word that the refund completed, and is never credited again", async () => {
    // Before 2026-12-18 a refund event for a membership was acknowledged and nothing changed: the member kept the whole period they had
    // been refunded for, and the creator's dashboard kept the sale. Collections and bundles revoke on a completed refund; so does this now.
    const creator = await membershipCreator("refund-event");
    const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    const sessionId = start.json.checkoutSessionId as string;
    const pay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, sessionId)).square_order_id);
    assert.equal((await webhook(paymentUpdated(pay))).status, 200);
    assert.equal((await membershipOf(creator))?.status, "active");

    // The body is not evidence: a refund Square does not hold, claimed COMPLETED, ends nothing.
    const forged = await webhook(refundEvent("refund.updated", { id: `REFUND_FORGED_${t()}`, payment_id: pay.id, status: "COMPLETED" }, pay.order_id!));
    assert.equal(forged.status, 200, forged.text);
    assert.ok(await accessActive(creator), `a refund Square does not hold ended the membership: ${forged.text}`);

    // A refund still PENDING at Square ends nothing yet (decision 3 of the record: it may still fail).
    const refund = squareRefund(pay, "PENDING");
    const pending = await webhook(refundEvent("refund.created", { ...refund, status: "COMPLETED" }, pay.order_id!));
    assert.equal(pending.status, 200, pending.text);
    assert.ok(await accessActive(creator), `a pending refund ended the membership: ${pending.text}`);
    assert.equal((await membershipSale(sessionId)).status, "completed");

    // Square completes it. This delivery names a return order, not the sale's own, so the session must be found by the refunded payment.
    refund.status = "COMPLETED";
    fake.payments.get(pay.id)!.refunded_money = { amount: 900, currency: "USD" };
    const done = await webhook(refundEvent("refund.updated", refund, `RETURN_ORDER_${t()}`));
    assert.equal(done.status, 200, done.text);
    const ended = await membershipOf(creator);
    assert.equal(ended?.status, "expired", `a completed refund did not end the membership: ${done.text}`);
    assert.ok(!(await accessActive(creator)), "the refunded membership still grants access");
    assert.equal((await one(`SELECT ends_at <= (NOW() AT TIME ZONE 'UTC') AS ended FROM creator_memberships WHERE id = $1`, ended.id)).ended, true,
      "the refunded period was not ended now");
    assert.equal((await membershipSale(sessionId)).status, "refunded", "the refunded sale still counts as revenue");
    assert.equal(await membershipSales(creator), 1);
    const dashboard = await call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${sessionId}`, "buyer");
    assert.equal(dashboard.status, 200, dashboard.text);
    assert.notEqual(dashboard.json.membership?.status, "active", `the member's own poll re-granted a refunded membership: ${dashboard.text}`);

    // Square delivers at least once, and the payment's own payment.updated comes too: none of it credits the refunded period again.
    for (const again of [refundEvent("refund.updated", refund, pay.order_id!), paymentUpdated({ ...pay, refunded_money: { amount: 900, currency: "USD" } }), paymentUpdated(pay)]) {
      assert.equal((await webhook(again)).status, 200);
      assert.ok(!await accessActive(creator), "a repeated delivery revived a refunded membership");
      assert.equal(await membershipSales(creator), 1);
    }
    assert.equal((await one(`SELECT status FROM creator_membership_checkout_sessions WHERE id = $1`, sessionId)).status, "completed",
      "the refunded session must stay spent, or a later poll would grant its COMPLETED order again");

    // The member can still buy a new period.
    const fresh = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    assert.equal(fresh.status, 201, fresh.text);
    const freshPay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, fresh.json.checkoutSessionId)).square_order_id);
    assert.equal((await webhook(paymentUpdated(freshPay))).status, 200);
    assert.ok(await accessActive(creator), "a new payment after a refund was not credited");
    assert.equal((await membershipSale(fresh.json.checkoutSessionId)).status, "completed");
  });

  test("Q25d2 a refund of an earlier period, after the member has paid for a new one, ends only the refunded sale and not the period they have now", async () => {
    const creator = await membershipCreator("refund-old");
    const first = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    const firstPay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, first.json.checkoutSessionId)).square_order_id);
    assert.equal((await webhook(paymentUpdated(firstPay))).status, 200);
    // The first period runs out, and the member pays again.
    await local.query(`UPDATE creator_memberships SET ends_at = NOW() - INTERVAL '1 day' WHERE user_id = $1 AND creator_user_id = $2`, [U.buyer, creator]);
    const second = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    const secondPay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, second.json.checkoutSessionId)).square_order_id);
    assert.equal((await webhook(paymentUpdated(secondPay))).status, 200);
    const current = await membershipOf(creator);
    assert.ok(await accessActive(creator), "the second period was not credited");

    const refund = squareRefund(firstPay, "COMPLETED");
    // This delivery carries no order_id at all: found by the payment.
    const r = await webhook(refundEvent("refund.updated", refund, null));
    assert.equal(r.status, 200, r.text);
    const after = await membershipOf(creator);
    assert.ok(await accessActive(creator), `refunding the earlier period ended the one the member has now: ${r.text}`);
    assert.equal(new Date(after.ends_at).getTime(), new Date(current.ends_at).getTime());
    assert.equal((await membershipSale(first.json.checkoutSessionId)).status, "refunded");
    assert.equal((await membershipSale(second.json.checkoutSessionId)).status, "completed");
  });

  test("Q25d3 a membership refund whose payment or refund Square cannot read right now is retried, not acknowledged, and ends the membership when it is read", async () => {
    const creator = await membershipCreator("refund-blip");
    const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    const pay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, start.json.checkoutSessionId)).square_order_id);
    assert.equal((await webhook(paymentUpdated(pay))).status, 200);
    const refund = squareRefund(pay, "COMPLETED");
    const event = refundEvent("refund.updated", refund, pay.order_id!);
    fake.state.paymentReadFailure = 503;
    let blip: { status: number; text: string };
    try {
      blip = await webhook(event);
    } finally {
      fake.state.paymentReadFailure = undefined;
    }
    assert.equal(blip.status, 500, `a refund whose payment could not be read was acknowledged, so Square would never retry it: ${blip.text}`);
    assert.ok(await accessActive(creator));
    fake.state.refundReadFailure = 503;
    let refundBlip: { status: number; text: string };
    try {
      refundBlip = await webhook(event);
    } finally {
      fake.state.refundReadFailure = undefined;
    }
    assert.equal(refundBlip.status, 500, `a refund Square could not be read for was acknowledged: ${refundBlip.text}`);
    assert.ok(await accessActive(creator));
    const retry = await webhook(event);
    assert.equal(retry.status, 200, retry.text);
    assert.ok(!await accessActive(creator), `Square's retry of a completed refund did not end the membership: ${retry.text}`);
  });

  test("Q25d4 a refund whose own event was missed (handled while the grant was in flight, or lost) still ends the membership on the payment.updated that follows it", async () => {
    // The refund event can arrive while the grant is between reading Square and committing: it finds the session not credited and is
    // acknowledged, and the grant then commits a refunded period. Square's payment.updated, which carries refunded_money, comes after.
    const creator = await membershipCreator("refund-missed");
    const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    const pay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, start.json.checkoutSessionId)).square_order_id);
    assert.equal((await webhook(paymentUpdated(pay))).status, 200);
    assert.ok(await accessActive(creator));
    squareRefund(pay, "COMPLETED");
    fake.payments.get(pay.id)!.refunded_money = { amount: 900, currency: "USD" };
    const r = await webhook(paymentUpdated({ ...pay, refunded_money: { amount: 900, currency: "USD" } }));
    assert.equal(r.status, 200, r.text);
    assert.ok(!(await accessActive(creator)), `a refunded membership survived its payment.updated: ${r.text}`);
    assert.equal((await membershipSale(start.json.checkoutSessionId)).status, "refunded");

    // A payment.updated that merely CLAIMS refunded_money, for a payment Square holds no refund on, ends nothing.
    const other = await membershipCreator("refund-claimed");
    const second = await call("POST", `/api/drinks/creators/${other}/membership/create-checkout`, "buyer", {});
    const otherPay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, second.json.checkoutSessionId)).square_order_id);
    assert.equal((await webhook(paymentUpdated(otherPay))).status, 200);
    const claim = await webhook(paymentUpdated({ ...otherPay, refunded_money: { amount: 900, currency: "USD" } }));
    assert.equal(claim.status, 200, claim.text);
    assert.ok(await accessActive(other), `a body's refunded_money was taken as a refund: ${claim.text}`);
  });

  /** Waits (bounded) until `n` backends in this scratch database are waiting on a lock. Not an assertion: the outcome is. */
  const lockWaiters = async (n: number) => {
    for (let i = 0; i < 300; i += 1) {
      const waiting = await count(`SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()`);
      if (waiting >= n) return waiting;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return count(`SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()`);
  };

  test("Q25d5 a refund that completes while the grant is in flight ends the membership, whichever of the two commits first", async () => {
    // Independent review on #1774: the refund's event found the session not yet credited and was acknowledged, the refund's payment.updated
    // marked it 'failed', and then the grant, which had read Square before the refund, committed over 'failed'. A refunded period stayed
    // granted and nothing would ever retry it.
    const sessionFor = async (label: string) => {
      const creator = await membershipCreator(label);
      const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
      const sessionId = start.json.checkoutSessionId as string;
      const pay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, sessionId)).square_order_id);
      return { creator, sessionId, pay };
    };

    // 1. The grant commits first. Hold the session row so the grant (already past its Square read) waits, then let the refund land and be
    //    delivered; it queues behind the grant, and must end the membership once the grant has committed.
    {
      const { creator, sessionId, pay } = await sessionFor("race-grant-first");
      const holder = await local.connect();
      let grant: Promise<{ status: number; text: string }>;
      let refundDelivery: Promise<{ status: number; text: string }>;
      try {
        await holder.query("BEGIN");
        await holder.query(`SELECT 1 FROM creator_membership_checkout_sessions WHERE id = $1 FOR UPDATE`, [sessionId]);
        grant = webhook(paymentUpdated(pay));
        assert.ok((await lockWaiters(1)) >= 1, "the grant never reached the session lock");
        const refund = squareRefund(pay, "COMPLETED");
        fake.payments.get(pay.id)!.refunded_money = { amount: 900, currency: "USD" };
        refundDelivery = webhook(refundEvent("refund.updated", refund, pay.order_id!));
        await lockWaiters(2);
      } finally {
        await holder.query("ROLLBACK");
        holder.release();
      }
      const [g, r] = await Promise.all([grant!, refundDelivery!]);
      assert.equal(g.status, 200, g.text);
      assert.equal(r.status, 200, r.text);
      assert.ok(!(await accessActive(creator)), `a refund that completed while the grant was in flight left the period granted: ${r.text}`);
      assert.equal((await membershipSale(sessionId)).status, "refunded");
    }

    // 2. The refund is seen first. The grant read the payment before the refund; the refund's delivery then marks the session refunded,
    //    and the grant, committing late on its stale read, must refuse.
    {
      const { creator, sessionId, pay } = await sessionFor("race-refund-first");
      fake.state.paymentReadDelayMs = 2000;
      let grant: Promise<{ status: number; text: string }>;
      try {
        grant = webhook(paymentUpdated(pay));
        // The collection reconciler reads this payment first; the grant's own read is the one after the membership verifier's ORDER read.
        const verifierPaymentRead = () => {
          const orderRead = fake.requests.findIndex((q) => q.method === "GET" && q.path === `/v2/orders/${pay.order_id}`);
          return orderRead >= 0 && fake.requests.slice(orderRead).some((q) => q.method === "GET" && q.path === `/v2/payments/${pay.id}`);
        };
        for (let i = 0; i < 500 && !verifierPaymentRead(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
        assert.ok(verifierPaymentRead(), "the grant never read the payment");
      } finally {
        fake.state.paymentReadDelayMs = undefined;
      }
      const refund = squareRefund(pay, "COMPLETED");
      fake.payments.get(pay.id)!.refunded_money = { amount: 900, currency: "USD" };
      const r = await webhook(refundEvent("refund.updated", refund, pay.order_id!));
      assert.equal(r.status, 200, r.text);
      const g = await grant!;
      assert.equal(g.status, 200, g.text);
      assert.ok(!(await accessActive(creator)), `a grant that read Square before the refund committed a refunded period: ${g.text}`);
      assert.equal(await membershipSales(creator), 0, "a refunded payment was recorded as a sale");
      assert.equal((await one(`SELECT status FROM creator_membership_checkout_sessions WHERE id = $1`, sessionId)).status, "failed");
    }
  });

  test("Q25e a completed order whose payment Square cannot read right now is not granted: the webhook is retried, and a refund it would have hidden is still seen", async () => {
    // Independent review on #1769: fetchSquareOrderVerification swallows a failed payments.get and carries on with no payment, and
    // parseSquareOrderState treats "no payment" as paid when the order is COMPLETED. So the refund guard read nothing, and a refunded
    // membership was granted whenever the payment read failed -- on the refund's own payment.updated, answered 200 and never retried.
    const creator = await membershipCreator("unreadable");
    const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    const pay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, start.json.checkoutSessionId)).square_order_id);
    fake.payments.get(pay.id)!.refunded_money = { amount: 900, currency: "USD" };
    const event = paymentUpdated({ ...pay, refunded_money: { amount: 900, currency: "USD" } });
    fake.state.paymentReadFailure = 503;
    let blip: { status: number; text: string };
    let polled: Awaited<ReturnType<typeof call>>;
    try {
      blip = await webhook(event);
      polled = await call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${start.json.checkoutSessionId}`, "buyer");
    } finally {
      fake.state.paymentReadFailure = undefined;
    }
    assert.equal(blip.status, 500, `a delivery whose payment could not be read was acknowledged: ${blip.text}`);
    assert.equal(polled.status, 200, polled.text);
    assert.equal(polled.json.checkout?.status, "pending", `the poll should wait for a readable payment: ${polled.text}`);
    assert.equal(await membershipOf(creator), null, "a membership was granted on an order whose payment could not be read");

    const retry = await webhook(event);
    assert.equal(retry.status, 200, retry.text);
    assert.equal(await membershipOf(creator), null, `the retry granted a refunded payment: ${retry.text}`);
    assert.equal((await one(`SELECT status FROM creator_membership_checkout_sessions WHERE id = $1`, start.json.checkoutSessionId)).status, "failed");
  });

  test("Q25f a poll that read the order before the webhook granted it does not write the session back to pending, so it stays spent and a cancellation stands", async () => {
    // Independent review on #1769: the verifier reads Square, then writes, keyed only by id. A poll that read the order while it was
    // still OPEN, finishing after the webhook had granted, wrote status 'pending' over 'completed'. The session then failed the spent test
    // (status completed AND a sale), so after the member cancelled, the next poll re-read the COMPLETED order and revived it: Q4's bug.
    const creator = await membershipCreator("race");
    const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    const sessionId = start.json.checkoutSessionId as string;
    const orderId = (await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, sessionId)).square_order_id;
    fake.state.orderReadDelayMs = 1500;
    const slowPoll = call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${sessionId}`, "buyer");
    try {
      // Wait until the poll's order read has reached the fake (it answers with the order as it stood then: OPEN).
      for (let i = 0; i < 200 && !fake.requests.some((r) => r.method === "GET" && r.path === `/v2/orders/${orderId}`); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.ok(fake.requests.some((r) => r.method === "GET" && r.path === `/v2/orders/${orderId}`), "the poll never asked Square for the order");
      fake.state.orderReadDelayMs = undefined;
      const pay = fake.payOrder(orderId);
      const hook = await webhook(paymentUpdated(pay));
      assert.equal(hook.status, 200, hook.text);
      assert.equal((await membershipOf(creator))?.status, "active", "the webhook did not grant");
    } finally {
      fake.state.orderReadDelayMs = undefined;
    }
    const stale = await slowPoll;
    assert.equal(stale.status, 200, stale.text);
    assert.equal((await one(`SELECT status FROM creator_membership_checkout_sessions WHERE id = $1`, sessionId)).status, "completed",
      "a poll that read the order before payment wrote the granted session back to pending");

    await local.query(`UPDATE creator_memberships SET status = 'canceled', canceled_at = NOW() WHERE user_id = $1 AND creator_user_id = $2`, [U.buyer, creator]);
    const after = await call("GET", `/api/drinks/creators/${creator}/membership/status`, "buyer");
    assert.equal(after.status, 200, after.text);
    assert.equal((await membershipOf(creator))?.status, "canceled", `a cancelled membership was revived by the next poll: ${after.text}`);
    assert.equal(await membershipSales(creator), 1);
  });

  /** Days of access left, judged in SQL (ends_at is UTC wall-clock; this raw pool would read it as local time). */
  const daysLeft = async (creator: string) => Number((await one(
    `SELECT EXTRACT(EPOCH FROM (ends_at - (NOW() AT TIME ZONE 'UTC'))) / 86400 AS d FROM creator_memberships WHERE user_id = $1 AND creator_user_id = $2`,
    U.buyer, creator))?.d);
  /** Two checkouts opened before either is paid (two tabs): create-checkout refuses a member who is already active. */
  const twoCheckouts = async (creator: string) => {
    const sessions = [];
    for (let i = 0; i < 2; i += 1) {
      const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
      assert.equal(start.status, 201, start.text);
      sessions.push(start.json.checkoutSessionId as string);
    }
    const payOf = async (sessionId: string) =>
      fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, sessionId)).square_order_id);
    return { first: sessions[0], second: sessions[1], payOf };
  };
  const ONE_PERIOD = [27, 32] as const;
  const TWO_PERIODS = [55, 63] as const;
  const within = (days: number, [lo, hi]: readonly [number, number], message: string) => assert.ok(days > lo && days < hi, `${message} (${days.toFixed(2)} days left)`);

  test("Q26 a second checkout paid while the member is already active extends the period by what it bought, on the webhook and on the poll", async () => {
    // Decision 2 of the record (2026-12-18). Before: the "already a member" branch answered every further session 'completed' without
    // asking Square, so a member who paid in two tabs was charged twice and given one period. The second payment was credited only if
    // something happened to verify that session again after the first period ran out, and then only from that day.
    const creator = await membershipCreator("stack-hook");
    const { first, second, payOf } = await twoCheckouts(creator);
    assert.equal((await webhook(paymentUpdated(await payOf(first)))).status, 200);
    within(await daysLeft(creator), ONE_PERIOD, "the first payment did not buy one period");
    const secondPay = await payOf(second);
    const hook = await webhook(paymentUpdated(secondPay));
    assert.equal(hook.status, 200, hook.text);
    within(await daysLeft(creator), TWO_PERIODS, `a second payment made while the member was active was not credited: ${hook.text}`);
    assert.equal(await membershipSales(creator), 2);
    assert.equal((await membershipSale(second)).status, "completed");
    const extended = await membershipOf(creator);
    // Delivered again, and polled: the second session is spent too, so nothing extends it twice.
    assert.equal((await webhook(paymentUpdated(secondPay))).status, 200);
    const poll = await call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${second}`, "buyer");
    assert.equal(poll.json.membership?.status, "active", poll.text);
    assert.equal(new Date((await membershipOf(creator)).ends_at).getTime(), new Date(extended.ends_at).getTime(), "a spent session extended the period again");
    assert.equal(await membershipSales(creator), 2);

    // The poll path, on a membership the member had cancelled (it still runs to its end): paying the second tab buys the next period and
    // undoes the cancellation, as paying after it lapsed would.
    const other = await membershipCreator("stack-poll");
    const two = await twoCheckouts(other);
    await two.payOf(two.first);
    assert.equal((await call("GET", `/api/drinks/creators/${other}/membership/status?checkoutSessionId=${two.first}`, "buyer")).json.membership?.status, "active");
    await local.query(`UPDATE creator_memberships SET status = 'canceled', canceled_at = NOW() WHERE user_id = $1 AND creator_user_id = $2`, [U.buyer, other]);
    const unpaidPoll = await call("GET", `/api/drinks/creators/${other}/membership/status?checkoutSessionId=${two.second}`, "buyer");
    assert.equal(unpaidPoll.json.checkout?.status, "completed", "an active member's unpaid checkout still reads as done");
    assert.equal((await one(`SELECT status FROM creator_membership_checkout_sessions WHERE id = $1`, two.second)).status, "pending");
    within(await daysLeft(other), ONE_PERIOD, "an unpaid second checkout extended the period");
    await two.payOf(two.second);
    const paidPoll = await call("GET", `/api/drinks/creators/${other}/membership/status?checkoutSessionId=${two.second}`, "buyer");
    assert.equal(paidPoll.json.membership?.status, "active", paidPoll.text);
    within(await daysLeft(other), TWO_PERIODS, `a second payment was not credited by the poll: ${paidPoll.text}`);
    assert.equal((await membershipOf(other)).canceled_at, null);
    assert.equal(await membershipSales(other), 2);
  });

  test("Q26b a refund of one of two stacked periods takes back only the period it bought, once, whichever payment it is", async () => {
    const stacked = async (label: string) => {
      const creator = await membershipCreator(label);
      const { first, second, payOf } = await twoCheckouts(creator);
      const pays = { first: await payOf(first), second: await payOf(second) };
      for (const pay of [pays.first, pays.second]) assert.equal((await webhook(paymentUpdated(pay))).status, 200);
      within(await daysLeft(creator), TWO_PERIODS, "two payments did not stack");
      return { creator, first, second, pays };
    };

    // The later payment refunded: the member keeps the period the earlier one bought, and a repeated delivery takes nothing more.
    {
      const { creator, first, second, pays } = await stacked("stack-refund-later");
      const refund = squareRefund(pays.second, "COMPLETED");
      for (let i = 0; i < 2; i += 1) {
        const r = await webhook(refundEvent("refund.updated", refund, pays.second.order_id!));
        assert.equal(r.status, 200, r.text);
        assert.ok(await accessActive(creator), `refunding the second period ended the first: ${r.text}`);
        within(await daysLeft(creator), ONE_PERIOD, `the refund ${i ? "delivered again " : ""}did not take back exactly the period it bought`);
      }
      assert.equal((await membershipSale(second)).status, "refunded");
      assert.equal((await membershipSale(first)).status, "completed");
      // Then the earlier one: nothing paid is left, so it ends now.
      const r = await webhook(refundEvent("refund.updated", squareRefund(pays.first, "COMPLETED"), pays.first.order_id!));
      assert.equal(r.status, 200, r.text);
      assert.ok(!(await accessActive(creator)), `both periods refunded and the membership still grants access: ${r.text}`);
      assert.equal((await membershipOf(creator)).status, "expired");
    }
    // The earlier payment refunded: the later one's period is still owed, so one period is left, not none.
    {
      const { creator, first, second, pays } = await stacked("stack-refund-earlier");
      const r = await webhook(refundEvent("refund.updated", squareRefund(pays.first, "COMPLETED"), null));
      assert.equal(r.status, 200, r.text);
      assert.ok(await accessActive(creator), `refunding the earlier of two stacked periods ended the later one too: ${r.text}`);
      within(await daysLeft(creator), ONE_PERIOD, "the refund of the earlier period did not take back exactly one period");
      assert.equal((await membershipSale(first)).status, "refunded");
      assert.equal((await membershipSale(second)).status, "completed");
    }
  });

  test("Q26c two payments credited at the same moment, with no membership yet, are both credited", async () => {
    // The grant's upsert decides "extend or start" from the row as it stands when it writes, so the loser of the insert race extends the
    // winner's period rather than overwriting it. A held, uncommitted row makes both grants wait at the insert, then race.
    const creator = await membershipCreator("stack-race");
    const { first, second, payOf } = await twoCheckouts(creator);
    const pays = [await payOf(first), await payOf(second)];
    const holder = await local.connect();
    let deliveries: Promise<{ status: number; text: string }>[];
    try {
      await holder.query("BEGIN");
      const plan = await one(`SELECT id FROM creator_membership_plans WHERE creator_user_id = $1`, creator);
      await holder.query(`INSERT INTO creator_memberships (user_id, creator_user_id, plan_id, status) VALUES ($1, $2, $3, 'expired')`, [U.buyer, creator, plan.id]);
      deliveries = pays.map((pay) => webhook(paymentUpdated(pay)));
      assert.ok((await lockWaiters(2)) >= 2, "the two grants never met at the membership row");
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    for (const d of await Promise.all(deliveries!)) assert.equal(d.status, 200, d.text);
    assert.equal(await membershipSales(creator), 2);
    within(await daysLeft(creator), TWO_PERIODS, "one of two payments credited at once was lost");
  });

  test("Q26d a refund still finds its sale inside the run when the database clock is behind the app's", async () => {
    // The refund decides "is this sale's period still owed" by comparing the sale's created_at with the run's started_at. started_at is the
    // app's clock; if created_at were left to the database default, a database clock a few seconds behind (Neon and the app host are two
    // machines) would date every first sale before its own run, and its refund would end nothing. The grant writes both from one instant.
    // Simulated here by setting the column default behind; restored after.
    await local.query(`ALTER TABLE creator_membership_sales_ledger ALTER COLUMN created_at SET DEFAULT (NOW() - INTERVAL '30 seconds')`);
    try {
      const creator = await membershipCreator("skew");
      const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
      const pay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, start.json.checkoutSessionId)).square_order_id);
      assert.equal((await webhook(paymentUpdated(pay))).status, 200);
      assert.ok(await accessActive(creator));
      const r = await webhook(refundEvent("refund.updated", squareRefund(pay, "COMPLETED"), pay.order_id!));
      assert.equal(r.status, 200, r.text);
      assert.ok(!(await accessActive(creator)), `a refunded payment kept its period because the sale was dated before its own run: ${r.text}`);
    } finally {
      await local.query(`ALTER TABLE creator_membership_sales_ledger ALTER COLUMN created_at SET DEFAULT NOW()`);
    }
  });

  test("Q26e the same payment granted by two deliveries at once is one period, not two", async () => {
    // Independent review on #1779: the spent check runs before the grant's session lock. Square sends payment.created, payment.updated and
    // order.updated almost together, and the member's poll runs beside them. Two grants of ONE session both passed the check, and once
    // stacking existed the second one stacked a second period on one payment. The session lock is held here so both reach it together.
    const creator = await membershipCreator("dup-grant");
    const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    const sessionId = start.json.checkoutSessionId as string;
    const pay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, sessionId)).square_order_id);
    const holder = await local.connect();
    let both: Promise<unknown>[];
    try {
      await holder.query("BEGIN");
      await holder.query(`SELECT 1 FROM creator_membership_checkout_sessions WHERE id = $1 FOR UPDATE`, [sessionId]);
      both = [webhook(paymentUpdated(pay)), call("GET", `/api/drinks/creators/${creator}/membership/status?checkoutSessionId=${sessionId}`, "buyer")];
      assert.ok((await lockWaiters(2)) >= 2, "the two grants never met at the session lock");
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    await Promise.all(both!);
    assert.equal(await membershipSales(creator), 1);
    within(await daysLeft(creator), ONE_PERIOD, "one payment granted twice at once bought two periods");
  });

  test("Q26f a payment that read the clock before another started the run still has its period taken back when it is refunded", async () => {
    // Independent review on #1779: the grant reads the clock before it waits on any lock. Grant B reads it (T1) and waits; grant A starts a
    // fresh run at T2 > T1; B then stacks onto A's run with its sale dated T1, before the run began, so B's refund took nothing back. A
    // third payment after the race leaves the membership naming another payment, so the old payment-reference rule cannot stand in.
    const creator = await membershipCreator("clock-race");
    const sessions: string[] = [];
    for (let i = 0; i < 3; i += 1) sessions.push((await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {})).json.checkoutSessionId);
    const payOf = async (sessionId: string) => fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, sessionId)).square_order_id);
    const [a, b, c] = [await payOf(sessions[0]), await payOf(sessions[1]), await payOf(sessions[2])];
    const holder = await local.connect();
    let late: Promise<{ status: number; text: string }>;
    try {
      await holder.query("BEGIN");
      await holder.query(`SELECT 1 FROM creator_membership_checkout_sessions WHERE id = $1 FOR UPDATE`, [sessions[1]]);
      late = webhook(paymentUpdated(b));
      assert.ok((await lockWaiters(1)) >= 1, "B's grant never reached the session lock");
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal((await webhook(paymentUpdated(a))).status, 200);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    assert.equal((await late!).status, 200);
    assert.equal((await webhook(paymentUpdated(c))).status, 200);
    assert.equal(await membershipSales(creator), 3);
    const before = await daysLeft(creator);
    assert.ok(before > 85 && before < 95, `three payments did not stack to three periods (${before.toFixed(2)} days left)`);
    const r = await webhook(refundEvent("refund.updated", squareRefund(b, "COMPLETED"), b.order_id!));
    assert.equal(r.status, 200, r.text);
    within(await daysLeft(creator), TWO_PERIODS, `the refund of the payment that read the clock first took nothing back: ${r.text}`);
  });

  test("Q26g a sale written before run dating (its created_at from the database clock, before the run's start) still ends on refund", async () => {
    // Sales recorded before 2026-12-18 were dated by the database default, so a database clock behind the app's dates them before their
    // own run. The membership still names their payment, and that old rule is kept beside the run rule (independent review on #1779).
    const creator = await membershipCreator("legacy-dated");
    const start = await call("POST", `/api/drinks/creators/${creator}/membership/create-checkout`, "buyer", {});
    const pay = fake.payOrder((await one(`SELECT square_order_id FROM creator_membership_checkout_sessions WHERE id = $1`, start.json.checkoutSessionId)).square_order_id);
    assert.equal((await webhook(paymentUpdated(pay))).status, 200);
    await local.query(`UPDATE creator_membership_sales_ledger l SET created_at = m.started_at - INTERVAL '1 minute'
                         FROM creator_memberships m WHERE l.checkout_session_id = $1 AND m.id = l.membership_id`, [start.json.checkoutSessionId]);
    const r = await webhook(refundEvent("refund.updated", squareRefund(pay, "COMPLETED"), pay.order_id!));
    assert.equal(r.status, 200, r.text);
    assert.ok(!(await accessActive(creator)), `a refund of a sale dated before its run (as old rows are) ended nothing: ${r.text}`);
  });
}
