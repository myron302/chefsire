/**
 * Every parameterless GET the application serves, called as a signed-in member, against the schema production is built from.
 * Any answer of 500 or above is a finding.
 *
 * Why this exists. On 2026-12-04 the campaign found 24 creator-campaign routes that had answered 500 since 2026-03-23 (#1576) and a
 * creator page that threw while rendering for a signed-in non-member (#1577). Every one of them was on a path only a signed-in member or
 * owner takes, and every sweep the campaign had asked only anonymous and non-entitled viewers, and listed routes by READING one file's
 * source, so 53 GETs registered by sibling files on the same router were invisible. This suite does neither:
 *
 *  - the route list is read from the LIVE Express router after the real `server/app.ts` has been imported, so a route counts if the
 *    app serves it, whichever file registered it and however it was mounted;
 *  - the database is a clone of the real `drizzle-kit push` (schema-template-database.ts), so a column the code asks for and the schema
 *    does not declare is a real 500 here, not a fixture gap;
 *  - every route is called twice, anonymously and as a signed-in member, and the member's answers are what matter.
 *
 * A 5xx here is not automatically a production defect: a table production creates outside the Drizzle schema (a runtime DDL, a hand
 * migration) is absent from this database. Each such route is listed in KNOWN_SCHEMA_GAPS with its reason, and the list may only shrink.
 *
 * Real HTTP, the real app, real SQL (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { readFile } from "node:fs/promises";
import pg from "pg";
import express from "express";
import { testAuthHeader } from "../test-support/auth-test-env";

const PG_URL = process.env.CS_TEST_PG_URL;

// ---- route enumeration --------------------------------------------------------------------------------------------------------
// Express 4 does not keep the path a router was mounted at, only a compiled regexp. Record it as it is registered: every `use()` on any
// router (the application's own router included) tags the layers it adds with the literal mount path. Installed before the app loads.
const routerProto = Object.getPrototypeOf(express.Router()) as { use: (...args: unknown[]) => unknown; stack?: unknown[] };
const originalUse = routerProto.use;
routerProto.use = function patchedUse(this: { stack: Array<Record<string, unknown>> }, ...args: unknown[]) {
  const before = this.stack.length;
  const result = originalUse.apply(this, args);
  // A literal string is the mount path; a handler first means no path ("/"); anything else (a RegExp, an array) is a mount this walk
  // cannot turn into one literal path, so it is recorded as null and reported, never guessed as "/" (Codex, #1580).
  const mount = typeof args[0] === "string" ? args[0] : typeof args[0] === "function" ? "/" : null;
  for (let i = before; i < this.stack.length; i += 1) this.stack[i].__mount = mount;
  return result;
};

type Layer = { route?: { path: unknown; methods: Record<string, boolean> }; handle?: { stack?: Layer[] }; __mount?: string | null; name?: string };

function join(prefix: string, part: string) {
  const joined = `${prefix.replace(/\/$/, "")}/${part.replace(/^\//, "")}`;
  return joined.length > 1 ? joined.replace(/\/$/, "") : joined;
}

/** Every GET path the router tree answers, and every mount the walk could not resolve to a literal path (reported, never dropped). */
export function enumerateGets(stack: Layer[], prefix = ""): { gets: string[]; unresolved: string[] } {
  const gets: string[] = [];
  const unresolved: string[] = [];
  for (const layer of stack) {
    if (layer.route) {
      // `.all()` registers { _all: true }, and it serves GET too (Codex, #1580).
      if (!layer.route.methods.get && !layer.route.methods._all) continue;
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const p of paths) {
        if (typeof p === "string") gets.push(join(prefix, p));
        else unresolved.push(`${prefix} GET ${String(p)}`);
      }
    } else if (layer.name === "mounted_app") {
      // `use(path, express())`: a whole sub-application. Its routes live on the sub-app's own router, which this walk does not open.
      // Reported rather than skipped, so one appearing cannot quietly take its routes out of the sweep.
      unresolved.push(`${prefix} sub-application mounted at ${String(layer.__mount)}`);
    } else if (layer.handle?.stack && Array.isArray(layer.handle.stack)) {
      if (typeof layer.__mount !== "string") { unresolved.push(`${prefix} router mounted at a non-literal path`); continue; }
      const nested = enumerateGets(layer.handle.stack, join(prefix, layer.__mount));
      gets.push(...nested.gets);
      unresolved.push(...nested.unresolved);
    }
  }
  return { gets, unresolved };
}

const isParameterless = (p: string) => !/[:*?()[\]]/.test(p);

// A drinks SUBROUTER route (dashboard-routes.ts, registered on the same router as drinks.ts) and a route of meal-social, which index.ts
// mounts with NO prefix.
const KNOWN_REACHABLE = ["/api/drinks/creator-dashboard/campaign-analytics", "/api/meal-plan-creators"];

