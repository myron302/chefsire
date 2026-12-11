/**
 * Bites follow the same account-privacy rule as posts.
 *
 * Before this suite, every active bite of every account was listed to everyone, anonymous callers included: a private
 * account's bites, and those of a suspended or closed account, sat in the public bites row. `GET /active/:userId` also
 * took the viewer from the URL, `GET /user/:userId` listed any account's bites (expired ones too), and `POST /:id/like`
 * notified the author of any bite id. Recorded as found-not-fixed on 2026-12-05 (record, #1606).
 *
 * The rule, as for posts (`visiblePostsCondition` / `canViewUserContent`): a public author's bites are everyone's; a
 * private author's are their own and their approved followers'; a hidden author's (suspended, deactivated, closed) are
 * nobody else's. Every refusal has a control in the same test: the entitled caller sees, or likes, the same bite.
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
  test("bites account privacy (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "bitepriv");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@bitepriv.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const insert = makeInsert(local);
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const tag = randomUUID().slice(0, 8);
  const U = {
    pub: `bp-pub-${tag}`, // public account
    priv: `bp-priv-${tag}`, // private account
    follower: `bp-follower-${tag}`, // approved follower of priv
    stranger: `bp-stranger-${tag}`, // signed in, follows nobody
    hidden: `bp-hidden-${tag}`, // public account, suspended
  } as const;
  type Who = keyof typeof U;
  const bite: Record<"pub" | "priv" | "hidden", string> = { pub: "", priv: "", hidden: "" };

  async function call(method: string, path: string, as: Who | null) {
    const res = await fetch(base() + path, { method, headers: as ? testAuthHeader(U[as]) : {}, signal: AbortSignal.timeout(20_000) });
    return { status: res.status, text: await res.text() };
  }
  const ids = (text: string) => new Set<string>(JSON.parse(text).map((b: { id: string }) => b.id));
  const userIds = (text: string) => JSON.parse(text).bites.map((b: { id: string }) => b.id) as string[];
  const notificationsFor = async (userId: string) =>
    Number((await local.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1", [userId])).rows[0].n);

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const [k, id] of Object.entries(U)) {
      await insert("users", { id, username: id, email: `${id}@test.invalid`, display_name: id, is_private: k === "priv" });
    }
    await insert("follows", { follower_id: U.follower, following_id: U.priv });
    await local.query("INSERT INTO account_status (user_id, status, reason) VALUES ($1, 'suspended', 'Test suspension')", [U.hidden]);
    for (const k of ["pub", "priv", "hidden"] as const) {
      bite[k] = (await insert("stories", { user_id: U[k], image_url: `https://example.invalid/${k}.jpg`, media_type: "image", expires_at: new Date(Date.now() + 86_400_000) })).id;
    }
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("B1 the active list: each caller sees public bites, and a private or hidden author's only when entitled", async () => {
    const expect: Record<string, { sees: (keyof typeof bite)[]; not: (keyof typeof bite)[] }> = {
      anonymous: { sees: ["pub"], not: ["priv", "hidden"] },
      stranger: { sees: ["pub"], not: ["priv", "hidden"] },
      follower: { sees: ["pub", "priv"], not: ["hidden"] },
      priv: { sees: ["pub", "priv"], not: ["hidden"] },
      hidden: { sees: ["pub", "hidden"], not: ["priv"] }, // the author still sees their own
    };
    for (const [who, { sees, not }] of Object.entries(expect)) {
      const as = who === "anonymous" ? null : (who as Who);
      for (const path of ["/api/bites/active", `/api/bites/active/${as ? U[as] : "anonymous"}`]) {
        const r = await call("GET", path, as);
        assert.equal(r.status, 200, `${who} ${path}: ${r.text}`);
        const got = ids(r.text);
        for (const k of sees) assert.ok(got.has(bite[k]), `${who} ${path}: must see ${k}'s bite`);
        for (const k of not) assert.ok(!got.has(bite[k]), `${who} ${path}: must NOT see ${k}'s bite`);
      }
    }
  });

  test("B2 the viewer in /active/:userId is the session, never the URL: naming a follower does not lend their view", async () => {
    for (const as of [null, "stranger"] as const) {
      const r = await call("GET", `/api/bites/active/${U.follower}`, as);
      assert.equal(r.status, 200, r.text);
      assert.ok(!ids(r.text).has(bite.priv), `${as ?? "anonymous"} naming the follower in the URL saw the private bite`);
    }
  });

  test("B3 one account's bites: a private or hidden account answers as one with none, except to whoever may see it", async () => {
    const none = await call("GET", `/api/bites/user/${U.stranger}`, null); // an account that really has no bites
    assert.deepEqual(JSON.parse(none.text), { bites: [], total: 0 });
    for (const [owner, as] of [["priv", null], ["priv", "stranger"], ["hidden", null], ["hidden", "stranger"]] as const) {
      const r = await call("GET", `/api/bites/user/${U[owner]}`, as);
      assert.deepEqual({ status: r.status, body: JSON.parse(r.text) }, { status: none.status, body: JSON.parse(none.text) },
        `${as ?? "anonymous"} reading ${owner}'s bites must look like an account with none`);
    }
    for (const [owner, as] of [["priv", "follower"], ["priv", "priv"], ["pub", null], ["hidden", "hidden"]] as const) {
      const r = await call("GET", `/api/bites/user/${U[owner]}`, as);
      assert.equal(r.status, 200, r.text);
      assert.deepEqual(userIds(r.text), [bite[owner]], `${as ?? "anonymous"} reading ${owner}'s bites (control)`);
    }
  });

  test("B4 liking a bite the caller may not see answers as a missing bite and notifies nobody; an entitled like notifies", async () => {
    const missing = await call("POST", `/api/bites/${randomUUID()}/like`, "stranger");
    assert.equal(missing.status, 404, missing.text);
    for (const [k, as] of [["priv", "stranger"], ["hidden", "stranger"], ["hidden", "follower"]] as const) {
      const before = await notificationsFor(U[k]);
      const r = await call("POST", `/api/bites/${bite[k]}/like`, as);
      assert.deepEqual({ status: r.status, body: JSON.parse(r.text) }, { status: missing.status, body: JSON.parse(missing.text) }, `${as} liking ${k}'s bite`);
      assert.equal(await notificationsFor(U[k]), before, `${as} liking ${k}'s bite notified its author`);
    }
    assert.equal((await call("POST", `/api/bites/${bite.priv}/like`, null)).status, 401, "anonymous");
    for (const [k, as] of [["priv", "follower"], ["pub", "stranger"]] as const) {
      const before = await notificationsFor(U[k]);
      const r = await call("POST", `/api/bites/${bite[k]}/like`, as);
      assert.equal(r.status, 200, `${as} liking ${k}'s bite (control): ${r.text}`);
      assert.equal(await notificationsFor(U[k]), before + 1, `${as} liking ${k}'s bite must notify its author (control)`);
    }
  });
}
