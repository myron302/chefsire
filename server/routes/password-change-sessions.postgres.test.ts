/**
 * Changing your password signs every other device out.
 *
 * Why this exists. A member who suspects someone else is in their account changes their password. Until this suite,
 * `POST /api/auth/change-password` wrote the new hash and left `users.auth_version` alone, so a token copied before the
 * change -- the other person's -- kept working for up to seven days, and the member had no way to end it short of
 * deactivating. Every other credential change in the app (email verification's reclamation, an authoritative Google link,
 * suspension, deactivation) already bumps the version; this was the one that did not.
 *
 * What each test proves:
 *  P1  a change ends every session issued before it (another device's cookie, and this device's own pre-change token),
 *      while the member who made it stays signed in on this device with a re-issued cookie.
 *  P2  afterwards the old password no longer signs in and the new one does.
 *  P3  a wrong current password changes nothing: same hash, same version, the other device still signed in.
 *  P4  a non-string or too-short new password is a 400 (a number used to reach bcrypt and come back 500) and changes nothing.
 *  P5  the write is a compare-and-swap on the hash the caller proved: if the stored hash changed after it was checked,
 *      nothing is written and no session ends.
 *  P6  ...and on the version of the token the request came with: a session ended between the check and the write (a
 *      suspension) is not bumped past, so no fresh token can be minted for it.
 *
 * Real HTTP, the real app, real SQL, on the production-shaped database (CS_TEST_PG_URL; skipped otherwise). The limiter
 * allows 5 change attempts and 10 sign-ins per 15 minutes per address: this suite makes 4 and 6, and asserts no 429.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import bcrypt from "bcryptjs";
import pg from "pg";

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("password change ends other sessions (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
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
  const scratch = await cloneProductionShapedDatabase(PG_URL, "xpwchange");
  const local = new pg.Pool({ ...scratch.config, max: 6 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@xpwchange.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const { replacePasswordEndingSessions } = await import("../lib/password-change");
  const { hashPassword } = await import("../lib/password-hash");
  const insert = makeInsert(local);

  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tag = randomUUID().slice(0, 8);
  const member = { email: `pwchange-${tag}@example.test`, username: `pwchange_${tag}`, password: "first-pw-12345", next: "second-pw-67890" };
  let userId = "";

  /** One browser: its own cookie jar, reduced to the one cookie this app uses. */
  function browser() {
    const jar = { auth: "" };
    async function call(method: string, path: string, body?: unknown) {
      const headers: Record<string, string> = {};
      if (jar.auth) headers.cookie = `auth_token=${jar.auth}`;
      if (body !== undefined) headers["content-type"] = "application/json";
      const res = await realFetch(base() + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
      for (const line of res.headers.getSetCookie()) {
        const [pair] = line.split(";");
        const eq = pair.indexOf("=");
        if (pair.slice(0, eq).trim() !== "auth_token") continue;
        const value = pair.slice(eq + 1).trim();
        jar.auth = /expires=Thu, 01 Jan 1970/i.test(line) || !value ? "" : value;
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
      signIn: (password: string) => call("POST", "/api/auth/login", { email: member.email, password }),
      whoAmI: async () => { const r = await call("GET", "/api/auth/me"); return r.status === 200 ? (r.json?.user?.id ?? null) : r.status; },
      change: (currentPassword: unknown, newPassword: unknown) => call("POST", "/api/auth/change-password", { currentPassword, newPassword }),
    };
  }
  /** A request carrying exactly this token as the cookie, as a device holding a copy of it would send. */
  async function meWithToken(token: string) {
    const res = await realFetch(`${base()}/api/auth/me`, { headers: { cookie: `auth_token=${token}` }, signal: AbortSignal.timeout(20_000) });
    await res.text();
    return res.status;
  }
  const account = async () => (await local.query(`SELECT password, auth_version FROM users WHERE id = $1`, [userId])).rows[0] as { password: string; auth_version: number };

  const here = browser();
  const elsewhere = browser();

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    userId = (await insert("users", {
      username: member.username, email: member.email, display_name: "Password Changer",
      password: await bcrypt.hash(member.password, 10), email_verified_at: new Date(), provider: "local",
    })).id as string;
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = realFetch;
    await local.end();
    await scratch.drop();
    assert.deepEqual(stray, [], "no request may leave the machine");
  });

  test("P3: a wrong current password changes nothing, and ends no session", async () => {
    assert.equal((await here.signIn(member.password)).status, 200);
    assert.equal((await elsewhere.signIn(member.password)).status, 200);
    assert.equal(await here.whoAmI(), userId);
    assert.equal(await elsewhere.whoAmI(), userId);
    const before = await account();

    const wrong = await here.change("not-my-password", member.next);
    assert.equal(wrong.status, 401, wrong.text);
    assert.deepEqual(await account(), before, "neither the hash nor the version moves on a refused change");
    assert.equal(await elsewhere.whoAmI(), userId, "a refused change signs nobody out");
  });

  test("P4: a non-string or too-short new password is a 400 and changes nothing", async () => {
    const before = await account();
    const numeric = await here.change(member.password, 12345678);
    assert.equal(numeric.status, 400, `a number is not a password (it used to reach bcrypt and answer 500): ${numeric.text}`);
    const short = await here.change(member.password, "abc");
    assert.equal(short.status, 400, short.text);
    assert.deepEqual(await account(), before);
    assert.equal(await elsewhere.whoAmI(), userId);
  });

  test("P1: a change ends every session issued before it, and keeps the member signed in on this device", async () => {
    const before = await account();
    const thisDeviceBefore = here.jar.auth;
    const otherDevice = elsewhere.jar.auth;
    // Two sign-ins in the same second mint identical tokens (same claims, same iat), so the devices are not told apart by token.
    assert.ok(thisDeviceBefore && otherDevice, "both devices are signed in");

    const changed = await here.change(member.password, member.next);
    assert.equal(changed.status, 200, changed.text);

    const after = await account();
    assert.equal(await bcrypt.compare(member.next, after.password), true, "the new password is stored");
    assert.equal(after.auth_version, before.auth_version + 1, "the change bumps the account's auth version");

    assert.equal(await elsewhere.whoAmI(), 401, "the other device is signed out by the change");
    assert.equal(await meWithToken(otherDevice), 401, "a copy of the other device's token is dead too");
    assert.equal(await meWithToken(thisDeviceBefore), 401, "this device's own pre-change token is dead: a copy of it is no use to anyone");

    assert.ok(here.jar.auth && here.jar.auth !== thisDeviceBefore, "the change re-issued this device's cookie");
    assert.equal(await here.whoAmI(), userId, "the member who changed the password is still signed in here");
  });

  test("P2: afterwards the old password does not sign in, and the new one does", async () => {
    const fresh = browser();
    assert.equal((await fresh.signIn(member.password)).status, 401, "the old password is refused");
    assert.equal(fresh.jar.auth, "");
    assert.equal((await fresh.signIn(member.next)).status, 200, "the new password signs in");
    assert.equal(await fresh.whoAmI(), userId);
    assert.equal(await here.whoAmI(), userId, "a new sign-in does not end the session that made the change");
  });

  test("P5: the write is a compare-and-swap on the hash that was checked", async () => {
    const before = await account();
    // The caller verified `before.password`; another change then lands first.
    const winner = await hashPassword("winner-pw-24680");
    await local.query(`UPDATE users SET password = $2 WHERE id = $1`, [userId, winner]);

    const lost = await replacePasswordEndingSessions(userId, before.password, before.auth_version, await hashPassword("loser-pw-13579"));
    assert.equal(lost, null, "a stale verified hash writes nothing");
    const after = await account();
    assert.equal(after.password, winner, "the change that won is kept");
    assert.equal(after.auth_version, before.auth_version, "and no session is ended by the one that lost");
    assert.equal(await here.whoAmI(), userId);

    const won = await replacePasswordEndingSessions(userId, winner, before.auth_version, await hashPassword("third-pw-11223"));
    assert.ok(won, "the current hash at the current version is accepted");
    assert.equal(won.id, userId);
    assert.equal(won.authVersion, before.auth_version + 1, "and the returned version is the bumped one, for the re-issued token");
  });

  test("P6: a session ended between the check and the write (a suspension) is not bumped past and handed a new token", async () => {
    const before = await account();
    // The request's session check passed at `before.auth_version`; then staff suspend the account, which bumps the version.
    await local.query(`UPDATE users SET auth_version = auth_version + 1 WHERE id = $1`, [userId]);

    const late = await replacePasswordEndingSessions(userId, before.password, before.auth_version, await hashPassword("after-suspension-pw"));
    assert.equal(late, null, "a write carrying an ended session's version writes nothing, so no token is minted for it");
    const after = await account();
    assert.equal(after.password, before.password, "the password is untouched");
    assert.equal(after.auth_version, before.auth_version + 1, "and the version is the suspension's, not bumped past it");
  });
}
