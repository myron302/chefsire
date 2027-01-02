/**
 * Blocking and muting (lib/member-relations.ts, routes/member-relations.ts).
 *
 * BLOCK is mutual in effect: neither member sees the other's posts or bites anywhere, neither can like or comment on
 * them, every follow and pending request between them is removed (with the counts), and neither can follow the other.
 * The blocked member is never told: each refusal is compared with what a missing post or account answers.
 * MUTE is one-way: the muted member's posts and bites leave the muter's feed, Explore and bites row, but their profile
 * and a direct link still open, and the muted member notices nothing.
 *
 * Every refusal has a control: the same request, by the same caller, before the block or after the unblock.
 *
 * Real HTTP, the real app, real SQL, on the production-shaped database (CS_TEST_PG_URL; skipped otherwise). The
 * tables are created by the app's own runtime DDL on first use, as in production.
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
  test("member relations (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "relations");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@relations.invalid/none";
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
    alice: `rel-alice-${tag}`, // the one who blocks and mutes
    bob: `rel-bob-${tag}`, // blocked by alice
    carol: `rel-carol-${tag}`, // muted by alice
    dave: `rel-dave-${tag}`, // a bystander: nothing changes for him
    privy: `rel-privy-${tag}`, // a private account bob has asked to follow, and blocks
  } as const;
  type Who = keyof typeof U;
  const post: Record<Who, string> = { alice: "", bob: "", carol: "", dave: "", privy: "" };
  const bite: Record<Who, string> = { alice: "", bob: "", carol: "", dave: "", privy: "" };

  async function call(method: string, path: string, as: Who | null, body?: unknown) {
    const headers: Record<string, string> = as ? { ...testAuthHeader(U[as]) } : {};
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(base() + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    return { status: res.status, text: await res.text() };
  }
  const json = (r: { text: string }) => JSON.parse(r.text);
  const postIds = async (path: string, as: Who | null) => {
    const r = await call("GET", path, as);
    assert.equal(r.status, 200, `${as} ${path}: ${r.text}`);
    return new Set<string>(json(r).map((p: { id: string }) => p.id));
  };
  const biteIds = async (as: Who) => {
    const r = await call("GET", "/api/bites/active", as);
    assert.equal(r.status, 200, r.text);
    return new Set<string>(json(r).map((b: { id: string }) => b.id));
  };
  const counts = async (id: string) =>
    (await local.query("SELECT followers_count AS followers, following_count AS following FROM users WHERE id = $1", [id])).rows[0];
  const followRows = async (a: string, b: string) =>
    Number((await local.query(
      "SELECT count(*)::int AS n FROM follows WHERE (follower_id = $1 AND following_id = $2) OR (follower_id = $2 AND following_id = $1)", [a, b],
    )).rows[0].n);

  const LISTS = ["/api/posts/feed?limit=100", "/api/posts/explore?limit=100"];

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const [k, id] of Object.entries(U)) {
      await insert("users", { id, username: id, email: `${id}@test.invalid`, display_name: id, is_private: k === "privy" });
    }
    for (const k of Object.keys(U) as Who[]) {
      post[k] = (await insert("posts", { user_id: U[k], caption: `${k}'s post`, image_url: "/uploads/x.jpg" })).id;
      bite[k] = (await insert("stories", { user_id: U[k], image_url: "/uploads/x.jpg", media_type: "image", expires_at: new Date(Date.now() + 86_400_000) })).id;
    }
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("R1 a block hides each member's posts and bites from the other, in every list, and nobody else's view changes", async () => {
    // Control, before any block: both see each other everywhere.
    for (const path of LISTS) {
      assert.ok((await postIds(path, "alice")).has(post.bob), `alice must see bob's post in ${path} before the block`);
      assert.ok((await postIds(path, "bob")).has(post.alice), `bob must see alice's post in ${path} before the block`);
    }
    assert.ok((await biteIds("bob")).has(bite.alice), "bob sees alice's bite before the block");

    const blocked = await call("PUT", `/api/relations/blocks/${U.bob}`, "alice");
    assert.equal(blocked.status, 200, blocked.text);
    assert.deepEqual(json(blocked), { blocking: true, muting: false });

    for (const path of LISTS) {
      assert.ok(!(await postIds(path, "alice")).has(post.bob), `alice still sees bob's post in ${path}`);
      assert.ok(!(await postIds(path, "bob")).has(post.alice), `bob still sees alice's post in ${path}`);
      const dave = await postIds(path, "dave");
      assert.ok(dave.has(post.alice) && dave.has(post.bob), `a bystander lost a post in ${path}`);
    }
    // A public profile reads as one with no posts, never as "private", which would tell bob he was blocked.
    assert.deepEqual([...(await postIds(`/api/posts/user/${U.alice}?limit=100`, "bob"))], [], "bob still sees alice's profile posts");
    assert.ok(!(await postIds(`/api/posts/user/${U.bob}?limit=100`, "alice")).has(post.bob), "alice still sees bob's profile posts");
    assert.ok(!(await biteIds("bob")).has(bite.alice), "bob still sees alice's bite");
    assert.ok(!(await biteIds("alice")).has(bite.bob), "alice still sees bob's bite");
    assert.ok((await biteIds("dave")).has(bite.alice), "a bystander lost alice's bite");
  });

  test("R2 across a block, a direct link, a like and a comment answer exactly what a missing post answers", async () => {
    const missingId = randomUUID();
    const missing = {
      read: await call("GET", `/api/posts/${missingId}`, "bob"),
      like: await call("POST", "/api/posts/likes", "bob", { postId: missingId }),
      comment: await call("POST", "/api/posts/comments", "bob", { postId: missingId, text: "hi" }),
    };
    for (const [as, target] of [["bob", "alice"], ["alice", "bob"]] as const) {
      const read = await call("GET", `/api/posts/${post[target]}`, as);
      const like = await call("POST", "/api/posts/likes", as, { postId: post[target] });
      const comment = await call("POST", "/api/posts/comments", as, { postId: post[target], text: "hi" });
      for (const [name, got, want] of [["read", read, missing.read], ["like", like, missing.like], ["comment", comment, missing.comment]] as const) {
        assert.deepEqual({ status: got.status, body: json(got) }, { status: want.status, body: json(want) },
          `${as} ${name} on ${target}'s post must look like a missing post`);
      }
    }
    // Control: dave, unblocked, reaches both.
    assert.equal((await call("GET", `/api/posts/${post.alice}`, "dave")).status, 200);
    assert.equal((await call("POST", "/api/posts/likes", "dave", { postId: post.bob })).status, 201);
  });

  test("R3 a block removes every follow and pending request between the two, fixes the counts, and stops new ones", async () => {
    await call("DELETE", `/api/relations/blocks/${U.bob}`, "alice");
    // Mutual follows, and bob's pending request to the private account.
    assert.equal(json(await call("POST", `/api/follows/${U.alice}`, "bob")).status, "following");
    assert.equal(json(await call("POST", `/api/follows/${U.bob}`, "alice")).status, "following");
    assert.equal(json(await call("POST", `/api/follows/${U.privy}`, "bob")).status, "requested");
    assert.equal(await followRows(U.alice, U.bob), 2);
    const before = { alice: await counts(U.alice), bob: await counts(U.bob) };

    assert.equal((await call("PUT", `/api/relations/blocks/${U.bob}`, "alice")).status, 200);
    assert.equal((await call("PUT", `/api/relations/blocks/${U.bob}`, "privy")).status, 200);

    assert.equal(await followRows(U.alice, U.bob), 0, "a follow survived the block");
    const pending = await local.query("SELECT count(*)::int AS n FROM follow_requests WHERE requester_id = $1 AND target_id = $2 AND status = 'pending'", [U.bob, U.privy]);
    assert.equal(pending.rows[0].n, 0, "bob's pending request to privy survived her block");
    const after = { alice: await counts(U.alice), bob: await counts(U.bob) };
    assert.deepEqual(after.alice, { followers: before.alice.followers - 1, following: before.alice.following - 1 });
    assert.deepEqual(after.bob, { followers: before.bob.followers - 1, following: before.bob.following - 1 });

    // A follow across a block answers what a missing account answers, in both directions.
    const missing = await call("POST", `/api/follows/${randomUUID()}`, "bob");
    assert.equal(missing.status, 404);
    for (const [as, target] of [["bob", "alice"], ["alice", "bob"], ["bob", "privy"]] as const) {
      const r = await call("POST", `/api/follows/${U[target]}`, as);
      assert.deepEqual({ status: r.status, body: json(r) }, { status: missing.status, body: json(missing) }, `${as} following ${target}`);
    }
    assert.equal(await followRows(U.alice, U.bob), 0);
    // Control: dave can still follow alice.
    assert.equal(json(await call("POST", `/api/follows/${U.alice}`, "dave")).status, "following");
  });

  test("R4 a mute takes the muted member out of the muter's feed, Explore and bites row only", async () => {
    assert.ok((await postIds(LISTS[0], "alice")).has(post.carol), "control: alice sees carol before the mute");
    const muted = await call("PUT", `/api/relations/mutes/${U.carol}`, "alice");
    assert.deepEqual(json(muted), { blocking: false, muting: true });

    for (const path of LISTS) assert.ok(!(await postIds(path, "alice")).has(post.carol), `alice still sees carol in ${path}`);
    assert.ok(!(await biteIds("alice")).has(bite.carol), "alice still sees carol's bite");
    // Still reachable on purpose: her profile, a direct link, and interacting.
    assert.ok((await postIds(`/api/posts/user/${U.carol}?limit=100`, "alice")).has(post.carol), "a mute must not hide carol's profile");
    assert.equal((await call("GET", `/api/posts/${post.carol}`, "alice")).status, 200);
    assert.equal((await call("POST", "/api/posts/likes", "alice", { postId: post.carol })).status, 201);
    // One-way: carol notices nothing.
    for (const path of LISTS) assert.ok((await postIds(path, "carol")).has(post.alice), `carol lost alice in ${path}`);
    assert.ok((await biteIds("carol")).has(bite.alice), "carol lost alice's bite");

    assert.equal((await call("DELETE", `/api/relations/mutes/${U.carol}`, "alice")).status, 200);
    assert.ok((await postIds(LISTS[0], "alice")).has(post.carol), "unmuting must bring carol back");
  });

  test("R5 the lists, the relation reads, and the refusals: unblocking restores, and nothing reveals being blocked", async () => {
    await call("PUT", `/api/relations/mutes/${U.carol}`, "alice");
    const lists = json(await call("GET", "/api/relations", "alice"));
    assert.deepEqual(lists.blocked.map((m: { id: string }) => m.id), [U.bob]);
    assert.deepEqual(lists.muted.map((m: { id: string }) => m.id), [U.carol]);
    assert.ok(lists.blocked[0].username && lists.blocked[0].since, "a listed member carries a name and a date");

    assert.deepEqual(json(await call("GET", `/api/relations/${U.bob}`, "alice")), { blocking: true, muting: false });
    // bob asks about alice: he is told nothing about her block.
    assert.deepEqual(json(await call("GET", `/api/relations/${U.alice}`, "bob")), { blocking: false, muting: false });
    // Another member's lists are not readable: GET /api/relations is always the caller's own.
    assert.deepEqual(json(await call("GET", "/api/relations", "bob")), { blocked: [], muted: [] });

    assert.equal((await call("PUT", `/api/relations/blocks/${U.alice}`, "alice")).status, 400, "blocking yourself");
    assert.equal((await call("PUT", `/api/relations/mutes/${randomUUID()}`, "alice")).status, 404, "muting nobody");
    assert.equal((await call("PUT", `/api/relations/blocks/${U.bob}`, null)).status, 401, "anonymous");

    assert.deepEqual(json(await call("DELETE", `/api/relations/blocks/${U.bob}`, "alice")), { blocking: false, muting: false });
    for (const path of LISTS) assert.ok((await postIds(path, "bob")).has(post.alice), `unblocking must restore alice for bob in ${path}`);
    assert.equal(json(await call("POST", `/api/follows/${U.alice}`, "bob")).status, "following", "unblocked, bob can follow again");
  });
}
