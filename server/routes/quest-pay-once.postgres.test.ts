/**
 * A daily quest pays its XP once, to the member, and a day's quests are assigned once (2026-12-27, `…KhTAvj`).
 *
 * Why this exists. `POST /api/quests/:questId/progress` adds a quest's XP to `user_drink_stats.total_points`, which the drinks
 * leaderboard ranks by. Measured here on `main` at 04868cd7:
 *   - it read the row, decided in JavaScript whether it was complete, then updated and paid with no condition, so completing calls
 *     at once each paid its XP and sent a notification;
 *   - a quest's first partial step wrote `xp_earned = 0`, so a quest whose target is above 1 paid nothing when it completed;
 *   - `increment` was any JSON value: a string was concatenated ("0" + "2" = "02"), and zero or a negative number was accepted;
 *   - the payment was an UPDATE of the stats row, so a member with no stats row (30 of production's 99 quest rows, GPT's read) was
 *     told "you earned N XP" and paid nothing;
 *   - two first visits to `GET /api/quests/daily` at once both found no quests for today and both assigned them.
 * The step is now one guarded UPDATE whose RETURNING decides whether to pay, in bigint and never past the target, in one transaction
 * with an upsert of the stats row and the notification; and the day's assignment holds a per-member lock and looks again first.
 *
 *   Q1 five completing calls, each made to read the quest as active before any claims it, pay its XP exactly once, with one notification;
 *   Q2 a quest with a target of 3 completes on its third step and pays its full reward, and its card keeps that reward meanwhile;
 *   Q3 an increment that is not a positive whole number is refused with 400, and nothing is written;
 *   Q4 a completed quest answers alreadyCompleted and pays nothing more;
 *   Q5 if the notification cannot be written, the quest is not completed or paid, and the next call completes and pays it once;
 *   Q6 two simultaneous partial steps both count, and three simultaneous steps that cross the target pay once;
 *   Q7 increments at and past 2^31 (to 2^53 - 1), and a sum past 2^31, complete the quest at its target and pay once: never a 500;
 *   Q8 a member with no stats row is paid into a new one; if the notification fails, no stats row is made and nothing completes;
 *   Q9 five first visits to the day's quests at once, each made to look before any assigns, assign one day's quests once.
 *
 * Seasonal events are NOT here: production has no `seasonal_events`, `event_participants` or `event_leaderboard` table (GPT's
 * read-only check, 14:40 ET), so that slice is held out of #2016. NOT decided here either: whether the client should report quest
 * steps at all, which is a product question (GPT and Myron).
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
  test("quest pay once (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "quest_pay_once");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@quest-pay-once.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const call = async (path: string, as: string, body: unknown = {}) => {
    const r = await fetch(base() + path, {
      method: "POST", headers: { ...testAuthHeader(as), "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    });
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, text, json };
  };
  const member = async (withStats = true) => {
    const id = `qe-${randomUUID().slice(0, 12)}`;
    await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)`, [id]);
    if (withStats) await local.query(`INSERT INTO user_drink_stats (user_id, total_points) VALUES ($1, 1000)`, [id]);
    return id;
  };
  const statsRows = async (id: string) => Number((await local.query(`SELECT count(*) FROM user_drink_stats WHERE user_id = $1`, [id])).rows[0].count);
  const points = async (id: string) => Number((await local.query(`SELECT total_points FROM user_drink_stats WHERE user_id = $1`, [id])).rows[0].total_points);
  const notices = async (id: string, type: string) => Number((await local.query(
    `SELECT count(*) FROM notifications WHERE user_id = $1 AND type = $2`, [id, type])).rows[0].count);

  /** A quest assigned to `m` today, as `assignDailyQuests` writes it: xp_earned holds the quest's reward. */
  const quest = async (m: string, target: number, xp: number) => {
    const slug = `qe-quest-${randomUUID().slice(0, 12)}`;
    const q = (await local.query(
      `INSERT INTO daily_quests (slug, title, description, quest_type, target_value, xp_reward) VALUES ($1, $1, 'test', 'make_drink', $2, $3) RETURNING id`,
      [slug, target, xp])).rows[0].id as string;
    const p = (await local.query(
      `INSERT INTO quest_progress (user_id, quest_id, date, current_progress, target_progress, status, xp_earned) VALUES ($1, $2, $5, 0, $3, 'active', $4) RETURNING id`,
      // `date` as the app writes it: Drizzle stores a timestamp-without-zone as UTC wall time (see cross-member-create/social.ts).
      [m, q, target, xp, new Date().toISOString().slice(0, 23).replace("T", " ")])).rows[0].id as string;
    return { questId: q, progressId: p };
  };
  const progressRow = async (id: string) => (await local.query(`SELECT current_progress, status, xp_earned, completed_at FROM quest_progress WHERE id = $1`, [id])).rows[0];

  /** Make every notification insert of `type` for `m` fail inside the database until the returned function is called. */
  const failNotices = async (m: string, type: string) => {
    const fn = `qe_fail_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    await local.query(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $f$
      BEGIN
        IF NEW.user_id = '${m}' AND NEW.type = '${type}' THEN
          RAISE EXCEPTION 'forced notification failure';
        END IF;
        RETURN NEW;
      END $f$`);
    await local.query(`CREATE TRIGGER ${fn} BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
    return async () => {
      await local.query(`DROP TRIGGER IF EXISTS ${fn} ON notifications`);
      await local.query(`DROP FUNCTION IF EXISTS ${fn}()`);
    };
  };

  /**
   * The interleaving the race needs, forced instead of hoped for (Codex on #2016). A separate connection locks the row FOR UPDATE, so
   * every request's eligibility read (a plain SELECT) still goes through and every claim UPDATE waits. Only once `n` requests are seen
   * waiting on that lock is it released. So each request has read the row as unclaimed before any of them claims it: an unguarded
   * claim then pays n times, every run, and a guarded one pays once.
   */
  const raceOn = <T>(_table: "quest_progress", id: string, n: number, start: () => Promise<T>) =>
    raceWhileHeld(`SELECT 1 FROM quest_progress WHERE id = $1 FOR UPDATE`, [id], n, start);
  /** `hold` runs in the holder's open transaction; it must let the requests' reads through and make their writes wait. */
  const raceWhileHeld = async <T>(hold: string, params: unknown[], n: number, start: () => Promise<T>) => {
    // Its own connections: every pooled one may be taken by a waiting request.
    const holder = new pg.Client(scratch.config);
    const watcher = new pg.Client(scratch.config);
    await holder.connect();
    await watcher.connect();
    try {
      await holder.query("BEGIN");
      await holder.query(hold, params);
      const holderPid = (await holder.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      const calls = Array.from({ length: n }, () => start());
      const deadline = Date.now() + 10_000;
      let waiting = 0;
      while (Date.now() < deadline) {
        waiting = Number((await watcher.query(
          // The first waiter is blocked by the holder; later ones queue behind it (a tuple lock, or the member's advisory lock), so
          // count every request waiting on a lock in this database.
          `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> $1 AND wait_event_type = 'Lock'`,
          [holderPid])).rows[0].count);
        if (waiting >= n) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(waiting, n, `only ${waiting} of ${n} requests were waiting while the lock was held`);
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

  test("Q1 five completing calls that all read the quest as active before any claims it pay its XP exactly once", async () => {
    const m = await member();
    const { questId, progressId } = await quest(m, 1, 75);
    const answers = await raceOn("quest_progress", progressId, 5, () => call(`/api/quests/${questId}/progress`, m));
    for (const a of answers) assert.equal(a.status, 200, a.text);
    assert.equal(answers.filter((a) => a.json.completed === true).length, 1, JSON.stringify(answers.map((a) => a.json)));
    assert.equal(answers.filter((a) => a.json.alreadyCompleted === true).length, 4, JSON.stringify(answers.map((a) => a.json)));
    assert.equal(await points(m), 1075, "a quest was paid more than once");
    assert.equal(await notices(m, "quest_complete"), 1);
    const row = await progressRow(progressId);
    assert.equal(row.status, "completed");
    assert.equal(row.current_progress, 1);
    assert.equal(row.xp_earned, 75);
  });

  test("Q6 simultaneous partial steps all count, and simultaneous steps that cross the target pay once (Greptile on #2016)", async () => {
    const m = await member();
    const { questId, progressId } = await quest(m, 3, 90);
    const partial = await raceOn("quest_progress", progressId, 2, () => call(`/api/quests/${questId}/progress`, m));
    for (const a of partial) assert.equal(a.status, 200, a.text);
    let row = await progressRow(progressId);
    assert.equal(row.current_progress, 2, "a simultaneous step was lost");
    assert.equal(row.status, "active");
    assert.equal(await points(m), 1000);
    const crossing = await raceOn("quest_progress", progressId, 3, () => call(`/api/quests/${questId}/progress`, m));
    for (const a of crossing) assert.equal(a.status, 200, a.text);
    assert.equal(crossing.filter((a) => a.json.completed === true).length, 1, JSON.stringify(crossing.map((a) => a.json)));
    row = await progressRow(progressId);
    assert.equal(row.status, "completed");
    assert.equal(row.current_progress, 3);
    assert.equal(await points(m), 1090, "steps crossing the target paid more than once");
    assert.equal(await notices(m, "quest_complete"), 1);
  });

  test("Q2 a quest with a target of 3 completes on its third step and pays its full reward", async () => {
    const m = await member();
    const { questId, progressId } = await quest(m, 3, 60);
    for (let step = 1; step <= 2; step++) {
      const a = await call(`/api/quests/${questId}/progress`, m);
      assert.equal(a.status, 200, a.text);
      assert.equal(a.json.completed, false);
      assert.equal(a.json.xpEarned, 0);
      const row = await progressRow(progressId);
      assert.equal(row.current_progress, step);
      assert.equal(row.status, "active");
      assert.equal(row.xp_earned, 60, "a partial step erased the quest's reward, so its card shows +0 XP and completing it pays nothing");
    }
    assert.equal(await points(m), 1000);
    const last = await call(`/api/quests/${questId}/progress`, m);
    assert.equal(last.status, 200, last.text);
    assert.equal(last.json.completed, true);
    assert.equal(last.json.xpEarned, 60);
    assert.equal(await points(m), 1060, "the completed quest did not pay its reward");
    assert.equal(await notices(m, "quest_complete"), 1);
  });

  test("Q3 an increment that is not a positive whole number is refused with 400, and nothing is written", async () => {
    const m = await member();
    const { questId, progressId } = await quest(m, 5, 40);
    for (const increment of ["2", 0, -3, 1.5, null, true, [1], { n: 1 }, 1e300]) {
      const a = await call(`/api/quests/${questId}/progress`, m, { increment });
      assert.equal(a.status, 400, `increment ${JSON.stringify(increment)}: ${a.text}`);
      const row = await progressRow(progressId);
      assert.equal(row.current_progress, 0, `increment ${JSON.stringify(increment)} moved progress`);
      assert.equal(row.status, "active");
    }
    const ok = await call(`/api/quests/${questId}/progress`, m, { increment: 2 });
    assert.equal(ok.status, 200, ok.text);
    assert.equal((await progressRow(progressId)).current_progress, 2);
    assert.equal(await points(m), 1000);
  });

  test("Q4 a completed quest answers alreadyCompleted and pays nothing more", async () => {
    const m = await member();
    const { questId } = await quest(m, 1, 30);
    assert.equal((await call(`/api/quests/${questId}/progress`, m)).json.completed, true);
    for (let i = 0; i < 3; i++) {
      const again = await call(`/api/quests/${questId}/progress`, m);
      assert.equal(again.status, 200, again.text);
      assert.equal(again.json.alreadyCompleted, true, again.text);
    }
    assert.equal(await points(m), 1030);
    assert.equal(await notices(m, "quest_complete"), 1);
  });

  test("Q5 if the notification cannot be written, the quest is not completed or paid; the next call completes and pays it once", async () => {
    const m = await member();
    const { questId, progressId } = await quest(m, 1, 45);
    const restore = await failNotices(m, "quest_complete");
    try {
      const failed = await call(`/api/quests/${questId}/progress`, m);
      assert.equal(failed.status, 500, failed.text);
      const row = await progressRow(progressId);
      assert.equal(row.status, "active", "the quest was completed although its notification failed");
      assert.equal(row.current_progress, 0);
      assert.equal(await points(m), 1000, "the quest was paid although its notification failed");
    } finally {
      await restore();
    }
    const retry = await call(`/api/quests/${questId}/progress`, m);
    assert.equal(retry.status, 200, retry.text);
    assert.equal(retry.json.completed, true);
    assert.equal(await points(m), 1045);
    assert.equal(await notices(m, "quest_complete"), 1);
  });

  test("Q7 increments at and past 2^31, and a sum past 2^31, complete the quest at its target and pay once (GPT on #2016)", async () => {
    for (const increment of [2147483647, 2147483648, Number.MAX_SAFE_INTEGER]) {
      const m = await member();
      const { questId, progressId } = await quest(m, 5, 20);
      const a = await call(`/api/quests/${questId}/progress`, m, { increment });
      assert.equal(a.status, 200, `increment ${increment}: ${a.text}`);
      assert.equal(a.json.completed, true, a.text);
      const row = await progressRow(progressId);
      assert.equal(row.current_progress, 5, `increment ${increment} took progress past the target`);
      assert.equal(row.status, "completed");
      assert.equal(await points(m), 1020);
      assert.equal((await call(`/api/quests/${questId}/progress`, m, { increment })).json.alreadyCompleted, true);
      assert.equal(await points(m), 1020);
    }
    // A sum past 2^31: one step short of the largest integer target.
    const m = await member();
    const { questId, progressId } = await quest(m, 2147483647, 20);
    await local.query(`UPDATE quest_progress SET current_progress = 2147483646 WHERE id = $1`, [progressId]);
    const a = await call(`/api/quests/${questId}/progress`, m, { increment: 5 });
    assert.equal(a.status, 200, a.text);
    assert.equal(a.json.completed, true);
    assert.equal((await progressRow(progressId)).current_progress, 2147483647);
    assert.equal(await points(m), 1020);
  });

  test("Q8 a member with no stats row is paid into a new one; if the notification fails, no row is made and nothing completes", async () => {
    const m = await member(false);
    const { questId } = await quest(m, 1, 40);
    const a = await call(`/api/quests/${questId}/progress`, m);
    assert.equal(a.status, 200, a.text);
    assert.equal(a.json.xpEarned, 40);
    assert.equal(await statsRows(m), 1, "the member was told they earned XP and has no stats row to hold it");
    assert.equal(await points(m), 40);
    assert.equal(await notices(m, "quest_complete"), 1);

    const n = await member(false);
    const q2 = await quest(n, 1, 40);
    const restore = await failNotices(n, "quest_complete");
    try {
      assert.equal((await call(`/api/quests/${q2.questId}/progress`, n)).status, 500);
      assert.equal(await statsRows(n), 0, "a stats row was made although the notification failed");
      assert.equal((await progressRow(q2.progressId)).status, "active");
    } finally {
      await restore();
    }
    assert.equal((await call(`/api/quests/${q2.questId}/progress`, n)).json.completed, true);
    assert.equal(await points(n), 40);
    assert.equal(await notices(n, "quest_complete"), 1);
  });

  test("Q9 five first visits to the day's quests, each made to look before any assigns, assign one day's quests once (GPT on #2016)", async () => {
    for (let i = 0; i < 3; i++) {
      await local.query(`INSERT INTO daily_quests (slug, title, description, quest_type) VALUES ($1, $1, 'test', 'make_drink')`, [`qe-daily-${randomUUID().slice(0, 12)}`]);
    }
    const m = await member();
    const answers = await raceWhileHeld(`LOCK TABLE quest_progress IN SHARE MODE`, [], 5, async () => {
      const r = await fetch(base() + "/api/quests/daily", { headers: testAuthHeader(m), signal: AbortSignal.timeout(15_000) });
      return { status: r.status, json: await r.json().catch(() => null) };
    });
    for (const a of answers) assert.equal(a.status, 200, JSON.stringify(a.json));
    const assigned = Number((await local.query(`SELECT count(*) FROM quest_progress WHERE user_id = $1`, [m])).rows[0].count);
    assert.equal(assigned, 3, `five first visits assigned ${assigned} quests for one day`);
    for (const a of answers) assert.equal(a.json.quests.length, 3, JSON.stringify(a.json));
    assert.equal(await notices(m, "daily_quests"), 1);
  });
}
