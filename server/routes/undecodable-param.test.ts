/**
 * A path parameter that does not decode is answered as the caller's mistake, and the raw parameter never reaches the log.
 *
 * Found by the independent review on #1908, measured on `main` at 37ebc0df (2026-12-25): a malformed percent-escape in a path parameter
 * (`/api/meal-planner/week/shared/<token>%E0%A4/comments`, the kind of link an email client mangles) makes Express 4's router throw
 * `URIError: Failed to decode param '<the raw value>'`. The app answered 500 and logged it with `console.error("[ERROR]", err)`, so a share
 * or gift token went into the server log.
 *
 *  U0  the classifier: Express's own error only; a URIError of another shape or status, and other errors, are not it;
 *  U1  every parameterised route the live app serves, every method, called by a signed-in member with an undecodable escape holding a
 *      canary in EVERY parameter: no answer is a 5xx, none carries the canary, nothing logged carries the canary, and each refusal of
 *      this kind is the fixed 400 with the server-page headers. Routes behind a gate that answers first (a 401/403/404 before the router
 *      decodes) are allowed, and counted, so the floor of fixed 400s keeps this from passing by never reaching the decode;
 *  U2  a parameter that does decode reaches its handler decoded (a probe route at the app's level), and the same probe refuses one
 *      that does not.
 *
 * No database: the pool's two doors are replaced by ones that fail, and the session lookup is substituted, as in error-detail-sweep.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { testAuthHeader } from "../test-support/auth-test-env";
// Imported before the app: it records mount paths as routers register.
import { enumerateMethod, type Layer } from "../test-support/live-route-walk";
import { isUndecodablePathParam, UNDECODABLE_PARAM_ERROR } from "../lib/undecodable-param";

const CANARY = `Q${randomBytes(4).toString("hex")}z`;
const OPS = "ops.undecodable-param.invalid";
process.env.OPS_HOST = OPS;
process.env.DATABASE_URL = "postgres://u:p@undecodable-param.invalid/none";
const { pool } = await import("../db/index");
(pool as any).query = async () => { throw new Error("no database in this test"); };
(pool as any).connect = async () => { throw new Error("no database in this test"); };
const { setSessionLookupForTests } = await import("../lib/auth-session");
setSessionLookupForTests(async (id) => ({ id, username: id, email: `${id}@test.invalid`, authVersion: 1 }));

// The router-level readiness gates that answer before the parameterised routes behind them decode, because this suite has no database.
// Exactly these, by mount and code: each was read in its router (meal-planner's advanced-schema gate, duets.ts's initGuard).
const READINESS_GATES = [
  { prefix: "/api/meal-planner/", code: "meal_planner_advanced_unavailable" },
  { prefix: "/api/duets/", code: "duets_unavailable" },
];

const logged: string[] = [];
const real = { error: console.error, warn: console.warn, log: console.log, info: console.info, debug: console.debug };
for (const k of Object.keys(real) as (keyof typeof real)[]) {
  (console as any)[k] = (...args: unknown[]) => { logged.push(args.map((a) => (typeof a === "string" ? a : inspect(a, { depth: 6 }))).join(" ")); };
}

const { default: app } = await import("../app");
const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;

let server: Server;
test.before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
});
test.after(async () => {
  Object.assign(console, real);
  setSessionLookupForTests(null);
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

type Sent = { status: number; text: string; headers: Record<string, string | string[] | undefined>; log: string };
async function send(method: string, path: string, headers: Record<string, string>, host?: string): Promise<Sent> {
  logged.length = 0;
  const { port } = server.address() as AddressInfo;
  const body = method === "GET" || method === "DELETE" ? undefined : Buffer.from("{}");
  const res = await new Promise<{ status: number; text: string; headers: Sent["headers"] }>((resolve, reject) => {
    const req = httpRequest({
      host: "127.0.0.1", port, method, path, timeout: 15_000,
      headers: { ...headers, ...(body ? { "content-type": "application/json", "content-length": String(body.length) } : {}), ...(host ? { host } : {}) },
    }, (r) => {
      const chunks: Buffer[] = [];
      r.on("data", (c) => chunks.push(c));
      r.on("end", () => resolve({ status: r.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8"), headers: r.headers }));
      r.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end(body);
  });
  return { ...res, log: logged.join("\n") };
}

test("U0 only Express's own undecodable-parameter error is recognised", () => {
  const express = Object.assign(new URIError(`Failed to decode param '${CANARY}%E0'`), { status: 400, statusCode: 400 });
  assert.equal(isUndecodablePathParam(express), true);
  assert.equal(isUndecodablePathParam(Object.assign(new URIError(`Failed to decode param 'x'`), { status: 500 })), false);
  assert.equal(isUndecodablePathParam(new URIError("URI malformed")), false);
  assert.equal(isUndecodablePathParam(Object.assign(new Error(`Failed to decode param 'x'`), { status: 400 })), false);
  assert.equal(isUndecodablePathParam(null), false);
});

test("U1 every parameterised route, every method: an undecodable parameter is never a 5xx and never reaches the log", { timeout: 15 * 60_000 }, async () => {
  const METHODS = ["get", "post", "put", "patch", "delete"] as const;
  const routes = [...new Set(METHODS.flatMap((m) => enumerateMethod(stack, m).paths.map((p) => `${m.toUpperCase()} ${p}`)))]
    .filter((r) => /\/:[A-Za-z_]/.test(r)).sort();
  // MEASURED 2026-12-25: 425. A floor, so a walk that stops seeing routers cannot pass by calling nothing.
  assert.ok(routes.length >= 300, `only ${routes.length} parameterised routes found -- the walk stopped seeing routers`);
  const failures: string[] = [];
  const statuses = new Map<number, number>();
  let refused = 0;
  let gated = 0;
  for (const route of routes) {
    const [method, path] = route.split(" ");
    const host = path.startsWith("/api/ops/") ? OPS : undefined;
    const url = path.replace(/:[A-Za-z_]+(\([^)]*\))?/g, () => `${CANARY}%E0%A4`);
    let r: Sent;
    try {
      r = await send(method, url, testAuthHeader(`undecodable-${randomUUID().slice(0, 12)}`), host);
    } catch (error) {
      failures.push(`${route}: no answer (${String(error).slice(0, 80)})`);
      continue;
    }
    statuses.set(r.status, (statuses.get(r.status) ?? 0) + 1);
    // The one 5xx allowed: a router-level readiness gate (meal planner, duets) that answers its typed, retryable 503 before the router
    // decodes, because this suite has no database. It never saw the parameter.
    // Matched by router prefix AND exact code (Greptile, #1910: a looser match let any retryable 503 pass under the 90% floor).
    const gate = READINESS_GATES.find((g) => path.startsWith(g.prefix));
    let readinessGate = false;
    if (gate && r.status === 503 && !r.log.includes("undecodable path parameter")) {
      try { const b = JSON.parse(r.text); readinessGate = b.code === gate.code && b.retryable === true; } catch { readinessGate = false; }
    }
    if (readinessGate) gated += 1;
    if (r.status >= 500 && !readinessGate) failures.push(`${route}: ${r.status} ${r.text.slice(0, 120)}`);
    if (r.text.toLowerCase().includes(CANARY.toLowerCase())) failures.push(`${route}: the answer carries the parameter`);
    if (r.log.toLowerCase().includes(CANARY.toLowerCase())) failures.push(`${route}: the log carries the parameter: ${r.log.slice(0, 200)}`);
    if (r.log.includes("undecodable path parameter")) {
      refused += 1;
      try {
        assert.equal(r.status, 400);
        assert.deepEqual(JSON.parse(r.text), { error: UNDECODABLE_PARAM_ERROR });
        assert.equal(r.headers["cache-control"], "no-store");
        assert.equal(r.headers["referrer-policy"], "no-referrer");
        assert.match(String(r.headers["content-security-policy"] ?? ""), /default-src 'none'/);
      } catch (error) {
        failures.push(`${route}: refused, but not as the fixed 400: ${String((error as Error).message).split("\n")[0]}`);
      }
    }
  }
  real.error(`U1: ${routes.length} parameterised routes; ${refused} refused as undecodable; statuses ${JSON.stringify([...statuses].sort())}`);
  assert.deepEqual(failures, [], `${failures.length} of ${routes.length} routes`);
  // Not vacuous: most routes reach their router's decode. MEASURED 2026-12-25: 396 of 425 (the rest: 18 readiness-gate 503s, 9 403s
  // and 2 401s from gates that answer first).
  // MEASURED 2026-12-25: 18 gated. A ceiling, so a gate that started answering for many more routes is noticed.
  assert.ok(gated <= 25, `${gated} routes answered by a readiness gate`);
  assert.ok(refused >= Math.floor(routes.length * 0.9), `only ${refused} of ${routes.length} routes reached the decode`);
});

test("U2 a parameter that decodes reaches its handler, decoded", async () => {
  // A probe route spliced in at the app's own level, so it decodes exactly as every router does. Greptile, #1910: the first U2 used a
  // meal-planner route, whose readiness gate answered before the decode, so it proved nothing.
  const express = (await import("express")).default;
  const appStack = (app as unknown as { _router: { stack: Array<{ handle: any }> } })._router.stack;
  const nameOf = (l: { handle: any }) => (l.handle?.[Symbol.for("chefsire.asyncOriginal")] ?? l.handle)?.name;
  // Directly after Express's own expressInit (which gives `res` its methods), ahead of every app middleware and router.
  const at = appStack.findIndex((l) => nameOf(l) === "expressInit");
  assert.ok(at >= 0, "expressInit not found in the app's stack");
  const probe = express.Router();
  probe.get("/__param-echo/:p", (req, res) => res.json({ p: req.params.p }));
  app.use(probe);
  const layer = appStack.pop()!;
  appStack.splice(at + 1, 0, layer);
  try {
    const ok = await send("GET", `/__param-echo/${CANARY}%20x%C3%A9`, {});
    assert.equal(ok.status, 200, ok.text);
    assert.deepEqual(JSON.parse(ok.text), { p: `${CANARY} xé` });
    assert.ok(!ok.log.includes("undecodable path parameter"));
    // And the same probe refuses one that does not decode, so the probe is on the path the refusal covers.
    const bad = await send("GET", `/__param-echo/${CANARY}%E0`, {});
    assert.equal(bad.status, 400);
    assert.deepEqual(JSON.parse(bad.text), { error: UNDECODABLE_PARAM_ERROR });
    assert.ok(!bad.log.toLowerCase().includes(CANARY.toLowerCase()));
  } finally {
    appStack.splice(appStack.indexOf(layer), 1);
  }
});
