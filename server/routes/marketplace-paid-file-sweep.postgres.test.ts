/**
 * Condition 4, the marketplace half: the private location of a PAID digital product's file reaches nobody through
 * any GET, and the only route that serves the file itself serves it to the buyer of a verified order.
 *
 * Until this suite the claim rested on reading plus one test (marketplace-seller-analytics-authz) that checks four
 * public reads. The drinks sweeps taught the lesson this is built on: "every route is classified" is only worth
 * what the route list is worth, so the list is checked against the four routers' source in both directions, and a
 * route that answers 5xx is reported, never counted clean.
 *
 * Real HTTP, the real routers mounted where index.ts mounts them, real SQL (CS_TEST_PG_URL; skipped otherwise).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import type { AddressInfo } from "node:net";
import { PG_URL, connectLocalPg, ddl, makeCaller } from "../test-support/authz-pg-harness";

if (!PG_URL) {
  test("marketplace paid-file sweep (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const local = await connectLocalPg();
  const schema = await import("../../shared/schema");
  await local.query(`
    DROP TABLE IF EXISTS store_drops, orders, products, stores, notifications, follows, users CASCADE;
    ${ddl(schema.users, "users", ", UNIQUE (username), UNIQUE (email)")};
    ${ddl(schema.products, "products")};
    ${ddl(schema.notifications, "notifications")};
    ${ddl(schema.follows, "follows")};
    ${ddl(schema.stores, "stores")};
    ${ddl(schema.storeDrops, "store_drops")};
    ${ddl(schema.orders, "orders", ", UNIQUE (buyer_id, checkout_idempotency_key)")};
  `);

  const ROUTERS = [
    { file: "marketplace.ts", mount: "/api/marketplace", load: () => import("./marketplace") },
    { file: "orders.ts", mount: "/api/orders", load: () => import("./orders") },
    { file: "stores-crud.ts", mount: "/api/stores", load: () => import("./stores-crud") },
    { file: "store-drops.ts", mount: "/api/stores", load: () => import("./store-drops") },
  ] as const;
  const app = express();
  app.use(express.json());
  for (const r of ROUTERS) app.use(r.mount, (await r.load()).default);
  const server = app.listen(0, "127.0.0.1");
  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.query("DROP TABLE IF EXISTS store_drops, orders, products, stores, notifications, follows, users CASCADE");
    await local.end();
  });

  const ids: Record<string, string> = {};
  const call = makeCaller(() => `http://127.0.0.1:${(server.address() as AddressInfo).port}`, (who) => ids[who]);
  // The marker sits in the file LOCATION, which is the secret: whoever holds it can fetch the file without paying.
  const PAID_FILE = "private/PAIDFILE-7c1e/recipes.pdf";
  const MARKER = "PAIDFILE-7c1e";
  const f = { product: "", order: "", store: "", handle: "p24-sweep-store" };

  // EVERY GET the four routers declare, with the path that reaches this fixture. Checked against source below.
  const ROUTES: Record<string, () => string> = {
    "marketplace.ts GET /products/:id": () => `/api/marketplace/products/${f.product}`,
    "marketplace.ts GET /products": () => "/api/marketplace/products",
    "marketplace.ts GET /sellers/:sellerId/products": () => `/api/marketplace/sellers/${ids.seller}/products`,
    "marketplace.ts GET /storefront/:username": () => "/api/marketplace/storefront/seller",
    "marketplace.ts GET /categories": () => "/api/marketplace/categories",
    "marketplace.ts GET /sellers/:sellerId/analytics": () => `/api/marketplace/sellers/${ids.seller}/analytics`,
    "orders.ts GET /my-purchases": () => "/api/orders/my-purchases",
    "orders.ts GET /my-sales": () => "/api/orders/my-sales",
    "orders.ts GET /:id/download": () => `/api/orders/${f.order}/download`,
    "orders.ts GET /:id": () => `/api/orders/${f.order}`,
    "stores-crud.ts GET /user/:userId": () => `/api/stores/user/${ids.seller}`,
    "stores-crud.ts GET /check-handle/:handle": () => `/api/stores/check-handle/${f.handle}`,
    "stores-crud.ts GET /:handle": () => `/api/stores/${f.handle}`,
    "stores-crud.ts GET /:id/stats": () => `/api/stores/${f.store}/stats`,
    "store-drops.ts GET /:id/drops": () => `/api/stores/${f.store}/drops`,
  };
  // Where the SELLER is shown the location, on purpose: their own listing feeds the edit form. Measured.
  const SELLER_SEES_IT = ["marketplace.ts GET /products/:id", "marketplace.ts GET /sellers/:sellerId/products", "marketplace.ts GET /storefront/:username", "marketplace.ts GET /products"];

  test.before(async () => {
    for (const name of ["seller", "buyer", "stranger"]) {
      ids[name] = (await local.query(
        `INSERT INTO users (username, email, display_name, password, auth_version) VALUES ($1, $2, $1, 'fixture', 1) RETURNING id`,
        [name, `${name}@example.test`],
      )).rows[0].id;
    }
    f.product = (await local.query(
      `INSERT INTO products (seller_id, name, price, category, inventory, is_active, shipping_enabled, local_pickup_enabled, is_digital, in_store_only, digital_file_url, digital_file_name)
       VALUES ($1, 'sweep cookbook', 9.99, 'general', 100, true, false, false, true, false, $2, 'recipes.pdf') RETURNING id`,
      [ids.seller, PAID_FILE],
    )).rows[0].id;
    f.order = (await local.query(
      `INSERT INTO orders (buyer_id, seller_id, product_id, quantity, total_amount, platform_fee, seller_amount, fulfillment_method, status,
                           delivery_method, payment_status, payment_provider, provider_payment_status, square_payment_id,
                           payment_captured_at, seller_revenue_status, checkout_idempotency_key)
       VALUES ($1, $2, $3, 1, 9.99, 0.50, 9.49, 'digital', 'delivered', 'digital', 'captured', 'square', 'COMPLETED', 'test-pay',
               now(), 'credited', $4) RETURNING id`,
      [ids.buyer, ids.seller, f.product, randomUUID()],
    )).rows[0].id;
    f.store = (await local.query(
      `INSERT INTO stores (user_id, handle, name, published) VALUES ($1, $2, 'sweep store', true) RETURNING id`,
      [ids.seller, f.handle],
    )).rows[0].id;
    await local.query(`INSERT INTO store_drops (store_id, owner_id, product_id, message) VALUES ($1, $2, $3, 'new')`, [f.store, ids.seller, f.product]);
  });

  test("M0 every GET the four marketplace routers declare is swept, and the list names nothing they no longer declare", async () => {
    const declared: string[] = [];
    for (const r of ROUTERS) {
      const source = await readFile(new URL(`./${r.file}`, import.meta.url), "utf8");
      declared.push(...[...source.matchAll(/\b(?:r|router)\.get\(\s*["'`](\/[^"'`]*)["'`]/g)].map((m) => `${r.file} GET ${m[1]}`));
    }
    // 15 measured on 2026-12-04. A floor so a broken pattern cannot pass by matching nothing; it may only grow.
    assert.ok(declared.length >= 15, `found only ${declared.length} GETs -- the pattern stopped matching`);
    assert.deepEqual(declared.filter((d) => !(d in ROUTES)), [], "these GETs are not swept -- add each to ROUTES");
    assert.deepEqual(Object.keys(ROUTES).filter((d) => !declared.includes(d)), [], "these ROUTES entries name GETs no router declares");
  });

  test("M1 the paid file's location reaches nobody but its seller, through any GET", async () => {
    const broken: string[] = [];
    const leaked: string[] = [];
    const sellerSees: string[] = [];
    let answered = 0;
    for (const [route, path] of Object.entries(ROUTES)) {
      for (const who of ["anon", "stranger", "buyer", "seller"]) {
        const r = await call("GET", path(), who);
        if (r.status >= 500 || r.status === 0) { broken.push(`${route} (${who}) -> ${r.status} ${r.text.slice(0, 160)}`); continue; }
        if (r.status === 200) answered += 1;
        if (!r.text.includes(MARKER)) continue;
        // The BUYER too: paying entitles them to the file, through the download route, never to where it lives.
        if (who === "seller") sellerSees.push(route); else leaked.push(`${route} (${who})`);
      }
    }
    assert.deepEqual(broken, [], "these routes answered 5xx -- the sweep proves nothing about them");
    assert.deepEqual(leaked, [], "the paid file's private location reached somebody other than its seller");
    // The positive control: the planted location is REACHABLE, or every clean answer above is the #1558 failure.
    assert.deepEqual(sellerSees.sort(), [...SELLER_SEES_IT].sort(),
      "the seller's own view of the location changed -- if a route stopped showing it, the fixture may no longer reach it; if one started, decide whether it should");
    // MEASURED 2026-12-04: 15 routes x 4 viewers = 60 calls, and 43 answer 200. It may only grow.
    assert.ok(answered >= 43, `only ${answered} of 60 calls answered 200 -- the sweep is exercising less than it used to`);
  });

  test("M2 the file itself is served only to the buyer of a verified order", async () => {
    // The download route is the one place a paid file is meant to go. It reads the file from private storage,
    // which this fixture does not populate, so for the buyer it reaches the storage lookup and stops there with
    // the 404 that says so -- that message is how this proves the buyer got PAST the entitlement check.
    const path = ROUTES["orders.ts GET /:id/download"]();
    assert.equal((await call("GET", path, "anon")).status, 401);
    for (const who of ["stranger", "seller"]) {
      const r = await call("GET", path, who);
      assert.equal(r.status, 404, `${who}: ${r.text}`);
      assert.match(r.text, /Download not available/, `${who} must be stopped at the entitlement check`);
    }
    const buyer = await call("GET", path, "buyer");
    assert.equal(buyer.status, 404, buyer.text);
    assert.match(buyer.text, /make the download available/, "the buyer must get past the entitlement check to the storage lookup");
    // And an order that is not a verified payment is refused at the entitlement check, buyer or not.
    await local.query(`UPDATE orders SET payment_status = 'unverified', provider_payment_status = NULL WHERE id = $1`, [f.order]);
    try {
      const unpaid = await call("GET", path, "buyer");
      assert.match(unpaid.text, /Download not available/, "an unverified order must not reach the file");
    } finally {
      await local.query(`UPDATE orders SET payment_status = 'captured', provider_payment_status = 'COMPLETED' WHERE id = $1`, [f.order]);
    }
  });
}
