/**
 * No route the app serves is unreachable behind an earlier route of the same method.
 *
 * Express tries routes in registration order and stops at the first whose pattern matches. So `router.delete("/:id")` registered before
 * `router.delete("/clear-all")` makes the second unreachable: "clear-all" is taken as an id. That was live until the cross-member DELETE
 * sweep found it -- the notifications page's "Clear all" button had always answered 404 and cleared nothing. No test noticed, because a
 * test of the shadowed route is answered by the other one, which looks like a plain refusal.
 *
 * This walks the LIVE router (test-support/live-route-walk.ts, in registration order, which is Express's dispatch order) for each method,
 * and fails on any path an earlier path of the same method matches, using the path-to-regexp Express itself uses. A shadow that is
 * deliberate (the earlier handler calls next() for that URL) has to be named in DELIBERATE with why. No database: the app is loaded, not
 * served. Path overlap is all this sees; live-route-reachability.postgres.test.ts sends a request to every route, so a middleware that
 * answers first counts too.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import express from "express";
// Imported before the app: it records mount paths as routers register.
import { enumerateMethod, type Layer } from "../test-support/live-route-walk";

// Express 4's own matcher (path-to-regexp 0.1), so "matches" means what it means to the router.
const pathToRegexp = createRequire(import.meta.url)("path-to-regexp") as (path: string, keys: unknown[], options: Record<string, boolean>) => RegExp;
const METHODS = ["get", "post", "put", "patch", "delete"] as const;


/** Every [method, later path, earlier path that takes its requests]. A later path's own params become a literal segment. */
function shadows(stack: Layer[]) {
  const found: string[] = [];
  for (const method of METHODS) {
    const paths = enumerateMethod(stack, method).paths;
    for (let j = 0; j < paths.length; j += 1) {
      const url = paths[j].replace(/:[A-Za-z_][A-Za-z0-9_]*/g, "shadow-probe");
      for (let i = 0; i < j; i += 1) {
        if (pathToRegexp(paths[i], [], { end: true, strict: false, sensitive: false }).test(url)) {
          found.push(`${method.toUpperCase()} ${paths[j]} <- taken by the earlier ${paths[i]}`);
          break;
        }
      }
    }
  }
  return found;
}

// Shadows that are meant, each with why. Matched exactly.
const DELIBERATE: Record<string, string> = {};

test("H0 the check finds a literal route behind a parameter, a duplicate, and nested-router shadows, and passes the right order", () => {
  const app = express();
  const inner = express.Router();
  inner.delete("/:id", (_q, r) => { r.end(); });
  inner.delete("/clear-all", (_q, r) => { r.end(); });
  inner.get("/list", (_q, r) => { r.end(); });
  inner.get("/:id", (_q, r) => { r.end(); });
  inner.post("/same", (_q, r) => { r.end(); });
  inner.post("/same", (_q, r) => { r.end(); });
  app.use("/api/x", inner);
  const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;
  assert.deepEqual(shadows(stack).sort(), [
    "DELETE /api/x/clear-all <- taken by the earlier /api/x/:id",
    "POST /api/x/same <- taken by the earlier /api/x/same",
  ]);
});

test("H1 no route of the live app is unreachable behind an earlier route of the same method", async () => {
  process.env.DATABASE_URL ||= "postgres://u:p@route-shadowing.invalid/none";
  const { default: app } = await import("../app");
  const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;
  // A floor, so a walk that stops seeing routers cannot pass by finding nothing (364 GETs and 431 writes on 2026-12-05).
  const total = METHODS.reduce((n, m) => n + enumerateMethod(stack, m).paths.length, 0);
  assert.ok(total >= 790, `only ${total} routes found -- the walk stopped seeing routers`);
  const found = shadows(stack);
  assert.deepEqual(found.filter((s) => !DELIBERATE[s]), [], "a route that can never be reached: register the more specific path first");
  assert.deepEqual(Object.keys(DELIBERATE).filter((s) => !found.includes(s)), [], "DELIBERATE names a shadow that no longer exists");
});

