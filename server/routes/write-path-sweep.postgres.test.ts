/**
 * Every write the live app serves -- every POST, PUT, PATCH and DELETE -- called with an empty JSON body and made-up ids, by an anonymous
 * caller and by a brand-new signed-in member, against a database shaped the way production is.
 *
 * Why this exists. The GET sweeps (owner-path #1580, parameterised #1584 and #1588) call every read the app serves; nothing called the
 * 431 writes. This is the cheapest honest layer of that: it does not prove any write DOES the right thing, only two things that must hold
 * for every one of them, and which a single forgotten line breaks:
 *
 *  A1 an anonymous caller is refused (401/403) by every write, except the ones named in PUBLIC_WRITES with the reason they are public.
 *     A new write registered without `requireAuth` fails here until someone decides, in writing, that it is meant to be public.
 *  M1 a signed-in member who sends an empty body never gets a 5xx: a malformed request is the caller's mistake and is answered 4xx.
 *     Every exception is named in KNOWN_5XX with its reason, matched exactly, so the list can only shrink.
 *  M2 a write aimed at ids that exist nowhere never claims success, except the idempotent ones named in SUCCEEDS_ON_MISSING.
 *  C1 no answer, to either caller, carries a password hash (anyone's, the caller's own included), or another member's phone or email.
 *     Every member row carries a canary of each (test-support/secret-canary.ts), as the GET sweep's P3 does for reads.
 *
 * Its first run found eight writes that answered 500 to an empty body (adaptive planner x3, direct messages x2, payments x2, editing a
 * post); they are fixed in the same change, and are why server/lib/parse-request-body.ts exists. M2 found four more that answered 200
 * with an empty object for a row that does not exist (meal-planner accept/dismiss/complete/consume), also fixed.
 *
 * Each route is called by its OWN fresh member, so a write that signs out, closes or blocks its caller cannot change what the next route
 * sees. The route list is read from the live Express router (test-support/live-route-walk.ts), as the GET sweeps read it.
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
import express from "express";
import { testAuthHeader } from "../test-support/auth-test-env";
// Imported before the app: it records mount paths as routers register.
import { enumerateGets, enumerateMethod, type Layer } from "../test-support/live-route-walk";

const PG_URL = process.env.CS_TEST_PG_URL;
const METHODS = ["post", "put", "patch", "delete"] as const;

// The walk, for writes, on registration shapes built here (no database).
test("W0 the write walk finds each method under nested mounts, .all() for every method, and leaves GETs exactly as they were", () => {
  const app = express();
  const inner = express.Router();
  inner.get("/read", (_q, r) => { r.end(); });
  inner.post("/create", (_q, r) => { r.end(); });
  inner.put("/replace/:id", (_q, r) => { r.end(); });
  inner.patch("/edit/:id", (_q, r) => { r.end(); });
  inner.delete("/remove/:id", (_q, r) => { r.end(); });
  inner.all("/any", (_q, r) => { r.end(); });
  inner.route("/chained").post((_q, r) => { r.end(); }).delete((_q, r) => { r.end(); });
  const outer = express.Router();
  outer.use("/inner", inner);
  app.use("/api", outer);
  const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;
  assert.deepEqual(enumerateMethod(stack, "post").paths.sort(), ["/api/inner/any", "/api/inner/chained", "/api/inner/create"]);
  assert.deepEqual(enumerateMethod(stack, "put").paths.sort(), ["/api/inner/any", "/api/inner/replace/:id"]);
  assert.deepEqual(enumerateMethod(stack, "patch").paths.sort(), ["/api/inner/any", "/api/inner/edit/:id"]);
  assert.deepEqual(enumerateMethod(stack, "delete").paths.sort(), ["/api/inner/any", "/api/inner/chained", "/api/inner/remove/:id"]);
  assert.deepEqual(enumerateGets(stack).gets.sort(), ["/api/inner/any", "/api/inner/read"]);
});

/**
 * Writes an anonymous caller is NOT refused by, each with the answer it gives to an empty body and why it is public. Matched exactly in
 * A1: a route that starts refusing anonymous callers fails too, so its entry has to be deleted rather than left to excuse something else.
 */
