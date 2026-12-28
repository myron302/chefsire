/**
 * `PATCH /drinks/user-drink-stats/:userId` passed `req.body` into `.set({ ...updates })`.
 *
 * The route is `requireAuth` and `resolveSelfUserId` pins the `WHERE` to the caller, so the obvious reading is
 * "a member can inflate their own gamification numbers" -- which is true and is the least of it. The body was
 * not validated at all, and `Partial<UserDrinkStats>` includes the table's OWN KEY COLUMNS, so `user_id` and
 * `id` were settable too. `user_id` carries a UNIQUE constraint.
 *
 * The only legitimate client write on this route sends exactly one field: `client/src/pages/drinks/detoxes`
 * sends `{ activeCleanseProgramIds: [...] }`. Every other column is computed by the server from recorded
 * activity (`storage.recordDrinkMade` and friends). So the allow-list is one field, and the tests below assert
 * both halves: the forbidden columns are refused, and that one field still works.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import pg from "pg";
import type { AddressInfo } from "node:net";
import { getTableColumns, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { parseLocalTestDatabaseUrl } from "../test-support/local-test-database";
import { testAuthHeader } from "../test-support/auth-test-env";

process.env.DATABASE_URL ||= "postgres://u:p@uds-tests.invalid/none";
const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("user drink stats mass assignment (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const local = new pg.Pool(parseLocalTestDatabaseUrl(PG_URL));
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));

  const schema = await import("../../shared/schema");
  const dialect = new PgDialect();
  const ddl = (table: any, name: string, extra = "") => {
    const cols = Object.values(getTableColumns(table)).map((c: any) => {
      const type = ({ PgInteger: "integer", PgBoolean: "boolean", PgTimestamp: "timestamp", PgJsonb: "jsonb", PgNumeric: "numeric", PgReal: "real", PgSerial: "serial", PgBigSerial53: "bigserial", PgBigSerial64: "bigserial" } as Record<string, string>)[c.columnType] ?? "text";
      let def = "";
      if (c.hasDefault && c.default !== undefined) {
        def = typeof c.default === "object" && c.default !== null && "queryChunks" in c.default
          ? ` DEFAULT ${dialect.sqlToQuery(c.default as SQL).sql}`
          : typeof c.default === "string" ? ` DEFAULT '${c.default.replace(/'/g, "''")}'` : ` DEFAULT ${c.default}`;
      }
      return `${c.name} ${type}${c.primary ? " PRIMARY KEY" : ""}${def}`;
    });
    return `CREATE TABLE ${name} (${cols.join(",")}${extra})`;
  };

  await local.query(`DROP TABLE IF EXISTS user_drink_stats, users CASCADE`);
  await local.query(`
    ${ddl(schema.users, "users", ", UNIQUE (username), UNIQUE (email)")};
    -- The UNIQUE on user_id is the whole reason the user_id test below has the outcome it does, so it is
    -- created here exactly as the schema declares it rather than left off as a harness convenience.
    ${ddl(schema.userDrinkStats, "user_drink_stats", ", UNIQUE (user_id)")};
  `);

  const { default: drinksRouter } = await import("./drinks");
  const app = express();
  app.use(express.json());
  app.use("/api/drinks", drinksRouter);
  const server = app.listen(0);
  test.after(async () => { server.close(); await local.end(); });
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/drinks`;

  const ids: Record<string, string> = {};
  const user = async (key: string) => {
    ids[key] = (await local.query(
      `INSERT INTO users (username, email, display_name, password, subscription_tier, monthly_revenue, google_id)
       VALUES ($1, $2, $1, 'x', 'free', '0', NULL) RETURNING id`, [key, `${key}@example.test`],
    )).rows[0].id;
  };

  const patch = async (targetKey: string, body: unknown, as: string) => {
    const res = await fetch(`${base()}/user-drink-stats/${encodeURIComponent(ids[targetKey])}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", ...testAuthHeader(ids[as]) },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* non-json */ }
    return { status: res.status, text, json };
  };
  const statsRow = async (key: string) =>
    (await local.query(`SELECT * FROM user_drink_stats WHERE user_id = $1`, [ids[key]])).rows[0] ?? null;

  test.before(async () => {
    for (const k of ["attacker", "victim", "newcomer"]) await user(k);
    // `attacker` and `victim` start with a row, created the way the app creates one. `newcomer` deliberately
    // has NONE -- which is the common case for any member who has not used the drinks feature yet, and it is
    // what decides the outcome of U2b below.
    for (const k of ["attacker", "victim"]) {
      await local.query(`INSERT INTO user_drink_stats (user_id, total_points, level) VALUES ($1, 10, 1)`, [ids[k]]);
    }
  });

  test("U1 a member cannot award themselves points, levels or badges", async () => {
    // `activeCleanseProgramIds` is included DELIBERATELY. Without it this body is also rejected for omitting
    // the one permitted field, and then the test passes whether or not the forbidden fields are refused --
    // which is exactly what happened: it went green against a schema where strictness had been removed.
    // Including the legal field makes the refusal attributable to the forbidden ones and nothing else.
    const r = await patch("attacker", {
      activeCleanseProgramIds: ["1-day"],
      totalPoints: 999999, level: 99, currentStreak: 365, longestStreak: 365,
      badges: ["founder", "verified"], achievements: [{ id: "x", name: "All of them", earnedAt: "2026-01-01" }],
    }, "attacker");
    assert.equal(r.status, 400, `the write must be refused, got ${r.status}: ${r.text}`);

    const row = await statsRow("attacker");
    assert.equal(Number(row.total_points), 10, "points must be unchanged");
    assert.equal(Number(row.level), 1, "level must be unchanged");
    assert.deepEqual(row.badges, [], "badges must be unchanged");
    assert.deepEqual(row.active_cleanse_programs, [], "and the legal field must not be applied either");
  });

  test("U2 a member cannot repoint their stats row at another member", async () => {
    // The one that is not merely self-inflation. `user_id` is a column of this table and the body was spread
    // straight into `.set()`, so this UPDATE rewrote the caller's own row to carry the victim's id. The WHERE
    // being pinned to the caller does not help: it selects the row, it does not protect the columns.
    const before = await statsRow("victim");
    const r = await patch("attacker", { activeCleanseProgramIds: ["1-day"], userId: ids.victim }, "attacker");
    assert.equal(r.status, 400, `must be refused, got ${r.status}: ${r.text}`);

    const attackerRow = await statsRow("attacker");
    assert.ok(attackerRow, "the attacker must still have their own row");
    const victimRow = await statsRow("victim");
    assert.equal(victimRow.id, before.id, "the victim's row must be the same row it was");
    assert.equal(Number(victimRow.total_points), Number(before.total_points), "and untouched");
  });

  test("U2b and the UNIQUE constraint is not the protection -- a member with no row yet has none", async () => {
    // U2 came back 500 only because `victim` already had a row and `user_id` is UNIQUE. A member who has
    // never used the drinks feature has no row at all, so nothing collides and the UPDATE succeeds: the
    // attacker's row is rewritten to carry the newcomer's id, and the numbers the attacker put in it become
    // the newcomer's stats. Relying on a UNIQUE index to stop a mass assignment protects only the users who
    // happen to have a row already.
    assert.equal(await statsRow("newcomer"), null, "fixture precondition: the newcomer has no stats row");

    const r = await patch("attacker", { activeCleanseProgramIds: ["1-day"], userId: ids.newcomer, totalPoints: 888888 }, "attacker");
    assert.equal(r.status, 400, `must be refused, got ${r.status}: ${r.text}`);

    assert.equal(await statsRow("newcomer"), null, "no row may be created for another member");
    const attackerRow = await statsRow("attacker");
    assert.ok(attackerRow, "and the attacker must still have their own row");
    assert.equal(Number(attackerRow.total_points), 10, "with its own numbers");
  });

  test("U3 nor overwrite the primary key", async () => {
    const r = await patch("attacker", { activeCleanseProgramIds: ["1-day"], id: "00000000-0000-0000-0000-000000000000" }, "attacker");
    assert.equal(r.status, 400, `must be refused, got ${r.status}: ${r.text}`);
    const row = await statsRow("attacker");
    assert.notEqual(row.id, "00000000-0000-0000-0000-000000000000", "the key must be unchanged");
  });

  test("U4 the one field the app actually sends still works", async () => {
    // The entitled half. Without this, the fix could be "refuse every PATCH", which passes U1-U3 and breaks
    // the detox page -- the failure mode a leak-only test cannot see.
    const r = await patch("attacker", { activeCleanseProgramIds: ["3-day", "7-day"] }, "attacker");
    assert.equal(r.status, 200, `the legitimate write must succeed: ${r.text}`);
    const row = await statsRow("attacker");
    assert.deepEqual(row.active_cleanse_programs, ["3-day", "7-day"], "the programs must be persisted");
  });

  test("U5 a forbidden field alongside a permitted one is refused whole, not partially applied", async () => {
    // A filter that silently DROPS unknown keys would let this through with the legal part applied, which
    // reads as success to the caller and teaches nothing. Rejecting the request is the honest answer.
    const r = await patch("attacker", { activeCleanseProgramIds: ["1-day"], totalPoints: 500000 }, "attacker");
    assert.equal(r.status, 400, `must be refused, got ${r.status}: ${r.text}`);
    const row = await statsRow("attacker");
    assert.equal(Number(row.total_points), 10, "points must be unchanged");
    assert.deepEqual(row.active_cleanse_programs, ["3-day", "7-day"], "and the legal part must NOT be applied");
  });

  test("U5b an empty body is a no-op rather than an error, because this is a PATCH", async () => {
    // The field is optional for this reason. It also matters for the mutation table: while it was REQUIRED,
    // every forbidden-field test above was being refused for the missing field instead of the forbidden one.
    const r = await patch("attacker", {}, "attacker");
    assert.equal(r.status, 200, `an empty PATCH must be accepted: ${r.text}`);
    const row = await statsRow("attacker");
    assert.deepEqual(row.active_cleanse_programs, ["3-day", "7-day"], "and must change nothing");
  });

  test("U6 another member's row is still refused outright, so self-scoping is intact", async () => {
    const r = await patch("victim", { activeCleanseProgramIds: ["1-day"] }, "attacker");
    assert.equal(r.status, 403, `cross-user writes must be refused, got ${r.status}: ${r.text}`);
  });
}
