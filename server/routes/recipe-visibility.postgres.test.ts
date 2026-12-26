/**
 * Phase 3C (review follow-up): recipe visibility must come from explicit provenance, not from "a club post references it".
 *
 * Real HTTP, real routers, real SQL on a local PostgreSQL (CS_TEST_PG_URL; skipped otherwise).
 * Model: `recipes.origin_club_id` = the club a recipe was CREATED for. Ordinary recipes (NULL) are never restricted, however many club
 * posts share them. A club-created recipe is private exactly while its club is private.
 */
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { PG_URL, connectLocalPg, ddl, makeCaller } from "../test-support/authz-pg-harness";

if (!PG_URL) {
  test("recipe visibility (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const local = await connectLocalPg();
  const schema = await import("../../shared/schema");
  await local.query(`
    DROP TABLE IF EXISTS users, posts, recipes, recipe_saves, clubs, club_memberships, club_posts, follows CASCADE;
    ${ddl(schema.users, "users", ", UNIQUE (username), UNIQUE (email)")};
    ${ddl(schema.posts, "posts")};
    ${ddl(schema.recipes, "recipes")};
    ${ddl(schema.recipeSaves, "recipe_saves")};
    ${ddl(schema.clubs, "clubs")};
    ${ddl(schema.clubMemberships, "club_memberships")};
    ${ddl(schema.clubPosts, "club_posts")};
    ${ddl(schema.follows, "follows")};
  `);
  const { default: clubsRouter } = await import("./clubs");
  const { default: recipesRouter } = await import("./recipes");
  const { RecipeService } = await import("../services/recipe.service");
  const { db } = await import("../db/index");
  const app = express();
  app.use(express.json());
  app.use("/api/clubs", clubsRouter);
  app.use("/api/recipes", recipesRouter);
  const server = app.listen(0);
  test.after(async () => { server.close(); await local.end(); });

  const ids: Record<string, string> = {};
  const club: Record<string, string> = {};
  const recipe: Record<string, string> = {};
  const call = makeCaller(() => `http://127.0.0.1:${(server.address() as AddressInfo).port}`, (who) => ids[who]);
  const MARK = "RCPVIS";
  const search = async (viewer?: string) => (await RecipeService.searchLocalRecipes(db, { q: MARK, viewerId: viewer ? ids[viewer] : null, pageSize: 100 })).map((r: any) => r.title).sort();
  const origin = async (id: string) => (await local.query(`SELECT origin_club_id FROM recipes WHERE id = $1`, [id])).rows[0].origin_club_id;

  test.beforeEach(async () => {
    await local.query(`TRUNCATE users, posts, recipes, recipe_saves, clubs, club_memberships, club_posts, follows, account_status CASCADE`);
    for (const name of ["owner", "member", "outsider", "author", "pubowner"]) {
      ids[name] = (await local.query(`INSERT INTO users (username, email, display_name, password) VALUES ($1, $2, $1, 'x') RETURNING id`, [name, `${name}@example.com`])).rows[0].id;
    }
    for (const [key, creator, isPublic] of [["private", "owner", false], ["private2", "owner", false], ["public", "pubowner", true]] as const) {
      club[key] = (await local.query(`INSERT INTO clubs (creator_id, name, is_public) VALUES ($1, $2, $3) RETURNING id`, [ids[creator], key, isPublic])).rows[0].id;
      await local.query(`INSERT INTO club_memberships (club_id, user_id, role) VALUES ($1, $2, 'owner')`, [club[key], ids[creator]]);
    }
    await local.query(`INSERT INTO club_memberships (club_id, user_id, role) VALUES ($1, $2, 'member'), ($3, $2, 'member')`, [club.private, ids.member, club.private2]);
    await local.query(`INSERT INTO club_memberships (club_id, user_id, role) VALUES ($1, $2, 'member')`, [club.private, ids.author]);
    // An ordinary public recipe published as a normal post by `author`.
    const post = (await local.query(`INSERT INTO posts (user_id, caption, image_url) VALUES ($1, 'p', 'i.jpg') RETURNING id`, [ids.author])).rows[0].id;
    recipe.public = (await local.query(`INSERT INTO recipes (post_id, title, ingredients, instructions) VALUES ($1, $2, '["a"]'::jsonb, '["b"]'::jsonb) RETURNING id`, [post, `${MARK}-public`])).rows[0].id;
  });

  const shareExisting = (as: string, clubKey: string, recipeId: string) => call("POST", `/api/clubs/${club[clubKey]}/posts`, as, { content: "look", recipeId });
  const createClubRecipe = async (as: string, clubKey: string, title: string) => {
    const r = await call("POST", `/api/clubs/${club[clubKey]}/posts`, as, { postType: "recipe", content: "new", recipe: { title, ingredients: ["i"], instructions: ["s"] } });
    assert.equal(r.status, 200, r.text);
    return r.json.post.recipeId as string;
  };

  test("a public recipe shared into a private club stays publicly searchable and keeps no club provenance", async () => {
    const r = await shareExisting("member", "private", recipe.public);
    assert.equal(r.status, 200, r.text);
    assert.equal(await origin(recipe.public), null);
    for (const viewer of [undefined, "outsider", "member"]) assert.deepEqual(await search(viewer), [`${MARK}-public`], String(viewer));
  });

  test("a member cannot hide another user's recipe by referencing its id (any number of clubs)", async () => {
    await shareExisting("member", "private", recipe.public);
    await shareExisting("member", "private2", recipe.public);
    await shareExisting("owner", "private", recipe.public);
    assert.deepEqual(await search(), [`${MARK}-public`]);
  });

  test("a recipe created for a private club is private: hidden from search, saves and club reads for outsiders", async () => {
    recipe.priv = await createClubRecipe("member", "private", `${MARK}-private`);
    assert.equal(await origin(recipe.priv), club.private);
    assert.deepEqual(await search(), [`${MARK}-public`]);
    assert.deepEqual(await search("outsider"), [`${MARK}-public`]);
    assert.deepEqual(await search("member"), [`${MARK}-private`, `${MARK}-public`]);
    assert.deepEqual(await search("owner"), [`${MARK}-private`, `${MARK}-public`]);
    // Direct id access: outsiders cannot save (and thereby read back) it; members can.
    assert.equal((await call("POST", `/api/recipes/${recipe.priv}/save`, "outsider")).status, 404);
    assert.equal((await call("GET", "/api/recipes/users/me/saved-recipes", "outsider")).text.includes("private"), false);
    assert.equal((await call("POST", `/api/recipes/${recipe.priv}/save`, "member")).status, 201);
    assert.ok((await call("GET", "/api/recipes/users/me/saved-recipes", "member")).text.includes(`${MARK}-private`));
    // Club reads stay members-only.
    assert.equal((await call("GET", `/api/clubs/${club.private}/posts`, "outsider")).status, 403);
    assert.equal((await call("GET", `/api/clubs/${club.private}/posts`, "member")).json.posts[0].recipe.title, `${MARK}-private`);
  });

  test("a member who later leaves the club loses a recipe they saved from it", async () => {
    recipe.priv = await createClubRecipe("member", "private", `${MARK}-private`);
    await call("POST", `/api/recipes/${recipe.priv}/save`, "member");
    await local.query(`DELETE FROM club_memberships WHERE club_id = $1 AND user_id = $2`, [club.private, ids.member]);
    assert.ok(!(await call("GET", "/api/recipes/users/me/saved-recipes", "member")).text.includes(`${MARK}-private`));
  });

  test("recipes created for a public club stay public", async () => {
    recipe.pub = await createClubRecipe("pubowner", "public", `${MARK}-pubclub`);
    assert.equal(await origin(recipe.pub), club.public);
    assert.deepEqual(await search(), [`${MARK}-pubclub`, `${MARK}-public`]);
    assert.equal((await call("POST", `/api/recipes/${recipe.pub}/save`, "outsider")).status, 201);
  });

  test("referenced recipe ids are validated: unknown, unreadable, and other-club-private recipes cannot be shared", async () => {
    recipe.priv = await createClubRecipe("member", "private", `${MARK}-private`);
    assert.equal((await shareExisting("member", "private", "no-such-recipe")).status, 404);
    // `outsider` is not a member of the club: no write access at all.
    assert.equal((await shareExisting("outsider", "private", recipe.priv)).status, 403);
    // `member` belongs to both private clubs but the recipe is private to the first: it cannot be pushed into the second.
    const cross = await shareExisting("member", "private2", recipe.priv);
    assert.equal(cross.status, 403);
    assert.equal(await origin(recipe.priv), club.private);
    // Same-club resharing and publicly-visible recipes still work.
    assert.equal((await shareExisting("member", "private", recipe.priv)).status, 200);
    assert.equal((await shareExisting("pubowner", "public", recipe.public)).status, 200);
    // A recipe private to club A, referenced from a public club where the poster is a member, is refused too.
    await local.query(`INSERT INTO club_memberships (club_id, user_id, role) VALUES ($1, $2, 'member')`, [club.public, ids.member]);
    assert.equal((await shareExisting("member", "public", recipe.priv)).status, 403);
  });

  test("a recipe private to another club never renders inside a club post that references it", async () => {
    recipe.priv = await createClubRecipe("member", "private", `${MARK}-private`);
    // Legacy-style row: a post in club 2 that already references club 1's private recipe.
    await local.query(`INSERT INTO club_posts (club_id, user_id, content, recipe_id) VALUES ($1, $2, 'x', $3)`, [club.private2, ids.owner, recipe.priv]);
    await local.query(`DELETE FROM club_memberships WHERE club_id = $1 AND user_id = $2`, [club.private, ids.owner]);
    await local.query(`UPDATE clubs SET creator_id = $2 WHERE id = $1`, [club.private, ids.member]);
    const r = await call("GET", `/api/clubs/${club.private2}/posts`, "owner");
    assert.equal(r.status, 200);
    assert.equal(r.json.posts[0].recipe, null);
  });

  test("deleting club posts changes no recipe's visibility", async () => {
    recipe.priv = await createClubRecipe("member", "private", `${MARK}-private`);
    await shareExisting("member", "private", recipe.public);
    await local.query(`DELETE FROM club_posts WHERE club_id = $1`, [club.private]);
    assert.equal(await origin(recipe.priv), club.private);
    assert.deepEqual(await search("outsider"), [`${MARK}-public`]);
    assert.deepEqual(await search("member"), [`${MARK}-private`, `${MARK}-public`]);
  });

  test("legacy backfill: ambiguous provenance resolves toward private; ordinary and unreferenced recipes are untouched", async () => {
    const sql = readFileSync(new URL("../migrations/20261019_recipe_origin_club.sql", import.meta.url), "utf8");
    const { findDestructiveOperations } = await import("../scripts/migration-safety");
    assert.deepEqual(findDestructiveOperations(sql), [], "the migration must pass the Phase 3B destructive-SQL guard");

    const mk = async (title: string, cols = "") => (await local.query(`INSERT INTO recipes (title, ingredients, instructions${cols ? ", " + cols.split("=")[0] : ""}) VALUES ($1, '["a"]'::jsonb, '["b"]'::jsonb${cols ? ", " + cols.split("=")[1] : ""}) RETURNING id`, [title])).rows[0].id;
    const ref = (clubKey: string, recipeId: string, at: string | null) => local.query(`INSERT INTO club_posts (club_id, user_id, content, recipe_id, created_at) VALUES ($1, $2, 'x', $3, $4)`, [club[clubKey], ids.owner, recipeId, at]);
    const L: Record<string, string> = {};
    L.onlyPrivate = await mk("L1"); await ref("private", L.onlyPrivate, "2024-01-01T00:00:00Z");
    L.privateThenPublic = await mk("L2"); await ref("private", L.privateThenPublic, "2024-01-01T00:00:00Z"); await ref("public", L.privateThenPublic, "2024-02-01T00:00:00Z");
    L.publicThenPrivate = await mk("L3"); await ref("public", L.publicThenPrivate, "2024-01-01T00:00:00Z"); await ref("private", L.publicThenPrivate, "2024-02-01T00:00:00Z");
    L.tied = await mk("L4"); await ref("public", L.tied, "2024-01-01T00:00:00Z"); await ref("private", L.tied, "2024-01-01T00:00:00Z");
    L.noTimestamps = await mk("L5"); await ref("public", L.noTimestamps, null); await ref("private", L.noTimestamps, null);
    L.external = await mk("L6", "external_source='themealdb'"); await ref("private", L.external, "2024-01-01T00:00:00Z");
    L.orphan = await mk("L7");
    await local.query(`UPDATE recipes SET post_id = $1 WHERE id = $2`, [(await local.query(`SELECT id FROM posts LIMIT 1`)).rows[0].id, recipe.public]);
    await ref("private", recipe.public, "2024-01-01T00:00:00Z"); // post-linked public recipe shared into a private club

    await local.query(`ALTER TABLE recipes DROP COLUMN origin_club_id`);
    await local.query(sql);
    await local.query(sql); // idempotent
    assert.equal(await origin(L.onlyPrivate), club.private);
    assert.equal(await origin(L.privateThenPublic), club.private);
    assert.equal(await origin(L.publicThenPrivate), club.public, "earliest referencing club created it");
    assert.equal(await origin(L.tied), club.private, "tie → private");
    assert.equal(await origin(L.noTimestamps), club.private, "no timestamps → private");
    assert.equal(await origin(L.external), null);
    assert.equal(await origin(L.orphan), null);
    assert.equal(await origin(recipe.public), null);
    const titlesVisibleToPublic = (await RecipeService.searchLocalRecipes(db, { viewerId: null, pageSize: 100 })).map((r: any) => r.title).sort();
    assert.deepEqual(titlesVisibleToPublic, ["L3", "L6", "L7", `${MARK}-public`]);
  });

  test("club post serialization: membership in club A never reveals a recipe id private to club B, in any field, on any response path", async () => {
    // `member` belongs to private + private2? Build a viewer who belongs only to club A (private2) and a historical post there
    // linking club B's (private) recipe.
    recipe.priv = await createClubRecipe("member", "private", `${MARK}-private`);
    const lonely = ids.pubowner; // member of `public` only; make them a member of private2 as club A
    await local.query(`INSERT INTO club_memberships (club_id, user_id, role) VALUES ($1, $2, 'member')`, [club.private2, lonely]);
    const hist = (await local.query(`INSERT INTO club_posts (club_id, user_id, content, recipe_id) VALUES ($1, $2, 'shared long ago', $3) RETURNING id`, [club.private2, ids.owner, recipe.priv])).rows[0].id;
    await shareExisting("owner", "private2", recipe.public); // a public recipe shared into the same private club

    const r = await call("GET", `/api/clubs/${club.private2}/posts`, "pubowner");
    assert.equal(r.status, 200);
    assert.ok(!r.text.includes(recipe.priv), "club B's recipe id appears somewhere in the response");
    assert.ok(!r.text.includes(`${MARK}-private`));
    const old = r.json.posts.find((p: any) => p.id === hist);
    assert.equal(old.recipeId, null);
    assert.equal(old.recipe, null);
    assert.equal(old.postType, "post", "the post type derived from the hidden recipe is redacted too");
    // The public recipe shared into the private club keeps its id and details.
    const shared = r.json.posts.find((p: any) => p.recipeId === recipe.public);
    assert.equal(shared.recipe.title, `${MARK}-public`);
    assert.equal(shared.postType, "recipe");
    // An authorized viewer (member of both clubs) still sees the id and details.
    await local.query(`INSERT INTO club_memberships (club_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING`, [club.private2, ids.member]);
    const both = (await call("GET", `/api/clubs/${club.private2}/posts`, "member")).json.posts.find((p: any) => p.id === hist);
    assert.equal(both.recipeId, recipe.priv);
    assert.equal(both.recipe.title, `${MARK}-private`);
    assert.equal(both.postType, "recipe");
    // Nothing was rewritten in storage just to sanitize a response.
    assert.equal((await local.query(`SELECT recipe_id FROM club_posts WHERE id = $1`, [hist])).rows[0].recipe_id, recipe.priv);
  });

  test("PATCH of a post whose historical recipe link is private to another club does not echo that recipe id", async () => {
    recipe.priv = await createClubRecipe("member", "private", `${MARK}-private`);
    await local.query(`INSERT INTO club_memberships (club_id, user_id, role) VALUES ($1, $2, 'member')`, [club.private2, ids.pubowner]);
    const hist = (await local.query(`INSERT INTO club_posts (club_id, user_id, content, recipe_id) VALUES ($1, $2, 'old', $3) RETURNING id`, [club.private2, ids.pubowner, recipe.priv])).rows[0].id;
    const r = await call("PATCH", `/api/clubs/${club.private2}/posts/${hist}`, "pubowner", { content: "edited" });
    assert.equal(r.status, 200);
    assert.equal(r.json.post.content, "edited");
    assert.equal(r.json.post.recipeId, null);
    assert.ok(!r.text.includes(recipe.priv));
    assert.equal((await local.query(`SELECT recipe_id FROM club_posts WHERE id = $1`, [hist])).rows[0].recipe_id, recipe.priv, "stored link untouched");
  });

  // The author's account (GPT, #1536, 2026-12-25 20:36 ET). A recipe linked to its author's post follows that author's account, as
  // the post does: private -> owner and approved followers; suspended -> owner only. Unlinked recipes are untouched.
  const AUTH = `${MARK}-acct`;
  const authorRecipe = async (who: string, title: string) => {
    const post = (await local.query(`INSERT INTO posts (user_id, caption, image_url) VALUES ($1, 'p', 'i.jpg') RETURNING id`, [ids[who]])).rows[0].id;
    return (await local.query(`INSERT INTO recipes (post_id, title, ingredients, instructions) VALUES ($1, $2, '["a"]'::jsonb, '["b"]'::jsonb) RETURNING id`, [post, title])).rows[0].id as string;
  };
  const acctSearch = async (viewer?: string, pageSize = 100) =>
    (await RecipeService.searchLocalRecipes(db, { q: AUTH, viewerId: viewer ? ids[viewer] : null, pageSize })).map((r: any) => r.title).sort();
  const httpTitles = async (path: string, viewer?: string) => {
    const r = await call("GET", path, viewer);
    assert.equal(r.status, 200, r.text);
    return ((r.json.items ?? r.json.results ?? []) as any[]).map((i) => i.title).filter((t: string) => t?.startsWith(AUTH)).sort();
  };
  const setupAccounts = async () => {
    for (const name of ["priv", "fan", "susp"]) {
      ids[name] = (await local.query(`INSERT INTO users (username, email, display_name, password) VALUES ($1, $2, $1, 'x') RETURNING id`, [name, `${name}@example.com`])).rows[0].id;
    }
    await local.query(`UPDATE users SET is_private = true WHERE id = $1`, [ids.priv]);
    await local.query(`INSERT INTO follows (follower_id, following_id) VALUES ($1, $2), ($1, $3)`, [ids.fan, ids.priv, ids.susp]);
    // The hidden ones are written first: with no match ranking (trigram search off), a page is read in table order, so a filter
    // applied after the limit would hand back hidden rows (A2).
    const r = {
      priv: await authorRecipe("priv", `${AUTH}-priv`),
      susp: await authorRecipe("susp", `${AUTH}-susp`),
      open: await authorRecipe("author", `${AUTH}-open`),
      unlinked: (await local.query(`INSERT INTO recipes (title, ingredients, instructions) VALUES ($1, '["a"]'::jsonb, '["b"]'::jsonb) RETURNING id`, [`${AUTH}-unlinked`])).rows[0].id as string,
    };
    await local.query(`INSERT INTO account_status (user_id, status) VALUES ($1, 'suspended')`, [ids.susp]);
    return r;
  };
  const OPEN = [`${AUTH}-open`, `${AUTH}-unlinked`];

  test("A1: a private author's linked recipe is hidden from anon and strangers in search, random and saves; owner and approved followers see it", async () => {
    const r = await setupAccounts();
    for (const viewer of [undefined, "outsider", "member"]) assert.deepEqual(await acctSearch(viewer), OPEN, `search as ${viewer ?? "anon"}`);
    assert.deepEqual(await acctSearch("priv"), [...OPEN, `${AUTH}-priv`].sort(), "the author sees their own");
    assert.deepEqual(await acctSearch("fan"), [...OPEN, `${AUTH}-priv`].sort(), "an approved follower sees it");
    // Over HTTP, through the routes members use, ChefSire source only (no outside provider).
    assert.deepEqual(await httpTitles(`/api/recipes/search?q=${AUTH}&source=chefsire`), OPEN);
    assert.deepEqual(await httpTitles(`/api/recipes/search?q=${AUTH}&source=chefsire`, "outsider"), OPEN);
    assert.deepEqual(await httpTitles(`/api/recipes/search?q=${AUTH}&source=chefsire`, "fan"), [...OPEN, `${AUTH}-priv`].sort());
    // Random mixes up to three local recipes WITH a picture, drawn from ten candidates, and only when it has three. So every
    // account recipe gets a picture, two more open ones make the draw possible, and ten draws without a hidden title are proof:
    // were the hidden two among the six candidates, ten draws of three would miss both with probability (4/20)^10.
    await authorRecipe("author", `${AUTH}-open2`); await authorRecipe("pubowner", `${AUTH}-open3`);
    await local.query(`UPDATE recipes SET image_url = '/uploads/r.png' WHERE title LIKE $1`, [`${AUTH}-%`]);
    for (const viewer of [undefined, "outsider"]) {
      const seen = new Set<string>();
      for (let i = 0; i < 10; i += 1) for (const t of await httpTitles(`/api/recipes/random?source=chefsire&count=50`, viewer)) seen.add(t);
      assert.ok(seen.size > 0, `random as ${viewer ?? "anon"} draws local recipes at all`);
      assert.ok(!seen.has(`${AUTH}-priv`) && !seen.has(`${AUTH}-susp`), `random as ${viewer ?? "anon"}: ${[...seen]}`);
    }
    // Direct id: a stranger cannot save it (same 404 as a missing recipe); the follower can.
    assert.equal((await call("POST", `/api/recipes/${r.priv}/save`, "outsider")).status, 404);
    assert.equal((await call("POST", `/api/recipes/${r.priv}/save`, "fan")).status, 201);
    assert.ok((await call("GET", "/api/recipes/users/me/saved-recipes", "fan")).text.includes(`${AUTH}-priv`));
  });

  test("A2: hidden recipes are removed before the page limit, not after", async () => {
    await setupAccounts();
    // A page of two must still hold the two visible ones, and a page of one one of them.
    assert.deepEqual(await acctSearch("outsider", 2), OPEN);
    const one = await acctSearch(undefined, 1);
    assert.equal(one.length, 1);
    assert.ok(OPEN.includes(one[0]), one[0]);
  });

  test("A3: a suspended author's recipe is hidden from everyone but its author, followers included", async () => {
    const r = await setupAccounts();
    for (const viewer of [undefined, "outsider", "fan"]) assert.ok(!(await acctSearch(viewer)).includes(`${AUTH}-susp`), `as ${viewer ?? "anon"}`);
    assert.ok((await acctSearch("susp")).includes(`${AUTH}-susp`), "the author still sees their own");
    assert.equal((await call("POST", `/api/recipes/${r.susp}/save`, "fan")).status, 404);
  });

  test("A4: the rule is read each time: going public shows it, going private hides a saved copy, and a removed follow hides it", async () => {
    const r = await setupAccounts();
    // A stranger saves the open recipe; then its author goes private: the saved list stops showing it.
    assert.equal((await call("POST", `/api/recipes/${r.open}/save`, "outsider")).status, 201);
    await local.query(`UPDATE users SET is_private = true WHERE id = $1`, [ids.author]);
    assert.ok(!(await call("GET", "/api/recipes/users/me/saved-recipes", "outsider")).text.includes(`${AUTH}-open`), "saved readback re-checks");
    assert.deepEqual(await acctSearch(), [`${AUTH}-unlinked`]);
    // The private author goes public: everyone sees it at once.
    await local.query(`UPDATE users SET is_private = false WHERE id = $1`, [ids.priv]);
    assert.ok((await acctSearch()).includes(`${AUTH}-priv`));
    assert.equal((await call("POST", `/api/recipes/${r.priv}/save`, "outsider")).status, 201);
    // Private again, and the follower unfollowed: hidden from the former follower.
    await local.query(`UPDATE users SET is_private = true WHERE id = $1`, [ids.priv]);
    await local.query(`DELETE FROM follows WHERE follower_id = $1 AND following_id = $2`, [ids.fan, ids.priv]);
    assert.ok(!(await acctSearch("fan")).includes(`${AUTH}-priv`));
    // Stored data never changed: the recipe rows and their post links are as written.
    assert.equal((await local.query(`SELECT count(*)::int AS n FROM recipes WHERE title LIKE $1 AND post_id IS NOT NULL`, [`${AUTH}-%`])).rows[0].n, 3);
  });

  test("A5: a private author's recipe shared into a public club by a stranger stays hidden; a public recipe shared into a private club stays public", async () => {
    const r = await setupAccounts();
    await local.query(`INSERT INTO club_memberships (club_id, user_id, role) VALUES ($1, $2, 'member')`, [club.public, ids.outsider]);
    assert.equal((await shareExisting("outsider", "public", r.priv)).status >= 400, true, "a hidden recipe cannot be shared by someone who cannot see it");
    await shareExisting("member", "private", r.open);
    assert.deepEqual(await acctSearch(), OPEN);
  });

  test("every recipe read surface applies the shared visibility rule", () => {
    const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
    for (const f of ["./recipes.ts", "./suggestions.ts", "./duets.ts", "./cook-together.ts", "./remixes.ts", "./meal-planner-week.ts", "./clubs.ts", "./reviews.ts", "../storage.ts", "../services/recipe.service.ts"]) {
      assert.match(read(f), /recipe-visibility/, `${f} must use lib/recipe-visibility`);
    }
    assert.doesNotMatch(read("../services/recipe.service.ts"), /FROM club_posts/, "visibility must not be inferred from club-post references");
  });
}