const PUBLIC_WRITES: Record<string, { status: number; why: string }> = {
  "POST /api/auth/login": { status: 400, why: "signing in" },
  "POST /api/auth/signup": { status: 400, why: "creating an account" },
  "POST /api/auth/logout": { status: 200, why: "signing out is idempotent and needs no session" },
  "POST /api/auth/resend-verification": { status: 400, why: "a member who cannot sign in yet asks for the email again" },
  "POST /api/auth/verify-email": { status: 400, why: "the link in that email, opened before signing in" },
  "POST /api/auth/forgot-password": { status: 400, why: "a member who forgot their password cannot sign in to ask for a reset link" },
  "POST /api/auth/reset-password": { status: 400, why: "the reset link in that email, used while signed out; the link itself is the credential" },
  "POST /api/wedding/rsvp": { status: 400, why: "a wedding guest answers by the token in their invitation; they have no account" },
  "POST /api/wedding/vendor-listings": { status: 400, why: "a vendor's public submission; it is stored as pending for moderation" },
  "POST /api/catering/webhooks/square": { status: 503, why: "Square's webhook; authenticated by its signature, and refused while unconfigured (as here)" },
  "POST /api/wedding/subscription/webhooks/square": { status: 503, why: "Square's webhook; same" },
  "POST /api/drinks/collections/payments/square/webhook": { status: 400, why: "Square's webhook; refused without a signature" },
  "POST /api/drinks/events": { status: 400, why: "anonymous analytics event (view, share) for a public drink" },
  "POST /api/pet-food/events": { status: 400, why: "anonymous analytics event for a public pet-food page" },
  "POST /api/meal-planner/events": { status: 400, why: "anonymous analytics event" },
  "POST /api/drinks/drops/:id/events": { status: 400, why: "anonymous analytics event on a public drop" },
  "POST /api/drinks/campaigns/:id/spotlight-events": { status: 400, why: "anonymous analytics event on a public campaign" },
  "POST /api/drinks/campaigns/:id/surface-events": { status: 400, why: "anonymous analytics event on a public campaign" },
  "POST /api/drinks/campaigns/:id/variants/:variantId/events": { status: 400, why: "anonymous analytics event on a campaign variant" },
  "POST /api/drinks/collections/:id/track-view": { status: 404, why: "anonymous view counter on a public collection (404: the id here exists nowhere)" },
  "POST /api/stores/drops/:dropId/click": { status: 200, why: "anonymous click counter; answers ok even for an unknown drop, and changes nothing then" },
  "PATCH /api/stores/:id/increment-view": { status: 200, why: "anonymous view counter on a public store; same" },
  "POST /api/export/csv": { status: 400, why: "turns the list in the request into a file; reads and stores nothing" },
  "POST /api/export/text": { status: 400, why: "same" },
  "POST /api/export/instacart-links": { status: 400, why: "same, into links" },
};
// The staff portal is served only on the ops host: from the member site every /api/ops path is 404 by design (the host boundary in
// app.ts), for everyone. Its own authentication is covered by the admin-staff and admin-members suites, on the ops host.
const STAFF_PORTAL = /^(POST|PUT|PATCH|DELETE) \/api\/ops\//;

/**
 * Writes that answer a signed-in member's empty body with 5xx, each with the status and why. Matched exactly in M1.
 */
