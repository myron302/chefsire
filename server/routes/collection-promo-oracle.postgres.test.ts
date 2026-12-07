/**
 * `POST /collections/:id/apply-promo` was an unauthenticated promo-code oracle.
 *
 * The campaign record carried this route as "sound" on the reasoning that it is public-or-owner and returns
 * pricing only. As a PAID-CONTENT question that verdict holds -- no items, no slugs, and a price that is
 * already public. It is not a done-condition 4 disclosure and this suite does not claim it is.
 *
 * What it is: `optionalAuth`, no rate limiting, and FOUR distinguishable answers --
 *
 *   404  no such code for this collection
 *   403  the code exists, but belongs to a different creator
 *   400  the code exists here, but is inactive / expired / fully redeemed
 *   200  the code exists here, is live, and is worth exactly this much
 *
 * -- so an anonymous caller could enumerate codes against any public premium collection and learn which ones
 * existed, platform-wide, and what they were worth. That is abuse and revenue leakage.
 *
 * The three protections asserted here, each with the half that proves it did not over-reach:
 *
 *   1. a session is required, because a promo can only be REDEEMED by one (both checkout routes are
 *      `requireAuth`), so validating a price for a purchase you cannot make was strictly wider;
 *   2. every failure answer is identical for a non-owner, so no attempt is distinguishable from another --
 *      AND the owner still gets the specific reason, because a creator is entitled to know about their own
 *      promotions and a gate that hides them from their author protects nothing;
 *   3. the route is rate limited.
 *
 * Real HTTP against the real drinks router and the real requireAuth, with SQL on a REAL local PostgreSQL.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import pg from "pg";
import type { AddressInfo } from "node:net";
import { getTableColumns, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { parseLocalTestDatabaseUrl } from "../test-support/local-test-database";
import { testAuthHeader } from "../test-support/auth-test-env";

process.env.DATABASE_URL ||= "postgres://u:p@promo-tests.invalid/none";
const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("collection promo oracle (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const local = new pg.Pool(parseLocalTestDatabaseUrl(PG_URL));
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));

  const schema = await import("../../shared/schema");
  const dialect = new PgDialect();
  const ddl = (table: any, name: string, extra = "") => {
    const cols = Object.values(getTableColumns(table)).map((c: any) => {
      const type = ({ PgInteger: "integer", PgBoolean: "boolean", PgTimestamp: "timestamp", PgJsonb: "jsonb", PgNumeric: "numeric", PgReal: "real", PgSerial: "serial", PgBigSerial53: "bigserial", PgBigSerial64: "bigserial" } as Record<string, string>)[c.columnType] ?? "text";
      let def = "";
      if (c.hasDefault && c.default !== undefined) {
        def = typeof c.default === "object" && c.default !== null && "queryChunks" in c.default
          ? ` DEFAULT ${dialect.sqlToQuery(c.default as SQL).sql}`
          : typeof c.default === "string" ? ` DEFAULT '${c.default.replace(/'/g, "''")}'` : ` DEFAULT ${c.default}`;
      }
      return `${c.name} ${type}${c.primary ? " PRIMARY KEY" : ""}${def}`;
    });
    return `CREATE TABLE ${name} (${cols.join(",")}${extra})`;
  };

  const owned = (await local.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'drink\\_%'`,
  )).rows.map((r: any) => `"${r.tablename}"`);
  await local.query(`DROP TABLE IF EXISTS ${[...owned, "users"].join(", ")} CASCADE`);
  // Built because the ROUTE PATH reaches them, not because these tests use them. Against a freshly created
  // database the suite failed 4 of 6 on `relation "drink_challenges" does not exist` -- a 500 from the route's
  // own catch block, which the assertions then read as "the gate refused me". That is the shape the record
  // warns about: a suite that passes against the populated database left behind by its neighbours and fails
  // against the empty one CI starts with. Verified by creating a fresh database and running it there.
  await local.query(`
    ${ddl(schema.users, "users", ", UNIQUE (username), UNIQUE (email)")};
    ${ddl(schema.drinkRecipes, "drink_recipes")};
    ${ddl(schema.drinkChallenges, "drink_challenges")};
    ${ddl(schema.drinkChallengeSubmissions, "drink_challenge_submissions")};
  `);

  const { default: drinksRouter } = await import("./drinks");
  const app = express();
  app.use(express.json());
  app.use("/api/drinks", drinksRouter);
  const server = app.listen(0);

  // Same reason as the premium-access suite: a sibling route reaches thecocktaildb.com, and offline that
  // rejection lands after the triggering test ends and fails the whole FILE while every subtest passes.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof realFetch>[0], init?: Parameters<typeof realFetch>[1]) => {
    const target = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
    if (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(target)) return realFetch(input, init);
    return new Response(JSON.stringify({ drinks: null }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof realFetch;

  test.after(async () => { globalThis.fetch = realFetch; server.close(); await local.end(); });
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/drinks`;

  const ids: Record<string, string> = {};
  const col: Record<string, string> = {};

  const user = async (key: string) => {
    ids[key] = (await local.query(
      `INSERT INTO users (username, email, display_name, password, subscription_tier, monthly_revenue, google_id)
       VALUES ($1, $2, $1, 'x', 'free', '0', NULL) RETURNING id`, [key, `${key}@example.test`],
    )).rows[0].id;
  };

  const promoPost = async (collectionId: string, code: string, as?: string) => {
    const res = await fetch(`${base()}/collections/${collectionId}/apply-promo`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(as ? testAuthHeader(ids[as]) : {}) },
      body: JSON.stringify({ code }),
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* non-json */ }
    return { status: res.status, text, json };
  };

  test.before(async () => {
    for (const k of ["creator", "other_creator", "shopper"]) await user(k);
    // Warm the lazily-created collections and promotions schema (needs users) before seeding.
    await fetch(`${base()}/collections/explore`);

    col.prem = (await local.query(
      `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
       VALUES ($1, 'promo-col', 'public blurb', true, 'premium_purchase', true, 2000) RETURNING id`,
      [ids.creator],
    )).rows[0].id;
    col.other = (await local.query(
      `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
       VALUES ($1, 'other-col', 'public blurb', true, 'premium_purchase', true, 2000) RETURNING id`,
      [ids.other_creator],
    )).rows[0].id;

    // LIVE on the creator's own collection.
    await local.query(
      `INSERT INTO drink_collection_promotions (collection_id, creator_user_id, code, discount_type, discount_value, is_active, starts_at, ends_at, max_redemptions, redemption_count)
       VALUES ($1, $2, 'LIVE25', 'percent', 25, true, now() - interval '1 day', now() + interval '30 days', 100, 0)`,
      [col.prem, ids.creator],
    );
    // EXPIRED on the creator's own collection: exists here, cannot be used.
    await local.query(
      `INSERT INTO drink_collection_promotions (collection_id, creator_user_id, code, discount_type, discount_value, is_active, starts_at, ends_at, max_redemptions, redemption_count)
       VALUES ($1, $2, 'EXPIRED25', 'percent', 25, true, now() - interval '30 days', now() - interval '1 day', 100, 0)`,
      [col.prem, ids.creator],
    );
    // A code attached to this collection but owned by a DIFFERENT creator: the cross-tenant leg.
    await local.query(
      `INSERT INTO drink_collection_promotions (collection_id, creator_user_id, code, discount_type, discount_value, is_active, starts_at, ends_at, max_redemptions, redemption_count)
       VALUES ($1, $2, 'FOREIGN25', 'percent', 25, true, now() - interval '1 day', now() + interval '30 days', 100, 0)`,
      [col.prem, ids.other_creator],
    );
  });

  // ---- 1. the session gate -------------------------------------------------------------------------------

  test("O1 an anonymous caller cannot validate a promo code at all", async () => {
    // The live code is the one worth having, so it is the one asserted: before this gate, an anonymous caller
    // got 200 and the discount.
    const r = await promoPost(col.prem, "LIVE25");
    assert.equal(r.status, 401, `anonymous callers must be refused, got ${r.status}: ${r.text}`);
    assert.ok(!r.text.includes("discountValue"), "no pricing may be serialized to an anonymous caller");
    assert.ok(!r.text.includes("LIVE25"), "the answer must not echo the code back to an anonymous caller");
  });

  test("O1b and a signed-in member still can, so the gate is a session check and not a wall", async () => {
    const r = await promoPost(col.prem, "LIVE25", "shopper");
    assert.equal(r.status, 200, `a signed-in shopper must still be able to validate: ${r.text}`);
    assert.equal(r.json?.promo?.code, "LIVE25");
    assert.ok(Number(r.json?.pricing?.discountAmountCents) > 0, "the discount must still be computed");
  });

  // ---- 2. the answers are indistinguishable for a non-owner ----------------------------------------------

  test("O2 every failure looks identical to a signed-in non-owner", async () => {
    // Four inputs whose underlying causes are completely different: absent, expired, another creator's, and
    // malformed-but-plausible. A caller must not be able to tell them apart, because telling them apart is
    // exactly what makes enumeration worth doing.
    const answers = await Promise.all(
      ["NOSUCHCODE", "EXPIRED25", "FOREIGN25", "ZZZZZZ9"].map((code) => promoPost(col.prem, code, "shopper")),
    );
    const shapes = answers.map((r) => `${r.status} ${r.json?.error ?? r.text}`);
    assert.equal(
      new Set(shapes).size, 1,
      `a non-owner must not be able to tell these apart, got:\n  ${shapes.join("\n  ")}`,
    );
    assert.equal(answers[0].status, 404, "and the single answer should be the least informative one");
    // The cross-tenant case is the one that discloses another creator's data, so it is asserted by name too.
    assert.ok(!answers[2].text.includes("not valid"), "must not hint that FOREIGN25 exists elsewhere");
  });

  test("O2b but the CREATOR still gets the specific reason for their OWN promotions", async () => {
    // The half that proves the collapse did not over-reach. A strict default is invisible to a test that only
    // checks for leakage -- #1548's sweep learned this the hard way -- so the entitled direction is asserted.
    const expired = await promoPost(col.prem, "EXPIRED25", "creator");
    assert.equal(expired.status, 400, `the owner must get the real status: ${expired.text}`);
    assert.match(
      String(expired.json?.error ?? expired.text), /inactive, expired, or fully redeemed/,
      "the owner must be told WHY their own code failed, or support is impossible",
    );
  });

  test("O2d and the cross-tenant leg is opaque to the OWNER too, which is the one exception to the exception", async () => {
    // CODEX P2 ON #1555, AND IT CAUGHT A VACUOUS ASSERTION IN THIS SUITE.
    //
    // The previous version of O2b asserted that the owner's answer for a foreign code "does not contain the
    // word `exists`". That word appears in NEITHER message, so the assertion passed while the oracle was
    // wide open: the owner saw "Promotion is not valid for this collection" for a code belonging to another
    // creator, and "not found" for one that does not exist. Both 404, different bodies, perfectly
    // distinguishable -- the cross-tenant existence oracle intact for owners, inside the suite written to
    // prove it closed.
    //
    // The lesson is the one this repository keeps re-learning: an assertion about what a response does NOT
    // contain proves nothing unless you have checked that the string would be there if the bug were. This
    // test instead compares the two answers to each other, which cannot pass while they differ.
    const foreign = await promoPost(col.prem, "FOREIGN25", "creator");
    const absent = await promoPost(col.prem, "NOSUCHCODE", "creator");

    assert.equal(
      `${foreign.status} ${foreign.json?.error ?? foreign.text}`,
      `${absent.status} ${absent.json?.error ?? absent.text}`,
      "an owner must not be able to tell another creator's code from a code that does not exist",
    );
    assert.equal(absent.status, 404, `and absent is absent for the owner as well: ${absent.text}`);

    // The owner exception is about the owner's OWN promotions, so it must still hold alongside this.
    const expired = await promoPost(col.prem, "EXPIRED25", "creator");
    assert.notEqual(
      `${expired.status} ${expired.json?.error ?? expired.text}`,
      `${absent.status} ${absent.json?.error ?? absent.text}`,
      "while their own expired code must still be distinguishable to them",
    );
  });

  test("O2c the other creator's own collection is unaffected, so this is per-collection and not global", async () => {
    // Guards against a fix that simply refuses everything: `other_creator` owns col.other, and nothing was
    // seeded for it, so they get the absent answer rather than an authorization failure.
    const r = await promoPost(col.other, "LIVE25", "other_creator");
    assert.equal(r.status, 404, `expected the absent answer on their own collection, got ${r.status}: ${r.text}`);
  });

  // ---- 3. the rate limit -------------------------------------------------------------------------------

  test("O3b the checkout door shares the same budget, so exhausting one does not open the other", async () => {
    // CODEX P2 ON #1555. Rate limiting apply-promo alone bounded nothing: /collections/:id/create-checkout is
    // requireAuth, calls the same resolver, and refuses an invalid promoCode before it inserts a session or
    // calls Square -- so a caller who spent the apply-promo budget could carry on guessing there.
    //
    // Asserted as a PROPERTY of the two routes sharing one limiter instance rather than by counting: spend
    // the window on apply-promo, then show that a promo-BEARING checkout is refused 429 while a checkout
    // with no code is not. The second half is what stops the fix from being "rate limit checkout", which
    // would refuse members trying to buy something because somebody on their IP was guessing codes.
    for (let i = 0; i < 25; i += 1) {
      await promoPost(col.prem, `BUDGET${i}`, "shopper");
    }

    const withCode = await fetch(`${base()}/collections/${col.prem}/create-checkout`, {
      method: "POST",
      headers: { "content-type": "application/json", ...testAuthHeader(ids.shopper) },
      body: JSON.stringify({ promoCode: "GUESS1" }),
    });
    assert.equal(withCode.status, 429, `a promo-bearing checkout must share the exhausted budget, got ${withCode.status}`);

    const withoutCode = await fetch(`${base()}/collections/${col.prem}/create-checkout`, {
      method: "POST",
      headers: { "content-type": "application/json", ...testAuthHeader(ids.shopper) },
      body: JSON.stringify({}),
    });
    assert.notEqual(
      withoutCode.status, 429,
      "but a checkout with NO code must not be refused -- the budget is for guessing, not for buying",
    );
  });

  test("O3c a code in any other shape cannot slip past the limiter's predicate into the resolver", async () => {
    // The conditional limiter keys on `typeof req.body?.promoCode === "string" && trim().length > 0`, which is
    // a narrow predicate, and a narrow predicate that is wrong for one input is how both of this PR's review
    // findings looked. So the closing argument is a test rather than a reading.
    //
    // `promoCodeSchema` is `z.string().trim().min(1).max(64)`, so every shape the predicate declines is a
    // shape the body schema ALSO declines -- it answers 400 before `resolveValidPromotionPricing` is reached.
    // The two therefore cannot disagree in the direction that matters: there is no input that skips the
    // limiter AND reaches the resolver.
    const checkout = async (body: unknown) => {
      const res = await fetch(`${base()}/collections/${col.prem}/create-checkout`, {
        method: "POST",
        headers: { "content-type": "application/json", ...testAuthHeader(ids.shopper) },
        body: JSON.stringify(body),
      });
      return { status: res.status, text: await res.text() };
    };

    for (const shape of [
      { promoCode: 12345 },
      { promoCode: ["LIVE25"] },
      { promoCode: { code: "LIVE25" } },
      { promoCode: "   " },
      { promoCode: "x".repeat(65) },
      { promoCode: true },
    ]) {
      const r = await checkout(shape);
      assert.notEqual(
        r.status, 200,
        `a promo code shaped ${JSON.stringify(shape.promoCode)} must not be honoured: ${r.text}`,
      );
      // And it must not have produced a pricing answer, which is the thing enumeration is after.
      assert.ok(!r.text.includes("discountAmountCents"), `no pricing for ${JSON.stringify(shape.promoCode)}`);
    }
  });

  test("O3 a signed-in caller is rate limited well before an enumeration run gets anywhere", async () => {
    // Sequential on purpose: express-rate-limit counts per request, and a burst of parallel requests can be
    // counted in an order that makes the boundary ambiguous.
    const statuses: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      statuses.push((await promoPost(col.prem, `ENUM${i}`, "shopper")).status);
    }
    const limited = statuses.filter((s) => s === 429).length;
    assert.ok(limited > 0, `40 attempts must trip the limiter; statuses seen: ${[...new Set(statuses)].join(",")}`);
    // The limit is 20 per window and earlier tests in this file have already spent some of it, so the
    // assertion is that the tail is limited rather than an exact index.
    assert.equal(statuses[39], 429, "the 40th attempt in one window must be refused");
  });
}
