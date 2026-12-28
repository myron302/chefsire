/**
 * An achievement's points are awarded once, however often "Check achievements" is pressed (2026-12-27, `…KhTAw6`).
 *
 * Why this exists. `POST /api/achievements/check` (the meal planner's "Check achievements" button) adds each unlocked achievement's XP to
 * `user_drink_stats.total_points`, which the drinks leaderboard ranks by. The only record that an achievement had been awarded was its
 * notification. So, measured here on `main` at 04868cd7:
 *   - a member who pressed "Clear all" on the notifications page (or deleted that one notification) was awarded the same XP again on the
 *     next check, and again after every clear: a loop of the two buttons, or of two requests, raises anyone's total without limit;
 *   - two checks at once both found no notification, and both awarded.
 * The stats row has always had an `achievements` column for exactly this, and nothing wrote it.
 *
 *   A1 the first check awards an unlocked achievement once (points and one notification); a second check awards nothing;
 *   A2 after "Clear all", through the real route, a check awards no points and no new notification;
 *   A3 five checks at once award each achievement exactly once;
 *   A4 an award made before this change (its notification, but no entry in `achievements`) is recorded without paying it again;
 *   A5 a member with no stats row is notified once and is given no stats row and no points, as before;
 *   A6 if the notification cannot be written, the award is not recorded or paid either, and the next check pays and notifies it once
 *      (Codex and Greptile on #2012: the award committed before its notification, so a failed insert lost the notification for good).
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
  test("achievement award once (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "achievement_once");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@achievement-once.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const call = async (method: string, path: string, as: string) => {
    const r = await fetch(base() + path, {
      method, headers: { ...testAuthHeader(as), "content-type": "application/json" },
      body: method === "GET" ? undefined : "{}", signal: AbortSignal.timeout(15_000),
    });
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, text, json };
  };
  const check = async (as: string) => {
    const r = await call("POST", "/api/achievements/check", as);
    assert.equal(r.status, 200, r.text);
    return r.json as { newlyUnlocked: Array<{ id: string }>; count: number };
  };
  const member = async (points: number | null) => {
    const id = `ach-${randomUUID().slice(0, 12)}`;
    await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)`, [id]);
    if (points !== null) await local.query(`INSERT INTO user_drink_stats (user_id, total_points) VALUES ($1, $2)`, [id, points]);
    return id;
  };
  const points = async (id: string) => (await local.query(`SELECT total_points FROM user_drink_stats WHERE user_id = $1`, [id])).rows[0]?.total_points ?? null;
  const notices = async (id: string, achievementId: string) => Number((await local.query(
    `SELECT count(*) FROM notifications WHERE user_id = $1 AND type = 'achievement' AND metadata->>'achievementId' = $2`, [id, achievementId])).rows[0].count);

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  // 150 points unlocks only first_steps (100 points, +50 XP) for a member with no posts, quests, streak or followers.
  test("A1 the first check awards first_steps once; a second check awards nothing", async () => {
    const m = await member(150);
    const first = await check(m);
    assert.deepEqual(first.newlyUnlocked.map((a) => a.id), ["first_steps"]);
    assert.equal(await points(m), 200);
    assert.equal(await notices(m, "first_steps"), 1);
    const second = await check(m);
    assert.equal(second.count, 0, JSON.stringify(second));
    assert.equal(await points(m), 200);
    assert.equal(await notices(m, "first_steps"), 1);
  });

  test("A2 after Clear all notifications, a check awards no points and no new notification", async () => {
    const m = await member(150);
    await check(m);
    assert.equal(await points(m), 200);
    for (let i = 0; i < 3; i++) {
      const cleared = await call("DELETE", "/api/notifications/clear-all", m);
      assert.equal(cleared.status, 200, cleared.text);
      const again = await check(m);
      assert.equal(again.count, 0, `round ${i}: ${JSON.stringify(again)}`);
    }
    assert.equal(await points(m), 200, "clearing notifications let the same achievement be paid again");
    assert.equal(await notices(m, "first_steps"), 0);
  });

  test("A3 five checks at once award first_steps exactly once", async () => {
    const m = await member(150);
    const answers = await Promise.all(Array.from({ length: 5 }, () => check(m)));
    assert.equal(answers.reduce((n, a) => n + a.count, 0), 1, JSON.stringify(answers));
    assert.equal(await points(m), 200);
    assert.equal(await notices(m, "first_steps"), 1);
  });

  test("A4 an award made before this change (a notification, no recorded entry) is recorded without paying it again", async () => {
    const m = await member(200);
    await local.query(`INSERT INTO notifications (user_id, type, title, message, metadata) VALUES ($1, 'achievement', 'old', 'old', '{"achievementId":"first_steps","xpReward":50}'::jsonb)`, [m]);
    const r = await check(m);
    assert.equal(r.count, 0, JSON.stringify(r));
    assert.equal(await points(m), 200);
    // Recorded, so clearing the old notification cannot make it payable either.
    await call("DELETE", "/api/notifications/clear-all", m);
    assert.equal((await check(m)).count, 0);
    assert.equal(await points(m), 200);
  });

  test("A5 a member with no stats row is notified once and given no stats row or points", async () => {
    const m = await member(null);
    for (let i = 0; i < 10; i++) await local.query(`INSERT INTO posts (user_id, caption, image_url) VALUES ($1, 'p', '/uploads/p.png')`, [m]);
    assert.deepEqual((await check(m)).newlyUnlocked.map((a) => a.id), ["social_butterfly"]);
    assert.equal((await check(m)).count, 0);
    assert.equal(await notices(m, "social_butterfly"), 1);
    assert.equal(await points(m), null, "a stats row was created");
  });

  test("A6 a failed notification leaves the award unrecorded and unpaid; the next check pays and notifies it once", async () => {
    const m = await member(150);
    // One-shot failure of this member's achievement notification, inside the database, so the route sees a real insert error.
    await local.query(`CREATE TABLE IF NOT EXISTS a6_fail_once (user_id text PRIMARY KEY)`);
    await local.query(`CREATE OR REPLACE FUNCTION a6_fail_once() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.type = 'achievement' AND EXISTS (SELECT 1 FROM a6_fail_once WHERE user_id = NEW.user_id) THEN
          RAISE EXCEPTION 'a6: notification refused';
        END IF;
        RETURN NEW;
      END $$`);
    await local.query(`DROP TRIGGER IF EXISTS a6_fail_once ON notifications`);
    await local.query(`CREATE TRIGGER a6_fail_once BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION a6_fail_once()`);
    await local.query(`INSERT INTO a6_fail_once (user_id) VALUES ($1)`, [m]);
    try {
      const failed = await call("POST", "/api/achievements/check", m);
      assert.equal(failed.status, 500, failed.text);
      assert.equal(await points(m), 150, "the award was paid although its notification failed");
      const entry = (await local.query(`SELECT achievements FROM user_drink_stats WHERE user_id = $1`, [m])).rows[0].achievements;
      assert.deepEqual(entry ?? [], [], "the award was recorded although its notification failed");
      await local.query(`DELETE FROM a6_fail_once WHERE user_id = $1`, [m]);
      assert.deepEqual((await check(m)).newlyUnlocked.map((a) => a.id), ["first_steps"]);
      assert.equal(await points(m), 200);
      assert.equal(await notices(m, "first_steps"), 1);
      assert.equal((await check(m)).count, 0);
      assert.equal(await points(m), 200);
    } finally {
      await local.query(`DROP TRIGGER IF EXISTS a6_fail_once ON notifications`);
    }
  });
}
