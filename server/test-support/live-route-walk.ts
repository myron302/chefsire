/**
 * The live Express router, walked: every GET path the app serves, every mount the walk cannot turn into a literal path, and every opaque
 * layer it cannot see into. Moved out of owner-path-500-sweep.postgres.test.ts unchanged (#1580) so the parameterised sweep uses the
 * same walk. IMPORT THIS BEFORE THE APP: it patches Router.prototype.use to record mount paths, and only registrations after the import
 * are recorded.
 */
import express from "express";
import { ASYNC_ORIGINAL } from "../lib/async-error-forwarding";

// --------------------------------------------------------------------------------------------------------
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

export type Layer = { route?: { path: unknown; methods: Record<string, boolean> }; handle?: { stack?: Layer[]; name?: string; length?: number }; __mount?: string | null; name?: string };

// Express 4 reads a STRING path as a pattern (path-to-regexp 0.1): `+ * ? ( ) [ ]` make it match URLs other than its own text, so such a
// path is not a URL the sweep can call (Codex, #1580). `:name` params are fine here: those paths are counted and left to the
// parameterised sweep, by design.
export const hasPattern = (p: string) => /[*?+()[\]]/.test(p);

function join(prefix: string, part: string) {
  const joined = `${prefix.replace(/\/$/, "")}/${part.replace(/^\//, "")}`;
  return joined.length > 1 ? joined.replace(/\/$/, "") : joined;
}

/**
 * Every GET path the router tree answers; every mount the walk could not resolve to a literal path; and every OPAQUE layer -- plain
 * middleware or a forwarding function, which the walk cannot see into and which could itself answer a GET (Codex, #1580). Nothing is
 * dropped: an opaque layer is listed as "<path> <original name>/<arity>" for the caller to classify.
 */
export function enumerateGets(stack: Layer[], prefix = ""): { gets: string[]; unresolved: string[]; opaque: string[] } {
  const { paths, unresolved, opaque } = enumerateMethod(stack, "get", prefix);
  return { gets: paths, unresolved, opaque };
}

/**
 * The same walk for any one HTTP method (lower case, as Express keys `route.methods`): every path that method is served on, plus the
 * same unresolved and opaque reports. `.all()` serves every method, so it counts for each. Used by the write-path sweep for post, put,
 * patch and delete; enumerateGets is this with "get".
 */
export function enumerateMethod(stack: Layer[], method: string, prefix = ""): { paths: string[]; unresolved: string[]; opaque: string[] } {
  const gets: string[] = [];
  const unresolved: string[] = [];
  const opaque: string[] = [];
  for (const layer of stack) {
    if (layer.route) {
      // `.all()` registers { _all: true }, and it serves GET too (Codex, #1580).
      if (!layer.route.methods[method] && !layer.route.methods._all) continue;
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const p of paths) {
        // A route's own trailing slash is kept: under Router({ strict: true }) "/x/" is NOT reachable as "/x", and without strict
        // routing "/x/" answers either way, so keeping it is always the URL the route serves (Codex, #1580).
        if (typeof p === "string" && !hasPattern(p)) gets.push(join(prefix, p) + (p.length > 1 && p.endsWith("/") ? "/" : ""));
        else unresolved.push(`${prefix} ${method.toUpperCase()} ${String(p)} (a pattern, not a URL)`);
      }
    } else if (layer.name === "mounted_app") {
      // `use(path, express())`: a whole sub-application. Its routes live on the sub-app's own router, which this walk does not open.
      // Reported rather than skipped, so one appearing cannot quietly take its routes out of the sweep.
      unresolved.push(`${prefix} sub-application mounted at ${String(layer.__mount)}`);
    } else if (layer.handle?.stack && Array.isArray(layer.handle.stack)) {
      if (typeof layer.__mount !== "string" || hasPattern(layer.__mount)) {
        unresolved.push(`${prefix} router mounted at a non-literal path ${String(layer.__mount)}`);
        continue;
      }
      const nested = enumerateMethod(layer.handle.stack, method, join(prefix, layer.__mount));
      gets.push(...nested.paths);
      unresolved.push(...nested.unresolved);
      opaque.push(...nested.opaque);
    } else {
      // The async-forwarding wrapper hides the handler's name; it keeps the original, so report that.
      const fn = ((layer.handle as Record<symbol, unknown> | undefined)?.[ASYNC_ORIGINAL] ?? layer.handle) as { name?: string; length?: number } | undefined;
      const where = typeof layer.__mount === "string" ? join(prefix, layer.__mount) : `${prefix} (non-literal mount)`;
      opaque.push(`${where || "/"} ${fn?.name || "<anonymous>"}/${fn?.length ?? "?"}`);
    }
  }
  return { paths: gets, unresolved, opaque };
}

const isParameterless = (p: string) => !p.includes(":") && !hasPattern(p);

