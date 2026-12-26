/**
 * Trending recipes and pantry recipe matches list only recipes the caller may see, and filter BEFORE they rank and cap.
 *
 * Measured 2026-12-25 on `main` at 94e32c2e (`…KhTCdS`), before this change:
 *   - `GET /api/recipes/trending` filtered by date alone, then ranked and capped. Anyone, signed in or not, was handed a private
 *     account's recipe posts, a suspended account's, and recipes that originated in a private club. #1906 fixed the nested author
 *     projection on this list; it did not touch which posts reach it.
 *   - `GET /api/pantry/users/:id/pantry/recipe-suggestions` read the first 200 recipe rows with no visibility predicate at all, in no
 *     order, and scored those. So a member's pantry matches included other members' private posts and private-club recipes, and
 *     restricted rows took places among the 200 that visible ones then never got.
 * Both now apply the existing rules -- `visiblePostsCondition` (account privacy, approved followers, suspended accounts) and
 * `recipeVisibleToViewer` (club-origin recipes) -- in the query, before the limit. The viewer is always the authenticated identity.
 *
 *   V1  trending, as anon, a stranger, an approved follower, the private author, and a private club's member: each sees exactly the
 *       fixture recipes entitled to them (authorized controls included, so an over-tight filter fails too)
 *   V2  trending with limit=1: the restricted posts rank higher, and a stranger and anon still get the one public recipe
 *   V3  pantry matches, as the same signed-in callers: the same entitlement, and the pantry route still refuses anon
 *   V4  pantry matches with 200 restricted matching recipes ahead of the visible ones: the visible ones still come back
 *   V5  sample posts still never trend, and the author is still the public projection (no email)
 *   V6  trending says whom it answered for (the caller's own id, null for anon), so the client can refuse an answer for someone else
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
  test("trending / pantry recipe visibility (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "trendvis");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@trendvis.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { SAMPLE_POST_IDS } = await import("../../shared/social-sample");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const tag = randomUUID().slice(0, 8);
  const U = {
    pub: `tv-pub-${tag}`, priv: `tv-priv-${tag}`, susp: `tv-susp-${tag}`,
    stranger: `tv-stranger-${tag}`, follower: `tv-follower-${tag}`, clubber: `tv-clubber-${tag}`,
  } as const;
  const emailOf = (id: string) => `${id}@private.invalid`;
  const INGREDIENT = `tv-ingredient-${tag}`;
  const T = {
    PUBLIC: `TV-PUBLIC-${tag}`, PRIVATE: `TV-PRIVATE-${tag}`, SUSPENDED: `TV-SUSPENDED-${tag}`, CLUB: `TV-CLUB-${tag}`,
  } as const;
  const ours = (text: string) => Object.values(T).filter((title) => text.includes(title)).sort();
  // Who may see what. `pub` created the private club, so the club rule lets it read its own club's recipe.
  const ENTITLED: Record<string, string[]> = {
    anon: [T.PUBLIC],
    [U.stranger]: [T.PUBLIC],
    [U.follower]: [T.PUBLIC, T.PRIVATE],
    [U.priv]: [T.PUBLIC, T.PRIVATE],
    [U.clubber]: [T.PUBLIC, T.CLUB],
    [U.pub]: [T.PUBLIC, T.CLUB],
  };

  async function call(path: string, as: string) {
    const res = await fetch(base() + path, {
      headers: as === "anon" ? {} : testAuthHeader(as),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    return { status: res.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  }

  async function recipePost(author: string, title: string, likes: number, clubId: string | null = null, postId: string = randomUUID()) {
    await local.query(`INSERT INTO posts (id, user_id, caption, image_url, likes_count, comments_count, created_at) VALUES ($1, $2, $3, '/x.jpg', $4, 0, now())`, [postId, author, title, likes]);
    await local.query(
      `INSERT INTO recipes (post_id, title, ingredients, instructions, origin_club_id) VALUES ($1, $2, $3::jsonb, '["cook"]'::jsonb, $4)`,
      [postId, title, JSON.stringify([INGREDIENT]), clubId],
    );
  }

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const id of Object.values(U)) {
      await local.query(`INSERT INTO users (id, username, email, display_name, is_private) VALUES ($1::varchar, $1::text, $2::text, $1::text, $3)`, [id, emailOf(id), id === U.priv]);
    }
    await local.query(`INSERT INTO follows (follower_id, following_id) VALUES ($1, $2)`, [U.follower, U.priv]);
    await local.query(`INSERT INTO account_status (user_id, status) VALUES ($1, 'suspended')`, [U.susp]);
    const club = (await local.query(`INSERT INTO clubs (creator_id, name, is_public) VALUES ($1, $2, false) RETURNING id`, [U.pub, `tv-club-${tag}`])).rows[0].id;
    await local.query(`INSERT INTO club_memberships (club_id, user_id, role) VALUES ($1, $2, 'member')`, [club, U.clubber]);
    // Every restricted recipe outranks the public one, so a filter applied after the cap shows up as a missing public recipe (V2).
    await recipePost(U.priv, T.PRIVATE, 100);
    await recipePost(U.susp, T.SUSPENDED, 90);
    await recipePost(U.pub, T.CLUB, 80, club);
    await recipePost(U.pub, T.PUBLIC, 0);
    for (const id of Object.values(U)) {
      await local.query(`INSERT INTO pantry_items (user_id, name) VALUES ($1, $2)`, [id, INGREDIENT]);
    }
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("V1 trending lists exactly the recipes each caller may see", async () => {
    for (const [who, expected] of Object.entries(ENTITLED)) {
      const res = await call("/api/recipes/trending?limit=10", who);
      assert.equal(res.status, 200, `${who}: ${res.text}`);
      assert.deepEqual(ours(res.text), [...expected].sort(), `${who} trending`);
    }
  });

  test("V2 trending filters before it caps", async () => {
    for (const who of ["anon", U.stranger]) {
      const res = await call("/api/recipes/trending?limit=1", who);
      assert.equal(res.status, 200, res.text);
      assert.deepEqual(res.json.recipes.map((r: any) => r.title), [T.PUBLIC], `${who} with limit=1`);
    }
  });

  test("V3 pantry matches list exactly the recipes each member may see", async () => {
    for (const [who, expected] of Object.entries(ENTITLED)) {
      if (who === "anon") continue;
      const res = await call(`/api/pantry/users/${who}/pantry/recipe-suggestions?limit=50`, who);
      assert.equal(res.status, 200, `${who}: ${res.text}`);
      assert.deepEqual(ours(res.text), [...expected].sort(), `${who} pantry matches`);
      assert.deepEqual(Object.values(U).filter((id) => res.text.includes(emailOf(id))), [], `${who}: an email in the matches`);
    }
    assert.equal((await call(`/api/pantry/users/${U.stranger}/pantry/recipe-suggestions`, "anon")).status, 401);
  });

  test("V4 pantry matches filter before the 200-row cap", async () => {
    const before = await call(`/api/pantry/users/${U.stranger}/pantry/recipe-suggestions?limit=50`, U.stranger);
    assert.deepEqual(ours(before.text), [T.PUBLIC], before.text);
    // 200 restricted matching recipes, written into the heap AHEAD of the public one (it is deleted and re-inserted after them), so a
    // cap applied before the filter fills with rows the caller may not see.
    const publicPost = (await local.query(`SELECT post_id FROM recipes WHERE title = $1`, [T.PUBLIC])).rows[0].post_id;
    await local.query(`DELETE FROM recipes WHERE title = $1`, [T.PUBLIC]);
    await local.query(`DELETE FROM posts WHERE id = $1`, [publicPost]);
    for (let i = 0; i < 200; i++) await recipePost(U.susp, `tv-filler-${tag}-${i}`, 0);
    await recipePost(U.pub, T.PUBLIC, 0);
    const filler = Number((await local.query(`SELECT count(*) FROM recipes WHERE title LIKE $1`, [`tv-filler-${tag}-%`])).rows[0].count);
    assert.equal(filler, 200);
    for (const who of [U.stranger, U.follower, U.clubber]) {
      const res = await call(`/api/pantry/users/${who}/pantry/recipe-suggestions?limit=50`, who);
      assert.equal(res.status, 200, res.text);
      assert.deepEqual(ours(res.text), [...ENTITLED[who]].sort(), `${who} with 200 restricted rows ahead`);
      assert.ok(!res.text.includes(`tv-filler-${tag}`), `${who} was shown a suspended account's recipe`);
    }
    await local.query(`DELETE FROM recipes WHERE title LIKE $1`, [`tv-filler-${tag}-%`]);
  });

  test("V5 sample posts never trend, and authors stay the public projection", async () => {
    const sampleId = [...SAMPLE_POST_IDS][0];
    const sampleAuthor = (await import("../../shared/social-sample")) as any;
    const authorId = [...(sampleAuthor.SAMPLE_AUTHOR_IDS as Set<string>)][0];
    await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $2::text, $1::text) ON CONFLICT DO NOTHING`, [authorId, emailOf(authorId)]);
    await recipePost(authorId, `TV-SAMPLE-${tag}`, 1000, null, sampleId);
    const res = await call("/api/recipes/trending?limit=10", "anon");
    assert.equal(res.status, 200, res.text);
    assert.ok(!res.text.includes(`TV-SAMPLE-${tag}`), "a sample post trended");
    assert.deepEqual(ours(res.text), [T.PUBLIC]);
    for (const r of res.json.recipes) assert.ok(!("email" in (r.post?.user ?? {})), "an author with an email field");
  });

  test("V6 trending says whom it answered for", async () => {
    for (const who of Object.keys(ENTITLED)) {
      const res = await call("/api/recipes/trending?limit=1", who);
      assert.equal(res.status, 200, res.text);
      assert.equal(res.json.viewerId, who === "anon" ? null : who, `${who}: viewerId`);
    }
  });
}
