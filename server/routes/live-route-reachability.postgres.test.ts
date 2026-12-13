/**
 * Every route the live app registers is reached by a request for it: no middleware and no earlier route answers first.
 *
 * live-route-shadowing.test.ts compares route PATHS, so it sees "/:id" registered before "/clear-all" (the notifications defect #1593
 * fixed) but not a `use()` handler that answers, or an `app.all("/api/*")` fallback moved ahead of a router: either makes routes
 * unreachable with no path overlapping (Codex, #1593). So this asks the running app. Express's Route.prototype.dispatch is wrapped
 * before the app loads; a request carrying the probe header is recorded by the first ROUTE that receives it and answered 204 there,
 * before any of that route's own handlers run, so no handler reads or writes anything. Everything in front of the routes -- the ops-host
 * boundary, CORS, body parsing, the per-router init and auth middleware -- runs for real, on the production-shaped database, as a
 * signed-in member.
 *
 * A request that no route receives, or that a different route receives, fails here unless it is named in UNREACHED_BY_DESIGN with the
 * status it is answered with and why. Matched exactly.
 *
 * Real HTTP, the real app, real SQL (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { request as httpRequest, type Server } from "node:http";
import express from "express";
import pg from "pg";
import { testAuthHeader } from "../test-support/auth-test-env";
// Imported before the app: it records mount paths as routers register.
import { enumerateMethod, type Layer } from "../test-support/live-route-walk";

const PG_URL = process.env.CS_TEST_PG_URL;
const METHODS = ["get", "post", "put", "patch", "delete"] as const;

// Express binds `route.dispatch` when a route is REGISTERED, so the wrapper goes on the prototype before the app loads. It acts only on a
// request carrying the probe header; every other request is dispatched as normal.
const RouteProto = (express as unknown as { Route: { prototype: { dispatch: (...args: any[]) => unknown } } }).Route.prototype;
const originalDispatch = RouteProto.dispatch;
let reached: string[] | null = null;
RouteProto.dispatch = function (this: { path: unknown }, req: any, res: any, done: unknown) {
  if (req.headers["x-route-reach-probe"] !== "1") return originalDispatch.call(this, req, res, done);
  const own = Array.isArray(this.path) ? this.path : [this.path];
  reached = own.map((p) => (p === "/" && req.baseUrl ? req.baseUrl : `${req.baseUrl}${String(p)}`));
  res.status(204).end();
};

// Requests a middleware answers before any route, by design, with the status and why. Matched exactly: one that starts being reached
// fails too, so its entry has to be deleted.
const UNREACHED_BY_DESIGN: Record<string, { status: number; why: string }> = {};

test("R0 the probe sees a use() handler that answers, an app.all fallback in front, and a path shadow; and passes a clean app", async () => {
  const build = (broken: boolean) => {
    const app = express();
    const api = express.Router();
    api.get("/list", (_q, r) => { r.end(); });
    if (broken) api.delete("/:id", (_q, r) => { r.end(); });
    api.delete("/clear-all", (_q, r) => { r.end(); });
    if (!broken) api.delete("/:id", (_q, r) => { r.end(); });
    if (broken) app.use("/api/x/list", (_q, r) => { r.status(418).end(); });
    if (broken) app.all("/api/y/*", (_q, r) => { r.status(404).end(); });
    app.use("/api/x", api);
    const y = express.Router();
    y.post("/thing", (_q, r) => { r.end(); });
    app.use("/api/y", y);
    return app;
  };
  assert.deepEqual(await unreachable(build(false)), []);
  assert.deepEqual((await unreachable(build(true))).sort(), [
    "DELETE /api/x/clear-all: taken by the earlier route /api/x/:id",
    "GET /api/x/list: answered 418 before reaching any route",
    "POST /api/y/thing: taken by the earlier route /api/y/*",
  ]);
});

/** Every route the walk finds, requested once; what did not arrive at its own route, and what answered instead. */
async function unreachable(app: express.Express, headersFor: (path: string) => Record<string, string> = () => ({})) {
  const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;
  const server: Server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const wrong: string[] = [];
  try {
    for (const method of METHODS) {
      for (const path of [...new Set(enumerateMethod(stack, method).paths)]) {
        const url = path.replace(/:[A-Za-z_][A-Za-z0-9_]*/g, "reach-probe");
        reached = null;
        // node:http, not fetch: fetch will not send a Host header of the caller's choosing, and the staff portal is chosen by Host.
        const res = await new Promise<{ status: number }>((resolve, reject) => {
          const body = method === "get" ? "" : "{}";
          const req = httpRequest({ host: "127.0.0.1", port, path: url, method: method.toUpperCase(), timeout: 15_000,
            headers: { "x-route-reach-probe": "1", "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), ...headersFor(path) } },
          (response) => { response.resume(); response.on("end", () => resolve({ status: response.statusCode ?? 0 })); });
          req.on("timeout", () => req.destroy(new Error("timed out")));
          req.on("error", reject);
          req.end(body);
        });
        const got = reached as string[] | null;
        const key = `${method.toUpperCase()} ${path}`;
        if (got === null) wrong.push(`${key}: answered ${res.status} before reaching any route`);
        else if (!got.includes(path)) wrong.push(`${key}: taken by the earlier route ${got.join(" | ")}`);
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  return wrong;
}

if (!PG_URL) {
  test("live route reachability (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  test("R1 every route of the live app is reached by a request for it", { timeout: 10 * 60_000 }, async () => {
    const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
    const scratch = await cloneProductionShapedDatabase(PG_URL, "reach");
    const local = new pg.Pool({ ...scratch.config, max: 8 });
    local.on("error", () => undefined);
    try {
      process.env.DATABASE_URL ||= "postgres://u:p@reach.invalid/none";
      // The staff portal answers only on the ops host; its requests are sent with that Host, as staff browsers send them.
      process.env.OPS_HOST = "ops.reach.invalid";
      // Sets STAFF_SECRET_KEY before the app reads it, and makes a signed-in staff owner: the portal's own guards run for real.
      const { makeStaff } = await import("../test-support/staff-portal-harness");
      const { pool } = await import("../db/index");
      (pool as any).connect = () => local.connect();
      (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
      const { default: app } = await import("../app");
      const member = `reach-member-${randomUUID().slice(0, 8)}`;
      await local.query(`INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)`, [member]);
      const staff = await makeStaff(local, `reach-${randomUUID().slice(0, 8)}`, { isOwner: true });
      const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;
      const total = METHODS.reduce((n, m) => n + enumerateMethod(stack, m).paths.length, 0);
      // 364 GETs and 431 writes on 2026-12-05. A floor, so a walk that stops seeing routers cannot pass by requesting nothing.
      assert.ok(total >= 790, `only ${total} routes found -- the walk stopped seeing routers`);
      const found = await unreachable(app, (path) => ({
        ...testAuthHeader(member),
        // As the portal page sends them: the ops Host, the portal's request header, and a staff session.
        ...(path.startsWith("/api/ops/") ? { host: "ops.reach.invalid", "x-chefsire-ops": "1", cookie: staff.cookie } : {}),
      }));
      const keyOf = (line: string) => line.slice(0, line.indexOf(": "));
      const unexpected = found.filter((line) => {
        const known = UNREACHED_BY_DESIGN[keyOf(line)];
        return !known || !line.endsWith(`answered ${known.status} before reaching any route`);
      });
      assert.deepEqual(unexpected, [], "a route a request for it never reaches: whatever answered instead is named");
      assert.deepEqual(Object.keys(UNREACHED_BY_DESIGN).filter((k) => !found.some((line) => keyOf(line) === k)), [], "UNREACHED_BY_DESIGN names a route that is now reached");
    } finally {
      await local.end();
      await scratch.drop();
    }
  });
}
