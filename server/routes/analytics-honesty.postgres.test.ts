/**
 * The analytics dashboard's numbers are the caller's own, and the taste-profile update stores what it is sent and nothing else.
 *
 * Why this exists (GPT's 2026-12-25 17:36 ET gate on #1536: "don't show fabricated trends, all-time aggregate must be caller-scoped (not
 * join every recipe); parameterize ordinary nonempty taste-profile updates or make unsupported endpoints unavailable"). Measured on
 * `main` at 47cbd909, 2026-12-26 (`…KhTCAB`):
 *  - `GET /api/analytics/dashboard`'s all-time block was `FROM user_analytics ua LEFT JOIN recipes r ON true`, a cross join with every
 *    recipe in the database: `total_unique_recipes` was the whole catalogue's size and `total_recipe_makes` was the caller's analytics
 *    rows times that, whatever the caller had made.
 *  - `POST /api/analytics/update-taste-profile` built `INSERT INTO taste_profiles (user_id, sweet_score = 70, updated_at)` with
 *    `sql.raw`, so every non-empty update was a syntax error (500), and its list values were spliced in as `'${JSON.stringify(v)}'`.
 *  - `GET /api/analytics/taste-profile` with no stored profile answered six invented scores of 50.
 *
 * A1 the all-time block counts only the caller's rows, however many recipes and other members the database holds.
 * T1 a non-empty update succeeds and stores exactly the fields sent; a second update changes only its own fields.
 * T2 list values carrying quotes and SQL are stored verbatim as data, and the table is intact.
 * T3 with no stored profile, the read answers no scores at all, rather than invented ones.
 * T4 a FIRST update that sends some scores, or only preferences, stores NULL for every score it did not send (production's columns
 *    default to 50, GPT 2026-12-26 06:37 UTC), and the profile read and the dashboard answer null for them; a sent 0 or 50 is real.
 *
 * Not fixable here, and said so: a score already stored as 50 before this change cannot be told apart from one a member chose.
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
  test("analytics honesty (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "analytics_honest");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@analytics-honest.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const member = async (tag: string) => {
    const id = `${tag}-${randomUUID().slice(0, 12)}`;
    await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)`, [id]);
    return id;
  };
  const recipe = async (owner: string, title: string) => {
    const post = (await local.query(`INSERT INTO posts (user_id, caption, image_url) VALUES ($1, 'fixture', '/uploads/f.png') RETURNING id`, [owner])).rows[0].id;
    return (await local.query(`INSERT INTO recipes (post_id, title, ingredients, instructions) VALUES ($1, $2, '["a"]'::jsonb, '["b"]'::jsonb) RETURNING id`, [post, title])).rows[0].id as string;
  };
  const call = async (as: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(base() + path, {
      method, headers: { ...testAuthHeader(as), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    });
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, text, json };
  };
  const profileRow = async (userId: string) =>
    (await local.query(`SELECT sweet_score, salty_score, sour_score, bitter_score, umami_score, spicy_score, preferred_categories, avoided_ingredients, health_goals FROM taste_profiles WHERE user_id = $1`, [userId])).rows[0];

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  });
  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("A1 the all-time block counts only the caller's own rows, however many recipes the database holds", async () => {
    const caller = await member("an-caller");
    const other = await member("an-other");
    // Seven recipes in the database, five of them another member's. The caller has made one of their own twice, and one of the other's once.
    const mine = [await recipe(caller, "Mine 1"), await recipe(caller, "Mine 2")];
    const theirs: string[] = [];
    for (let i = 0; i < 5; i++) theirs.push(await recipe(other, `Theirs ${i}`));
    await local.query(`INSERT INTO recipe_timing_log (user_id, recipe_id) VALUES ($1, $2), ($1, $2), ($1, $3), ($4, $5), ($4, $6)`,
      [caller, mine[0], theirs[0], other, theirs[1], theirs[2]]);
    await local.query(`INSERT INTO user_analytics (user_id, date, total_recipes_made, longest_streak) VALUES
      ($1, CURRENT_DATE, 2, 4), ($1, CURRENT_DATE - 1, 1, 6), ($2, CURRENT_DATE, 40, 99)`, [caller, other]);

    const r = await call(caller, "GET", "/api/analytics/dashboard");
    assert.equal(r.status, 200, r.text);
    const allTime = r.json.allTime;
    assert.equal(Number(allTime.total_recipe_makes), 3, `the caller made 3 (2 + 1), not their rows times every recipe: ${r.text}`);
    assert.equal(Number(allTime.total_unique_recipes), 2, `the caller made 2 distinct recipes, not the catalogue's 7: ${r.text}`);
    assert.equal(Number(allTime.longest_streak), 6, `the caller's own longest streak, not another member's 99: ${r.text}`);

    // A member with nothing recorded gets zeros, not the catalogue.
    const fresh = await member("an-fresh");
    const f = await call(fresh, "GET", "/api/analytics/dashboard");
    assert.equal(f.status, 200, f.text);
    assert.equal(Number(f.json.allTime.total_recipe_makes), 0, f.text);
    assert.equal(Number(f.json.allTime.total_unique_recipes), 0, f.text);
    assert.equal(Number(f.json.allTime.longest_streak ?? 0), 0, f.text);
  });

  test("T1 a non-empty taste-profile update succeeds and stores exactly the fields sent; a second update changes only its own", async () => {
    const caller = await member("tp-caller");
    const first = await call(caller, "POST", "/api/analytics/update-taste-profile", {
      tasteScores: { sweet: 70, spicy: 0 }, preferences: { preferredCategories: ["Italian", "Thai"], healthGoals: ["more fibre"] },
    });
    assert.equal(first.status, 200, first.text);
    let row = await profileRow(caller);
    assert.ok(row, "no taste_profiles row was written");
    assert.equal(row.sweet_score, 70);
    assert.equal(row.spicy_score, 0, "a score of 0 is a score");
    assert.deepEqual(row.preferred_categories, ["Italian", "Thai"]);
    assert.deepEqual(row.health_goals, ["more fibre"]);

    const second = await call(caller, "POST", "/api/analytics/update-taste-profile", { tasteScores: { salty: 30 } });
    assert.equal(second.status, 200, second.text);
    row = await profileRow(caller);
    assert.equal(row.salty_score, 30);
    assert.equal(row.sweet_score, 70, "an update that did not send sweet left it alone");
    assert.deepEqual(row.preferred_categories, ["Italian", "Thai"], "an update that did not send categories left them alone");

    // Another member's row is untouched by the caller's updates.
    const other = await member("tp-other");
    await call(other, "POST", "/api/analytics/update-taste-profile", { tasteScores: { sweet: 10 } });
    assert.equal((await profileRow(caller)).sweet_score, 70);
    assert.equal((await profileRow(other)).sweet_score, 10);
  });

  test("T2 list values carrying quotes and SQL are stored verbatim as data", async () => {
    const caller = await member("tp-quote");
    const hostile = [`O'Brien's stew`, `x"]'::jsonb, updated_at) VALUES ('a', now()); DROP TABLE taste_profiles; --`];
    const r = await call(caller, "POST", "/api/analytics/update-taste-profile", { preferences: { avoidedIngredients: hostile } });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual((await profileRow(caller)).avoided_ingredients, hostile);
    assert.equal(Number((await local.query(`SELECT count(*) FROM taste_profiles`)).rows[0].count) >= 1, true);
  });

  test("T3 with no stored profile, the taste-profile read answers no scores rather than invented ones", async () => {
    const caller = await member("tp-none");
    const r = await call(caller, "GET", "/api/analytics/taste-profile");
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.tasteProfile, null, `no profile is stored, so there are no scores: ${r.text}`);
    assert.equal(r.json.confidence, 0);
  });

  test("T4 a first partial or preference-only update stores no score it was not sent, and the reads answer null for them", async () => {
    // As production: every score column defaults to 50 (GPT's read-only catalogue read). The 0003 file this database is built from
    // says the same; asserted so this test cannot pass on a database where the default was never there.
    const defaults = (await local.query(`SELECT column_name, column_default FROM information_schema.columns WHERE table_name = 'taste_profiles' AND column_name LIKE '%_score'`)).rows;
    assert.equal(defaults.length, 6);
    for (const d of defaults) assert.match(String(d.column_default), /^50/, `${d.column_name} defaults to 50 here, as in production`);

    const partial = await member("tp-partial");
    assert.equal((await call(partial, "POST", "/api/analytics/update-taste-profile", { tasteScores: { sweet: 70, salty: 0, sour: 50 } })).status, 200);
    let row = await profileRow(partial);
    assert.deepEqual([row.sweet_score, row.salty_score, row.sour_score], [70, 0, 50], "sent scores, a 0 and a 50 included, are stored");
    assert.deepEqual([row.bitter_score, row.umami_score, row.spicy_score], [null, null, null], "unsent scores are not the column's 50");
    const read = (await call(partial, "GET", "/api/analytics/taste-profile")).json;
    assert.deepEqual(read.tasteProfile, { sweet: 70, salty: 0, sour: 50, bitter: null, umami: null, spicy: null });
    const dash = (await call(partial, "GET", "/api/analytics/dashboard")).json.tasteProfile;
    assert.deepEqual([dash.sweet_score, dash.bitter_score, dash.umami_score, dash.spicy_score], [70, null, null, null]);

    // A later partial update sets only its own score and clears nothing already stored.
    assert.equal((await call(partial, "POST", "/api/analytics/update-taste-profile", { tasteScores: { bitter: 20 } })).status, 200);
    row = await profileRow(partial);
    assert.deepEqual([row.sweet_score, row.salty_score, row.sour_score, row.bitter_score, row.umami_score, row.spicy_score], [70, 0, 50, 20, null, null]);

    const prefsOnly = await member("tp-prefs");
    assert.equal((await call(prefsOnly, "POST", "/api/analytics/update-taste-profile", { preferences: { healthGoals: ["more fibre"] } })).status, 200);
    row = await profileRow(prefsOnly);
    assert.deepEqual([row.sweet_score, row.salty_score, row.sour_score, row.bitter_score, row.umami_score, row.spicy_score], [null, null, null, null, null, null]);
    assert.deepEqual(row.health_goals, ["more fibre"]);
    assert.deepEqual((await call(prefsOnly, "GET", "/api/analytics/taste-profile")).json.tasteProfile,
      { sweet: null, salty: null, sour: null, bitter: null, umami: null, spicy: null });
  });
}
