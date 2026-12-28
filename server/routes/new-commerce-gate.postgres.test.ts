/**
 * The new-commerce gate (lib/new-commerce-gate) over real HTTP, the real app and real SQL on the production-shaped database
 * (CS_TEST_PG_URL; skipped otherwise), with Square answered by a local fake.
 *
 * Why this exists. Production resolves Square to SANDBOX, and until this gate any signed-in member could start a sandbox purchase: a test
 * card could then unlock paid drinks content or mark a Marketplace order paid. Every other suite that buys names its buyer as a sandbox
 * tester; this one proves what an UNLISTED member gets on each surface, that a listed one still gets through, and that what already exists
 * (an idempotent order replay, a capture Square may already hold) is reconciled rather than refused. Catering's half is in
 * catering-square-payments.postgres.test.ts, where its harness lives.
 *
 *  G1  drinks: all three `create-checkout` routes refuse an unlisted member with 503 CHECKOUT_NOT_AVAILABLE, write no session and send
 *      nothing to Square; a listed member gets a checkout link from the same routes.
 *  G2  Marketplace `orders/checkout`: an unlisted member gets the 503, and no order row exists afterwards.
 *  G3  Marketplace: an idempotent replay of an order that already exists is still answered for a member who is no longer listed.
 *  G4  Marketplace `create-payment`: a PENDING (unverified) order the member already holds cannot start a fresh capture once they are not
 *      listed: no reservation, no capture state, no Square call.
 *  G5  Marketplace `create-payment`: a capture Square may already hold (`capture_pending`) is recovered for an unlisted member, by replaying
 *      the one persisted request under its one key; it is not refused by the gate.
 *  G6  every surface: a placeholder or missing credential refuses even a listed member; and the wedding tester id grants nothing here.
 *  G7  `/api/payments/square-config` never hands the card form a stand-in id (it used to answer `SANDBOX_APP_ID` for a missing one).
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
  test("new-commerce gate over HTTP (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const fake = await startFakeSquare();
  // Square is configured for this process, Sandbox only, before anything reads the configuration (squareConfig is read at import).
  process.env.SQUARE_ENV = "sandbox";
  process.env.SQUARE_ACCESS_TOKEN = "new-commerce-gate-test-token";
  process.env.SQUARE_LOCATION_ID = "LOC_1";
  process.env.SQUARE_APPLICATION_ID = "sandbox-sq0idb-new-commerce-gate";
  process.env.SQUARE_CURRENCY = "USD";
  process.env.APP_BASE_URL = "https://chefsire.test";
  delete process.env.SQUARE_SANDBOX_COMMERCE_ALLOWLIST_DRINKS;
  delete process.env.SQUARE_SANDBOX_COMMERCE_ALLOWLIST_MARKETPLACE;
  delete process.env.SQUARE_SANDBOX_COMMERCE_ALLOWLIST_CATERING;
  const realFetch = globalThis.fetch;
  const strayRequests: string[] = [];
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
  const scratch = await cloneProductionShapedDatabase(PG_URL, "xgate");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@xgate.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const insert = makeInsert(local);

  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tag = randomUUID().slice(0, 8);
  // `tester` is listed on drinks and Marketplace; `member` is an ordinary member, on no list.
  const U = { creator: `xg-creator-${tag}`, seller: `xg-seller-${tag}`, tester: `xg-tester-${tag}`, member: `xg-member-${tag}` } as const;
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
  const count = async (sql: string, ...params: unknown[]) => Number((await one(sql, ...params)).n);
  const squareWrites = () => fake.requests.filter((r) => r.method !== "GET").length;
  const t = () => randomUUID().slice(0, 8);

  const refused = (r: { status: number; json: any; text: string }, label: string) => {
    assert.equal(r.status, 503, `${label}: ${r.text}`);
    assert.equal(r.json?.code, "CHECKOUT_NOT_AVAILABLE", `${label}: ${r.text}`);
    assert.equal(r.json?.error, "Checkout isn't available right now. Nothing was charged.", label);
  };

  const collection = async () =>
    (await insert("drink_collections", { user_id: U.creator, name: `Collection ${t()}`, is_public: true, is_premium: true, access_type: "premium_purchase", price_cents: 700 })).id as string;
  const bundle = async () => {
    const id = (await insert("drink_bundles", { user_id: U.creator, slug: `bundle-${t()}`, name: `Bundle ${t()}`, is_public: true, is_premium: true, price_cents: 1500 })).id as string;
    await insert("drink_bundle_items", { bundle_id: id, collection_id: await collection() });
    return id;
  };
  const product = async () =>
    (await insert("products", {
      seller_id: U.seller, name: `Knife ${t()}`, price: "20.00", category: "tool", inventory: 5, is_active: true,
      shipping_enabled: true, local_pickup_enabled: true, shipping_cost: "0", is_digital: false, in_store_only: false,
    })).id as string;
  const checkoutBody = (productId: string, key = randomUUID()) => ({ productId, quantity: 1, fulfillmentMethod: "local_pickup", checkoutIdempotencyKey: key });

  /** Runs `fn` with `who` briefly listed on the Marketplace allowlist, then restores the list exactly. */
  async function asListedMarketplaceBuyer<T>(who: Who, fn: () => Promise<T>): Promise<T> {
    const previous = process.env.SQUARE_SANDBOX_COMMERCE_ALLOWLIST_MARKETPLACE;
    allowSandboxCommerce("marketplace", U[who]);
    try { return await fn(); } finally {
      if (previous === undefined) delete process.env.SQUARE_SANDBOX_COMMERCE_ALLOWLIST_MARKETPLACE;
      else process.env.SQUARE_SANDBOX_COMMERCE_ALLOWLIST_MARKETPLACE = previous;
    }
  }

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const id of Object.values(U)) await insert("users", { id, username: id, email: `${id}@test.invalid`, display_name: `Display of ${id}` });
    await insert("creator_membership_plans", { creator_user_id: U.creator, slug: `plan-${t()}`, name: "Bar Club", price_cents: 900, billing_interval: "monthly", is_active: true });
    allowSandboxCommerce("drinks", U.tester);
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = realFetch;
    await fake.close();
    await local.end();
    await scratch.drop();
    assert.deepEqual(strayRequests, [], "no request may leave for a real Square host");
  });

  test("G1: drinks checkout refuses an unlisted member on all three routes, before any row or Square call; a listed member gets a link", async () => {
    const collectionId = await collection();
    const bundleId = await bundle();
    const routes = [
      { path: `/api/drinks/collections/${collectionId}/create-checkout`, table: "drink_collection_checkout_sessions" },
      { path: `/api/drinks/bundles/${bundleId}/create-checkout`, table: "drink_bundle_checkout_sessions" },
      { path: `/api/drinks/creators/${U.creator}/membership/create-checkout`, table: "creator_membership_checkout_sessions" },
    ];
    for (const route of routes) {
      const writes = squareWrites();
      refused(await call("POST", route.path, "member", {}), route.path);
      assert.equal(await count(`SELECT count(*) n FROM ${route.table} WHERE user_id = $1`, U.member), 0, `${route.path}: no session row`);
      assert.equal(squareWrites(), writes, `${route.path}: nothing sent to Square`);
    }
    for (const route of routes) {
      const ok = await call("POST", route.path, "tester", {});
      assert.ok(ok.status === 200 || ok.status === 201, `${route.path}: ${ok.status} ${ok.text}`);
      assert.match(String(ok.json?.checkoutUrl), /^https:\/\/sandbox\.fake\.square\/checkout\//, `${route.path}: a checkout link`);
      assert.equal(await count(`SELECT count(*) n FROM ${route.table} WHERE user_id = $1`, U.tester), 1, `${route.path}: one session`);
    }
  });

  test("G2: Marketplace checkout refuses an unlisted member and creates no order", async () => {
    const productId = await product();
    refused(await call("POST", "/api/orders/checkout", "member", checkoutBody(productId)), "orders/checkout");
    assert.equal(await count(`SELECT count(*) n FROM orders WHERE buyer_id = $1`, U.member), 0);
    const listed = await asListedMarketplaceBuyer("tester", () => call("POST", "/api/orders/checkout", "tester", checkoutBody(productId)));
    assert.equal(listed.status, 200, listed.text);
  });

  test("G3 and G4: a member's existing pending order is replayed, but cannot start a fresh capture once they are not listed", async () => {
    const productId = await product();
    const body = checkoutBody(productId);
    const created = await asListedMarketplaceBuyer("member", () => call("POST", "/api/orders/checkout", "member", body));
    assert.equal(created.status, 200, created.text);
    const orderId = created.json.order.id as string;

    // G3: the same checkout identity answers the order that already exists, listed or not.
    const replay = await call("POST", "/api/orders/checkout", "member", body);
    assert.equal(replay.status, 200, replay.text);
    assert.equal(replay.json?.order?.id, orderId);
    assert.equal(await count(`SELECT count(*) n FROM orders WHERE buyer_id = $1`, U.member), 1);

    // G4: paying it would be the first charge Square ever saw for it, so it is a new purchase.
    const before = await one(`SELECT payment_status, inventory_status, capture_idempotency_key FROM orders WHERE id = $1`, orderId);
    const stock = (await one(`SELECT inventory FROM products WHERE id = $1`, productId)).inventory;
    const writes = squareWrites();
    refused(await call("POST", "/api/payments/create-payment", "member", { orderId, sourceId: "cnon:card-nonce-ok" }), "create-payment");
    assert.deepEqual(await one(`SELECT payment_status, inventory_status, capture_idempotency_key FROM orders WHERE id = $1`, orderId), before);
    assert.equal(before.payment_status, "unverified");
    assert.equal((await one(`SELECT inventory FROM products WHERE id = $1`, productId)).inventory, stock, "no reservation");
    assert.equal(squareWrites(), writes, "nothing sent to Square");

    // And the same order, paid by a listed buyer, does capture: the gate is the only thing in the way.
    const paid = await asListedMarketplaceBuyer("member", () => call("POST", "/api/payments/create-payment", "member", { orderId, sourceId: "cnon:card-nonce-ok" }));
    assert.equal(paid.status, 200, paid.text);
    assert.equal((await one(`SELECT payment_status FROM orders WHERE id = $1`, orderId)).payment_status, "captured");
  });

  test("G5: a capture Square may already hold is recovered for an unlisted member, by its persisted request, not refused", async () => {
    const productId = await product();
    const created = await asListedMarketplaceBuyer("member", () => call("POST", "/api/orders/checkout", "member", checkoutBody(productId)));
    assert.equal(created.status, 200, created.text);
    const orderId = created.json.order.id as string;
    // Freeze the order exactly where a crash after `reserveMarketplaceCapture` leaves it: reserved, capture_pending, request persisted.
    const { reserveMarketplaceCapture, productionCheckoutDeps } = await import("../services/marketplace-checkout-reconciliation");
    const { db } = await import("../db");
    const { orders } = await import("../../shared/schema");
    const { eq } = await import("drizzle-orm");
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    await reserveMarketplaceCapture(productionCheckoutDeps, order, { sourceId: "cnon:card-nonce-ok", verificationToken: null, buyerEmailAddress: null, locationId: "LOC_1" });
    assert.equal((await one(`SELECT payment_status FROM orders WHERE id = $1`, orderId)).payment_status, "capture_pending");

    const recovered = await call("POST", "/api/payments/create-payment", "member", { orderId });
    assert.notEqual(recovered.json?.code, "CHECKOUT_NOT_AVAILABLE", recovered.text);
    assert.equal(recovered.status, 200, recovered.text);
    assert.equal((await one(`SELECT payment_status FROM orders WHERE id = $1`, orderId)).payment_status, "captured");
  });

  test("G6: a placeholder or missing credential refuses even a listed member, and the wedding tester id grants nothing here", async () => {
    const collectionId = await collection();
    const productId = await product();
    for (const [name, value] of [["SQUARE_APPLICATION_ID", "SANDBOX_APP_ID"], ["SQUARE_APPLICATION_ID", ""], ["SQUARE_LOCATION_ID", "SANDBOX_LOCATION_ID"]] as const) {
      const previous = process.env[name];
      process.env[name] = value;
      try {
        refused(await asListedMarketplaceBuyer("tester", () => call("POST", "/api/orders/checkout", "tester", checkoutBody(productId))), `${name}=${value || "(empty)"}`);
      } finally { process.env[name] = previous; }
    }
    const previousLocation = process.env.SQUARE_LOCATION_ID;
    process.env.SQUARE_LOCATION_ID = "SANDBOX_LOCATION_ID";
    try {
      refused(await call("POST", `/api/drinks/collections/${collectionId}/create-checkout`, "tester", {}), "drinks with a placeholder location");
    } finally { process.env.SQUARE_LOCATION_ID = previousLocation; }

    const previousWedding = process.env.WEDDING_SQUARE_SANDBOX_TEST_USER_ID;
    const previousLive = process.env.SQUARE_LIVE_PAYMENTS_ENABLED;
    process.env.WEDDING_SQUARE_SANDBOX_TEST_USER_ID = U.member;
    process.env.SQUARE_LIVE_PAYMENTS_ENABLED = "false";
    try {
      refused(await call("POST", `/api/drinks/collections/${collectionId}/create-checkout`, "member", {}), "wedding tester on drinks");
      refused(await call("POST", "/api/orders/checkout", "member", checkoutBody(productId)), "wedding tester on Marketplace");
    } finally {
      if (previousWedding === undefined) delete process.env.WEDDING_SQUARE_SANDBOX_TEST_USER_ID; else process.env.WEDDING_SQUARE_SANDBOX_TEST_USER_ID = previousWedding;
      if (previousLive === undefined) delete process.env.SQUARE_LIVE_PAYMENTS_ENABLED; else process.env.SQUARE_LIVE_PAYMENTS_ENABLED = previousLive;
    }
  });

  test("G7: the card form's config is refused rather than given a stand-in id", async () => {
    const config = async () => {
      const res = await realFetch(`${base()}/api/payments/square-config`, { signal: AbortSignal.timeout(10_000) });
      return { status: res.status, json: await res.json() as any };
    };
    const good = await config();
    assert.equal(good.status, 200);
    assert.deepEqual(good.json.config, { applicationId: "sandbox-sq0idb-new-commerce-gate", locationId: "LOC_1", environment: "sandbox" });
    for (const [name, value] of [["SQUARE_APPLICATION_ID", undefined], ["SQUARE_APPLICATION_ID", "SANDBOX_APP_ID"], ["SQUARE_LOCATION_ID", ""], ["SQUARE_LOCATION_ID", "SANDBOX_LOCATION_ID"]] as const) {
      const previous = process.env[name];
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
      try {
        const answer = await config();
        assert.equal(answer.status, 503, `${name}=${String(value)}`);
        assert.equal(JSON.stringify(answer.json).includes("SANDBOX_"), false, `${name}=${String(value)}`);
      } finally { process.env[name] = previous; }
    }
  });
}
