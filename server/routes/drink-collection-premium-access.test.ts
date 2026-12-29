/**
 * P2-4: premium / membership-only drink-collection contents were returned by public list endpoints.
 *
 * Real HTTP against the real drinks router, the real requireAuth/optionalAuth and the real collection-access model
 * (completed purchase | owned bundle | active membership | creator), with the SQL executed by a REAL local PostgreSQL
 * (set CS_TEST_PG_URL; skipped otherwise; loopback-only guard first).
 *
 * Invariant: the full item list of a non-public collection is only ever serialized for a viewer the canonical access model
 * entitles. Everyone else gets, at most, the intentionally public preview (first PREVIEW items) plus the total count.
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

process.env.DATABASE_URL ||= "postgres://u:p@p24-tests.invalid/none";
const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("drink collection premium access (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const local = new pg.Pool(parseLocalTestDatabaseUrl(PG_URL));
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  // C6 sets this to make one query fail the way a database does, by its SQL text; null for every other test.
  let failQuery: { match: RegExp; error: () => Error } | null = null;
  (pool as any).query = (q: any, params?: any[]) => {
    const text = typeof q === "string" ? q : q?.text;
    if (failQuery && typeof text === "string" && failQuery.match.test(text)) return Promise.reject(failQuery.error());
    return typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q);
  };

  const schema = await import("../../shared/schema");
  const dialect = new PgDialect();
  const ddl = (table: any, name: string, extra = "") => {
    const cols = Object.values(getTableColumns(table)).map((c: any) => {
      // PgBigSerial53/64 were missing and `drink_events.id` is a bigserial, so that table became a plain
      // `text` id with no default and every insert into it failed. Nothing noticed, because no test had ever
      // inserted one -- which means the /trending and /recommended legs of the audits below were running
      // against an EMPTY events table, asserting that nothing leaked from nothing: a suite passing while
      // asserting nothing, which is the other half of done-condition 2, inside the suite that proves
      // condition 4. (#1546 and #1548 each carry this one-line fix; #1546 landed second and this is the
      // merge of the two.)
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

  // Reset only the tables this suite owns (the lazily-created collection tables + their parents), not the whole schema.
  const owned = (await local.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND (tablename LIKE 'drink\\_%' OR tablename LIKE 'creator\\_%')`,
  )).rows.map((r: any) => `"${r.tablename}"`);
  // `follows` is created below and matches neither prefix, so it has to be named: without it the suite could be
  // run once and then failed on "relation already exists" for the rest of the session.
  // `custom_drinks` matches neither prefix and had to be named: `DROP TABLE users CASCADE` removes its
  // foreign key but not the table, so it survived with a dangling reference and the CREATE below failed with
  // "already exists" the first time /custom-drinks/public was brought into the sweep.
  await local.query(`DROP TABLE IF EXISTS ${[...owned, "follows", "follow_requests", "user_drink_stats", "custom_drinks", "notifications", "users"].join(", ")} CASCADE`);
  await local.query(`
    ${ddl(schema.users, "users", ", UNIQUE (username), UNIQUE (email)")};
    ${ddl(schema.drinkRecipes, "drink_recipes")};
    ${ddl(schema.drinkEvents, "drink_events")};
    -- Was an id column and nothing else, which was enough while /community-search could not get this far: it
    -- failed on its external fetch first. With that stubbed, the route reached its own challenges query, which
    -- selects slug, and returned a 500 -- so the community-search leg of test I was asserting against an empty
    -- response and proving nothing. Built from the real schema now.
    ${ddl(schema.drinkChallenges, "drink_challenges")};
    -- /custom-drinks/public reads this through storage. Without it that route answered 500, which the sweep
    -- below REPORTS rather than skips -- the whole point of reporting it is that it got built instead.
    ${ddl(schema.customDrinks, "custom_drinks")};
    -- /alerts and /notifications read this. Without it those two answered 500 for every signed-in member,
    -- which the sweep below REPORTS rather than skips -- and reporting it is why they got built instead of
    -- excused.
    ${ddl(schema.notifications, "notifications")};
    -- GET /challenges leftJoins this. Without it that route answered 500 for everyone, so the R3 test below
    -- would have "failed" on an error body rather than on the disclosure it exists to catch. #1546 also needs
    -- it directly: /challenges/:slug/submissions hydrates the full drink payload for every submitted slug,
    -- and /challenges/:slug/join writes a caller-supplied slug into this table. Both are audited below.
    ${ddl(schema.drinkChallengeSubmissions, "drink_challenge_submissions")};
    -- /whats-new reads the viewer's follows. Without this table the route answered 500 for every signed-in
    -- viewer, so test K's audit of it was asserting against an error body.
    ${ddl(schema.follows, "follows")};
    -- Three tables the parameterised sweep (P1) needed, for the same reason as every table above: without
    -- them /creators/:userId/follow-status, /custom-drinks/saved/:userId and /user-drink-stats/:userId
    -- answered 500, and the sweep REPORTS a 500 rather than counting it clean.
    ${ddl(schema.followRequests, "follow_requests")};
    ${ddl(schema.drinkSaves, "drink_saves")};
    ${ddl(schema.userDrinkStats, "user_drink_stats")};
    -- And two more for the custom-drink routes P1 now calls: without them /custom-drinks/:id, /photos and
    -- /liked answered 500.
    ${ddl(schema.drinkPhotos, "drink_photos")};
    ${ddl(schema.drinkLikes, "drink_likes")};
    -- The C sweep calls the campaign routes, and six of them read this migration-created table (the lazy
    -- collections schema does not build it). Without it the campaign page answered its own creator 500.
    ${ddl(schema.creatorCampaignExperiments, "creator_campaign_experiments")};
  `);

  const { default: drinksRouter } = await import("./drinks");
  const app = express();
  app.use(express.json());
  app.use("/api/drinks", drinksRouter);
  const server = app.listen(0);

  // The recommended-drinks route reaches thecocktaildb.com. That call is nothing to do with premium access, and
  // leaving it live made this suite depend on the internet: offline, the rejection landed AFTER the test that
  // triggered it had ended, so the runner reported the whole FILE as failed while all 29 subtests passed. Only
  // outbound requests are answered here; the suite's own requests to its loopback server go through untouched.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof realFetch>[0], init?: Parameters<typeof realFetch>[1]) => {
    const target = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
    if (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(target)) return realFetch(input, init);
    return new Response(JSON.stringify({ drinks: null }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof realFetch;

  test.after(async () => { globalThis.fetch = realFetch; server.close(); await local.end(); });
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/drinks`;

  // Slugs deliberately unresolvable as canonical drinks so they are looked up in drink_recipes.
  const slugsOf = (prefix: string) => [1, 2, 3, 4].map((n) => `p24-${prefix}-${n}`);
  const PREVIEW = 2;
  const ids: Record<string, string> = {};
  const col: Record<string, string> = {};
  let bundleId = "";

  const user = async (key: string) => {
    ids[key] = (await local.query(
      `INSERT INTO users (username, email, display_name, password, subscription_tier, monthly_revenue, google_id)
       VALUES ($1, $2, $1, 'x', 'free', '0', NULL) RETURNING id`, [key, `${key}@example.test`],
    )).rows[0].id;
  };
  const collection = async (key: string, accessType: string, isPublic = true, price = 0) => {
    col[key] = (await local.query(
      `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
       VALUES ($1, $2, 'public blurb', $3, $4, $5, $6) RETURNING id`,
      [ids.creator, `col-${key}`, isPublic, accessType, accessType !== "public", price],
    )).rows[0].id;
    for (const [i, slug] of slugsOf(key).entries()) {
      await local.query(`INSERT INTO drink_recipes (id, slug, name, category, user_id) VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2) ON CONFLICT DO NOTHING`, [slug, ids.creator]).catch(() => undefined);
      // An hour back, a minute apart. Position is added_at then drink_slug, so these four have to sit unambiguously
      // BEHIND every item a later test adds with a bare now() -- and those tests all mean "past the preview".
      // Seeded at now()+0..3s, that held only while a test took longer than three seconds to reach them: on a warm
      // run K, L, M and both Ns saw their own item take a preview slot and read the gate as leaking. The one test
      // that wants the first preview slot asks for it explicitly, with an added_at a day earlier than this.
      await local.query(`INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now() - interval '1 hour' + ($3 || ' minutes')::interval)`, [col[key], slug, String(i)]);
    }
  };
  const grant = (userKey: string, colKey: string, status = "completed") =>
    local.query(`INSERT INTO drink_collection_purchases (user_id, collection_id, status) VALUES ($1, $2, $3)`, [ids[userKey], col[colKey], status]);

  const get = async (path: string, as?: string, extraHeaders: Record<string, string> = {}) => {
    const res = await fetch(`${base()}${path}`, { headers: { ...(as ? testAuthHeader(ids[as]) : {}), ...extraHeaders } });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* non-json */ }
    return { status: res.status, text, json };
  };
  const post = async (path: string, as: string, body: unknown) => {
    const res = await fetch(`${base()}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...testAuthHeader(ids[as]) },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, text };
  };
  const leaked = (text: string, key: string) => slugsOf(key).slice(PREVIEW).filter((s) => text.includes(s));

  test.before(async () => {
    for (const k of ["creator", "anon_placeholder", "nonent", "buyer", "refunded", "revoked", "pending_refund", "bundler", "member", "expired_member"]) await user(k);
    // Warm the lazily-created collections schema (needs users) before seeding.
    await get("/collections/explore");
    await collection("free", "public");
    await collection("prem", "premium_purchase", true, 500);
    await collection("memb", "membership_only", true, 0);
    await grant("buyer", "prem");
    await grant("refunded", "prem", "refunded");
    await grant("revoked", "prem", "revoked");
    await grant("pending_refund", "prem", "refunded_pending");
    bundleId = (await local.query(`INSERT INTO drink_bundles (user_id, name, slug, is_public, is_premium, price_cents) VALUES ($1, 'bundle', 'p24-bundle', true, true, 900) RETURNING id`, [ids.creator])).rows[0].id;
    await local.query(`INSERT INTO drink_bundle_items (bundle_id, collection_id, sort_order) VALUES ($1, $2, 0)`, [bundleId, col.prem]);
    await local.query(`INSERT INTO drink_bundle_purchases (user_id, bundle_id, status) VALUES ($1, $2, 'completed')`, [ids.bundler, bundleId]);
    const plan = (await local.query(`INSERT INTO creator_membership_plans (creator_user_id, slug, name, price_cents) VALUES ($1, 'p24-plan', 'plan', 300) RETURNING id`, [ids.creator])).rows[0].id;
    await local.query(`INSERT INTO creator_memberships (user_id, creator_user_id, plan_id, status, ends_at) VALUES ($1, $2, $3, 'active', now() + interval '30 days')`, [ids.member, ids.creator, plan]);
    await local.query(`INSERT INTO creator_memberships (user_id, creator_user_id, plan_id, status, ends_at) VALUES ($1, $2, $3, 'active', now() - interval '1 day')`, [ids.expired_member, ids.creator, plan]);
  });

  test("Drink image privacy: server-selected public original, upload, no photo, legacy and withheld parent controls", async () => {
    const canonicalSlug = "classic-cold-brew";
    const { getCanonicalDrinkBySlug } = await import("../services/canonical-drinks-index");
    const canonical = getCanonicalDrinkBySlug(canonicalSlug);
    assert.ok(canonical?.image, "real curated source must be present");
    const publicSource = slugsOf("free")[0];
    const withheld = slugsOf("prem")[2];
    const remote = "https://tracker.example/drink-pixel.png";
    const upload = "/uploads/fixture-drink-public.jpg";
    await local.query("UPDATE drink_recipes SET image = $2 WHERE slug = $1", [publicSource, remote]);
    await local.query("UPDATE drink_recipes SET image = $2 WHERE slug = $1", [withheld, upload]);
    const names: string[] = [];
    async function submit(label: string, fields: Record<string, unknown>, as = "nonent") {
      const name = `P24 image privacy ${label}`;
      names.push(name);
      return post("/submit", as, { name, category: "cocktails", ingredients: ["water"], instructions: ["mix"], ...fields });
    }
    try {
      assert.equal((await get(`/user/${publicSource}`)).json.recipe.image, null);
      const collection = await get(`/collections/${col.free}`);
      assert.equal(collection.status, 200);
      assert.equal(collection.json.collection.coverImage, null);
      assert.equal(collection.json.collection.items[0].image, null);
      assert.ok(!collection.text.includes(remote));
      assert.equal((await submit("outside", { image: remote })).status, 400);
      assert.equal((await submit("legacy", { inheritImage: true, remixedFromSlug: publicSource })).status, 400);
      assert.equal((await submit("withheld", { inheritImage: true, remixedFromSlug: withheld }, "buyer")).status, 400);
      assert.equal((await submit("mixed", { inheritImage: true, remixedFromSlug: canonicalSlug, image: remote })).status, 400);
      for (const label of ["outside", "legacy", "withheld", "mixed"]) {
        assert.equal(Number((await local.query("SELECT count(*) FROM drink_recipes WHERE name=$1", [`P24 image privacy ${label}`])).rows[0].count), 0);
      }
      await local.query("UPDATE drink_recipes SET image = $2 WHERE slug = $1", [publicSource, upload]);
      const safeCollection = await get(`/collections/${col.free}`);
      assert.equal(safeCollection.json.collection.coverImage, upload);
      for (const [label, fields, image] of [
        ["canonical", { inheritImage: true, remixedFromSlug: canonicalSlug }, canonical.image],
        ["public", { inheritImage: true, remixedFromSlug: publicSource }, upload],
        ["upload", { image: upload }, upload],
        ["empty", {}, null],
      ] as const) {
        const response = await submit(label, fields);
        assert.equal(response.status, 201, response.text);
        const row = (await local.query("SELECT slug, image FROM drink_recipes WHERE name=$1", [`P24 image privacy ${label}`])).rows[0];
        assert.equal(row.image, image);
        assert.equal((await get(`/user/${row.slug}`)).json.recipe.image, image);
      }
    } finally {
      await local.query("DELETE FROM drink_recipes WHERE name = ANY($1::text[])", [names]);
      await local.query("UPDATE drink_recipes SET image = NULL WHERE slug = ANY($1::text[])", [[publicSource, withheld]]);
    }
  });

  const listEndpoints = (limitQuery = "") => [
    `/collections/explore${limitQuery}`,
    `/collections/featured${limitQuery}`,
    `/collections/public/${ids.creator}${limitQuery}`,
  ];
  const cardOf = (json: any, key: string) => (json.collections ?? []).find((c: any) => c.id === col[key]);
  const nonEntitled: Array<[string, string | undefined]> = [
    ["anonymous", undefined], ["authenticated non-entitled", "nonent"], ["refunded", "refunded"], ["revoked", "revoked"],
    ["refund-pending", "pending_refund"], ["expired membership", "expired_member"],
  ];

  for (const [label, as] of nonEntitled) {
    test(`A/B/G/L ${label}: public list endpoints expose only the preview of premium + membership collections`, async () => {
      for (const path of listEndpoints()) {
        const r = await get(path, as);
        assert.equal(r.status, 200, path);
        for (const key of ["prem", "memb"]) {
          const card = cardOf(r.json, key);
          assert.ok(card, `${path} still lists ${key} for discovery`);
          assert.deepEqual(leaked(r.text, key), [], `${path} leaked ${key} payload to ${label}`);
          assert.ok(card.items.length <= PREVIEW, `${path} ${key} items bounded to preview`);
          assert.equal(card.itemsCount, 4, "public total count preserved");
          assert.equal(card.isLocked, true);
          assert.equal(card.ownedByViewer, false);
          assert.equal(card.name, `col-${key}`);
        }
      }
    });

    test(`J ${label}: collection detail applies the entitlement gate (original vulnerable URLs)`, async () => {
      for (const key of ["prem", "memb"]) {
        const r = await get(`/collections/${col[key]}`, as);
        assert.equal(r.status, 200);
        assert.deepEqual(leaked(r.text, key), []);
        assert.equal(r.json.collection.isLocked, true);
        assert.ok(r.json.collection.items.length <= PREVIEW);
      }
    });

    test(`bundle endpoints for ${label} do not leak the included premium collection items`, async () => {
      for (const path of ["/bundles/explore", `/bundles/public/${ids.creator}`, `/bundles/${bundleId}`]) {
        const r = await get(path, as);
        assert.equal(r.status, 200, path);
        assert.deepEqual(leaked(r.text, "prem"), [], `${path} leaked premium items`);
      }
    });
  }

  test("H pagination / limit / offset cannot be used to page premium items out", async () => {
    for (const q of ["?limit=1", "?limit=1&offset=1", "?limit=100&offset=0", "?limit=1000", "?offset=1"]) {
      for (const path of listEndpoints(q)) {
        const r = await get(path, "nonent");
        assert.equal(r.status, 200, path);
        for (const key of ["prem", "memb"]) assert.deepEqual(leaked(r.text, key), [], `${path}${q}`);
      }
    }
  });

  test("I search / discovery / recommendation endpoints do not carry premium collection items", async () => {
    for (const path of ["/search?q=p24", "/community-search?q=p24", "/recommended", "/collections/wishlist", "/collections/purchased"]) {
      const r = await get(path, "nonent");
      for (const key of ["prem", "memb"]) assert.deepEqual(leaked(r.text, key), [], path);
    }
    const anon = await get("/search?q=p24-prem");
    assert.deepEqual(leaked(anon.text, "prem"), []);
  });

  test("K spoofed client fields cannot manufacture entitlement", async () => {
    const spoof = `ownedByViewer=true&isOwner=true&userId=${ids.buyer}&viewerId=${ids.buyer}&ownerId=${ids.creator}&accessType=public&isLocked=false&grant=direct_purchase&unlock=1`;
    const headers = { "x-user-id": ids.buyer, "x-viewer-id": ids.buyer, "x-forwarded-user": ids.buyer };
    for (const path of [...listEndpoints(`?${spoof}`), `/collections/${col.prem}?${spoof}`, `/bundles/${bundleId}?${spoof}`]) {
      for (const as of [undefined, "nonent"]) {
        const r = await get(path, as, headers);
        assert.deepEqual(leaked(r.text, "prem"), [], `${path} as ${as}`);
      }
    }
    // A forged / wrong-user bearer is just not authenticated: no entitlement either.
    const forged = await fetch(`${base()}/collections/${col.prem}`, { headers: { authorization: "Bearer not.a.jwt" } });
    assert.deepEqual(leaked(await forged.text(), "prem"), []);
  });

  const entitled: Array<[string, string]> = [
    ["C verified purchaser (completed)", "buyer"], ["E creator/owner", "creator"], ["bundle purchaser", "bundler"],
  ];
  for (const [label, as] of entitled) {
    test(`${label}: full premium contents remain available via list + detail`, async () => {
      for (const path of [...listEndpoints(), `/collections/${col.prem}`]) {
        const r = await get(path, as);
        const card = r.json.collection ?? cardOf(r.json, "prem");
        assert.equal(card.items.length, 4, path);
        assert.notEqual(card.isLocked, true, path);
        assert.equal(card.ownedByViewer, true, path);
      }
    });
  }

  test("active membership unlocks membership_only (and only that) collection", async () => {
    const memb = await get(`/collections/${col.memb}`, "member");
    assert.equal(memb.json.collection.items.length, 4);
    const prem = await get(`/collections/${col.prem}`, "member");
    assert.deepEqual(leaked(prem.text, "prem"), []);
    const list = await get("/collections/explore", "member");
    assert.equal(cardOf(list.json, "memb").items.length, 4);
    assert.ok(cardOf(list.json, "prem").items.length <= PREVIEW);
  });

  test("J search withholds the premium payload without hiding it from the people entitled to it", async () => {
    // The other half of the fix. Withholding is easy to get wrong in the generous direction (a buyer can no
    // longer find what they paid for) and that failure is invisible: search simply returns less. So the
    // entitled cases are asserted explicitly, and so is the free collection, whose items are public by the
    // creator's own choice and must never be touched by this.
    const all = (key: string) => slugsOf(key);
    for (const path of ["/search?q=p24", "/community-search?q=p24"]) {
      for (const as of ["buyer", "creator"]) {
        const r = await get(path, as);
        assert.equal(r.status, 200, `${path} as ${as} answered ${r.status}`);
        const found = all("prem").filter((slug) => r.text.includes(slug));
        assert.deepEqual(found, all("prem"), `${path} as ${as}: every item of a collection they can access`);
      }
      // The member can reach the membership collection but not the purchase one.
      const member = await get(path, "member");
      assert.equal(member.status, 200, `${path} as member answered ${member.status}`);
      assert.deepEqual(all("memb").filter((s) => member.text.includes(s)), all("memb"), `${path} as member`);
      assert.deepEqual(leaked(member.text, "prem"), [], `${path} as member must not reach the purchase collection`);
      // Public collection items are public to everyone, signed in or not.
      for (const as of [undefined, "nonent"]) {
        const r = await get(path, as);
        assert.equal(r.status, 200, `${path} as ${as ?? "anon"} answered ${r.status}`);
        assert.deepEqual(all("free").filter((s) => r.text.includes(s)), all("free"), `${path} as ${as}: free stays free`);
      }
      // And the preview really is the storefront preview, not nothing: a non-entitled viewer still sees it.
      const nonent = await get(path, "nonent");
      assert.deepEqual(
        all("prem").filter((s) => nonent.text.includes(s)),
        all("prem").slice(0, PREVIEW),
        `${path}: a non-entitled viewer sees exactly the preview, which also proves this path returns results`,
      );
    }
  });

  test("K every endpoint that reads drink_recipes applies the gate, or provably has nothing to gate", async () => {
    // Search was not the only route reading drink_recipes without going through the boundary -- it was the one a
    // test happened to cover. These are every other such route in the file. The ones that return nothing to gate
    // are asserted too, so that a later change which starts returning recipes from them fails here.
    const premSlug = slugsOf("prem")[PREVIEW];
    const withheldOf = (text: string) => leaked(text, "prem").concat(leaked(text, "memb"));

    // Codex on #1530: /remixes, /most-remixed and /whats-new are all built FROM remixes, and nothing in this
    // fixture was a remix of anything, so asserting they disclose nothing proved nothing. Two shapes are needed:
    // a remix that is itself withheld (its own slug must not appear), and a public remix of a withheld drink (the
    // source's slug must not appear). /most-remixed and the trending sections of /whats-new are keyed ON the
    // source, so a withheld source has no visible form there at all.
    const paidRemix = "p24-k-paid-remix";    // in the premium collection, past its preview
    const publicRemix = "p24-k-public-remix"; // in no collection, remixed from the withheld premium drink
    const seeded = [paidRemix, publicRemix];
    try {
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug)
       VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3)`, [paidRemix, ids.creator, slugsOf("free")[0]]);
    await local.query(
      `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now())`, [col.prem, paidRemix]);
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug)
       VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3)`, [publicRemix, ids.creator, premSlug]);

    for (const as of [undefined, "nonent"]) {
      for (const path of ["/remixes", "/most-remixed", "/recommended", "/whats-new", `/creators/${ids.creator}`]) {
        const r = await get(path, as);
        assert.equal(r.status, 200, `${path} as ${as ?? "anon"} answered ${r.status}: a failed response discloses nothing and proves nothing`);
        assert.deepEqual(withheldOf(r.text), [], `${path} as ${as ?? "anon"}`);
        assert.equal(r.text.includes(paidRemix), false, `${path} as ${as ?? "anon"}: a remix that is itself withheld`);
      }
      // ... and the public remix is still there, so the assertions above are not passing on an empty feed.
      const feed = await get("/remixes", as);
      assert.ok(feed.text.includes(publicRemix), `as ${as ?? "anon"}: the public remix is public and still listed`);

      // Returns the requested drink itself, so a guessable slug was enough to read it. A withheld slug gets the
      // same answer as one that does not exist, which also stops the response confirming it is there.
      const chain = await get(`/remix-chain/${premSlug}`, as);
      assert.equal(chain.status, 404, "a withheld slug is indistinguishable from a missing one");

      // Echoes the slug the caller supplied, which discloses nothing; its items are other people's recipes and
      // are gated. It answers 200 for a slug that does not exist, so answering 404 for a withheld one would
      // itself say the drink is there -- the items are what must be judged, not the route's existence.
      const remixes = await get(`/remixes/${premSlug}`, as);
      assert.equal(remixes.status, 200);
      const named = remixes.json.items.map((entry: any) => entry.slug);
      assert.equal(named.includes(paidRemix), false, "a withheld remix of it is not named");
      assert.ok(named.includes(publicRemix), "a public remix of it is public and is named");
    }

    // The creator still sees their whole storefront, and the buyer still reaches the chain they paid for.
    const own = await get(`/creators/${ids.creator}`, "creator");
    assert.deepEqual(
      slugsOf("prem").filter((slug) => own.text.includes(slug)),
      slugsOf("prem"),
      "ownership is a grant: the creator sees every item of their own collection",
    );
    for (const as of ["creator", "buyer"]) {
      assert.equal((await get(`/remix-chain/${premSlug}`, as)).status, 200, `${as} can open the chain`);
      // The entitled viewer still sees the withheld remix and the drink it came from, in the feeds too.
      const feed = await get("/remixes", as);
      assert.ok(feed.text.includes(paidRemix), `${as} still sees the remix they can reach`);
      assert.ok((await get("/most-remixed", as)).text.includes(premSlug), `${as} still sees the paid drink among the most remixed`);
    }
    } finally {
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = ANY($1)`, [seeded]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = ANY($1)`, [seeded]);
    }
  });

  test("L a drink in more than one collection, and who is allowed to make it public", async () => {
    // Greptile on #1530: every slug in the tests above sat in exactly one collection, so the rule that keeps a
    // drink searchable when one of its collections exposes it was never exercised -- an implementation that
    // withheld a slug the moment ANY collection locked it would have passed. These are the shared cases, and
    // they also pin the ownership condition Codex found missing.
    const premSlug = slugsOf("prem")[PREVIEW];
    // Asserting a slug is ABSENT from a body is only worth something if the body is a real answer: a 500 contains
    // no slugs either. Every case below goes through here, so the status is checked once, for all of them.
    const visible = async (path: string, as: string | undefined, slug: string) => {
      const r = await get(path, as);
      assert.equal(r.status, 200, `${path} as ${as ?? "anon"} answered ${r.status}`);
      return r.text.includes(slug);
    };

    // Starting point: withheld from a non-entitled viewer.
    assert.equal(await visible("/search?q=p24", "nonent", premSlug), false);

    // The creator puts the same drink in their own public collection. That is the creator's own choice, so it
    // is public now -- the whole reason the rule is per slug and not per collection.
    await local.query(
      `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now())`,
      [col.free, premSlug],
    );
    assert.equal(await visible("/search?q=p24", "nonent", premSlug), true, "the creator can publish their own drink");
    await local.query(`DELETE FROM drink_collection_items WHERE collection_id = $1 AND drink_slug = $2`, [col.free, premSlug]);
    assert.equal(await visible("/search?q=p24", "nonent", premSlug), false, "and withdraw it again");

    // Someone else puts it in THEIR public collection. That must change nothing: otherwise anyone who learned a
    // withheld slug could publish another creator's paid item by adding it to a collection of their own.
    const foreign = (await local.query(
      `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
       VALUES ($1, 'foreign-public', 'blurb', true, 'public', false, 0) RETURNING id`,
      [ids.nonent],
    )).rows[0].id;
    await local.query(
      `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now())`,
      [foreign, premSlug],
    );
    for (const as of [undefined, "nonent"]) {
      assert.equal(
        await visible("/search?q=p24", as, premSlug),
        false,
        `a collection owned by someone else cannot publish another creator's paid drink (as ${as ?? "anon"})`,
      );
      assert.equal((await get(`/user/${premSlug}`, as)).status, 404, "nor make the recipe itself readable");
    }
    // And the people entitled to it are still unaffected by any of this.
    for (const as of ["buyer", "creator"]) {
      assert.equal(await visible("/search?q=p24", as, premSlug), true, `${as} still finds it`);
      assert.equal((await get(`/user/${premSlug}`, as)).status, 200, `${as} can still read it`);
    }
    await local.query(`DELETE FROM drink_collections WHERE id = $1`, [foreign]);

    // Inside the preview of a second locked collection the creator owns: visible, because the preview is public
    // by design. Position is added_at then slug, so inserting in the past puts it first.
    await local.query(
      `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now() - interval '1 day')`,
      [col.memb, premSlug],
    );
    assert.equal(await visible("/search?q=p24", "nonent", premSlug), true, "within a preview, so public");
    await local.query(`DELETE FROM drink_collection_items WHERE collection_id = $1 AND drink_slug = $2`, [col.memb, premSlug]);

    // A grant to only one of two locked collections is enough.
    await local.query(
      `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now())`,
      [col.memb, premSlug],
    );
    assert.equal(await visible("/search?q=p24", "nonent", premSlug), false, "locked in both, no grant to either");
    assert.equal(await visible("/search?q=p24", "buyer", premSlug), true, "a grant to one of the two is enough");
    await local.query(`DELETE FROM drink_collection_items WHERE collection_id = $1 AND drink_slug = $2`, [col.memb, premSlug]);
  });

  test("N the attacker-owned-collection paths Codex named, each one tried", async () => {
    // Codex re-raised three claims against the current head. Rather than argue they were already fixed, each is
    // exercised here, so whichever is true fails and whichever is not stays covered.
    const premSlug = slugsOf("prem")[PREVIEW];
    const mine = async (accessType: string, isPublic: boolean) => (await local.query(
      `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
       VALUES ($1, $2, 'blurb', $3, $4, $5, 0) RETURNING id`,
      [ids.nonent, `attacker-${accessType}-${isPublic}`, isPublic, accessType, accessType !== "public"],
    )).rows[0].id;

    for (const [accessType, isPublic] of [["public", true], ["premium_purchase", true], ["membership_only", true], ["public", false]] as const) {
      const id = await mine(accessType, isPublic);
      // The attacker also puts a recipe of their own in, which is what qualified their collection before.
      await local.query(`INSERT INTO drink_recipes (id, slug, name, category, user_id) VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2) ON CONFLICT DO NOTHING`, [`attacker-own-${accessType}-${isPublic}`, ids.nonent]);
      await local.query(`INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now()), ($1, $3, now() + interval '1 second')`, [id, `attacker-own-${accessType}-${isPublic}`, premSlug]);

      const where = `${accessType}/is_public=${isPublic}`;
      // Not for the world, and not for the attacker either -- the owner_id exemption must not reach another
      // creator's item just because the attacker owns the collection it was added to.
      for (const as of [undefined, "nonent"]) {
        assert.equal(
          (await get("/search?q=p24", as)).text.includes(premSlug),
          false,
          `an attacker's ${where} collection must not publish another creator's paid drink (as ${as ?? "anon"})`,
        );
        assert.equal((await get(`/user/${premSlug}`, as)).status, 404, `nor make it readable (${where}, as ${as ?? "anon"})`);
        const storefront = await get(`/creators/${ids.creator}`, as);
        assert.equal(storefront.text.includes(premSlug), false, `nor enumerable on the creator storefront (${where})`);
      }
      // The people entitled to it are unaffected throughout.
      for (const as of ["buyer", "creator"]) {
        assert.equal((await get("/search?q=p24", as)).text.includes(premSlug), true, `${as} still finds it (${where})`);
        assert.equal((await get(`/user/${premSlug}`, as)).status, 200, `${as} can still read it (${where})`);
      }
      await local.query(`DELETE FROM drink_collections WHERE id = $1`, [id]);
    }
  });

  test("M the four review findings on the first pass of this gate", async () => {
    // Each of these passed the suite as it stood, which is the point: the gate was right about the case the
    // tests covered and wrong about four cases they did not reach. Every one is asserted from both sides --
    // the withheld thing stays withheld, and the public or entitled thing stays available.
    const premSlug = slugsOf("prem")[PREVIEW];
    const withheldOf = (text: string) => leaked(text, "prem").concat(leaked(text, "memb"));
    const recipe = (slug: string, owner: string, remixedFrom?: string) => local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug)
       VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3)`, [slug, ids[owner], remixedFrom ?? null]);
    const item = (collectionId: string, slug: string, addedAt = "now()") => local.query(
      `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, ${addedAt})`, [collectionId, slug]);
    const added = ["p24-stranger-1", "p24-prem-remix-1", "p24-public-remix-1"];

    try {
    // 1. A collection is qualified to speak for an item only about THAT item. Qualifying it by one of its items
    //    let it vote on every other item in it, so a stranger could carry a paid slug out of its collection by
    //    adding it to a public collection of their own alongside a recipe they really do own.
    const theirOwn = "p24-stranger-1";
    await recipe(theirOwn, "nonent");
    const theirs = (await local.query(
      `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
       VALUES ($1, 'stranger-public', 'blurb', true, 'public', false, 0) RETURNING id`, [ids.nonent])).rows[0].id;
    await item(theirs, theirOwn);
    await item(theirs, premSlug);
    for (const as of [undefined, "nonent"]) {
      const r = await get("/search?q=p24", as);
      assert.equal(r.status, 200, `as ${as ?? "anon"}: /search answered ${r.status}`);
      assert.ok(r.text.includes(theirOwn), `as ${as ?? "anon"}: their own recipe is public and still found`);
      assert.deepEqual(withheldOf(r.text), [], `as ${as ?? "anon"}: and does not carry the paid slug out with it`);
      assert.equal((await get(`/user/${premSlug}`, as)).status, 404, "nor make the recipe itself readable");
    }
    await local.query(`DELETE FROM drink_collections WHERE id = $1`, [theirs]);
    await local.query(`DELETE FROM drink_recipes WHERE slug = $1`, [theirOwn]);

    // 2. /remixes/:slug decides access from req.user, so without optionalAuth a buyer's own cookie was invisible
    //    and the remixes they paid for silently disappeared.
    const paidRemix = "p24-prem-remix-1";
    await recipe(paidRemix, "creator", premSlug);
    await item(col.prem, paidRemix);
    assert.deepEqual((await get(`/remixes/${premSlug}`)).json.items, [], "anonymous: no remix of a withheld drink is named");
    for (const as of ["buyer", "creator"]) {
      const r = await get(`/remixes/${premSlug}`, as);
      assert.deepEqual(r.json.items.map((entry: any) => entry.slug), [paidRemix], `${as} still sees the remix they can reach`);
    }

    // 3. Removing the withheld NODES from a lineage left the withheld SLUG in the surviving nodes' parent
    //    references -- and the slug is the whole secret, because it is what the recipe route takes.
    const publicRemix = "p24-public-remix-1";
    await recipe(publicRemix, "creator", premSlug);
    for (const as of [undefined, "nonent"]) {
      const r = await get(`/remix-chain/${publicRemix}`, as);
      assert.equal(r.status, 200, "the public remix is still readable in its own right");
      assert.deepEqual(withheldOf(r.text), [], `as ${as ?? "anon"}: its lineage never names the withheld drink`);
      assert.equal(r.json.current.remixedFromSlug, null, "the reference is cleared, not just the node removed");
      assert.equal(r.json.parent, null);
    }
    const asCreator = await get(`/remix-chain/${publicRemix}`, "creator");
    assert.equal(asCreator.json.current.remixedFromSlug, premSlug, "the creator still sees the whole lineage");
    assert.equal(asCreator.json.parent?.slug, premSlug);

    // 4. Paging first and filtering after made the FIRST page of a storefront empty whenever the newest items
    //    were the paid ones -- and the storefront asks for no other page.
    await local.query(`UPDATE drink_recipes SET created_at = now() - interval '10 days' WHERE slug LIKE 'p24-%'`);
    await local.query(`UPDATE drink_recipes SET created_at = now() WHERE slug = ANY($1)`,
      [[...slugsOf("prem").slice(PREVIEW), ...slugsOf("memb").slice(PREVIEW), paidRemix]]);
    for (const as of [undefined, "nonent"]) {
      const page = await get(`/creators/${ids.creator}?limit=2`, as);
      assert.equal(page.status, 200);
      assert.equal((page.json.recentItems ?? []).length, 2, `as ${as ?? "anon"}: a first page of all-withheld newest must not come back empty`);
      assert.deepEqual(withheldOf(page.text), []);
    }
    const newest = [...slugsOf("prem").slice(PREVIEW), ...slugsOf("memb").slice(PREVIEW), paidRemix];
    const creatorPage = await get(`/creators/${ids.creator}?limit=2`, "creator");
    const creatorSlugs = (creatorPage.json.recentItems ?? []).map((entry: any) => entry.slug);
    assert.equal(creatorSlugs.length, 2);
    assert.deepEqual(
      creatorSlugs.filter((slug: string) => !newest.includes(slug)),
      [],
      "the creator's own first page is still their newest, withheld or not",
    );
    } finally {
      // Leave the fixture as the tests after this one expect it, even when an assertion above failed.
      await local.query(`DELETE FROM drink_collections WHERE name = 'stranger-public'`);
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = ANY($1)`, [added]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = ANY($1)`, [added]);
      await local.query(`UPDATE drink_recipes SET created_at = now() WHERE slug LIKE 'p24-%'`);
    }
  });

  test("N the second review round: a collection nobody can open, and a remix that pointed at a paid original", async () => {
    const premSlug = slugsOf("prem")[PREVIEW];
    const withheldOf = (text: string) => leaked(text, "prem").concat(leaked(text, "memb"));
    const added = ["p24-remix-of-paid-1"];

    try {
      // 1. is_public was not consulted. A creator's PRIVATE collection whose access_type is 'public' -- the
      //    working "everything I have made" list -- was voting its items public for anonymous viewers, including
      //    the ones the creator sells in a locked collection. Nobody can open that collection, so it may not
      //    publish anything.
      const privatePublicAccess = (await local.query(
        `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
         VALUES ($1, 'private-but-access-public', 'blurb', false, 'public', false, 0) RETURNING id`, [ids.creator])).rows[0].id;
      await local.query(
        `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now())`, [privatePublicAccess, premSlug]);
      for (const as of [undefined, "nonent"]) {
        const r = await get("/search?q=p24", as);
        assert.equal(r.status, 200, `as ${as ?? "anon"}: /search answered ${r.status}`);
        assert.deepEqual(withheldOf(r.text), [], `as ${as ?? "anon"}: a collection they cannot open publishes nothing`);
        assert.equal((await get(`/user/${premSlug}`, as)).status, 404);
      }
      // the creator can open it, so for them it is reachable and unlocked, exactly as before
      assert.ok((await get("/search?q=p24", "creator")).text.includes(premSlug), "the creator still finds their own");
      assert.ok((await get("/search?q=p24", "buyer")).text.includes(premSlug), "and so does the buyer");
      // making that same collection public is the creator's own choice, and then it does publish
      await local.query(`UPDATE drink_collections SET is_public = true WHERE id = $1`, [privatePublicAccess]);
      assert.ok((await get("/search?q=p24", "nonent")).text.includes(premSlug), "published once the creator makes the collection public");
      await local.query(`DELETE FROM drink_collections WHERE id = $1`, [privatePublicAccess]);

      // 2. A remix result carries the slug it was remixed FROM, and only the remix's own slug was judged. A buyer
      //    publishing their remix of a paid drink outside any locked collection published the original with it.
      await local.query(
        `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug)
         VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3)`, ["p24-remix-of-paid-1", ids.buyer, premSlug]);
      for (const as of [undefined, "nonent"]) {
        const r = await get("/community-search?q=p24", as);
        assert.equal(r.status, 200);
        assert.ok(r.text.includes("p24-remix-of-paid-1"), `as ${as ?? "anon"}: the remix itself is public and still listed`);
        assert.deepEqual(withheldOf(r.text), [], `as ${as ?? "anon"}: without naming the drink it was remixed from`);
        const remix = (r.json.results?.remixes ?? []).find((entry: any) => entry.slug === "p24-remix-of-paid-1");
        assert.ok(remix, "listed as a remix");
        assert.equal(remix.remixedFromSlug, null, "the reference is cleared, not the row dropped");
      }
      for (const as of ["buyer", "creator"]) {
        const r = await get("/community-search?q=p24", as);
        const remix = (r.json.results?.remixes ?? []).find((entry: any) => entry.slug === "p24-remix-of-paid-1");
        assert.equal(remix?.remixedFromSlug, premSlug, `${as} sees the real lineage`);
      }
    } finally {
      await local.query(`DELETE FROM drink_collections WHERE name = 'private-but-access-public'`);
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = ANY($1)`, [added]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = ANY($1)`, [added]);
    }
  });

  test("O a page of withheld newest matches does not swallow the public ones behind it", async () => {
    // The gate runs in JS, after the database has applied the route's LIMIT. With enough withheld items at the
    // top of the ordering, the page came back empty while public matches sat just past it -- and none of these
    // routes paginates, so there was no way to ask for them. Both routes here order by created_at desc and take
    // 24, so filling that page with withheld rows is deterministic; /search uses the same constant but has no
    // ORDER BY, so there is no page to pin.
    const BULK = 30;
    const bulk = Array.from({ length: BULK }, (_, i) => `p24-bulk-${String(i).padStart(2, "0")}`);
    try {
      for (const slug of bulk) {
        await local.query(
          `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug, created_at)
           VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3, now())`, [slug, ids.creator, slugsOf("free")[0]]);
        await local.query(
          `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now())`, [col.prem, slug]);
      }
      // Everything that was already here is older, so the whole first page is the withheld bulk.
      await local.query(`UPDATE drink_recipes SET created_at = now() - interval '10 days' WHERE slug LIKE 'p24-%' AND slug NOT LIKE 'p24-bulk-%'`);

      for (const as of [undefined, "nonent"]) {
        const community = await get("/community-search?q=p24", as);
        assert.equal(community.status, 200);
        assert.deepEqual(leaked(community.text, "prem").concat(leaked(community.text, "memb")), [], `as ${as ?? "anon"}: still withheld`);
        for (const slug of bulk) assert.equal(community.text.includes(slug), false, `${slug} is past the preview of a locked collection`);
        const drinks = (community.json.results?.drinks ?? []).map((entry: any) => entry.slug);
        assert.ok(drinks.length > 0, `as ${as ?? "anon"}: the public matches behind the withheld page are still returned`);
        assert.ok(slugsOf("free").some((slug) => drinks.includes(slug)), "and they are the free collection's items");

        // /remixes/:slug: every bulk recipe is a remix of the free collection's first drink, and all are withheld.
        const remixes = await get(`/remixes/${slugsOf("free")[0]}`, as);
        assert.equal(remixes.status, 200);
        assert.deepEqual(remixes.json.items.map((entry: any) => entry.slug), [], `as ${as ?? "anon"}: withheld remixes are not named`);
      }
      // The creator is entitled to all of them, so for them the page is the bulk, and nothing is lost either way.
      const asCreator = await get(`/remixes/${slugsOf("free")[0]}`, "creator");
      assert.equal(asCreator.json.items.length, 24, "the creator's own page is full");
    } finally {
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = ANY($1)`, [bulk]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = ANY($1)`, [bulk]);
      await local.query(`UPDATE drink_recipes SET created_at = now() WHERE slug LIKE 'p24-%'`);
    }
  });

  test("Q a private premium collection inside a public bundle: the gate must not be stricter than the boundary", async () => {
    // Codex on #1530: the new is_public reachability term made the gate disagree with the boundary for one
    // collection shape. POST /bundles/:id/items accepts any premium_purchase collection of yours, public or not,
    // and resolveBundleWithCollections hands every included collection to resolveCollectionWithItems with no
    // is_public filter -- so the public bundle page already shows that collection's two preview recipes to
    // anonymous visitors. The gate was withholding those same two slugs, which does not hide anything (the
    // bundle names them) and leaves the page showing two links that 404. Reachability, not unlocking: the items
    // behind the preview stay withheld.
    const slugs = [1, 2, 3, 4].map((n) => `p24-bund-${n}`);
    let privateCol = "";
    let publicBundle = "";
    try {
      privateCol = (await local.query(
        `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
         VALUES ($1, 'p24-bundled-private', 'blurb', false, 'premium_purchase', true, 700) RETURNING id`, [ids.creator])).rows[0].id;
      for (const [i, slug] of slugs.entries()) {
        await local.query(
          `INSERT INTO drink_recipes (id, slug, name, category, user_id) VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2)`, [slug, ids.creator]);
        await local.query(
          `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now() - interval '1 hour' + ($3 || ' minutes')::interval)`,
          [privateCol, slug, String(i)]);
      }
      publicBundle = (await local.query(
        `INSERT INTO drink_bundles (user_id, name, slug, is_public, is_premium, price_cents)
         VALUES ($1, 'p24-public-bundle', 'p24-public-bundle', true, true, 1200) RETURNING id`, [ids.creator])).rows[0].id;
      await local.query(`INSERT INTO drink_bundle_items (bundle_id, collection_id, sort_order) VALUES ($1, $2, 0)`, [publicBundle, privateCol]);

      const preview = slugs.slice(0, PREVIEW);
      const behind = slugs.slice(PREVIEW);
      for (const as of [undefined, "nonent"]) {
        // What the boundary itself says, through the bundle the creator chose to make public.
        const bundle = await get(`/bundles/${publicBundle}`, as);
        assert.equal(bundle.status, 200, `as ${as ?? "anon"}: the public bundle is readable`);
        for (const slug of preview) assert.ok(bundle.text.includes(slug), `as ${as ?? "anon"}: the bundle page names ${slug}`);
        for (const slug of behind) assert.equal(bundle.text.includes(slug), false, `as ${as ?? "anon"}: and not ${slug}`);

        // The gate has to agree with it, or those two links are dead.
        for (const slug of preview) {
          assert.equal((await get(`/user/${slug}`, as)).status, 200, `as ${as ?? "anon"}: ${slug} is a link the bundle page shows`);
        }
        for (const slug of behind) {
          assert.equal((await get(`/user/${slug}`, as)).status, 404, `as ${as ?? "anon"}: ${slug} is the payload`);
        }
        const search = await get("/search?q=p24-bund", as);
        assert.equal(search.status, 200);
        for (const slug of behind) assert.equal(search.text.includes(slug), false, `as ${as ?? "anon"}: ${slug} is not searchable`);
      }
      // Take the bundle out of public view and the collection is unreachable again, preview included.
      await local.query(`UPDATE drink_bundles SET is_public = false WHERE id = $1`, [publicBundle]);
      for (const slug of slugs) {
        assert.equal((await get(`/user/${slug}`)).status, 404, `${slug}: nothing public reaches this collection any more`);
      }
      // The creator never lost any of it.
      for (const slug of slugs) {
        assert.equal((await get(`/user/${slug}`, "creator")).status, 200, `${slug}: still the creator's own`);
      }
    } finally {
      if (publicBundle) await local.query(`DELETE FROM drink_bundles WHERE id = $1`, [publicBundle]);
      if (privateCol) await local.query(`DELETE FROM drink_collections WHERE id = $1`, [privateCol]);
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = ANY($1)`, [slugs]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = ANY($1)`, [slugs]);
    }
  });

  test("P the remix discovery feed pages the same way, and it is the page nobody can scroll past", async () => {
    // The fourth instance of the same shape, and the one that was missed when the other three were fixed: this
    // feed took its LIMIT from the database and then gated, so thirty withheld remixes at the top of either
    // ordering returned nothing at all. It is the worst place for that, because the client asks for the first
    // page and renders no next -- there is no second request that would eventually reach the public rows.
    const BULK = 30;
    const bulk = Array.from({ length: BULK }, (_, i) => `p24-feed-${String(i).padStart(2, "0")}`);
    const source = slugsOf("free")[0];
    const publicRemix = "p24-feed-public";
    try {
      // One remix that belongs to nobody's collection, so it is public on its own terms, and older than the rest.
      await local.query(
        `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug, created_at)
         VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3, now() - interval '1 day')`,
        [publicRemix, ids.nonent, source]);
      // Thirty newer remixes, every one of them past the preview of the premium collection.
      for (const slug of bulk) {
        await local.query(
          `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug, created_at)
           VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3, now())`, [slug, ids.creator, source]);
        await local.query(
          `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now())`, [col.prem, slug]);
      }

      for (const sort of ["recent", "popular"]) {
        for (const as of [undefined, "nonent"]) {
          const feed = await get(`/remixes?sort=${sort}&limit=${BULK}`, as);
          assert.equal(feed.status, 200, `${sort} as ${as ?? "anon"}: a real answer, not a 500 with no slugs in it`);
          const slugs = (feed.json.items ?? []).map((entry: any) => entry.slug);
          for (const slug of bulk) assert.equal(slugs.includes(slug), false, `${sort} as ${as ?? "anon"}: ${slug} is still withheld`);
          assert.ok(slugs.includes(publicRemix), `${sort} as ${as ?? "anon"}: the public remix behind the withheld page is still returned`);
        }
        // The creator is entitled to all thirty, so the fix must not cost them their own full page either.
        const asCreator = await get(`/remixes?sort=${sort}&limit=${BULK}`, "creator");
        const creatorSlugs = (asCreator.json.items ?? []).map((entry: any) => entry.slug);
        assert.equal(creatorSlugs.length, BULK, `${sort}: the creator's page is full, and no wider than asked for`);
        assert.equal(creatorSlugs.filter((slug: string) => !bulk.includes(slug)).length, 0, `${sort}: and it is their own newest thirty`);
      }
    } finally {
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = ANY($1)`, [bulk]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = ANY($1) OR slug = $2`, [bulk, publicRemix]);
    }
  });

  test("O a drink you are not allowed to see cannot be filed into a collection of your own", async () => {
    const premSlug = slugsOf("prem")[PREVIEW];
    const freeSlug = slugsOf("free")[PREVIEW];
    const mineId = (await local.query(
      `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
       VALUES ($1, 'nonent-own', 'blurb', true, 'public', false, 0) RETURNING id`,
      [ids.nonent],
    )).rows[0].id;
    const add = (slug: string, as: string) => post(`/collections/${mineId}/items`, as, { drinkSlug: slug });

    const refused = await add(premSlug, "nonent");
    assert.equal(refused.status, 403, `a paid item they have no grant for: ${refused.text.slice(0, 200)}`);
    assert.deepEqual(
      (await local.query(`SELECT drink_slug FROM drink_collection_items WHERE collection_id = $1`, [mineId])).rows,
      [],
      "and nothing was written",
    );

    // Everything they may legitimately see still files normally: a public collection's item, and -- once they
    // have bought it -- the paid one too.
    assert.equal((await add(freeSlug, "nonent")).status, 201, "a public drink files normally");
    await grant("nonent", "prem");
    assert.equal((await add(premSlug, "nonent")).status, 201, "and the paid one does once bought");
    await local.query(`DELETE FROM drink_collection_purchases WHERE user_id = $1 AND collection_id = $2`, [ids.nonent, col.prem]);
    await local.query(`DELETE FROM drink_collections WHERE id = $1`, [mineId]);
  });

  test("P the remix feed still fills a page when the newest remixes are all withheld", async () => {
    // Codex on #1530: overfetching a wider window made an empty page less likely, not impossible -- with enough
    // withheld rows at the top, a wider window is still all withheld. This seeds exactly that: more withheld
    // remixes than the first block holds, with public ones behind them, and asks for a small page.
    const seeded: string[] = [];
    const makeRemix = async (slug: string, owner: string, source: string) => {
      await local.query(
        `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug, created_at)
         VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3, now() + ($4 || ' seconds')::interval)`,
        [slug, ids[owner], source, String(seeded.length)],
      );
      seeded.push(slug);
    };
    // Public remixes first (older), then a block of withheld ones on top of them.
    for (let i = 0; i < 3; i += 1) await makeRemix(`p24-feed-public-${i}`, "creator", slugsOf("free")[0]);
    const hidden: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const slug = `p24-feed-paid-${i}`;
      await makeRemix(slug, "creator", slugsOf("free")[0]);
      await local.query(
        `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now() + ($3 || ' seconds')::interval)`,
        [col.prem, slug, String(100 + i)],
      );
      hidden.push(slug);
    }

    const feed = await get("/remixes?sort=recent&limit=2", "nonent");
    assert.equal(feed.status, 200, feed.text.slice(0, 200));
    const returned: string[] = (feed.json?.items ?? []).map((item: any) => item.slug);
    assert.deepEqual(returned.filter((slug) => hidden.includes(slug)), [], "no withheld remix is named");
    assert.equal(returned.length, 2, `the page is filled from behind the withheld rows, got ${JSON.stringify(returned)}`);

    // The creator, who may see all of them, gets their own newest first.
    const owner = await get("/remixes?sort=recent&limit=2", "creator");
    assert.equal((owner.json?.items ?? []).length, 2);

    for (const slug of seeded) {
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = $1`, [slug]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = $1`, [slug]);
    }
  });

  test("R the three non-paginated routes scan past more than one block of withheld rows", async () => {
    // Codex on #1530, second pass: a bounded multiple only moves the cliff. /search, /community-search and
    // /remixes/:slug read no limit or offset from the request at all -- /search and /community-search take only
    // q, /remixes/:slug only the slug -- so a short page is the whole answer and no client can ask for more.
    // Raising the multiple cannot fix that; with one block's worth of withheld rows on top, a single widened
    // window is still entirely withheld. All three scan now, so this seeds more withheld rows than one block
    // holds (the largest block here is 24 * 5 = 120) and asserts the public match behind them still comes back.
    const BULK = 130;
    const bulk = Array.from({ length: BULK }, (_, i) => `p24-scan-w${String(i).padStart(3, "0")}`);
    const publicSlug = "p24-scan-public";
    const source = slugsOf("free")[0];
    try {
      // The one public match, older than every withheld row, so it sorts behind all of them in all three routes.
      await local.query(
        `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug, created_at)
         VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3, now() - interval '1 day')`,
        [publicSlug, ids.nonent, source]);
      // And the wall of withheld ones in front of it: newer, and all past the preview of a locked collection.
      await local.query(
        `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug, created_at)
         SELECT gen_random_uuid(), s, s, 'cocktails', $2, $3, now() FROM unnest($1::text[]) AS s`,
        [bulk, ids.creator, source]);
      await local.query(
        `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at)
         SELECT $1, s, now() FROM unnest($2::text[]) AS s`, [col.prem, bulk]);

      const withheldNamed = (text: string) => bulk.filter((slug) => text.includes(slug));
      for (const as of [undefined, "nonent"]) {
        const who = as ?? "anon";

        const search = await get("/search?q=p24-scan", as);
        assert.equal(search.status, 200, `${who}: /search answered ${search.status}`);
        assert.deepEqual(withheldNamed(search.text), [], `${who}: /search names no withheld row`);
        assert.ok(search.text.includes(publicSlug), `${who}: /search still reaches the public match behind them`);

        const community = await get("/community-search?q=p24-scan", as);
        assert.equal(community.status, 200, `${who}: /community-search answered ${community.status}`);
        assert.deepEqual(withheldNamed(community.text), [], `${who}: /community-search names no withheld row`);
        assert.ok(community.text.includes(publicSlug), `${who}: /community-search still reaches it`);

        const remixes = await get(`/remixes/${source}`, as);
        assert.equal(remixes.status, 200, `${who}: /remixes/:slug answered ${remixes.status}`);
        const remixSlugs = (remixes.json.items ?? []).map((entry: any) => entry.slug);
        assert.deepEqual(remixSlugs.filter((slug: string) => bulk.includes(slug)), [], `${who}: /remixes/:slug names no withheld row`);
        assert.ok(remixSlugs.includes(publicSlug), `${who}: /remixes/:slug still reaches it`);
      }

      // The creator is entitled to all 130, so the scan must not cost them a full page either.
      const asCreatorSearch = await get("/search?q=p24-scan", "creator");
      assert.equal((asCreatorSearch.json.items ?? []).filter((item: any) => bulk.includes(item.slug)).length, 20,
        "the creator's /search page is full of their own");
      const asCreatorRemixes = await get(`/remixes/${source}`, "creator");
      assert.equal((asCreatorRemixes.json.items ?? []).length, 24, "and their /remixes/:slug page is full");
    } finally {
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = ANY($1)`, [bulk]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = ANY($1) OR slug = $2`, [bulk, publicSlug]);
    }
  });

  test("F explicitly free/public collections keep their full item list for everyone", async () => {
    for (const as of [undefined, "nonent"]) {
      for (const path of [...listEndpoints(), `/collections/${col.free}`]) {
        const r = await get(path, as);
        const card = r.json.collection ?? cardOf(r.json, "free");
        assert.equal(card.items.length, 4, path);
        assert.notEqual(card.isLocked, true);
      }
    }
  });

  test("D/G entitlement is decided by the canonical access model, not by a stale or non-completed row", async () => {
    // Re-granting the refunded user as completed restores access (same model, no second system).
    await local.query(`UPDATE drink_collection_purchases SET status = 'completed' WHERE user_id = $1`, [ids.refunded]);
    const r = await get(`/collections/${col.prem}`, "refunded");
    assert.equal(r.json.collection.items.length, 4);
    await local.query(`UPDATE drink_collection_purchases SET status = 'refunded' WHERE user_id = $1`, [ids.refunded]);
    const again = await get(`/collections/${col.prem}`, "refunded");
    assert.deepEqual(leaked(again.text, "prem"), []);
  });

  test("preview is deterministic (oldest items first) and carries only public item metadata", async () => {
    const r = await get(`/collections/${col.prem}`, "nonent");
    assert.deepEqual(r.json.collection.items.map((i: any) => i.drinkSlug), slugsOf("prem").slice(0, PREVIEW));
    assert.equal(r.json.collection.previewLimit, PREVIEW);
  });

  // ---- challenge submissions: the write path #1530 did not audit, and the read path behind it -------------
  //
  // The record's "known and not yet done" said POST /collections/:id/items was fixed in #1530 and NO OTHER
  // write path had been audited for the same shape. This is that audit, and it found the shape twice over in
  // one feature -- once as the same ungated write, and once as an UNGATED READ, which is worse and is a
  // done-condition 4 failure rather than a tidiness one.
  //
  //   POST /challenges/:slug/join      takes drinkSlug from the body, resolves it with no viewer, inserts it
  //   GET  /challenges/:slug/submissions   has NO auth middleware at all and hydrates name, image, route,
  //                                        category and subcategory for every submitted slug, no viewer
  //
  // So one member submitting a withheld premium slug published that drink to every anonymous caller.
  const CHALLENGE_SLUG = "p24-challenge";
  const challengeSubmission = async (userKey: string, slug: string) =>
    local.query(
      `INSERT INTO drink_challenge_submissions (challenge_id, user_id, drink_slug)
       SELECT id, $2, $3 FROM drink_challenges WHERE slug = $1`,
      [CHALLENGE_SLUG, ids[userKey], slug],
    );

  test.before(async () => {
    // No ON CONFLICT: the DDL helper builds these tables from the Drizzle columns and does not carry the
    // unique indexes, so inferring a conflict target here fails with 42P10.
    await local.query(
      `INSERT INTO drink_challenges (slug, title, description, starts_at, ends_at, is_active)
       SELECT $1, 'c', 'c', now() - interval '1 day', now() + interval '30 days', true
       WHERE NOT EXISTS (SELECT 1 FROM drink_challenges WHERE slug = $1)`,
      [CHALLENGE_SLUG],
    );
  });

  test("P1 challenge submissions do not publish a withheld premium drink to an anonymous caller", async () => {
    // Seeded directly, not through the join route, so this tests the READ gate on its own: the row could also
    // have been written before the write gate existed, or by the creator themselves.
    const withheld = slugsOf("prem")[2];
    await challengeSubmission("creator", withheld);
    try {
      for (const [label, as] of nonEntitled) {
        const r = await get(`/challenges/${CHALLENGE_SLUG}/submissions`, as);
        assert.equal(r.status, 200, `${label}: ${r.text}`);
        assert.ok(!r.text.includes(withheld), `${label}: submissions leaked the withheld premium drink`);
      }
    } finally {
      await local.query(`DELETE FROM drink_challenge_submissions WHERE drink_slug = $1`, [withheld]);
    }
  });

  test("P1 and an entitled viewer still sees the same submission", async () => {
    // The other half, which matters as much: a gate that hides it from the buyer and the creator too is not a
    // gate, it is a broken feature.
    //
    // Entitlement is per collection and the pairing is the point -- `member` holds an active membership to the
    // creator, which entitles them to the MEMBERSHIP_ONLY collection and not to the premium-purchase one. The
    // first version of this test asked `member` about a `prem` slug and failed, correctly, on the code being
    // right: a fixture that confuses the two routes would have asserted the gate away.
    for (const [colKey, entitled] of [["prem", ["buyer", "bundler", "creator"]], ["memb", ["member", "creator"]]] as const) {
      const withheld = slugsOf(colKey)[2];
      await challengeSubmission("creator", withheld);
      try {
        // Non-entitled first, so this test also fails if the gate stops working for the collection type it covers.
        const anon = await get(`/challenges/${CHALLENGE_SLUG}/submissions`);
        // The anonymous answer must be a real answer: an error page names no slug either, so absence alone passed on a 500.
        assert.equal(anon.status, 200, `${colKey}: anonymous caller: ${anon.text}`);
        assert.ok(!anon.text.includes(withheld), `${colKey}: withheld from an anonymous caller`);
        for (const as of entitled) {
          const r = await get(`/challenges/${CHALLENGE_SLUG}/submissions`, as);
          assert.equal(r.status, 200, `${as}: ${r.text}`);
          assert.ok(r.text.includes(withheld), `${as} is entitled to ${colKey} and must still see the submission`);
        }
      } finally {
        await local.query(`DELETE FROM drink_challenge_submissions WHERE drink_slug = $1`, [withheld]);
      }
    }
  });

  test("P2 joining a challenge with a drink the viewer may not see is refused", async () => {
    // Exactly the #1530 shape: ownership of the destination was checked (the challenge being active) and
    // entitlement to the drink being filed under your name was not.
    const withheld = slugsOf("prem")[3];
    const r = await post(`/challenges/${CHALLENGE_SLUG}/join`, "nonent", { drinkSlug: withheld });
    try {
      assert.equal(r.status, 403, `expected a refusal, got ${r.status}: ${r.text}`);
      assert.match(r.text, /DRINK_NOT_AVAILABLE_TO_VIEWER/);
      const rows = await local.query(`SELECT 1 FROM drink_challenge_submissions WHERE drink_slug = $1`, [withheld]);
      assert.equal(rows.rowCount, 0, "and nothing was written");
    } finally {
      // Cleaned up even on failure: without this, the ungated route's own insert survives into the next test
      // and makes IT fail too, which is how one defect reads as two.
      await local.query(`DELETE FROM drink_challenge_submissions WHERE drink_slug = $1`, [withheld]);
    }
  });

  test("P2 joining with a drink the viewer IS entitled to still works", async () => {
    const entitled = slugsOf("prem")[3];
    const r = await post(`/challenges/${CHALLENGE_SLUG}/join`, "buyer", { drinkSlug: entitled });
    try {
      assert.equal(r.status, 201, `a buyer may submit what they bought: ${r.text}`);
      const rows = await local.query(
        `SELECT 1 FROM drink_challenge_submissions WHERE drink_slug = $1 AND user_id = $2`, [entitled, ids.buyer]);
      assert.equal(rows.rowCount, 1, "the buyer's own row is there");
    } finally {
      await local.query(`DELETE FROM drink_challenge_submissions WHERE drink_slug = $1`, [entitled]);
    }
  });

  test("P2 and a free, public drink is still submittable by anyone", async () => {
    const free = slugsOf("free")[0];
    const r = await post(`/challenges/${CHALLENGE_SLUG}/join`, "nonent", { drinkSlug: free });
    try {
      assert.equal(r.status, 201, `a public drink must stay submittable: ${r.text}`);
    } finally {
      await local.query(`DELETE FROM drink_challenge_submissions WHERE drink_slug = $1`, [free]);
    }
  });

  // ---- Codex on #1546: drink_events is a FOURTH table, and three public leaderboards read it -------------
  //
  // The three-table claim in this PR was wrong. `POST /events` stores a caller-supplied slug in
  // `drink_events.slug` after checking only that the recipe exists, and /trending, /trending/by-category and
  // /recommended all GROUP BY that column with no restriction on which slugs they will accept, hydrating each
  // through the viewer-independent `resolveDrinkDetailsBySlug`. So posting view events for a withheld premium
  // slug put its name, image and route on a public leaderboard. Codex named the first two; /recommended has
  // the same shape and was found while fixing them.
  const eventRow = async (slug: string, eventType = "view", count = 1) => {
    for (let i = 0; i < count; i += 1) {
      await local.query(
        `INSERT INTO drink_events (slug, event_type, created_at) VALUES ($1, $2, now() - interval '1 hour')`,
        [slug, eventType],
      );
    }
  };

  test("P1 Codex: the trending leaderboards do not publish a withheld premium drink", async () => {
    // Seeded directly, so the READ gate is tested on its own -- these rows could predate the write gate.
    const withheld = slugsOf("prem")[2];
    // Enough events to be ranked above the rest of the fixture's traffic, so a pass cannot come from the slug
    // simply not making the top ten.
    await eventRow(withheld, "view", 25);
    await eventRow(withheld, "remix", 5);
    try {
      for (const [label, as] of nonEntitled) {
        for (const path of ["/trending", "/trending/by-category?sourceCategoryRoute=/drinks/cocktails", "/recommended"]) {
          const r = await get(path, as);
          assert.equal(r.status, 200, `${label} ${path}: ${r.text}`);
          assert.ok(!r.text.includes(withheld), `${label}: ${path} leaked the withheld premium drink`);
        }
      }
      // And the other direction, or the gate could be hiding it from everyone.
      const buyer = await get("/trending", "buyer");
      assert.ok(buyer.text.includes(withheld), "a buyer is entitled and must still see it ranked");
    } finally {
      await local.query(`DELETE FROM follows WHERE follower_id = $1`, [ids.nonent]);
      await local.query(`DELETE FROM drink_events WHERE slug = $1`, [withheld]);
    }
  });

  test("P1 Codex: POST /events refuses to log activity against a drink the caller may not see", async () => {
    const withheld = slugsOf("prem")[2];
    try {
      const anon = await fetch(`${base()}/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug: withheld, eventType: "view" }),
      });
      assert.equal(anon.status, 404, "an anonymous caller may not log it");
      const nonent = await post("/events", "nonent", { slug: withheld, eventType: "view" });
      assert.equal(nonent.status, 404, `a non-entitled member may not either: ${nonent.text}`);
      const rows = await local.query(`SELECT 1 FROM drink_events WHERE slug = $1`, [withheld]);
      assert.equal(rows.rowCount, 0, "and nothing was written");

      // The buyer may, because they bought it -- a 404 for everyone would be a broken feature, not a gate.
      const buyer = await post("/events", "buyer", { slug: withheld, eventType: "view" });
      assert.equal(buyer.status, 201, `a buyer may log their own view: ${buyer.text}`);
    } finally {
      await local.query(`DELETE FROM follows WHERE follower_id = $1`, [ids.nonent]);
      await local.query(`DELETE FROM drink_events WHERE slug = $1`, [withheld]);
    }
  });

  test("P2 Codex: a visible submission does not name its withheld premium remix parent", async () => {
    // The same hole one level down: the submitted recipe is public, and `resolveDrinkDetailsMapBySlugs`
    // carries `remixedFromSlug` on everything it hydrates, so the PARENT's slug went out with it.
    const parent = slugsOf("prem")[2];
    const child = "p24-child-of-withheld";
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug)
       VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3)`,
      [child, ids.nonent, parent],
    );
    await challengeSubmission("nonent", child);
    try {
      for (const [label, as] of nonEntitled) {
        const r = await get(`/challenges/${CHALLENGE_SLUG}/submissions`, as);
        assert.equal(r.status, 200, `${label}: ${r.text}`);
        assert.ok(r.text.includes(child), `${label}: the public submission itself must survive`);
        assert.ok(!r.text.includes(parent), `${label}: its withheld premium parent was named`);
      }
      // The parent is cleared, not the submission dropped -- and an entitled viewer still sees the lineage.
      const buyer = await get(`/challenges/${CHALLENGE_SLUG}/submissions`, "buyer");
      assert.ok(buyer.text.includes(parent), "a buyer is entitled to the parent and must still see it");
    } finally {
      await local.query(`DELETE FROM drink_challenge_submissions WHERE drink_slug = $1`, [child]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = $1`, [child]);
    }
  });

  test("P2 Codex: /trending refills past a full page of withheld drinks instead of going blank", async () => {
    // The third finding, and the one shape on this PR that is a FUNCTIONAL hole rather than a bound.
    //
    // The nine list routes of #1530 filter after the LIMIT and document that a viewer entitled to nothing
    // gets a short page. That is defensible there because their clients can ask for the next page. /trending
    // takes no `limit` and no `offset`, serves exactly ten, and TrendingDrinks.tsx makes one request and
    // renders "No trending drinks yet" for an empty answer -- so withheld drinks occupying the top ten did
    // not shorten the leaderboard, they emptied it, and public drinks with real activity below them became
    // unreachable with no next page to ask for.
    const PAGE_SIZE = 10;
    const buried = `p24-trend-public`;
    const withheldTrend = [...Array(11).keys()].map((n) => `p24-trend-withheld-${String(n).padStart(2, "0")}`);
    // The fixture has to bury the public drink under MORE than a full page, or the old code would have had
    // room for it and the test would pass against the bug.
    assert.ok(withheldTrend.length > PAGE_SIZE, "fewer withheld drinks than a page proves nothing");

    const colId = (await local.query(
      `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
       VALUES ($1, 'col-trend', 'public blurb', true, 'premium_purchase', true, 500) RETURNING id`,
      [ids.creator],
    )).rows[0].id;
    try {
      // Two preview items first, so all eleven of the others are past the preview and genuinely withheld.
      // Position is added_at then drink_slug, exactly as the boundary orders items.
      const preview = ["p24-trend-preview-1", "p24-trend-preview-2"];
      for (const [i, slug] of [...preview, ...withheldTrend].entries()) {
        await local.query(
          `INSERT INTO drink_recipes (id, slug, name, category, user_id) VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2)`,
          [slug, ids.creator],
        );
        await local.query(
          `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at)
           VALUES ($1, $2, now() - interval '2 hours' + ($3 || ' minutes')::interval)`,
          [colId, slug, String(i)],
        );
      }
      await local.query(
        `INSERT INTO drink_recipes (id, slug, name, category, user_id) VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2)`,
        [buried, ids.creator],
      );

      // Each withheld drink outranks the public one, so the public one sits immediately below a full page.
      for (const slug of withheldTrend) await eventRow(slug, "view", 30);
      await eventRow(buried, "view", 1);

      // The gate itself must still hold for all eleven -- a refill that leaked would be a worse bug than a
      // blank leaderboard.
      for (const [label, as] of nonEntitled) {
        const r = await get("/trending", as);
        assert.equal(r.status, 200, `${label}: ${r.text}`);
        for (const slug of withheldTrend) {
          assert.ok(!r.text.includes(slug), `${label}: /trending leaked ${slug}`);
        }
        assert.ok(r.text.includes(buried), `${label}: the public drink below a full page of withheld ones was unreachable`);
      }
    } finally {
      await local.query(`DELETE FROM drink_events WHERE slug LIKE 'p24-trend-%'`);
      await local.query(`DELETE FROM drink_collection_items WHERE collection_id = $1`, [colId]);
      await local.query(`DELETE FROM drink_collections WHERE id = $1`, [colId]);
      await local.query(`DELETE FROM drink_recipes WHERE slug LIKE 'p24-trend-%'`);
    }
  });

  // ---- Codex on #1547: the challenge PAYLOAD and the recipe payload name withheld slugs directly ----------
  //
  // #1546 recorded `POST /challenges` as sound because only `getCanonicalDrinkBySlug` ever reads
  // `originalDrinkSlug`, so a premium slug there hydrates to null. That reasoning was wrong in exactly the way
  // Greptile's P1 on #1530 was wrong: the SLUG is the secret, because the slug is what the recipe route takes.
  // `GET /challenges` selects the column and returns it raw, and `GET /challenges/:slug` spreads the whole
  // row -- both with no auth middleware at all.
  test("P2 Codex: a challenge does not publish a withheld premium originalDrinkSlug", async () => {
    const withheld = slugsOf("prem")[2];
    const challengeSlug = "p24-challenge-original";
    await local.query(
      `INSERT INTO drink_challenges (slug, title, description, original_drink_slug, starts_at, ends_at, is_active)
       VALUES ($1, 'c', 'c', $2, now() - interval '1 day', now() + interval '30 days', true)`,
      [challengeSlug, withheld],
    );
    try {
      for (const [label, as] of nonEntitled) {
        for (const path of ["/challenges", `/challenges/${challengeSlug}`]) {
          const r = await get(path, as);
          assert.equal(r.status, 200, `${label} ${path}: ${r.text}`);
          assert.ok(r.text.includes(challengeSlug), `${label} ${path}: the challenge itself must survive`);
          assert.ok(!r.text.includes(withheld), `${label} ${path}: published the withheld premium slug`);
        }
      }
      // The other direction, twice over: a buyer is entitled, and `optionalAuth` is what lets the route know
      // it. Without that middleware every caller is anonymous and this assertion is what fails.
      for (const path of ["/challenges", `/challenges/${challengeSlug}`]) {
        const buyer = await get(path, "buyer");
        assert.ok(buyer.text.includes(withheld), `${path}: a buyer is entitled and must still see it`);
      }
    } finally {
      await local.query(`DELETE FROM drink_challenges WHERE slug = $1`, [challengeSlug]);
    }
  });

  test("P2 Codex: GET /user/:slug does not publish its withheld premium remix parent", async () => {
    // The gate on this route judges the recipe's OWN slug, which was the whole of #1530's fix here. The
    // response then spreads `...recipe`, which carries `remixedFromSlug`.
    const parent = slugsOf("prem")[2];
    const child = "p24-child-direct";
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug)
       VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3)`,
      [child, ids.nonent, parent],
    );
    try {
      for (const [label, as] of nonEntitled) {
        const r = await get(`/user/${child}`, as);
        assert.equal(r.status, 200, `${label}: the public child must still be readable: ${r.text}`);
        assert.ok(r.text.includes(child), `${label}: the child itself must survive`);
        assert.ok(!r.text.includes(parent), `${label}: named its withheld premium parent`);
      }
      const buyer = await get(`/user/${child}`, "buyer");
      assert.ok(buyer.text.includes(parent), "a buyer is entitled to the parent and must still see the lineage");
    } finally {
      await local.query(`DELETE FROM drink_recipes WHERE slug = $1`, [child]);
    }
  });

  test("P2 Codex: collection items do not publish a withheld remix parent either", async () => {
    // The reason the clearing moved INTO `resolveDrinkDetailsMapBySlugs` rather than being fixed per route:
    // #1546 fixed ONE of its callers, and `resolveCollectionWithItems` is a second live one -- it serializes
    // `remixedFromSlug` twice, as its own field and again inside `drink`. A public child of a withheld
    // premium drink, placed in a FREE PUBLIC collection, handed the parent's slug to any caller.
    //
    // The other two callers were checked rather than assumed: the cover-image path reads only `.image`, and
    // /recommended's items are built by `toDiscoveryDrinkCard` and carry no parent reference at all. So this
    // is the whole of today's exposure, and the helper now covers the next caller too.
    const parent = slugsOf("prem")[2];
    const child = "p24-child-in-collection";
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug)
       VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3)`,
      [child, ids.creator, parent],
    );
    await local.query(
      `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now())`,
      [col.free, child],
    );
    try {
      for (const [label, as] of nonEntitled) {
        const r = await get(`/collections/${col.free}`, as);
        assert.equal(r.status, 200, `${label}: ${r.text}`);
        assert.ok(r.text.includes(child), `${label}: the child is in a free public collection and must appear`);
        assert.ok(!r.text.includes(parent), `${label}: a free collection published the withheld premium parent`);
      }
      const buyer = await get(`/collections/${col.free}`, "buyer");
      assert.ok(buyer.text.includes(parent), "a buyer is entitled to the parent and must still see the lineage");
    } finally {
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = $1`, [child]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = $1`, [child]);
    }
  });
  // ---- a reference slug is a slug: four more readers serialized one without applying the viewer ----------
  //
  // #1530 secured nine read routes against disclosing a withheld premium ITEM. Greptile's P1 on it
  // established the rule that matters here -- **the slug is the secret**, because the slug is what the recipe
  // route takes -- and the remix-chain route was taught to cut a lineage for that reason. What nobody then
  // checked is that the rule applies to every slug in a response, not only the one the route is named for.
  // Four readers serialize a REFERENCE slug with no viewer applied. Two were found by Codex on #1547 against
  // claims this suite's own PR had recorded as sound; the first below was found by answering a review
  // question instead of leaving it, and it is the widest of them.
  const refChild = "p24-public-child-of-withheld";
  const refParent = () => slugsOf("prem")[2];
  const seedReferenceChild = async (collectionId?: string) => {
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug)
       VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3)`,
      [refChild, ids.creator, refParent()],
    );
    if (collectionId) {
      // Position 0 of the collection, so it is unambiguously a VISIBLE item and not a withheld one -- the
      // point is that a public item leaks by reference, which proves nothing if the item is itself withheld.
      await local.query(
        `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at)
         VALUES ($1, $2, now() - interval '2 days')`,
        [collectionId, refChild],
      );
    }
  };
  const unseedReferenceChild = async () => {
    await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = $1`, [refChild]);
    await local.query(`DELETE FROM drink_recipes WHERE slug = $1`, [refChild]);
  };

  test("R1 a PUBLIC collection item does not name its withheld premium remix parent", async () => {
    // `resolveCollectionWithItems` is the single boundary EVERY collection route goes through, and it
    // serialized the parent TWICE -- once as `remixedFromSlug` and again inside `drink`. So this one reaches
    // explore, featured, the creator storefront, the bundle routes and the detail route: the nine routes
    // #1530 secured, leaking by reference rather than by item.
    await seedReferenceChild(col.free);
    try {
      for (const [label, as] of nonEntitled) {
        for (const path of [...listEndpoints(), `/collections/${col.free}`]) {
          const r = await get(path, as);
          assert.equal(r.status, 200, `${label} ${path}: ${r.text}`);
          assert.ok(r.text.includes(refChild), `${label}: ${path} must still carry the public item itself`);
          assert.ok(!r.text.includes(refParent()), `${label}: ${path} named its withheld premium parent`);
        }
      }
      // The entitled direction, or this is a broken feature rather than a gate.
      for (const as of ["buyer", "creator"]) {
        const r = await get(`/collections/${col.free}`, as);
        assert.ok(r.text.includes(refParent()), `${as} is entitled to the parent and must still see the lineage`);
      }
    } finally {
      await unseedReferenceChild();
    }
  });

  test("R2 Codex on #1547: GET /user/:slug does not name a withheld premium remix parent", async () => {
    // The route gates the requested recipe's OWN slug -- Codex's finding on #1530 -- and then returns
    // `...recipe`, parent reference included. The record had this written down as sound, on the reasoning that
    // the remix-chain route cuts the lineage. It does; this route is not that route.
    await seedReferenceChild();
    try {
      for (const [label, as] of nonEntitled) {
        const r = await get(`/user/${refChild}`, as);
        assert.equal(r.status, 200, `${label}: ${r.text}`);
        assert.ok(r.text.includes(refChild), `${label}: the public recipe itself must still be readable`);
        assert.ok(!r.text.includes(refParent()), `${label}: it named its withheld premium parent`);
      }
      const buyer = await get(`/user/${refChild}`, "buyer");
      assert.ok(buyer.text.includes(refParent()), "a buyer is entitled to the parent and must still see it");
    } finally {
      await unseedReferenceChild();
    }
  });

  test("R3 Codex on #1547: the challenge payloads do not name a withheld premium originalDrinkSlug", async () => {
    // `POST /challenges` has no authorization at all, so any member can write this field, and GET /challenges
    // selects it explicitly while GET /challenges/:slug returns `...challenge`. The record had this down as
    // "ungated and not a disclosure" because only getCanonicalDrinkBySlug reads it and a premium slug
    // hydrates to null. Returning `canonicalDrink: null` does not unsay the slug sitting beside it.
    const challengeSlug = "p24-ref-challenge";
    await local.query(
      `INSERT INTO drink_challenges (slug, title, description, original_drink_slug, starts_at, ends_at, is_active)
       SELECT $1, 'c', 'c', $2, now() - interval '1 day', now() + interval '30 days', true
       WHERE NOT EXISTS (SELECT 1 FROM drink_challenges WHERE slug = $1)`,
      [challengeSlug, refParent()],
    );
    try {
      for (const [label, as] of nonEntitled) {
        for (const path of ["/challenges", `/challenges/${challengeSlug}`]) {
          const r = await get(path, as);
          assert.equal(r.status, 200, `${label} ${path}: ${r.text}`);
          assert.ok(r.text.includes(challengeSlug), `${label}: ${path} must still carry the challenge itself`);
          assert.ok(!r.text.includes(refParent()), `${label}: ${path} named the withheld premium drink`);
        }
      }
      const buyer = await get(`/challenges/${challengeSlug}`, "buyer");
      assert.ok(buyer.text.includes(refParent()), "a buyer is entitled to it and must still see the reference");
    } finally {
      await local.query(`DELETE FROM drink_challenges WHERE slug = $1`, [challengeSlug]);
    }
  });

  test("R4 the join route's submitRoute does not carry a withheld premium originalDrinkSlug", async () => {
    // Found by answering R3's own review question: POST /challenges/:slug/join with no drinkSlug returns the
    // whole challenge AND builds the slug into a query string, so there were two copies to judge. requireAuth
    // narrows it to members, which makes it quieter than the list and detail routes and no less of a
    // disclosure -- any member can both write this field and read it back.
    const challengeSlug = "p24-join-challenge";
    await local.query(
      `INSERT INTO drink_challenges (slug, title, description, original_drink_slug, starts_at, ends_at, is_active)
       SELECT $1, 'c', 'c', $2, now() - interval '1 day', now() + interval '30 days', true
       WHERE NOT EXISTS (SELECT 1 FROM drink_challenges WHERE slug = $1)`,
      [challengeSlug, refParent()],
    );
    try {
      const nonent = await post(`/challenges/${challengeSlug}/join`, "nonent", {});
      assert.equal(nonent.status, 200, nonent.text);
      assert.ok(nonent.text.includes(challengeSlug), "the challenge itself must still come back");
      assert.ok(!nonent.text.includes(refParent()), "a non-entitled member was handed the withheld slug");

      const buyer = await post(`/challenges/${challengeSlug}/join`, "buyer", {});
      assert.equal(buyer.status, 200, buyer.text);
      assert.ok(buyer.text.includes(refParent()), "a buyer is entitled and must still get the remix target");
    } finally {
      await local.query(`DELETE FROM drink_challenge_submissions WHERE challenge_id IN (SELECT id FROM drink_challenges WHERE slug = $1)`, [challengeSlug]);
      await local.query(`DELETE FROM drink_challenges WHERE slug = $1`, [challengeSlug]);
    }
  });

  // ---- the sweep: every parameterless GET, one withheld slug, referenced from every position ------------
  //
  // Eight disclosures of this class were found in one day, each by reading one route. The question that would
  // have caught all eight at once is "which slugs appear in this response, and was each one judged?", and this
  // is that question asked as a property rather than as a static analysis -- which cannot be argued with and
  // which covers routes nobody has written yet.
  //
  // It plants ONE withheld premium slug in every reference position the schema allows, then calls every
  // parameterless GET route in drinks.ts and asserts the slug appears in none of them. A route that answers
  // non-200 is REPORTED, not skipped: a sweep that quietly passes over the routes it cannot reach is the
  // vacuous test this campaign keeps finding, and R3 above already failed once on a 500 rather than on the
  // disclosure it exists to catch.
  // The last three entries arrived here from #1548's LEAKING_ON_1546 tripwire. #1548 could not depend on
  // #1546, so rather than skipping the three routes it fixes, it asserted they STILL leaked and failed with an
  // instruction the day they stopped. #1546 landed, that assertion fired, and this is the instruction carried
  // out: the tripwire is gone and its entries are swept like any other route. They are now checked in BOTH
  // viewer positions rather than the anonymous one the tripwire used, so the sweep over them got stricter in
  // the move, not weaker.
  // EVERY parameterless GET in drinks.ts, not a curated subset. The previous list held 15 of 30, chosen by
  // "routes that could plausibly carry a drink slug" -- the same judgement that missed `drink_events.slug`
  // and had to be corrected by Codex. Curating which routes can leak is the error this sweep exists to stop
  // making, so it no longer curates.
  //
  // THREE OUTCOMES, not two, which is what makes the full list usable:
  //   answered (200)        -> assert the withheld slug does not appear
  //   refused (401 / 403)   -> correct for a viewer-scoped or admin route, and no payload to leak. Counted.
  //   anything else         -> REPORTED and fails. A sweep that passes over what it cannot reach is the
  //                            vacuous test this campaign keeps finding.
  //
  // What the extension bought immediately: three public feeds nobody swept (`/creator-posts/feed`,
  // `/drops/feed`, `/roadmap/feed`, all 200 anonymously), eleven viewer-scoped routes whose MEMBER view
  // nobody swept, and two 500s -- `/alerts` and `/notifications` answered 500 to every signed-in member
  // because the harness never built `notifications`. Built now. Reporting rather than skipping is exactly
  // why those two got fixed instead of written off.
  const SWEPT_ROUTES = [
    "/challenges", "/remixes", "/most-remixed", "/whats-new",
    "/search?q=p24", "/community-search?q=p24", "/collections/explore", "/collections/featured",
    "/bundles/explore", "/custom-drinks/public", "/creators/leaderboard", "/creators/trending",
    "/trending",
    "/trending/by-category?sourceCategoryRoute=/drinks/cocktails",
    "/recommended",
    // The other fifteen, added when the sweep stopped curating.
    "/admin/checkout-attribution-summary", "/alerts", "/bundles/mine", "/collaborations/mine",
    "/collections/mine", "/collections/purchased", "/collections/wishlist", "/creator-posts/feed",
    "/drops/feed", "/following-feed", "/gifts", "/memberships/mine", "/notifications", "/orders",
    "/roadmap/feed",
  ];

  // WHICH OF THOSE ENTRIES CAN FAIL AT ALL. Measured, not judged -- and the measurement is the point.
  //
  // A clean 200 is evidence only if the withheld slug could have been in that response. #1558 is the proof:
  // `/following-feed` answered `{ items: [] }` and was counted clean for a whole PR while it leaked, because
  // the fixture never reached the code that leaked. So "the sweep covers N routes" says nothing until each
  // route is shown to REACH the planted slug.
  //
  // The positive control is the drink's OWNER. The creator is entitled to their own premium drink, so on any
  // route whose data path actually reaches one of the reference positions planted below, the creator's
  // response names the slug. Where it does, the anonymous and non-entitled answers being clean is the gate
  // working -- the slug was reachable and was judged. Where even the owner's answer does not name it, the
  // route never reached the slug in this fixture, and its clean sweep proves nothing either way.
  //
  // Measured on 2026-11-30 at 36701074 (all 30 routes called as the creator, slug present or not, and each
  // owner-scoped entry then mutated -- see below):
  //   15 reach it AND a mutation of their gate fails the sweep  -- SWEPT_AND_EXERCISED
  //    2 reach it for the owner only, and prove no gate           -- SWEPT_OWNER_SCOPE_ONLY
  //   13 do not reach it at all                                   -- SWEPT_NOT_EXERCISED
  // So the sweep covers 30 routes and EXERCISES 15. All three lists are asserted exactly, in both directions, so
  // a fixture change that stops a route reaching the slug fails here (an exercised entry going vacuous is
  // precisely the #1558 failure), and a route that starts reaching it fails here too, with an instruction to
  // move it -- the tripwire shape #1548 used, so the second list can never silently understate coverage.
  const SWEPT_AND_EXERCISED = [
    "/challenges", "/remixes", "/most-remixed", "/whats-new",
    "/search?q=p24", "/community-search?q=p24", "/collections/explore", "/collections/featured",
    "/bundles/explore", "/creators/leaderboard", "/creators/trending", "/trending",
    "/trending/by-category?sourceCategoryRoute=/drinks/cocktails", "/recommended",
    // Viewer-scoped to the owner, and the scope IS the protection: its activity is built from the viewer's
    // own recipes, so dropping `eq(drinkRecipes.userId, ...)` fails this sweep on `/notifications (nonent)`.
    // Measured, not reasoned.
    "/notifications",
  ] as const;
  // The owner's answer names the slug, but that proves only that the route works for its owner. Codex on
  // #1567, and reproduced: these select only the REQUESTING user's collections / bundles, and the
  // non-entitled member owns none, so their clean answer is empty for a reason that has nothing to do with
  // entitlement. Dropping the ownership predicate (a WHERE of `true`) leaves the sweep GREEN on both,
  // because `resolveCollectionWithItems` still withholds premium items downstream -- defence in depth, but
  // it means neither the scope nor the gate is shown load-bearing BY THESE ENTRIES.
  // Exercising them needs a fixture where the non-entitled member owns a collection carrying a gated
  // reference. Kept as their own category so they are not counted as evidence.
  const SWEPT_OWNER_SCOPE_ONLY = ["/bundles/mine", "/collections/mine"] as const;
  // Swept, answered, and proving NOTHING about this slug in this fixture. Not a skip list: every entry is
  // still called and still asserted clean, and still has to answer. It is the honest statement of where the
  // sweep is blind, so nobody reads "30 routes" as 30 routes' worth of evidence.
  const SWEPT_NOT_EXERCISED: Record<string, string> = {
    "/following-feed": "the owner follows nobody. Exercised instead by the follower assertion in S, which requires the feed to carry the public child",
    "/admin/checkout-attribution-summary": "refuses all three viewers (401/403/403); no admin viewer in this suite, so its payload is never seen. Codex question 3 on #1558, unanswered",
    "/custom-drinks/public": "reads custom_drinks, and no reference position planted here is a custom drink",
    "/creator-posts/feed": "the fixture plants no creator post",
    "/drops/feed": "the fixture plants no drop",
    "/roadmap/feed": "the fixture plants no roadmap entry",
    "/alerts": "the owner has no alerts in this fixture",
    "/collaborations/mine": "the fixture plants no collaboration",
    "/collections/purchased": "the owner has purchased nothing (owning is not purchasing)",
    "/collections/wishlist": "the owner wishlists nothing, and the route excludes collections the viewer owns",
    "/gifts": "the fixture plants no gift",
    "/memberships/mine": "the fixture plants no membership",
    "/orders": "the owner has placed no order",
  };

  test("S the withheld slug appears in no parameterless GET, from any reference position", async () => {
    const withheld = slugsOf("prem")[2];
    const child = "p24-sweep-child";
    const challengeSlug = "p24-sweep-challenge";
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug, created_at)
       VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3, now())`,
      [child, ids.creator, withheld],
    );
    await local.query(
      `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at)
       VALUES ($1, $2, now() - interval '2 days')`,
      [col.free, child],
    );
    await local.query(
      `INSERT INTO drink_challenges (slug, title, description, original_drink_slug, starts_at, ends_at, is_active)
       SELECT $1, 'c', 'c', $2, now() - interval '1 day', now() + interval '30 days', true
       WHERE NOT EXISTS (SELECT 1 FROM drink_challenges WHERE slug = $1)`,
      [challengeSlug, withheld],
    );
    await local.query(
      `INSERT INTO drink_challenge_submissions (challenge_id, user_id, drink_slug)
       SELECT id, $2, $3 FROM drink_challenges WHERE slug = $1`,
      [challengeSlug, ids.creator, withheld],
    );
    for (let i = 0; i < 20; i += 1) {
      await local.query(
        `INSERT INTO drink_events (slug, event_type, created_at) VALUES ($1, 'view', now() - interval '1 hour')`,
        [withheld],
      );
    }
    // Codex on #1558: without a follow row, /following-feed takes its empty-result early return and the
    // sweep counted a 200 that executed nothing.
    await local.query(`INSERT INTO follows (follower_id, following_id) VALUES ($1, $2)`, [ids.nonent, ids.creator]);
    // Codex's second P2 on #1560: the reference position nobody planted. `/notifications` starts from the
    // VIEWER's own recipes and then lists every remix of them -- remixes by OTHER creators, unjudged. The
    // first S0 exempted it as "self-scoped", and this sweep called it as a member who owned no recipes, so it
    // returned an empty feed and was counted clean while it leaked. So the non-entitled member now owns a
    // recipe, the withheld drink is planted as a remix OF it, and a public remix of it is the control that
    // proves the route got past its early return.
    const ownRecipe = "p24-sweep-nonent-own";
    const publicRemixOfOwn = "p24-sweep-nonent-public-remix";
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, created_at)
       VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, now() - interval '2 days')`,
      [ownRecipe, ids.nonent],
    );
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug, created_at)
       VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3, now())`,
      [publicRemixOfOwn, ids.creator, ownRecipe],
    );
    const withheldBefore = (await local.query(
      `SELECT remixed_from_slug FROM drink_recipes WHERE slug = $1`, [withheld],
    )).rows[0];
    await local.query(`UPDATE drink_recipes SET remixed_from_slug = $2 WHERE slug = $1`, [withheld, ownRecipe]);
    try {
      const broken: string[] = [];
      const leaked: string[] = [];
      const refused: string[] = [];
      let answered = 0;
      for (const path of SWEPT_ROUTES) {
        for (const as of [undefined, "nonent"]) {
          const r = await get(path, as);
          if (r.status === 200) {
            answered += 1;
            if (r.text.includes(withheld)) leaked.push(`${path} (${as ?? "anon"})`);
          } else if (r.status === 401 || r.status === 403) {
            refused.push(`${path} (${as ?? "anon"}) -> ${r.status}`);
          } else {
            broken.push(`${path} (${as ?? "anon"}) -> ${r.status}`);
          }
        }
      }
      assert.deepEqual(broken, [], "a swept route answered neither 200 nor a refusal -- the sweep proves nothing about it");
      assert.deepEqual(leaked, [], "these routes named the withheld premium drink");

      // WHICH ENTRIES COULD HAVE FAILED. See SWEPT_AND_EXERCISED: the owner is the positive control, so a
      // route whose owner-view names the slug reached it, and its clean answers above are evidence. Both
      // lists are asserted EXACTLY, because either direction of drift is a lie about coverage.
      assert.deepEqual(
        [...SWEPT_AND_EXERCISED, ...SWEPT_OWNER_SCOPE_ONLY, ...Object.keys(SWEPT_NOT_EXERCISED)].sort(),
        [...SWEPT_ROUTES].sort(),
        "every swept route must be classified exactly once",
      );
      const reaches: string[] = [];
      for (const path of SWEPT_ROUTES) {
        const owner = await get(path, "creator");
        if (owner.status === 200 && owner.text.includes(withheld)) reaches.push(path);
      }
      const nowVacuous = [...SWEPT_AND_EXERCISED, ...SWEPT_OWNER_SCOPE_ONLY].filter((path) => !reaches.includes(path));
      assert.deepEqual(
        nowVacuous,
        [],
        "these routes no longer reach the planted slug even for its owner, so their clean sweep above proves " +
          "nothing -- the #1558 failure. Fix the fixture so they reach it again; do not move them to SWEPT_NOT_EXERCISED to make this pass",
      );
      const nowExercised = Object.keys(SWEPT_NOT_EXERCISED).filter((path) => reaches.includes(path));
      assert.deepEqual(
        nowExercised,
        [],
        "these routes now reach the planted slug -- good. Move them from SWEPT_NOT_EXERCISED to SWEPT_AND_EXERCISED " +
          "so the record of what the sweep proves stays true",
      );
      // A floor on what was actually exercised, so the sweep cannot quietly degrade into all-refusals and
      // still pass. 30 routes x 2 viewers = 60 calls. The admin route refuses both (2) and ELEVEN
      // viewer-scoped routes refuse the anonymous half (11), so 13 refusals and 47 real 200s.
      //
      // 47 is MEASURED, not reasoned. The first version of this line said 49, because I counted ten
      // viewer-scoped routes instead of eleven, and the floor failed on my own arithmetic -- which is the
      // floor doing precisely its job. A guessed number in an assertion either fails spuriously or passes
      // vacuously; this one is the observed count and may only grow.
      assert.ok(answered >= 47, `only ${answered} of 60 calls answered 200 (refused: ${refused.length}) -- the sweep is exercising less than it used to`);

      // The sweep must be able to SEE a leak, or it is decoration. The child is public and is referenced from
      // the free collection, so it has to show up somewhere -- if it does not, the planting failed and a pass
      // above means nothing.
      const explore = await get("/collections/explore");
      assert.ok(explore.text.includes(child), "the planted public child must be visible, or nothing was planted");

      // AND EVERY ROUTE WITH AN EARLY RETURN MUST BE SHOWN TO HAVE GONE PAST IT. This is Codex's finding on
      // #1558 and it is the sweep's own vacuous-pass bug: /following-feed answers 200 and returns
      // `{ items: [] }` the moment the viewer follows nobody, so with no `follows` row the sweep recorded a
      // clean 200 for a route that had executed none of its disclosure path -- and the path it skipped was
      // leaking. A 200 is not evidence; a 200 that carries something is.
      //
      // The follow is seeded above. This asserts the feed actually came back populated, so the day someone
      // changes the fixture and the early return starts firing again, the sweep says so instead of passing.
      const feed = await get("/following-feed", "nonent");
      assert.equal(feed.status, 200, feed.text);
      assert.ok(
        feed.text.includes(child),
        "/following-feed returned nothing -- the follow fixture is not exercising it, so its clean sweep proves nothing",
      );
      assert.ok(!feed.text.includes(withheld), "and it must not name the withheld premium drink");

      // The same early-return discipline for /notifications: the member's feed must carry the PUBLIC remix
      // of their recipe, or the route never reached the remix query and its clean 200 above proves nothing.
      const inbox = await get("/notifications", "nonent");
      assert.equal(inbox.status, 200, inbox.text);
      assert.ok(
        inbox.text.includes(publicRemixOfOwn),
        "/notifications did not list the public remix of the member's own recipe -- the fixture is not exercising its remix path",
      );

      // AND THE VIEWER MUST ACTUALLY BE THREADED. Without this, hard-coding the strictest viewer in the two
      // creator rankings passed every assertion above -- it under-reports, which discloses nothing, so the
      // sweep cannot see it. The creator owns the withheld drink, so their own ranking must still rank it.
      for (const path of ["/creators/leaderboard", "/creators/trending"]) {
        const asCreator = await get(path, "creator");
        assert.equal(asCreator.status, 200, `${path} as creator: ${asCreator.text}`);
        assert.ok(
          asCreator.text.includes(withheld),
          `${path} must still rank the creator's own drink for the creator -- a gate that hides it from its owner is a broken feature`,
        );
      }
    } finally {
      await local.query(
        `UPDATE drink_recipes SET remixed_from_slug = $2 WHERE slug = $1`,
        [withheld, withheldBefore?.remixed_from_slug ?? null],
      );
      await local.query(`DELETE FROM drink_recipes WHERE slug = ANY($1)`, [[ownRecipe, publicRemixOfOwn]]);
      await local.query(`DELETE FROM follows WHERE follower_id = $1`, [ids.nonent]);
      await local.query(`DELETE FROM drink_events WHERE slug = $1`, [withheld]);
      await local.query(`DELETE FROM drink_challenge_submissions WHERE drink_slug = $1`, [withheld]);
      await local.query(`DELETE FROM drink_challenges WHERE slug = $1`, [challengeSlug]);
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = $1`, [child]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = $1`, [child]);
    }
  });

  // S2: THE GATE'S OWN SECOND DEFECT, and the sweep is structurally blind to it.
  //
  // Codex's second P2 on #1558. `/following-feed` read `.limit(120)` and then gated in JS, so a creator whose
  // newest 120 drinks are all withheld gave their follower an EMPTY feed while that creator's older public
  // drinks sat one row past the window -- and `client/src/pages/drinks/following.tsx` makes one unpaginated
  // request, so the member is told "none of them have posted drinks yet." Same shape as the `/trending` refill
  // on #1546: filtering after the LIMIT turns a short page into the whole answer.
  //
  // The sweep above cannot see this, for a reason worth stating where the fixture is: its planted public child
  // is inserted with `created_at = now()`, so it is the NEWEST row and is inside any window. A burial defect
  // needs the public row to be the OLDEST, which is what this test builds and nothing else here does.
  //
  // So this is not a second copy of S. S asserts the withheld rows are absent; S2 asserts the visible ones are
  // still REACHABLE past them. A gate can pass S by withholding everything -- that is the blind spot the
  // record says every gate in this file carries -- and S2 is the half that fails when it does.
  test("S2 the following feed reaches a public drink buried under a window's worth of withheld ones", async () => {
    const buried = "p24-buried-public";
    const pileSize = 121; // one more than the window the route used to read
    const withheldPile = Array.from({ length: pileSize }, (_, i) => `p24-pile-${String(i).padStart(3, "0")}`);
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, created_at)
       VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, now() - interval '400 days')`,
      [buried, ids.creator],
    );
    for (const [i, slug] of withheldPile.entries()) {
      await local.query(
        `INSERT INTO drink_recipes (id, slug, name, category, user_id, created_at)
         VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, now() - ($3 || ' minutes')::interval)`,
        [slug, ids.creator, String(i + 1)],
      );
      await local.query(
        `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now())`,
        [col.prem, slug],
      );
    }
    await local.query(`INSERT INTO follows (follower_id, following_id) VALUES ($1, $2)`, [ids.nonent, ids.creator]);
    try {
      const feed = await get("/following-feed", "nonent");
      assert.equal(feed.status, 200, feed.text);
      assert.ok(
        feed.text.includes(buried),
        `the feed stopped at ${pileSize} withheld rows and never reached the creator's older public drink -- a member who follows them is told they have posted nothing`,
      );
      for (const slug of [withheldPile[0], withheldPile[Math.floor(pileSize / 2)], withheldPile[pileSize - 1]]) {
        assert.ok(!feed.text.includes(slug), `the feed must not name the withheld ${slug}`);
      }
      // AND THE ENTITLED DIRECTION, WHICH ASSERTING A 200 DOES NOT COVER.
      //
      // The handover this test came from claimed the populated-feed assertion above doubles as the
      // entitled-viewer half, so one assertion covers both directions. Measured here, it does not -- not once
      // the route scans. `buried` is in no collection, so it is never withheld from anybody, which means a
      // gate mutated to withhold everything FROM EVERYONE still returns it and the assertion above still
      // passes. The under-reporting blind spot the record warns about survives that check.
      //
      // So the entitled direction is asserted on a viewer who is entitled to the withheld pile itself:
      // `buyer` holds a completed purchase of `col.prem`. Their feed must still name the pile. That is what
      // fails when the gate stops threading the viewer -- and nothing above it does.
      await local.query(`INSERT INTO follows (follower_id, following_id) VALUES ($1, $2)`, [ids.buyer, ids.creator]);
      const asBuyer = await get("/following-feed", "buyer");
      assert.equal(asBuyer.status, 200, asBuyer.text);
      assert.ok(
        asBuyer.text.includes(withheldPile[0]),
        "a member who PAID for the collection must still see its drinks in their following feed -- a gate that hides paid content from the people entitled to it is a broken feature, and a disclosure-only assertion cannot see that",
      );
    } finally {
      await local.query(`DELETE FROM follows WHERE follower_id = ANY($1)`, [[ids.nonent, ids.buyer]]);
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = ANY($1)`, [withheldPile]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = ANY($1) OR slug = $2`, [withheldPile, buried]);
    }
  });

  /**
   * THE COMPLETENESS CHECK, carried over from #1560's first version. The sweep's route list is hand-written,
   * and a hand-written list is a coverage claim that cannot fail: when `/following-feed` leaked, the list held
   * 15 of 30 routes and the sweep passed. #1558 grew it to 30 by counting; this makes the count checked.
   * Every parameterless `r.get("/...")` in drinks.ts must be swept or exempt with a reason, so a route added
   * tomorrow fails here until somebody classifies it.
   *
   * The exemption table is EMPTY, and that is the point. The first version exempted ten routes as
   * "self-scoped", and Codex showed one of them -- `/notifications` -- leaking: a route that starts from the
   * viewer's own rows can still reach other people's. "Self-scoped" was reasoned from what the route reads
   * first, not from what it serializes. Any future entry needs the slug-by-slug answer, not the category.
   */
  const SWEEP_EXEMPT: Record<string, string> = {};

  test("S0 every parameterless GET in drinks.ts is either swept or exempt with a reason", async () => {
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(new URL("./drinks.ts", import.meta.url), "utf8");
    const declared = [...new Set(
      [...source.matchAll(/\br\.get\(\s*["'`](\/[^"'`?]*)["'`]/g)].map((m) => m[1]).filter((route) => !route.includes(":")),
    )].sort();
    // The floor is what stops this check passing by matching nothing. 30 is the count measured on
    // 2026-11-30; it may grow. Fix the pattern rather than lowering it.
    assert.ok(declared.length >= 30, `the route scan found only ${declared.length} parameterless GETs -- the pattern stopped matching`);

    const swept = new Set(SWEPT_ROUTES.map((p) => p.split("?")[0]));
    assert.deepEqual(
      declared.filter((route) => !swept.has(route) && !(route in SWEEP_EXEMPT)), [],
      "these parameterless GET routes are neither swept nor exempt -- add each to SWEPT_ROUTES, or to SWEEP_EXEMPT with the slug-by-slug reason it cannot serve a withheld drink",
    );
    // The cheaper lie in the other direction: an entry naming a route that no longer exists.
    assert.deepEqual(
      [...swept, ...Object.keys(SWEEP_EXEMPT)].filter((route) => !declared.includes(route)), [],
      "these entries name routes drinks.ts no longer declares",
    );
  });

  // N1: Codex's second P2 on #1560, on BOTH routes that build a remix notification. `/notifications` is the
  // one Codex named; `/creator/:userId/activity` runs a copy of the same query and was found by asking where
  // else `remixedFromSlug IN (my recipes)` is read -- it takes a path param, so the sweep cannot reach it.
  test("N1 a premium remix of your drink is not handed to you because you wrote the original", async () => {
    const own: Record<string, string> = { nonent: "p24-n1-nonent-own", buyer: "p24-n1-buyer-own" };
    const paid: Record<string, string> = { nonent: "p24-n1-paid-remix-of-nonent", buyer: "p24-n1-paid-remix-of-buyer" };
    const free: Record<string, string> = { nonent: "p24-n1-free-remix-of-nonent", buyer: "p24-n1-free-remix-of-buyer" };
    for (const who of ["nonent", "buyer"]) {
      await local.query(
        `INSERT INTO drink_recipes (id, slug, name, category, user_id, created_at)
         VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, now() - interval '2 days')`,
        [own[who], ids[who]],
      );
      for (const child of [paid[who], free[who]]) {
        await local.query(
          `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug, created_at)
           VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3, now())`,
          [child, ids.creator, own[who]],
        );
      }
      // Past the preview: the premium collection's first items are an hour old, so this one is withheld.
      await local.query(`INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now())`, [col.prem, paid[who]]);
    }
    try {
      for (const who of ["nonent", "buyer"]) {
        for (const path of ["/notifications", `/creator/${ids[who]}/activity`]) {
          const r = await get(path, who);
          assert.equal(r.status, 200, `${path} as ${who}: ${r.text}`);
          assert.ok(r.text.includes(free[who]), `${path} as ${who}: the public remix must be listed, or this proves nothing`);
          if (who === "nonent") {
            assert.ok(!r.text.includes(paid[who]), `${path}: writing the original is not buying the remix -- its slug must not be named`);
          } else {
            // The entitled direction. A gate that drops every remix passes the assertion above and fails here.
            assert.ok(r.text.includes(paid[who]), `${path}: the buyer owns the premium collection and must still be told about the remix`);
          }
        }
      }
    } finally {
      const all = [...Object.values(paid), ...Object.values(free), ...Object.values(own)];
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = ANY($1)`, [all]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = ANY($1)`, [all]);
    }
  });

  // N2: the burial half. Filtering after the old `.limit(250)` passes N1 and loses a public remix behind 250
  // withheld ones -- the shape #1546 and #1558 each had to fix once already.
  test("N2 a public remix is still reported behind a window's worth of withheld ones", async () => {
    const own = "p24-n2-own";
    const buried = "p24-n2-public-remix";
    const pile = Array.from({ length: 251 }, (_, i) => `p24-n2-pile-${String(i).padStart(3, "0")}`);
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, created_at)
       VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, now() - interval '3 days')`,
      [own, ids.nonent],
    );
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug, created_at)
       VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3, now() - interval '2 days')`,
      [buried, ids.creator, own],
    );
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug, created_at)
       SELECT gen_random_uuid(), s, s, 'cocktails', $2, $3, now() - interval '1 day' FROM unnest($1::text[]) AS s`,
      [pile, ids.creator, own],
    );
    await local.query(
      `INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) SELECT $1, s, now() FROM unnest($2::text[]) AS s`,
      [col.prem, pile],
    );
    try {
      const r = await get("/notifications", "nonent");
      assert.equal(r.status, 200, r.text);
      assert.ok(r.text.includes(buried), "the public remix, older than 251 withheld ones, must still be reported");
      assert.ok(!pile.some((slug) => r.text.includes(slug)), "and none of the withheld pile may be named");
    } finally {
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = ANY($1)`, [pile]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = ANY($1) OR slug = ANY($2)`, [pile, [own, buried]]);
    }
  });


  // ---- P1: the PARAMETERISED half of the sweep ---------------------------------------------------------------
  //
  // S covers every parameterless GET. Condition 4 could not be stamped while the 35 routes taking a `:param` had
  // no sweep at all. This is that sweep, built to the rule the record settled after #1558: "a sweep entry is
  // worth having only if it demonstrably exercises the route's disclosure path". So every route is in exactly
  // one of two lists, and the lists are checked against drinks.ts in both directions:
  //
  //   EXERCISED      -- the CONTROL viewer (the creator, or a buyer) is shown the withheld slug. That proves the
  //                     fixture reaches a reference position in this response, so the anonymous and non-entitled
  //                     answers being clean is the gate working, not the route being empty. The control also
  //                     catches a gate that withholds from everyone, which a disclosure-only test cannot see.
  //   NOT_EXERCISED  -- named with the reason. Still called and asserted clean where the path can be filled, and
  //                     a TRIPWIRE: the day its control starts seeing the slug, it fails and says to move it.
  //
  // Its first run found the SEVENTEENTH route of this class: /challenges/:slug/submissions returned the whole
  // challenge row, `originalDrinkSlug` unjudged, to anonymous callers -- the field #1548 cleared on three other
  // routes. It also found three routes answering 500 because the harness lacked their tables (built above).
  type P1Entry = { path: (f: P1Fixture) => string; control: string };
  type P1Fixture = {
    challenge: string; freeParent: string; child: string;
    // Rows for the routes that used to be uncallable. Each one points at the withheld drink's world as closely
    // as its schema allows: the drop links the premium collection AND the challenge built on the withheld
    // drink, the gift and both checkout sessions target the premium collection and bundle.
    drop: string; gift: string; collectionCheckout: string; bundleCheckout: string; customDrink: string;
  };

  const P1_EXERCISED: Record<string, P1Entry> = {
    "/challenges/:slug": { path: (f) => `/challenges/${f.challenge}`, control: "creator" },
    "/challenges/:slug/submissions": { path: (f) => `/challenges/${f.challenge}/submissions`, control: "creator" },
    "/remixes/:slug": { path: (f) => `/remixes/${f.freeParent}`, control: "creator" },
    "/remix-chain/:slug": { path: (f) => `/remix-chain/${f.child}`, control: "creator" },
    "/user/:slug": { path: (f) => `/user/${f.child}`, control: "creator" },
    "/creator/:userId": { path: () => `/creator/${ids.creator}`, control: "creator" },
    "/creator/:userId/activity": { path: () => `/creator/${ids.creator}/activity`, control: "creator" },
    // The buyer is the control on these four, which is the stronger form: entitled by PURCHASE, not ownership.
    "/creators/:userId": { path: () => `/creators/${ids.creator}`, control: "buyer" },
    "/collections/public/:userId": { path: () => `/collections/public/${ids.creator}`, control: "buyer" },
    "/bundles/public/:userId": { path: () => `/bundles/public/${ids.creator}`, control: "buyer" },
    "/bundles/:id": { path: () => `/bundles/${bundleId}`, control: "buyer" },
    "/collections/:id": { path: () => `/collections/${col.prem}`, control: "buyer" },
  };

  // Every entry is CALLED: there is no "uncallable" category any more. Reasons are what was measured, not a
  // category: "self-scoped" was wrong about /notifications and is not used here.
  const P1_NOT_EXERCISED: Record<string, { path: (f: P1Fixture) => string; reason: string }> = {
    "/drops/creator/:userId": { path: () => `/drops/creator/${ids.creator}`, reason: "creator_drops stores no drink slug; owner sees no slug here (measured)" },
    "/roadmap/creator/:userId": { path: () => `/roadmap/creator/${ids.creator}`, reason: "creator_roadmap_items stores no drink slug; owner sees none (measured)" },
    "/creator-posts/creator/:userId": { path: () => `/creator-posts/creator/${ids.creator}`, reason: "creator_posts stores no drink slug; owner sees none (measured)" },
    "/creator/:userId/badges": { path: () => `/creator/${ids.creator}/badges`, reason: "badges are counts and labels; owner sees no slug (measured)" },
    "/creators/:userId/follow-status": { path: () => `/creators/${ids.creator}/follow-status`, reason: "a boolean follow state" },
    "/creators/:userId/membership/status": { path: () => `/creators/${ids.creator}/membership/status`, reason: "membership plan and status; owner sees no slug (measured)" },
    "/collections/:id/wishlist-status": { path: () => `/collections/${col.prem}/wishlist-status`, reason: "a boolean wishlist state" },
    "/collections/:id/reviews": { path: () => `/collections/${col.prem}/reviews`, reason: "review rows carry no drink slug in this fixture" },
    "/collections/:id/ownership": { path: () => `/collections/${col.prem}/ownership`, reason: "ownership flags; owner sees no slug (measured)" },
    "/bundles/:id/ownership": { path: () => `/bundles/${bundleId}/ownership`, reason: "ownership flags; owner sees no slug (measured)" },
    "/custom-drinks/user/:userId": { path: () => `/custom-drinks/user/${ids.creator}`, reason: "custom_drinks is a separate entity with no recipe slug; the fixture has none" },
    "/custom-drinks/saved/:userId": { path: () => `/custom-drinks/saved/${ids.creator}`, reason: "saved custom drinks; the fixture saves none" },
    "/user-drink-stats/:userId": { path: () => `/user-drink-stats/${ids.creator}`, reason: "aggregate stats; owner sees no slug (measured)" },
    // These ten were `path: null` -- uncallable -- until 2026-12-04, with reasons from READING the routes.
    // Each now has a row, is called, and the owner/buyer half is measured. None of them reaches the withheld
    // slug for anyone, including the drop that links the challenge built on it.
    "/drops/:id": { path: (f) => `/drops/${f.drop}`, reason: "serializes linkedCollection as id/name/access/route and no items; linking the withheld drink's challenge reaches no slug (measured)" },
    "/drops/:id/rsvp-status": { path: (f) => `/drops/${f.drop}/rsvp-status`, reason: "a boolean RSVP state (measured)" },
    "/drops/:id/rsvps": { path: (f) => `/drops/${f.drop}/rsvps`, reason: "the creator's RSVP list: users, not drinks (measured)" },
    "/gifts/:token": { path: (f) => `/gifts/${f.gift}`, reason: "a gift for the premium collection returns its name and id, no items (measured)" },
    "/bundles/checkout-sessions/:sessionId/status": { path: (f) => `/bundles/checkout-sessions/${f.bundleCheckout}/status`, reason: "the session's own purchaser sees bundle-level status, no items (measured)" },
    "/collections/checkout-sessions/:sessionId/status": { path: (f) => `/collections/checkout-sessions/${f.collectionCheckout}/status`, reason: "the session's own purchaser sees collection-level status, no items (measured)" },
    "/custom-drinks/:id": { path: (f) => `/custom-drinks/${f.customDrink}`, reason: "custom_drinks has no recipe slug column (measured)" },
    "/custom-drinks/:id/photos": { path: (f) => `/custom-drinks/${f.customDrink}/photos`, reason: "photo rows for a custom drink (measured)" },
    "/custom-drinks/:id/liked": { path: (f) => `/custom-drinks/${f.customDrink}/liked`, reason: "a boolean like state (measured)" },
    "/custom-drinks/:id/saved": { path: (f) => `/custom-drinks/${f.customDrink}/saved`, reason: "a boolean save state (measured)" },
  };

  test("P0 every parameterised GET in drinks.ts is classified, exercised or not, and nothing is classified twice", async () => {
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(new URL("./drinks.ts", import.meta.url), "utf8");
    const declared = [...new Set(
      [...source.matchAll(/\br\.get\(\s*["'`](\/[^"'`?]*)["'`]/g)].map((m) => m[1]).filter((route) => route.includes(":")),
    )].sort();
    // 35 measured on 2026-12-04. A floor so a broken pattern cannot pass by matching nothing; it may only grow.
    assert.ok(declared.length >= 35, `the route scan found only ${declared.length} parameterised GETs -- the pattern stopped matching`);
    const classified = [...Object.keys(P1_EXERCISED), ...Object.keys(P1_NOT_EXERCISED)];
    assert.deepEqual(classified.filter((r, i) => classified.indexOf(r) !== i), [], "a route is in both lists");
    assert.deepEqual(declared.filter((r) => !classified.includes(r)), [],
      "these parameterised GETs are unclassified -- put each in P1_EXERCISED with a fixture that reaches it, or in P1_NOT_EXERCISED with the measured reason");
    assert.deepEqual(classified.filter((r) => !declared.includes(r)), [], "these entries name routes drinks.ts no longer declares");
  });

  test("P1 the withheld slug appears in no parameterised GET, and each exercised route still shows it to its control", async () => {
    const withheld = slugsOf("prem")[2];
    const f: P1Fixture = {
      challenge: "p24-psweep-challenge", freeParent: slugsOf("free")[0], child: "p24-psweep-child",
      drop: "", gift: "p24-psweep-gift", collectionCheckout: "", bundleCheckout: "", customDrink: "",
    };
    // Reference positions: the withheld drink is a remix OF a public drink (so /remixes of the parent lists
    // it), the parent OF a public drink (so /remix-chain and /user of the child name it), a challenge's original
    // and a submission (the challenge routes), plus views so rankings include it.
    const parentBefore = (await local.query(`SELECT remixed_from_slug FROM drink_recipes WHERE slug = $1`, [withheld])).rows[0]?.remixed_from_slug ?? null;
    await local.query(`UPDATE drink_recipes SET remixed_from_slug = $2 WHERE slug = $1`, [withheld, f.freeParent]);
    await local.query(
      `INSERT INTO drink_recipes (id, slug, name, category, user_id, remixed_from_slug, created_at) VALUES (gen_random_uuid(), $1, $1, 'cocktails', $2, $3, now())`,
      [f.child, ids.creator, withheld],
    );
    await local.query(`INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, $2, now() - interval '2 days')`, [col.free, f.child]);
    await local.query(
      `INSERT INTO drink_challenges (slug, title, description, original_drink_slug, starts_at, ends_at, is_active)
       SELECT $1, 'c', 'c', $2, now() - interval '1 day', now() + interval '30 days', true
       WHERE NOT EXISTS (SELECT 1 FROM drink_challenges WHERE slug = $1)`,
      [f.challenge, withheld],
    );
    await local.query(
      `INSERT INTO drink_challenge_submissions (challenge_id, user_id, drink_slug) SELECT id, $2, $3 FROM drink_challenges WHERE slug = $1`,
      [f.challenge, ids.creator, withheld],
    );
    for (let i = 0; i < 5; i += 1) {
      await local.query(`INSERT INTO drink_events (slug, event_type, created_at) VALUES ($1, 'view', now() - interval '1 hour')`, [withheld]);
    }
    const challengeId = (await local.query(`SELECT id FROM drink_challenges WHERE slug = $1`, [f.challenge])).rows[0].id;
    f.drop = (await local.query(
      `INSERT INTO creator_drops (creator_user_id, title, scheduled_for, linked_collection_id, linked_challenge_id)
       VALUES ($1, 'p24 drop', now() - interval '1 hour', $2, $3) RETURNING id`,
      [ids.creator, col.prem, challengeId],
    )).rows[0].id;
    // The purchaser is `nonent` so the status routes answer 200 to a viewer who is not entitled to the drink.
    f.collectionCheckout = (await local.query(
      `INSERT INTO drink_collection_checkout_sessions (user_id, collection_id, amount_cents, provider_reference_id, status)
       VALUES ($1, $2, 500, 'p24-psweep-ref-c', 'pending') RETURNING id`,
      [ids.nonent, col.prem],
    )).rows[0].id;
    f.bundleCheckout = (await local.query(
      `INSERT INTO drink_bundle_checkout_sessions (user_id, bundle_id, amount_cents, provider_reference_id, status)
       VALUES ($1, $2, 900, 'p24-psweep-ref-b', 'pending') RETURNING id`,
      [ids.nonent, bundleId],
    )).rows[0].id;
    await local.query(
      `INSERT INTO drink_gifts (purchaser_user_id, target_type, target_id, checkout_session_id, gift_code, status)
       VALUES ($1, 'collection', $2, $3, $4, 'completed')`,
      [ids.buyer, col.prem, f.collectionCheckout, f.gift],
    );
    f.customDrink = (await local.query(
      `INSERT INTO custom_drinks (user_id, name, category, ingredients, calories, protein, carbs, fiber, fat, is_public)
       VALUES ($1, 'p24 custom', 'smoothies', '[]'::jsonb, 1, 1, 1, 1, 1, true) RETURNING id`,
      [ids.creator],
    )).rows[0].id;
    try {
      const leaked: string[] = [];
      const broken: string[] = [];
      const notReached: string[] = [];
      const nowReached: string[] = [];
      const call = async (route: string, path: string, as: string | undefined) => {
        const r = await get(path, as);
        if (r.status >= 500 || r.status === 0) broken.push(`${route} (${as ?? "anon"}) -> ${r.status}`);
        return r;
      };
      for (const [route, entry] of Object.entries(P1_EXERCISED)) {
        const path = entry.path(f);
        for (const as of [undefined, "nonent"]) {
          const r = await call(route, path, as);
          if (r.text.includes(withheld)) leaked.push(`${route} (${as ?? "anon"})`);
        }
        const control = await call(route, path, entry.control);
        if (control.status !== 200 || !control.text.includes(withheld)) notReached.push(`${route} (${entry.control} -> ${control.status})`);
      }
      for (const [route, entry] of Object.entries(P1_NOT_EXERCISED)) {
        const path = entry.path(f);
        for (const as of [undefined, "nonent"]) {
          const r = await call(route, path, as);
          if (r.text.includes(withheld)) leaked.push(`${route} (${as ?? "anon"})`);
        }
        // The tripwire asks the viewer most likely to be shown the drink: the creator, and the buyer too.
        for (const as of ["creator", "buyer"]) {
          const owner = await call(route, path, as);
          if (owner.text.includes(withheld)) nowReached.push(`${route} (${as})`);
        }
      }
      assert.deepEqual(broken, [], "these routes answered 5xx -- the sweep proves nothing about them until they answer");
      assert.deepEqual(leaked, [], "these routes named the withheld premium drink to a viewer not entitled to it");
      assert.deepEqual(notReached, [],
        "these EXERCISED routes no longer show the withheld drink to their entitled control. Either the gate now hides it " +
        "from the people who paid (a broken feature), or the fixture stopped reaching the route -- fix whichever it is; do " +
        "not move the route to P1_NOT_EXERCISED to make this pass");
      assert.deepEqual(nowReached, [],
        "the fixture now reaches these NOT_EXERCISED routes -- move each to P1_EXERCISED with a control, so the list does not understate coverage");
    } finally {
      await local.query(`DELETE FROM custom_drinks WHERE id = $1`, [f.customDrink]);
      await local.query(`DELETE FROM drink_gifts WHERE gift_code = $1`, [f.gift]);
      await local.query(`DELETE FROM drink_collection_checkout_sessions WHERE id = $1`, [f.collectionCheckout]);
      await local.query(`DELETE FROM drink_bundle_checkout_sessions WHERE id = $1`, [f.bundleCheckout]);
      await local.query(`DELETE FROM creator_drops WHERE id = $1`, [f.drop]);
      await local.query(`UPDATE drink_recipes SET remixed_from_slug = $2 WHERE slug = $1`, [withheld, parentBefore]);
      await local.query(`DELETE FROM drink_events WHERE slug = $1`, [withheld]);
      await local.query(`DELETE FROM drink_challenge_submissions WHERE drink_slug = $1`, [withheld]);
      await local.query(`DELETE FROM drink_challenges WHERE slug = $1`, [f.challenge]);
      await local.query(`DELETE FROM drink_collection_items WHERE drink_slug = $1`, [f.child]);
      await local.query(`DELETE FROM drink_recipes WHERE slug = $1`, [f.child]);
    }
  });

  // ---- C: the 53 GETs on this router that no sweep above could see ------------------------------------------
  //
  // S0 and P0 enumerate routes by reading drinks.ts's SOURCE TEXT. But drinks.ts also hands its router to
  // `registerCampaignRoutes`, `registerDashboardRoutes`, `registerPlaybookRoutes` and `registerRolloutRoutes`
  // (server/routes/drinks/*.ts), and those register 53 more GETs under the same /api/drinks prefix. "Every GET
  // in drinks.ts is classified" was true and was not the claim anybody read it as: the router serves 118 GETs,
  // and until this section the sweeps could name 65 of them. Found 2026-12-04 by asking which files call
  // `r.get` on this router rather than which routes drinks.ts declares.
  //
  // Most of the 53 are `requireAuth` creator dashboards that select by `req.user.id`. Five are `optionalAuth`,
  // and one of those -- GET /campaigns/:slug -- serializes a campaign's linked collections, drops, challenges and
  // posts: three of which can point at a challenge built on a paid drink, the row that has leaked
  // `originalDrinkSlug` on four routes already. So the fixture is a public campaign linking every target type
  // that can carry the withheld drink's world, and the sweep calls all 53.
  const SUBROUTER_FILES = ["campaign-routes.ts", "dashboard-routes.ts", "playbook-routes.ts", "rollout-routes.ts"];
  type CFixture = { campaignId: string; campaignSlug: string; challenge: string; drop: string; post: string };
  const C_ROUTES: Record<string, (f: CFixture) => string> = {
    // campaign-routes.ts
    "/campaigns": () => "/campaigns",
    "/campaigns/creator/:userId": () => `/campaigns/creator/${ids.creator}`,
    "/campaigns/featured": () => "/campaigns/featured",
    "/creator-dashboard/pinned-campaign": () => "/creator-dashboard/pinned-campaign",
    "/creator-dashboard/pinned-campaign-analytics": () => "/creator-dashboard/pinned-campaign-analytics",
    // dashboard-routes.ts
    "/creator-dashboard/campaign-analytics": () => "/creator-dashboard/campaign-analytics",
    "/creator-dashboard/campaign-funnel-bottlenecks": () => "/creator-dashboard/campaign-funnel-bottlenecks",
    "/creator-dashboard/campaign-experiment-library": () => "/creator-dashboard/campaign-experiment-library",
    "/creator-dashboard/campaign-fix-matching": () => "/creator-dashboard/campaign-fix-matching",
    "/creator-dashboard/campaign-rollout-analytics": () => "/creator-dashboard/campaign-rollout-analytics",
    "/creator-dashboard/campaign-rollout-advisor": () => "/creator-dashboard/campaign-rollout-advisor",
    "/creator-dashboard/campaign-timing-advisor": () => "/creator-dashboard/campaign-timing-advisor",
    "/creator-dashboard/campaign-launch-readiness": () => "/creator-dashboard/campaign-launch-readiness",
    "/creator-dashboard/campaign-unlock-alerts": () => "/creator-dashboard/campaign-unlock-alerts",
    "/creator-dashboard/campaign-surface-attribution": () => "/creator-dashboard/campaign-surface-attribution",
    "/creator-dashboard/campaign-benchmarks": () => "/creator-dashboard/campaign-benchmarks",
    "/creator-dashboard/campaign-audience-fit": () => "/creator-dashboard/campaign-audience-fit",
    "/creator-dashboard/campaign-weekly-digest": () => "/creator-dashboard/campaign-weekly-digest",
    "/creator-dashboard/campaign-health": () => "/creator-dashboard/campaign-health",
    "/creator-dashboard/campaign-recovery-plans": () => "/creator-dashboard/campaign-recovery-plans",
    "/creator-dashboard/campaign-recommendations": () => "/creator-dashboard/campaign-recommendations",
    "/creator-dashboard/campaign-lifecycle-suggestions": () => "/creator-dashboard/campaign-lifecycle-suggestions",
    "/creator-dashboard/campaign-action-center": () => "/creator-dashboard/campaign-action-center",
    "/creator-dashboard/campaign-retrospectives": () => "/creator-dashboard/campaign-retrospectives",
    "/creator-dashboard/drop-analytics": () => "/creator-dashboard/drop-analytics",
    "/creator-dashboard/sales": () => "/creator-dashboard/sales",
    "/creator-dashboard/orders": () => "/creator-dashboard/orders",
    "/creator-dashboard/finance": () => "/creator-dashboard/finance",
    "/creator-dashboard/membership": () => "/creator-dashboard/membership",
    "/creator-dashboard/conversions": () => "/creator-dashboard/conversions",
    "/creator-dashboard/promotions": () => "/creator-dashboard/promotions",
    // playbook-routes.ts
    "/creator-dashboard/campaign-playbook-profiles": () => "/creator-dashboard/campaign-playbook-profiles",
    "/creator-dashboard/campaign-playbook-lineage": () => "/creator-dashboard/campaign-playbook-lineage",
    "/creator-dashboard/campaign-playbook-fit": () => "/creator-dashboard/campaign-playbook-fit",
    "/creator-dashboard/campaign-playbook-outcomes": () => "/creator-dashboard/campaign-playbook-outcomes",
    "/creator-dashboard/campaign-playbook-effectiveness": () => "/creator-dashboard/campaign-playbook-effectiveness",
    "/creator-dashboard/campaign-playbook-drift": () => "/creator-dashboard/campaign-playbook-drift",
    "/campaigns/:id/playbook-fit": (f) => `/campaigns/${f.campaignId}/playbook-fit`,
    "/campaigns/:id/playbook-onboarding": (f) => `/campaigns/${f.campaignId}/playbook-onboarding`,
    "/campaigns/:id/playbook-drift": (f) => `/campaigns/${f.campaignId}/playbook-drift`,
    // rollout-routes.ts
    "/campaigns/:id/rollout": (f) => `/campaigns/${f.campaignId}/rollout`,
    "/campaigns/:id/rollout-timeline": (f) => `/campaigns/${f.campaignId}/rollout-timeline`,
    "/campaigns/:id/stage-recaps": (f) => `/campaigns/${f.campaignId}/stage-recaps`,
    "/creator-dashboard/campaign-rollout-timeline": () => "/creator-dashboard/campaign-rollout-timeline",
    "/creator-dashboard/campaign-stage-recaps": () => "/creator-dashboard/campaign-stage-recaps",
    "/campaigns/:id/experiments": (f) => `/campaigns/${f.campaignId}/experiments`,
    "/campaigns/following": () => "/campaigns/following",
    "/campaigns/:id/follow-status": (f) => `/campaigns/${f.campaignId}/follow-status`,
    "/campaigns/:id/variants": (f) => `/campaigns/${f.campaignId}/variants`,
    "/campaigns/:id/goals": (f) => `/campaigns/${f.campaignId}/goals`,
    "/campaigns/:id/retrospective": (f) => `/campaigns/${f.campaignId}/retrospective`,
    "/campaigns/:slug": (f) => `/campaigns/${f.campaignSlug}`,
    "/campaign-templates": () => "/campaign-templates",
  };

  // Routes that correctly answer their own creator with something other than 200 in this fixture, each with the
  // body measured on 2026-12-04. Everything else must answer the creator 200, which is what proves C1 ran it.
  const C_OWNER_NOT_200: Record<string, string> = {
    "/campaigns/:id/retrospective": "400: Retrospectives are only available after a campaign has ended or been archived.",
    "/campaigns/:id/playbook-drift": "404: Campaign does not have an applied playbook.",
  };

  test("C0 every GET the four subrouters register on this router is swept, and the list names nothing they no longer declare", async () => {
    const { readFile } = await import("node:fs/promises");
    // Which files to read is itself checked: every `registerXRoutes(r, ...)` drinks.ts calls must be one of
    // SUBROUTER_FILES, so a fifth subrouter added tomorrow fails here instead of joining the 53 nobody saw.
    const drinksSource = await readFile(new URL("./drinks.ts", import.meta.url), "utf8");
    const registrations = [...drinksSource.matchAll(/^\s*register(\w+)Routes\(\s*r\b/gm)].map((m) => m[1]);
    const imported = [...drinksSource.matchAll(/import\s*\{\s*register(\w+)Routes\s*\}\s*from\s*["']\.\/drinks\/([\w-]+)["']/g)]
      .map((m) => [m[1], `${m[2]}.ts`] as const);
    assert.ok(registrations.length >= 4, `found only ${registrations.length} subrouter registrations -- the pattern stopped matching`);
    assert.deepEqual(
      registrations.map((name) => imported.find(([n]) => n === name)?.[1] ?? `register${name}Routes (no ./drinks/ import found)`).sort(),
      [...SUBROUTER_FILES].sort(),
      "drinks.ts registers a subrouter this sweep does not read -- add its file to SUBROUTER_FILES and its GETs to C_ROUTES",
    );
    const declared: string[] = [];
    for (const file of SUBROUTER_FILES) {
      const source = await readFile(new URL(`./drinks/${file}`, import.meta.url), "utf8");
      declared.push(...[...source.matchAll(/\br\.get\(\s*["'`](\/[^"'`?]*)["'`]/g)].map((m) => m[1]));
    }
    // The other half of how sixteen names went missing: a subrouter takes what it needs from `ctx`, which is
    // `any`, so destructuring a key the context never sets is not a type error -- it is `undefined`, and a
    // ReferenceError's quieter twin. Checked from source: every name a subrouter destructures must be a key
    // getDrinksRouteContext() returns. (The names it never destructured at all are what tsc's "Cannot find
    // name" reports; that is guarded where tsc runs, not here.)
    const ctxBody = /function getDrinksRouteContext\(\) \{\s*return \{([\s\S]*?)\n  \};\n\}/.exec(drinksSource)?.[1] ?? "";
    const ctxKeys = new Set([...ctxBody.matchAll(/^\s+([A-Za-z_$][\w$]*),\s*$/gm)].map((m) => m[1]));
    assert.ok(ctxKeys.size >= 140, `read only ${ctxKeys.size} keys from getDrinksRouteContext -- the pattern stopped matching`);
    for (const file of SUBROUTER_FILES) {
      const source = await readFile(new URL(`./drinks/${file}`, import.meta.url), "utf8");
      const body = /const \{([\s\S]*?)\} = ctx\b/.exec(source)?.[1];
      assert.ok(body, `${file}: could not find its \`const { ... } = ctx\` -- the pattern stopped matching`);
      const names = [...body.matchAll(/^\s+([A-Za-z_$][\w$]*),?\s*$/gm)].map((m) => m[1]);
      assert.ok(names.length >= 10, `${file}: read only ${names.length} destructured names`);
      assert.deepEqual(names.filter((n) => !ctxKeys.has(n)), [], `${file} destructures names getDrinksRouteContext() never sets -- each is undefined at runtime`);
    }

    // 53 measured on 2026-12-04. A floor so a broken pattern cannot pass by matching nothing; it may only grow.
    assert.ok(declared.length >= 53, `the scan found only ${declared.length} subrouter GETs -- the pattern stopped matching`);
    assert.deepEqual(declared.filter((r, i) => declared.indexOf(r) !== i), [], "a subrouter GET is declared twice");
    assert.deepEqual(declared.filter((r) => !(r in C_ROUTES)).sort(), [], "these subrouter GETs are not swept -- add each to C_ROUTES");
    assert.deepEqual(Object.keys(C_ROUTES).filter((r) => !declared.includes(r)).sort(), [], "these C_ROUTES entries name routes no subrouter declares");
  });

  test("C1 the withheld slug appears in none of the 53, and the campaign really carries the withheld drink's world", async () => {
    const withheld = slugsOf("prem")[2];
    const f: CFixture = { campaignId: "", campaignSlug: "p24-csweep-campaign", challenge: "p24-csweep-challenge", drop: "", post: "" };
    await local.query(
      `INSERT INTO drink_challenges (slug, title, description, original_drink_slug, starts_at, ends_at, is_active)
       VALUES ($1, 'csweep challenge', 'c', $2, now() - interval '1 day', now() + interval '30 days', true)`,
      [f.challenge, withheld],
    );
    const challengeId = (await local.query(`SELECT id FROM drink_challenges WHERE slug = $1`, [f.challenge])).rows[0].id;
    await local.query(
      `INSERT INTO drink_challenge_submissions (challenge_id, user_id, drink_slug) VALUES ($1, $2, $3)`,
      [challengeId, ids.creator, withheld],
    );
    f.drop = (await local.query(
      `INSERT INTO creator_drops (creator_user_id, title, scheduled_for, linked_collection_id, linked_challenge_id)
       VALUES ($1, 'p24 csweep drop', now() - interval '1 hour', $2, $3) RETURNING id`,
      [ids.creator, col.prem, challengeId],
    )).rows[0].id;
    f.post = (await local.query(
      `INSERT INTO creator_posts (creator_user_id, title, body, linked_collection_id, linked_challenge_id)
       VALUES ($1, 'p24 csweep post', 'b', $2, $3) RETURNING id`,
      [ids.creator, col.prem, challengeId],
    )).rows[0].id;
    f.campaignId = (await local.query(
      `INSERT INTO creator_campaigns (creator_user_id, slug, name, visibility, is_active, starts_at, ends_at)
       VALUES ($1, $2, 'p24 csweep campaign', 'public', true, now() - interval '1 day', now() + interval '30 days') RETURNING id`,
      [ids.creator, f.campaignSlug],
    )).rows[0].id;
    for (const [i, [targetType, targetId]] of ([
      ["collection", col.prem], ["drop", f.drop], ["challenge", challengeId], ["post", f.post],
    ] as const).entries()) {
      await local.query(
        `INSERT INTO creator_campaign_links (campaign_id, target_type, target_id, sort_order) VALUES ($1, $2, $3, $4)`,
        [f.campaignId, targetType, targetId, i],
      );
    }
    try {
      const leaked: string[] = [];
      const broken: string[] = [];
      const ownerRefused: string[] = [];
      const nowReached: string[] = [];
      let answered = 0;
      for (const [route, path] of Object.entries(C_ROUTES)) {
        for (const as of [undefined, "nonent", "creator", "buyer"]) {
          const r = await get(path(f), as);
          const who = `${route} (${as ?? "anon"})`;
          // A 5xx is REPORTED for every viewer, the owner included. That is the half that matters most here:
          // each ReferenceError this section found fired only on the path a campaign's own creator takes, so a
          // sweep that asked only the anonymous and non-entitled viewers -- which is all S and P1 ask -- would
          // have passed over every one of them.
          if (r.status >= 500 || r.status === 0) { broken.push(`${who} -> ${r.status} ${r.text.slice(0, 160)}`); continue; }
          if (r.status === 200) answered += 1;
          if (r.text.includes(withheld)) (as === "creator" || as === "buyer" ? nowReached : leaked).push(who);
          if (as === "creator" && r.status !== 200 && !(route in C_OWNER_NOT_200)) ownerRefused.push(`${who} -> ${r.status} ${r.text.slice(0, 160)}`);
        }
      }
      assert.deepEqual(broken, [], "these routes answered 5xx -- the sweep proves nothing about them, and a member taking that path gets an error page");
      assert.deepEqual(leaked, [], "these routes named the withheld premium drink to a viewer not entitled to it");
      // Every route must actually RUN for its owner, or its clean answers above are the #1558 failure again.
      assert.deepEqual(ownerRefused, [], "these routes did not answer their own creator 200 -- the fixture is not reaching them, or the route is broken");
      assert.deepEqual(nowReached, [],
        "the fixture now reaches the withheld drink through these routes for an entitled viewer -- the subrouters serialized no drink slug for " +
          "anyone when this sweep was written, so a slug appearing is new: give the route a non-entitled assertion of its own, as P1_EXERCISED does");
      // MEASURED 2026-12-04: 53 routes x 4 viewers = 212 calls, and 142 answer 200. Anonymous gets 401 on the
      // 48 requireAuth routes; the two other members get 404 from the 10 `/campaigns/:id/...` owner routes; the
      // creator gets the two C_OWNER_NOT_200 answers. 212 - 48 - 20 - 2 = 142. The first version of this line
      // said 150 from arithmetic and failed on its own floor, which is the floor doing its job. Observed, and
      // it may only grow.
      assert.ok(answered >= 142, `only ${answered} of 212 calls answered 200 -- the sweep is exercising less than it used to`);

      // THE POPULATED-RESPONSE CHECK, the #1558 discipline. The one route here whose payload could carry the
      // withheld drink's world is the campaign page: it serializes a linked collection, drop, challenge and
      // post, and the drop, the challenge and the post all point at the challenge built on the withheld drink.
      // Its clean answer is evidence only if every one of those serializers actually ran for the anonymous
      // viewer. Without this, a mutation that spreads the whole challenge row into the campaign's linked
      // challenges passes the sweep whenever the link insert is missing.
      const page = await get(`/campaigns/${f.campaignSlug}`);
      assert.equal(page.status, 200, page.text);
      // Asked per SERIALIZER, not of the page text. The first version checked `page.text.includes(slug)` and
      // a mutation proved it vacuous: with the challenge link removed from the fixture, the challenge's slug
      // still reached the page through the drop's and the post's own `linkedChallenge`, so the check passed
      // while the campaign-challenges serializer it was meant to prove had run on nothing.
      const linked = page.json?.linkedContent ?? {};
      for (const [list, key, marker] of [
        ["collections", "id", col.prem], ["drops", "id", f.drop], ["challenges", "slug", f.challenge], ["posts", "id", f.post],
      ] as const) {
        assert.ok(
          (linked[list] ?? []).some((item: any) => item?.[key] === marker),
          `the anonymous campaign page's linkedContent.${list} does not carry the fixture's entry -- that serializer ran on nothing, so its clean sweep proves nothing`,
        );
      }
    } finally {
      await local.query(`DELETE FROM creator_campaigns WHERE id = $1`, [f.campaignId]);
      await local.query(`DELETE FROM creator_posts WHERE id = $1`, [f.post]);
      await local.query(`DELETE FROM creator_drops WHERE id = $1`, [f.drop]);
      await local.query(`DELETE FROM drink_challenge_submissions WHERE challenge_id = $1`, [challengeId]);
      await local.query(`DELETE FROM drink_challenges WHERE id = $1`, [challengeId]);
    }
  });

  // C2: the three writes a member or creator actually makes on campaigns, each of which called a name nobody
  // handed the subrouter. C1 sweeps GETs; these are the journeys behind them. Before the fix: creating a
  // campaign 500'd on `validateCreatorCampaignLinks`, editing one on the same, and following one on
  // `resolveCreatorCampaignSurface` -- for every member, on every campaign, since 2026-03-23.
  test("C2 a creator can create and edit a campaign, and a member can follow it", async () => {
    const send = async (method: string, path: string, as: string, body: unknown) => {
      const res = await fetch(`${base()}${path}`, {
        method,
        headers: { "content-type": "application/json", ...testAuthHeader(ids[as]) },
        body: JSON.stringify(body),
      });
      const text = await res.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch { /* non-json */ }
      return { status: res.status, text, json };
    };
    const slug = "p24-c2-campaign";
    let campaignId = "";
    try {
      const created = await send("POST", "/campaigns", "creator", {
        slug, name: "c2 campaign", visibility: "public",
        links: [{ targetType: "collection", targetId: col.prem, sortOrder: 0 }],
      });
      assert.ok(created.status >= 200 && created.status < 300, `create: ${created.status} ${created.text}`);
      campaignId = (await local.query(`SELECT id FROM creator_campaigns WHERE slug = $1`, [slug])).rows[0]?.id ?? "";
      assert.ok(campaignId, "the campaign row was not written");
      assert.equal(
        (await local.query(`SELECT count(*)::int AS n FROM creator_campaign_links WHERE campaign_id = $1`, [campaignId])).rows[0].n, 1,
        "the link the creator asked for was not written",
      );

      const edited = await send("PATCH", `/campaigns/${campaignId}`, "creator", {
        slug, name: "c2 campaign renamed", visibility: "public", links: [],
      });
      assert.ok(edited.status >= 200 && edited.status < 300, `edit: ${edited.status} ${edited.text}`);
      assert.equal((await local.query(`SELECT name FROM creator_campaigns WHERE id = $1`, [campaignId])).rows[0].name, "c2 campaign renamed");

      const followed = await send("POST", `/campaigns/${campaignId}/follow`, "nonent", {});
      assert.ok(followed.status >= 200 && followed.status < 300, `follow: ${followed.status} ${followed.text}`);
      assert.equal(
        (await local.query(`SELECT count(*)::int AS n FROM creator_campaign_follows WHERE campaign_id = $1 AND user_id = $2`, [campaignId, ids.nonent])).rows[0].n, 1,
        "the follow was not written",
      );
    } finally {
      await local.query(`DELETE FROM creator_campaigns WHERE slug = $1`, [slug]);
    }
  });

  // C3 and C4 are Codex's two P2s on #1576. Wiring the missing names did not only restore features; it let two
  // handlers run that had never run, and each had a defect nobody could have seen while it threw first.
  const sendAs = async (method: string, path: string, as: string, body: unknown) => {
    const res = await fetch(`${base()}${path}`, {
      method,
      headers: { "content-type": "application/json", ...testAuthHeader(ids[as]) },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* non-json */ }
    return { status: res.status, text, json };
  };

  test("C3 cloning a campaign that links a post does not publish a '(Draft)' copy of it", async () => {
    const slug = "p24-c3-source";
    const postId = (await local.query(
      `INSERT INTO creator_posts (creator_user_id, title, body, visibility) VALUES ($1, 'c3 public post', 'b', 'public') RETURNING id`,
      [ids.creator],
    )).rows[0].id;
    const campaignId = (await local.query(
      `INSERT INTO creator_campaigns (creator_user_id, slug, name, visibility, is_active) VALUES ($1, $2, 'c3 source', 'public', true) RETURNING id`,
      [ids.creator, slug],
    )).rows[0].id;
    await local.query(`INSERT INTO creator_campaign_links (campaign_id, target_type, target_id, sort_order) VALUES ($1, 'post', $2, 0)`, [campaignId, postId]);
    const counts = async () => (await local.query(
      `SELECT (SELECT count(*)::int FROM creator_campaigns WHERE creator_user_id = $1) AS campaigns,
              (SELECT count(*)::int FROM creator_posts WHERE creator_user_id = $1) AS posts`, [ids.creator],
    )).rows[0];
    try {
      const before = await counts();
      // The default copies linked drafts. Refused, and refused before anything is written.
      const refused = await sendAs("POST", `/campaigns/${campaignId}/clone`, "creator", { newSlug: "p24-c3-copy-a" });
      assert.equal(refused.status, 409, refused.text);
      assert.equal(refused.json?.code, "LINKED_DRAFTS_WOULD_PUBLISH");
      assert.deepEqual(await counts(), before, "a refused clone must leave no campaign and no post behind");
      const feed = await get("/creator-posts/feed");
      assert.equal(feed.status, 200, feed.text);
      assert.ok(!feed.text.includes("(Draft)"), "a '(Draft)' post reached the public feed");

      // Without linked drafts, cloning still works -- the feature is not switched off, only the publishing copy.
      const cloned = await sendAs("POST", `/campaigns/${campaignId}/clone`, "creator", { newSlug: "p24-c3-copy-b", copyLinkedDrafts: false });
      assert.equal(cloned.status, 201, cloned.text);
      const after = await counts();
      assert.equal(after.campaigns, before.campaigns + 1, "the clone was not written");
      assert.equal(after.posts, before.posts, "a clone without linked drafts must not copy the post");
    } finally {
      await local.query(`DELETE FROM creator_campaigns WHERE creator_user_id = $1 AND slug LIKE 'p24-c3-%'`, [ids.creator]);
      await local.query(`DELETE FROM creator_posts WHERE creator_user_id = $1 AND title LIKE 'c3 %'`, [ids.creator]);
    }
  });

  test("C4 delaying the follower unlock cannot move it past the public unlock", async () => {
    const day = 24 * 60 * 60 * 1000;
    const followersAt = new Date(Date.now() + day);
    const publicAt = new Date(Date.now() + 2.5 * day);
    const campaignId = (await local.query(
      `INSERT INTO creator_campaigns (creator_user_id, slug, name, visibility, is_active, starts_at, rollout_mode, starts_with_audience,
                                      unlock_followers_at, unlock_public_at, is_rollout_active)
       VALUES ($1, 'p24-c4', 'c4', 'public', true, now() - interval '1 hour', 'members_first', 'members', $2, $3, true) RETURNING id`,
      [ids.creator, followersAt, publicAt],
    )).rows[0].id;
    const followers = async () => new Date((await local.query(`SELECT unlock_followers_at FROM creator_campaigns WHERE id = $1`, [campaignId])).rows[0].unlock_followers_at).getTime();
    try {
      // 1 day + 48h = 3 days, past the public unlock at 2.5 days: refused, nothing moved.
      const crossing = await sendAs("POST", `/campaigns/${campaignId}/unlock-controls/delay`, "creator", { hours: 48 });
      assert.equal(crossing.status, 409, crossing.text);
      assert.equal(crossing.json?.code, "UNLOCK_DELAY_CROSSES_NEXT_STAGE");
      assert.equal(await followers(), followersAt.getTime(), "a refused delay must not move the unlock");
      // 1 day + 24h = 2 days, still before the public unlock: allowed, and it moves.
      const ok = await sendAs("POST", `/campaigns/${campaignId}/unlock-controls/delay`, "creator", { hours: 24 });
      assert.equal(ok.status, 200, ok.text);
      assert.ok(await followers() > followersAt.getTime(), "the allowed delay did not move the follower unlock");
      assert.ok(await followers() <= publicAt.getTime(), "the follower unlock must still come before the public one");
    } finally {
      await local.query(`DELETE FROM creator_campaigns WHERE id = $1`, [campaignId]);
    }
  });

  // C5, Codex's third P2 on #1576. A template is a JSON snapshot: a drop it copies can link a collection that has
  // since become member-only, which a public drop may not link. That check ran after the campaign row was written,
  // so each attempt left an inactive campaign behind and answered 500.
  test("C5 a template whose drop no longer validates is refused, and leaves nothing behind", async () => {
    const colId = (await local.query(
      `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
       VALUES ($1, 'c5 col', 'x', true, 'public', false, 0) RETURNING id`, [ids.creator],
    )).rows[0].id;
    const dropId = (await local.query(
      `INSERT INTO creator_drops (creator_user_id, title, scheduled_for, visibility, linked_collection_id)
       VALUES ($1, 'c5 drop', now() + interval '2 days', 'public', $2) RETURNING id`, [ids.creator, colId],
    )).rows[0].id;
    const campaignId = (await local.query(
      `INSERT INTO creator_campaigns (creator_user_id, slug, name, visibility, is_active) VALUES ($1, 'p24-c5-source', 'c5 source', 'public', true) RETURNING id`,
      [ids.creator],
    )).rows[0].id;
    await local.query(`INSERT INTO creator_campaign_links (campaign_id, target_type, target_id, sort_order) VALUES ($1, 'drop', $2, 0)`, [campaignId, dropId]);
    const counts = async () => (await local.query(
      `SELECT (SELECT count(*)::int FROM creator_campaigns WHERE creator_user_id = $1) AS campaigns,
              (SELECT count(*)::int FROM creator_drops WHERE creator_user_id = $1) AS drops`, [ids.creator],
    )).rows[0];
    try {
      const saved = await sendAs("POST", `/campaigns/${campaignId}/save-template`, "creator", { templateName: "c5 template" });
      assert.ok(saved.status >= 200 && saved.status < 300, `save-template: ${saved.status} ${saved.text}`);
      const templateId = (await local.query(`SELECT id FROM creator_campaign_templates WHERE creator_user_id = $1 AND name = 'c5 template'`, [ids.creator])).rows[0]?.id;
      assert.ok(templateId, "the template was not written");

      // The snapshot goes stale: the collection becomes member-only, which a public drop may not link.
      await local.query(`UPDATE drink_collections SET access_type = 'membership_only', is_premium = true WHERE id = $1`, [colId]);
      const before = await counts();
      const refused = await sendAs("POST", `/campaign-templates/${templateId}/create-campaign`, "creator", { newSlug: "p24-c5-from-template" });
      assert.equal(refused.status, 409, refused.text);
      assert.equal(refused.json?.code, "LINKED_DRAFT_NO_LONGER_VALID");
      assert.deepEqual(await counts(), before, "a refused instantiation must leave no campaign and no drop behind");

      // Without linked drafts the same template still makes a campaign.
      const ok = await sendAs("POST", `/campaign-templates/${templateId}/create-campaign`, "creator", { newSlug: "p24-c5-from-template", copyLinkedDrafts: false });
      assert.ok(ok.status >= 200 && ok.status < 300, `create without drafts: ${ok.status} ${ok.text}`);
      assert.equal((await counts()).campaigns, before.campaigns + 1);
    } finally {
      await local.query(`DELETE FROM creator_campaign_templates WHERE creator_user_id = $1 AND name = 'c5 template'`, [ids.creator]);
      await local.query(`DELETE FROM creator_campaigns WHERE creator_user_id = $1 AND slug LIKE 'p24-c5-%'`, [ids.creator]);
      await local.query(`DELETE FROM creator_drops WHERE creator_user_id = $1 AND title LIKE 'c5 drop%'`, [ids.creator]);
      await local.query(`DELETE FROM drink_collections WHERE id = $1`, [colId]);
    }
  });

  // C6, Codex on #1790. C5's refusal is written for the creator, and the template path wraps it into the 409. It used to wrap ANY failure
  // the same way, so a database error while checking a drop's link reached the creator inside "A drop in this template no longer
  // validates (...)". Now only a refusal is told; a failure to check is the route's 500, with its text in the log.
  test("C6 a database failure while checking a template's drop is a 500 whose answer carries none of the error's text", async () => {
    const colId = (await local.query(
      `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
       VALUES ($1, 'c6 col', 'x', true, 'public', false, 0) RETURNING id`, [ids.creator],
    )).rows[0].id;
    const dropId = (await local.query(
      `INSERT INTO creator_drops (creator_user_id, title, scheduled_for, visibility, linked_collection_id)
       VALUES ($1, 'c6 drop', now() + interval '2 days', 'public', $2) RETURNING id`, [ids.creator, colId],
    )).rows[0].id;
    const campaignId = (await local.query(
      `INSERT INTO creator_campaigns (creator_user_id, slug, name, visibility, is_active) VALUES ($1, 'p24-c6-source', 'c6 source', 'public', true) RETURNING id`,
      [ids.creator],
    )).rows[0].id;
    await local.query(`INSERT INTO creator_campaign_links (campaign_id, target_type, target_id, sort_order) VALUES ($1, 'drop', $2, 0)`, [campaignId, dropId]);
    const counts = async () => (await local.query(
      `SELECT (SELECT count(*)::int FROM creator_campaigns WHERE creator_user_id = $1) AS campaigns,
              (SELECT count(*)::int FROM creator_drops WHERE creator_user_id = $1) AS drops`, [ids.creator],
    )).rows[0];
    const CANARY = `c6_canary_${Date.now().toString(36)}`;
    let failed = 0;
    try {
      const saved = await sendAs("POST", `/campaigns/${campaignId}/save-template`, "creator", { templateName: "c6 template" });
      assert.ok(saved.status >= 200 && saved.status < 300, `save-template: ${saved.status} ${saved.text}`);
      const templateId = (await local.query(`SELECT id FROM creator_campaign_templates WHERE creator_user_id = $1 AND name = 'c6 template'`, [ids.creator])).rows[0]?.id;
      assert.ok(templateId, "the template was not written");
      const before = await counts();
      // The validator's linked-collection lookup, and nothing else: every read before it (template, ownership, schema) succeeds.
      failQuery = {
        match: /select "id", "is_public", "access_type" from "drink_collections"/i,
        error: () => { failed += 1; return Object.assign(new Error(`relation "${CANARY}" does not exist`), { code: "42P01", detail: CANARY }); },
      };
      const res = await sendAs("POST", `/campaign-templates/${templateId}/create-campaign`, "creator", { newSlug: "p24-c6-from-template" });
      failQuery = null;
      assert.equal(failed, 1, "the injected failure never fired: the lookup's SQL changed, so this test checked nothing -- update `match`");
      assert.equal(res.status, 500, res.text);
      assert.ok(!res.text.includes(CANARY), `the answer carries the database error's text: ${res.text}`);
      assert.deepEqual(await counts(), before, "a failed instantiation must leave no campaign and no drop behind");
    } finally {
      failQuery = null;
      await local.query(`DELETE FROM creator_campaign_templates WHERE creator_user_id = $1 AND name = 'c6 template'`, [ids.creator]);
      await local.query(`DELETE FROM creator_campaigns WHERE creator_user_id = $1 AND slug LIKE 'p24-c6-%'`, [ids.creator]);
      await local.query(`DELETE FROM creator_drops WHERE creator_user_id = $1 AND title LIKE 'c6 drop%'`, [ids.creator]);
      await local.query(`DELETE FROM drink_collections WHERE id = $1`, [colId]);
    }
  });

  // C7: a drop whose link does not hold is the creator's own mistake. POST /drops and PATCH /drops/:id answered it with 500
  // "Failed to create creator drop", so the creator never learned what to fix; now it is a 400 with the reason, and nothing is written.
  test("C7 a drop linking another creator's collection is a 400 with the reason, on create and on edit", async () => {
    const foreign = (await local.query(
      `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
       VALUES ($1, 'c7 foreign', 'x', true, 'public', false, 0) RETURNING id`, [ids.buyer],
    )).rows[0].id;
    const own = (await local.query(
      `INSERT INTO drink_collections (user_id, name, description, is_public, access_type, is_premium, price_cents)
       VALUES ($1, 'c7 own', 'x', true, 'public', false, 0) RETURNING id`, [ids.creator],
    )).rows[0].id;
    const drops = async () => (await local.query(`SELECT id, linked_collection_id FROM creator_drops WHERE creator_user_id = $1 AND title LIKE 'c7 drop%'`, [ids.creator])).rows;
    const when = new Date(Date.now() + 3 * 86_400_000).toISOString();
    try {
      const refused = await sendAs("POST", "/drops", "creator", { title: "c7 drop", dropType: "collection_launch", scheduledFor: when, linkedCollectionId: foreign });
      assert.equal(refused.status, 400, refused.text);
      assert.equal(refused.json?.code, "DROP_LINK_REFUSED");
      assert.match(refused.json?.error ?? "", /Linked collection must belong to the creator/);
      assert.deepEqual(await drops(), [], "a refused drop must not be written");

      const created = await sendAs("POST", "/drops", "creator", { title: "c7 drop", dropType: "collection_launch", scheduledFor: when, linkedCollectionId: own });
      assert.ok(created.status >= 200 && created.status < 300, `create: ${created.status} ${created.text}`);
      const [row] = await drops();
      assert.ok(row, "the valid drop was not written");

      const edit = await sendAs("PATCH", `/drops/${row.id}`, "creator", { linkedCollectionId: foreign });
      assert.equal(edit.status, 400, edit.text);
      assert.equal(edit.json?.code, "DROP_LINK_REFUSED");
      assert.equal((await drops())[0].linked_collection_id, own, "a refused edit must not move the link");
    } finally {
      await local.query(`DELETE FROM creator_drops WHERE creator_user_id = $1 AND title LIKE 'c7 drop%'`, [ids.creator]);
      await local.query(`DELETE FROM drink_collections WHERE id IN ($1, $2)`, [foreign, own]);
    }
  });

  test("T creating a collection refuses an access setting the edit route refuses, instead of publishing it free", async () => {
    // POST /collections turned any accessType it did not recognise into "public", even beside isPremium: true and a
    // price, so a creator's malformed paid collection was created free and public in their name. PATCH has always
    // refused the same body with a 400 (updateDrinkCollectionBodySchema); create now applies that rule.
    const rows = async (name: string) =>
      (await local.query(`SELECT access_type, is_premium, price_cents, is_public FROM drink_collections WHERE user_id = $1 AND name = $2`, [ids.creator, name])).rows;
    try {
      const refused: Array<[string, Record<string, unknown>]> = [
        ["t-unknown", { accessType: "premium", isPremium: true, priceCents: 500, isPublic: true }],
        ["t-case", { accessType: "Premium_Purchase", priceCents: 500, isPublic: true }],
        ["t-null", { accessType: null, isPremium: true, priceCents: 500, isPublic: true }],
        ["t-flag-string", { isPremium: "true", priceCents: 500, isPublic: true }],
        ["t-price-string", { accessType: "premium_purchase", priceCents: "500", isPublic: true }],
        ["t-price-fraction", { accessType: "premium_purchase", priceCents: 499.5, isPublic: true }],
        ["t-public-string", { isPublic: "false" }],
      ];
      for (const [name, body] of refused) {
        const res = await post("/collections", "creator", { name, ...body });
        assert.equal(res.status, 400, `${name}: ${res.text}`);
        assert.match(JSON.parse(res.text).error, /^Invalid collection payload$/, name);
        assert.deepEqual(await rows(name), [], `${name}: nothing may be written`);
      }

      // The bodies the two client pages send, and the legacy isPremium form, are unchanged.
      const accepted: Array<[string, Record<string, unknown>, { access_type: string; is_premium: boolean; price_cents: number; is_public: boolean }]> = [
        ["t-page-paid", { description: null, isPublic: false, accessType: "premium_purchase", priceCents: 500 }, { access_type: "premium_purchase", is_premium: true, price_cents: 500, is_public: false }],
        ["t-page-members", { description: null, isPublic: false, accessType: "membership_only", priceCents: 0 }, { access_type: "membership_only", is_premium: true, price_cents: 0, is_public: false }],
        ["t-dialog", { description: null, isPublic: true }, { access_type: "public", is_premium: false, price_cents: 0, is_public: true }],
        ["t-no-visibility", {}, { access_type: "public", is_premium: false, price_cents: 0, is_public: false }],
        ["t-legacy-flag", { isPremium: true, priceCents: 300, isPublic: true }, { access_type: "premium_purchase", is_premium: true, price_cents: 300, is_public: true }],
      ];
      for (const [name, body, expected] of accepted) {
        const res = await post("/collections", "creator", { name, ...body });
        assert.equal(res.status, 201, `${name}: ${res.text}`);
        assert.deepEqual(await rows(name), [expected], name);
      }
    } finally {
      await local.query(`DELETE FROM drink_collections WHERE user_id = $1 AND name LIKE 't-%'`, [ids.creator]);
    }
  });

  // GPT on #1536, 2026-12-26 17:37 UTC: a saved collection shows a renamed detox drink under its display name. The row keeps the slug,
  // so nothing a member saved changes. Last in the file, and cleaned up, because F counts the free collection's items.
  test("S a saved detox drink is listed under its display name and keeps its slug", async () => {
    await local.query(`INSERT INTO drink_collection_items (collection_id, drink_slug, added_at) VALUES ($1, 'liver-flush-tonic', now() + interval '1 day')`, [col.free]);
    try {
      const r = await get(`/collections/${col.free}`, "nonent");
      const item = r.json.collection.items.find((i: any) => i.drinkSlug === "liver-flush-tonic");
      assert.ok(item, r.text);
      assert.equal(item.drinkName, "Grapefruit Beet Citrus Juice");
      assert.equal(item.drink?.name, "Grapefruit Beet Citrus Juice");
      assert.ok(!r.text.includes("Liver Flush Tonic"), "the stored name is not in the answer");
      const row = await local.query(`SELECT drink_slug FROM drink_collection_items WHERE collection_id = $1 AND drink_slug = 'liver-flush-tonic'`, [col.free]);
      assert.equal(row.rowCount, 1, "the saved row is unchanged");
    } finally {
      await local.query(`DELETE FROM drink_collection_items WHERE collection_id = $1 AND drink_slug = 'liver-flush-tonic'`, [col.free]);
    }
  });

}