const KNOWN_5XX: Record<string, { status: number; why: string }> = {
  // Payment paths that are switched off until Square is configured, and say so: deliberate, and the switch is Myron's (record).
  "POST /api/catering/bookings/:id/billing/invoices/:invoiceId/pay": { status: 503, why: "online catering payment is off until Square is configured" },
  "POST /api/catering/webhooks/square": { status: 503, why: "webhook unconfigured" },
  "POST /api/wedding/subscription/webhooks/square": { status: 503, why: "webhook unconfigured" },
  "POST /api/drinks/bundles/:id/create-checkout": { status: 503, why: "Square unconfigured: a fixed message and SQUARE_NOT_CONFIGURED (M3)" },
  "POST /api/drinks/collections/:id/create-checkout": { status: 503, why: "Square unconfigured: a fixed message and SQUARE_NOT_CONFIGURED (M3)" },
  "POST /api/drinks/creators/:userId/membership/create-checkout": { status: 503, why: "Square unconfigured: a fixed message and SQUARE_NOT_CONFIGURED (M3)" },
  "POST /api/wedding/subscription/sandbox/cancel": { status: 503, why: "Wedding Square sandbox is a written stop until Myron approves (record)" },
  "POST /api/wedding/subscription/sandbox/card-setup": { status: 503, why: "same" },
  "POST /api/wedding/subscription/sandbox/payment-method": { status: 503, why: "same" },
  "POST /api/wedding/subscription/sandbox/payment-method/reconcile": { status: 503, why: "same" },
  "POST /api/wedding/subscription/sandbox/submit": { status: 503, why: "same" },
  // Recipe import is paused until an imported recipe can be owned and private (recipe-import-privacy.postgres.test.ts): it was written as
  // a public recipe nobody owns. A deliberate 503 that says so, decided 2026-12-19 and put to GPT; delete these four when it resumes.
  "POST /api/recipes/import-paprika": { status: 503, why: "recipe import paused: imported recipes became public and ownerless" },
  "POST /api/recipes/import-anylist": { status: 503, why: "same" },
  "POST /api/recipes/import-plan-to-eat": { status: 503, why: "same" },
  "POST /api/recipes/import-url": { status: 503, why: "same" },
  // The shared product allergen write is paused (GPT, #1536, 2026-12-26 13:39 UTC): any member could overwrite any barcode's list, which
  // check-barcode read for everyone. A deliberate 503 with PRODUCT_ALLERGEN_WRITES_PAUSED (allergen-safety-check A2); delete when it resumes.
  "POST /api/allergies/product-allergens": { status: 503, why: "shared product allergen writes paused: any member could overwrite any barcode's list" },
  // The family meal profile create is paused (GPT, #1967, 2026-12-26 21:38 UTC): it linked any member's family member, which the list joined.
  // A deliberate 503 with FAMILY_MEAL_PROFILE_CREATE_PAUSED (family-meal-profile-privacy); delete when it resumes.
  "POST /api/meal-planner/family-profiles": { status: 503, why: "family meal profile create paused: it linked another member's family member" },
  // The streak check-in is paused (2026-12-27, `…KhTAw6`): it read and wrote a column that does not exist, so each repeated call reset the
  // streak to 1 and added 12 leaderboard points. A deliberate 503 with STREAK_CHECKIN_PAUSED (streak-checkin S1); delete when it resumes.
  "POST /api/streaks/checkin": { status: 503, why: "streak check-in paused: repeated calls added leaderboard points without limit" },
  // The four competition writes (start, end, complete, submit) were here until 2026-12-27: this database had 0002's competitions, not
  // production's. The shared builder now makes production's (`…KhTBgx`), and they answer an unknown id with 404, as they do live.
  // The three household writes (sync, resolve-duplicates, DELETE members/:userId) were here until 2026-12-27: Drizzle said joined_at where
  // production has created_at. Drizzle is corrected (`…KhTBgx`), and they answer an empty body with 400, as they do live.
};

/**
 * Writes that answer a member 2xx although every id in the URL exists nowhere, each with why that is honest. Matched exactly in M2.
 * Anything else that does is claiming to have changed a thing that is not there: four meal-planner writes answered 200 with an empty
 * object for a missing row until this sweep (fixed in the same change).
 */
