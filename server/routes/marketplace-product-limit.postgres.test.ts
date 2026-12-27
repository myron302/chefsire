/**
 * A Marketplace seller cannot hold more active products than their tier allows (2026-12-27, `…KhTAvj`).
 *
 * Why this exists. The Free tier says "List up to 5 products" (Starter, $15, allows 50), and `effectiveMarketplaceTier` answers "free"
 * for every seller today, so 5 is every seller's limit. `POST /api/marketplace/products` enforced it by counting the seller's ACTIVE
 * products, and no test asserted it at all: removing the gate passed every suite. Measured here on `main` at 04868cd7, two ways round it:
 *   - deactivate, create, reactivate: `PUT /products/:id` accepted `isActive: true` with no limit, so a free seller could list 5, set
 *     them inactive, list 5 more and reactivate the first 5, as often as they liked;
 *   - concurrent creates: the route counted, then inserted, so calls that arrived together all passed the count.
 * Creates and reactivations now take a per-seller slot: a transaction-scoped advisory lock, the count, then the write.
 *
 *   L1 a seller creates 5 products; the 6th is 403 tier_limit_reached, and nothing is written;
 *   L2 at the limit, reactivating a deactivated product is 403 tier_limit_reached, and it stays inactive;
 *   L3 under the limit, deactivating and reactivating a product works, and an active product can be re-saved as active at the limit;
 *   L4 nine creates, each made to count before any of them writes: exactly 5 succeed;
 *   L5 three reactivations with one slot free, each made to count before any writes: exactly 1 succeeds;
 *   L6 a seller already above the limit (as after a downgrade) keeps their listings and can still edit them, but cannot add one.
 *
 * Real HTTP, the real app, real SQL on a production-shaped scratch database (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { testAuthHeader } from "../test-support/auth-test-env";

const PG_URL = process.env.CS_TEST_PG_URL;
const LIMIT = 5;

if (!PG_URL) {
  test("marketplace product limit (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "product_limit");
  const local = new pg.Pool({ ...scratch.config, max: 12 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@product-limit.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const call = async (method: string, path: string, as: string, body?: unknown) => {
    const r = await fetch(base() + path, {
      method, headers: { ...testAuthHeader(as), "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    });
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, text, json };
  };
  const seller = async () => {
    const id = `pl-${randomUUID().slice(0, 12)}`;
    await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)`, [id]);
    return id;
  };
  const create = (as: string, n: number | string) => call("POST", "/api/marketplace/products", as, {
    name: `Canary knife ${n}`, description: "Sharp", price: "10.00", category: "tools", inventory: 3, isDigital: false,
    shippingEnabled: true, deliveryMethods: ["shipping"],
  });
  const put = (as: string, id: string, body: Record<string, unknown>) => call("PUT", `/api/marketplace/products/${id}`, as, body);
  const deactivate = async (as: string, id: string) => assert.equal((await call("DELETE", `/api/marketplace/products/${id}`, as)).status, 200);
  const active = async (id: string) => Number((await local.query(`SELECT count(*) FROM products WHERE seller_id = $1 AND is_active = true`, [id])).rows[0].count);
  const total = async (id: string) => Number((await local.query(`SELECT count(*) FROM products WHERE seller_id = $1`, [id])).rows[0].count);
  const isActive = async (productId: string) => (await local.query(`SELECT is_active FROM products WHERE id = $1`, [productId])).rows[0].is_active;
  const fill = async (as: string, n = LIMIT) => {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const r = await create(as, i);
      assert.equal(r.status, 201, r.text);
      ids.push(r.json.product.id);
    }
    return ids;
  };

  /**
   * The interleaving the race needs, forced instead of hoped for. A separate connection holds `products` in SHARE mode, which lets
   * every read through (the count, the product lookup) and makes every write wait (the INSERT of a create, the UPDATE of a
   * reactivation). Only once all `n` requests are seen waiting on a lock is it released, so on a route that counts and then writes
   * without a slot, every request has counted before any of them writes. With the slot, one request waits at its write and the others
   * wait at the seller's advisory lock, and the count is taken again by each in turn.
   */
  const raceOnProducts = async <T>(n: number, start: () => Promise<T>) => {
    // Its own connections: every pooled one may be taken by a waiting request.
    const holder = new pg.Client(scratch.config);
    const watcher = new pg.Client(scratch.config);
    await holder.connect();
    await watcher.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("LOCK TABLE products IN SHARE MODE");
      const holderPid = (await holder.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      const calls = Array.from({ length: n }, () => start());
      const deadline = Date.now() + 10_000;
      let waiting = 0;
      while (Date.now() < deadline) {
        waiting = Number((await watcher.query(
          `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> $1 AND wait_event_type = 'Lock'`, [holderPid])).rows[0].count);
        if (waiting >= n) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(waiting, n, `only ${waiting} of ${n} requests were waiting while products was held`);
      await holder.query("COMMIT");
      return await Promise.all(calls);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await holder.end();
      await watcher.end();
    }
  };

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("L1 a seller creates 5 products; the 6th is 403 tier_limit_reached, and nothing is written", async () => {
    const s = await seller();
    await fill(s);
    const sixth = await create(s, "sixth");
    assert.equal(sixth.status, 403, sixth.text);
    assert.equal(sixth.json.error, "tier_limit_reached");
    assert.equal(sixth.json.limit, LIMIT);
    assert.equal(await total(s), LIMIT);
  });

  test("L2 at the limit, reactivating a deactivated product is 403 tier_limit_reached, and it stays inactive", async () => {
    const s = await seller();
    const ids = await fill(s);
    await deactivate(s, ids[0]);
    const replacement = await create(s, "replacement");
    assert.equal(replacement.status, 201, replacement.text);
    assert.equal(await active(s), LIMIT);
    const back = await put(s, ids[0], { isActive: true });
    assert.equal(back.status, 403, back.text);
    assert.equal(back.json.error, "tier_limit_reached");
    assert.equal(await isActive(ids[0]), false, "a deactivated product was reactivated past the limit");
    assert.equal(await active(s), LIMIT);
    // The whole round, repeated, is how a free seller held any number of listings.
    for (const id of ids.slice(1)) await deactivate(s, id);
    for (let i = 0; i < 4; i++) assert.equal((await create(s, `round2-${i}`)).status, 201);
    for (const id of ids) {
      const r = await put(s, id, { isActive: true, price: "11.00" });
      assert.equal(r.status, 403, `${id}: ${r.text}`);
    }
    assert.equal(await active(s), LIMIT, "deactivate, create, reactivate raised the active count past the limit");
  });

  test("L3 under the limit, deactivate and reactivate work, and an active product re-saved as active at the limit is fine", async () => {
    const s = await seller();
    const ids = await fill(s, 3);
    await deactivate(s, ids[0]);
    const back = await put(s, ids[0], { isActive: true });
    assert.equal(back.status, 200, back.text);
    assert.equal(await isActive(ids[0]), true);
    await fill(s, 2);
    assert.equal(await active(s), LIMIT);
    const resave = await put(s, ids[1], { isActive: true, price: "12.50" });
    assert.equal(resave.status, 200, resave.text);
    assert.equal(resave.json.product.price, "12.50");
  });

  test("L4 nine creates, each made to count before any of them writes: exactly 5 succeed", async () => {
    for (let round = 0; round < 2; round++) {
      const s = await seller();
      let i = 0;
      const answers = await raceOnProducts(9, () => create(s, i++));
      const statuses = answers.map((a) => a.status);
      assert.equal(statuses.filter((x) => x === 201).length, LIMIT, `round ${round}: ${JSON.stringify(statuses)}`);
      assert.equal(statuses.filter((x) => x === 403).length, 9 - LIMIT, `round ${round}: ${JSON.stringify(statuses)}`);
      assert.equal(await total(s), LIMIT, `round ${round}: concurrent creates passed the limit`);
    }
  });

  test("L5 three reactivations with one slot free, each made to count before any writes: exactly 1 succeeds", async () => {
    for (let round = 0; round < 2; round++) {
      const s = await seller();
      const ids = await fill(s);
      // Two deactivated, so one slot is free; a third inactive product comes from a create and a deactivation.
      for (const id of ids.slice(0, 2)) await deactivate(s, id);
      const third = await create(s, "third");
      assert.equal(third.status, 201, third.text);
      await deactivate(s, third.json.product.id);
      assert.equal(await active(s), LIMIT - 2);
      assert.equal((await create(s, "keep")).status, 201);
      assert.equal(await active(s), LIMIT - 1);
      const inactive = [ids[0], ids[1], third.json.product.id];
      const answers = await raceOnProducts(3, () => put(s, inactive.shift()!, { isActive: true }));
      const statuses = answers.map((a) => a.status);
      assert.equal(statuses.filter((x) => x === 200).length, 1, `round ${round}: ${JSON.stringify(statuses)}`);
      assert.equal(await active(s), LIMIT, `round ${round}: concurrent reactivations passed the limit`);
    }
  });

  test("L6 a seller already above the limit keeps their listings and can edit them, but cannot add one", async () => {
    const s = await seller();
    for (let i = 0; i < LIMIT + 2; i++) {
      await local.query(`INSERT INTO products (seller_id, name, price, category, images) VALUES ($1, $2, '10.00', 'tools', '[]'::jsonb)`, [s, `Old ${i}`]);
    }
    const id = (await local.query(`SELECT id FROM products WHERE seller_id = $1 LIMIT 1`, [s])).rows[0].id;
    const edit = await put(s, id, { price: "9.00", isActive: true });
    assert.equal(edit.status, 200, edit.text);
    assert.equal((await create(s, "more")).status, 403);
    assert.equal(await active(s), LIMIT + 2);
  });
}
