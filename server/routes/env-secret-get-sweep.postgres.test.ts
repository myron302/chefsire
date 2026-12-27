/**
 * No GET answer -- body or header, to a member or to anyone -- carries any part of a secret from the server's environment.
 *
 * Why this exists. Two public routes did, found one at a time by reading code:
 *   - `GET /api/meal-planner/ai/debug-status` answered the OpenAI key's first 7 characters (#1981, 2026-12-27);
 *   - `GET /api/google/maps-script` answered the server-side Maps key whole, and `/api/google/diagnostics` its length (#1991).
 * The lesson from #1980 was to widen a guard to the SHAPE once one instance is found, and let the guard list the rest. The shape here is
 * "a route that reads process.env and answers with it". So this suite sets every secret-named variable the server reads to a distinctive
 * canary BEFORE the app loads (module-level reads such as google.ts's GOOGLE_KEY see them), then calls every GET the app serves and scans
 * every answer for any 6-character piece of any canary.
 *
 * The list of variables is not written by hand: E0 reads it from `server/` and `shared/` source (every `process.env.NAME` whose name says
 * key, secret, token or password), so a new secret is covered the day its first reader is written.
 *
 * Nothing leaves the machine. Every outbound HTTP(S) request, raw socket (net/tls connect) and global fetch to a host other than this test's own server is refused
 * before it is sent (the canaries are fake, but a GET that calls Google, Square or OpenAI with them should not do so from CI). E2 logs
 * which routes tried, for information only.
 *
 * Two carriers are allowed, each for one public-by-design value (see `allowed` below): `/api/google/maps-script` exists to give the
 * browser GOOGLE_MAPS_BROWSER_KEY, and E1 requires it to (the positive control: the canaries really reached the app, and the scan really
 * finds them); and TikTok's OAuth client id may appear in the Location header that sends the browser to tiktok.com.
 *
 *   E0 the canary list holds the known secrets and every secret-named variable `server/` reads;
 *   E1 maps-script answers exactly the browser canary (the control);
 *   E2 no GET answer, body or header, as a member or anonymously, carries a 6-character piece of any canary, except those two.
 *
 * Real HTTP, the real app, real SQL on a production-shaped clone (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { testAuthHeader, TEST_JWT_SECRET } from "../test-support/auth-test-env";
// Imported before the app: it records mount paths as routers register.
import { enumerateGets, hasPattern } from "../test-support/live-route-walk";

const PG_URL = process.env.CS_TEST_PG_URL;
const ROOT = join(import.meta.dirname, "..", "..");

/**
 * Every variable read in shipped `server/` and `shared/` source whose name marks it as a secret. Three read shapes: `process.env.NAME` /
 * `process.env["NAME"]`; an alias `env.NAME` (jwt-config.ts reads SESSION_SECRET so); and a helper given the name, `somethingEnv("NAME")`
 * (square.ts reads SQUARE_WEBHOOK_SIGNATURE_KEY so). A fresh agent found the last two missed by the first shape alone (#1992).
 */
