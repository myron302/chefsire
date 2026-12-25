/**
 * A new member's journey through the WHOLE app, signed in the way a person signs in: by the cookie the login sets.
 *
 * Why this exists. Done-condition 3 is "a signed-in member can complete every journey end to end". The live-site half needs a
 * session, which needs Myron's password. But nothing had walked the journey locally either: every route suite mounts one router,
 * or mints a bearer token with testAuthHeader, so the session a member actually holds (signup, the emailed verification link,
 * the password set on that link, the `auth_token` cookie, sign-out, deactivation) had never been carried from one step of a
 * journey to the next through the real `app`.
 *
 * What each test proves, in the order a member meets it:
 *  J1  sign up; the account cannot sign in until the emailed link is redeemed, and the link sets the password (not signup's).
 *  J2  sign in sets the cookie, and the cookie alone (no bearer header) is who the app thinks you are.
 *  J3  browse: the recipe is found by search, saved, listed as saved, and the save is idempotent and private to the member.
 *      J3b-J3e: the outside recipe and drink providers being down, hanging or slow never costs a member ChefSire's own results,
 *      and (J3e) never leaves an unhandled rejection, which the production server answers by exiting.
 *  J4  plan a meal: a saved recipe goes onto this week's plan and reads back on the week, attached to the recipe.
 *  J4b buy from the Marketplace: browse, open the product, check out (idempotently), and see the order as the cookie's member's.
 *  J5  sign out clears the cookie, so the browser is signed out.
 *  J6  closing the account: permanent closure answers its documented refusal (Myron's closure stop), deactivation signs the
 *      member out EVERYWHERE (a token issued before it no longer works), and signing in again brings the account and its data back.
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
import { allowSandboxCommerce, configureSandboxMarketplaceSettings } from "../test-support/sandbox-commerce-allowlist";

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("member journey through the whole app (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  // Outbound calls never leave the machine. TheMealDB (the external recipe provider mixed into browse and search) is played by a
  // stub whose mood each test sets: "down" refuses the connection, "hang" accepts it and never answers, "slow" answers one meal
  // after 1.5 seconds, "up" answers one meal at once.
  // Any other host is recorded and fails the suite at the end.
  const realFetch = globalThis.fetch;
  const outbound = { mealdb: "down" as "down" | "hang" | "slow" | "up", mealdbCalls: 0, cocktaildb: "down" as "down" | "up", cocktaildbCalls: 0, stray: [] as string[] };
  // server/index.ts answers an unhandled rejection with process.exit(1). The suite imports the app, not index.ts, so it records them.
  const unhandled: unknown[] = [];
  process.on("unhandledRejection", (reason) => { unhandled.push(reason); });
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (/^http:\/\/127\.0\.0\.1:/.test(url)) return realFetch(input, init);
    if (url.includes("themealdb.com")) {
      outbound.mealdbCalls++;
      if (outbound.mealdb === "down") throw new TypeError("fetch failed");
      if (outbound.mealdb === "hang") {
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) return; // no deadline at all: the caller waits forever, which is the defect a test would catch by timing out
          signal.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")), { once: true });
        });
      }
      if (outbound.mealdb === "slow") await new Promise((resolve) => setTimeout(resolve, 1500));
      return new Response(JSON.stringify({ meals: [{ idMeal: `${Math.random()}`, strMeal: `Provider Meal ${Math.random()}`, strCategory: "Breakfast", strArea: "Mediterranean" }] }),
        { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.includes("thecocktaildb.com")) {
      outbound.cocktaildbCalls++;
      if (outbound.cocktaildb === "down") throw new TypeError("fetch failed");
      return new Response(JSON.stringify({ drinks: [{ idDrink: "11007", strDrink: `Provider Margarita ${tag}`, strCategory: "Cocktail", strAlcoholic: "Alcoholic" }] }),
        { status: 200, headers: { "content-type": "application/json" } });
    }
    outbound.stray.push(url);
    throw new Error(`a journey request left the machine: ${url}`);
  }) as typeof fetch;

  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "xjourney");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@xjourney.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { AuthService } = await import("../services/auth.service");
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const insert = makeInsert(local);

  // The emailed link is captured instead of sent. Everything else about signup and verification is the real code.
  const mailbox: { email: string; token: string }[] = [];
  (AuthService as any).sendVerificationEmail = async (email: string, token: string) => { mailbox.push({ email, token }); };

  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tag = randomUUID().slice(0, 8);
  const member = { username: `journey_${tag}`, email: `journey-${tag}@example.test`, signupPassword: "signup-pw-1", password: "chosen-pw-12345" };

  /** A browser's cookie jar, reduced to the one cookie this app uses. */
  const jar = { auth: "" as string };
  function keepCookies(res: Response) {
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const eq = pair.indexOf("=");
      if (pair.slice(0, eq).trim() !== "auth_token") continue;
      const value = pair.slice(eq + 1).trim();
      const expired = /expires=Thu, 01 Jan 1970/i.test(line) || /max-age=0/i.test(line);
      jar.auth = expired || !value ? "" : value;
    }
  }

  /** A browser request: the cookie jar, and nothing else, says who is asking (unless `device` plays another browser). */
  async function browser(method: string, path: string, body?: unknown, opts: { form?: boolean; device?: string } = {}) {
    const headers: Record<string, string> = {};
    // `device` plays ANOTHER browser holding that session cookie: its cookie is sent instead of this jar's, and nothing it is
    // answered is kept here.
    const cookie = opts.device ?? jar.auth;
    if (cookie) headers.cookie = `auth_token=${cookie}`;
    let payload: string | undefined;
    if (body !== undefined) {
      headers["content-type"] = opts.form ? "application/x-www-form-urlencoded" : "application/json";
      payload = opts.form ? new URLSearchParams(body as Record<string, string>).toString() : JSON.stringify(body);
    }
    const res = await realFetch(base() + path, { method, headers, body: payload, redirect: "manual", signal: AbortSignal.timeout(20_000) });
    if (opts.device === undefined) keepCookies(res);
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text, location: res.headers.get("location") };
  }
  const one = async (sql: string, ...params: unknown[]) => (await local.query(sql, params)).rows[0] ?? null;
  const me = () => browser("GET", "/api/auth/me");
  const signedInAs = async () => { const r = await me(); return r.status === 200 ? (r.json?.user?.id ?? null) : null; };
  const signIn = (password = member.password) => browser("POST", "/api/auth/login", { email: member.email, password });

  // Ids carried from one step of the journey to the next. Each test depends on the ones before it, as a member's journey does.
  const state: { userId?: string; recipeId?: string; otherRecipeId?: string; strangerId?: string; preDeactivationToken?: string; entryId?: string } = {};

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    state.recipeId = (await insert("recipes", {
      title: `Journey Shakshuka ${tag}`, ingredients: JSON.stringify(["2 eggs", "1 can tomatoes"]), instructions: JSON.stringify(["simmer", "crack eggs"]),
      meal_type: "Breakfast", cuisine: "Mediterranean", calories: 320,
    })).id as string;
    state.otherRecipeId = (await insert("recipes", { title: `Journey Other ${tag}`, ingredients: JSON.stringify(["x"]), instructions: JSON.stringify(["y"]) })).id as string;
    state.strangerId = (await insert("users", { username: `stranger_${tag}`, email: `stranger-${tag}@example.test`, display_name: "Stranger" })).id as string;
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = realFetch;
    await local.end();
    await scratch.drop();
    assert.deepEqual(outbound.stray, [], "no journey request may leave the machine except to the stubbed recipe provider");
  });

  const verificationReply = { message: "Check your email. If verification is needed, look for a link in your inbox or spam folder." };

  test("J1: signup creates an account that cannot sign in until the emailed link is redeemed, and the link sets the password", async () => {
    assert.equal(await signedInAs(), null, "a fresh browser is signed out");
    const signup = await browser("POST", "/api/auth/signup", {
      firstName: "Journey", lastName: "Member", username: member.username, email: member.email, password: member.signupPassword,
    });
    assert.equal(signup.status, 200, signup.text);
    assert.deepEqual(signup.json, verificationReply);
    state.userId = (await local.query("SELECT id FROM users WHERE email = $1", [member.email])).rows[0].id;
    // J4b places a Marketplace order as this member, which needs Square configured and the member named as a sandbox tester
    // (lib/new-commerce-gate). The gate's refusal of an unlisted member is new-commerce-gate.postgres.test.ts's job.
    configureSandboxMarketplaceSettings();
    allowSandboxCommerce("marketplace", state.userId);
    assert.ok(state.userId);
    assert.equal(jar.auth, "", "signup does not sign anyone in");

    const early = await signIn(member.signupPassword);
    assert.equal(early.status, 403, "an unverified account cannot sign in");
    assert.equal(jar.auth, "");

    const mail = mailbox.filter((m) => m.email === member.email);
    assert.equal(mail.length, 1, "one verification email, to the address that signed up");
    const page = await browser("GET", `/api/auth/verify-email?token=${mail[0].token}`);
    assert.equal(page.status, 200);
    assert.match(page.text, /name="token" value="[a-f0-9]{64}"/);
    const redeemed = await browser("POST", "/api/auth/verify-email", { token: mail[0].token, password: member.password }, { form: true });
    assert.equal(redeemed.status, 303, redeemed.text);
    assert.equal(redeemed.location, "/verify/success");
    assert.equal((await browser("POST", "/api/auth/verify-email", { token: mail[0].token, password: "another-pw-999" }, { form: true })).status, 400,
      "the link works once");

    assert.equal((await signIn(member.signupPassword)).status, 401, "the password typed at signup is not the account's password");
    assert.equal(jar.auth, "");
  });

  test("J1b: signup and resend hide account state while only eligible addresses receive links", async () => {
    const pending = `pending-${tag}@example.test`;
    const first = mailbox.length;
    const signup = (email: string, suffix: string) => browser("POST", "/api/auth/signup", {
      firstName: "New", lastName: "Member", username: `new_${tag}_${suffix}`, email, password: member.signupPassword,
    });
    const resend = (email: string) => browser("POST", "/api/auth/resend-verification", { email });
    for (const request of [
      () => resend(pending), // unknown
      () => signup(pending, "first"),
      () => signup(pending.toUpperCase(), "duplicate"),
      () => signup(member.email, "verified"),
      () => resend(member.email),
    ]) {
      const result = await request();
      assert.equal(result.status, 200, result.text);
      assert.deepEqual(result.json, verificationReply);
      assert.equal(jar.auth, "");
    }
    assert.deepEqual(mailbox.slice(first).map(m => m.email), [pending]);
    const resent = await resend(pending);
    assert.equal(resent.status, 200);
    assert.deepEqual(resent.json, verificationReply);
    assert.deepEqual(mailbox.slice(first).map(m => m.email), [pending, pending]);
    assert.notEqual(mailbox[first].token, mailbox[first + 1].token);
    const accounts = await local.query("SELECT username FROM users WHERE lower(email) = $1", [pending]);
    assert.deepEqual(accounts.rows, [{ username: `new_${tag}_first` }]);
  });

  test("J2: signing in sets the session cookie, and the cookie alone says who the member is", async () => {
    const login = await signIn();
    assert.equal(login.status, 200, login.text);
    assert.ok(jar.auth, "the login set auth_token");
    assert.equal(await signedInAs(), state.userId);
    const who = await me();
    assert.equal(who.json.user.username, member.username);
    assert.equal(who.json.user.email, member.email);
    assert.equal(who.text.includes("password"), false, "/auth/me never carries a password field");
  });

  test("J3: browse, find a recipe, save it; the save is idempotent and visible only to its member", async () => {
    // The member's own catalogue does not depend on a third party being up. TheMealDB is refusing connections for this whole test.
    outbound.mealdb = "down";
    const callsBefore = outbound.mealdbCalls;
    const found = await browser("GET", `/api/recipes/search?q=${encodeURIComponent(`Shakshuka ${tag}`)}`);
    assert.equal(found.status, 200, found.text);
    const items = (found.json.items ?? found.json.results) as { id: string; title: string }[];
    assert.ok(items.some((r) => r.id === state.recipeId), `search finds the recipe: ${found.text}`);
    assert.ok(outbound.mealdbCalls > callsBefore, "control: the search did ask the provider, and was refused");

    const saved = await browser("POST", `/api/recipes/${state.recipeId}/save`);
    assert.equal(saved.status, 201, saved.text);
    const again = await browser("POST", `/api/recipes/${state.recipeId}/save`);
    assert.equal(again.status, 201, again.text);
    assert.ok(saved.json.save?.id, saved.text);
    assert.equal(again.json.save?.id, saved.json.save.id, "the second save answers with the same save, not a new one or none");
    assert.equal(Number((await one(`SELECT count(*) AS n FROM recipe_saves WHERE user_id = $1 AND recipe_id = $2`, state.userId, state.recipeId)).n), 1,
      "saving twice keeps one save");

    const status = await browser("GET", `/api/recipes/${state.recipeId}/save-status`);
    assert.equal(status.json?.isSaved, true, status.text);
    const list = await browser("GET", `/api/recipes/users/me/saved-recipes`);
    assert.equal(list.status, 200, list.text);
    const listed = (list.json.recipes as any[]).map((r) => r.id ?? r.recipe?.id ?? r.recipeId);
    assert.deepEqual(listed, [state.recipeId], `the member's saved list is exactly what they saved: ${list.text}`);

    assert.equal((await browser("GET", `/api/recipes/users/${state.strangerId}/saved-recipes`)).status, 403, "another member's list is not readable");
    assert.equal((await browser("GET", `/api/recipes/${state.otherRecipeId}/save-status`)).json?.isSaved, false);
  });

  test("J3d: a save whose existing row is unsaved between the skipped insert and the read still answers with a save", async () => {
    // Codex P2 on #1675. The interleaving is forced in the database: a statement-level AFTER INSERT trigger runs inside the INSERT
    // statement even when ON CONFLICT DO NOTHING inserts nothing, and deletes this recipe's saves -- exactly an unsave from another
    // tab landing after the conflict and before the fallback read.
    const raced = (await insert("recipes", { title: `Journey Raced ${tag}`, ingredients: JSON.stringify(["x"]), instructions: JSON.stringify(["y"]) })).id as string;
    await local.query(`INSERT INTO recipe_saves (user_id, recipe_id) VALUES ($1, $2)`, [state.userId, raced]);
    await local.query(`
      CREATE FUNCTION journey_unsave_${tag}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN DELETE FROM recipe_saves WHERE recipe_id = '${raced}'; RETURN NULL; END $$;
      CREATE TRIGGER journey_unsave_${tag} AFTER INSERT ON recipe_saves FOR EACH STATEMENT EXECUTE FUNCTION journey_unsave_${tag}();`);
    try {
      const r = await browser("POST", `/api/recipes/${raced}/save`);
      assert.equal(r.status, 201, r.text);
      assert.ok(r.json.save?.id, `a 201 carries the save it reports: ${r.text}`);
    } finally {
      await local.query(`DROP TRIGGER journey_unsave_${tag} ON recipe_saves; DROP FUNCTION journey_unsave_${tag}();`);
    }
  });

  test("J3e: drink search keeps members' own drinks, and does not take the server down, while TheCocktailDB is down", async () => {
    // GET /api/drinks/search STARTED the CocktailDB call, scanned drink_recipes, and only then awaited the call. A provider that
    // failed during the scan rejected a promise nothing was listening to yet: an unhandled rejection, which server/index.ts answers by
    // exiting the process. /community-search awaited it first, so a failure there was a 500 that dropped every local result.
    const slug = `journey-mule-${tag}`;
    await local.query(`INSERT INTO drink_recipes (id, slug, name, category, user_id) VALUES (gen_random_uuid(), $1, $2, 'cocktails', $3)`,
      [slug, `Journey Mule ${tag}`, state.strangerId]);
    outbound.cocktaildb = "down";
    const before = { calls: outbound.cocktaildbCalls, unhandled: unhandled.length };
    const search = await browser("GET", `/api/drinks/search?q=${encodeURIComponent(`Journey Mule ${tag}`)}`);
    const community = await browser("GET", `/api/drinks/community-search?q=${encodeURIComponent(`Journey Mule ${tag}`)}`);
    await new Promise((resolve) => setTimeout(resolve, 50)); // let any stray rejection surface
    assert.ok(outbound.cocktaildbCalls - before.calls >= 2, "control: both routes asked the provider, and were refused");
    assert.deepEqual(unhandled.slice(before.unhandled), [], "no unhandled rejection (production exits the process on one)");
    assert.equal(search.status, 200, search.text);
    assert.ok((search.json.items as { slug: string }[]).some((d) => d.slug === slug), `/search keeps the member's drink: ${search.text}`);
    assert.equal(community.status, 200, community.text);
    assert.ok(JSON.stringify(community.json.results).includes(slug), `/community-search keeps the member's drink: ${community.text}`);

    outbound.cocktaildb = "up";
    const up = await browser("GET", `/api/drinks/search?q=${encodeURIComponent(`Journey Mule ${tag}`)}`);
    assert.ok((up.json.items as { source: string }[]).some((d) => d.source === "external"), "control: the provider's drinks are merged when it answers");
    outbound.cocktaildb = "down";
  });

  test("J3b: with the recipe provider up, search shows ChefSire's recipe first and the provider's after it", async () => {
    outbound.mealdb = "up";
    const found = await browser("GET", `/api/recipes/search?q=${encodeURIComponent(`Shakshuka ${tag}`)}`);
    assert.equal(found.status, 200, found.text);
    const items = found.json.items as { id: string; source: string }[];
    assert.equal(items[0]?.id, state.recipeId, found.text);
    assert.ok(items.some((r) => r.source === "external"), "the provider's results are still merged in when it answers");
    outbound.mealdb = "down";
  });

  test("J3c: the browse page answers, promptly, while the recipe provider is down or hanging", async () => {
    // Browsing with no query asks TheMealDB for random meals one at a time. Each call has its own timeout, but nothing bounded the
    // whole loop: up to target x 5 calls (120 for a page of 24), each allowed 10 seconds against a provider that accepts and never
    // answers -- about twenty minutes before the page came back.
    // The page's budget is RANDOM_MEALS_BUDGET_MS (6 s); 9 s leaves room for a slow machine and none for a single 10 s call.
    for (const mood of ["down", "hang", "slow"] as const) {
      outbound.mealdb = mood;
      const callsBefore = outbound.mealdbCalls;
      const started = Date.now();
      const page = await browser("GET", "/api/recipes/search?pageSize=24");
      const took = Date.now() - started;
      const calls = outbound.mealdbCalls - callsBefore;
      assert.equal(page.status, 200, `${mood}: ${page.text}`);
      assert.ok(took < 9_000, `${mood}: the browse page took ${took} ms`);
      if (mood !== "slow") assert.ok(calls <= 5, `${mood}: the page made ${calls} calls to a provider that is not answering`);
      else assert.ok(page.json.items.length > 0, "control: a slow provider's meals that arrived within the budget are served");
    }
    outbound.mealdb = "down";
  });

  test("J4: plan a meal from the saved recipe; it reads back on this week's plan, attached to the recipe", async () => {
    const today = new Date();
    const date = today.toISOString().slice(0, 10);
    const added = await browser("POST", "/api/meal-planner/week/entry", {
      date, mealType: "breakfast", name: `Journey Shakshuka ${tag}`, calories: 320, recipeId: state.recipeId, source: "recipe",
    });
    assert.ok([200, 201].includes(added.status), added.text);
    state.entryId = added.json?.entry?.id ?? added.json?.id;
    assert.ok(state.entryId, `the new entry has an id: ${added.text}`);

    const week = await browser("GET", `/api/meal-planner/week?date=${date}`);
    assert.equal(week.status, 200, week.text);
    const haystack = JSON.stringify(week.json);
    assert.ok(haystack.includes(state.entryId!), "the entry is on this week's plan");
    const row = await one(`SELECT e.recipe_id, e.meal_type, p.user_id FROM meal_plan_entries e JOIN meal_plans p ON p.id = e.meal_plan_id WHERE e.id = $1`, state.entryId);
    assert.deepEqual(row, { recipe_id: state.recipeId, meal_type: "breakfast", user_id: state.userId }, "stored on the member's own plan, linked to the recipe");
  });

  test("J4b: buy from the Marketplace with the session cookie: browse, open the product, check out, see the order", async () => {
    // The payment past the Square gate is marketplace-square-journey's (bearer tokens); this is the member's side of the journey
    // with the credential a browser actually holds.
    const productId = (await insert("products", {
      seller_id: state.strangerId, name: `Journey Knife ${tag}`, price: "20.00", category: "tool", inventory: 3, is_active: true,
      shipping_enabled: true, local_pickup_enabled: true, shipping_cost: "0", is_digital: false, in_store_only: false,
    })).id as string;
    const listing = await browser("GET", "/api/marketplace/products");
    assert.equal(listing.status, 200, listing.text);
    assert.ok((listing.json.products as { id: string }[]).some((p) => p.id === productId), "the product is listed");
    const product = await browser("GET", `/api/marketplace/products/${productId}`);
    assert.equal(product.status, 200, product.text);
    // The page shows what this answer says, so it must be THIS product (Codex on #1678: status alone passed for `{}`).
    assert.equal(product.json?.id, productId, product.text);
    assert.equal(product.json?.name, `Journey Knife ${tag}`);
    assert.equal(Number(product.json?.price), 20);

    const key = randomUUID();
    const order = { productId, quantity: 1, fulfillmentMethod: "local_pickup", checkoutIdempotencyKey: key };
    const first = await browser("POST", "/api/orders/checkout", order);
    assert.equal(first.status, 200, first.text);
    const again = await browser("POST", "/api/orders/checkout", order);
    assert.equal(again.json?.order?.id, first.json.order.id, "a repeated checkout (double click, retry) is the same order");
    const row = await one(`SELECT buyer_id, seller_id, payment_status FROM orders WHERE id = $1`, first.json.order.id);
    assert.equal(row.buyer_id, state.userId, "the order is the cookie's member's");
    assert.equal(row.seller_id, state.strangerId);
    const mine = await browser("GET", "/api/orders/my-purchases");
    assert.equal(mine.status, 200, mine.text);
    assert.deepEqual((mine.json.orders as { order: { id: string } }[]).map((o) => o.order.id), [first.json.order.id]);
  });

  test("J5: signing out clears the cookie, so the browser is signed out", async () => {
    state.preDeactivationToken = jar.auth;
    const out = await browser("POST", "/api/auth/logout");
    assert.equal(out.status, 200, out.text);
    assert.equal(jar.auth, "", "the logout response expired auth_token");
    assert.equal(await signedInAs(), null);
    assert.equal((await browser("POST", `/api/recipes/${state.otherRecipeId}/save`)).status, 401, "a signed-out browser cannot save");
  });

  test("J6: closing the account — permanent closure refuses as documented; deactivation signs out everywhere; signing in brings it back", async () => {
    assert.equal((await signIn()).status, 200);
    const closeOther = await browser("DELETE", `/api/users/${state.strangerId}`);
    assert.equal(closeOther.status, 403, "nobody can ask to close another member's account");
    const close = await browser("DELETE", `/api/users/${state.userId}`);
    assert.equal(close.status, 503, close.text);
    assert.equal(close.json?.code, "PERMANENT_CLOSURE_DISABLED");
    assert.ok(await one(`SELECT 1 FROM users WHERE id = $1`, state.userId), "the refusal deleted nothing");
    assert.equal(await signedInAs(), state.userId, "and left the member signed in");

    const heldToken = jar.auth;
    assert.equal((await browser("GET", "/api/auth/me", undefined, { device: heldToken })).status, 200, "control: the held token works before deactivation");
    const off = await browser("POST", `/api/users/${state.userId}/deactivate`);
    assert.equal(off.status, 200, off.text);
    assert.equal(jar.auth, "", "deactivation clears this browser's cookie");
    assert.equal(await signedInAs(), null);
    // "Signed out everywhere": a token issued before deactivation, as another device would hold it, no longer works.
    const elsewhere = await browser("GET", "/api/auth/me", undefined, { device: heldToken });
    // 401 exactly: /auth/me answers 503 when the session lookup cannot complete, and that must not pass for "ended" (Codex, #1675).
    assert.equal(elsewhere.status, 401, `a session from before deactivation is ended: ${elsewhere.text}`);
    assert.equal((await browser("POST", `/api/recipes/${state.otherRecipeId}/save`, undefined, { device: heldToken })).status, 401,
      "and cannot write");
    assert.equal((await browser("GET", "/api/auth/me", undefined, { device: state.preDeactivationToken })).status, 401,
      "nor can the token from before sign-out");

    const back = await signIn();
    assert.equal(back.status, 200, `signing in again reactivates: ${back.text}`);
    assert.equal(await signedInAs(), state.userId);
    // Reactivating from this browser does not revive the sessions deactivation ended.
    assert.equal((await browser("GET", "/api/auth/me", undefined, { device: heldToken })).status, 401,
      "a session ended by deactivation stays ended after the member signs in again");
    const list = await browser("GET", `/api/recipes/users/me/saved-recipes`);
    assert.deepEqual((list.json.recipes as any[]).map((r) => r.id ?? r.recipe?.id ?? r.recipeId), [state.recipeId], "the saved recipe is still there");
    const date = new Date().toISOString().slice(0, 10);
    assert.ok(JSON.stringify((await browser("GET", `/api/meal-planner/week?date=${date}`)).json).includes(state.entryId!), "and the planned meal");
  });
}
