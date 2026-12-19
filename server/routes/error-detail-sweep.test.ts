/**
 * No answer the app gives carries the text of an error it caught. Every route the live app serves, every method, is called by a signed-in
 * member while EVERY database call fails with an error whose message holds a random canary; the canary must appear in no response.
 *
 * Why this exists. On 2026-12-19 about seventy route catch blocks answered 500 with the raw thrown message --
 * `res.status(500).json({ error: error.message })`, or `err?.message || "Server error"` -- in notifications, quests, leaderboards,
 * remixes, recipes, streaks, achievements, suggestions, the wedding routes, marketplace products, stores, restaurants and the profile edit.
 * The app's own errorHandler (middleware/error-handler.ts) already keeps the message out of any answer outside development; those handlers
 * answered before it could. So a database failure handed the caller the driver's text: table, column and constraint names, and for some
 * errors (`invalid input syntax for type uuid: "..."`) the value typed. The record had it as hygiene on one route; it was the shape of
 * the codebase.
 *
 * A grep finds the spellings somebody thought of. This finds the behaviour, whatever it is spelled as (`String(err)`, a template literal,
 * `details`, a nested object): the canary is in the thrown error and nowhere else, so if it reaches a response body, something put it
 * there. It runs with no database at all -- the pool is replaced by one whose every query fails -- so each handler goes to its first
 * database call and from there to its catch block, which is exactly the code under test.
 *
 * Deliberate, typed refusals (a 4xx whose message the code wrote: AccountStatusError, payment and DM codes, upload refusals) are not
 * affected: they do not carry the canary, because the canary is only ever in an error the database layer threw.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { testAuthHeader } from "../test-support/auth-test-env";
// Imported before the app: it records mount paths as routers register.
import { enumerateMethod, type Layer } from "../test-support/live-route-walk";

const CANARY = `cs_leak_canary_${randomBytes(6).toString("hex")}`;
/** Shaped like the real thing (undefined_table), so code that sorts errors by `code` treats it as a database error, as it would be. */
function canaryError(): Error {
  const error = new Error(`relation "${CANARY}" does not exist`) as Error & { code?: string; detail?: string; table?: string };
  error.code = "42P01";
  error.detail = `detail ${CANARY}`;
  error.table = CANARY;
  return error;
}

// A pool exists only if DATABASE_URL is set; it never connects, because both of its doors are replaced below before the app loads.
process.env.DATABASE_URL = "postgres://u:p@error-detail-sweep.invalid/none";
const { pool } = await import("../db/index");
let queries = 0;
(pool as any).query = async () => { queries += 1; throw canaryError(); };
(pool as any).connect = async () => { queries += 1; throw canaryError(); };

// The session check reads the account row; with no database it would answer 503 for every signed-in call and no handler would run.
// Substituting the account directory is the seam this module exists for (NODE_ENV=test only).
const { setSessionLookupForTests } = await import("../lib/auth-session");
setSessionLookupForTests(async (id) => ({ id, username: id, email: `${id}@test.invalid`, authVersion: 1 }));

const { default: app } = await import("../app");
const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;
const METHODS = ["get", "post", "put", "patch", "delete"] as const;
const routes = [...new Set(METHODS.flatMap((m) => enumerateMethod(stack, m).paths.map((p) => `${m.toUpperCase()} ${p}`)))].sort();

let server: Server;
const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

test.before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
});
test.after(async () => {
  setSessionLookupForTests(null);
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function call(method: string, url: string, headers: Record<string, string>) {
  try {
    const init: RequestInit = { method, headers: { ...headers }, redirect: "manual", signal: AbortSignal.timeout(15_000) };
    if (method !== "GET") {
      (init.headers as Record<string, string>)["content-type"] = "application/json";
      init.body = "{}";
    }
    const r = await fetch(base() + url, init);
    return { status: r.status, text: await r.text(), headers: JSON.stringify([...r.headers]) };
  } catch (error) {
    return { status: 0, text: String(error), headers: "" };
  }
}

test("E0 the canary is real: a failing query carries it, and the route list is the live app's", () => {
  assert.ok(canaryError().message.includes(CANARY));
  // MEASURED 2026-12-19: 798 (GET, POST, PUT, PATCH and DELETE). A floor, so a walk that stops seeing routers cannot pass by calling nothing.
  assert.ok(routes.length >= 790, `only ${routes.length} routes found -- the walk stopped seeing routers`);
});

test("E1 no route answers a signed-in member with the text of an error it caught", { timeout: 20 * 60_000 }, async () => {
  const leaks: string[] = [];
  let fivexx = 0;
  let reachedDatabase = 0;
  for (const route of routes) {
    const [method, path] = route.split(" ");
    const url = path.replace(/:[A-Za-z_]+(\([^)]*\))?/g, () => randomUUID());
    const before = queries;
    const member = `error-sweep-${randomUUID().slice(0, 12)}`;
    const r = await call(method, url, testAuthHeader(member));
    if (queries > before) reachedDatabase += 1;
    if (r.status >= 500) fivexx += 1;
    if (r.text.includes(CANARY) || r.headers.includes(CANARY)) {
      leaks.push(`${route} -> ${r.status} ${r.text.replace(/\s+/g, " ").slice(0, 160)}`);
    }
  }
  console.log(`[error-detail-sweep] ${routes.length} routes; ${reachedDatabase} reached the database; ${fivexx} answered 5xx; ${leaks.length} leaked`);
  assert.deepEqual(leaks, [], "these routes answered with the text of a caught error -- answer with a fixed message and log the error instead");
  // MEASURED 2026-12-19: 526 of 798 routes issued a query (and so reached a catch block with the canary in hand). A floor, so a sweep
  // that stops reaching handlers -- an auth change that refuses every call before the handler, say -- cannot stay green by calling nothing.
  assert.ok(reachedDatabase >= 500, `only ${reachedDatabase} routes reached the database`);
});
