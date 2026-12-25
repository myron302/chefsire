/**
 * Every member route that stores an image (or video) address other people will load refuses an address that is not a
 * ChefSire upload, and still accepts the two shapes the upload routes hand out (lib/member-media-url).
 *
 * WHY. A member could store `https://their-server/pixel.png` as an avatar, a post picture, a product photo or a store
 * banner, and every viewer's browser then fetched it from their server, which logs the viewer's IP address and browser.
 * GPT's 2026-12-19 13:38 decision on #1536 chose to refuse new outside addresses rather than proxy them.
 *
 * WHAT EACH CASE PROVES, on the real app and the production-shaped database:
 *  1. every outside spelling in OUTSIDE answers 400 `MEDIA_URL_NOT_FIRST_PARTY` and the probe (the rows that call would
 *     write) is byte-identical afterwards;
 *  2. a local upload path and an R2 upload address are each accepted, and the probe then holds that address. So the
 *     refusal is not "this route is broken", and the probe watches the column the route writes.
 * KEPT cases add: a value already stored on that row (an OAuth avatar, a seeded product photo) is accepted unchanged.
 *
 * Not here, on purpose: the drink submission image. It is a paste-a-link field with no upload button, so refusing outside
 * links there removes the feature; that needs a scope decision first (#1536). The catering profile's avatar link IS here:
 * it writes the same `users.avatar` the settings page uploads to, so leaving it open would walk around that check.
 *
 * Real HTTP, the real app, real SQL (CS_TEST_PG_URL; skipped otherwise).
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
const R2_BASE = "https://media.chefsire.test";

/** Outside addresses, including spellings that would normalise into an upload's shape. Each must be refused. */
const OUTSIDE = [
  "https://tracker.example/pixel.png",
  "//tracker.example/uploads/pixel.png",
  "/uploads/../api/users/x/avatar",
  "/uploads/%2e%2e/pixel.png",
  `${R2_BASE}@tracker.example/posts/pixel.png`,
  `${R2_BASE}.tracker.example/posts/pixel.png`,
  "javascript:alert(1)",
  "data:text/html,<b>not an image</b>", // a `data:` value persistDataUri cannot parse comes back unchanged
];
const PNG_1PX = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