const SUCCEEDS_ON_MISSING: Record<string, string> = {
  "POST /api/allergies/check-barcode/:barcode": "a check, not a write: is this barcode safe for the member's family (a fresh member has none)",
  "POST /api/allergies/check-recipe/:recipeId": "the same check for a recipe; with no family members there is nothing to check against",
  "POST /api/cook-together/:sessionId/leave": "leaving is idempotent: not being in the session is the outcome asked for",
  "POST /api/stores/drops/:dropId/click": "anonymous counter (PUBLIC_WRITES)",
  "PATCH /api/stores/:id/increment-view": "anonymous counter (PUBLIC_WRITES)",
  "DELETE /api/follows/:targetId": "unfollow is idempotent and answers the resulting state, {status: none}",
  "DELETE /api/drinks/campaigns/:id/follow": "unfollow is idempotent and answers isFollowing: false",
  "DELETE /api/drinks/collections/:id/wishlist": "removing from a wishlist is idempotent and answers isWishlisted: false",
  "DELETE /api/meal-planner/campaigns/saved/:campaignId": "un-saving is idempotent",
  "DELETE /api/meal-planner/grocery-list/:id": "an owner-scoped DELETE; a second delete of the same item is the same outcome",
  "DELETE /api/recipes/:id/save": "un-saving is idempotent; answers ok: false when there was nothing to remove",
};

// Write paths the walk cannot turn into a URL (Express patterns), each with what is done about it; see S0.
const UNRESOLVED: Record<string, { calls: string[]; why: string }> = {
  // app.ts's final `app.all("/api/*")`: the 404 for unknown API paths. Not a write anyone means to reach.
  " POST /api/* (a pattern, not a URL)": { calls: [], why: "the unknown-API-path 404" },
  " PUT /api/* (a pattern, not a URL)": { calls: [], why: "same" },
  " PATCH /api/* (a pattern, not a URL)": { calls: [], why: "same" },
  " DELETE /api/* (a pattern, not a URL)": { calls: [], why: "same" },
  // An admin's decision on a vendor's claim: one route, two URLs. Both are called, as literal paths.
  "/api/wedding POST /vendor-claims/:id/:decision(approve|reject) (a pattern, not a URL)": {
    calls: ["POST /api/wedding/vendor-claims/:id/approve", "POST /api/wedding/vendor-claims/:id/reject"], why: "expanded",
  },
};

