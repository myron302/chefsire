/**
 * Liking or saving a remix is a read of it, and #1600 made adding engagement refuse a remix the caller cannot see. Codex found two ways
 * around that refusal, and this suite holds both shut:
 *
 *  P1. Removal was left open on purpose (a member may unlike a remix that has since gone private), but `DELETE /:id/like|save` answered
 *      with the whole remix row and its counters for ANY remix id, engaged or not. So a member who knew a private remix's id could read it
 *      by "unliking" it. Now a hidden remix the caller never engaged with answers exactly as a missing one does, and a hidden remix they
 *      did engage with is unliked and answered with only `{ liked: false }` / `{ saved: false }`.
 *
 *  P2. The visibility check ran BEFORE the transaction that locks the remix row. A request that read the remix as public, then waited
 *      for the lock behind the author's own "make private" update, went on to insert a like on the now-private remix and return its row.
 *      The check now runs inside the transaction against the row as locked. The race is driven deterministically: the privacy update is
 *      held open in a separate session, the request is observed WAITING on a lock in pg_stat_activity, and only then is the update
 *      committed. A control race (the held update does not change visibility) must succeed, so the race is shown to really happen.
 *
 * Real HTTP, the real app, real SQL, on the production-shaped database (CS_TEST_PG_URL; skipped otherwise).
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
  test("remix engagement visibility (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "remixvis");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@remixvis.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const insert = makeInsert(local);
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const tag = randomUUID().slice(0, 8);
  const U = { author: `rv-author-${tag}`, member: `rv-member-${tag}` } as const;
  type Who = keyof typeof U;

  async function call(method: string, path: string, as: Who) {
    const res = await fetch(base() + path, { method, headers: testAuthHeader(U[as]), signal: AbortSignal.timeout(20_000) });
    return { status: res.status, text: await res.text() };
  }
  const recipe = async (values: Record<string, unknown> = {}) =>
    (await insert("recipes", { title: `rv recipe ${randomUUID().slice(0, 6)}`, ingredients: JSON.stringify(["egg"]), instructions: JSON.stringify(["cook"]), ...values })).id as string;
  const remix = async (isPublic: boolean, remixedValues: Record<string, unknown> = {}) =>
    (await insert("recipe_remixes", { original_recipe_id: await recipe(), remixed_recipe_id: await recipe(remixedValues), user_id: U.author, is_public: isPublic })).id as string;
  const privateClubRecipeValues = async () => {
    const club = await insert("clubs", { creator_id: U.author, name: `rv private club ${randomUUID().slice(0, 6)}`, is_public: false });
    await insert("club_memberships", { club_id: club.id, user_id: U.author, role: "owner" });
    return { origin_club_id: club.id };
  };
  const tableOf = (kind: "like" | "save") => (kind === "like" ? "remix_likes" : "remix_saves");
  const counterOf = (kind: "like" | "save") => (kind === "like" ? "likes_count" : "saves_count");
  const state = async (kind: "like" | "save", id: string) => {
    const row = (await local.query(`SELECT r.${counterOf(kind)} AS n, (SELECT count(*)::int FROM ${tableOf(kind)} x WHERE x.remix_id = r.id) AS rows FROM recipe_remixes r WHERE r.id = $1`, [id])).rows[0];
    return { counter: Number(row.n), rows: Number(row.rows) };
  };

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const id of Object.values(U)) await insert("users", { id, username: id, email: `${id}@test.invalid`, display_name: id });
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  for (const kind of ["like", "save"] as const) {
    test(`V1 ${kind}: removing from a remix the caller cannot see, never having engaged, answers exactly as a missing remix and discloses nothing`, async () => {
      const missing = await call("DELETE", `/api/remixes/${randomUUID()}/${kind}`, "member");
      assert.equal(missing.status, 404, `a made-up remix id: ${missing.text}`);
      for (const [label, id] of [["private remix", await remix(false)], ["public remix of a private club's recipe", await remix(true, await privateClubRecipeValues())]] as const) {
        const before = await state(kind, id);
        const r = await call("DELETE", `/api/remixes/${id}/${kind}`, "member");
        assert.deepEqual({ status: r.status, body: JSON.parse(r.text) }, { status: missing.status, body: JSON.parse(missing.text) }, `${label}: must look exactly like a missing remix`);
        assert.ok(!r.text.includes(id), `${label}: the response named the remix`);
        assert.deepEqual(await state(kind, id), before, `${label}: nothing may change`);
        // The author still sees their own remix through the same route: the refusal is about the caller, not the remix.
        const own = await call("DELETE", `/api/remixes/${id}/${kind}`, "author");
        assert.equal(own.status, 200, `${label}: the author's own call: ${own.text}`);
        assert.ok(own.text.includes(id), `${label}: the author's own call returns the remix`);
      }
    });

    test(`V2 ${kind}: a member can still undo their ${kind} after the remix goes private, and is told only that it is undone`, async () => {
      const id = await remix(true);
      const added = await call("POST", `/api/remixes/${id}/${kind}`, "member");
      assert.equal(added.status, 200, added.text);
      assert.deepEqual(await state(kind, id), { counter: 1, rows: 1 });
      await local.query(`UPDATE recipe_remixes SET is_public = false WHERE id = $1`, [id]);
      const removed = await call("DELETE", `/api/remixes/${id}/${kind}`, "member");
      assert.equal(removed.status, 200, removed.text);
      assert.deepEqual(JSON.parse(removed.text), kind === "like" ? { liked: false } : { saved: false }, "the private remix's row or counters were returned");
      assert.deepEqual(await state(kind, id), { counter: 0, rows: 0 }, "the member's own row must really be removed, and the counter with it");
      const again = await call("DELETE", `/api/remixes/${id}/${kind}`, "member");
      assert.equal(again.status, 404, `a second undo on a remix they no longer engage with is a remix they cannot see: ${again.text}`);
    });

    for (const goesPrivate of [true, false]) {
      test(`V3 ${kind}: a ${kind} waiting on the remix lock behind ${goesPrivate ? "the author making it private is refused and writes nothing" : "an update that keeps it public goes through (control: the race really happens)"}`, { timeout: 60_000 }, async () => {
        const id = await remix(true);
        const holder = new pg.Client(scratch.config);
        await holder.connect();
        try {
          await holder.query("BEGIN");
          await holder.query(`UPDATE recipe_remixes SET is_public = $2 WHERE id = $1`, [id, !goesPrivate]);
          const pending = call("POST", `/api/remixes/${id}/${kind}`, "member");
          // Wait until the request is blocked on a lock held by the holder: only then is the race the one Codex described.
          const holderPid = (await holder.query(`SELECT pg_backend_pid() AS pid`)).rows[0].pid;
          const deadline = Date.now() + 20_000;
          for (;;) {
            const waiting = await local.query(`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND $1 = ANY(pg_blocking_pids(pid))`, [holderPid]);
            if (waiting.rowCount) break;
            assert.ok(Date.now() < deadline, "the request never waited on the remix lock -- the race was not reproduced");
            await new Promise((resolve) => setTimeout(resolve, 25));
          }
          await holder.query("COMMIT");
          const r = await pending;
          if (goesPrivate) {
            assert.equal(r.status, 404, `the ${kind} went through on a remix made private while it waited: ${r.text}`);
            assert.ok(!r.text.includes(id), "the response named the now-private remix");
            assert.deepEqual(await state(kind, id), { counter: 0, rows: 0 }, `a ${kind} was written on the now-private remix`);
          } else {
            assert.equal(r.status, 200, `the control race must succeed: ${r.text}`);
            assert.deepEqual(await state(kind, id), { counter: 1, rows: 1 });
          }
        } finally {
          await holder.query("ROLLBACK").catch(() => undefined);
          await holder.end();
        }
      });
    }
  }
}
