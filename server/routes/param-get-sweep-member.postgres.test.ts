/**
 * Every parameterised GET the app serves, called with the id of something that EXISTS, by the member it is for, against a database shaped
 * the way production is -- or, where it cannot be called here, named in NOT_CALLED_HERE with who covers it, or that nobody does.
 * (2026-12-11: the ten entries that said "NOT called (no fixture row; #1575 open)" were stale -- #1575 merged
 *  2026-12-05 and the paid-slug sweep states "there is no 'uncallable' category any more". Updated to match it.)
 *
 * Why this exists. The owner-path sweep (#1580) calls the 224 parameterless GETs the app serves and found nine routes that answered 500 on
 * every call. It cannot call the 140 that take a parameter, because a parameter needs a row to point at. Calling those with made-up ids
 * proves almost nothing: a route that cannot find ANYTHING answers 404 to a made-up id, which is exactly what it should do, so a broken
 * query and a correct one look the same. So this suite builds the rows first (a member who owns one of each thing), fills every `:param`
 * from them, and requires the OWNER to get a 2xx for their own object. A 404 on your own post is how a route that cannot find anything
 * passes every other sweep.
 *
 * The drinks router has its own parameterised sweeps (drink-collection-premium-access P0/C0), which prove that no paid slug leaks.
 *
 * The route list is read from the LIVE Express router, exactly as the owner-path sweep reads it, and P0 fails if a parameterised GET is
 * served that this file neither calls nor accounts for by name: a new route has to be added here, with a row to call it on.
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
import { installEnvCanaries, publicByDesign, refuseOutbound } from "../test-support/env-secret-canaries";

const PG_URL = process.env.CS_TEST_PG_URL;

// The same walk as the owner-path sweep. Imported before the app, because it records mount paths as routers register.
import { enumerateGets, hasPattern } from "../test-support/live-route-walk";

if (!PG_URL) {
  test("parameterised member GET sweep (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "param_sweep");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);

  // P3's environment canaries (test-support/env-secret-canaries.ts, shared with env-secret-get-sweep): every secret-named variable gets a
  // canary and DATABASE_URL a canary password, before the app loads; every connection off this machine is refused. Greptile on #1992:
  // these populated calls reach branches the env sweep's not-found calls never do.
  const env = installEnvCanaries();
  const network = refuseOutbound("param sweep");
  process.env.DATABASE_URL ||= "postgres://u:p@param-sweep.invalid/none";
  // Booking files are written to private storage by the app's own upload route; a throw-away root, outside every public directory,
  // set before the app (and so private-storage.ts, which fixes its root at import) is loaded.
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const privateRoot = mkdtempSync(join(tmpdir(), "param-sweep-private-"));
  process.env.PRIVATE_STORAGE_DIR = privateRoot;
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));

  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // One row; columns not named get a plain value of their type (test-support/fixture-insert.ts).
  const { makeInsert } = await import("../test-support/fixture-insert");
  const insert = makeInsert(local);

  const tag = randomUUID().slice(0, 8);
  const member = `param-member-${tag}`;
  const other = `param-other-${tag}`;
  const f: Record<string, string> = {};
  // A complete bcrypt-shaped value (60 characters, `$2b$10$` and 53 of [./A-Za-z0-9]), so a serializer that recognises hashes by shape is
  // caught as well; PASSWORD_CANARY is the searchable marker inside each one (Greptile, #1906).
  const PASSWORD_CANARY = `pwcanary${tag.replace(/[^a-z0-9]/gi, "")}`;
  const passwordFor = (index: number) => `$2b$10$${`${PASSWORD_CANARY}${index}`.padEnd(53, "A")}`;

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const stranger = `param-stranger-${tag}`;
    f.stranger = stranger;
    for (const [index, id] of [member, other, stranger].entries()) {
      await insert("users", {
        id, username: id, email: `${id}@test.invalid`, display_name: `Display of ${id}`, avatar: `https://example.invalid/${id}.jpg`, is_chef: id === stranger,
        // Canaries for P3: a stored password hash, and a phone number, that no answer may ever carry.
        password: passwordFor(index), phone: `+1860555${String(9000 + index)}`,
        // The member is also a listed caterer and a seller with revenue, so the catering and subscription reads have a stored value to show.
        ...(id === member ? { catering_enabled: true, catering_available: true, catering_bio: "Fixture catering bio", catering_location: "Fixture Town", monthly_revenue: "123.45" } : {}),
      });
    }
    f.member = member;
    f.other = other;
    f.username = member;
    const post = await insert("posts", { user_id: member, image_url: "https://example.invalid/p.jpg", caption: "fixture post" });
    f.post = post.id;
    const comment = await insert("comments", { post_id: post.id, user_id: other, content: "fixture comment" });
    f.comment = comment.id;
    await insert("likes", { user_id: other, post_id: post.id });
    await insert("comment_likes", { user_id: member, comment_id: comment.id });
    await insert("follows", { follower_id: member, following_id: other });
    const recipe = await insert("recipes", { post_id: post.id, title: "Fixture recipe", ingredients: JSON.stringify(["egg"]), instructions: JSON.stringify(["cook"]) });
    f.recipe = recipe.id;
    await insert("recipe_saves", { user_id: member, recipe_id: recipe.id });
    f.review = (await insert("recipe_reviews", { user_id: other, recipe_id: recipe.id, rating: 5 })).id;
    const store = await insert("stores", { user_id: member, handle: `fixture-${tag}`, name: "Fixture store", view_count: 37 });
    f.store = store.id;
    f.storeHandle = store.handle;
    await insert("store_drops", { store_id: store.id, owner_id: member, message: "Fixture drop message" });
    const sold = await insert("products", { seller_id: member, name: "Fixture product", price: "5.00", category: "spices" });
    f.product = sold.id;
    const bought = await insert("products", { seller_id: other, name: "Fixture digital product", price: "3.00", category: "digital", is_digital: true, digital_file_url: "https://example.invalid/file.pdf" });
    f.digitalProduct = bought.id;
    const order = await insert("orders", { buyer_id: member, seller_id: other, product_id: bought.id, quantity: 1, total_amount: "3.00", platform_fee: "0.30", seller_amount: "2.70", fulfillment_method: "digital", status: "paid" });
    f.order = order.id;
    // /api/meal-plans/:id is the meal-plan MARKETPLACE (blueprints), not the member's own planner (meal_plans).
    const blueprint = await insert("meal_plan_blueprints", { creator_id: member, title: "Fixture blueprint", price_in_cents: 500, status: "published" });
    f.mealPlan = blueprint.id;
    const week = await insert("meal_plans", { user_id: member, name: "Fixture plan", start_date: new Date(Date.now() - 7 * 86400_000), end_date: new Date(Date.now() + 7 * 86400_000), is_template: false });
    await insert("meal_plan_entries", { meal_plan_id: week.id, date: new Date(), meal_type: "dinner", custom_name: "Fixture dinner", servings: 1 });
    const leftover = await insert("leftovers", { user_id: member, recipe_name: "Fixture leftover", expiry_date: new Date(Date.now() + 86400_000) });
    f.leftover = leftover.id;
    const event = await insert("seasonal_events", { slug: `fixture-${tag}`, title: "Fixture event", description: "x", event_type: "challenge", start_date: new Date(Date.now() - 86400_000), end_date: new Date(Date.now() + 86400_000) });
    f.event = event.id;
    await insert("event_participants", { event_id: event.id, user_id: member });
    f.leaderboardRow = (await insert("event_leaderboard", { event_id: event.id, user_id: member, rank: 1 })).id;
    await insert("pantry_items", { user_id: member, name: "Fixture flour", expiration_date: new Date(Date.now() + 2 * 86400_000) });
    const club = await insert("clubs", { creator_id: member, name: `Fixture club ${tag}` });
    f.club = club.id;
    await insert("club_memberships", { club_id: club.id, user_id: member, role: "owner" });
    await insert("club_posts", { club_id: club.id, user_id: member, content: "fixture club post" });
    const challenge = await insert("challenges", { club_id: club.id, name: "Fixture challenge", goal: "cook", start_date: new Date(Date.now() - 86400_000), end_date: new Date(Date.now() + 86400_000) });
    f.challenge = challenge.id;
    await insert("stories", { user_id: member, image_url: "https://example.invalid/s.jpg", expires_at: new Date(Date.now() + 86400_000) });
    f.today = new Date().toISOString().slice(0, 10);
    await insert("nutrition_logs", { user_id: member, date: `${f.today} 12:00:00`, meal_type: "lunch", calories: 512, custom_food_name: "Fixture soup" });
    const thread = await insert("dm_threads", {});
    f.thread = thread.id;
    for (const id of [member, other]) await insert("dm_participants", { thread_id: thread.id, user_id: id });
    await insert("dm_messages", { thread_id: thread.id, sender_id: other, body: "fixture message" });
    const otherRecipe = await insert("recipes", { title: "Other's recipe", ingredients: JSON.stringify(["salt"]), instructions: JSON.stringify(["season"]) });
    await insert("recipe_remixes", { original_recipe_id: otherRecipe.id, remixed_recipe_id: recipe.id, user_id: member });
    await insert("recipe_duets", { original_recipe_id: otherRecipe.id, original_user_id: other, duet_user_id: member, caption: "fixture duet" });
    f.otherRecipe = otherRecipe.id;
    const session = await insert("cook_together_sessions", { host_user_id: member, recipe_id: recipe.id, title: "Fixture session" });
    f.session = session.id;
    await insert("cook_together_participants", { session_id: session.id, user_id: member });
    const familyMember = await insert("family_members", { user_id: member, name: "Fixture child" });
    f.familyMember = familyMember.id;
    await insert("allergen_profiles", { family_member_id: familyMember.id, allergen: "peanut", severity: "severe" });
    // Production's shape (creator_id, not 0002's created_by/start_date): the shared builder makes it since 2026-12-27.
    const competition = await insert("competitions", { creator_id: member, title: "Fixture competition" });
    f.competition = competition.id;
    await insert("catering_packages", { provider_id: member, title: "Fixture package", description: "x", category: "dinner", pricing_model: "per_person", starting_price: "25.00", minimum_guests: 10, active: true });
    await insert("catering_portfolio_items", { provider_id: member, image: "https://example.invalid/portfolio.jpg", title: "Fixture portfolio item", category: "dinner" });
    await insert("catering_reviews", { provider_id: member, reviewer_id: other, rating: 5, body: "Fixture catering review" });
    await insert("catering_availability_settings", { provider_id: member, accepting_bookings: true, timezone: "America/Chicago", minimum_lead_days: 9 });

    // A confirmed catering booking: the member is the provider and the other member the customer. Each record the booking routes read
    // exists twice where it has a visibility, once provider-private and once shared, so B1 can prove the customer gets the one and
    // never the other. Rows are inserted in production's shape; messages and files go through the app's own write routes, because
    // those create the conversation thread and the stored object the reads depend on.
    //
    // It is seeded TWICE: `booking` with its private records, and `twinBooking` with the same shared records and none of the private
    // ones. B2 requires the customer's view of the two to be identical -- every count, total and readiness signal -- which catches a
    // private record leaking into a shared aggregate however it is worded (Codex, #1588 round 3), and requires the provider's to differ.
    const eventDate = new Date(Date.now() + 30 * 86400_000);
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000);
    async function seedBooking(withPrivate: boolean) {
      const inquiry = await insert("catering_inquiries", { customer_id: other, chef_id: member, event_date: eventDate, message: withPrivate ? "Fixture inquiry message" : "Twin inquiry message", status: "accepted" });
      const booking = await insert("catering_bookings", { inquiry_id: inquiry.id, provider_id: member, customer_id: other, event_date: eventDate.toISOString().slice(0, 10), event_type: "Fixture booking event", status: "confirmed", agreed_price: "1000.00", currency: "USD" });
      const id = booking.id as string;
      await insert("catering_booking_details", { booking_id: id, venue_name: "Fixture venue hall", customer_notes: "Fixture customer note", ...(withPrivate ? { provider_notes: "Fixture provider-only note" } : {}) });
      await insert("catering_booking_tasks", { booking_id: id, title: "Fixture shared task", visibility: "shared", sort_order: 1, created_by: member });
      // The shared timeline item was created and COMPLETED while private, then shared: its completion instant is from the private era,
      // so the customer is told it is complete but not when (cateringSharedEraInstant).
      await insert("catering_booking_execution_timeline", { booking_id: id, title: "Fixture shared timeline item", visibility: "shared", created_at: hoursAgo(3), completed_at: hoursAgo(2), completed_by: member, shared_at: hoursAgo(1), sort_order: 1, created_by: member });
      // Shared equipment is back; the private item is still out. Only the private one is outstanding.
      await insert("catering_booking_equipment", { booking_id: id, name: "Fixture shared folding tables", source_type: "rental", status: "returned", visibility: "shared", shared_at: new Date(), created_by: member });
      // Access is CONFIRMED with no shared instruction at all, so the customer's venue_access signal is needs_attention on both twins;
      // the private booking's only instruction-like text is the provider's private note, which must not count (Codex, #1588 round 4).
      await insert("catering_booking_access_details", { booking_id: id, access_confirmed: true, updated_by: member, ...(withPrivate ? { provider_private_notes: "Fixture access private note" } : {}) });
      if (withPrivate) {
        await insert("catering_booking_tasks", { booking_id: id, title: "Fixture private task", visibility: "provider", sort_order: 0, created_by: member });
        // An incomplete private BLOCKER: it must not turn any signal the customer sees.
        await insert("catering_booking_execution_timeline", { booking_id: id, title: "Fixture private timeline item", visibility: "provider_private", is_blocker: true, sort_order: 0, created_by: member });
        // Crew is provider-only and not even queried for a customer; equipment has both visibilities, like the timeline.
        await insert("catering_booking_staff_assignments", { booking_id: id, worker_name: "Fixture crew member", role: "chef", created_by: member });
        await insert("catering_booking_equipment", { booking_id: id, name: "Fixture private chafing dish", source_type: "provider_owned", status: "planned", visibility: "provider_private", created_by: member });
        // The other provider-only stores (Codex, #1588): the closeout record's notes and the checklist with its per-item note, plus a
        // completed milestone. Each is required in the provider's view and forbidden in the customer's.
        await insert("catering_booking_execution_milestones", { booking_id: id, milestone_key: "crew_confirmed", completed_at: new Date(), completed_by: member });
        await insert("catering_booking_closeout", { booking_id: id, provider_notes: "Fixture closeout private note", updated_by: member });
        await insert("catering_booking_closeout_items", { booking_id: id, item_key: "equipment_return_confirmed", state: "completed", provider_note: "Fixture checklist private note", resolved_at: new Date(), resolved_by: member });
      }
      const message = await fetch(base() + `/api/catering/bookings/${id}/messages`, {
        method: "POST", headers: { ...testAuthHeader(other), "content-type": "application/json" }, body: JSON.stringify({ text: "Fixture booking message" }),
      });
      assert.ok(message.ok, `sending a booking message: ${message.status} ${await message.clone().text()}`);
      const files: Record<string, string> = {};
      for (const visibility of withPrivate ? ["shared", "provider"] as const : ["shared"] as const) {
        const form = new FormData();
        form.set("visibility", visibility);
        form.set("file", new Blob([`%PDF-1.4\nFixture ${visibility} file body\n%%EOF\n`], { type: "application/pdf" }), `fixture-${visibility}-document.pdf`);
        const upload = await fetch(base() + `/api/catering/bookings/${id}/files`, { method: "POST", headers: testAuthHeader(member), body: form });
        assert.ok(upload.ok, `uploading a ${visibility} booking file: ${upload.status} ${await upload.clone().text()}`);
        const body = await upload.json();
        files[visibility] = body.file?.id ?? body.id;
        assert.match(files[visibility] ?? "", /^[0-9a-f-]{36}$/, `the upload answered no file id: ${JSON.stringify(body)}`);
      }
      return { id, files };
    }
    const seeded = await seedBooking(true);
    f.booking = seeded.id;
    f.sharedFile = seeded.files.shared;
    f.providerFile = seeded.files.provider;
    f.twinBooking = (await seedBooking(false)).id;

    // Tables production creates at runtime: made the way the app makes them, through its own routes.
    const share = await fetch(base() + "/api/meal-planner/week/share-metadata", {
      method: "POST", headers: { ...testAuthHeader(member), "content-type": "application/json" }, body: JSON.stringify({ visibility: "public" }),
    });
    assert.equal(share.status, 200, `sharing a week: ${await share.clone().text()}`);
    f.shareToken = (await share.json()).publicShareToken;
    assert.match(f.shareToken, /^mws_/);
    // The registry table is created by the registry routes' own ensure (a GET runs it); writing it needs a paid Wedding tier, which
    // is verified against Square, so the row is written directly in the shape POST /registry-links writes.
    await get(`/api/wedding/public-registry/${member}`, null);
    await local.query(`INSERT INTO wedding_registry_links (user_id, registry_links, updated_at) VALUES ($1, $2::jsonb, NOW())`,
      [member, JSON.stringify([{ id: "fixture", label: "Fixture registry", url: "https://example.invalid/registry" }])]);
    // Comments, written by another member through the app's own routes.
    for (const [path, text] of [[`/api/meal-planner/week/shared/${f.shareToken}/comments`, "Fixture week comment"], [`/api/meal-plans/${f.mealPlan}/comments`, "Fixture plan comment"]]) {
      const res = await fetch(base() + path, { method: "POST", headers: { ...testAuthHeader(other), "content-type": "application/json" }, body: JSON.stringify({ comment: text }) });
      assert.equal(res.status, 201, `commenting on ${path}: ${await res.text()}`);
    }
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
    rmSync(privateRoot, { recursive: true, force: true });
  });

  async function get(path: string, as: string | null) {
    network.setRoute(path);
    try {
      const res = await network.originalFetch(base() + path, { headers: as ? testAuthHeader(as) : {}, redirect: "manual", signal: AbortSignal.timeout(15_000) });
      const headers = [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n");
      return { status: res.status, text: await res.text(), headers };
    } catch (error) {
      return { status: 0, text: String(error), headers: "" };
    } finally {
      network.setRoute("(between requests)");
    }
  }

  // `shows` is chosen so that it cannot be satisfied by echoing the URL or the caller's own id: stored text, or the id of a row the URL
  // does not name.
  // The routes in scope. Each names the URL to call (filled from the fixture), who calls it (default: the member who owns everything), the
  // status they must get (default 200), and SHOWS: text from the fixture the answer must contain, so a route that answers 200 with
  // nothing in it fails. A route without `shows` has a `why`. Anything other than the default is a claim with a reason, and the
  // statuses are matched EXACTLY, so a listed failure that starts working fails too and its excuse has to be deleted.
  type Call = { url: () => string; as?: "member" | "other"; expect?: number; shows?: () => string; why?: string };
  const ROUTES: Record<string, Call> = {
    "/api/posts/user/:userId": { url: () => `/api/posts/user/${f.member}`, shows: () => f.post },
    "/api/posts/:postId/likes": { url: () => `/api/posts/${f.post}/likes`, shows: () => `Display of ${f.other}` },
    "/api/posts/:id": { url: () => `/api/posts/${f.post}`, shows: () => "fixture post" },
    "/api/posts/:postId/comments": { url: () => `/api/posts/${f.post}/comments`, shows: () => f.comment },
    "/api/posts/likes/:postId": { url: () => `/api/posts/likes/${f.post}`, as: "other", shows: () => "\"isLiked\":true", why: "\"did I like this\": the liker is the other member" },
    "/api/posts/likes/:userId/:postId": { url: () => `/api/posts/likes/${f.other}/${f.post}`, as: "other", shows: () => "\"isLiked\":true", why: "the :userId segment is ignored by design; the viewer is the caller" },
    "/api/posts/comments/likes/:commentId": { url: () => `/api/posts/comments/likes/${f.comment}`, shows: () => "\"isLiked\":true" },
    "/api/posts/comments/likes/:userId/:commentId": { url: () => `/api/posts/comments/likes/${f.member}/${f.comment}`, shows: () => "\"isLiked\":true" },
    "/api/posts/comments/:commentId/likes": { url: () => `/api/posts/comments/${f.comment}/likes`, shows: () => `Display of ${f.member}` },
    "/api/posts/follows/:followerId/:followingId": { url: () => `/api/posts/follows/${f.member}/${f.other}`, shows: () => "\"isFollowing\":true" },
    "/api/users/:id/avatar": { url: () => `/api/users/${f.member}/avatar`, expect: 404, why: "the fixture avatar is an outside https address; since 2026-12-20 only a ChefSire upload is redirected to (shared/image-source-policy.ts)" },
    "/api/users/:id": { url: () => `/api/users/${f.member}`, shows: () => `Display of ${f.member}` },
    "/api/users/username/:username": { url: () => `/api/users/username/${f.username}`, shows: () => `Display of ${f.member}` },
    "/api/users/:id/suggested": { url: () => `/api/users/${f.member}/suggested`, shows: () => f.stranger, why: "suggestions are chefs; the stranger is the one chef" },
    "/api/users/:id/catering/status": { url: () => `/api/users/${f.member}/catering/status`, shows: () => "Fixture catering bio" },
    "/api/users/:id/subscription/info": { url: () => `/api/users/${f.member}/subscription/info`, shows: () => "123.45" },
    "/api/stores/user/:userId": { url: () => `/api/stores/user/${f.member}`, shows: () => f.store },
    "/api/stores/check-handle/:handle": { url: () => `/api/stores/check-handle/${f.storeHandle}`, shows: () => "\"available\":false" },
    "/api/stores/:handle": { url: () => `/api/stores/${f.storeHandle}`, shows: () => f.store },
    "/api/stores/:id/stats": { url: () => `/api/stores/${f.store}/stats`, shows: () => "\"totalViews\":37" },
    "/api/stores/:id/drops": { url: () => `/api/stores/${f.store}/drops`, shows: () => "Fixture drop message" },
    "/api/marketplace/products/:id": { url: () => `/api/marketplace/products/${f.product}`, shows: () => "Fixture product" },
    "/api/marketplace/sellers/:sellerId/products": { url: () => `/api/marketplace/sellers/${f.member}/products`, shows: () => f.product },
    "/api/marketplace/storefront/:username": { url: () => `/api/marketplace/storefront/${f.username}`, shows: () => f.product },
    "/api/marketplace/sellers/:sellerId/analytics": { url: () => `/api/marketplace/sellers/${f.member}/analytics`, shows: () => "\"totalProducts\":1" },
    "/api/meal-planner/week/shared/:token/comments": { url: () => `/api/meal-planner/week/shared/${f.shareToken}/comments`, shows: () => "Fixture week comment" },
    "/api/meal-planner/leftovers/:id/suggestions": { url: () => `/api/meal-planner/leftovers/${f.leftover}/suggestions`, shows: () => "Fixture leftover" },
    "/api/meal-planner/week/shared/:token": { url: () => `/api/meal-planner/week/shared/${f.shareToken}`, shows: () => "Fixture dinner" },
    "/api/meal-planner/week/shared/:token/copy-impact": { url: () => `/api/meal-planner/week/shared/${f.shareToken}/copy-impact`, as: "other", why: "the owner is told 400 \"already your week plan\"; the person this route is for is another member" },
    "/api/events/:eventId": { url: () => `/api/events/${f.event}`, shows: () => "Fixture event" },
    "/api/events/:eventId/leaderboard": { url: () => `/api/events/${f.event}/leaderboard`, shows: () => f.leaderboardRow },
    "/api/events/:eventId/leaderboard/:userId": { url: () => `/api/events/${f.event}/leaderboard/${f.member}`, shows: () => f.leaderboardRow },
    "/api/events/user/:userId/participating": { url: () => `/api/events/user/${f.member}/participating`, shows: () => f.event },
    "/api/recipes/by-post/:postId": { url: () => `/api/recipes/by-post/${f.post}`, shows: () => f.recipe },
    "/api/recipes/:id/save-status": { url: () => `/api/recipes/${f.recipe}/save-status`, shows: () => "\"isSaved\":true" },
    "/api/recipes/users/:id/saved-recipes": { url: () => `/api/recipes/users/${f.member}/saved-recipes`, shows: () => f.recipe },
    "/api/pantry/users/:id/pantry": { url: () => `/api/pantry/users/${f.member}/pantry`, shows: () => "Fixture flour" },
    "/api/pantry/users/:id/pantry/expiring": { url: () => `/api/pantry/users/${f.member}/pantry/expiring`, shows: () => "Fixture flour" },
    "/api/pantry/users/:id/pantry/recipe-suggestions": { url: () => `/api/pantry/users/${f.member}/pantry/recipe-suggestions`, shows: () => f.recipe },
    "/api/clubs/:id/posts": { url: () => `/api/clubs/${f.club}/posts`, shows: () => "fixture club post" },
    "/api/clubs/challenges/:id": { url: () => `/api/clubs/challenges/${f.challenge}`, shows: () => "Fixture challenge" },
    "/api/clubs/:id": { url: () => `/api/clubs/${f.club}`, shows: () => `Fixture club ${tag}` },
    "/api/bites/active/:userId": { url: () => `/api/bites/active/${f.member}`, shows: () => "https://example.invalid/s.jpg" },
    "/api/bites/user/:userId": { url: () => `/api/bites/user/${f.member}`, shows: () => "https://example.invalid/s.jpg" },
    "/api/nutrition/users/:id/daily/:date": { url: () => `/api/nutrition/users/${f.member}/daily/${f.today}`, why: "no client page calls it, and the day it sums depends on the server's time zone (setHours on a UTC-parsed date; recorded in docs/ops/launch-campaign.md), so its numbers are not asserted" },
    "/api/nutrition/users/:id/logs": { url: () => `/api/nutrition/users/${f.member}/logs?startDate=${f.today}T00:00:00Z&endDate=${f.today}T23:59:59Z`, shows: () => "Fixture soup" },
    "/api/meal-plans/:id": { url: () => `/api/meal-plans/${f.mealPlan}`, shows: () => "Fixture blueprint" },
    "/api/meal-plans/:id/comments": { url: () => `/api/meal-plans/${f.mealPlan}/comments`, shows: () => "Fixture plan comment" },
    "/api/meal-plan-creators/:creatorId": { url: () => `/api/meal-plan-creators/${f.member}`, shows: () => `Display of ${f.member}` },
    "/api/meal-plan-creators/:creatorId/plans": { url: () => `/api/meal-plan-creators/${f.member}/plans`, shows: () => f.mealPlan },
    "/api/dm/threads/:id": { url: () => `/api/dm/threads/${f.thread}`, shows: () => `Display of ${f.other}` },
    "/api/dm/threads/:id/messages": { url: () => `/api/dm/threads/${f.thread}/messages`, shows: () => "fixture message" },
    "/api/remixes/recipe/:recipeId": { url: () => `/api/remixes/recipe/${f.otherRecipe}`, shows: () => f.recipe },
    "/api/remixes/user/:userId": { url: () => `/api/remixes/user/${f.member}`, shows: () => f.recipe },
    "/api/duets/recipe/:recipeId": { url: () => `/api/duets/recipe/${f.otherRecipe}`, shows: () => "fixture duet" },
    "/api/duets/user/:userId": { url: () => `/api/duets/user/${f.member}`, shows: () => "fixture duet" },
    "/api/cook-together/:sessionId": { url: () => `/api/cook-together/${f.session}`, shows: () => "Fixture session" },
    "/api/cook-together/user/:userId/history": { url: () => `/api/cook-together/user/${f.member}/history`, shows: () => f.session },
    "/api/orders/:id/download": { url: () => `/api/orders/${f.order}/download`, expect: 404, why: "needs a verified Square payment and a file on disk; the marketplace sweep (#1579) calls it with both" },
    "/api/orders/:id": { url: () => `/api/orders/${f.order}`, shows: () => f.digitalProduct },
    "/api/wedding/public-registry/:slug": { url: () => `/api/wedding/public-registry/${f.username}`, shows: () => "https://example.invalid/registry" },
    "/api/wedding/vendor-listings/:id": { url: () => `/api/wedding/vendor-listings/1`, expect: 403, why: "admin only, and the member is not an admin: the right answer" },
    "/api/reviews/recipe/:recipeId": { url: () => `/api/reviews/recipe/${f.recipe}`, shows: () => f.review },
    "/api/substitutions/:ingredient": { url: () => `/api/substitutions/butter`, why: "this fixture has no substitution rows, so it answers 200 with no items: nothing of the member's to show. It used to answer 500 here because substitutions.ts built its own pool; it now uses db/index's (substitutions-pool-idle-drop.postgres.test.ts covers it with data)" },
    "/api/allergies/profiles/:memberId": { url: () => `/api/allergies/profiles/${f.familyMember}`, shows: () => "peanut" },
    "/api/lookup/:barcode": { url: () => `/api/lookup/0000000000000`, why: "external barcode API, unreachable here; answers 200 null, so there is nothing of ours to show" },
    // Until 2026-12-27 this answered "missing_key", because no key was set here. P3's canaries now give GOOGLE_MAPS_API_KEY a value, and every
    // connection off this machine is refused (test-support/env-secret-canaries.ts), so the route reaches its Google call and reports the
    // failure -- still independent of whether Google is reachable, which was this entry's point (#1584). The keyless refusal is held by
    // google-proxy-guard P4 (#1993): 500 and no outbound request.
    "/api/google/:placeId/details": { url: () => `/api/google/fixture-place/details`, expect: 500, shows: () => "google_details_failed", why: "Google is refused here: the route's own failure answer, with no Google request completed" },
    // A 500 here until 2026-12-27: the database had 0002's competitions, not production's (GPT's column read, 03:39 UTC). Now it is production's.
    "/api/competitions/:id": { url: () => `/api/competitions/${f.competition}`, shows: () => "Fixture competition" },
    // Catering's provider-level reads: no suite called them over HTTP (Codex, #1584), so they are called here. The member is the provider.
    "/api/catering/providers/:providerId": { url: () => `/api/catering/providers/${f.member}`, as: "other", shows: () => "Fixture catering bio" },
    "/api/catering/providers/:providerId/availability": { url: () => `/api/catering/providers/${f.member}/availability?date=${f.today}`, as: "other", why: "a policy verdict for a date; it carries nothing stored to show" },
    "/api/catering/providers/:providerId/portfolio": { url: () => `/api/catering/providers/${f.member}/portfolio`, as: "other", shows: () => "Fixture portfolio item" },
    "/api/catering/providers/:providerId/packages": { url: () => `/api/catering/providers/${f.member}/packages`, as: "other", shows: () => "Fixture package" },
    "/api/catering/providers/:providerId/reviews": { url: () => `/api/catering/providers/${f.member}/reviews`, as: "other", shows: () => "Fixture catering review" },
    "/api/catering/users/:id/availability": { url: () => `/api/catering/users/${f.member}/availability`, shows: () => "America/Chicago" },
    "/api/catering/users/:id/packages": { url: () => `/api/catering/users/${f.member}/packages`, shows: () => "Fixture package" },
    // Catering's booking-scoped reads, as the booking's PROVIDER (who may see everything on it). B1 calls them as the customer and as a
    // stranger. Until this, none of these ten had an HTTP caller in any suite.
    "/api/catering/bookings/:id": { url: () => `/api/catering/bookings/${f.booking}`, shows: () => "Fixture booking event" },
    "/api/catering/bookings/:id/workspace": { url: () => `/api/catering/bookings/${f.booking}/workspace`, shows: () => "Fixture private task" },
    "/api/catering/bookings/:id/messages": { url: () => `/api/catering/bookings/${f.booking}/messages`, shows: () => "Fixture booking message" },
    "/api/catering/bookings/:id/files": { url: () => `/api/catering/bookings/${f.booking}/files`, shows: () => "fixture-provider-document.pdf" },
    "/api/catering/bookings/:id/files/active": { url: () => `/api/catering/bookings/${f.booking}/files/active?ids=${f.sharedFile},${f.providerFile}`, why: "answers the subset of the ids asked that the caller may see, so everything it can show is in the URL; B1 asserts that subset exactly for each party" },
    "/api/catering/bookings/:id/files/:fileId/download": { url: () => `/api/catering/bookings/${f.booking}/files/${f.providerFile}/download`, shows: () => "Fixture provider file body" },
    "/api/catering/bookings/:id/execution": { url: () => `/api/catering/bookings/${f.booking}/execution`, shows: () => "Fixture crew member" },
    "/api/catering/bookings/:id/closeout": { url: () => `/api/catering/bookings/${f.booking}/closeout`, shows: () => "fixture-shared-document.pdf" },
    "/api/catering/users/:id/inquiries": { url: () => `/api/catering/users/${f.member}/inquiries`, shows: () => "Fixture inquiry message" },
    "/api/catering/users/:id/status": { url: () => `/api/catering/users/${f.member}/status`, shows: () => "Fixture Town" },
    "/api/follows/status/:targetId":{ url: () => `/api/follows/status/${f.other}`, shows: () => "\"isFollowing\":true" },
    "/api/relations/:userId": { url: () => `/api/relations/${f.other}`, shows: () => "\"blocking\":false", why: "the caller's own block and mute toward one member; member-relations.postgres.test.ts covers it in depth" },
  };

  const appStack = (app as unknown as { _router: { stack: any[] } })._router.stack;
  // Taken before any request. P2 re-walks after every route has been called, so a route registered lazily by a request cannot escape P0
  // (Codex, #1584; the owner-path sweep's O1 does the same).
  const snapshot = enumerateGets(appStack);
  // Every parameterised GET the app serves is either called above or named here with who covers it -- or, honestly, that nobody does.
  // Matched EXACTLY in P0, so a new catering or staff-portal route fails here until it is called or accounted for (Codex, #1584: a blanket
  // prefix exclusion let routes nobody called pass both sweeps). "HTTP:" means a test file was found issuing that GET; searched 2026-12-04.
  //
  // /api/drinks/* by NAME as well (Codex, #1584: by prefix, a route registered as r.route(...).get(...) escaped both this P0 and the drinks
  // sweeps' source scans). Each entry says what drink-collection-premium-access does with it. What that suite proves is that no PAID
  // SLUG leaks -- not that the owner gets a 2xx.
  const NOT_CALLED_HERE: Record<string, string> = {
    "/api/drinks/challenges/:slug": "paid-slug sweep P1 (drinks.ts): called",
    "/api/drinks/challenges/:slug/submissions": "paid-slug sweep P1 (drinks.ts): called",
    "/api/drinks/remixes/:slug": "paid-slug sweep P1 (drinks.ts): called",
    "/api/drinks/remix-chain/:slug": "paid-slug sweep P1 (drinks.ts): called",
    "/api/drinks/user/:slug": "paid-slug sweep P1 (drinks.ts): called",
    "/api/drinks/drops/creator/:userId": "paid-slug sweep P1 (drinks.ts): called, reason recorded there",
    "/api/drinks/drops/:id": "paid-slug sweep P1 (drinks.ts): called, on a fixture row added by #1575 (merged 2026-12-05)",
    "/api/drinks/drops/:id/rsvp-status": "paid-slug sweep P1 (drinks.ts): called, on a fixture row added by #1575 (merged 2026-12-05)",
    "/api/drinks/drops/:id/rsvps": "paid-slug sweep P1 (drinks.ts): called, on a fixture row added by #1575 (merged 2026-12-05)",
    "/api/drinks/roadmap/creator/:userId": "paid-slug sweep P1 (drinks.ts): called, reason recorded there",
    "/api/drinks/creator-posts/creator/:userId": "paid-slug sweep P1 (drinks.ts): called, reason recorded there",
    "/api/drinks/creator/:userId/badges": "paid-slug sweep P1 (drinks.ts): called, reason recorded there",
    "/api/drinks/creator/:userId": "paid-slug sweep P1 (drinks.ts): called",
    "/api/drinks/creator/:userId/activity": "paid-slug sweep P1 (drinks.ts): called",
    "/api/drinks/creators/:userId/follow-status": "paid-slug sweep P1 (drinks.ts): called, reason recorded there",
    "/api/drinks/creators/:userId": "paid-slug sweep P1 (drinks.ts): called",
    "/api/drinks/creators/:userId/membership/status": "paid-slug sweep P1 (drinks.ts): called, reason recorded there",
    "/api/drinks/collections/:id/wishlist-status": "paid-slug sweep P1 (drinks.ts): called, reason recorded there",
    "/api/drinks/collections/public/:userId": "paid-slug sweep P1 (drinks.ts): called",
    "/api/drinks/gifts/:token": "paid-slug sweep P1 (drinks.ts): called, on a fixture row added by #1575 (merged 2026-12-05)",
    "/api/drinks/bundles/public/:userId": "paid-slug sweep P1 (drinks.ts): called",
    "/api/drinks/bundles/:id": "paid-slug sweep P1 (drinks.ts): called",
    "/api/drinks/bundles/:id/ownership": "paid-slug sweep P1 (drinks.ts): called, reason recorded there",
    "/api/drinks/bundles/checkout-sessions/:sessionId/status": "paid-slug sweep P1 (drinks.ts): called, on a fixture row added by #1575 (merged 2026-12-05)",
    "/api/drinks/collections/:id/reviews": "paid-slug sweep P1 (drinks.ts): called, reason recorded there",
    "/api/drinks/collections/:id/ownership": "paid-slug sweep P1 (drinks.ts): called, reason recorded there",
    "/api/drinks/collections/checkout-sessions/:sessionId/status": "paid-slug sweep P1 (drinks.ts): called, on a fixture row added by #1575 (merged 2026-12-05)",
    "/api/drinks/collections/:id": "paid-slug sweep P1 (drinks.ts): called",
    "/api/drinks/custom-drinks/user/:userId": "paid-slug sweep P1 (drinks.ts): called, reason recorded there",
    "/api/drinks/custom-drinks/:id": "paid-slug sweep P1 (drinks.ts): called, on a fixture row added by #1575 (merged 2026-12-05)",
    "/api/drinks/custom-drinks/:id/photos": "paid-slug sweep P1 (drinks.ts): called, on a fixture row added by #1575 (merged 2026-12-05)",
    "/api/drinks/custom-drinks/:id/liked": "paid-slug sweep P1 (drinks.ts): called, on a fixture row added by #1575 (merged 2026-12-05)",
    "/api/drinks/custom-drinks/:id/saved": "paid-slug sweep P1 (drinks.ts): called, on a fixture row added by #1575 (merged 2026-12-05)",
    "/api/drinks/custom-drinks/saved/:userId": "paid-slug sweep P1 (drinks.ts): called, reason recorded there",
    "/api/drinks/user-drink-stats/:userId": "paid-slug sweep P1 (drinks.ts): called, reason recorded there",
    "/api/drinks/campaigns/creator/:userId": "paid-slug sweep C1 (drinks subrouters): called",
    "/api/drinks/campaigns/:id/rollout": "paid-slug sweep C1 (drinks subrouters): called",
    "/api/drinks/campaigns/:id/rollout-timeline": "paid-slug sweep C1 (drinks subrouters): called",
    "/api/drinks/campaigns/:id/stage-recaps": "paid-slug sweep C1 (drinks subrouters): called",
    "/api/drinks/campaigns/:id/experiments": "paid-slug sweep C1 (drinks subrouters): called",
    "/api/drinks/campaigns/:id/follow-status": "paid-slug sweep C1 (drinks subrouters): called",
    "/api/drinks/campaigns/:id/variants": "paid-slug sweep C1 (drinks subrouters): called",
    "/api/drinks/campaigns/:id/goals": "paid-slug sweep C1 (drinks subrouters): called",
    "/api/drinks/campaigns/:id/retrospective": "paid-slug sweep C1 (drinks subrouters): called",
    "/api/drinks/campaigns/:slug": "paid-slug sweep C1 (drinks subrouters): called",
    "/api/drinks/campaigns/:id/playbook-fit": "paid-slug sweep C1 (drinks subrouters): called",
    "/api/drinks/campaigns/:id/playbook-onboarding": "paid-slug sweep C1 (drinks subrouters): called",
    "/api/drinks/campaigns/:id/playbook-drift": "paid-slug sweep C1 (drinks subrouters): called",
    "/api/catering/bookings/:id/offer": "HTTP: catering-offer-negotiation-http, catering-booking-amendments-http",
    "/api/catering/bookings/:id/amendments": "HTTP: catering-booking-amendments-http, catering-billing-adjustments-http",
    "/api/catering/bookings/:id/billing": "HTTP: catering-billing-adjustments-http",
    "/api/catering/bookings/:id/billing/payment-attempts/:attemptId": "HTTP: async-failure-http, auth-db-outage",
    "/api/ops/admin/members/:id": "HTTP: admin-members, account-deactivation (staff portal; needs a staff session)",
    "/api/ops/admin/members/:id/closure-preview": "HTTP: admin-members",
  };

  test("P0 every parameterised GET the live app serves is called here, or accounted for by name", () => {
    const served = [...new Set(snapshot.gets.filter((p) => p.includes(":")))].sort();
    // 140 measured on 2026-12-04. A floor so a broken walk cannot pass by finding nothing; it may only grow.
    assert.ok(served.length >= 140, `only ${served.length} parameterised GETs found -- the walk stopped seeing routers`);
    const here = Object.keys(ROUTES);
    const elsewhere = Object.keys(NOT_CALLED_HERE);
    assert.deepEqual(here.filter((r) => elsewhere.includes(r)), [], "a route is both called here and accounted for elsewhere");
    assert.deepEqual(served.filter((r) => !here.includes(r) && !elsewhere.includes(r)), [],
      "a parameterised GET nobody accounts for -- give it a row to call it on here, or name who covers it");
    assert.deepEqual([...here, ...elsewhere].filter((r) => !served.includes(r)), [], "these entries name routes the app no longer serves");
  });

  const DEFAULT_EXPECT = 200;
  const who = (call: Call) => (call.as === "other" ? other : member);

  test("P1 every route answers its caller with the expected status, and shows the fixture it was pointed at", { timeout: 10 * 60_000 }, async () => {
    const wrong: string[] = [];
    for (const [route, call] of Object.entries(ROUTES)) {
      assert.ok(call.shows || call.why, `${route} has neither shows nor a reason why not`);
      const url = call.url();
      assert.ok(!url.includes("undefined"), `${route}: the fixture never set a value used in ${url}`);
      if (call.shows) assert.ok(!url.includes(call.shows()) && call.shows() !== who(call), `${route}: shows ${call.shows()}, which an echo of the URL or the caller satisfies`);
      const r = await get(url, who(call));
      const expected = call.expect ?? DEFAULT_EXPECT;
      if (r.status !== expected) wrong.push(`${route} -> ${r.status}, expected ${expected}: ${r.text.replace(/\s+/g, " ").slice(0, 200)}`);
      else if (call.shows && !r.text.includes(call.shows())) wrong.push(`${route} -> ${r.status} without ${call.shows()}: ${r.text.replace(/\s+/g, " ").slice(0, 200)}`);
    }
    assert.deepEqual(wrong, [], "the owner could not reach their own object, or reached it and it was empty");
  });

  // A booking has two parties, and what one may see the other may not: P1 proves the provider reaches everything, so B1 proves the
  // customer reaches the shared half and NONE of the provider-private half, and that a stranger learns nothing at all. Every status is
  // exact; every "never" is a fixture string that does exist on the booking, so it cannot pass by the record being missing.
  test("B1 a catering booking's reads: the customer sees the shared records and none of the provider's private ones; a stranger sees nothing", { timeout: 5 * 60_000 }, async () => {
    const b = `/api/catering/bookings/${f.booking}`;
    const privateText = ["Fixture private task", "Fixture provider-only note", "Fixture private timeline item", "Fixture crew member", "Fixture private chafing dish", "Fixture access private note", "Fixture closeout private note", "Fixture checklist private note", "fixture-provider-document.pdf", "Fixture provider file body", f.providerFile];
    type Party = { path: string; status: number; shows?: string[]; never?: string[] };
    const customer: Party[] = [
      { path: b, status: 200, shows: ["Fixture booking event"] },
      { path: `${b}/workspace`, status: 200, shows: ["Fixture shared task", "Fixture customer note", "Fixture venue hall"], never: privateText },
      { path: `${b}/messages`, status: 200, shows: ["Fixture booking message"] },
      { path: `${b}/files`, status: 200, shows: ["fixture-shared-document.pdf", f.sharedFile], never: privateText },
      { path: `${b}/files/${f.sharedFile}/download`, status: 200, shows: ["Fixture shared file body"] },
      { path: `${b}/files/${f.providerFile}/download`, status: 404, never: privateText },
      { path: `${b}/execution`, status: 200, shows: ["Fixture shared timeline item", "Fixture shared folding tables"], never: privateText },
      { path: `${b}/closeout`, status: 200, shows: ["fixture-shared-document.pdf"], never: privateText },
      // Received inquiries and the catering status are the PROVIDER's own pages; the customer is anyone else for them.
      { path: `/api/catering/users/${f.member}/inquiries`, status: 403, never: ["Fixture inquiry message"] },
      { path: `/api/catering/users/${f.member}/status`, status: 403, never: ["Fixture Town"] },
    ];
    const wrong: string[] = [];
    const check = (as: string, p: Party, r: { status: number; text: string }) => {
      if (r.status !== p.status) wrong.push(`${p.path} as ${as} -> ${r.status}, expected ${p.status}: ${r.text.replace(/\s+/g, " ").slice(0, 160)}`);
      for (const s of p.shows ?? []) if (!r.text.includes(s)) wrong.push(`${p.path} as ${as}: missing ${s}`);
      for (const s of p.never ?? []) if (r.text.includes(s)) wrong.push(`${p.path} as ${as}: DISCLOSED ${s}`);
    };
    for (const p of customer) check("customer", p, await get(p.path, other));
    // P1 asks the provider for one string per route; the records with a private half are asked for in full, so the customer's
    // "never" strings are proven to exist on this booking and to reach the one person allowed them.
    for (const p of [
      { path: `${b}/workspace`, status: 200, shows: ["Fixture private task", "Fixture shared task", "Fixture provider-only note"] },
      { path: `${b}/execution`, status: 200, shows: ["Fixture private timeline item", "Fixture shared timeline item", "Fixture crew member", "Fixture private chafing dish", "Fixture shared folding tables", "Fixture access private note", "crew_confirmed"] },
      { path: `${b}/closeout`, status: 200, shows: ["Fixture closeout private note", "Fixture checklist private note", "equipment_return_confirmed"] },
      { path: `${b}/files`, status: 200, shows: ["fixture-provider-document.pdf", "fixture-shared-document.pdf"] },
    ]) check("provider", p, await get(p.path, member));

    // Provider-only STRUCTURE, absent from the customer's payload whether or not any fixture string is in it (Codex, #1588, two rounds).
    // Strings cannot see these: the milestone board and the closeout checklist are emitted even with no rows; positions and timestamps
    // on shared records (which reveal private ordering and private-era activity) are numbers and dates; and the provider-only readiness
    // signals have fixed wording. Each probe must find its thing in the PROVIDER's payload, so none can pass because a key was renamed.
    // A probe marked customerOnly has no reliable provider positive (a blocker appears only in the blocked state); its signal probe
    // alongside it is the positive control.
    const at = (json: any, path: string) => path.split(".").reduce<any>((o, k) => (o != null && typeof o === "object" && k in o ? o[k] : undefined), json);
    const has = (path: string) => (json: any) => at(json, path) !== undefined;
    const anyItemHas = (list: string, key: string) => (json: any) => (at(json, list) ?? []).some((item: any) => item != null && key in item);
    const anySignal = (list: string, signal: string) => (json: any) => (at(json, list) ?? []).some((item: any) => item?.signal === signal);
    type Probe = { name: string; present: (json: any) => boolean; customerOnly?: boolean };
    const PROBES: Array<[string, Probe[]]> = [
      [`${b}/execution`, [
        { name: "staff", present: has("staff") },
        { name: "milestones", present: has("milestones") },
        { name: "readiness.milestones", present: has("readiness.milestones") },
        { name: "timeline[].sortOrder", present: anyItemHas("timeline", "sortOrder") },
        { name: "timeline[].updatedAt", present: anyItemHas("timeline", "updatedAt") },
        { name: "timeline[].createdAt", present: anyItemHas("timeline", "createdAt") },
        { name: "equipment[].createdAt", present: anyItemHas("equipment", "createdAt") },
        { name: "access.updatedAt", present: has("access.updatedAt") },
        { name: "access.providerPrivateNotes", present: has("access.providerPrivateNotes") },
        // The shared item was completed while still private: the provider gets the instant, the customer only the fact.
        { name: "timeline[].completedAt from the private era", present: (json: any) => (json.timeline ?? []).some((item: any) => item.completed === true && item.completedAt != null) },
        { name: "readiness.signals[staffing]", present: anySignal("readiness.signals", "staffing") },
        { name: "readiness.blockers[staffing]", present: anySignal("readiness.blockers", "staffing"), customerOnly: true },
      ]],
      [`${b}/closeout`, [
        { name: "checklist", present: has("checklist") },
        { name: "providerReview", present: has("providerReview") },
        { name: "closeout.updatedAt", present: has("closeout.updatedAt") },
        { name: "closeout.providerNotes", present: has("closeout.providerNotes") },
        { name: "readiness.signals[checklist]", present: anySignal("readiness.signals", "checklist") },
        { name: "readiness.blockers[checklist]", present: anySignal("readiness.blockers", "checklist"), customerOnly: true },
      ]],
    ];
    for (const [path, probes] of PROBES) {
      const views = { provider: await get(path, member), customer: await get(path, other) };
      for (const [as, r] of Object.entries(views)) {
        if (r.status !== 200) { wrong.push(`${path} as ${as} -> ${r.status}`); continue; }
        const json = JSON.parse(r.text);
        // The customer's shared records must exist for "none of them carries X" to mean anything, and the completed one must say so.
        if (as === "customer" && path.endsWith("/execution") && !((json.timeline ?? []).some((item: any) => item.completed === true) && (json.equipment?.length ?? 0) > 0)) wrong.push(`${path} as customer: no completed shared timeline item, or no shared equipment, to inspect`);
        for (const probe of probes) {
          const present = probe.present(json);
          if (as === "provider" && !present && !probe.customerOnly) wrong.push(`${path} as provider: no ${probe.name} -- the customer check would be vacuous`);
          if (as === "customer" && present) wrong.push(`${path} as customer: DISCLOSED ${probe.name}`);
        }
      }
    }

    // Fields that are SERVER-ONLY, for both parties (Codex, #1588 round 3): the serializers leave them out, so a route that bypassed its
    // serializer would hand them over with no fixture string to notice. Each list they live in must be non-empty here, or "no item
    // carries X" means nothing.
    const SERVER_ONLY: Array<[string, string, string]> = [
      [b, "booking", "cancellationReason"],
      [`${b}/messages`, "messages[]", "threadId"],
      [`${b}/workspace`, "activity[]", "actorUserId"],
      [`${b}/files`, "files[]", "storageKey"],
      [`${b}/files`, "files[]", "storageProvider"],
    ];
    for (const [as, id] of [["provider", member], ["customer", other]] as const) {
      for (const [path, where, key] of SERVER_ONLY) {
        const r = await get(path, id);
        if (r.status !== 200) { wrong.push(`${path} as ${as} -> ${r.status}`); continue; }
        const json = JSON.parse(r.text);
        const items = where.endsWith("[]") ? (json[where.slice(0, -2)] ?? []) : [json[where]];
        if (items.length === 0 || items.some((item: any) => item == null)) { wrong.push(`${path} as ${as}: no ${where} to inspect for ${key}`); continue; }
        if (items.some((item: any) => key in item)) wrong.push(`${path} as ${as}: DISCLOSED server-only ${where}.${key}`);
      }
    }

    // Counts are disclosures too: the workspace summary counts files with the actor's own visibility filter, so the customer is told 1
    // (the shared file) and never 2. And no party is ever handed the private storage location of a file, only the download route.
    const storageKeys = (await local.query(`SELECT storage_key FROM catering_booking_files WHERE booking_id = $1`, [f.booking])).rows.map((row) => String(row.storage_key));
    assert.equal(storageKeys.length, 2, "both uploads are stored");
    for (const [as, id, files] of [["provider", member, 2], ["customer", other, 1]] as const) {
      const ws = await get(`${b}/workspace`, id);
      const count = ws.status === 200 ? JSON.parse(ws.text).summary?.activeFileCount : undefined;
      if (count !== files) wrong.push(`${b}/workspace as ${as}: summary.activeFileCount ${count}, expected ${files}`);
      for (const path of [`${b}/files`, `${b}/workspace`, `${b}/closeout`]) {
        const r = await get(path, id);
        for (const key of storageKeys) if (r.text.includes(key)) wrong.push(`${path} as ${as}: DISCLOSED a storage key`);
      }
    }

    // The presence check answers a subset of the ids asked: both for the provider, only the shared one for the customer.
    const active = `${b}/files/active?ids=${f.sharedFile},${f.providerFile}`;
    for (const [as, id, expected] of [["provider", member, [f.sharedFile, f.providerFile].sort()], ["customer", other, [f.sharedFile]]] as const) {
      const r = await get(active, id);
      if (r.status !== 200) { wrong.push(`${active} as ${as} -> ${r.status}`); continue; }
      const got = [...(JSON.parse(r.text).active ?? [])].sort();
      if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push(`${active} as ${as}: active ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
    }

    // A stranger is told the booking does not exist -- the same 404 an unknown id gets -- and nothing on it; anonymous is refused.
    const everything = [...privateText, "Fixture booking event", "Fixture shared task", "Fixture customer note", "Fixture booking message", "fixture-shared-document.pdf", "Fixture shared file body", "Fixture shared timeline item", f.sharedFile];
    const bookingPaths = [b, `${b}/workspace`, `${b}/messages`, `${b}/files`, active, `${b}/files/${f.sharedFile}/download`, `${b}/files/${f.providerFile}/download`, `${b}/execution`, `${b}/closeout`];
    for (const path of bookingPaths) {
      check("stranger", { path, status: 404, never: everything }, await get(path, f.stranger));
      check("anonymous", { path, status: 401, never: everything }, await get(path, null));
    }
    for (const path of [`/api/catering/users/${f.member}/inquiries`, `/api/catering/users/${f.member}/status`]) {
      check("stranger", { path, status: 403, never: ["Fixture inquiry message", "Fixture Town"] }, await get(path, f.stranger));
    }
    assert.deepEqual(wrong, []);
  });

  // The customer's view must not depend on the provider's private records AT ALL: the twin booking has the same shared records and none
  // of the private ones, so every aggregate the customer is given -- readiness signals and blockers, file and unread counts, activity
  // totals -- must be identical between the two. The provider's must differ, or the private records were not doing anything.
  test("B2 the customer's aggregates are identical with and without the provider's private records; the provider's are not", async () => {
    const wrong: string[] = [];
    const pick = (path: string, json: any) => path.endsWith("/workspace")
      ? { summary: json.summary, activityTotal: json.activityPagination?.total, tasks: json.tasks?.length }
      : path.endsWith("/execution") ? { readiness: json.readiness, timeline: json.timeline?.length, equipment: json.equipment?.length }
      : { readiness: json.readiness, documents: json.documents?.length, eventServiceOccurred: json.eventServiceOccurred };
    for (const section of ["workspace", "execution", "closeout"]) {
      const views: Record<string, unknown> = {};
      for (const [as, id] of [["provider", member], ["customer", other]] as const) {
        for (const [which, bookingId] of [["private", f.booking], ["twin", f.twinBooking]] as const) {
          const path = `/api/catering/bookings/${bookingId}/${section}`;
          const r = await get(path, id);
          if (r.status !== 200) { wrong.push(`${path} as ${as} -> ${r.status}`); continue; }
          views[`${as}/${which}`] = pick(path, JSON.parse(r.text));
        }
      }
      // The access fixture is chosen so a private note counted as an instruction would move this signal to ready; it must not.
      if (section === "execution") {
        for (const which of ["private", "twin"]) {
          const signal = (views[`customer/${which}`] as any)?.readiness?.signals?.find((item: any) => item.signal === "venue_access");
          if (signal?.state !== "needs_attention") wrong.push(`execution as customer (${which}): venue_access is ${signal?.state}, expected needs_attention`);
        }
      }
      if (JSON.stringify(views["customer/private"]) !== JSON.stringify(views["customer/twin"])) {
        wrong.push(`${section}: the customer's aggregates change with the provider's private records: ${JSON.stringify(views["customer/private"])} vs ${JSON.stringify(views["customer/twin"])}`);
      }
      if (JSON.stringify(views["provider/private"]) === JSON.stringify(views["provider/twin"])) {
        wrong.push(`${section}: the provider's aggregates do not change with the private records either, so the customer comparison proves nothing`);
      }
    }
    assert.deepEqual(wrong, []);
  });

  test("P2 nobody else gets a 5xx from these routes either: the other member, a stranger and an anonymous caller", { timeout: 10 * 60_000 }, async () => {
    const fivexx: string[] = [];
    for (const [route, call] of Object.entries(ROUTES)) {
      for (const as of [other, f.stranger, null]) {
        const r = await get(call.url(), as);
        if ((r.status >= 500 || r.status === 0) && !(call.expect === r.status)) fivexx.push(`${route} as ${as ?? "anonymous"} -> ${r.status}`);
      }
    }
    assert.deepEqual(fivexx, []);
    assert.deepEqual(enumerateGets(appStack), snapshot, "a request registered or removed routes after P0's walk -- the ledger ran on a stale list");
  });

  // A joined `users` row is the whole record: password hash, email, phone, provider ids. #1904's run found GET /api/remixes and
  // /api/remixes/recipe/:id handing every remixer's hash, email and phone to anonymous callers. This holds the line for every GET the app
  // serves -- the parameterised ones above, on populated rows, and every parameterless one -- for each kind of caller.
  test("P3 no GET answer carries a stored password hash, a phone number, another member's email, or any part of a server secret, to anyone", { timeout: 15 * 60_000 }, async () => {
    const people = [member, other, f.stranger];
    const phones = people.map((_, index) => `555${String(9000 + index)}`);
    const parameterless = [...new Set(snapshot.gets.filter((p) => !p.includes(":") && !hasPattern(p)))].sort();
    const leaks: string[] = [];
    let calls = 0;
    let withFixture = 0;
    let controlSeen = 0;
    const check = async (route: string, url: string, as: string | null) => {
      const r = await get(url, as);
      calls += 1;
      if (people.some((id) => r.text.includes(id))) withFixture += 1;
      const who = as ?? "anonymous";
      if (r.text.includes(PASSWORD_CANARY)) leaks.push(`${route} as ${who}: a password hash`);
      // Any piece of a server secret, in the body or a header, except the two values published to the browser on purpose (publicByDesign).
      for (const name of env.piecesIn(`${r.headers}\n${r.text}`)) {
        if (route === "/api/google/maps-script" && name === "GOOGLE_MAPS_BROWSER_KEY") controlSeen += 1;
        if (!publicByDesign(env, route, name, r)) leaks.push(`${route} as ${who}: part of ${name}`);
      }
      for (const [index, id] of people.entries()) {
        if (r.text.includes(phones[index])) leaks.push(`${route} as ${who}: ${id === as ? "their own" : `${id}'s`} phone`);
        if (id !== as && r.text.includes(`${id}@test.invalid`)) leaks.push(`${route} as ${who}: ${id}'s email`);
      }
    };
    // The three lists that leaked must really list the fixture, or breaking one (an error, an empty list) would pass this test.
    for (const path of ["/api/remixes", "/api/recipes/trending"]) {
      for (const as of [member, null]) {
        const r = await get(path, as);
        assert.equal(r.status, 200, `${path} as ${as ?? "anonymous"}: ${r.text.slice(0, 300)}`);
        assert.ok(r.text.includes(member), `${path} as ${as ?? "anonymous"} must list the fixture member's remix or recipe: ${r.text.slice(0, 300)}`);
      }
    }
    for (const [route, call] of Object.entries(ROUTES)) for (const as of [member, other, f.stranger, null]) await check(route, call.url(), as);
    for (const path of parameterless) for (const as of [member, null]) await check(path, path, as);
    console.log(`[param-sweep P3] ${calls} calls, ${withFixture} carried a fixture member's id; ${leaks.length} leaks; ${network.outbound.length} outbound attempts refused`);
    for (const line of [...new Set(network.outbound)].slice(0, 20)) console.log(`[param-sweep P3] refused: ${line}`);
    // Measured 2026-12-25 on main at 303c1997, before the fix: 21 leaks from three routes -- /api/remixes, /api/remixes/recipe/:recipeId and
    // /api/recipes/trending -- each giving a hash, an email and a phone to anonymous callers and other members alike.
    assert.deepEqual(leaks, []);
    // Not vacuous: the answers really did carry these members (their posts, comments, remixes, profiles).
    assert.ok(withFixture >= 100, `only ${withFixture} answers named a fixture member -- the check is looking at almost nothing`);
    // The environment scan's control: maps-script hands out the browser key's canary, so the canaries reached the app and the scan finds them.
    assert.equal(controlSeen, 2, "maps-script's browser-key canary was not found for the member and anonymous calls: the environment scan is blind");
  });
}