if (!PG_URL) {
  test("write-path sweep (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const { installSecretCanary } = await import("../test-support/secret-canary");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "write_sweep");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  // Before any member row exists, so every one of them carries a password hash and a phone (C1).
  const canary = await installSecretCanary(local, randomUUID().slice(0, 8));
  const leaks: string[] = [];
  let namedCaller = 0;
  process.env.DATABASE_URL ||= "postgres://u:p@write-sweep.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;

  // Every write, as "METHOD /path". Taken before any request; S1 re-walks after every call, so a route registered by a request cannot
  // escape the list.
  const walk = () => METHODS.map((m) => enumerateMethod(stack, m));
  const snapshot = walk();
  const writes = [...new Set([
    ...METHODS.flatMap((m, i) => snapshot[i].paths.map((p) => `${m.toUpperCase()} ${p}`)),
    ...Object.values(UNRESOLVED).flatMap((u) => u.calls),
  ])].sort();
  const results = new Map<string, { anon: { status: number; text: string }; member: { status: number; text: string } }>();

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const call = async (route: string, method: string, url: string, caller: string | null, headers: Record<string, string>) => {
      try {
        const r = await fetch(base() + url, { method, headers: { ...headers, "content-type": "application/json" }, body: "{}", redirect: "manual", signal: AbortSignal.timeout(15_000) });
        const full = await r.text();
        // The whole answer, not the 200 characters kept for messages: a joined row's hash can sit anywhere in it.
        for (const what of await canary.scan(full, caller)) leaks.push(`${route} as ${caller ? "its member" : "anonymous"} -> ${r.status}: ${what}`);
        if (caller && full.includes(caller)) namedCaller += 1;
        return { status: r.status, text: full.replace(/\s+/g, " ").slice(0, 200) };
      } catch (error) {
        return { status: 0, text: String(error).slice(0, 200) };
      }
    };
    for (const route of writes) {
      const [method, path] = route.split(" ");
      // Made-up ids: an empty body must be refused before anything is looked up, and an unknown id must be a 4xx, never a 5xx.
      const url = path.replace(/:[A-Za-z_]+/g, () => randomUUID());
      const member = `write-sweep-${randomUUID().slice(0, 12)}`;
      await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)`, [member]);
      results.set(route, { anon: await call(route, method, url, null, {}), member: await call(route, method, url, member, testAuthHeader(member)) });
    }
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("S0 the walk sees the app's writes, and reports what it cannot see exactly as the GET walk does", () => {
    // Measured on 2026-12-05: 290 POST, 27 PUT, 41 PATCH, 73 DELETE paths (431 routes). Floors, so a broken walk cannot pass by finding
    // nothing; they may only grow.
    const floors = { post: 290, put: 27, patch: 41, delete: 73 } as const;
    METHODS.forEach((m, i) => assert.ok(snapshot[i].paths.length >= floors[m], `only ${snapshot[i].paths.length} ${m} paths -- the walk stopped seeing routers`));
    // Opaque layers (middleware the walk cannot see into) do not depend on the method, and the owner-path sweep classifies every one of
    // them. Requiring the same list here means that classification covers the writes too.
    const gets = enumerateGets(stack);
    METHODS.forEach((m, i) => assert.deepEqual(snapshot[i].opaque, gets.opaque, `${m}: an opaque layer the GET sweep has not classified`));
    const unresolved = METHODS.flatMap((_, i) => snapshot[i].unresolved).sort();
    assert.deepEqual(unresolved, Object.keys(UNRESOLVED).sort(), "a write the walk cannot turn into a URL -- name it in UNRESOLVED, with who covers it");
  });

  test("A1 every write refuses an anonymous caller, except the public ones, which answer exactly as named", () => {
    const wrong: string[] = [];
    for (const route of writes) {
      const { anon } = results.get(route)!;
      const listed = PUBLIC_WRITES[route];
      if (STAFF_PORTAL.test(route)) { if (anon.status !== 404) wrong.push(`${route} as anonymous -> ${anon.status}, expected the staff portal's 404 off the ops host`); continue; }
      if (listed) { if (anon.status !== listed.status) wrong.push(`${route} as anonymous -> ${anon.status}, expected ${listed.status} (${listed.why}): ${anon.text}`); continue; }
      if (anon.status !== 401 && anon.status !== 403) wrong.push(`${route} as anonymous -> ${anon.status}: ${anon.text}`);
    }
    assert.deepEqual(Object.keys(PUBLIC_WRITES).filter((r) => !results.has(r)), [], "PUBLIC_WRITES names a write the app no longer serves");
    assert.deepEqual(wrong, [], "a write that does not refuse an anonymous caller: add requireAuth, or name it in PUBLIC_WRITES with why");
  });

  test("M1 no write answers a signed-in member's empty body with a 5xx, except the ones named, which answer exactly as named", () => {
    const wrong: string[] = [];
    for (const route of writes) {
      const { member } = results.get(route)!;
      const known = KNOWN_5XX[route];
      if (known) { if (member.status !== known.status) wrong.push(`${route} -> ${member.status}, expected ${known.status} (${known.why}) -- if it is fixed, delete its entry`); continue; }
      if (member.status >= 500 || member.status === 0) wrong.push(`${route} -> ${member.status}: ${member.text}`);
    }
    assert.deepEqual(Object.keys(KNOWN_5XX).filter((r) => !results.has(r)), [], "KNOWN_5XX names a write the app no longer serves");
    assert.deepEqual(wrong, [], "a malformed request answered 5xx: it is the caller's mistake, so it is a 4xx");
  });

  test("M2 no write claims success on an id that exists nowhere, except the idempotent ones named", () => {
    const wrong: string[] = [];
    for (const route of writes) {
      if (!route.includes(":")) continue;
      const { member } = results.get(route)!;
      const ok = member.status >= 200 && member.status < 300;
      if (ok && !SUCCEEDS_ON_MISSING[route]) wrong.push(`${route} -> ${member.status} for ids that do not exist: ${member.text}`);
      if (!ok && SUCCEEDS_ON_MISSING[route]) wrong.push(`${route} -> ${member.status}, listed as succeeding on a missing id -- delete its entry`);
    }
    assert.deepEqual(Object.keys(SUCCEEDS_ON_MISSING).filter((r) => !results.has(r)), [], "SUCCEEDS_ON_MISSING names a write the app no longer serves");
    assert.deepEqual(wrong, [], "a write answered success for a row that is not there: answer 404");
  });

  test("M3 no write tells a caller the server's settings (environment variable names), signed in or not", () => {
    // Drinks checkout answered "Missing SQUARE_ACCESS_TOKEN. Set SQUARE_ENV, SQUARE_ACCESS_TOKEN, SQUARE_LOCATION_ID, and
    // APP_BASE_URL before enabling ..." to members on a public page. Error CODES (SQUARE_NOT_CONFIGURED) are fine; settings are not.
    const SETTING = /\b(?:SQUARE_(?:ENV|ACCESS_TOKEN|LOCATION_ID|APPLICATION_ID|WEBHOOK_SIGNATURE_KEY|LIVE_PAYMENTS_ENABLED)|APP_BASE_URL|APP_URL|DATABASE_URL|R2_[A-Z_]+|[A-Z][A-Z0-9_]*_(?:SECRET|API_KEY|ACCESS_TOKEN|AUTH_TOKEN))\b/;
    const wrong: string[] = [];
    let checkoutRefusals = 0;
    for (const route of writes) {
      const { anon, member } = results.get(route)!;
      for (const [who, r] of [["anonymous", anon], ["member", member]] as const) {
        const m = SETTING.exec(r.text);
        if (m) wrong.push(`${route} as ${who} -> ${r.status} names ${m[0]}: ${r.text.slice(0, 200)}`);
      }
      if (/\/drinks\/.*create-checkout$/.test(route) && member.status === 503) {
        checkoutRefusals++;
        assert.match(member.text, /"code":"SQUARE_NOT_CONFIGURED"/, `${route} still says why, as a code`);
      }
    }
    assert.equal(checkoutRefusals, 3, "the three drinks checkouts were reached with Square unconfigured, so this is not vacuous");
    assert.deepEqual(wrong, []);
  });

  test("C1 no write answer carries a password hash, or another member's phone or email, to a member or an anonymous caller", async () => {
    // What this can see, said plainly: an empty body succeeds on very few writes (4 of 870 answers named their member, 2026-12-25), so a
    // write that leaks only on SUCCESS is mostly out of its reach here. The cross-member suites' X5 see the successes of parameterised
    // writes; a parameterless create (POST /api/remixes, /api/posts, ...) answering with valid input is seen by NEITHER yet (record).
    // The floor counts answers that contain the caller's id anywhere, which is not the same as a joined users row.
    const { rows } = await local.query(`SELECT count(*)::int AS n FROM users WHERE password LIKE '%' || $1 || '%' AND phone LIKE '+1860555%'`, [canary.marker]);
    assert.ok(rows[0].n >= writes.length, `only ${rows[0].n} members carry the canaries -- the trigger did not fill them`);
    console.log(`[write-sweep C1] ${writes.length * 2} answers, ${namedCaller} named their member; ${leaks.length} leaks`);
    assert.ok(namedCaller >= 3, `only ${namedCaller} answers named their own member -- the check is looking at almost nothing`);
    assert.deepEqual(leaks, []);
  });

  test("S1 no request registered or removed a write route after the walk", () => {
    assert.deepEqual(walk(), snapshot);
  });
}
