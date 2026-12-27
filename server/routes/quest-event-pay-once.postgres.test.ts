/**
 * A daily quest and a seasonal event each pay their XP once (2026-12-27, `…KhTAvj`).
 *
 * Why this exists. `POST /api/quests/:questId/progress` and `POST /api/events/:eventId/complete` both add XP to
 * `user_drink_stats.total_points`, which the drinks leaderboard ranks by. Both read a row, decided in JavaScript whether it was
 * already paid, then updated it and paid with no condition on the update. Measured here on `main` at 04868cd7:
 *   - several completing calls to a quest at once each found it `active`, and each paid its XP and sent a notification;
 *   - several `complete` calls to an event at once each found `reward_claimed = false`, and each paid 50 XP or more;
 *   - a quest's first partial step wrote `xp_earned = 0` ("xpEarned: isComplete ? progress.xpEarned : 0"), so a quest whose target
 *     is above 1 paid nothing when it completed, and its card showed "+0 XP" from the first step on;
 *   - `increment` was any JSON value: a string was concatenated ("0" + "2" = "02"), and zero or a negative number was accepted.
 * Each claim is now one guarded UPDATE (`… AND status IS DISTINCT FROM 'completed'`, `… AND reward_claimed IS NOT TRUE`) whose
 * RETURNING decides whether to pay, in one transaction with the payment and the notification.
 *
 *   Q1 five completing calls, each made to read the quest as active before any claims it, pay its XP exactly once, with one notification;
 *   Q2 a quest with a target of 3 completes on its third step and pays its full reward, and its card keeps that reward meanwhile;
 *   Q3 an increment that is not a positive whole number is refused with 400, and nothing is written;
 *   Q4 a completed quest answers alreadyCompleted and pays nothing more;
 *   Q5 if the notification cannot be written, the quest is not completed or paid, and the next call completes and pays it once;
 *   Q6 two simultaneous partial steps both count, and three simultaneous steps that cross the target pay once;
 *   E1 five `complete` calls, each made to read the reward as unclaimed before any claims it, pay exactly once, with one notification;
 *   E2 a second `complete` is refused with 400 and pays nothing;
 *   E3 if the notification cannot be written, the reward is not claimed or paid, and the next call claims and pays it once.
 *
 * NOT decided here: whether the client should report quest steps and event scores at all. That is a product question (GPT and Myron).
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
  test("quest and event pay once (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "quest_event_once");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@quest-event-once.invalid/none";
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
  const member = async () => {
    const id = `qe-${randomUUID().slice(0, 12)}`;
    await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)`, [id]);
    await local.query(`INSERT INTO user_drink_stats (user_id, total_points) VALUES ($1, 1000)`, [id]);
    return id;
  };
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

  /** An active seasonal event `m` has joined. No leaderboard row, so the reward is the 50 XP participant tier. */
  const joinedEvent = async (m: string) => {
    const slug = `qe-event-${randomUUID().slice(0, 12)}`;
    const e = (await local.query(
      `INSERT INTO seasonal_events (slug, title, description, event_type, start_date, end_date) VALUES ($1, $1, 'test', 'challenge', now() - interval '1 day', now() + interval '1 day') RETURNING id`,
      [slug])).rows[0].id as string;
    await local.query(`INSERT INTO event_participants (event_id, user_id, score) VALUES ($1, $2, 10)`, [e, m]);
    return e;
  };
  const claimed = async (e: string, m: string) => (await local.query(`SELECT reward_claimed FROM event_participants WHERE event_id = $1 AND user_id = $2`, [e, m])).rows[0].reward_claimed;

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
  const raceOn = async <T>(table: "quest_progress" | "event_participants", id: string, n: number, start: () => Promise<T>) => {
    const holder = new pg.Client(scratch.config);
    await holder.connect();
    try {
      await holder.query("BEGIN");
      await holder.query(`SELECT 1 FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
      const holderPid = (await holder.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      const calls = Array.from({ length: n }, () => start());
      const deadline = Date.now() + 10_000;
      let waiting = 0;
      while (Date.now() < deadline) {
        waiting = Number((await local.query(
          // The first waiter is blocked by the holder; later ones queue behind the first waiter's tuple lock, so count them all.
          `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> $1 AND wait_event_type = 'Lock' AND query ~* '^\\s*update'`,
          [holderPid])).rows[0].count);
        if (waiting >= n) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(waiting, n, `only ${waiting} of ${n} requests reached the claim while the row was held`);
      await holder.query("COMMIT");
      return await Promise.all(calls);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await holder.end();
    }
  };
  const eventRowId = async (e: string, m: string) => (await local.query(`SELECT id FROM event_participants WHERE event_id = $1 AND user_id = $2`, [e, m])).rows[0].id as string;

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

  test("E1 five complete calls that all read the reward as unclaimed before any claims it pay exactly once", async () => {
    const m = await member();
    const e = await joinedEvent(m);
    const answers = await raceOn("event_participants", await eventRowId(e, m), 5, () => call(`/api/events/${e}/complete`, m));
    assert.equal(answers.filter((a) => a.status === 200).length, 1, JSON.stringify(answers.map((a) => [a.status, a.json])));
    for (const a of answers.filter((x) => x.status !== 200)) {
      assert.equal(a.status, 400, a.text);
      assert.equal(a.json.error, "Reward already claimed");
    }
    assert.equal(await points(m), 1050, "an event reward was paid more than once");
    assert.equal(await notices(m, "event_complete"), 1);
    assert.equal(await claimed(e, m), true);
  });

  test("E2 a second complete is refused with 400 and pays nothing", async () => {
    const m = await member();
    const e = await joinedEvent(m);
    const first = await call(`/api/events/${e}/complete`, m);
    assert.equal(first.status, 200, first.text);
    assert.equal(first.json.xpAwarded, 50);
    const second = await call(`/api/events/${e}/complete`, m);
    assert.equal(second.status, 400, second.text);
    assert.equal(second.json.error, "Reward already claimed");
    assert.equal(await points(m), 1050);
    assert.equal(await notices(m, "event_complete"), 1);
  });

  test("E3 if the notification cannot be written, the reward is not claimed or paid; the next call claims and pays it once", async () => {
    const m = await member();
    const e = await joinedEvent(m);
    const restore = await failNotices(m, "event_complete");
    try {
      const failed = await call(`/api/events/${e}/complete`, m);
      assert.equal(failed.status, 500, failed.text);
      assert.equal(await claimed(e, m), false, "the reward was marked claimed although its notification failed");
      assert.equal(await points(m), 1000, "the reward was paid although its notification failed");
    } finally {
      await restore();
    }
    const retry = await call(`/api/events/${e}/complete`, m);
    assert.equal(retry.status, 200, retry.text);
    assert.equal(await points(m), 1050);
    assert.equal(await notices(m, "event_complete"), 1);
    assert.equal(await claimed(e, m), true);
  });
}
