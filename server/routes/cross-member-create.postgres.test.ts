/**
 * Every parameterised POST the app serves, aimed at ANOTHER member's real parent with a body that works: the other member is refused and
 * nothing in the database changes; then the entitled party's own call, with the same body, does create or change something under that
 * parent -- which proves the id was real, the body was valid, and the probe watches the right rows.
 *
 * Why this exists. The DELETE (#1593) and PATCH/PUT (#1595) halves prove no member can change or remove another member's row. A POST makes
 * a NEW row under a parent: a message in someone's DM thread, a post in a private club, a like on a private recipe, a drop in someone's
 * store. A POST that forgot to check the parent answers a made-up id with 404 exactly as a correct one does; only a real parent that the
 * caller may not touch shows the difference. The probe is the parent plus its children, and, as before, a hash of EVERY table.
 *
 * Two shapes of POST are in here. OWNER-ONLY: the parent is someone's and only they may act on it (publish their plan, accept a follow
 * request sent to them, add a drop to their store). CALLER-RELATION: anyone signed in may like, save, join or comment on a parent they can
 * SEE, and the case is a parent they cannot see (a private recipe, an unpublished blueprint, a private club). For those the "owner" of the
 * case is whoever is entitled to act -- often the parent's owner -- and the public variant is named in the module's notSwept with why.
 *
 * What each case proves, in order, on a parent seeded fresh for it:
 *  1. the probe is non-empty, so "unchanged" cannot be satisfied by nothing;
 *  2. every ATTEMPT answers exactly its listed status, leaves the probe byte-identical, and leaves a hash of every table unchanged except
 *     the tables an attempt declares with `touches` (only ever the attacker's own rows);
 *  3. the entitled party's call with the same body answers its listed status and the probe CHANGES.
 *
 * X0 fails if a parameterised POST is served that is neither a case, nor named in a module's notSwept with the reason, nor under a prefix
 * in DEFERRED (empty since drinks and catering both have cases; a prefix put there must pin its served count).
 * The cases live in test-support/cross-member-create/*.ts; this file owns the database, the app and the checks.
 *
 * XCREATE_ONLY=<module> runs one module's cases while writing them. It makes X0 fail, so it cannot pass CI.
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
import { emptyLedger, proveRelations } from "../test-support/relation-proof";
// Imported before the app: it records mount paths as routers register.
import { enumerateMethod, type Layer } from "../test-support/live-route-walk";
import type { Attempt, CaseModule, Ctx, Who } from "../test-support/cross-member-write/types";

const PG_URL = process.env.CS_TEST_PG_URL;
const METHODS = ["post"] as const;

if (!PG_URL) {
  test("cross-member POST sweep (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "xcreate");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  // Before any member row exists, so every member -- the suite's own and any a case inserts -- carries a password hash and a phone (X5).
  const { installSecretCanary } = await import("../test-support/secret-canary");
  const canary = await installSecretCanary(local, randomUUID().slice(0, 8));
  const leaks: string[] = [];
  let answersNamingAMember = 0;
  process.env.DATABASE_URL ||= "postgres://u:p@xcreate.invalid/none";
  // Booking files go to private storage through the app's own upload route; a throw-away root, set before the app loads.
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const privateRoot = mkdtempSync(join(tmpdir(), "xcreate-private-"));
  process.env.PRIVATE_STORAGE_DIR = privateRoot;
  // Public images (package covers, portfolio photos) go to local disk when R2 is not configured: a throw-away folder, never the repo's.
  const uploadsRoot = mkdtempSync(join(tmpdir(), "xcreate-uploads-"));
  process.env.UPLOADS_DIR = uploadsRoot;
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const MODULES: CaseModule[] = [
    (await import("../test-support/cross-member-create/content")).default,
    (await import("../test-support/cross-member-create/drinks-campaigns")).default,
    (await import("../test-support/cross-member-create/drinks-commerce")).default,
    (await import("../test-support/cross-member-create/people")).default,
    (await import("../test-support/cross-member-create/social")).default,
    (await import("../test-support/cross-member-create/catering-provider")).default,
    (await import("../test-support/cross-member-create/catering-booking")).default,
    (await import("../test-support/cross-member-create/catering-workspace")).default,
  ];
  const ONLY = process.env.XCREATE_ONLY;
  const insert = makeInsert(local);
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;
  const snapshot = Object.fromEntries(METHODS.map((m) => [m, enumerateMethod(stack, m)]));

  const tag = randomUUID().slice(0, 8);
  const U: Record<Who, string> = { owner: `xc-owner-${tag}`, other: `xc-other-${tag}`, customer: `xc-customer-${tag}`, creator: `xc-creator-${tag}`, staff: `xc-staff-${tag}` };

  // A FormData body is sent as multipart (fetch sets the boundary), for the upload routes; anything else is JSON. The same FormData may be
  // sent by every attempt and then the owner's control: its Blobs are re-read each time.
  async function call(method: string, path: string, as: Who | null, body?: unknown) {
    const multipart = body instanceof FormData;
    try {
      const res = await fetch(base() + path, {
        method, redirect: "manual", signal: AbortSignal.timeout(15_000),
        headers: { ...(as ? testAuthHeader(U[as]) : {}), ...(body === undefined || multipart ? {} : { "content-type": "application/json" }) },
        body: body === undefined ? undefined : multipart ? body : JSON.stringify(body),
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
  const fingerprint = async () => new Map((await local.query(`SELECT t, h FROM xc_fingerprint()`)).rows.map((row) => [row.t as string, row.h as string]));
  // A table the app creates on first use (CREATE TABLE IF NOT EXISTS) and leaves empty is not a change to anyone's data.
  const EMPTY = "7215ee9c7d9dc229d2921a40e899ec5f"; // md5(chr(32)), the fingerprint of an empty table; X1 checks it against the database
  const changedTables = (a: Map<string, string>, b: Map<string, string>) => [...new Set([...a.keys(), ...b.keys()])]
    .filter((t) => a.get(t) !== b.get(t) && !(!a.has(t) && b.get(t) === EMPTY)).sort();
  const rows = (sql: string, ...params: unknown[]) => async () => JSON.stringify((await local.query(sql, params)).rows);
  const byId = (table: string, id: unknown) => rows(`SELECT * FROM ${table} WHERE id = $1`, id);

  const f: Record<string, string> = {};
  let previousAdminEmails: string | undefined;
  const ctx: Ctx = {
    U, f, local, insert, call, rows, byId,
    nowMs: () => new Date(Math.floor(Date.now() / 1000) * 1000),
    version: (row) => ({ expectedUpdatedAt: new Date(row.updated_at).toISOString() }),
    other: (status: number, extra: Attempt[] = []): Attempt[] => [{ as: "other", status }, ...extra],
    async uploadBookingFile(as: Who) {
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
    },
  };
  const active = MODULES.filter((m) => !ONLY || m.name === ONLY);
  const CASES = Object.fromEntries(active.flatMap((m) => Object.entries(m.cases(ctx))));
  const allCaseKeys = MODULES.flatMap((m) => Object.keys(m.cases(ctx)));
  const NOT_SWEPT: Record<string, string> = {
    "POST /api/ops/admin/groups/:id/members": "staff portal: 404 for everyone off the ops host (app.ts); staff permissions are covered by admin-staff on the ops host",
    "POST /api/ops/admin/members/:id/status": "staff portal; same",
    "POST /api/ops/admin/staff/:id/owner": "staff portal; same",
    "POST /api/ops/admin/staff/:id/reset-access": "staff portal; same",
    "POST /api/ops/admin/staff/:id/status": "staff portal; same",
    ...Object.assign({}, ...MODULES.map((m) => m.notSwept ?? {})),
  };
  // Areas whose POST cases are later runs of the campaign, each pinned to the count served on 2026-12-05 so a route added there is seen.
  const DEFERRED: Record<string, { count: number; why: string }> = {
  };
  const routeOf = (key: string) => key.split(" #")[0];
  /** What X1's relation proofs found, for X4 (relation-proof.ts). */
  const ledger = emptyLedger();
  const PINNED_RELATIONS = { proved: 58, none: 58, unproved: 20 };

  test.before(async () => {
    // The whole database's content, one hash per table (see cross-member-delete for why a primary-row probe is not enough).
    await local.query(`CREATE OR REPLACE FUNCTION xc_fingerprint() RETURNS TABLE(t text, h text) LANGUAGE plpgsql AS $fp$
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
    // U.staff, and only U.staff, is staff for the whole run: requireAdmin reads INTERNAL_ADMIN_EMAILS per request and wants an
    // authoritatively verified address. A dedicated identity, so no case's attacker is ever staff by accident of case order.
    previousAdminEmails = process.env.INTERNAL_ADMIN_EMAILS;
    process.env.INTERNAL_ADMIN_EMAILS = `${U.staff}@test.invalid`;
    await local.query(`UPDATE users SET email_verified_at = NOW(), email_verified_via = 'email_link' WHERE id = $1`, [U.staff]);
    const eventDate = new Date(Date.now() + 30 * 86400_000);
    const inquiry = await insert("catering_inquiries", { customer_id: U.customer, chef_id: U.owner, event_date: eventDate, message: "x", status: "accepted" });
    f.inquiry = inquiry.id;
    f.booking = (await insert("catering_bookings", { inquiry_id: inquiry.id, provider_id: U.owner, customer_id: U.customer, event_date: eventDate.toISOString().slice(0, 10), event_type: "Fixture", status: "confirmed", agreed_price: "100.00", currency: "USD" })).id;
    for (const m of active) await m.before?.(ctx);
  });

  test.after(async () => {
    if (previousAdminEmails === undefined) delete process.env.INTERNAL_ADMIN_EMAILS; else process.env.INTERNAL_ADMIN_EMAILS = previousAdminEmails;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
    rmSync(privateRoot, { recursive: true, force: true });
    rmSync(uploadsRoot, { recursive: true, force: true });
  });

  test("X0 every parameterised POST the live app serves is a case here, named with why not, or in a pinned deferred area", () => {
    assert.equal(ONLY, undefined, "XCREATE_ONLY is set: only one module's cases ran");
    const all = METHODS.flatMap((m) => [...new Set(snapshot[m].paths.filter((p) => p.includes(":")))].map((p) => `${m.toUpperCase()} ${p}`)).sort();
    // 148 parameterised POSTs measured on 2026-12-05. A floor so a broken walk cannot pass by finding nothing.
    assert.ok(all.length >= 148, `only ${all.length} parameterised POSTs found -- the walk stopped seeing routers`);
    const deferredOf = (r: string) => Object.keys(DEFERRED).find((p) => r.split(" ")[1].startsWith(p));
    for (const [prefix, d] of Object.entries(DEFERRED)) {
      assert.equal(all.filter((r) => deferredOf(r) === prefix).length, d.count, `${prefix}: the deferred count moved -- a POST was added or removed there; update the pin knowingly`);
    }
    const served = all.filter((r) => !deferredOf(r));
    const here = [...new Set(allCaseKeys.map(routeOf))];
    const named = Object.keys(NOT_SWEPT);
    assert.deepEqual(here.filter((r) => named.includes(r)), [], "a route is both a case and excused");
    assert.deepEqual(here.filter((r) => deferredOf(r)), [], "a case under a deferred prefix: take the prefix out of DEFERRED and sweep the area");
    assert.deepEqual(served.filter((r) => !here.includes(r) && !named.includes(r)), [], "a parameterised POST nobody aims at another member's parent -- add a case");
    assert.deepEqual([...here, ...named].filter((r) => !served.includes(r)), [], "these entries name POSTs the app no longer serves");
  });

  test("workspace refusals conceal hidden bookings and preserve tasks and activity", async () => {
    const fixture = await CASES["POST /api/catering/bookings/:id/tasks/reorder"].seed();
    const basePath = fixture.url.replace(/\/tasks\/reorder$/, "");
    const bookingId = basePath.split("/").at(-1)!;
    const missing = basePath.replace(bookingId, randomUUID());
    const { tasks } = fixture.body as { tasks: { id: string; expectedUpdatedAt: string }[] };
    const task = tasks[1];
    const version = { expectedUpdatedAt: task.expectedUpdatedAt };
    const actions = [
      ["POST", "/tasks", { title: "New task", visibility: "shared" }],
      ["PATCH", `/tasks/${task.id}`, { ...version, title: "Edited" }],
      ["DELETE", `/tasks/${task.id}`, version],
      ["POST", "/tasks/reorder", { tasks }],
    ] as const;

    async function refused(as: Who, method: string, path: string, body: unknown, status: number, code?: string) {
      const before = await fixture.probe();
      const response = await call(method, path, as, body);
      const label = `${method} ${path} as ${as}`;
      assert.equal(response.status, status, `${label}: ${response.text}`);
      assert.equal(JSON.parse(response.full!).code, code, label);
      assert.equal(await fixture.probe(), before, label);
      return response.full;
    }

    for (const [method, path, body] of actions) {
      await refused("customer", method, basePath + path, body, 403);
    }
    const details = ["PUT", "/details", { venueName: "Hall" }] as const;
    for (const [method, path, body] of [...actions, details, ["GET", "/workspace", undefined] as const]) {
      const hidden = await refused("other", method, basePath + path, body, 404);
      assert.equal(hidden, await refused("owner", method, missing + path, body, 404));
    }
    const stale = { expectedUpdatedAt: "2000-01-01T00:00:00.000Z" };
    await refused("owner", "PATCH", basePath + `/tasks/${task.id}`, { ...stale, title: "Edited" }, 409, "task_version_conflict");
    await refused("owner", "DELETE", basePath + `/tasks/${task.id}`, stale, 409, "task_version_conflict");
    await refused("owner", "POST", fixture.url, { tasks: [task] }, 409, "catering_task_set_changed");

    await local.query("UPDATE catering_bookings SET status = 'completed', completed_at = now() WHERE id = $1", [bookingId]);
    for (const [method, path, body] of [...actions, details]) {
      await refused("owner", method, basePath + path, body, 409, "workspace_read_only");
    }
    await refused("customer", "POST", basePath + "/tasks", actions[0][2], 409, "workspace_read_only");
  });

  test("X1 no member can create under another member's parent: each attempt is refused and touches nothing, and the entitled party's own call with the same body does", { timeout: 15 * 60_000 }, async () => {
    const wrong: string[] = [];
    assert.ok(Object.keys(CASES).length > 0, "no cases ran");
    assert.equal((await local.query(`SELECT md5(chr(32)) AS h`)).rows[0].h, EMPTY, "the empty-table fingerprint");
    for (const [key, c] of Object.entries(CASES)) {
      const method = key.split(" ")[0];
      let s;
      try { s = await c.seed(); } catch (error) { wrong.push(`${key}: seeding failed: ${String(error).slice(0, 300)}`); continue; }
      const owner: Who = s.owner ?? "owner";
      wrong.push(...await proveRelations(key, s.attempts, owner, call, ledger));
      assert.ok(s.attempts.length > 0, `${key}: no attempts`);
      const before = await s.probe();
      if (before === "[]") { wrong.push(`${key}: the probe found nothing before any call -- "unchanged" would be vacuous`); continue; }
      for (const a of s.attempts) {
        assert.notEqual(a.as, owner, `${key}: an attempt by the row's own owner`);
        assert.notEqual(a.as, "staff", `${key}: staff is never an attacker's identity here`);
        const url = a.url ?? s.url;
        const body = a.body ?? s.body;
        const whole = await fingerprint();
        const r = await call(method, url, a.as, body);
        if (r.status !== a.status) wrong.push(`${key}: ${a.as} ${method} ${url} -> ${r.status}, expected ${a.status}: ${r.text}`);
        const after = await s.probe();
        if (after !== before) wrong.push(`${key}: ${a.as} ${method} ${url} CHANGED THE OWNER'S PARENT OR ITS CHILDREN: ${before} -> ${after}`);
        const touched = changedTables(whole, await fingerprint()).filter((t) => !a.touches?.includes(t));
        if (touched.length) wrong.push(`${key}: ${a.as} ${method} ${url} changed tables ${touched.join(", ")}`);
      }
      const mine = await call(method, s.url, owner, s.body);
      const expected = c.ownerStatus ?? 200;
      if (mine.status !== expected) wrong.push(`${key}: the owner's own ${method} -> ${mine.status}, expected ${expected}: ${mine.text}`);
      if ((await s.probe()) === before) wrong.push(`${key}: the owner's own ${method} did not change the probe -- the body or the probe is wrong, so the refusals above prove nothing`);
    }
    assert.deepEqual(wrong, []);
  });

  test("X3 a lookup POST discloses nothing about a parent the caller cannot see, and does answer for one they can", async () => {
    // POST /api/allergies/check-recipe/:recipeId writes nothing, so X1's "the entitled call changes the probe" cannot hold it. What it can
    // leak is the recipe's allergens, read back through the caller's own family's warnings. Before this sweep any member could ask about a
    // private club's recipe. Both callers get the same family set-up, so the only difference between their answers is the recipe's
    // visibility -- and the public recipe proves the attacker's set-up does produce a warning when the recipe is one they may see.
    const club = await insert("clubs", { creator_id: U.owner, name: `xc lookup club ${tag}`, is_public: false });
    await insert("club_memberships", { club_id: club.id, user_id: U.owner, role: "owner" });
    const recipeFor = async (values: Record<string, unknown>) => {
      const r = await insert("recipes", { title: `xc lookup ${randomUUID().slice(0, 6)}`, ingredients: JSON.stringify(["peanut"]), instructions: JSON.stringify(["mix"]), ...values });
      await insert("recipe_allergens", { recipe_id: r.id, allergens: JSON.stringify(["peanut"]) });
      return r.id as string;
    };
    const hidden = await recipeFor({ origin_club_id: club.id });
    const open = await recipeFor({});
    for (const who of ["owner", "other"] as const) {
      const m = await insert("family_members", { user_id: U[who], name: `xc lookup child of ${who}` });
      await insert("allergen_profiles", { family_member_id: m.id, allergen: "peanut", severity: "severe" });
    }
    const ask = async (who: Who, id: string) => { const r = await call("POST", `/api/allergies/check-recipe/${id}`, who, {}); return { status: r.status, warned: r.text.includes("peanut") }; };
    assert.deepEqual(await ask("other", hidden), { status: 404, warned: false }, "a member outside the private club learned its recipe's allergens");
    assert.deepEqual(await ask("other", open), { status: 200, warned: true }, "the attacker's own family set-up must produce a warning on a recipe they can see, or the 404 above proves nothing");
    assert.deepEqual(await ask("owner", hidden), { status: 200, warned: true }, "the club's own member must get the answer");
  });

  test("X4 every attempt by anyone but the stranger proves on its fixture the relation it is named after, or says it claims none", () => {
    assert.equal(ONLY, undefined, "XCREATE_ONLY is set: only one module's cases ran");
    // An attempt named after a relation (buyer, member, participant, the booking's other party) whose fixture does not give that relation
    // is a stranger's attempt under another name, and passes whatever the route does for the real relation (#1636). X1 runs each proof
    // (relation-proof.ts) and fails on one that does not hold; this pins how many there are, so turning a proof into "none" or "unproved"
    // is a visible decision. Measured 2026-12-11.
    assert.deepEqual({ proved: ledger.proved, none: ledger.none, unproved: ledger.unproved.length }, PINNED_RELATIONS, `unproved:\n${ledger.unproved.join("\n")}`);
  });

  test("X5 no answer, to the entitled party or an attacker, carries a password hash, or another member's phone or email", async () => {
    assert.equal(ONLY, undefined, "XCREATE_ONLY is set: only one module's cases ran");
    // Every member row carries the canaries (test-support/secret-canary.ts), as the GET sweep's P3 does for reads. The floor counts answers
    // that contain a fixture member's id anywhere (a row's user_id, an author, sometimes only an echoed path): a sign that the scan is
    // looking at real answers, not proof that each held a joined users row. Only PARAMETERISED writes are cases here; a parameterless
    // create's successful answer is not seen by this suite.
    const filled = await local.query(`SELECT count(*) FILTER (WHERE password LIKE '%' || $1 || '%' AND phone LIKE '+1860555%')::int AS canaried, count(*)::int AS n FROM users WHERE id = ANY($2)`, [canary.marker, Object.values(U)]);
    assert.deepEqual(filled.rows[0], { canaried: Object.values(U).length, n: Object.values(U).length }, "the suite's members must all carry the canaries, or a leak of theirs is invisible");
    console.log(`[cross-member-create X5] ${answersNamingAMember} answers named a fixture member; ${leaks.length} leaks`);
    assert.ok(answersNamingAMember >= 80, `only ${answersNamingAMember} answers named a fixture member -- the check is looking at almost nothing`);
    assert.deepEqual(leaks, []);
  });

  test("X2 no request registered or removed a POST route after the walk", () => {
    for (const m of METHODS) assert.deepEqual(enumerateMethod(stack, m), snapshot[m]);
  });
}
