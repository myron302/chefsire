/**
 * Family meal profiles never show one member another member's family member (GPT, #1967, 2026-12-26 21:38 UTC; `…KhTCFm`).
 *
 * Why this exists. `POST /api/meal-planner/family-profiles` took any `familyMemberId` without checking whose it was, and
 * `GET /api/meal-planner/family-profiles` left-joined `family_members` on that id and answered the whole row: another member's child's
 * name, date of birth and notes. The create could not succeed as written (it never sets the NOT NULL `name`, and sends four properties
 * that are not columns; GPT's read-only read of production confirms both), so the read was unreachable, not safe. GPT's aggregate read
 * found 0 profiles and 0 cross-owner links in production. No client calls either route.
 *
 *   F1 the create is paused: for another member's family member, the caller's own, and a missing one, it answers 503 with
 *      FAMILY_MEAL_PROFILE_CREATE_PAUSED and writes nothing;
 *   F2 a profile row that already points at another member's family member (one could predate the pause) lists with
 *      `familyMember: null` and `familyMemberId: null`, and the answer carries none of that family member's name, notes, date of birth
 *      or id (GPT on #1969: the profile's own `familyMemberId` still named it); the stored row is unchanged;
 *   F3 the owner's own control still works: a profile on the caller's own family member lists with that family member joined;
 *   F4 one member's list never holds another member's profiles, and a caller who is not signed in gets 401.
 *
 * Real HTTP, the real app, real SQL on a production-shaped scratch database (CS_TEST_PG_URL; skipped otherwise). The two members and
 * their family members are made here, isolated from every other suite.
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
  test("family meal profile privacy (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "family_meal_profiles");
  const local = new pg.Pool({ ...scratch.config, max: 4 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@family-meal-profiles.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const tag = randomUUID().slice(0, 8);
  const alice = `fmp-alice-${tag}`;
  const bob = `fmp-bob-${tag}`;
  // Bob's child: every field a leak would carry is distinctive.
  const BOB_CHILD = { name: `Bobchild ${tag}`, notes: `bob-private-notes-${tag}`, dob: "2019-04-17" };
  let bobChild = "";
  let aliceChild = "";

  const call = async (method: string, path: string, as: string | null, body?: unknown) => {
    const r = await fetch(base() + path, {
      method,
      headers: { ...(as ? testAuthHeader(as) : {}), "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, text, json };
  };
  const profilesOf = async (userId: string) =>
    Number((await local.query("SELECT count(*) FROM family_meal_profiles WHERE user_id = $1", [userId])).rows[0].count);
  const insertProfile = async (userId: string, familyMemberId: string, name: string) =>
    (await local.query(
      "INSERT INTO family_meal_profiles (user_id, family_member_id, name, is_active) VALUES ($1, $2, $3, true) RETURNING id",
      [userId, familyMemberId, name],
    )).rows[0].id as string;

  test.before(async () => {
    for (const id of [alice, bob]) {
      await local.query("INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)", [id]);
    }
    bobChild = (await local.query(
      "INSERT INTO family_members (user_id, name, relationship, date_of_birth, notes) VALUES ($1, $2, 'child', $3, $4) RETURNING id",
      [bob, BOB_CHILD.name, BOB_CHILD.dob, BOB_CHILD.notes],
    )).rows[0].id;
    aliceChild = (await local.query(
      "INSERT INTO family_members (user_id, name, relationship) VALUES ($1, $2, 'child') RETURNING id",
      [alice, `Alicechild ${tag}`],
    )).rows[0].id;
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("F1 the create is paused for another member's family member, the caller's own and a missing one, and writes nothing", async () => {
    for (const [what, familyMemberId] of [["Bob's", bobChild], ["her own", aliceChild], ["a missing", `missing-${tag}`]] as const) {
      const r = await call("POST", "/api/meal-planner/family-profiles", alice, { familyMemberId, preferences: ["canary"] });
      assert.equal(r.status, 503, `${what} family member: ${r.status} ${r.text}`);
      assert.equal(r.json?.code, "FAMILY_MEAL_PROFILE_CREATE_PAUSED", `${what} family member: ${r.text}`);
      assert.ok(!r.text.includes(BOB_CHILD.name) && !r.text.includes(BOB_CHILD.notes), `${what}: the refusal names Bob's child`);
    }
    assert.equal(await profilesOf(alice), 0, "no profile was written");
    assert.equal(Number((await local.query("SELECT count(*) FROM family_meal_profiles WHERE family_member_id = $1", [bobChild])).rows[0].count), 0);
  });

  test("F2 a profile that already points at another member's family member lists without it, and discloses nothing of it", async () => {
    const stray = await insertProfile(alice, bobChild, `stray-${tag}`);
    try {
      const r = await call("GET", "/api/meal-planner/family-profiles", alice);
      assert.equal(r.status, 200, r.text);
      const row = (r.json?.profiles ?? []).find((p: any) => p?.profile?.id === stray);
      assert.ok(row, `the stray profile is still Alice's to see: ${r.text.slice(0, 400)}`);
      assert.equal(row.familyMember, null, `Bob's family member is joined: ${JSON.stringify(row.familyMember)}`);
      assert.ok("familyMemberId" in row.profile && row.profile.familyMemberId === null, `the profile names a family member: ${JSON.stringify(row.profile)}`);
      for (const secret of [BOB_CHILD.name, BOB_CHILD.notes, "2019-04-17", bob, bobChild]) {
        assert.ok(!r.text.includes(secret), `the answer carries "${secret}"`);
      }
      // The stored row is unchanged: only the answer omits the link.
      const stored = (await local.query("SELECT family_member_id FROM family_meal_profiles WHERE id = $1", [stray])).rows[0];
      assert.equal(stored.family_member_id, bobChild, "the stored link is unchanged");
    } finally {
      await local.query("DELETE FROM family_meal_profiles WHERE id = $1", [stray]);
    }
  });

  test("F3 a profile on the caller's own family member still lists with that family member", async () => {
    const own = await insertProfile(alice, aliceChild, `own-${tag}`);
    try {
      const r = await call("GET", "/api/meal-planner/family-profiles", alice);
      assert.equal(r.status, 200, r.text);
      const row = (r.json?.profiles ?? []).find((p: any) => p?.profile?.id === own);
      assert.ok(row, `Alice's own profile is listed: ${r.text.slice(0, 400)}`);
      assert.equal(row.familyMember?.id, aliceChild, `her own family member is joined: ${JSON.stringify(row.familyMember)}`);
      assert.equal(row.familyMember?.name, `Alicechild ${tag}`);
      assert.equal(row.profile.familyMemberId, aliceChild, "her own link is kept");
    } finally {
      await local.query("DELETE FROM family_meal_profiles WHERE id = $1", [own]);
    }
  });

  test("F4 one member's list never holds another member's profiles, and a caller who is not signed in gets 401", async () => {
    const bobs = await insertProfile(bob, bobChild, `bobs-${tag}`);
    try {
      const r = await call("GET", "/api/meal-planner/family-profiles", alice);
      assert.equal(r.status, 200, r.text);
      assert.ok(!(r.json?.profiles ?? []).some((p: any) => p?.profile?.id === bobs), "Alice sees Bob's profile");
      assert.ok(!r.text.includes(BOB_CHILD.name), "Alice's list names Bob's child");
      const mine = await call("GET", "/api/meal-planner/family-profiles", bob);
      assert.ok((mine.json?.profiles ?? []).some((p: any) => p?.profile?.id === bobs && p?.familyMember?.id === bobChild), `Bob sees his own: ${mine.text.slice(0, 300)}`);
      for (const [method, body] of [["GET", undefined], ["POST", { familyMemberId: bobChild }]] as const) {
        const anon = await call(method, "/api/meal-planner/family-profiles", null, body);
        assert.equal(anon.status, 401, `${method} signed out: ${anon.status} ${anon.text}`);
      }
    } finally {
      await local.query("DELETE FROM family_meal_profiles WHERE id = $1", [bobs]);
    }
  });
}