function secretNamesInSource(): string[] {
  const names = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules" || entry === "test-support") continue;
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!/\.(ts|tsx|mjs|js)$/.test(entry) || /\.test\.|\.spec\./.test(entry)) continue;
      const text = readFileSync(path, "utf8");
      for (const m of text.matchAll(/process\.env(?:\.|\[["'])([A-Z][A-Z0-9_]*)/g)) names.add(m[1]);
      for (const m of text.matchAll(/\benv(?:\.|\[["'])([A-Z][A-Z0-9_]*)/g)) names.add(m[1]);
      for (const m of text.matchAll(/\b\w*[Ee]nv\(\s*["']([A-Z][A-Z0-9_]*)["']/g)) names.add(m[1]);
      // A computed read, `process.env[SOME_CONST]` (secret-box.ts names its keys so): every all-caps string literal in that file counts,
      // since the constant's value is the name (Greptile, #1992). Over-collecting only gives an unread variable a canary.
      if (/process\.env\[\s*[A-Za-z_]/.test(text)) for (const m of text.matchAll(/["']([A-Z][A-Z0-9_]{3,})["']/g)) names.add(m[1]);
    }
  };
  walk(join(ROOT, "server"));
  walk(join(ROOT, "shared"));
  return [...names].filter((n) => /(KEY|SECRET|TOKEN|PASS(WORD)?)(_|$)/.test(n)).sort();
}

// Read for E0 (a variable named here but no longer read is harmless; one read but missing here is the failure).
const KNOWN = ["OPENAI_API_KEY", "GOOGLE_MAPS_API_KEY", "GOOGLE_MAPS_BROWSER_KEY", "SQUARE_ACCESS_TOKEN", "SQUARE_APPLICATION_SECRET",
  "R2_SECRET_ACCESS_KEY", "MAIL_PASS", "STAFF_SECRET_KEY", "GOOGLE_CLIENT_SECRET", "JWT_SECRET", "SESSION_SECRET",
  "SQUARE_WEBHOOK_SIGNATURE_KEY"];
const NAMES = [...new Set([...secretNamesInSource(), ...KNOWN])].sort();

// Each canary is 28 random characters of its own (upper, lower, digits), so no 6-character window is likely shared between two variables, or with
// anything else an answer is likely to hold. What this misses is a route that transforms the value (a hash, a length).
const TAG = randomUUID().replace(/-/g, "").slice(0, 10);
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const randomCanary = () => Array.from(randomBytes(28), (b) => ALPHABET[b % ALPHABET.length]).join("");
const CANARY: Record<string, string> = {};
for (const name of NAMES) CANARY[name] = randomCanary();
// The token signer keeps its value: auth-test-env has already resolved it, and the test's own tokens must verify. It is scanned for under
// the value the server REALLY signs with (getJwtConfig().secret), not process.env.JWT_SECRET, which CI leaves unset so the server runs on
// the development fallback (a fresh agent's mutation answering the signer passed when only the variable was scanned, #1992).
const SCANNED: Record<string, string> = { ...CANARY };
SCANNED.JWT_SECRET = TEST_JWT_SECRET;
delete CANARY.JWT_SECRET;
for (const [name, value] of Object.entries(CANARY)) process.env[name] = value;
// DATABASE_URL is not secret-named but carries the database password. The app's pool is redirected to the scratch clone below, so the
// variable itself can hold a canary password on a host that does not resolve.
const DB_PASSWORD = randomCanary();
SCANNED["DATABASE_URL (password)"] = DB_PASSWORD;
process.env.DATABASE_URL = `postgres://env_sweep:${DB_PASSWORD}@env-secret.invalid:5432/none`;

// Six characters: #1981's route answered SEVEN of the OpenAI key, and an 8-character window let that mutation pass (measured). Six random
// characters of a 57-letter alphabet is about 3e10 possibilities, so a chance match in an answer is not a practical worry.
const WINDOW = 6;
function piecesIn(text: string): string[] {
  const found = new Set<string>();
  for (const [name, value] of Object.entries(SCANNED)) {
    if (value.length < WINDOW) continue;
    for (let i = 0; i + WINDOW <= value.length; i++) if (text.includes(value.slice(i, i + WINDOW))) { found.add(name); break; }
    // The whole value base64- or base64url-encoded (a fresh agent's mutation, #1992). A piece of an encoded value is not looked for.
    const b64 = Buffer.from(value).toString("base64").replace(/=+$/, "");
    if (text.includes(b64) || text.includes(Buffer.from(value).toString("base64url"))) found.add(name);
  }
  return [...found].sort();
}

// Outbound refusal, installed before the app loads. Loopback only; everything else gets an error before a socket opens.
const outbound: string[] = [];
let currentRoute = "(boot)";
const isLoopback = (host: string | null | undefined) => !host || host === "127.0.0.1" || host === "localhost" || host === "::1";
function hostOf(args: unknown[]): string | null {
  const [first, second] = args as [unknown, unknown];
  // An options object after a URL overrides the URL's host (a fresh agent's case, #1992), so it is read first.
  const options = (second && typeof second === "object" && typeof second !== "function" ? second : first && typeof first === "object" && !(first instanceof URL) ? first : undefined) as { hostname?: string; host?: string } | undefined;
  const fromOptions = options?.hostname || options?.host?.split(":")[0];
  if (fromOptions) return fromOptions;
  if (typeof first === "string") { try { return new URL(first).hostname; } catch { return null; } }
  if (first instanceof URL) return first.hostname;
  return null;
}
for (const mod of [http, https] as const) {
  for (const method of ["request", "get"] as const) {
    const original = (mod as any)[method].bind(mod);
    (mod as any)[method] = (...args: unknown[]) => {
      const host = hostOf(args);
      if (isLoopback(host)) return original(...args);
      outbound.push(`${currentRoute} -> ${host}`);
      throw new Error(`env-secret sweep: outbound request to ${host} refused`);
    };
  }
}
// Raw sockets too (SMTP through nodemailer, for one). Patched at net.Socket.prototype.connect, which net.connect, tls.connect and pg's
// `new net.Socket().connect(port, host)` all go through: a fresh agent reached a non-loopback listener with a bare Socket when only
// net.connect was patched (#1992). pg only ever connects to 127.0.0.1 here.
const originalSocketConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
  const [first, second] = args;
  let host: string | null = null;
  if (Array.isArray(first)) host = first[0]?.host ?? null; // internal normalized form: [options, callback]
  else if (first && typeof first === "object") host = first.path ? null : (first.host ?? null);
  else if (typeof first === "number" || (typeof first === "string" && /^\d+$/.test(first))) host = typeof second === "string" ? second : null;
  if (isLoopback(host)) return (originalSocketConnect as any).apply(this, args);
  outbound.push(`${currentRoute} -> ${host} (socket)`);
  throw new Error(`env-secret sweep: outbound socket to ${host} refused`);
} as any;
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
  const host = (() => { try { return new URL(url).hostname; } catch { return null; } })();
  if (isLoopback(host)) return originalFetch(input, init);
  outbound.push(`${currentRoute} -> ${host}`);
  throw new TypeError(`env-secret sweep: outbound fetch to ${host} refused`);
}) as typeof fetch;

if (!PG_URL) {
  test("environment-secret GET sweep (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "env_secret");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));

  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { makeInsert } = await import("../test-support/fixture-insert");
  const insert = makeInsert(local);
  const member = `env-member-${TAG}`;

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    await insert("users", { id: member, username: member, email: `${member}@test.invalid`, display_name: `Display of ${member}` });
  });
  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  async function get(path: string, as: string | null) {
    currentRoute = path;
    try {
      const res = await originalFetch(base() + path, { headers: as ? testAuthHeader(as) : {}, redirect: "manual", signal: AbortSignal.timeout(30_000) });
      const headers = [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n");
      return { status: res.status, text: await res.text(), headers };
    } catch (error) {
      return { status: 0, text: String(error), headers: "" };
    } finally {
      currentRoute = "(between requests)";
    }
  }

  /*
   * Public by design, and nothing else. Each is a value the provider itself publishes to the browser:
   *   - maps-script exists to hand the browser GOOGLE_MAPS_BROWSER_KEY (E1 requires it to);
   *   - TikTok's TIKTOK_CLIENT_KEY is its OAuth client id. Passport puts it in the authorize URL it redirects the browser to (the start
   *     route, and the callback when it arrives without a code). It is allowed ONLY in a Location header that points at tiktok.com, and
   *     never in a body. The client SECRET has no such exception.
   */
  const TIKTOK_ROUTES = new Set(["/api/auth/tiktok", "/api/auth/tiktok/callback"]);
  function allowed(route: string, name: string, r: { text: string; headers: string }): boolean {
    if (route === "/api/google/maps-script" && name === "GOOGLE_MAPS_BROWSER_KEY") return true;
    if (TIKTOK_ROUTES.has(route) && name === "TIKTOK_CLIENT_KEY") {
      if (piecesIn(r.text).includes(name)) return false;
      const location = /^location: (.*)$/m.exec(r.headers)?.[1] ?? "";
      const host = (() => { try { return new URL(location).hostname; } catch { return ""; } })();
      const others = r.headers.split("\n").filter((line) => !line.startsWith("location: ")).join("\n");
      return /(^|\.)tiktok\.com$/.test(host) && !piecesIn(others).includes(name);
    }
    return false;
  }

  test("E0 every secret-named variable the server reads has a canary", () => {
    const read = secretNamesInSource();
    assert.ok(read.length >= 15, `only ${read.length} secret-named variables found in server/ and shared/: the scan is broken`);
    for (const name of KNOWN.filter((n) => n !== "JWT_SECRET")) {
      assert.ok(read.includes(name), `${name} is no longer read under server/ or shared/; update KNOWN`);
      assert.equal(process.env[name], CANARY[name], `${name} does not hold its canary`);
    }
    for (const name of read) assert.ok(name in SCANNED, `${name} is read but not scanned for`);
    // Discovery itself, on the read shapes that only an alias, a helper or a computed name reaches (Greptile, #1992).
    for (const name of ["SESSION_SECRET", "SQUARE_WEBHOOK_SIGNATURE_KEY", "SQUARE_OAUTH_TOKEN_ENCRYPTION_KEY", "SQUARE_OAUTH_TOKEN_ENCRYPTION_KEY_PREVIOUS"]) {
      assert.ok(read.includes(name), `${name} is not found by the source scan`);
    }
  });

  test("E1 maps-script answers exactly the browser key's canary (the control)", async () => {
    const r = await get("/api/google/maps-script", null);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.text, CANARY.GOOGLE_MAPS_BROWSER_KEY);
    assert.deepEqual(piecesIn(r.text), ["GOOGLE_MAPS_BROWSER_KEY"], "the scan does not find the one key this route serves");
  });

  test("E2 no GET answer carries any part of a secret, to a member or to anyone", { timeout: 20 * 60_000 }, async () => {
    const appStack = (app as unknown as { _router: { stack: any[] } })._router.stack;
    const gets = [...new Set(enumerateGets(appStack).gets.filter((p) => !hasPattern(p)))].sort();
    assert.ok(gets.length > 300, `the walk saw only ${gets.length} GET paths`);
    const leaks: string[] = [];
    let calls = 0;
    const unanswered: string[] = [];
    const statuses = { member: new Map<number, number>(), anonymous: new Map<number, number>() };
    for (const route of gets) {
      // A parameterised route is called with the member's id in every slot: enough to reach its handler; the point is what it answers.
      const url = route.replace(/:[A-Za-z_][A-Za-z0-9_]*\??/g, encodeURIComponent(member));
      for (const as of [member, null]) {
        const r = await get(url, as);
        calls += 1;
        if (r.status === 0) unanswered.push(`${route} as ${as ? "member" : "anonymous"}: ${r.text.slice(0, 120)}`);
        const tally = statuses[as ? "member" : "anonymous"];
        tally.set(r.status, (tally.get(r.status) ?? 0) + 1);
        const found = piecesIn(`${r.headers}\n${r.text}`).filter((name) => !allowed(route, name, r));
        for (const name of found) leaks.push(`${route} as ${as ? "member" : "anonymous"} (${r.status}): ${name}`);
      }
    }
    const count = (who: "member" | "anonymous", test: (status: number) => boolean) => [...statuses[who]].filter(([st]) => test(st)).reduce((n, [, c]) => n + c, 0);
    const shape = (who: "member" | "anonymous") => [...statuses[who]].sort((a, b) => a[0] - b[0]).map(([st, c]) => `${st}x${c}`).join(" ");
    console.log(`[env-secret E2] ${calls} calls over ${gets.length} GET paths; ${leaks.length} leaks; ${outbound.length} outbound attempts refused`);
    console.log(`[env-secret E2] member: ${shape("member")}; anonymous: ${shape("anonymous")}`);
    for (const line of [...new Set(outbound)].slice(0, 40)) console.log(`[env-secret E2] refused: ${line}`);
    // Not vacuous (a fresh agent made every member call 401 and the old "95% answered" floor still passed, #1992):
    //   - every call is answered: a stream or a slow answer that never completes would hide what it wrote;
    //   - the member really is signed in: measured 2026-12-27, 242 member 2xx and no member 401;
    //   - anonymous callers reach real handlers too (measured 93 2xx).
    assert.deepEqual(unanswered, [], "calls that never completed: their answers were not scanned");
    assert.ok(count("member", (st) => st >= 200 && st < 300) >= 200, `only ${count("member", (st) => st >= 200 && st < 300)} member calls answered 2xx: ${shape("member")}`);
    assert.ok(count("member", (st) => st === 401) <= 3, `member calls answered 401: the member is not signed in (${shape("member")})`);
    assert.ok(count("anonymous", (st) => st >= 200 && st < 300) >= 60, `only ${count("anonymous", (st) => st >= 200 && st < 300)} anonymous calls answered 2xx: ${shape("anonymous")}`);
    assert.deepEqual(leaks, []);
  });
}
