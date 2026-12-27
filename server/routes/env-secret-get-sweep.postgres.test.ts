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
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { testAuthHeader } from "../test-support/auth-test-env";
import { installEnvCanaries, KNOWN_SECRET_NAMES, publicByDesign, refuseOutbound, secretNamesInSource } from "../test-support/env-secret-canaries";
// Imported before the app: it records mount paths as routers register.
import { enumerateGets, hasPattern } from "../test-support/live-route-walk";

const PG_URL = process.env.CS_TEST_PG_URL;

// The canaries and the outbound refusal live in test-support/env-secret-canaries.ts, shared with param-get-sweep-member's P3. Both are
// installed here, before the app is imported below, so module-level reads see the canaries.
const KNOWN = KNOWN_SECRET_NAMES;
const canaries = installEnvCanaries();
const { canary: CANARY, scanned: SCANNED, piecesIn } = canaries;
const { outbound, setRoute, originalFetch } = refuseOutbound("env-secret sweep");
const TAG = randomUUID().replace(/-/g, "").slice(0, 10);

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
    setRoute(path);
    try {
      const res = await originalFetch(base() + path, { headers: as ? testAuthHeader(as) : {}, redirect: "manual", signal: AbortSignal.timeout(30_000) });
      const headers = [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n");
      return { status: res.status, text: await res.text(), headers };
    } catch (error) {
      return { status: 0, text: String(error), headers: "" };
    } finally {
      setRoute("(between requests)");
    }
  }

  // The two public-by-design carriers (maps-script's browser key, TikTok's client id in a tiktok.com redirect): test-support/env-secret-canaries.ts.
  const allowed = (route: string, name: string, r: { text: string; headers: string }) => publicByDesign(canaries, route, name, r);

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
