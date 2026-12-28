/**
 * Signing out ends the session that signs out, for every copy of its token -- and no other session.
 *
 * Why this exists. `POST /api/auth/logout` cleared the cookie and nothing else. ChefSire's tokens are signed and live seven days, so a copy
 * of a signed-out token (another browser, a proxy log, a shared machine) kept working until it expired: "sign out" did not end it. Every
 * token now carries a `jti`, signing out records it, and `checkSession` (HTTP, the socket, the auth routes) refuses a recorded one.
 *
 * What each test proves:
 *  L1  a sign-out ends a copy of that token at once, over HTTP, and records exactly one row; the member's other device stays signed in.
 *  L2  signing out again with the same (now dead) token is a 200 that writes nothing more and still ends nobody else.
 *  L3  a token sent as a Bearer header is ended too (the API accepts it, so sign-out must).
 *  L4  a token minted before `jti` existed cannot be named, so signing out with it ends every session of the account (its version is
 *      bumped), and the member can sign in again; a sign-out with a token whose version is already stale bumps nothing.
 *  L5  a token that does not verify (forged, expired) writes nothing and ends nobody, and the answer is still a 200 that clears the cookie.
 *  L6  a `jti` that is present but malformed is refused, not skipped (it must not opt a token out of the check).
 *  L7  before any sign-out has created the table, sessions still work (a missing table is "nothing revoked", never a 503), and the first
 *      sign-out creates it and is enforced.
 *  L8  a sign-out the database cannot record answers 503 (retryable) and KEEPS the cookie, so the browser's retry, from the same jar,
 *      ends the token; it never claims a 200.
 *  L9  a socket opened with the signed-out token is closed, and a new one is refused; a socket of the member's other session stays open.
 *  L10 rows for tokens that have expired anyway are purged by the next sign-out.
 *  L11 a socket handshake whose lookup answered just before the sign-out committed is refused, not admitted after the sweep.
 *  L12 a table dropped after this process created it is made again by the next sign-out (not a 503 until restart).
 *  L13 a row's expires_at is the token's own exp.
 *
 * Real HTTP, the real app, real SQL, on the production-shaped database (CS_TEST_PG_URL; skipped otherwise). The sign-in limiter allows
 * 10 per 15 minutes per address: this suite signs in 3 times (other sessions are minted by `issueAuthToken`, as sign-in mints them), and asserts no 429.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import pg from "pg";
import { Server as IoServer } from "socket.io";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("sign-out revokes the token (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const realFetch = globalThis.fetch;
  const stray: string[] = [];
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (/^http:\/\/127\.0\.0\.1:/.test(url)) return realFetch(input, init);
    stray.push(url);
    throw new Error(`a request left the machine: ${url}`);
  }) as typeof fetch;

  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "xlogout");
  const local = new pg.Pool({ ...scratch.config, max: 6 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@xlogout.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const { signAuthToken, getJwtSecret } = await import("../lib/jwt-config");
  const { resetAuthTokenRevocationsEnsuredForTests } = await import("../lib/auth-token-revocation");
  const { issueAuthToken, setSessionLookupForTests } = await import("../lib/auth-session");
  const { readSessionUserBounded } = await import("../lib/session-user-read");
  const { authenticateSocket, socketUserId } = await import("../realtime/socket-auth");
  const insert = makeInsert(local);

  let server: Server;
  let io: IoServer;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tag = randomUUID().slice(0, 8);
  const member = { email: `logout-${tag}@example.test`, username: `logout_${tag}`, password: "logout-pw-12345" };
  let userId = "";
  let signIns = 0;

  /** One browser: its own cookie jar, reduced to the one cookie this app uses. */
  function browser() {
    const jar = { auth: "", cleared: false };
    async function call(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
      const headers: Record<string, string> = { ...extraHeaders };
      if (jar.auth) headers.cookie = `auth_token=${jar.auth}`;
      if (body !== undefined) headers["content-type"] = "application/json";
      const res = await realFetch(base() + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
      jar.cleared = false;
      for (const line of res.headers.getSetCookie()) {
        const [pair] = line.split(";");
        const eq = pair.indexOf("=");
        if (pair.slice(0, eq).trim() !== "auth_token") continue;
        const value = pair.slice(eq + 1).trim();
        const expired = /expires=Thu, 01 Jan 1970/i.test(line) || !value;
        jar.auth = expired ? "" : value;
        jar.cleared = expired;
      }
      const text = await res.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      assert.notEqual(res.status, 429, `the suite must stay under the limiter: ${method} ${path}`);
      return { status: res.status, json, text };
    }
    return {
      jar,
      call,
      signIn: async () => {
        signIns += 1;
        const r = await call("POST", "/api/auth/login", { email: member.email, password: member.password });
        assert.equal(r.status, 200, r.text);
        assert.ok(jar.auth, "sign-in set a cookie");
        return r;
      },
      signOut: () => call("POST", "/api/auth/logout"),
      /** A session minted exactly as sign-in mints it (`issueAuthToken`), without spending the sign-in limiter. */
      adopt: async () => {
        jar.auth = issueAuthToken({ id: userId, email: member.email, username: member.username, authVersion: await version() });
      },
    };
  }
  /** A request carrying exactly this token, as a device holding a copy of it would send. */
  async function meWith(token: string, as: "cookie" | "bearer" = "cookie") {
    const headers = as === "cookie" ? { cookie: `auth_token=${token}` } : { authorization: `Bearer ${token}` };
    const res = await realFetch(`${base()}/api/auth/me`, { headers, signal: AbortSignal.timeout(20_000) });
    await res.text();
    return res.status;
  }
  async function logoutWith(headers: Record<string, string>) {
    const res = await realFetch(`${base()}/api/auth/logout`, { method: "POST", headers, signal: AbortSignal.timeout(20_000) });
    const text = await res.text();
    return { status: res.status, text, clears: res.headers.getSetCookie().some((l) => /^auth_token=;/.test(l) || /auth_token=.*expires=Thu, 01 Jan 1970/i.test(l)) };
  }
  const jtiOf = (token: string) => (jwt.decode(token) as { jti?: string }).jti;
  const version = async () => (await local.query(`SELECT auth_version FROM users WHERE id = $1`, [userId])).rows[0].auth_version as number;
  const tableExists = async () => (await local.query(`SELECT to_regclass('public.auth_token_revocations') AS t`)).rows[0].t !== null;
  const revocations = async () => (await tableExists()) ? (await local.query(`SELECT jti, user_id FROM auth_token_revocations ORDER BY revoked_at`)).rows as { jti: string; user_id: string }[] : [];

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    // The real middleware on a namespace of its own, attached to the app's own HTTP server, as the realtime layer attaches.
    io = new IoServer(server, { path: "/socket.io", cors: { origin: true, credentials: true } });
    const ns = io.of("/logout-test");
    ns.use(authenticateSocket);
    ns.on("connection", (socket) => socket.emit("whoami", { userId: socketUserId(socket) }));
    userId = (await insert("users", {
      username: member.username, email: member.email, display_name: "Signing Out",
      password: await bcrypt.hash(member.password, 10), email_verified_at: new Date(), provider: "local",
    })).id as string;
  });

  test.after(async () => {
    await io.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = realFetch;
    await local.end();
    await scratch.drop();
    assert.deepEqual(stray, [], "no request may leave the machine");
    assert.ok(signIns <= 10, `signed in ${signIns} times; the limiter allows 10`);
  });

  test("L7: before any sign-out, sessions work with no revocation table; the first sign-out creates it and is enforced", async () => {
    // A production-shaped database may or may not have the table (Drizzle declares it; production gets it at the first sign-out).
    // Remove it, so this is the state production is in on the first deploy.
    await local.query(`DROP TABLE IF EXISTS auth_token_revocations`);
    resetAuthTokenRevocationsEnsuredForTests();
    assert.equal(await tableExists(), false);

    const here = browser();
    await here.signIn();
    assert.ok(jtiOf(here.jar.auth), "a token minted now carries a jti");
    assert.equal(await meWith(here.jar.auth), 200, "a missing revocation table means nothing is revoked, not a 503");

    const copy = here.jar.auth;
    const out = await here.signOut();
    assert.equal(out.status, 200, out.text);
    assert.equal(await tableExists(), true, "the first sign-out created the table");
    assert.equal(await meWith(copy), 401, "and its revocation is enforced at once");
  });

  test("L1: signing out ends every copy of that token at once, and only that session", async () => {
    const here = browser();
    const elsewhere = browser();
    await here.signIn();
    await elsewhere.adopt();
    const copy = here.jar.auth;
    assert.notEqual(jtiOf(copy), jtiOf(elsewhere.jar.auth), "each sign-in is its own session");
    assert.equal(await meWith(copy), 200, "control: the copy works before sign-out");
    const before = await revocations();
    const versionBefore = await version();

    const out = await here.signOut();
    assert.equal(out.status, 200, out.text);
    assert.equal(here.jar.auth, "", "the cookie is cleared");
    assert.equal(await meWith(copy), 401, "a copy of the signed-out token no longer works");
    assert.equal(await meWith(copy, "bearer"), 401, "nor as a Bearer header");
    const after = await revocations();
    assert.equal(after.length, before.length + 1, "exactly one row");
    assert.deepEqual(after.at(-1), { jti: jtiOf(copy), user_id: userId });
    assert.equal(await version(), versionBefore, "a normal sign-out does not end the account's other sessions");
    assert.equal(await meWith(elsewhere.jar.auth), 200, "the other device stays signed in");
    await elsewhere.signOut();
  });

  test("L2: signing out again with the same token is a 200 that writes nothing and ends nobody else", async () => {
    const here = browser();
    const elsewhere = browser();
    await here.adopt();
    await elsewhere.adopt();
    const copy = here.jar.auth;
    assert.equal((await here.signOut()).status, 200);
    const rows = (await revocations()).length;
    const v = await version();

    const again = await logoutWith({ cookie: `auth_token=${copy}` });
    assert.equal(again.status, 200, again.text);
    assert.ok(again.clears, "the cookie is cleared again");
    assert.equal((await revocations()).length, rows, "no second row");
    assert.equal(await version(), v);
    assert.equal(await meWith(elsewhere.jar.auth), 200);
    await elsewhere.signOut();
  });

  test("L3: a token sent as a Bearer header is ended by signing out with it", async () => {
    const here = browser();
    await here.adopt();
    const token = here.jar.auth;
    const out = await logoutWith({ authorization: `Bearer ${token}` });
    assert.equal(out.status, 200, out.text);
    assert.equal(await meWith(token, "bearer"), 401);
    assert.equal(await meWith(token, "cookie"), 401);
  });

  test("L4: a token minted before jti existed ends every session of the account; a stale one bumps nothing", async () => {
    const elsewhere = browser();
    await elsewhere.adopt();
    const v = await version();
    const legacy = signAuthToken({ id: userId, email: member.email, username: member.username, av: v });
    assert.equal(jtiOf(legacy), undefined, "control: shaped like a pre-deploy token");
    assert.equal(await meWith(legacy), 200, "control: a pre-deploy token is still accepted until it expires");

    const out = await logoutWith({ cookie: `auth_token=${legacy}` });
    assert.equal(out.status, 200, out.text);
    assert.equal(await version(), v + 1, "the account's sessions were ended");
    assert.equal(await meWith(legacy), 401, "the copy is dead");
    assert.equal(await meWith(elsewhere.jar.auth), 401, "so is every other session, as a password change does");

    const stale = await logoutWith({ cookie: `auth_token=${legacy}` });
    assert.equal(stale.status, 200, stale.text);
    assert.equal(await version(), v + 1, "a token already ended bumps nothing (compare-and-swap on its own version)");

    const back = browser();
    await back.signIn();
    assert.equal(await meWith(back.jar.auth), 200, "the member can sign in again");
    await back.signOut();
  });

  test("L5: a token that does not verify writes nothing and ends nobody", async () => {
    const elsewhere = browser();
    await elsewhere.adopt();
    const rows = (await revocations()).length;
    const v = await version();
    const forged = jwt.sign({ id: userId, av: v, jti: randomUUID() }, "not-the-secret-not-the-secret-not-the-secret", { algorithm: "HS256", expiresIn: "1h" });
    const expired = jwt.sign({ id: userId, av: v, jti: randomUUID() }, getJwtSecret(), { algorithm: "HS256", expiresIn: -10 });

    for (const token of [forged, expired, "not-a-token"]) {
      const out = await logoutWith({ cookie: `auth_token=${token}` });
      assert.equal(out.status, 200, out.text);
      assert.ok(out.clears, "the cookie is still cleared");
    }
    const none = await logoutWith({});
    assert.equal(none.status, 200, "signing out with no session is idempotent");
    assert.equal((await revocations()).length, rows, "nothing recorded");
    assert.equal(await version(), v, "and no session ended");
    assert.equal(await meWith(elsewhere.jar.auth), 200);
    await elsewhere.signOut();
  });

  test("L6: a jti that is present but malformed is refused, not skipped", async () => {
    const v = await version();
    for (const jti of [12345, "", "x".repeat(65), { a: 1 }]) {
      const token = signAuthToken({ id: userId, av: v, jti: jti as never });
      assert.equal(await meWith(token), 401, `jti ${JSON.stringify(jti)}`);
    }
    assert.equal(await meWith(signAuthToken({ id: userId, av: v, jti: randomUUID() })), 200, "control: a well-formed unrevoked jti is accepted");
  });

  test("L8: a sign-out the database cannot record is a retryable 503 that keeps the cookie, so the browser's retry ends the token", async () => {
    const here = browser();
    await here.adopt();
    const copy = here.jar.auth;
    await local.query(`CREATE OR REPLACE FUNCTION logout_test_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused by test'; END $$`);
    await local.query(`CREATE TRIGGER logout_test_refuse BEFORE INSERT ON auth_token_revocations FOR EACH ROW EXECUTE FUNCTION logout_test_refuse()`);
    try {
      const out = await here.signOut();
      assert.equal(out.status, 503, `never a 200 that claims the copy was ended: ${out.text}`);
      assert.equal(here.jar.cleared, false, "the cookie is kept, so the retry can carry the token");
      assert.equal(here.jar.auth, copy);
      assert.equal(await meWith(copy), 200, "the copy was not ended, which is exactly what the 503 says");
    } finally {
      await local.query(`DROP TRIGGER logout_test_refuse ON auth_token_revocations`);
      await local.query(`DROP FUNCTION logout_test_refuse()`);
    }
    // The client keeps its sign-out intent on a 5xx and retries from the same cookie jar (session-controller.ts serverLogout).
    const retry = await here.signOut();
    assert.equal(retry.status, 200, retry.text);
    assert.equal(here.jar.auth, "", "now the cookie is cleared");
    assert.equal(await meWith(copy), 401, "and the retry ended the copy");
  });

  test("L9: a socket opened with the signed-out token is closed and cannot reopen; the other session's socket stays", async () => {
    const here = browser();
    const elsewhere = browser();
    await here.adopt();
    await elsewhere.adopt();
    const copy = here.jar.auth;

    const open = (token: string) => new Promise<{ ok: true; socket: ClientSocket } | { ok: false; message: string }>((resolve) => {
      const socket = connect(`${base()}/logout-test`, { path: "/socket.io", transports: ["websocket"], reconnection: false, forceNew: true, auth: { token } });
      socket.on("whoami", () => resolve({ ok: true, socket }));
      socket.on("connect_error", (e: Error) => { socket.close(); resolve({ ok: false, message: e.message }); });
      setTimeout(() => { socket.close(); resolve({ ok: false, message: "timeout" }); }, 5000).unref?.();
    });
    const mine = await open(copy);
    const theirs = await open(elsewhere.jar.auth);
    assert.ok(mine.ok && theirs.ok, "control: both sockets open");
    const mineSocket = (mine as { socket: ClientSocket }).socket;
    const theirsSocket = (theirs as { socket: ClientSocket }).socket;
    const closed = new Promise<string>((resolve) => mineSocket.on("disconnect", (reason) => resolve(reason)));

    assert.equal((await here.signOut()).status, 200);
    const reason = await Promise.race([closed, new Promise<string>((r) => setTimeout(() => r("still open"), 3000).unref?.())]);
    assert.notEqual(reason, "still open", "the signed-out token's socket was closed");
    assert.equal(theirsSocket.connected, true, "the other session's socket stays open");
    const reopen = await open(copy);
    assert.equal(reopen.ok, false, "a new socket with the copy is refused");
    theirsSocket.close();
    await elsewhere.signOut();
  });

  test("L10: rows for tokens that have expired anyway are purged by the next sign-out", async () => {
    const dead = randomUUID();
    await local.query(`INSERT INTO auth_token_revocations (jti, user_id, expires_at) VALUES ($1, $2, now() - interval '2 days')`, [dead, userId]);
    const here = browser();
    await here.adopt();
    assert.equal((await here.signOut()).status, 200);
    const left = await local.query(`SELECT 1 FROM auth_token_revocations WHERE jti = $1`, [dead]);
    assert.equal(left.rowCount, 0, "the expired row is gone");
    assert.ok((await revocations()).length > 0, "the live rows are kept");
  });

  test("L11: a socket handshake whose session lookup answered just before the sign-out committed is refused, not admitted", async () => {
    const here = browser();
    await here.adopt();
    const copy = here.jar.auth;
    // The real lookup, with only the DELIVERY of its answer held back: it reads the database before the sign-out, answers "valid",
    // and that answer reaches the handshake after the sign-out has committed and swept the live sockets.
    let looked!: () => void;
    const lookedUp = new Promise<void>((r) => { looked = r; });
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    setSessionLookupForTests(async (id: string, tokenId?: string) => {
      const answer = await readSessionUserBounded(id, 5_000, tokenId);
      if (tokenId === jtiOf(copy)) { looked(); await held; }
      return answer;
    });
    try {
      const result = new Promise<string>((resolve) => {
        const socket = connect(`${base()}/logout-test`, { path: "/socket.io", transports: ["websocket"], reconnection: false, forceNew: true, auth: { token: copy } });
        socket.on("whoami", () => setTimeout(() => { resolve(socket.connected ? "admitted and connected" : "admitted then closed"); socket.close(); }, 500));
        socket.on("connect_error", () => { socket.close(); resolve("refused"); });
        setTimeout(() => { socket.close(); resolve("timeout"); }, 8000).unref?.();
      });
      await lookedUp;
      setSessionLookupForTests(null); // the sign-out's own checks, and everything after, use the live lookup
      assert.equal((await logoutWith({ cookie: `auth_token=${copy}` })).status, 200);
      assert.equal(await meWith(copy), 401, "control: HTTP already refuses the copy");
      release();
      const outcome = await result;
      assert.notEqual(outcome, "admitted and connected", "the racing handshake must not keep a signed-out token connected");
      assert.notEqual(outcome, "timeout");
    } finally {
      setSessionLookupForTests(null);
      release();
    }
  });

  test("L12: a revocation table dropped after this process created it is made again by the next sign-out, which is enforced", async () => {
    const here = browser();
    await here.adopt();
    await local.query(`DROP TABLE auth_token_revocations`);
    assert.equal(await meWith(here.jar.auth), 200, "while it is missing, sessions still work (no 503)");
    const copy = here.jar.auth;
    const out = await here.signOut();
    assert.equal(out.status, 200, `the sign-out heals the table instead of answering 503 until a restart: ${out.text}`);
    assert.equal(await tableExists(), true);
    assert.equal(await meWith(copy), 401);
  });

  test("L13: a revocation is kept exactly until the token would have expired", async () => {
    const here = browser();
    await here.adopt();
    const { jti, exp } = jwt.decode(here.jar.auth) as { jti: string; exp: number };
    assert.equal((await here.signOut()).status, 200);
    const row = (await local.query(`SELECT extract(epoch FROM expires_at)::bigint AS e FROM auth_token_revocations WHERE jti = $1`, [jti])).rows[0];
    assert.equal(Number(row.e), exp, "expires_at is the token's own exp");
  });
}
