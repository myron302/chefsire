/**
 * The Marketplace's money routes PAST the Square gate: a buyer pays for an order, and the seller refunds it.
 *
 * Why this exists. `POST /api/payments/create-payment` and `POST /api/payments/refund` were covered by an injected-client test of the
 * capture state machine (marketplace-checkout-reconciliation.postgres.test.ts) and by source-text regexes (marketplace-payment-
 * fulfillment.test.ts). Neither route had ever run over HTTP with the real `square` SDK, so the request each one actually sends, and what
 * each one does with what Square actually answers, had never been exercised. Here it runs end to end: the real app, the real `square` v43
 * SDK, real SQL on the production-shaped database, and Square replaced by the local fake (test-support/fake-square.ts). No network: every
 * request bound for Square's sandbox host is sent to the fake, and a request bound for any other Square host fails the suite.
 *
 * What each test proves, in the order a customer meets it:
 *  M1  a paid order is captured once, for the stored amount, and credited once: the order, the commission row, the seller's revenue,
 *      the stock and the sales count all move together. A stranger cannot pay someone else's order, and nothing reaches Square.
 *  M2  a declined card releases the reserved stock and leaves the order payable; a second card then pays it.
 *  M3  a capture whose response was lost is recovered by the retry FINDING the original payment (ListPayments by its reference), not by
 *      charging again: Square holds exactly one payment.
 *  M4  the seller refunds a captured order: Square is asked for the full amount against the captured payment, and the order, the
 *      commission and the seller's revenue are reversed once. The buyer cannot refund it.
 *  M5  Square answers PENDING (as it usually does for a card): the order waits in refund_pending, and asking again after Square completes
 *      it finishes the refund without a second RefundPayment.
 *  M6  a refund that Square later FAILS puts the order back to captured, and a new refund can then be made.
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

const PG_URL = process.env.CS_TEST_PG_URL;
const SANDBOX_ORIGIN = "https://connect.squareupsandbox.com";

if (!PG_URL) {
  test("marketplace payments past the Square gate (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const fake = await startFakeSquare();
  process.env.SQUARE_ENV = "sandbox";
  process.env.SQUARE_ACCESS_TOKEN = "marketplace-journey-test-token";
  process.env.SQUARE_LOCATION_ID = "LOC_1";
  // The browser's card form needs the application id, so a fresh Marketplace purchase is refused without one (lib/new-commerce-gate).
  process.env.SQUARE_APPLICATION_ID = "sandbox-sq0idb-marketplace-journey";
  process.env.SQUARE_CURRENCY = "USD";
  process.env.APP_BASE_URL = "https://chefsire.test";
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
  const scratch = await cloneProductionShapedDatabase(PG_URL, "xmarket");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@xmarket.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const insert = makeInsert(local);

  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tag = randomUUID().slice(0, 8);
  const U = { seller: `xm-seller-${tag}`, buyer: `xm-buyer-${tag}`, stranger: `xm-stranger-${tag}` } as const;
  // Every member here who starts a purchase is a named sandbox tester, as an operator would list them. The gate's refusal of an
  // unlisted member is new-commerce-gate.postgres.test.ts's job, not this suite's.
  allowSandboxCommerce("marketplace", ...Object.values(U));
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
    return { status: res.status, json, text: text.slice(0, 400) };
  }
  const one = async (sql: string, ...params: unknown[]) => (await local.query(sql, params)).rows[0] ?? null;
  const sent = (method: string, path: string) => fake.requests.filter((r) => r.method === method && r.path === path);
  const t = () => randomUUID().slice(0, 8);

  // Default to a shipped product with no shipping fee.
  const product = async (extra: Record<string, unknown> = {}) =>
    (await insert("products", {
      seller_id: U.seller, name: `Knife ${t()}`, price: "20.00", category: "tool", inventory: 5, is_active: true,
      shipping_enabled: true, local_pickup_enabled: true, shipping_cost: "0", is_digital: false, in_store_only: false, ...extra,
    })).id as string;
  const orderFor = async (productId: string) => {
    const r = await call("POST", "/api/orders/checkout", "buyer", {
      productId, quantity: 1, fulfillmentMethod: "shipping", checkoutIdempotencyKey: randomUUID(),
      shippingAddress: { street: "1 Test St", city: "Testville", state: "TS", zipCode: "00000" },
    });
    assert.equal(r.status, 200, r.text);
    return r.json.order as { id: string; totalAmount: string; platformFee: string; sellerAmount: string };
  };
  const pay = (orderId: string, as: Who = "buyer", sourceId: string | undefined = "cnon:card-nonce-ok") =>
    call("POST", "/api/payments/create-payment", as, sourceId === undefined ? { orderId } : { orderId, sourceId });
  const revenue = async () => Number((await one(`SELECT coalesce(monthly_revenue, 0) AS r FROM users WHERE id = $1`, U.seller)).r);
  const orderRow = (id: string) => one(`SELECT * FROM orders WHERE id = $1`, id);
  const stock = async (id: string) => (await one(`SELECT inventory, coalesce(sales_count, 0) AS sales FROM products WHERE id = $1`, id));
  const captured = async () => {
    const productId = await product();
    const order = await orderFor(productId);
    const paid = await pay(order.id);
    assert.equal(paid.status, 200, paid.text);
    return { productId, order, paymentId: (await orderRow(order.id)).square_payment_id as string };
  };

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const id of Object.values(U)) await insert("users", { id, username: id, email: `${id}@test.invalid`, display_name: `Display of ${id}` });
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = realFetch;
    await fake.close();
    await local.end();
    await scratch.drop();
    assert.deepEqual(strayRequests, [], "no request may leave for a real Square host");
  });

  test("seller gets the original shipping charge once and a full refund reverses it once", async () => {
    const productId = await product({ price: "40.00", shipping_cost: "7.00" });
    const input = {
      productId, quantity: 1, fulfillmentMethod: "shipping", checkoutIdempotencyKey: randomUUID(),
      shippingAddress: { street: "1 Test St", city: "Testville", state: "TS", zipCode: "00000" },
    };
    const before = await revenue();
    const checkout = () => call("POST", "/api/orders/checkout", "buyer", input);
    const created = await checkout();
    assert.equal(created.status, 200, created.text);
    const order = created.json.order;
    assert.equal(order.totalAmount, "47.00");
    assert.equal(order.platformFee, "6.00");
    assert.equal(order.sellerAmount, "41.00");
    assert.equal((await orderRow(order.id)).shipping_credit, "7.00");

    await local.query("UPDATE products SET price = 99, shipping_cost = 22 WHERE id = $1", [productId]);
    const retry = await checkout();
    assert.equal(retry.status, 200, retry.text);
    assert.equal(retry.json.order.id, order.id);
    assert.deepEqual(retry.json.order.breakdown, order.breakdown);
    assert.equal(await revenue(), before);

    const creates = sent("POST", "/v2/payments").length;
    assert.equal((await pay(order.id)).status, 200);
    assert.equal((await pay(order.id)).status, 409);
    const payments = sent("POST", "/v2/payments");
    assert.equal(payments.length, creates + 1);
    assert.equal(JSON.parse(payments.at(-1)!.body).amount_money.amount, 4700);
    assert.equal(await revenue(), before + 41);
    const commission = await one("SELECT * FROM commissions WHERE order_id = $1", order.id);
    assert.equal(Number(commission.commission_amount), 6);
    assert.equal(Number(commission.seller_amount), 41);

    const details = await call("GET", `/api/orders/${order.id}`, "seller");
    assert.equal(details.status, 200, details.text);
    assert.deepEqual(details.json.order.breakdown, {
      subtotal: "40.00", shippingCost: "7.00", totalAmount: "47.00", platformFee: "6.00",
      commissionRate: "15.0%", sellerTier: "free", deliveryMethod: "shipped", sellerGets: "41.00",
    });
    const sales = await call("GET", "/api/orders/my-sales", "seller");
    assert.equal(sales.json.sales.find((s: any) => s.order.id === order.id).order.shippingCredit, "7.00");

    const refunds = sent("POST", "/v2/refunds").length;
    fake.state.refundStatus = "COMPLETED";
    const refund = () => call("POST", "/api/payments/refund", "seller", { orderId: order.id });
    assert.equal((await refund()).status, 200);
    assert.equal((await refund()).status, 409);
    const requests = sent("POST", "/v2/refunds");
    assert.equal(requests.length, refunds + 1);
    assert.equal(JSON.parse(requests.at(-1)!.body).amount_money.amount, 4700);
    assert.equal(await revenue(), before);
  });

  test("legacy seller details preserve recorded amounts without inferring a shipping allocation", async () => {
    const order = await orderFor(await product({ price: "40.00", shipping_cost: "7.00" }));
    await local.query("UPDATE orders SET shipping_credit = NULL, seller_amount = 34 WHERE id = $1", [order.id]);
    const details = await call("GET", `/api/orders/${order.id}`, "seller");
    assert.equal(details.status, 200, details.text);
    const { breakdown } = details.json.order;
    assert.equal(breakdown.sellerGets, "34.00");
    assert.equal(breakdown.totalAmount, "47.00");
    assert.equal(breakdown.platformFee, "6.00");
    assert.equal("shippingCost" in breakdown, false);
  });

  test("pickup and digital orders ignore a nonzero listing shipping fee", async () => {
    const { storeMarketplaceDigitalFile, marketplaceDigitalFilePath } = await import("../lib/marketplace-digital-file");
    const { unlink } = await import("node:fs/promises");
    const reference = await storeMarketplaceDigitalFile(U.seller, "package.json");
    try {
      for (const digital of [false, true]) {
        const productId = await product({
          shipping_cost: "7.00", is_digital: digital, digital_file_url: digital ? reference : null,
        });
        const result = await call("POST", "/api/orders/checkout", "buyer", {
          productId, quantity: 1, fulfillmentMethod: digital ? "shipping" : "local_pickup",
          checkoutIdempotencyKey: randomUUID(),
        });
        assert.equal(result.status, 200, result.text);
        const row = await orderRow(result.json.order.id);
        assert.equal(row.delivery_method, digital ? "digital" : "pickup");
        assert.equal(row.shipping_credit, "0.00");
        assert.equal(row.total_amount, "20.00");
        assert.equal(row.seller_amount, digital ? "18.00" : "20.00");
      }
    } finally {
      const path = await marketplaceDigitalFilePath(U.seller, reference);
      if (path) await unlink(path);
    }
  });

  test("M1: a paid order is captured once, for the stored amount, and credited once; a stranger cannot pay it", async () => {
    const productId = await product();
    const order = await orderFor(productId);
    const before = { revenue: await revenue(), creates: sent("POST", "/v2/payments").length };

    const stranger = await pay(order.id, "stranger");
    assert.equal(stranger.status, 403, stranger.text);
    assert.equal(sent("POST", "/v2/payments").length, before.creates, "a stranger's attempt reaches Square");

    const paid = await pay(order.id);
    assert.equal(paid.status, 200, paid.text);
    const creates = sent("POST", "/v2/payments");
    assert.equal(creates.length, before.creates + 1);
    const request = JSON.parse(creates.at(-1)!.body);
    assert.equal(request.amount_money.amount, 2000, "Square is asked for the stored total");
    assert.equal(request.amount_money.currency, "USD");
    assert.equal(request.location_id, "LOC_1");
    assert.equal(request.source_id, "cnon:card-nonce-ok");
    assert.equal(request.autocomplete, true);
    assert.equal(creates.at(-1)!.authorization, "Bearer marketplace-journey-test-token", "the platform account's token");

    const row = await orderRow(order.id);
    assert.equal(row.payment_status, "captured");
    assert.equal(row.seller_revenue_status, "credited");
    assert.equal(row.inventory_status, "sold");
    assert.equal(row.provider_payment_status, "COMPLETED");
    assert.equal(request.reference_id, row.capture_idempotency_key, "the payment carries its capture identity");
    assert.equal(request.idempotency_key, row.capture_idempotency_key);
    assert.ok(fake.payments.get(row.square_payment_id), "the recorded payment is the one Square holds");
    assert.equal(row.capture_request_snapshot, null, "the single-use card token is not retained after capture");
    assert.equal(await revenue(), before.revenue + Number(order.sellerAmount));
    const commission = await one(`SELECT * FROM commissions WHERE order_id = $1`, order.id);
    assert.equal(commission.status, "pending");
    assert.equal(Number(commission.order_total), 20);
    assert.deepEqual(await stock(productId), { inventory: 4, sales: 1 });

    // Paying again is refused and charges nothing.
    const again = await pay(order.id);
    assert.equal(again.status, 409, again.text);
    assert.equal(sent("POST", "/v2/payments").length, before.creates + 1);
    assert.equal(await revenue(), before.revenue + Number(order.sellerAmount));
  });

  test("M2: a declined card releases the reserved stock and leaves the order payable; a second card pays it", async () => {
    const productId = await product({ inventory: 1 });
    const order = await orderFor(productId);
    fake.state.paymentCreateDecline = "CARD_DECLINED";
    try {
      const declined = await pay(order.id, "buyer", "cnon:card-nonce-declined");
      assert.equal(declined.status, 400, declined.text);
      assert.equal(declined.json.code, "PAYMENT_DECLINED");
      assert.equal(declined.json.providerCode, "CARD_DECLINED");
    } finally {
      fake.state.paymentCreateDecline = undefined;
    }
    const row = await orderRow(order.id);
    assert.equal(row.payment_status, "unverified");
    assert.equal(row.inventory_status, "released");
    assert.deepEqual(await stock(productId), { inventory: 1, sales: 0 }, "the last unit is back on sale");
    assert.equal(row.seller_revenue_status, "uncredited");

    // A released order is payable again from the start, with a fresh card.
    const retried = await pay(order.id, "buyer", "cnon:card-nonce-ok");
    assert.equal(retried.status, 200, retried.text);
    assert.equal((await orderRow(order.id)).payment_status, "captured");
    assert.deepEqual(await stock(productId), { inventory: 0, sales: 1 });
  });

  test("M3: a capture whose response was lost is recovered by finding the original payment, never by charging again", async () => {
    const productId = await product();
    const order = await orderFor(productId);
    const before = { revenue: await revenue(), payments: fake.payments.size };
    fake.state.paymentCreateLosesResponse = true;
    try {
      const lost = await pay(order.id);
      assert.equal(lost.status, 503, lost.text);
      assert.equal(lost.json.code, "PAYMENT_RECONCILIATION_REQUIRED");
    } finally {
      fake.state.paymentCreateLosesResponse = false;
    }
    let row = await orderRow(order.id);
    assert.equal(row.payment_status, "capture_pending", "an ambiguous capture keeps its reservation");
    assert.equal(row.inventory_status, "reserved");
    assert.equal(fake.payments.size, before.payments + 1, "Square did take the payment");
    assert.equal(await revenue(), before.revenue, "nothing is credited on an ambiguous answer");

    // The retry carries no card: it is recovered from Square, by the payment's reference.
    const listsBefore = sent("GET", "/v2/payments").length;
    const createsBefore = sent("POST", "/v2/payments").length;
    const recovered = await pay(order.id, "buyer", undefined);
    assert.equal(recovered.status, 200, recovered.text);
    assert.equal(sent("GET", "/v2/payments").length, listsBefore + 1, "the retry searched Square first");
    // And the search's answer IS the recovery: a replayed CreatePayment under the same key would also find one payment at the fake,
    // so the proof that the match was used is that nothing was sent again (Codex P2 on #1671).
    assert.equal(sent("POST", "/v2/payments").length, createsBefore, "the found payment was used, not replayed");
    row = await orderRow(order.id);
    assert.equal(row.payment_status, "captured");
    assert.equal(fake.payments.size, before.payments + 1, "one payment at Square, not two");
    assert.equal(fake.payments.get(row.square_payment_id)?.reference_id, row.capture_idempotency_key);
    assert.equal(await revenue(), before.revenue + Number(order.sellerAmount));
  });

  test("M4: the seller refunds a captured order in full, once; the buyer cannot refund it", async () => {
    const { order, paymentId } = await captured();
    const before = { revenue: await revenue(), refunds: sent("POST", "/v2/refunds").length };

    const byBuyer = await call("POST", "/api/payments/refund", "buyer", { orderId: order.id });
    assert.equal(byBuyer.status, 403, byBuyer.text);
    assert.equal(sent("POST", "/v2/refunds").length, before.refunds);

    fake.state.refundStatus = "COMPLETED";
    const refunded = await call("POST", "/api/payments/refund", "seller", { orderId: order.id, reason: "Out of stock" });
    assert.equal(refunded.status, 200, refunded.text);
    const posts = sent("POST", "/v2/refunds");
    assert.equal(posts.length, before.refunds + 1);
    const request = JSON.parse(posts.at(-1)!.body);
    assert.equal(request.payment_id, paymentId, "the refund is against the captured payment");
    assert.deepEqual(request.amount_money, { amount: 2000, currency: "USD" });
    assert.equal(request.reason, "Out of stock");

    const row = await orderRow(order.id);
    assert.equal(row.payment_status, "refunded");
    assert.equal(row.seller_revenue_status, "reversed");
    assert.equal(row.square_refund_id, refunded.json.refund.id);
    assert.equal((await one(`SELECT status FROM commissions WHERE order_id = $1`, order.id)).status, "refunded");
    assert.equal(await revenue(), before.revenue - Number(order.sellerAmount));

    // A second request does not refund again or reverse the revenue twice.
    const again = await call("POST", "/api/payments/refund", "seller", { orderId: order.id });
    assert.equal(again.status, 409, again.text);
    assert.equal(sent("POST", "/v2/refunds").length, before.refunds + 1);
    assert.equal(await revenue(), before.revenue - Number(order.sellerAmount));
  });

  test("M5: a PENDING refund waits, and asking again after Square completes it finishes it with no second RefundPayment", async () => {
    const { order } = await captured();
    const before = { revenue: await revenue(), refunds: sent("POST", "/v2/refunds").length };
    fake.state.refundStatus = "PENDING";
    try {
      const pending = await call("POST", "/api/payments/refund", "seller", { orderId: order.id });
      assert.equal(pending.status, 202, pending.text);
      assert.equal(pending.json.code, "REFUND_PENDING");
    } finally {
      fake.state.refundStatus = undefined;
    }
    let row = await orderRow(order.id);
    assert.equal(row.payment_status, "refund_pending");
    assert.ok(row.square_refund_id);
    assert.equal(await revenue(), before.revenue, "a pending refund reverses nothing yet");

    // Still pending at Square: asking again reads it, and the order keeps waiting.
    const stillPending = await call("POST", "/api/payments/refund", "seller", { orderId: order.id });
    assert.equal(stillPending.status, 202, stillPending.text);

    fake.refunds.get(row.square_refund_id)!.status = "COMPLETED";
    const gets = sent("GET", `/v2/refunds/${row.square_refund_id}`).length;
    const done = await call("POST", "/api/payments/refund", "seller", { orderId: order.id });
    assert.equal(done.status, 200, done.text);
    assert.equal(sent("GET", `/v2/refunds/${row.square_refund_id}`).length, gets + 1, "Square was asked, not assumed");
    assert.equal(sent("POST", "/v2/refunds").length, before.refunds + 1, "one RefundPayment for one refund");
    row = await orderRow(order.id);
    assert.equal(row.payment_status, "refunded");
    assert.equal(row.seller_revenue_status, "reversed");
    assert.equal(await revenue(), before.revenue - Number(order.sellerAmount));
  });

  test("M6: a refund Square later FAILS puts the order back to captured, and a new refund can be made", async () => {
    const { order } = await captured();
    const before = { revenue: await revenue(), refunds: sent("POST", "/v2/refunds").length };
    fake.state.refundStatus = "PENDING";
    try {
      assert.equal((await call("POST", "/api/payments/refund", "seller", { orderId: order.id })).status, 202);
    } finally {
      fake.state.refundStatus = undefined;
    }
    const firstRefundId = (await orderRow(order.id)).square_refund_id as string;
    fake.refunds.get(firstRefundId)!.status = "FAILED";
    const failed = await call("POST", "/api/payments/refund", "seller", { orderId: order.id });
    assert.equal(failed.status, 409, failed.text);
    assert.equal(failed.json.code, "REFUND_FAILED");
    let row = await orderRow(order.id);
    assert.equal(row.payment_status, "captured");
    assert.equal(row.seller_revenue_status, "credited");
    assert.equal(row.last_failed_refund_id, firstRefundId);
    assert.equal(row.refund_idempotency_key, null);
    assert.equal(await revenue(), before.revenue);

    fake.state.refundStatus = "COMPLETED";
    const second = await call("POST", "/api/payments/refund", "seller", { orderId: order.id });
    assert.equal(second.status, 200, second.text);
    const posts = sent("POST", "/v2/refunds");
    assert.equal(posts.length, before.refunds + 2, "the new refund is a new RefundPayment");
    assert.notEqual(JSON.parse(posts.at(-1)!.body).idempotency_key, JSON.parse(posts.at(-2)!.body).idempotency_key);
    row = await orderRow(order.id);
    assert.equal(row.payment_status, "refunded");
    assert.equal(await revenue(), before.revenue - Number(order.sellerAmount));
  });

  const { reconcilePendingMarketplaceRefunds: reconcile, refundReconciliationConfig } =
    await import("../services/marketplace-refund-reconciliation");

  async function pendingRefund() {
    const { order, productId } = await captured();
    fake.state.refundStatus = "PENDING";
    try {
      assert.equal((await call("POST", "/api/payments/refund", "seller", { orderId: order.id })).status, 202);
    } finally {
      fake.state.refundStatus = undefined;
    }
    const id = (await orderRow(order.id)).square_refund_id;
    return { order, productId, refund: fake.refunds.get(id)!, path: `/v2/refunds/${id}` };
  }

  test("pending refunds are opt-in and repeated passes settle once without restocking", async (ctx) => {
    const { order, productId, refund, path } = await pendingRefund();
    const before = await revenue();
    const inventory = await stock(productId);
    const posts = sent("POST", "/v2/refunds").length;
    assert.equal((await reconcile()).disabled, true);
    assert.equal(sent("GET", path).length, 0);

    ctx.mock.method(refundReconciliationConfig, "enabled", () => true);
    assert.equal((await reconcile()).outcomes[0].status, "PENDING");
    assert.equal((await orderRow(order.id)).payment_status, "refund_pending");
    assert.equal(await revenue(), before);
    refund.status = "COMPLETED";
    assert.equal((await reconcile()).outcomes[0].status, "COMPLETED");
    assert.deepEqual((await reconcile()).outcomes, []);
    assert.equal(sent("GET", path).length, 2);
    assert.equal(sent("POST", "/v2/refunds").length, posts);
    assert.equal((await orderRow(order.id)).payment_status, "refunded");
    assert.equal((await one("SELECT status FROM commissions WHERE order_id = $1", order.id)).status, "refunded");
    assert.equal(await revenue(), before - Number(order.sellerAmount));
    assert.deepEqual(await stock(productId), inventory);
  });

  test("a completed refund whose local settlement was interrupted is finished by a later pass once", async (ctx) => {
    ctx.mock.method(refundReconciliationConfig, "enabled", () => true);
    const { order, productId, refund, path } = await pendingRefund();
    const before = await revenue();
    const inventory = await stock(productId);
    const posts = sent("POST", "/v2/refunds").length;
    refund.status = "COMPLETED";
    // Evidence was persisted but the accounting transaction never committed.
    await local.query(
      "UPDATE orders SET payment_status = 'refund_reconciliation', provider_payment_status = 'REFUND_COMPLETED' WHERE id = $1",
      [order.id],
    );
    assert.deepEqual((await reconcile()).outcomes, [{ orderId: order.id, status: "COMPLETED" }]);
    assert.deepEqual((await reconcile()).outcomes, []);
    assert.equal(sent("GET", path).length, 1);
    assert.equal(sent("POST", "/v2/refunds").length, posts);
    const row = await orderRow(order.id);
    assert.equal(row.payment_status, "refunded");
    assert.equal(row.seller_revenue_status, "reversed");
    assert.equal((await one("SELECT status FROM commissions WHERE order_id = $1", order.id)).status, "refunded");
    assert.equal(await revenue(), before - Number(order.sellerAmount));
    assert.deepEqual(await stock(productId), inventory);
  });

  for (const status of ["FAILED", "REJECTED"]) {
    test(`reconciliation records ${status} without retry`, async (ctx) => {
      ctx.mock.method(refundReconciliationConfig, "enabled", () => true);
      const { order, refund, productId } = await pendingRefund();
      const before = await revenue();
      const inventory = await stock(productId);
      const posts = sent("POST", "/v2/refunds").length;
      refund.status = status;
      await reconcile();
      await reconcile();
      const row = await orderRow(order.id);
      assert.equal(row.payment_status, "captured");
      assert.equal(row.last_failed_refund_id, refund.id);
      assert.equal(row.last_refund_failure_status, status);
      assert.equal(row.refund_idempotency_key, null);
      assert.equal(await revenue(), before);
      assert.deepEqual(await stock(productId), inventory);
      assert.equal(sent("POST", "/v2/refunds").length, posts);
    });
  }

  test("a route settlement while the worker GET is in flight reverses revenue only once", async (ctx) => {
    ctx.mock.method(refundReconciliationConfig, "enabled", () => true);
    const { order, productId, refund, path } = await pendingRefund();
    const before = await revenue();
    const inventory = await stock(productId);
    const posts = sent("POST", "/v2/refunds").length;
    refund.status = "COMPLETED";
    const fetchSquare = globalThis.fetch;
    let routeStatus: number | undefined;
    let first = true;
    ctx.mock.method(globalThis, "fetch", async (...args: Parameters<typeof fetch>) => {
      const response = await fetchSquare(...args);
      if (first && response.url.endsWith(path)) {
        first = false;
        routeStatus = (await call("POST", "/api/payments/refund", "seller", { orderId: order.id })).status;
      }
      return response;
    });
    await reconcile();
    assert.equal(routeStatus, 200);
    assert.equal(sent("GET", path).length, 2);
    assert.equal(sent("POST", "/v2/refunds").length, posts);
    assert.equal((await orderRow(order.id)).seller_revenue_status, "reversed");
    assert.equal(await revenue(), before - Number(order.sellerAmount));
    assert.deepEqual(await stock(productId), inventory);
  });

  test("missing IDs, mismatches and ambiguous evidence stay pending for review", async (ctx) => {
    ctx.mock.method(refundReconciliationConfig, "enabled", () => true);
    const missing = await pendingRefund();
    await local.query("UPDATE orders SET square_refund_id = NULL WHERE id = $1", [missing.order.id]);
    const { order, refund } = await pendingRefund();
    const before = await revenue();
    const posts = sent("POST", "/v2/refunds").length;
    const original = await orderRow(order.id);
    refund.status = "COMPLETED";
    for (const patch of [
      { id: "another-refund" }, { payment_id: "another-payment" },
      { amount_money: { ...refund.amount_money, amount: 1 } },
      { amount_money: { ...refund.amount_money, currency: "CAD" } },
      { status: "UNKNOWN" },
    ]) {
      fake.refunds.set(refund.id, { ...refund, ...patch });
      assert.deepEqual((await reconcile()).outcomes, [{ orderId: order.id, status: "review" }]);
      assert.deepEqual(await orderRow(order.id), original);
    }
    // Even valid evidence belongs to the attempt selected before the GET.
    fake.refunds.set(refund.id, refund);
    const fetchSquare = globalThis.fetch;
    const replacementKey = randomUUID();
    ctx.mock.method(globalThis, "fetch", async (...args: Parameters<typeof fetch>) => {
      const response = await fetchSquare(...args);
      if (response.url.endsWith(`/v2/refunds/${refund.id}`)) {
        await local.query("UPDATE orders SET refund_idempotency_key = $1 WHERE id = $2", [replacementKey, order.id]);
      }
      return response;
    });
    assert.deepEqual((await reconcile()).outcomes, [{ orderId: order.id, status: "review" }]);
    assert.deepEqual(await orderRow(order.id), { ...original, refund_idempotency_key: replacementKey });
    assert.equal(sent("GET", missing.path).length, 0);
    assert.equal((await orderRow(missing.order.id)).payment_status, "refund_pending");
    assert.equal(await revenue(), before);
    assert.equal(sent("POST", "/v2/refunds").length, posts);
  });
}
