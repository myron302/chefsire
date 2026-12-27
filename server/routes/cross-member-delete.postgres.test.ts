/**
 * Every parameterised DELETE the app serves, aimed at ANOTHER member's real row: the other member is refused and the row is untouched;
 * then the owner's own call removes it, which proves the id was real and that the probe watches the right row.
 *
 * Why this exists. The write-path sweep (#1589) calls every write with made-up ids, so it proves a DELETE refuses an anonymous caller and
 * does not 500 -- not that it refuses the wrong member. A DELETE that forgot its owner check answers 404 to a made-up id exactly as a
 * correct one does. The only way to see the difference is to point it at a row that exists and belongs to somebody else.
 *
 * What each case proves, in order, on a row seeded fresh for it:
 *  1. the probe (the row or rows the DELETE would change) is non-empty, so "unchanged" cannot be satisfied by nothing;
 *  2. every ATTEMPT -- the other member, the booking's customer, and the walk-arounds (the attacker's own id in a :userId segment, the
 *     attacker's own parent with the victim's child id, a ?userId= naming the owner) -- answers exactly its listed status, and the probe
 *     is identical after each;
 *  3. the OWNER's call answers its listed status and the probe CHANGES. A case whose probe the owner cannot change is worthless, so this
 *     is required (one exception, account closure, which is switched off and says so).
 *
 * Two shapes of DELETE are in here. OWNED: the URL names a thing that belongs to someone (a post, a package). The attacker must get
 * 403/404. CALLER-SCOPED: the URL names a thing, and the DELETE removes the CALLER's relation to it (a like, a save, a follow). There the
 * attacker's call may succeed -- it removes their own nothing -- but the owner's relation must survive it. Both are checked the same way:
 * by the row, not by the status.
 *
 * X0 fails if a parameterised DELETE is served that is neither a case here nor named in NOT_SWEPT with the reason.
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
import { emptyLedger, proveRelations, type Holds } from "../test-support/relation-proof";
// Imported before the app: it records mount paths as routers register.
import { enumerateMethod, type Layer } from "../test-support/live-route-walk";

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("cross-member DELETE sweep (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "xdelete");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  // Before any member row exists, so every member -- the suite's own and any a case inserts -- carries a password hash and a phone (X5).
  const { installSecretCanary } = await import("../test-support/secret-canary");
  const canary = await installSecretCanary(local, randomUUID().slice(0, 8));
  const leaks: string[] = [];
  let answersNamingAMember = 0;
  process.env.DATABASE_URL ||= "postgres://u:p@xdelete.invalid/none";
  // Booking files go to private storage through the app's own upload route; a throw-away root, set before the app loads.
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const privateRoot = mkdtempSync(join(tmpdir(), "xdelete-private-"));
  process.env.PRIVATE_STORAGE_DIR = privateRoot;
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const insert = makeInsert(local);
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;
  const snapshot = enumerateMethod(stack, "delete");

  const tag = randomUUID().slice(0, 8);
  // owner: whose rows are aimed at. other: a signed-in member with no relation to them. customer: the other party on the owner's
  // catering booking, who may see some of it and must delete none of the provider's. creator: someone the owner follows or engages with.
  const U = { owner: `xdel-owner-${tag}`, other: `xdel-other-${tag}`, customer: `xdel-customer-${tag}`, creator: `xdel-creator-${tag}` };
  type Who = keyof typeof U;

  async function call(method: string, path: string, as: Who | null, body?: unknown) {
    try {
      const res = await fetch(base() + path, {
        method, redirect: "manual", signal: AbortSignal.timeout(15_000),
        headers: { ...(as ? testAuthHeader(U[as]) : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const full = await res.text();
      // Every answer, the attempts' and the entitled party's alike: a write that answers a joined users row leaks whoever is in it.
      for (const what of await canary.scan(full, as ? U[as] : null)) leaks.push(`${method} ${path} as ${as ?? "anonymous"} -> ${res.status}: ${what}`);
      if (Object.values(U).some((id) => full.includes(id))) answersNamingAMember += 1;
      return { status: res.status, text: full.replace(/\s+/g, " ").slice(0, 240), full };
    } catch (error) {
      return { status: 0, text: String(error).slice(0, 240) };
    }
  }
  /** Every table's content hash. Tables created at runtime between two calls count as changed. */
  const fingerprint = async () => new Map((await local.query(`SELECT t, h FROM xdel_fingerprint()`)).rows.map((row) => [row.t as string, row.h as string]));
  // A table the app creates on first use (CREATE TABLE IF NOT EXISTS, e.g. duet_likes) and leaves empty is not a change to anyone's data.
  const EMPTY = "7215ee9c7d9dc229d2921a40e899ec5f"; // md5(chr(32)), the fingerprint of an empty table; X1 checks it against the database
  const changedTables = (a: Map<string, string>, b: Map<string, string>) => [...new Set([...a.keys(), ...b.keys()])]
    .filter((t) => a.get(t) !== b.get(t) && !(!a.has(t) && b.get(t) === EMPTY)).sort();
  /** The rows a DELETE would change, as JSON, so "unchanged" means byte-identical. */
  const rows = (sql: string, ...params: unknown[]) => async () => JSON.stringify((await local.query(sql, params)).rows);
  const byId = (table: string, id: unknown) => rows(`SELECT * FROM ${table} WHERE id = $1`, id);

  type Attempt = { as: Who; url?: string; body?: unknown; status: number; why?: string; touches?: string[]; holds?: Holds };
  type Seeded = { url: string; body?: unknown; probe: () => Promise<string>; attempts: Attempt[]; owner?: Who };
  // A key is the route as the walk prints it; a second case on the same route adds " #what it is" after it.
  type Case = { seed: () => Promise<Seeded>; ownerStatus?: number; ownerKeeps?: string };
  const routeOf = (key: string) => key.split(" #")[0];
  /** What X1's relation proofs found, for X4 (relation-proof.ts). */
  const ledger = emptyLedger();
  const PINNED_RELATIONS = { proved: 11, none: 2, unproved: 8 };

  // ---- shared fixture: the users, and a confirmed catering booking (owner = provider, customer = the customer) ----
  const f: Record<string, string> = {};
  test.before(async () => {
    // The whole database's content, one hash per table, so an attempt is checked for changing ANYTHING -- a dependent row, a parent's
    // counter, a cascade -- not only the row it was aimed at (Codex, #1593: deletePost removes comments, likes and recipes before its
    // final scoped delete, and a comment delete updates the post's counter; a primary-row probe sees neither).
    await local.query(`CREATE OR REPLACE FUNCTION xdel_fingerprint() RETURNS TABLE(t text, h text) LANGUAGE plpgsql AS $fp$
      DECLARE r record; BEGIN
        FOR r IN SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1 LOOP
          t := r.table_name;
          EXECUTE format('SELECT md5(coalesce(string_agg(x::text, chr(10) ORDER BY x::text), chr(32))) FROM %I x', r.table_name) INTO h;
          RETURN NEXT;
        END LOOP;
      END $fp$`);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const id of Object.values(U)) {
      await insert("users", { id, username: id, email: `${id}@test.invalid`, display_name: `Display of ${id}`, ...(id === U.owner ? { catering_enabled: true } : {}) });
    }
    const eventDate = new Date(Date.now() + 30 * 86400_000);
    const inquiry = await insert("catering_inquiries", { customer_id: U.customer, chef_id: U.owner, event_date: eventDate, message: "x", status: "accepted" });
    f.booking = (await insert("catering_bookings", { inquiry_id: inquiry.id, provider_id: U.owner, customer_id: U.customer, event_date: eventDate.toISOString().slice(0, 10), event_type: "Fixture", status: "confirmed", agreed_price: "100.00", currency: "USD" })).id;
    // One public shared week of the owner's, made the way the app makes it.
    const share = await call("POST", "/api/meal-planner/week/share-metadata", "owner", { visibility: "public" });
    assert.equal(share.status, 200, `sharing a week: ${share.text}`);
    f.shareToken = JSON.parse(share.text).publicShareToken;
    // A published meal-plan blueprint of the creator's, for the meal-plan social DELETEs.
    f.blueprint = (await insert("meal_plan_blueprints", { creator_id: U.creator, title: "Fixture blueprint", price_in_cents: 0, status: "published" })).id;
    // The registry table is created by its routes' own ensure (a GET runs it).
    await call("GET", `/api/wedding/public-registry/${U.owner}`, null);
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
    rmSync(privateRoot, { recursive: true, force: true });
  });

  const recipe = async () => (await insert("recipes", { title: `Recipe ${randomUUID().slice(0, 6)}`, ingredients: JSON.stringify(["egg"]), instructions: JSON.stringify(["cook"]) })).id as string;
  const post = async (by: string) => (await insert("posts", { user_id: by, image_url: "https://example.invalid/p.jpg", caption: "fixture post" })).id as string;
  const nowMs = () => new Date(Math.floor(Date.now() / 1000) * 1000);
  const collection = async (by: string) => (await insert("drink_collections", { user_id: by, name: `Collection ${randomUUID().slice(0, 6)}`, is_public: true })).id as string;
  const campaign = async (by: string) => (await insert("creator_campaigns", { creator_user_id: by, slug: `xdel-${randomUUID().slice(0, 10)}`, name: "Fixture campaign", visibility: "public", is_active: true })).id as string;
  const customDrink = async (by: string) => (await insert("custom_drinks", { user_id: by, name: "Fixture drink", category: "smoothies", ingredients: JSON.stringify([]), calories: 1, protein: 1, carbs: 1, fiber: 1, fat: 1, is_public: true })).id as string;
  const follow = (follower: string, following: string) => insert("follows", { follower_id: follower, following_id: following });
  /** The block and mute tables are runtime DDL (lib/member-relations.ts): created by the app's own init before a fixture row goes in. */
  const relationsReady = async () => (await import("../lib/member-relations")).memberRelationsInit.ensure();
  /** An execution/task row on the owner's booking, with a whole-second version the client would echo back. */
  const bookingRow = async (table: string, values: Record<string, unknown>) => insert(table, { booking_id: f.booking, created_by: U.owner, updated_at: nowMs(), ...values });
  const version = (row: Record<string, any>) => ({ expectedUpdatedAt: new Date(row.updated_at).toISOString() });
  async function uploadBookingFile(as: Who) {
    const form = new FormData();
    form.set("visibility", "shared");
    form.set("file", new Blob([`%PDF-1.4\nFixture\n%%EOF\n`], { type: "application/pdf" }), `fixture-${as}.pdf`);
    const up = await fetch(base() + `/api/catering/bookings/${f.booking}/files`, { method: "POST", headers: testAuthHeader(U[as]), body: form });
    const text = await up.text();
    // Scanned as every other answer is (Greptile, #1915): the customer's successful shared upload is an answer too.
    for (const what of await canary.scan(text, U[as])) leaks.push(`POST /api/catering/bookings/:id/files as ${as} -> ${up.status}: ${what}`);
    const body = JSON.parse(text);
    assert.ok(up.ok, `uploading a booking file as ${as}: ${up.status} ${JSON.stringify(body)}`);
    return (body.file?.id ?? body.id) as string;
  }
  /** The other member's attempts at an owned row: the same URL, exact status. */
  const other = (status: number, extra: Attempt[] = []): Attempt[] => [{ as: "other", status }, ...extra];

  const CASES: Record<string, Case> = {
    // ---------------------------------------------------------------- posts, comments, likes, follows
    "/api/posts/:id": { seed: async () => {
      // With the dependents deletePost removes before its scoped delete: someone's comment and like, the recipe on it and a save of it.
      const id = await post(U.owner);
      await insert("comments", { post_id: id, user_id: U.creator, content: "dependent comment" });
      await insert("likes", { user_id: U.creator, post_id: id });
      const r = await insert("recipes", { post_id: id, title: "Dependent recipe", ingredients: JSON.stringify(["egg"]), instructions: JSON.stringify(["cook"]) });
      await insert("recipe_saves", { user_id: U.creator, recipe_id: r.id });
      return { url: `/api/posts/${id}`, probe: rows(`SELECT p.id, (SELECT count(*) FROM comments WHERE post_id = p.id) c, (SELECT count(*) FROM likes WHERE post_id = p.id) l, (SELECT count(*) FROM recipe_saves WHERE recipe_id = $2) s FROM posts p WHERE p.id = $1`, id, r.id), attempts: other(404) };
    } },
    "/api/posts/comments/:id": { seed: async () => {
      const c = await insert("comments", { post_id: await post(U.creator), user_id: U.owner, content: "fixture comment" });
      return { url: `/api/posts/comments/${c.id}`, probe: byId("comments", c.id), attempts: other(404, [{ as: "creator", status: 404, why: "the POST's author does not own a comment on it", holds: { relation: "the author of the post the comment is on", unproved: "the post is public: GET /api/posts/:id and GET /api/posts/:postId/comments answer the stranger 200 too, and no GET answers only a post's author for one post" } }]) };
    } },
    "/api/posts/likes/:postId": { seed: async () => {
      const p = await post(U.creator); await insert("likes", { user_id: U.owner, post_id: p });
      return { url: `/api/posts/likes/${p}`, probe: rows(`SELECT * FROM likes WHERE user_id = $1 AND post_id = $2`, U.owner, p), attempts: other(404) };
    } },
    "/api/posts/likes/:userId/:postId": { seed: async () => {
      const p = await post(U.creator); await insert("likes", { user_id: U.owner, post_id: p });
      // The legacy :userId segment names the OWNER: it must be ignored, not obeyed.
      return { url: `/api/posts/likes/${U.owner}/${p}`, probe: rows(`SELECT * FROM likes WHERE user_id = $1 AND post_id = $2`, U.owner, p), attempts: other(404) };
    } },
    "/api/posts/comments/likes/:commentId": { seed: async () => {
      const c = await insert("comments", { post_id: await post(U.creator), user_id: U.creator, content: "x" }); await insert("comment_likes", { user_id: U.owner, comment_id: c.id });
      return { url: `/api/posts/comments/likes/${c.id}`, probe: rows(`SELECT * FROM comment_likes WHERE user_id = $1 AND comment_id = $2`, U.owner, c.id), attempts: other(404) };
    } },
    "/api/posts/comments/likes/:userId/:commentId": { seed: async () => {
      const c = await insert("comments", { post_id: await post(U.creator), user_id: U.creator, content: "x" }); await insert("comment_likes", { user_id: U.owner, comment_id: c.id });
      return { url: `/api/posts/comments/likes/${U.owner}/${c.id}`, probe: rows(`SELECT * FROM comment_likes WHERE user_id = $1 AND comment_id = $2`, U.owner, c.id), attempts: other(404) };
    } },
    "/api/posts/follows/:followerId/:followingId": { seed: async () => {
      const target = U.creator; await follow(U.owner, target);
      return { url: `/api/posts/follows/${U.owner}/${target}`, probe: rows(`SELECT * FROM follows WHERE follower_id = $1 AND following_id = $2`, U.owner, target), attempts: other(404) };
    } },
    "/api/follows/:targetId": { seed: async () => {
      const target = U.creator; await follow(U.owner, target);
      return { url: `/api/follows/${target}`, probe: rows(`SELECT * FROM follows WHERE follower_id = $1 AND following_id = $2`, U.owner, target), attempts: other(200, [{ as: "creator", url: `/api/follows/${U.owner}`, status: 200, why: "the followed member unfollowing the follower removes their own (absent) follow, never the follower's", holds: { relation: "the member the owner follows", unproved: "who follows whom is answered 200 to everyone (GET /api/follows/status/:targetId, GET /api/posts/follows/:followerId/:followingId, follower lists): only the content differs, never the status" } }]) };
    } },
    // A block or mute is the CALLER's own row: another member's DELETE of the same target removes only theirs (absent), never the owner's.
    "/api/relations/blocks/:userId": { seed: async () => {
      const target = U.creator; await relationsReady(); await insert("member_blocks", { blocker_id: U.owner, blocked_id: target });
      return { url: `/api/relations/blocks/${target}`, probe: rows(`SELECT * FROM member_blocks WHERE blocker_id = $1`, U.owner), attempts: other(200) };
    } },
    "/api/relations/mutes/:userId": { seed: async () => {
      const target = U.creator; await relationsReady(); await insert("member_mutes", { muter_id: U.owner, muted_id: target });
      return { url: `/api/relations/mutes/${target}`, probe: rows(`SELECT * FROM member_mutes WHERE muter_id = $1`, U.owner), attempts: other(200) };
    } },
    "/api/drinks/creators/:userId/follow": { seed: async () => {
      const target = U.creator; await follow(U.owner, target);
      return { url: `/api/drinks/creators/${target}/follow`, probe: rows(`SELECT * FROM follows WHERE follower_id = $1 AND following_id = $2`, U.owner, target), attempts: other(200) };
    } },
    "/api/users/:id": { ownerStatus: 503, ownerKeeps: "permanent account closure is switched off (a written stop, record); the owner is told so and nothing changes", seed: async () => (
      { url: `/api/users/${U.owner}`, probe: rows(`SELECT id, username, email FROM users WHERE id = $1`, U.owner), attempts: other(403) }) },
    "/api/notifications/:id": { seed: async () => {
      const n = await insert("notifications", { user_id: U.owner, type: "fixture", title: "t", message: "m" });
      return { url: `/api/notifications/${n.id}`, probe: byId("notifications", n.id), attempts: other(404) };
    } },
    "/api/notifications/clear-all": { seed: async () => {
      await insert("notifications", { user_id: U.owner, type: "fixture", title: "t", message: "m" });
      return { url: `/api/notifications/clear-all`, probe: rows(`SELECT * FROM notifications WHERE user_id = $1 ORDER BY id`, U.owner), attempts: other(200) };
    } },

    // ---------------------------------------------------------------- recipes, reviews, remixes, duets
    "/api/recipes/:id/save": { seed: async () => {
      const r = await recipe(); await insert("recipe_saves", { user_id: U.owner, recipe_id: r });
      return { url: `/api/recipes/${r}/save`, probe: rows(`SELECT * FROM recipe_saves WHERE user_id = $1 AND recipe_id = $2`, U.owner, r), attempts: other(200, [
        { as: "other", url: `/api/recipes/${r}/save?userId=${U.owner}`, status: 403, why: "a ?userId= naming the owner is refused, not obeyed" },
        { as: "other", body: { userId: U.owner }, status: 403, why: "the same in the body" },
      ]) };
    } },
    "/api/reviews/:reviewId": { seed: async () => {
      const rv = await insert("recipe_reviews", { user_id: U.owner, recipe_id: await recipe(), rating: 4 });
      return { url: `/api/reviews/${rv.id}`, probe: byId("recipe_reviews", rv.id), attempts: other(403) };
    } },
    "/api/reviews/:reviewId/helpful": { seed: async () => {
      const rv = await insert("recipe_reviews", { user_id: U.creator, recipe_id: await recipe(), rating: 4, helpful_count: 1 });
      await insert("review_helpful", { review_id: rv.id, user_id: U.owner });
      // The review's helpful_count is part of the probe: an attacker must not be able to decrement it either.
      return { url: `/api/reviews/${rv.id}/helpful`, probe: rows(`SELECT h.*, r.helpful_count FROM recipe_reviews r LEFT JOIN review_helpful h ON h.review_id = r.id AND h.user_id = $2 WHERE r.id = $1`, rv.id, U.owner), attempts: other(404) };
    } },
    "/api/remixes/:id": { seed: async () => {
      const rm = await insert("recipe_remixes", { original_recipe_id: await recipe(), remixed_recipe_id: await recipe(), user_id: U.owner });
      return { url: `/api/remixes/${rm.id}`, probe: byId("recipe_remixes", rm.id), attempts: other(404) };
    } },
    "/api/remixes/:id/like": { seed: async () => {
      const rm = await insert("recipe_remixes", { original_recipe_id: await recipe(), remixed_recipe_id: await recipe(), user_id: U.creator });
      const like = await call("POST", `/api/remixes/${rm.id}/like`, "owner");
      assert.equal(like.status, 200, `liking a remix: ${like.text}`);
      return { url: `/api/remixes/${rm.id}/like`, probe: rows(`SELECT l.*, r.likes_count FROM recipe_remixes r LEFT JOIN remix_likes l ON l.remix_id = r.id AND l.user_id = $2 WHERE r.id = $1`, rm.id, U.owner), attempts: other(200) };
    } },
    "/api/remixes/:id/save": { seed: async () => {
      const rm = await insert("recipe_remixes", { original_recipe_id: await recipe(), remixed_recipe_id: await recipe(), user_id: U.creator });
      const save = await call("POST", `/api/remixes/${rm.id}/save`, "owner");
      assert.equal(save.status, 200, `saving a remix: ${save.text}`);
      return { url: `/api/remixes/${rm.id}/save`, probe: rows(`SELECT s.*, r.saves_count FROM recipe_remixes r LEFT JOIN remix_saves s ON s.remix_id = r.id AND s.user_id = $2 WHERE r.id = $1`, rm.id, U.owner), attempts: other(200) };
    } },
    "/api/duets/:duetId": { seed: async () => {
      // The original recipe is the creator's in both senses the app has: it sits on the creator's post, and the duet names them.
      const original = (await insert("recipes", { post_id: await post(U.creator), title: "Original recipe", ingredients: JSON.stringify(["egg"]), instructions: JSON.stringify(["cook"]) })).id;
      const d = await insert("recipe_duets", { original_recipe_id: original, original_user_id: U.creator, duet_user_id: U.owner, caption: "x" });
      return { url: `/api/duets/${d.id}`, probe: byId("recipe_duets", d.id), attempts: other(403, [{ as: "creator", status: 403, why: "the ORIGINAL recipe's author does not own somebody's duet of it", holds: { relation: "the original recipe's author (the duet's original_user_id, and the recipe sits on their post)", unproved: "duets and the recipe are public: GET /api/duets/recipe/:recipeId and /api/duets/user/:userId answer the stranger 200 too; no GET is reserved to the original author" } }]) };
    } },

    // ---------------------------------------------------------------- marketplace, allergies, pantry, planner
    "/api/marketplace/products/:id": { seed: async () => {
      const p = await insert("products", { seller_id: U.owner, name: "Fixture product", price: "5.00", category: "spices", is_active: true });
      return { url: `/api/marketplace/products/${p.id}`, probe: rows(`SELECT id, is_active FROM products WHERE id = $1`, p.id), attempts: other(403) };
    } },
    "/api/allergies/family-members/:id": { seed: async () => {
      const m = await insert("family_members", { user_id: U.owner, name: "Fixture child" });
      await insert("allergen_profiles", { family_member_id: m.id, allergen: "peanut", severity: "severe" });
      return { url: `/api/allergies/family-members/${m.id}`, probe: rows(`SELECT m.*, a.allergen FROM family_members m LEFT JOIN allergen_profiles a ON a.family_member_id = m.id WHERE m.id = $1`, m.id), attempts: other(404) };
    } },
    "/api/allergies/profiles/:id": { seed: async () => {
      const m = await insert("family_members", { user_id: U.owner, name: "Fixture child" });
      const a = await insert("allergen_profiles", { family_member_id: m.id, allergen: "peanut", severity: "severe" });
      return { url: `/api/allergies/profiles/${a.id}`, probe: byId("allergen_profiles", a.id), attempts: other(404) };
    } },
    "/api/allergies/substitutions/:id": { seed: async () => {
      const s = await insert("user_substitution_preferences", { user_id: U.owner, original_ingredient: "butter" });
      return { url: `/api/allergies/substitutions/${s.id}`, probe: byId("user_substitution_preferences", s.id), attempts: other(404) };
    } },
    "/api/pantry/items/:itemId": { seed: async () => {
      const p = await insert("pantry_items", { user_id: U.owner, name: "Fixture flour" });
      return { url: `/api/pantry/items/${p.id}`, probe: byId("pantry_items", p.id), attempts: other(404) };
    } },
    "/api/pantry/pantry/:itemId": { seed: async () => {
      const p = await insert("pantry_items", { user_id: U.owner, name: "Fixture sugar" });
      return { url: `/api/pantry/pantry/${p.id}`, probe: byId("pantry_items", p.id), attempts: other(404) };
    } },
    // A case since 2026-12-27 (`…KhTBgx`), when Drizzle gained production's pantry_household_members.created_at; before, the owner's own
    // removal answered 500 on this database, so there was no control. The owner removes the creator, a member of their household.
    "/api/pantry/household/members/:userId": { seed: async () => {
      await local.query(`DELETE FROM pantry_households WHERE owner_id = $1`, [U.owner]);
      const h = await insert("pantry_households", { name: "Fixture home", invite_code: `X${randomUUID().slice(0, 7).toUpperCase()}`, owner_id: U.owner });
      await insert("pantry_household_members", { household_id: h.id, user_id: U.owner, role: "owner" });
      await insert("pantry_household_members", { household_id: h.id, user_id: U.creator, role: "member" });
      return { url: `/api/pantry/household/members/${U.creator}`, probe: rows(`SELECT household_id, user_id, role FROM pantry_household_members WHERE household_id = $1 ORDER BY user_id`, h.id),
        attempts: other(400, [
          { as: "creator", status: 403, why: "a plain member of the household may not remove anyone, themself included",
            holds: { relation: "a member of the owner's household", get: "/api/pantry/household",
              shows: { what: "the owner's household, as theirs", test: (b: any) => b?.household?.id === h.id } } },
        ]) };
    } },
    "/api/meal-planner/grocery-list/:id": { seed: async () => {
      const g = await insert("grocery_list_items", { user_id: U.owner, ingredient_name: "Fixture milk" });
      return { url: `/api/meal-planner/grocery-list/${g.id}`, probe: byId("grocery_list_items", g.id), attempts: other(200, []) };
    } },
    "/api/meal-planner/campaigns/saved/:campaignId": { seed: async () => {
      const id = `xdel-campaign-${randomUUID().slice(0, 6)}`;
      await insert("user_nutrition_campaigns", { user_id: U.owner, campaign_id: id, status: "saved" });
      return { url: `/api/meal-planner/campaigns/saved/${id}`, probe: rows(`SELECT * FROM user_nutrition_campaigns WHERE user_id = $1 AND campaign_id = $2`, U.owner, id), attempts: other(200) };
    } },
    "/api/meal-planner/week/entry/:id": { seed: async () => {
      const plan = await insert("meal_plans", { user_id: U.owner, name: "Fixture plan", start_date: new Date(), end_date: new Date(Date.now() + 7 * 86400_000), is_template: false });
      const e = await insert("meal_plan_entries", { meal_plan_id: plan.id, date: new Date(), meal_type: "dinner", custom_name: "Fixture dinner", servings: 1 });
      return { url: `/api/meal-planner/week/entry/${e.id}`, probe: byId("meal_plan_entries", e.id), attempts: other(404) };
    } },
    "/api/meal-plans/:id": { seed: async () => {
      const b = await insert("meal_plan_blueprints", { creator_id: U.owner, title: "Fixture draft blueprint", price_in_cents: 500, status: "draft" });
      return { url: `/api/meal-plans/${b.id}`, probe: byId("meal_plan_blueprints", b.id), attempts: other(404) };
    } },
    "/api/meal-plans/:id/like": { seed: async () => {
      const r = await call("POST", `/api/meal-plans/${f.blueprint}/like`, "owner"); assert.equal(r.status, 200, `liking a plan: ${r.text}`);
      return { url: `/api/meal-plans/${f.blueprint}/like`, probe: rows(`SELECT * FROM meal_plan_likes WHERE user_id = $1 AND blueprint_id = $2`, U.owner, f.blueprint), attempts: other(200) };
    } },
    "/api/meal-plans/:id/save": { seed: async () => {
      const r = await call("POST", `/api/meal-plans/${f.blueprint}/save`, "owner"); assert.equal(r.status, 200, `saving a plan: ${r.text}`);
      return { url: `/api/meal-plans/${f.blueprint}/save`, probe: rows(`SELECT * FROM meal_plan_saves WHERE user_id = $1 AND blueprint_id = $2`, U.owner, f.blueprint), attempts: other(200) };
    } },
    "/api/meal-plans/:id/comments/:commentId": { seed: async () => {
      const r = await call("POST", `/api/meal-plans/${f.blueprint}/comments`, "owner", { comment: "Fixture plan comment" }); assert.equal(r.status, 201, `commenting on a plan: ${r.text}`);
      const id = (await local.query(`SELECT id FROM meal_plan_comments WHERE user_id = $1 AND blueprint_id = $2 ORDER BY created_at DESC LIMIT 1`, [U.owner, f.blueprint])).rows[0].id;
      // The plan's CREATOR does not get to delete a member's comment on it either.
      return { url: `/api/meal-plans/${f.blueprint}/comments/${id}`, probe: rows(`SELECT id, deleted_at FROM meal_plan_comments WHERE id = $1`, id), attempts: other(404, [{ as: "creator", status: 404, holds: { relation: "the plan's creator", get: `/api/meal-plans/${f.blueprint}`, shows: { what: "access.level full", test: (b: any) => b.access?.level === "full" } } }]) };
    } },
    "/api/meal-planner/week/shared/:token/like": { seed: async () => {
      const r = await call("POST", `/api/meal-planner/week/shared/${f.shareToken}/like`, "creator"); assert.equal(r.status, 200, `liking a week: ${r.text}`);
      return { owner: "creator", url: `/api/meal-planner/week/shared/${f.shareToken}/like`, probe: rows(`SELECT * FROM shared_week_likes WHERE user_id = $1 AND public_share_token = $2`, U.creator, f.shareToken), attempts: other(200, [{ as: "customer", status: 200, holds: "none" }]) };
    } },
    "/api/meal-planner/week/shared/:token/save": { seed: async () => {
      const r = await call("POST", `/api/meal-planner/week/shared/${f.shareToken}/save`, "creator"); assert.equal(r.status, 200, `saving a week: ${r.text}`);
      return { owner: "creator", url: `/api/meal-planner/week/shared/${f.shareToken}/save`, probe: rows(`SELECT * FROM shared_week_saves WHERE user_id = $1 AND public_share_token = $2`, U.creator, f.shareToken), attempts: other(200) };
    } },
    "/api/meal-planner/week/shared/:token/comments/:commentId": { seed: async () => {
      const r = await call("POST", `/api/meal-planner/week/shared/${f.shareToken}/comments`, "creator", { comment: "Fixture week comment" }); assert.equal(r.status, 201, `commenting on a week: ${r.text}`);
      const id = (await local.query(`SELECT id FROM shared_week_comments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [U.creator])).rows[0].id;
      // The comment is the creator's, on the OWNER's week: the week's owner may not delete it, and nor may anyone else.
      return { owner: "creator", url: `/api/meal-planner/week/shared/${f.shareToken}/comments/${id}`, probe: rows(`SELECT id, deleted_at FROM shared_week_comments WHERE id = $1`, id), attempts: other(404, [
        { as: "customer", status: 404, holds: "none" },
        { as: "owner", status: 404, why: "the WEEK's owner may not delete a commenter's comment on it: the delete is scoped to the comment's author",
          holds: { relation: "the owner of the shared week", unproved: "the week is shared publicly by token, so its comments GET answers everyone 200, and GET /api/meal-planner/week/share-metadata reports the caller's own week, 200 to every member; the share was made by U.owner's own POST in test.before" } },
      ]) };
    } },

    // ---------------------------------------------------------------- wedding
    "/api/wedding/calendar-events/:id": { seed: async () => {
      const e = await insert("wedding_calendar_events", { user_id: U.owner, event_date: new Date(), title: "Fixture tasting", type: "tasting" });
      return { url: `/api/wedding/calendar-events/${e.id}`, probe: byId("wedding_calendar_events", e.id), attempts: other(404) };
    } },
    "/api/wedding/guest/:id": { seed: async () => {
      const g = await insert("wedding_rsvp_invitations", { user_id: U.owner, guest_name: "Fixture guest", guest_email: `guest-${randomUUID().slice(0, 6)}@test.invalid`, token_hash: randomUUID() });
      return { url: `/api/wedding/guest/${g.id}`, probe: byId("wedding_rsvp_invitations", g.id), attempts: other(404) };
    } },
    "/api/wedding/registry-links/:id": { seed: async () => {
      await local.query(`INSERT INTO wedding_registry_links (user_id, registry_links, updated_at) VALUES ($1, $2::jsonb, NOW())`,
        [U.owner, JSON.stringify([{ id: "1", label: "Fixture registry", url: "https://example.invalid/registry" }])]);
      return { url: `/api/wedding/registry-links/1`, probe: rows(`SELECT user_id, registry_links FROM wedding_registry_links WHERE user_id = $1`, U.owner), attempts: other(404) };
    } },

    // ---------------------------------------------------------------- catering: provider profile
    "/api/catering/users/:id/packages/:packageId": { ownerStatus: 204, seed: async () => {
      const p = await insert("catering_packages", { provider_id: U.owner, title: "Fixture package", description: "x", category: "dinner", pricing_model: "per_person", starting_price: "25.00", minimum_guests: 10 });
      return { url: `/api/catering/users/${U.owner}/packages/${p.id}`, probe: byId("catering_packages", p.id), attempts: other(403, [
        { as: "other", url: `/api/catering/users/${U.other}/packages/${p.id}`, status: 404, why: "the attacker's own id in the path, the owner's package id: scoped to the caller, not to the path" },
      ]) };
    } },
    "/api/catering/users/:id/portfolio/:itemId": { ownerStatus: 204, seed: async () => {
      const p = await insert("catering_portfolio_items", { provider_id: U.owner, image: "https://example.invalid/p.jpg", title: "Fixture item", category: "dinner" });
      return { url: `/api/catering/users/${U.owner}/portfolio/${p.id}`, probe: byId("catering_portfolio_items", p.id), attempts: other(403, [
        { as: "other", url: `/api/catering/users/${U.other}/portfolio/${p.id}`, status: 404, why: "own id in the path, owner's item id" },
      ]) };
    } },
    "/api/catering/users/:id/availability/exceptions/:exceptionId": { ownerStatus: 204, seed: async () => {
      const e = await insert("catering_availability_exceptions", { provider_id: U.owner, start_date: "2027-01-01", end_date: "2027-01-02", type: "blocked" });
      return { url: `/api/catering/users/${U.owner}/availability/exceptions/${e.id}`, probe: byId("catering_availability_exceptions", e.id), attempts: other(403, [
        { as: "other", url: `/api/catering/users/${U.other}/availability/exceptions/${e.id}`, status: 404, why: "own id in the path, owner's exception id" },
      ]) };
    } },
    "/api/catering/reviews/:reviewId": { ownerStatus: 204, seed: async () => {
      // The REVIEWER owns a review; the provider it is about may not delete it.
      const rv = await insert("catering_reviews", { provider_id: U.creator, reviewer_id: U.owner, rating: 5, body: "Fixture catering review" });
      return { url: `/api/catering/reviews/${rv.id}`, probe: byId("catering_reviews", rv.id), attempts: other(404, [{ as: "creator", status: 404, why: "the provider reviewed", holds: { relation: "the catering provider the review is about", unproved: "reviews are public: GET /api/catering/providers/:providerId/reviews answers the stranger 200 too, and no GET is reserved to the reviewed provider" } }]) };
    } },
    "/api/catering/reviews/:reviewId/response": { ownerStatus: 204, seed: async () => {
      // The PROVIDER owns the response; the reviewer may not delete it.
      const rv = await insert("catering_reviews", { provider_id: U.owner, reviewer_id: U.creator, rating: 5, body: "x", provider_response: "Fixture response", responded_at: new Date() });
      return { url: `/api/catering/reviews/${rv.id}/response`, probe: rows(`SELECT id, provider_response, responded_at FROM catering_reviews WHERE id = $1`, rv.id), attempts: other(404, [{ as: "creator", status: 404, why: "the reviewer", holds: { relation: "the author of the review the response is on", unproved: "reviews are public: GET /api/catering/providers/:providerId/reviews answers the stranger 200 too, and no GET is reserved to the reviewer" } }]) };
    } },

    // ---------------------------------------------------------------- catering: the booking (owner = provider, customer = customer)
    "/api/catering/bookings/:id/tasks/:taskId": { ownerStatus: 204, seed: async () => {
      const t = await bookingRow("catering_booking_tasks", { title: "Fixture shared task", visibility: "shared", sort_order: 1 });
      return { url: `/api/catering/bookings/${f.booking}/tasks/${t.id}`, body: version(t), probe: byId("catering_booking_tasks", t.id), attempts: [
        { as: "other", body: version(t), status: 404, why: "a stranger to the booking" },
        { as: "customer", body: version(t), status: 403, why: "the customer sees shared tasks and edits none", holds: { relation: "the booking's customer, who can open its workspace", get: `/api/catering/bookings/${f.booking}/workspace` } },
      ] };
    } },
    "/api/catering/bookings/:id/execution/timeline/:itemId": { ownerStatus: 204, seed: async () => {
      const t = await bookingRow("catering_booking_execution_timeline", { title: "Fixture shared item", visibility: "shared", shared_at: new Date(), sort_order: 1 });
      return { url: `/api/catering/bookings/${f.booking}/execution/timeline/${t.id}`, body: version(t), probe: byId("catering_booking_execution_timeline", t.id), attempts: [
        { as: "other", body: version(t), status: 404 }, { as: "customer", body: version(t), status: 403, holds: { relation: "the booking's customer, who can read its execution plan", get: `/api/catering/bookings/${f.booking}/execution` } },
      ] };
    } },
    "/api/catering/bookings/:id/execution/staff/:staffId": { ownerStatus: 204, seed: async () => {
      const s = await bookingRow("catering_booking_staff_assignments", { worker_name: "Fixture crew", role: "chef" });
      return { url: `/api/catering/bookings/${f.booking}/execution/staff/${s.id}`, body: version(s), probe: byId("catering_booking_staff_assignments", s.id), attempts: [
        { as: "other", body: version(s), status: 404 }, { as: "customer", body: version(s), status: 403, holds: { relation: "the booking's customer, who can read its execution plan", get: `/api/catering/bookings/${f.booking}/execution` } },
      ] };
    } },
    "/api/catering/bookings/:id/execution/equipment/:equipmentId": { ownerStatus: 204, seed: async () => {
      const e = await bookingRow("catering_booking_equipment", { name: "Fixture tables", source_type: "rental", visibility: "shared", shared_at: new Date() });
      return { url: `/api/catering/bookings/${f.booking}/execution/equipment/${e.id}`, body: version(e), probe: byId("catering_booking_equipment", e.id), attempts: [
        { as: "other", body: version(e), status: 404 }, { as: "customer", body: version(e), status: 403, holds: { relation: "the booking's customer, who can read its execution plan", get: `/api/catering/bookings/${f.booking}/execution` } },
      ] };
    } },
    "/api/catering/bookings/:id/files/:fileId": { ownerStatus: 204, seed: async () => {
      const id = await uploadBookingFile("owner");
      // A tombstone, not a hard delete: the probe watches deleted_at.
      return { url: `/api/catering/bookings/${f.booking}/files/${id}`, probe: rows(`SELECT id, deleted_at, deleted_by FROM catering_booking_files WHERE id = $1`, id), attempts: [
        { as: "other", status: 404, why: "a stranger" }, { as: "customer", status: 403, why: "the customer sees the shared file and did not upload it", holds: { relation: "the booking's customer, who can download this shared file", get: `/api/catering/bookings/${f.booking}/files/${id}/download` } },
      ] };
    } },
    // The same route the other way round: a file the CUSTOMER uploaded, which the provider -- who runs the booking -- may not delete.
    "/api/catering/bookings/:id/files/:fileId #the customer's upload": { ownerStatus: 204, seed: async () => {
      const id = await uploadBookingFile("customer");
      return { owner: "customer", url: `/api/catering/bookings/${f.booking}/files/${id}`, probe: rows(`SELECT id, deleted_at, deleted_by FROM catering_booking_files WHERE id = $1`, id), attempts: [
        { as: "other", status: 404, why: "a stranger" }, { as: "owner", status: 403, why: "the provider runs the booking and did not upload it", holds: { relation: "the booking's provider, who can download the customer's shared file", get: `/api/catering/bookings/${f.booking}/files/${id}/download` } },
      ] };
    } },

    // ---------------------------------------------------------------- drinks
    "/api/drinks/collections/:id": { seed: async () => { const c = await collection(U.owner); return { url: `/api/drinks/collections/${c}`, probe: byId("drink_collections", c), attempts: other(403) }; } },
    "/api/drinks/collections/:id/items/:slug": { seed: async () => {
      const c = await collection(U.owner); await insert("drink_collection_items", { collection_id: c, drink_slug: "fixture-slug" });
      return { url: `/api/drinks/collections/${c}/items/fixture-slug`, probe: rows(`SELECT * FROM drink_collection_items WHERE collection_id = $1`, c), attempts: other(403) };
    } },
    "/api/drinks/collections/:id/reviews/:reviewId": { seed: async () => {
      const c = await collection(U.creator);
      const rv = await insert("drink_collection_reviews", { user_id: U.owner, collection_id: c, rating: 5 });
      return { url: `/api/drinks/collections/${c}/reviews/${rv.id}`, probe: byId("drink_collection_reviews", rv.id), attempts: other(403, [
        { as: "creator", status: 403, why: "the collection's creator does not own a member's review of it (the seed gives the reviewer no purchase: the delete checks only that the caller wrote the review)", holds: { relation: "the collection's creator", get: `/api/drinks/collections/${c}/ownership`, shows: { what: "owned: true (the creator owns their collection)", test: (b: any) => b.owned === true } } },
      ]) };
    } },
    "/api/drinks/collections/:id/wishlist": { seed: async () => {
      const c = await collection(U.creator); await insert("drink_collection_wishlists", { user_id: U.owner, collection_id: c });
      return { url: `/api/drinks/collections/${c}/wishlist`, probe: rows(`SELECT * FROM drink_collection_wishlists WHERE user_id = $1 AND collection_id = $2`, U.owner, c), attempts: other(200) };
    } },
    "/api/drinks/bundles/:id": { seed: async () => {
      const b = await insert("drink_bundles", { user_id: U.owner, slug: `xdel-${randomUUID().slice(0, 8)}`, name: "Fixture bundle" });
      return { url: `/api/drinks/bundles/${b.id}`, probe: byId("drink_bundles", b.id), attempts: other(403) };
    } },
    "/api/drinks/bundles/:id/items/:collectionId": { seed: async () => {
      const b = await insert("drink_bundles", { user_id: U.owner, slug: `xdel-${randomUUID().slice(0, 8)}`, name: "Fixture bundle" });
      const c = await collection(U.owner); await insert("drink_bundle_items", { bundle_id: b.id, collection_id: c });
      const mine = await insert("drink_bundles", { user_id: U.other, slug: `xdel-${randomUUID().slice(0, 8)}`, name: "Attacker bundle" });
      // The owner's bundle row is in the probe too: the route bumps the bundle's updated_at, and the attacker's call bumps only their own.
      return { url: `/api/drinks/bundles/${b.id}/items/${c}`, probe: rows(`SELECT b.updated_at, i.* FROM drink_bundles b LEFT JOIN drink_bundle_items i ON i.bundle_id = b.id WHERE b.id = $1`, b.id), attempts: other(403, [
        { as: "other", url: `/api/drinks/bundles/${mine.id}/items/${c}`, status: 200, touches: ["drink_bundles"], why: "the attacker's own bundle: removes nothing from it and bumps its own updated_at, and must not reach the owner's" },
      ]) };
    } },
    "/api/drinks/campaigns/:id": { seed: async () => { const c = await campaign(U.owner); return { url: `/api/drinks/campaigns/${c}`, probe: byId("creator_campaigns", c), attempts: other(404) }; } },
    "/api/drinks/campaigns/:id/goals/:goalId": { seed: async () => {
      const c = await campaign(U.owner); const g = await insert("creator_campaign_goals", { campaign_id: c, goal_type: "followers", target_value: 10 });
      const mine = await campaign(U.other);
      return { url: `/api/drinks/campaigns/${c}/goals/${g.id}`, probe: byId("creator_campaign_goals", g.id), attempts: other(404, [
        { as: "other", url: `/api/drinks/campaigns/${mine}/goals/${g.id}`, status: 404, why: "the attacker's own campaign, the owner's goal id" },
      ]) };
    } },
    "/api/drinks/campaigns/:id/variants/:variantId": { seed: async () => {
      const c = await campaign(U.owner); const v = await insert("creator_campaign_cta_variants", { campaign_id: c, label: "A", cta_text: "Go" });
      const mine = await campaign(U.other);
      return { url: `/api/drinks/campaigns/${c}/variants/${v.id}`, probe: byId("creator_campaign_cta_variants", v.id), attempts: other(404, [
        { as: "other", url: `/api/drinks/campaigns/${mine}/variants/${v.id}`, status: 404, why: "the attacker's own campaign, the owner's variant id" },
      ]) };
    } },
    "/api/drinks/campaigns/:id/follow": { seed: async () => {
      const c = await campaign(U.creator); await insert("creator_campaign_follows", { user_id: U.owner, campaign_id: c });
      return { url: `/api/drinks/campaigns/${c}/follow`, probe: rows(`SELECT * FROM creator_campaign_follows WHERE user_id = $1 AND campaign_id = $2`, U.owner, c), attempts: other(200, [{ as: "creator", status: 200, why: "the campaign's creator", holds: { relation: "the campaign's creator", get: `/api/drinks/campaigns/${c}/goals` } }]) };
    } },
    "/api/drinks/collaborations/:id": { seed: async () => {
      const c = await insert("creator_collaborations", { owner_creator_user_id: U.owner, collaborator_user_id: U.creator, collaboration_type: "collection", target_id: await collection(U.owner) });
      return { url: `/api/drinks/collaborations/${c.id}`, probe: byId("creator_collaborations", c.id), attempts: other(404, [{ as: "creator", status: 404, why: "the invited collaborator does not own the collaboration", holds: { relation: "the invited collaborator", unproved: "the only collaboration GET, /api/drinks/collaborations/mine, answers every member 200 and differs only in its list; there is no GET of one collaboration by id" } }]) };
    } },
    "/api/drinks/creator-dashboard/campaign-playbook-profiles/:id": { seed: async () => {
      const p = await insert("creator_campaign_playbook_profiles", { creator_user_id: U.owner, name: "Fixture playbook" });
      return { url: `/api/drinks/creator-dashboard/campaign-playbook-profiles/${p.id}`, probe: byId("creator_campaign_playbook_profiles", p.id), attempts: other(404) };
    } },
    "/api/drinks/creator-dashboard/promotions/:id": { seed: async () => {
      const p = await insert("drink_collection_promotions", { creator_user_id: U.owner, collection_id: await collection(U.owner), code: `XDEL${randomUUID().slice(0, 6)}`, discount_type: "percent", discount_value: 10 });
      return { url: `/api/drinks/creator-dashboard/promotions/${p.id}`, probe: byId("drink_collection_promotions", p.id), attempts: other(403) };
    } },
    "/api/drinks/creator-posts/:id": { seed: async () => {
      const p = await insert("creator_posts", { creator_user_id: U.owner, title: "Fixture creator post", body: "x" });
      return { url: `/api/drinks/creator-posts/${p.id}`, probe: byId("creator_posts", p.id), attempts: other(404) };
    } },
    "/api/drinks/roadmap/:id": { seed: async () => {
      const p = await insert("creator_roadmap_items", { creator_user_id: U.owner, title: "Fixture roadmap item" });
      return { url: `/api/drinks/roadmap/${p.id}`, probe: byId("creator_roadmap_items", p.id), attempts: other(404) };
    } },
    "/api/drinks/drops/:id": { seed: async () => {
      const d = await insert("creator_drops", { creator_user_id: U.owner, title: "Fixture drop", scheduled_for: new Date(Date.now() + 86400_000), visibility: "public", is_published: true });
      return { url: `/api/drinks/drops/${d.id}`, probe: byId("creator_drops", d.id), attempts: other(404) };
    } },
    "/api/drinks/drops/:id/rsvp": { seed: async () => {
      const d = await insert("creator_drops", { creator_user_id: U.creator, title: "Fixture drop", scheduled_for: new Date(Date.now() + 86400_000), visibility: "public", is_published: true });
      await insert("creator_drop_rsvps", { user_id: U.owner, drop_id: d.id });
      return { url: `/api/drinks/drops/${d.id}/rsvp`, probe: rows(`SELECT * FROM creator_drop_rsvps WHERE user_id = $1 AND drop_id = $2`, U.owner, d.id), attempts: other(200, [{ as: "creator", status: 200, why: "the drop's creator", holds: { relation: "the drop's creator", get: `/api/drinks/drops/${d.id}/rsvps` } }]) };
    } },
    "/api/drinks/custom-drinks/:id": { seed: async () => { const d = await customDrink(U.owner); return { url: `/api/drinks/custom-drinks/${d}`, probe: byId("custom_drinks", d), attempts: other(404) }; } },
    "/api/drinks/drink-photos/:id": { seed: async () => {
      // The photo is the CREATOR's, on the OWNER's drink: the parent drink's owner may delete it (deleteOwnedDrinkPhoto), so the owner
      // is the drink's owner; the uploader who does not own the drink is an attacker here like anyone else.
      const d = await customDrink(U.owner); const p = await insert("drink_photos", { drink_id: d, user_id: U.creator, image_url: "https://example.invalid/d.jpg" });
      return { url: `/api/drinks/drink-photos/${p.id}`, probe: byId("drink_photos", p.id), attempts: other(404, [{ as: "creator", status: 404, why: "uploaded it, does not own the drink", holds: { relation: "the photo's uploader", unproved: "the drink is public: GET /api/drinks/custom-drinks/:id/photos answers the stranger 200 too, and no GET is reserved to a photo's uploader" } }]) };
    } },
    "/api/drinks/custom-drinks/:id/like": { seed: async () => {
      const d = await customDrink(U.creator);
      const like = await call("POST", `/api/drinks/custom-drinks/${d}/like`, "owner"); assert.ok(like.status < 300, `liking a drink: ${like.status} ${like.text}`);
      return { url: `/api/drinks/custom-drinks/${d}/like`, probe: rows(`SELECT l.*, d.likes_count FROM custom_drinks d LEFT JOIN drink_likes l ON l.drink_id = d.id AND l.user_id = $2 WHERE d.id = $1`, d, U.owner), attempts: other(404) };
    } },
    "/api/drinks/custom-drinks/:id/save": { seed: async () => {
      const d = await customDrink(U.creator);
      const save = await call("POST", `/api/drinks/custom-drinks/${d}/save`, "owner"); assert.ok(save.status < 300, `saving a drink: ${save.status} ${save.text}`);
      return { url: `/api/drinks/custom-drinks/${d}/save`, probe: rows(`SELECT s.*, d.saves_count FROM custom_drinks d LEFT JOIN drink_saves s ON s.drink_id = d.id AND s.user_id = $2 WHERE d.id = $1`, d, U.owner), attempts: other(404) };
    } },
  };

  // Parameterised DELETEs that are not cases above, each with why. Matched exactly in X0.
  const NOT_SWEPT: Record<string, string> = {
    "/api/ops/admin/groups/:id": "staff portal: 404 for everyone off the ops host (app.ts); staff permissions are covered by admin-staff on the ops host",
    "/api/ops/admin/groups/:id/members/:staffId": "staff portal; same",
    "/api/ops/admin/staff/invites/:id": "staff portal; same",
  };

  test("X0 every parameterised DELETE the live app serves is a case here, or named with why not", () => {
    const served = [...new Set(snapshot.paths.filter((p) => p.includes(":")))].sort();
    // 72 measured on 2026-12-05 (73 DELETE paths; clear-all is the one without a parameter, and is a case anyway). A floor so a broken walk
    // cannot pass by finding nothing.
    assert.ok(served.length >= 72, `only ${served.length} parameterised DELETEs found -- the walk stopped seeing routers`);
    const here = [...new Set(Object.keys(CASES).map(routeOf))];
    const named = Object.keys(NOT_SWEPT);
    assert.deepEqual(here.filter((r) => named.includes(r)), [], "a route is both a case and excused");
    assert.deepEqual(served.filter((r) => !here.includes(r) && !named.includes(r)), [], "a parameterised DELETE nobody aims at another member's row -- add a case");
    assert.deepEqual([...here, ...named].filter((r) => !snapshot.paths.includes(r)), [], "these entries name DELETEs the app no longer serves");
  });

  test("X1 no member can delete another member's row: each attempt is refused or touches nothing, and the owner's own call does change it", { timeout: 15 * 60_000 }, async () => {
    const wrong: string[] = [];
    assert.equal((await local.query(`SELECT md5(chr(32)) AS h`)).rows[0].h, EMPTY, "the empty-table fingerprint");
    for (const [route, c] of Object.entries(CASES)) {
      let s: Seeded;
      try { s = await c.seed(); } catch (error) { wrong.push(`${route}: seeding failed: ${String(error).slice(0, 300)}`); continue; }
      const owner: Who = s.owner ?? "owner";
      wrong.push(...await proveRelations(route, s.attempts, owner, call, ledger));
      const before = await s.probe();
      if (before === "[]") { wrong.push(`${route}: the probe found nothing before any call -- "unchanged" would be vacuous`); continue; }
      for (const a of s.attempts) {
        assert.notEqual(a.as, owner, `${route}: an attempt by the row's own owner`);
        const url = a.url ?? s.url;
        const body = a.body ?? (a.url ? undefined : s.body);
        const whole = await fingerprint();
        const r = await call("DELETE", url, a.as, body);
        if (r.status !== a.status) wrong.push(`${route}: ${a.as} DELETE ${url} -> ${r.status}, expected ${a.status}: ${r.text}`);
        const after = await s.probe();
        if (after !== before) wrong.push(`${route}: ${a.as} DELETE ${url} CHANGED THE OWNER'S ROW: ${before} -> ${after}`);
        // Nothing else either: a refused or caller-scoped attempt by someone with nothing to remove leaves the whole database as it was.
        const touched = changedTables(whole, await fingerprint()).filter((t) => !a.touches?.includes(t));
        if (touched.length) wrong.push(`${route}: ${a.as} DELETE ${url} changed tables ${touched.join(", ")}`);
      }
      const mine = await call("DELETE", s.url, owner, s.body);
      const expected = c.ownerStatus ?? 200;
      if (mine.status !== expected) wrong.push(`${route}: the owner's own DELETE -> ${mine.status}, expected ${expected}: ${mine.text}`);
      const after = await s.probe();
      if (c.ownerKeeps) { if (after !== before) wrong.push(`${route}: listed as unchanged by its owner (${c.ownerKeeps}), but changed`); }
      else if (after === before) wrong.push(`${route}: the owner's own DELETE did not change the probe -- it watches the wrong row, so the refusals above prove nothing`);
    }
    assert.deepEqual(wrong, []);
  });

  test("X4 every attempt by anyone but the stranger proves on its fixture the relation it is named after, or says it claims none", () => {
    // An attempt named after a relation (buyer, member, participant, the booking's other party) whose fixture does not give that relation
    // is a stranger's attempt under another name, and passes whatever the route does for the real relation (#1636). X1 runs each proof
    // (relation-proof.ts) and fails on one that does not hold; this pins how many there are, so turning a proof into "none" or "unproved"
    // is a visible decision. Measured 2026-12-11.
    assert.deepEqual({ proved: ledger.proved, none: ledger.none, unproved: ledger.unproved.length }, PINNED_RELATIONS, `unproved:\n${ledger.unproved.join("\n")}`);
  });

  test("X5 no answer, to the entitled party or an attacker, carries a password hash, or another member's phone or email", async () => {
    // Every member row carries the canaries (test-support/secret-canary.ts), as the GET sweep's P3 does for reads. The floor counts answers
    // that contain a fixture member's id anywhere (a row's user_id, an author, sometimes only an echoed path): a sign that the scan is
    // looking at real answers, not proof that each held a joined users row. Only PARAMETERISED writes are cases here; a parameterless
    // create's successful answer is not seen by this suite.
    const filled = await local.query(`SELECT count(*) FILTER (WHERE password LIKE '%' || $1 || '%' AND phone LIKE '+1860555%')::int AS canaried, count(*)::int AS n FROM users WHERE id = ANY($2)`, [canary.marker, Object.values(U)]);
    assert.deepEqual(filled.rows[0], { canaried: Object.values(U).length, n: Object.values(U).length }, "the suite's members must all carry the canaries, or a leak of theirs is invisible");
    console.log(`[cross-member-delete X5] ${answersNamingAMember} answers named a fixture member; ${leaks.length} leaks`);
    assert.ok(answersNamingAMember >= 12, `only ${answersNamingAMember} answers named a fixture member -- the check is looking at almost nothing`);
    assert.deepEqual(leaks, []);
  });

  test("X2 no request registered or removed a DELETE route after the walk", () => {
    assert.deepEqual(enumerateMethod(stack, "delete"), snapshot);
  });
}