// The walk itself, on registration shapes built here. No database: these hold whatever the app happens to register today.
test("W0 the walk finds GETs under nested literal mounts, routes with no prefix, .all() and app.route().all()", () => {
  const app = express();
  const inner = express.Router();
  inner.get("/plain", (_q, r) => { r.end(); });
  inner.all("/any-method", (_q, r) => { r.end(); });
  inner.route("/chained").all((_q, r) => { r.end(); });
  inner.post("/post-only", (_q, r) => { r.end(); });
  const outer = express.Router();
  outer.use("/inner", inner);
  outer.use((_q, _r, next) => next()); // plain middleware: not a router, ignored
  const bare = express.Router();
  bare.get("/bare", (_q, r) => { r.end(); });
  outer.use(bare); // no prefix
  app.use("/api", outer);
  const { gets, unresolved } = enumerateGets((app as unknown as { _router: { stack: Layer[] } })._router.stack);
  assert.deepEqual(unresolved, []);
  assert.deepEqual(gets.sort(), ["/api/bare", "/api/inner/any-method", "/api/inner/chained", "/api/inner/plain"]);
});

test("W1 the walk reports, never drops, what it cannot turn into a literal path", () => {
  const app = express();
  const viaRegex = express.Router();
  viaRegex.get("/probe", (_q, r) => { r.end(); });
  app.use(/^\/api\/v[12]/, viaRegex);
  const viaArray = express.Router();
  viaArray.get("/probe", (_q, r) => { r.end(); });
  app.use(["/api/a", "/api/b"], viaArray);
  const sub = express();
  sub.get("/probe", (_q, r) => { r.end(); });
  app.use("/api/sub", sub);
  app.get(/^\/api\/regex-route$/, (_q, r) => { r.end(); });
  const { gets, unresolved } = enumerateGets((app as unknown as { _router: { stack: Layer[] } })._router.stack);
  assert.deepEqual(gets, [], "nothing here has a literal path, so nothing may be reported as found");
  assert.equal(unresolved.length, 4, unresolved.join("\n"));
});

