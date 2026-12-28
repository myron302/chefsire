/**
 * The substitutions router must not be able to exit the server when an idle database connection drops.
 *
 * server/db/index.ts was fixed for exactly this in Stability Phase 2C: an idle pooled connection that the database or
 * network drops emits "error" on its pool, Node treats an "error" event with no listener as an uncaught exception,
 * and server/index.ts exits on those. db-outage.postgres.test.ts proves the shared pool is safe.
 *
 * But server/routes/substitutions.ts built a SECOND pool of its own (`new Pool({ connectionString })`) with no
 * "error" listener -- and none of the shared pool's connection timeout, its `max: 5` (the comment there explains that
 * two default pools had already exceeded Neon's free-tier connection limit once) or its sslmode. Any Cook-mode or
 * substitution search left a connection idle in it, and the next Neon suspend or network blip ended the process.
 * Measured on main at b70fb951: one GET, then a severed idle connection -> uncaughtException
 * ("Connection terminated unexpectedly").
 *
 * This runs the REAL router module over the Neon driver, through the same fault proxy db-outage uses. Needs
 * TEST_DATABASE_URL (loopback-only, database name containing "test"); skipped otherwise.
 */
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import pg from "pg";
import { parseLocalTestDatabaseUrl } from "../test-support/local-test-database";
import { createScratchDatabase } from "../test-support/scratch-database";

const RAW = process.env.TEST_DATABASE_URL;

if (!RAW) {
  test("substitutions idle-drop (skipped: TEST_DATABASE_URL not set)", { skip: true }, () => {});
} else {
  const scratch = await createScratchDatabase(RAW, "subs_idle_drop");
  const local = parseLocalTestDatabaseUrl(scratch.url);
  // The substitution tables, as substitution-cook-search.postgres.test.ts builds them. The query must SUCCEED: pg-pool
  // destroys a client whose query failed, so an erroring request leaves no idle connection and would prove nothing.
  const setup = new pg.Client(local);
  await setup.connect();
  await setup.query(`
    CREATE TABLE substitution_ingredients (id text PRIMARY KEY, ingredient text NOT NULL, aliases jsonb NOT NULL DEFAULT '[]');
    CREATE TABLE substitutions (
      id text PRIMARY KEY, ingredient_id text NOT NULL, text text NOT NULL, components jsonb NOT NULL DEFAULT '[]',
      method jsonb NOT NULL DEFAULT '{}', ratio text, context text, signature text NOT NULL DEFAULT '',
      diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]', provenance jsonb NOT NULL DEFAULT '[]',
      variants jsonb NOT NULL DEFAULT '[]'
    );
    INSERT INTO substitution_ingredients(id, ingredient) VALUES ('bm', 'Buttermilk');
    INSERT INTO substitutions (id, ingredient_id, text, ratio, context) VALUES ('s1', 'bm', 'Milk plus lemon juice', '1:1', 'baking');
  `);
  await setup.end();
  const { startFaultProxy, useNeonFaultProxy } = await import("../test-support/neon-fault-proxy");
  const proxy = await startFaultProxy({ host: local.host, port: local.port });
  useNeonFaultProxy(proxy.port);
  process.env.NODE_ENV = "test";
  process.env.DATABASE_URL = scratch.url;
  process.env.DB_CONNECT_TIMEOUT_MS = "1500";

  const uncaught: unknown[] = [];
  const onUncaught = (error: unknown) => uncaught.push(error);
  process.on("uncaughtException", onUncaught);

  // Imported AFTER the driver points at the proxy and DATABASE_URL is set, exactly as production imports it at boot.
  const { default: substitutionsRouter } = await import("./substitutions");
  const { pool } = await import("../db");
  const app = express();
  app.use("/api/substitutions", substitutionsRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/api/substitutions`;

  test.after(async () => {
    proxy.cutAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool?.end().catch(() => {});
    await proxy.close();
    await scratch.drop();
    process.off("uncaughtException", onUncaught);
  });

  test("an idle connection the router used is severed: no uncaught exception, and the next request still works", async () => {
    // A successful search leaves its pooled connection idle in whichever pool the router uses. That idle connection
    // is the subject.
    const opened = proxy.accepted;
    const first = await fetch(`${base}?q=milk`);
    assert.equal(first.status, 200, "the search succeeded, so its connection went back to the pool idle");
    assert.match(await first.text(), /Milk plus lemon juice/, "and it read the row through the proxy");
    assert.ok(proxy.accepted > opened, "the request opened a database connection through the proxy (the suite is not vacuous)");

    const before = uncaught.length;
    proxy.cutAll();
    await new Promise((resolve) => setTimeout(resolve, 800));
    assert.deepEqual(uncaught.slice(before).map(String), [], "no uncaughtException from the dropped idle connection");

    // And the router recovers without a restart: the next request opens a fresh connection.
    const reopened = proxy.accepted;
    const second = await fetch(`${base}?q=milk`);
    assert.equal(second.status, 200, "the same answer as before the drop");
    assert.match(await second.text(), /Milk plus lemon juice/);
    assert.ok(proxy.accepted > reopened, "a fresh connection was opened");
  });
}
