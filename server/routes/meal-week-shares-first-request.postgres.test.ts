/**
 * meal_plan_week_shares is created at runtime (no migration builds it). Three routers read it, and before this suite only ONE of them --
 * the week planner (routes/meal-planner-week/schema.ts) -- created it. The other two are mounted before it in routes/index.ts:
 *   - meal-social: a shared week's comments, likes and saves first ask whether the week is public;
 *   - meal-plans: the planner event endpoint checks a shared-week token, and creator analytics counts a creator's shared weeks.
 * So on a database where nobody had opened the week planner yet, the first such request answered 500 ("relation meal_plan_week_shares
 * does not exist"), even for a token that simply does not exist. Production has the table, so this was never a production 500; it is
 * a fresh-database (and CI-order) defect, and the routes now create what they read.
 *
 * Each test is the FIRST request of its kind on a fresh production-shaped database, through the real app: nothing has initialized the
 * week planner, and the suite asserts that before every call.
 *
 * Real HTTP, the real app, real SQL (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { testAuthHeader } from "../test-support/auth-test-env";

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("meal week shares on a fresh database (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "weekshares");
  const local = new pg.Pool({ ...scratch.config, max: 4 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@weekshares.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { mealSocialSchema } = await import("./meal-social");
  let server: Server;
  const USER = `weekshares-${process.pid}`;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, {
      method, headers: { ...testAuthHeader(USER), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, text: (await res.text()).slice(0, 300) };
  };
  const tableExists = async () => (await local.query(`SELECT to_regclass('public.meal_plan_week_shares') IS NOT NULL AS ok`)).rows[0].ok as boolean;
  // A fresh database for each test: the table gone AND meal-social's initializer forgotten, since it caches its success.
  const dropIt = async () => { await local.query(`DROP TABLE IF EXISTS meal_plan_week_shares CASCADE`); mealSocialSchema.resetForTests(); };

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1, $2, $3, 'Week shares')`, [USER, USER, `${USER}@test.invalid`]);
    await dropIt();
  });
  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("the planner event endpoint answers an unknown shared-week token with 404 when nothing has created the table yet", async () => {
    assert.equal(await tableExists(), false, "precondition: the table does not exist");
    const r = await call("POST", "/api/meal-planner/events", { eventType: "shared_week_view", sharedWeekToken: "no-such-week-token" });
    assert.equal(r.status, 404, r.text);
  });

  test("creator analytics answers 200 when nothing has created the table yet", async () => {
    await dropIt();
    assert.equal(await tableExists(), false, "precondition: the table does not exist");
    const r = await call("GET", "/api/analytics");
    assert.equal(r.status, 200, r.text);
  });

  test("a shared week's comments answer an unknown token with 404 when nothing has created the table yet", async () => {
    await dropIt();
    assert.equal(await tableExists(), false, "precondition: the table does not exist");
    const r = await call("GET", "/api/meal-planner/week/shared/no-such-week-token/comments");
    assert.equal(r.status, 404, r.text);
  });
}