if (!PG_URL) {
  test("owner-path 500 sweep (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneSchemaDatabase } = await import("../test-support/schema-template-database");
  const scratch = await cloneSchemaDatabase(PG_URL, "owner_sweep");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);

  // The push is not the whole production schema. Layer on what production also has, so a 5xx below is a code defect and not a table this
  // database never got:
  //  1. the historical hand-written SQL, read from the unmanaged-table registry (derived, so a new historical file is picked up);
  //  2. the ops SQL files that state they were APPLIED TO PRODUCTION, in date order. Only those: the closure drafts in docs/ops say
  //     "do not apply" and production does not have them, so applying them here would hide a defect rather than reveal one.
  const { UNMANAGED_TABLES } = await import("../../shared/schema-unmanaged-tables");
  const historical = [...new Set(Object.values(UNMANAGED_TABLES).filter((t) => t.kind === "historical_sql").map((t) => t.origin))].sort();
  const APPLIED_OPS_SQL = ["docs/ops/2026-11-09-staff-groups.sql", "docs/ops/2026-11-09-nutrition-intro-trials.sql", "docs/ops/2026-11-10-staff-portal.sql", "docs/ops/2026-11-10-account-status.sql"];
  const repoRoot = new URL("../../", import.meta.url);
  for (const file of [...historical, ...APPLIED_OPS_SQL]) {
    await local.query(await readFile(new URL(file, repoRoot), "utf8")).catch((error: Error) => {
      throw new Error(`building the production-shaped database: ${file} failed: ${error.message}`);
    });
  }

  // Point the application's one pool at the clone (the same seam authz-pg-harness uses).
  process.env.DATABASE_URL ||= "postgres://u:p@owner-sweep.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));

  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const member = `sweep-member-${randomUUID().slice(0, 8)}`;

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)`, [member]);
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  async function get(path: string, as: "anon" | "member") {
    try {
      const res = await fetch(base() + path, { headers: as === "member" ? testAuthHeader(member) : {}, redirect: "manual", signal: AbortSignal.timeout(15_000) });
      return { status: res.status, text: (await res.text()).slice(0, 300) };
    } catch (error) {
      return { status: 0, text: String(error) };
    }
  }

  const appStack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;
  const { gets, unresolved } = enumerateGets(appStack);
  const sweep = [...new Set(gets.filter((p) => p.startsWith("/api/") && isParameterless(p)))].sort();

  // Every 5xx that is NOT a code defect, with why. Measured 2026-12-04. Matched EXACTLY (route and status): a new 5xx fails this suite, and
  // so does a listed route that starts answering, because then its entry is a stale excuse and must be deleted. It may only shrink.
  const KNOWN_NOT_DEFECTS: Record<string, { status: number; why: string }> = {
    // No credentials in a test environment. Production has them. (Arguably these should answer 503, not 500; a separate, small question.)
    "/api/auth/google": { status: 500, why: "Google OAuth strategy is only registered when GOOGLE_CLIENT_ID/SECRET are set" },
    "/api/auth/google/signup": { status: 500, why: "same strategy" },
    "/api/google/maps-script": { status: 500, why: "GOOGLE_MAPS_API_KEY unset" },
    "/api/google/search": { status: 500, why: "GOOGLE_MAPS_API_KEY unset" },
    // Deliberate fail-closed answers while a payment provider is not configured. 503 is the correct answer for these.
    "/api/payouts/connect-square": { status: 503, why: "Square not configured" },
    "/api/payouts/pending-balance": { status: 503, why: "no verified transfer provider (PAYOUT_ELIGIBILITY_UNVERIFIABLE)" },
    "/api/square/locations": { status: 503, why: "subscription billing unavailable until entitlement is verifiable" },
    "/api/wedding/subscription/sandbox/card-config": { status: 503, why: "wedding Square sandbox switched off" },
    "/api/wedding/subscription/sandbox/payment-method/config": { status: 503, why: "wedding card update switched off" },
    // The harness cannot reach it: substitutions.ts opens its OWN Neon pool from DATABASE_URL instead of using db/index's.
    "/api/substitutions": { status: 500, why: "second database pool, not redirected to the test database" },
    // OPEN SCHEMA QUESTIONS, not settled here. Each is broken in production or not depending on a column only the live database can say.
    // One read-only query each; see docs/ops/launch-campaign.md.
    "/api/pantry/household": { status: 500, why: "pantry_household_members: Drizzle and storage.ts say joined_at; household-utils.ts and the runtime DDL say created_at" },
    "/api/competitions/library": { status: 500, why: "competitions: server/db/competitions.ts (is_private, theme_name...) is not pushed, and 0002's SQL builds a different table" },
  };

  test("O0 the route list is read from the live app, and it is not empty or partial", () => {
    assert.deepEqual(unresolved, [], "a router or route the walk could not turn into a literal path -- extend enumerateGets rather than dropping it");
    // MEASURED 2026-12-04: 222. A floor, so a broken walk cannot pass by finding nothing; it may only grow.
    assert.ok(sweep.length >= 222, `only ${sweep.length} parameterless GETs found -- the walk stopped seeing routers`);
    // One route from each place a source-reading sweep could not see (KNOWN_REACHABLE).
    for (const known of KNOWN_REACHABLE) assert.ok(sweep.includes(known), `${known} is served by the app and the walk did not find it`);
    for (const route of Object.keys(KNOWN_NOT_DEFECTS)) assert.ok(sweep.includes(route), `KNOWN_NOT_DEFECTS names ${route}, which the app no longer serves -- delete it`);
  });

  test("O1 no parameterless GET answers 5xx to a signed-in member, apart from the listed non-defects", { timeout: 20 * 60_000 }, async () => {
    // Warm-up: tables production creates at runtime (`CREATE TABLE IF NOT EXISTS` on a router's first request) exist in production
    // because those routers have been used. One unmeasured pass creates them here too; only the second pass counts.
    for (const path of sweep) await get(path, "member");
    const fivexx: Record<string, number> = {};
    const detail: string[] = [];
    let answered = 0;
    for (const path of sweep) {
      const r = await get(path, "member");
      if (r.status >= 500 || r.status === 0) {
        fivexx[path] = r.status;
        detail.push(`${path} -> ${r.status} ${r.text.replace(/\s+/g, " ").slice(0, 200)}`);
      } else if (r.status === 200) answered += 1;
    }
    const unexplained = detail.filter((d) => { const path = d.split(" -> ")[0]; return KNOWN_NOT_DEFECTS[path]?.status !== fivexx[path]; });
    const recovered = Object.keys(KNOWN_NOT_DEFECTS).filter((path) => !(path in fivexx));
    assert.deepEqual(unexplained, [], "these routes answered 5xx to a signed-in member -- find the cause; list one here only if it is NOT a code defect");
    assert.deepEqual(recovered, [], "these KNOWN_NOT_DEFECTS entries no longer fail -- delete them, or the list becomes an excuse");
    // MEASURED 2026-12-04: 222 routes, 183 answer 200. A floor, so a sweep that quietly stops exercising routes cannot stay green.
    assert.ok(answered >= 183, `only ${answered} of ${sweep.length} routes answered 200 -- the sweep is exercising less than it used to`);
  });
}
