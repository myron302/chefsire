/**
 * The daily streak check-in cannot be repeated for points (2026-12-27, `…KhTAw6`).
 *
 * Why this exists. `POST /api/streaks/checkin` decides "already checked in today" and "checked in yesterday, so the streak goes on" from
 * `user_drink_stats.last_streak_date`, and writes that column back after each check-in. **No such column exists**: not in Drizzle's
 * `userDrinkStats`, not in any migration, and not in the production-shaped database the tests build from production's catalogue. Drizzle
 * drops the unknown key from the update without a word, so the date read back is always undefined. So, measured here on `main` at
 * 04868cd7, for a member who has the stats row that making a drink gives:
 *   - every check-in is that member's "first", so the streak is 1 forever and no milestone is ever reached;
 *   - and nothing stops a second one: each POST answers success and adds 12 points to `total_points`, which is what the drinks
 *     leaderboard ranks by. A loop of requests puts anyone at the top.
 * No page calls the route (`/api/streaks` has no client caller), so only a direct request reaches it; the leaderboard is public.
 *
 *   S1 the check-in is paused: it answers 503 with STREAK_CHECKIN_PAUSED, however many times it is called, and changes nothing: not
 *      the points, not the streak, and no notification;
 *   S2 the status read still answers, from the stats row as it stands;
 *   S3 a caller who is not signed in gets 401.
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

if (!PG_URL) {
  test("streak check-in (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "streak_checkin");
  const local = new pg.Pool({ ...scratch.config, max: 4 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@streak-checkin.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const member = `streak-${randomUUID().slice(0, 12)}`;
  const call = async (method: string, path: string, as: string | null) => {
    const r = await fetch(base() + path, {
      method, headers: { ...(as ? testAuthHeader(as) : {}), "content-type": "application/json" },
      body: method === "POST" ? "{}" : undefined, signal: AbortSignal.timeout(15_000),
    });
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, text, json };
  };
  const stats = async () => (await local.query(
    `SELECT total_points, current_streak, longest_streak, updated_at::text AS updated FROM user_drink_stats WHERE user_id = $1`, [member])).rows[0];
  const notices = async () => Number((await local.query(`SELECT count(*) FROM notifications WHERE user_id = $1`, [member])).rows[0].count);

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)`, [member]);
    // The row making a drink gives a member: some points, a streak of 3 from drinks.
    await local.query(`INSERT INTO user_drink_stats (user_id, total_points, current_streak, longest_streak) VALUES ($1, 40, 3, 5)`, [member]);
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("S1 the check-in is paused: every call answers 503 STREAK_CHECKIN_PAUSED and changes no points, streak or notification", async () => {
    const before = await stats();
    const answers = [];
    for (let i = 0; i < 5; i++) answers.push(await call("POST", "/api/streaks/checkin", member));
    assert.deepEqual(answers.map((a) => `${a.status} ${a.json?.code}`), Array(5).fill("503 STREAK_CHECKIN_PAUSED"), answers.map((a) => a.text).join("\n"));
    assert.deepEqual(await stats(), before, "a paused check-in changed the stats row");
    assert.equal(await notices(), 0, "a paused check-in wrote a notification");
  });

  test("S2 the status read still answers from the stats row as it stands", async () => {
    const status = await call("GET", "/api/streaks/status", member);
    assert.equal(status.status, 200, status.text);
    assert.equal(status.json?.currentStreak, 3, status.text);
    assert.equal(status.json?.longestStreak, 5, status.text);
  });

  test("S3 a caller who is not signed in gets 401 and nothing is written", async () => {
    const before = await stats();
    const r = await call("POST", "/api/streaks/checkin", null);
    assert.equal(r.status, 401, r.text);
    assert.deepEqual(await stats(), before);
  });
}