if (!PG_URL) {
  test("member media addresses (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  // Only the public base: isR2Configured() stays false (it needs all five R2 variables), so nothing is uploaded, but
  // the address rule recognises the R2 shape exactly as production's publicUrl() builds it.
  process.env.R2_PUBLIC_BASE_URL = R2_BASE;
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "mediaurl");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@mediaurl.invalid/none";
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const uploadsRoot = mkdtempSync(join(tmpdir(), "mediaurl-uploads-"));
  process.env.UPLOADS_DIR = uploadsRoot;
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const insert = makeInsert(local);
  let server: Server;
  test.before(async () => { server = app.listen(0, "127.0.0.1"); await new Promise((r) => server.once("listening", r)); });
  test.after(async () => {
    server?.close();
    await local.end();
    await scratch.drop();
    rmSync(uploadsRoot, { recursive: true, force: true });
  });
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function call(method: string, path: string, as: string, body: unknown) {
    const res = await fetch(base() + path, {
      method, redirect: "manual", signal: AbortSignal.timeout(15_000),
      headers: { ...testAuthHeader(as), "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, text: text.slice(0, 300), json };
  }
  const rows = async (sql: string, ...params: unknown[]) => JSON.stringify((await local.query(sql, params)).rows);

  async function member(label: string, extra: Record<string, unknown> = {}) {
    const tag = `${label}-${randomUUID().slice(0, 8)}`;
    return (await insert("users", { username: tag, email: `${tag}@example.test`, display_name: tag, password: "x", auth_version: 1, ...extra })).id as string;
  }

  // cross-member-create's package body (test-support/cross-member-create/catering-provider.ts).
  const CATERING_PACKAGE = { title: "Brunch", description: "A fixture package description that is long enough", category: "Dinner", pricingModel: "per_person", startingPrice: 30, minimumGuests: 10 };

  type Case = {
    /** Builds the fixture; returns the request for a given address and the probe of the rows it writes. */
    setup(): Promise<{ as: string; method: string; path: string; body(url: string): unknown; probe(): Promise<string>; ok: number[] }>;
    /** Values already on the row that the route must accept unchanged. */
    kept?: string;
  };

  const CASES: Record<string, Case> = {
    "PUT /api/users/:id avatar": {
      kept: "https://lh3.googleusercontent.com/a/oauth-avatar",
      async setup() {
        const me = await member("avatar", { avatar: "https://lh3.googleusercontent.com/a/oauth-avatar" });
        return { as: me, method: "PUT", path: `/api/users/${me}`, body: (url) => ({ avatar: url, bio: "chef" }), ok: [200],
          probe: () => rows(`SELECT avatar FROM users WHERE id = $1`, me) };
      },
    },
    "PUT /api/catering/users/:id/profile avatar": {
      kept: "https://lh3.googleusercontent.com/a/caterer",
      async setup() {
        const me = await member("caterprof", { avatar: "https://lh3.googleusercontent.com/a/caterer" });
        return { as: me, method: "PUT", path: `/api/catering/users/${me}/profile`, ok: [200],
          body: (url) => ({ displayName: "Chef Kay", avatar: url, specialty: "Brunch", location: "40.7128,-74.0060", radius: 25, bio: "Twenty years of weekend brunches.", enabled: true }),
          probe: () => rows(`SELECT avatar FROM users WHERE id = $1`, me) };
      },
    },
    "POST /api/posts imageUrl": {
      async setup() {
        const me = await member("post");
        return { as: me, method: "POST", path: "/api/posts", body: (url) => ({ caption: "dinner", imageUrl: url }), ok: [201],
          probe: () => rows(`SELECT image_url, additional_images FROM posts WHERE user_id = $1 ORDER BY created_at`, me) };
      },
    },
    "POST /api/posts additionalImages": {
      async setup() {
        const me = await member("postextra");
        return { as: me, method: "POST", path: "/api/posts", body: (url) => ({ caption: "dinner", imageUrl: "/uploads/first.png", additionalImages: [url] }), ok: [201],
          probe: () => rows(`SELECT image_url, additional_images FROM posts WHERE user_id = $1 ORDER BY created_at`, me) };
      },
    },
    "POST /api/posts recipe.imageUrl": {
      async setup() {
        const me = await member("postrecipe");
        return { as: me, method: "POST", path: "/api/posts", ok: [201],
          body: (url) => ({ caption: "dinner", imageUrl: "/uploads/first.png", isRecipe: true, recipe: { title: "Soup", imageUrl: url, ingredients: ["a"], instructions: ["b"] } }),
          probe: () => rows(`SELECT r.image_url FROM recipes r JOIN posts p ON p.id = r.post_id WHERE p.user_id = $1`, me) };
      },
    },
    "POST /api/recipes imageUrl": {
      kept: "https://old.example/post-picture.png",
      async setup() {
        const me = await member("recipepost");
        const post = await insert("posts", { user_id: me, image_url: "https://old.example/post-picture.png", caption: "x" });
        return { as: me, method: "POST", path: "/api/recipes", ok: [200, 201],
          body: (url) => ({ postId: post.id, title: "Soup", imageUrl: url, ingredients: ["a"], instructions: ["b"] }),
          probe: () => rows(`SELECT p.image_url AS post_image, r.image_url FROM posts p LEFT JOIN recipes r ON r.post_id = p.id WHERE p.id = $1`, post.id) };
      },
    },
    "PATCH /api/recipes/:id imageUrl": {
      kept: "https://www.themealdb.com/images/media/meals/kept.jpg",
      async setup() {
        const me = await member("recipe");
        const post = await insert("posts", { user_id: me, image_url: "/uploads/p.png", caption: "x" });
        const recipe = await insert("recipes", { post_id: post.id, title: "Soup", image_url: "https://www.themealdb.com/images/media/meals/kept.jpg", ingredients: JSON.stringify(["a"]), instructions: JSON.stringify(["b"]) });
        return { as: me, method: "PATCH", path: `/api/recipes/${recipe.id}`, body: (url) => ({ imageUrl: url }), ok: [200],
          probe: () => rows(`SELECT image_url FROM recipes WHERE id = $1`, recipe.id) };
      },
    },
    "POST /api/bites imageUrl": {
      async setup() {
        const me = await member("bite");
        return { as: me, method: "POST", path: "/api/bites", body: (url) => ({ imageUrl: url, mediaType: "image" }), ok: [201],
          probe: () => rows(`SELECT image_url FROM stories WHERE user_id = $1`, me) };
      },
    },
    "POST /api/clubs/:id/posts imageUrl": {
      async setup() {
        const me = await member("club");
        const club = await insert("clubs", { creator_id: me, name: `club-${randomUUID().slice(0, 6)}`, is_public: true });
        await insert("club_memberships", { club_id: club.id, user_id: me, role: "owner" });
        return { as: me, method: "POST", path: `/api/clubs/${club.id}/posts`, body: (url) => ({ content: "hi", imageUrl: url }), ok: [200, 201],
          probe: () => rows(`SELECT image_url FROM club_posts WHERE club_id = $1`, club.id) };
      },
    },
    "POST /api/clubs/:id/posts recipe.imageUrl": {
      async setup() {
        const me = await member("clubrecipe");
        const club = await insert("clubs", { creator_id: me, name: `club-${randomUUID().slice(0, 6)}`, is_public: true });
        await insert("club_memberships", { club_id: club.id, user_id: me, role: "owner" });
        return { as: me, method: "POST", path: `/api/clubs/${club.id}/posts`, ok: [200, 201],
          body: (url) => ({ content: "hi", postType: "recipe", recipe: { title: "Soup", imageUrl: url, ingredients: ["a"], instructions: ["b"] } }),
          probe: () => rows(`SELECT image_url FROM recipes WHERE origin_club_id = $1`, club.id) };
      },
    },
    "POST /api/drinks/custom-drinks imageUrl": {
      async setup() {
        const me = await member("drink");
        return { as: me, method: "POST", path: "/api/drinks/custom-drinks", ok: [201],
          body: (url) => ({ name: "Green", category: "protein", drinkType: "t", ingredients: [{ name: "a", category: "c", calories: 1, protein: 1, carbs: 1, fiber: 1, icon: "i" }],
            calories: 200, protein: "10", carbs: "11.5", fiber: "3", fat: "4", description: "D", fitnessGoal: "g", difficulty: "easy", prepTime: 9, rating: 4, imageUrl: url }),
          probe: () => rows(`SELECT image_url FROM custom_drinks WHERE user_id = $1`, me) };
      },
    },
    "PATCH /api/drinks/custom-drinks/:id imageUrl": {
      kept: "https://legacy.example/green.png",
      async setup() {
        const me = await member("drinkpatch");
        const drink = await insert("custom_drinks", { user_id: me, name: "Green", category: "smoothies", drink_type: "smoothie", ingredients: JSON.stringify([]), image_url: "https://legacy.example/green.png" });
        return { as: me, method: "PATCH", path: `/api/drinks/custom-drinks/${drink.id}`, body: (url) => ({ imageUrl: url }), ok: [200],
          probe: () => rows(`SELECT image_url FROM custom_drinks WHERE id = $1`, drink.id) };
      },
    },
    "POST /api/drinks/custom-drinks/:id/photo imageUrl": {
      async setup() {
        const me = await member("drinkphoto");
        const drink = await insert("custom_drinks", { user_id: me, name: "Green", category: "smoothies", drink_type: "smoothie", ingredients: JSON.stringify([]), is_public: true });
        return { as: me, method: "POST", path: `/api/drinks/custom-drinks/${drink.id}/photo`, body: (url) => ({ imageUrl: url }), ok: [201],
          probe: () => rows(`SELECT p.image_url, d.image_url AS drink_image FROM custom_drinks d LEFT JOIN drink_photos p ON p.drink_id = d.id WHERE d.id = $1`, drink.id) };
      },
    },
    "POST /api/marketplace/products images": {
      async setup() {
        const me = await member("seller", { subscription_tier: "premium", subscription_status: "active", subscription_ends_at: new Date(Date.now() + 30 * 864e5) });
        return { as: me, method: "POST", path: "/api/marketplace/products", ok: [201],
          body: (url) => ({ name: "Knife", description: "Sharp", price: "10.00", category: "tools", inventory: 3, images: [url], isDigital: false, shippingEnabled: true, deliveryMethods: ["shipping"] }),
          probe: () => rows(`SELECT images FROM products WHERE seller_id = $1`, me) };
      },
    },
    "PUT /api/marketplace/products/:id images": {
      kept: "https://images.unsplash.com/seed-product.jpg",
      async setup() {
        const me = await member("sellerput");
        const product = await insert("products", { seller_id: me, name: "Knife", price: "10.00", category: "tools", images: JSON.stringify(["https://images.unsplash.com/seed-product.jpg"]) });
        return { as: me, method: "PUT", path: `/api/marketplace/products/${product.id}`, body: (url) => ({ images: [url] }), ok: [200],
          probe: () => rows(`SELECT images FROM products WHERE id = $1`, product.id) };
      },
    },
    "PATCH /api/stores/:id customization.logo": {
      kept: "https://old.example/logo.png",
      async setup() {
        const me = await member("store");
        const store = await insert("stores", { user_id: me, handle: `h${randomUUID().slice(0, 8)}`, name: "Shop", layout: JSON.stringify({ version: 2, customization: { logo: "https://old.example/logo.png" } }) });
        return { as: me, method: "PATCH", path: `/api/stores/${store.id}`, body: (url) => ({ customization: { logo: url } }), ok: [200],
          probe: () => rows(`SELECT layout FROM stores WHERE id = $1`, store.id) };
      },
    },
    "PATCH /api/stores/:id layout bannerImage": {
      async setup() {
        const me = await member("storelayout");
        const store = await insert("stores", { user_id: me, handle: `h${randomUUID().slice(0, 8)}`, name: "Shop", layout: JSON.stringify({ version: 2, customization: {} }) });
        return { as: me, method: "PATCH", path: `/api/stores/${store.id}`, body: (url) => ({ layout: { version: 2, customization: { bannerImage: url } } }), ok: [200],
          probe: () => rows(`SELECT layout FROM stores WHERE id = $1`, store.id) };
      },
    },
    "POST /api/catering/users/:id/packages coverImage": {
      async setup() {
        const me = await member("caterer", { catering_enabled: true });
        return { as: me, method: "POST", path: `/api/catering/users/${me}/packages`, ok: [201],
          body: (url) => ({ ...CATERING_PACKAGE, coverImage: url }),
          probe: () => rows(`SELECT cover_image, gallery_images FROM catering_packages WHERE provider_id = $1`, me) };
      },
    },
    "POST /api/catering/users/:id/packages galleryImages": {
      async setup() {
        const me = await member("caterergal", { catering_enabled: true });
        return { as: me, method: "POST", path: `/api/catering/users/${me}/packages`, ok: [201],
          body: (url) => ({ ...CATERING_PACKAGE, galleryImages: [url] }),
          probe: () => rows(`SELECT cover_image, gallery_images FROM catering_packages WHERE provider_id = $1`, me) };
      },
    },
    "PUT /api/meal-plan-creators/me avatarUrl": {
      kept: "https://old.example/creator.png",
      async setup() {
        const me = await member("creator");
        // The route creates its tables on first use; a first call with no avatar makes the row, then the stored value is set.
        const first = await call("PUT", "/api/meal-plan-creators/me", me, { displayTitle: "Chef" });
        assert.equal(first.status, 200, first.text);
        await local.query(`UPDATE meal_plan_creator_profiles SET avatar_url = 'https://old.example/creator.png' WHERE user_id = $1`, [me]);
        return { as: me, method: "PUT", path: "/api/meal-plan-creators/me", body: (url) => ({ displayTitle: "Chef", avatarUrl: url }), ok: [200],
          probe: () => rows(`SELECT avatar_url FROM meal_plan_creator_profiles WHERE user_id = $1`, me) };
      },
    },
    "POST /api/duets/create duetImageUrl": {
      async setup() {
        const me = await member("duet");
        const owner = await member("duetowner");
        const post = await insert("posts", { user_id: owner, image_url: "/uploads/p.png", caption: "x" });
        const recipe = await insert("recipes", { post_id: post.id, title: "Soup", ingredients: JSON.stringify(["a"]), instructions: JSON.stringify(["b"]) });
        return { as: me, method: "POST", path: "/api/duets/create", ok: [200, 201],
          body: (url) => ({ originalRecipeId: recipe.id, originalUserId: owner, duetImageUrl: url }),
          probe: () => rows(`SELECT duet_image_url FROM recipe_duets WHERE duet_user_id = $1`, me) };
      },
    },
    "POST /api/duets/create duetVideoUrl": {
      async setup() {
        const me = await member("duetv");
        const owner = await member("duetvowner");
        const post = await insert("posts", { user_id: owner, image_url: "/uploads/p.png", caption: "x" });
        const recipe = await insert("recipes", { post_id: post.id, title: "Soup", ingredients: JSON.stringify(["a"]), instructions: JSON.stringify(["b"]) });
        return { as: me, method: "POST", path: "/api/duets/create", ok: [200, 201],
          body: (url) => ({ originalRecipeId: recipe.id, originalUserId: owner, duetVideoUrl: url }),
          probe: () => rows(`SELECT duet_video_url FROM recipe_duets WHERE duet_user_id = $1`, me) };
      },
    },
    "POST /api/cook-together/:id/complete thumbnailUrl": {
      async setup() {
        const me = await member("cook");
        const post = await insert("posts", { user_id: me, image_url: "/uploads/p.png", caption: "x" });
        const recipe = await insert("recipes", { post_id: post.id, title: "Soup", ingredients: JSON.stringify(["a"]), instructions: JSON.stringify(["b"]) });
        const session = await insert("cook_together_sessions", { recipe_id: recipe.id, host_user_id: me, title: "Cook", status: "active", scheduled_for: new Date() });
        return { as: me, method: "POST", path: `/api/cook-together/${session.id}/complete`, ok: [200],
          body: (url) => ({ thumbnailUrl: url }),
          probe: () => rows(`SELECT thumbnail_url FROM cook_together_sessions WHERE id = $1`, session.id) };
      },
    },
    "POST /api/cook-together/:id/complete recordingUrl": {
      async setup() {
        const me = await member("cookrec");
        const post = await insert("posts", { user_id: me, image_url: "/uploads/p.png", caption: "x" });
        const recipe = await insert("recipes", { post_id: post.id, title: "Soup", ingredients: JSON.stringify(["a"]), instructions: JSON.stringify(["b"]) });
        const session = await insert("cook_together_sessions", { recipe_id: recipe.id, host_user_id: me, title: "Cook", status: "active", scheduled_for: new Date() });
        return { as: me, method: "POST", path: `/api/cook-together/${session.id}/complete`, ok: [200],
          body: (url) => ({ recordingUrl: url }),
          probe: () => rows(`SELECT recording_url FROM cook_together_sessions WHERE id = $1`, session.id) };
      },
    },
    "POST /api/competitions/:id/submit finalDishPhotoUrl": {
      async setup() {
        await competitionTables();
        const host = await member("comphost");
        const me = await member("competitor");
        const comp = await insert("competitions", { creator_id: host, title: "Pasta night", status: "live", is_private: false });
        await insert("competition_participants", { competition_id: comp.id, user_id: host, role: "host" });
        // An entry already holding an upload, so a refused resubmission that overwrote it would show in the probe.
        await insert("competition_participants", {
          competition_id: comp.id, user_id: me, role: "competitor", dish_title: "Draft", final_dish_photo_url: "/uploads/earlier-draft.png",
        });
        return { as: me, method: "POST", path: `/api/competitions/${comp.id}/submit`, ok: [200],
          body: (url) => ({ dishTitle: "Carbonara", finalDishPhotoUrl: url }),
          probe: () => rows(
            `SELECT user_id, role, dish_title, dish_description, final_dish_photo_url, updated_at FROM competition_participants
              WHERE competition_id = $1 ORDER BY user_id`, comp.id) };
      },
    },
  };

  /**
   * The two competition tables, in the shape the route's Drizzle declaration (server/db/competitions.ts) selects and writes.
   *
   * WHY HERE AND NOT IN production-shaped-database.ts. That file is not in the drizzle push (drizzle.config.ts pushes only
   * shared/schema.ts and shared/schema.dm.ts), so the production-shaped clone has server/drizzle/0002's older `competitions`
   * (no `creator_id`) and no `competition_participants` at all. Production differs: GPT's read-only metadata read on
   * 2026-12-19 16:36 UTC (#1536) found `competitions.creator_id` varchar NOT NULL and
   * `competition_participants.final_dish_photo_url` text nullable. That is two columns, not the whole table, so this is a
   * scoped fixture rather than a claim in the shared builder about every competition column production has.
   *
   * Replacing 0002's table drops the foreign keys 0002's competition_entries and competition_votes hold on it, in this
   * suite's scratch database only. Nothing here reads those tables.
   */
  let competitionTablesBuilt: Promise<void> | undefined;
  function competitionTables() {
    return (competitionTablesBuilt ??= (async () => {
      await local.query(`
        DROP TABLE IF EXISTS competitions CASCADE;
        CREATE TABLE competitions (
          id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
          creator_id varchar NOT NULL,
          title text,
          theme_name text,
          recipe_id varchar,
          status text NOT NULL DEFAULT 'upcoming',
          is_private boolean NOT NULL DEFAULT false,
          time_limit_minutes integer NOT NULL DEFAULT 60,
          min_official_voters integer NOT NULL DEFAULT 3,
          start_time timestamp,
          end_time timestamp,
          judging_closes_at timestamp,
          video_recording_url text,
          winner_participant_id varchar,
          is_official boolean NOT NULL DEFAULT false,
          created_at timestamp NOT NULL DEFAULT now(),
          updated_at timestamp NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS competition_participants (
          id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
          competition_id varchar NOT NULL,
          user_id varchar NOT NULL,
          role text NOT NULL DEFAULT 'competitor',
          dish_title text,
          dish_description text,
          final_dish_photo_url text,
          total_score integer,
          placement integer,
          created_at timestamp NOT NULL DEFAULT now(),
          updated_at timestamp NOT NULL DEFAULT now()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uniq_competition_user ON competition_participants (competition_id, user_id);
      `);
      // The hand-written DDL above must be exactly the declaration, or this fixture has drifted from what the route reads and
      // writes, and the 200s below would be about a different table. Compared: each column's SQL type, nullability and default
      // (the submit insert omits `id`, `created_at` and `updated_at`), the primary key, and every unique index (the upsert's
      // ON CONFLICT target needs one). Non-unique indexes change no answer, so they are not compared. Codex on #1848: the first
      // version compared names and nullability only, and dropping `uniqCompUser` from the declaration left this suite green.
      const { getTableConfig, PgDialect } = await import("drizzle-orm/pg-core");
      const { is, SQL } = await import("drizzle-orm");
      const dialect = new PgDialect();
      const { competitions, competitionParticipants } = await import("../db/competitions");
      const udt: Record<string, string> = { varchar: "varchar", text: "text", integer: "int4", boolean: "bool", timestamp: "timestamp" };
      const bareDefault = (value: string | null) => (value == null ? "none" : value.replace(/::[a-z ]+$/i, "").replace(/^'(.*)'$/, "$1"));
      for (const table of [competitions, competitionParticipants]) {
        const config = getTableConfig(table);
        const declared = config.columns.map((c) => {
          const def = c.default === undefined ? "none" : is(c.default, SQL) ? dialect.sqlToQuery(c.default).sql : String(c.default);
          return `${c.name}:${udt[c.getSQLType()] ?? c.getSQLType()}:${c.notNull ? "NO" : "YES"}:${def}${c.primary ? ":pk" : ""}`;
        }).sort();
        const built = (await local.query(
          `SELECT c.column_name, c.udt_name, c.is_nullable, c.column_default,
                  EXISTS (SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
                           WHERE i.indrelid = $2::regclass AND i.indisprimary AND a.attname = c.column_name) AS pk
             FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name = $1`, [config.name, `public.${config.name}`],
        )).rows.map((r) => `${r.column_name}:${r.udt_name}:${r.is_nullable}:${bareDefault(r.column_default)}${r.pk ? ":pk" : ""}`).sort();
        assert.deepEqual(built, declared, `${config.name}: the fixture's columns differ from server/db/competitions.ts`);
        const declaredUnique = config.indexes.filter((i) => i.config.unique)
          .map((i) => i.config.columns.map((col: any) => col.name).join(",")).sort();
        const builtUnique = (await local.query(
          `SELECT string_agg(a.attname, ',' ORDER BY k.ord) AS cols
             FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
             JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
            WHERE i.indrelid = $1::regclass AND i.indisunique AND NOT i.indisprimary GROUP BY i.indexrelid`, [`public.${config.name}`],
        )).rows.map((r) => r.cols).sort();
        assert.deepEqual(builtUnique, declaredUnique, `${config.name}: the fixture's unique indexes differ from server/db/competitions.ts`);
      }
    })());
  }

  for (const [name, c] of Object.entries(CASES)) {
    test(name, async () => {
      // Refusals, one fresh fixture for all of them: none may write anything.
      const f = await c.setup();
      const before = await f.probe();
      for (const outside of OUTSIDE) {
        const res = await call(f.method, f.path, f.as, f.body(outside));
        assert.equal(res.status, 400, `${outside}: ${res.status} ${res.text}`);
        if (res.json?.code !== undefined) assert.equal(res.json.code, "MEDIA_URL_NOT_FIRST_PARTY", res.text);
        else assert.match(res.text, /uploaded to ChefSire/, `${outside}: the refusal names the reason`);
        assert.equal(await f.probe(), before, `${outside} changed the rows the route writes`);
        assert.ok(!res.text.includes("tracker.example"), `${outside}: the refusal does not echo the address`);
      }
      // The entitled call with each upload shape succeeds and stores exactly that address, each on a fresh fixture.
      for (const upload of [`/uploads/fixture-${randomUUID()}.png`, `${R2_BASE}/posts/fixture-${randomUUID()}.png`]) {
        const g = await c.setup();
        const res = await call(g.method, g.path, g.as, g.body(upload));
        assert.ok(g.ok.includes(res.status), `${upload}: ${res.status} ${res.text}`);
        assert.ok((await g.probe()).includes(upload), `${upload} was not stored by ${name}`);
      }
      // A value already stored on the row is accepted and left as it is.
      if (c.kept) {
        const g = await c.setup();
        const stored = await g.probe();
        assert.ok(stored.includes(c.kept), `fixture for ${name} does not hold the kept value`);
        const res = await call(g.method, g.path, g.as, g.body(c.kept));
        assert.ok(g.ok.includes(res.status), `kept ${c.kept}: ${res.status} ${res.text}`);
        assert.ok((await g.probe()).includes(c.kept), `kept value was lost by ${name}`);
      }
    });
  }

  // A cleared dish photo is accepted and stored as null over HTTP, so the refusal above is not "every photo value fails".
  test("POST /api/competitions/:id/submit accepts a cleared dish photo", async () => {
    for (const cleared of [null, ""]) {
      // A fresh participant each time, holding an upload, so each value must clear a photo that is really there.
      const g = await CASES["POST /api/competitions/:id/submit finalDishPhotoUrl"].setup();
      const [held] = (await local.query(`SELECT final_dish_photo_url FROM competition_participants WHERE user_id = $1`, [g.as])).rows;
      assert.ok(held?.final_dish_photo_url, `fixture for ${String(cleared)} holds no photo to clear`);
      const res = await call(g.method, g.path, g.as, { dishTitle: "Carbonara", finalDishPhotoUrl: cleared });
      assert.equal(res.status, 200, `${String(cleared)}: ${res.status} ${res.text}`);
      const [row] = (await local.query(`SELECT final_dish_photo_url FROM competition_participants WHERE user_id = $1`, [g.as])).rows;
      assert.equal(row.final_dish_photo_url, null, `${String(cleared)} did not clear the stored photo`);
    }
  });

  // The post and bite routes persist an inline (`data:`) image to storage. An outside link in the same body must be refused
  // BEFORE that, or every refused post leaves an orphaned upload behind.
  test("a refused post or bite stores no inline image it carried", async () => {
    const { readdirSync } = await import("node:fs");
    const files = () => readdirSync(uploadsRoot, { recursive: true }).filter((f) => !String(f).startsWith(".")).sort();
    const me = await member("orphan");
    const before = files();
    for (const [path, body] of [
      ["/api/posts", { caption: "x", imageUrl: PNG_1PX, additionalImages: ["https://tracker.example/pixel.png"] }],
      ["/api/posts", { caption: "x", imageUrl: "https://tracker.example/pixel.png", additionalImages: [PNG_1PX] }],
      ["/api/posts", { caption: "x", imageUrl: PNG_1PX, isRecipe: true, recipe: { title: "S", imageUrl: "https://tracker.example/p.png", ingredients: ["a"], instructions: ["b"] } }],
    ] as const) {
      const res = await call("POST", path, me, body);
      assert.equal(res.status, 400, res.text);
    }
    assert.deepEqual(files(), before, "a refused post wrote an upload");
    // And the inline image alone is accepted and stored as an upload, so the check above is not vacuous.
    const ok = await call("POST", "/api/posts", me, { caption: "x", imageUrl: PNG_1PX });
    assert.equal(ok.status, 201, ok.text);
    assert.match(ok.json.imageUrl, /^\/uploads\/[0-9a-f-]+\.png$/);
    assert.notDeepEqual(files(), before);
    const bite = await call("POST", "/api/bites", me, { imageUrl: PNG_1PX, mediaType: "image" });
    assert.equal(bite.status, 201, bite.text);
  });

  test("the catering profile form keeps a relative upload avatar and an inline one, which `.url()` used to refuse", async () => {
    // An inline avatar far longer than any address: the catering page sends the stored value raw (Codex, #1807).
    const LONG_INLINE = `${PNG_1PX}${"A".repeat(6000)}`;
    const { publicAvatarValue } = await import("../lib/inline-avatar");
    for (const stored of ["/uploads/avatar-local.png", PNG_1PX, LONG_INLINE]) {
      // Sent raw, as the catering page does, and in the public form the settings page uses.
      for (const form of ["raw", "public"] as const) {
        const me = await member("catkeep", { avatar: stored });
        const avatar = form === "raw" ? stored : publicAvatarValue(me, stored);
        const res = await call("PUT", `/api/catering/users/${me}/profile`, me,
          { displayName: "Chef Kay", avatar, specialty: "Brunch", location: "40.7128,-74.0060", radius: 25, bio: "Twenty years of weekend brunches.", enabled: true });
        assert.equal(res.status, 200, `${String(avatar).slice(0, 40)}: ${res.text}`);
        assert.equal((await local.query(`SELECT avatar FROM users WHERE id = $1`, [me])).rows[0].avatar, stored);
      }
    }
    // A NEW value is still limited: a long outside address is refused.
    const me = await member("catlong");
    const res = await call("PUT", `/api/catering/users/${me}/profile`, me,
      { displayName: "Chef Kay", avatar: `/uploads/${"a".repeat(3000)}.png`, specialty: "Brunch", location: "40.7128,-74.0060", radius: 25, bio: "Twenty years of weekend brunches.", enabled: true });
    assert.equal(res.status, 400, res.text);
  });

  test("sending only the unchanged avatar answers 200 and writes nothing (Codex, #1807)", async () => {
    for (const stored of ["https://lh3.googleusercontent.com/a/only", "/uploads/avatar-only.png"]) {
      const me = await member("avonly", { avatar: stored });
      const res = await call("PUT", `/api/users/${me}`, me, { avatar: stored });
      assert.equal(res.status, 200, res.text);
      assert.equal(res.json.user.avatar, stored);
      assert.equal((await local.query(`SELECT avatar FROM users WHERE id = $1`, [me])).rows[0].avatar, stored);
    }
  });

  test("a custom drink's stored image is read only for its owner: anyone else gets the update's own 404", async () => {
    const owner = await member("drinkown");
    const other = await member("drinkother");
    const drink = await insert("custom_drinks", { user_id: owner, name: "Green", category: "smoothies", drink_type: "smoothie", ingredients: JSON.stringify([]), image_url: "https://legacy.example/green.png", is_public: false });
    for (const imageUrl of ["https://legacy.example/green.png", "https://tracker.example/pixel.png", "/uploads/x.png"]) {
      for (const id of [drink.id, randomUUID()]) {
        const res = await call("PATCH", `/api/drinks/custom-drinks/${id}`, other, { imageUrl });
        assert.equal(res.status, 404, `${imageUrl} on ${id === drink.id ? "a private drink" : "no drink"}: ${res.text}`);
      }
    }
    assert.equal((await local.query(`SELECT image_url FROM custom_drinks WHERE id = $1`, [drink.id])).rows[0].image_url, "https://legacy.example/green.png");
  });

  test("store theme colours must be colours: a gradient carrying url() is refused, a colour is stored, a stored value is kept (Codex, #1807)", async () => {
    const me = await member("storecolour");
    const legacy = "var(--legacy-brand)";
    const store = await insert("stores", { user_id: me, handle: `h${randomUUID().slice(0, 8)}`, name: "Shop",
      layout: JSON.stringify({ version: 2, customization: { tokens: { surface: legacy } } }) });
    const probe = async () => JSON.stringify((await local.query(`SELECT layout FROM stores WHERE id = $1`, [store.id])).rows);
    const before = await probe();
    const injection = 'transparent 0%, transparent 100%), url("https://tracker.example/pixel.png"), linear-gradient(transparent';
    for (const body of [
      { customization: { tokens: { primary: injection, secondary: "transparent" } } },
      { customization: { tokens: { text: "red;background:url(https://tracker.example/p.png)" } } },
      { customization: { colors: { accent: "url(https://tracker.example/p.png)" } } },
      { layout: { version: 2, customization: { tokens: { secondary: "rgb(1,2,3), url(//tracker.example/p.png)" } } } },
      { customization: { tokens: { accent: "hsl(1 2% 3% / url(x))" } } },
    ]) {
      const res = await call("PATCH", `/api/stores/${store.id}`, me, body);
      assert.equal(res.status, 400, `${JSON.stringify(body)}: ${res.text}`);
      assert.equal(res.json.code, "STORE_COLOUR_INVALID", res.text);
      assert.equal(await probe(), before);
    }
    // The stored legacy value survives a save that sends it back. (A `customization` save replaces `tokens` as a whole, so
    // this runs before the saves below, which drop it.)
    const keep = await call("PATCH", `/api/stores/${store.id}`, me, { customization: { tokens: { primary: "#000000", surface: legacy } } });
    assert.equal(keep.status, 200, keep.text);
    assert.ok((await probe()).includes(legacy));
    for (const colour of ["#112233", "#abc", "rgb(10, 20, 30)", "hsla(120deg 50% 50% / 0.5)", "rebeccapurple"]) {
      const res = await call("PATCH", `/api/stores/${store.id}`, me, { customization: { tokens: { primary: colour } } });
      assert.equal(res.status, 200, `${colour}: ${res.text}`);
      assert.ok((await probe()).includes(colour), colour);
    }
  });

  test("the settings page sends an inline avatar back in its public form, and saving keeps the stored image", async () => {
    const inline = PNG_1PX;
    const me = await member("inline", { avatar: inline });
    const { publicAvatarValue } = await import("../lib/inline-avatar");
    const res = await call("PUT", `/api/users/${me}`, me, { avatar: publicAvatarValue(me, inline), bio: "chef" });
    assert.equal(res.status, 200, res.text);
    assert.equal((await local.query(`SELECT avatar FROM users WHERE id = $1`, [me])).rows[0].avatar, inline);
  });
}
