/**
 * "Forgot your password?" for members.
 *
 * Why this exists. Until this suite there was no way for a member who forgot their password to get back in: no route and no
 * link. Google sign-in still worked for Google members; everyone else was locked out unless someone edited production by hand.
 *
 * What each test proves:
 *  F1  a request answers the same status and words whether the address is unknown, unverified, verified or suspended; only a
 *      verified, active account is sent a reset link, an unverified one is sent the ordinary verification email instead, and a
 *      suspended or unknown one is sent nothing.
 *  F2  the emailed link shows a form under the server-page CSP; saving a new password ends EVERY session (both devices, and
 *      copies of their tokens), the old password stops working, the new one works, and the browser lands on /login?reset=done.
 *  F3  the link works once: replayed after use it is refused, on the form and on the save, and the password stays the first one.
 *  F4  a link dies when the account moves on: a normal password change, or a change of email address, refuses it.
 *  F5  expiry, a forged mac, a mac moved to another account, and a moved expiry are all refused (the token's own guards).
 *  F6  two saves of one link at once: exactly one wins; the stored hash is the winner's.
 *  F7  a link issued before a suspension does not work during it.
 *  F8  fields of the wrong type are a 400, never a 500, and change nothing.
 *  F9  an access token is not a reset link, and a reset link is not an access token.
 *  F10 no more than three emails per account per hour, however many requests arrive.
 *  F11 a Google-only account (no password) can set one through a link.
 *  F12 the save is a compare-and-swap on each fact the link was checked against, one at a time (F6 races them all at once,
 *      and any one condition is enough to stop that race, so F6 alone cannot show each is there).
 *  F13 a link for an account whose address is not authoritatively verified is refused, even if one somehow existed.
 *
 * Real HTTP, the real app, real SQL, on the production-shaped database (CS_TEST_PG_URL; skipped otherwise). Mail is captured
 * through `passwordResetMail`; nothing leaves the machine. Limiters: forgot-password shares the 5-per-15-minutes email budget
 * (this suite makes 5 such requests); a reset save allows 10 FAILED attempts (this suite makes 7). It asserts no 429.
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
  test("member password reset (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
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
  const scratch = await cloneProductionShapedDatabase(PG_URL, "xpwreset");
  const local = new pg.Pool({ ...scratch.config, max: 6 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@xpwreset.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const reset = await import("../lib/password-reset");
  const { issueAuthToken } = await import("../lib/auth-session");
  const insert = makeInsert(local);

  const resetLinks: { to: string; link: string }[] = [];
  const verifications: { userId: string; email: string }[] = [];
  reset.passwordResetMail.sendResetLink = async (to, link) => { resetLinks.push({ to, link }); };
  reset.passwordResetMail.sendVerification = async (userId, email) => { verifications.push({ userId, email }); return true; };

  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tag = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};
  const addr = (who: string) => `pwreset-${who}-${tag}@example.test`;
  const FIRST_PW = "first-pw-12345";

  async function call(method: string, path: string, body?: Record<string, unknown>, opts: { form?: boolean; cookie?: string } = {}) {
    const headers: Record<string, string> = {};
    if (opts.cookie) headers.cookie = `auth_token=${opts.cookie}`;
    let payload: string | undefined;
    if (body !== undefined) {
      if (opts.form) {
        headers["content-type"] = "application/x-www-form-urlencoded";
        payload = new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)])).toString();
      } else {
        headers["content-type"] = "application/json";
        payload = JSON.stringify(body);
      }
    }
    const res = await realFetch(base() + path, { method, headers, body: payload, redirect: "manual", signal: AbortSignal.timeout(20_000) });
    let cookie = "";
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      if (pair.startsWith("auth_token=")) cookie = pair.slice("auth_token=".length);
    }
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    assert.notEqual(res.status, 429, `the suite must stay under the limiter: ${method} ${path}`);
    return { status: res.status, text, json, cookie, headers: res.headers };
  }
  const signIn = (email: string, password: string) => call("POST", "/api/auth/login", { email, password });
  const me = async (cookie: string) => (await call("GET", "/api/auth/me", undefined, { cookie })).status;
  const forgot = async (email: unknown) => {
    const r = await call("POST", "/api/auth/forgot-password", { email });
    await reset.settlePasswordResetRequestsForTests();
    return r;
  };
  const tokenOf = (link: string) => new URL(link).searchParams.get("token")!;
  const save = (token: unknown, password: unknown) => call("POST", "/api/auth/reset-password", { token, password } as Record<string, unknown>, { form: true });
  const saveJson = (token: unknown, password: unknown) => call("POST", "/api/auth/reset-password", { token, password });
  const account = async (id: string) =>
    (await local.query(`SELECT password, auth_version, email FROM users WHERE id = $1`, [id])).rows[0] as { password: string | null; auth_version: number; email: string };
  const subject = async (id: string) => {
    const r = (await local.query(
      `SELECT id, email, password, auth_version AS "authVersion", email_verified_at AS "emailVerifiedAt", email_verified_via AS "emailVerifiedVia" FROM users WHERE id = $1`,
      [id],
    )).rows[0];
    return r;
  };
  const linkFor = async (id: string, now = Date.now()) => reset.issueResetToken(await subject(id), now);

  async function member(who: string, extra: Record<string, unknown> = {}) {
    ids[who] = (await insert("users", {
      username: `pwreset_${who}_${tag}`, email: addr(who), display_name: `Reset ${who}`,
      password: await bcrypt.hash(FIRST_PW, 10), email_verified_at: new Date(), email_verified_via: "email_link", provider: "local",
      ...extra,
    })).id as string;
    return ids[who];
  }

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    await member("main");
    await member("unverified", { email_verified_at: null, email_verified_via: null });
    await member("suspended");
    await local.query(`INSERT INTO account_status (user_id, status, reason) VALUES ($1, 'suspended', 'test')`, [ids.suspended]);
    for (const who of ["replay", "moved", "race", "late", "throttle", "other"]) await member(who);
    await member("google", { password: null, provider: "google", google_id: `g-${tag}`, email_verified_via: "google" });
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = realFetch;
    await local.end();
    await scratch.drop();
    assert.deepEqual(stray, [], "no request may leave the machine");
  });

  test("F1: the answer is the same for every address; only a verified, active account gets a link", async () => {
    const answers = [];
    for (const email of [`nobody-${tag}@example.test`, addr("unverified"), addr("suspended"), addr("main")]) answers.push(await forgot(email));
    for (const a of answers) {
      assert.equal(a.status, 200, a.text);
      assert.deepEqual(a.json, answers[0].json, "the words do not depend on the address");
    }
    assert.deepEqual(resetLinks.map((m) => m.to), [addr("main")], "one reset link, to the verified account only");
    assert.deepEqual(verifications, [{ userId: ids.unverified, email: addr("unverified") }], "the unverified account is sent the verification email instead");
    assert.match(resetLinks[0].link, /\/api\/auth\/reset-password\?token=/);
  });

  test("F2: saving through the link ends every session and the new password works", async () => {
    const deviceA = (await signIn(addr("main"), FIRST_PW)).cookie;
    const deviceB = (await signIn(addr("main"), FIRST_PW)).cookie;
    assert.ok(deviceA && deviceB);
    assert.equal(await me(deviceA), 200);
    const before = await account(ids.main);

    const token = tokenOf(resetLinks[0].link);
    const page = await call("GET", `/api/auth/reset-password?token=${encodeURIComponent(token)}`);
    assert.equal(page.status, 200, page.text);
    assert.match(page.text, /<form method="POST" action="\/api\/auth\/reset-password">/);
    assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    assert.equal(page.headers.get("referrer-policy"), "no-referrer", "the page's URL carries the token");
    assert.deepEqual(await account(ids.main), before, "showing the form changes nothing");

    const saved = await save(token, "second-pw-67890");
    assert.equal(saved.status, 303, saved.text);
    assert.equal(saved.headers.get("location"), "/login?reset=done");

    const after = await account(ids.main);
    assert.equal(after.auth_version, before.auth_version + 1, "every session issued before the reset ends");
    assert.equal(await me(deviceA), 401);
    assert.equal(await me(deviceB), 401);
    assert.equal((await signIn(addr("main"), FIRST_PW)).status, 401, "the forgotten password no longer works");
    const fresh = await signIn(addr("main"), "second-pw-67890");
    assert.equal(fresh.status, 200, fresh.text);
    assert.equal(await me(fresh.cookie), 200);
  });

  test("F3: a link works once", async () => {
    const token = await linkFor(ids.replay);
    assert.equal((await save(token, "replay-one-111")).status, 303);
    const hash = (await account(ids.replay)).password;
    const again = await save(token, "replay-two-222");
    assert.equal(again.status, 400, again.text);
    assert.match(again.text, /already been used, has expired/);
    assert.equal((await call("GET", `/api/auth/reset-password?token=${encodeURIComponent(token)}`)).status, 400, "nor does the form show again");
    assert.equal((await account(ids.replay)).password, hash, "the second save changed nothing");
    assert.equal(await bcrypt.compare("replay-one-111", hash!), true);
  });

  test("F4: a link dies when the password or the email address changes after it was sent", async () => {
    const afterChange = await linkFor(ids.moved);
    const session = (await signIn(addr("moved"), FIRST_PW)).cookie;
    const changed = await call("POST", "/api/auth/change-password", { currentPassword: FIRST_PW, newPassword: "changed-pw-333" }, { cookie: session });
    assert.equal(changed.status, 200, changed.text);
    assert.equal((await save(afterChange, "hijack-pw-444")).status, 400, "a link from before a password change is dead");

    const afterMove = await linkFor(ids.moved);
    await local.query(`UPDATE users SET email = $2 WHERE id = $1`, [ids.moved, `moved-elsewhere-${tag}@example.test`]);
    assert.equal(await reset.resolveResetToken(afterMove), null, "a link mailed to the old address does not reach the account at its new one");
    assert.equal((await save(afterMove, "hijack-pw-555")).status, 400);
    assert.equal(await bcrypt.compare("changed-pw-333", (await account(ids.moved)).password!), true, "the password is the member's own");
  });

  test("F5: expiry, a forged mac, a mac moved to another account, and a moved expiry are refused", async () => {
    const now = Date.now();
    const good = await linkFor(ids.other, now);
    assert.ok(await reset.resolveResetToken(good, now), "the control: a fresh link resolves");
    assert.equal(await reset.resolveResetToken(good, now + reset.RESET_LINK_TTL_MS + 1000), null, "after an hour it is refused");
    assert.equal(await reset.resolveResetToken(await linkFor(ids.other, now - reset.RESET_LINK_TTL_MS - 1000), now), null, "a link issued over an hour ago is refused");

    const [id, exp, mac] = good.split(".");
    const flipped = mac.slice(0, -1) + (mac.endsWith("A") ? "B" : "A");
    assert.equal(await reset.resolveResetToken(`${id}.${exp}.${flipped}`, now), null, "a changed mac is refused");
    assert.equal(await reset.resolveResetToken(`${ids.race}.${exp}.${mac}`, now), null, "another account's id under this mac is refused");
    assert.equal(await reset.resolveResetToken(`${id}.${Number(exp) + 86_400}.${mac}`, now), null, "a pushed-out expiry is refused");
    assert.equal(await reset.resolveResetToken(`${id}.${exp}.${mac}x`, now), null, "a longer mac is not even the right shape");
  });

  test("F6: two saves of one link at once: exactly one wins", async () => {
    const token = await linkFor(ids.race);
    const [a, b] = await Promise.all([save(token, "race-aaa-111"), save(token, "race-bbb-222")]);
    assert.deepEqual([a.status, b.status].sort(), [303, 400], `${a.status} ${b.status}`);
    const winner = a.status === 303 ? "race-aaa-111" : "race-bbb-222";
    const after = await account(ids.race);
    assert.equal(await bcrypt.compare(winner, after.password!), true, "the stored password is the winner's");
  });

  test("F7: a link issued before a suspension does not work during it", async () => {
    const token = await linkFor(ids.late);
    await local.query(`INSERT INTO account_status (user_id, status, reason) VALUES ($1, 'suspended', 'test')`, [ids.late]);
    const before = await account(ids.late);
    assert.equal((await save(token, "suspended-pw-666")).status, 400);
    assert.deepEqual(await account(ids.late), before);
    await local.query(`DELETE FROM account_status WHERE user_id = $1`, [ids.late]);
    assert.ok(await reset.resolveResetToken(token), "the control: once reinstated, the same link resolves again (it was the status, not the link)");
  });

  test("F8: fields of the wrong type are a 400, never a 500", async () => {
    const bad = await forgot({ $ne: "" });
    assert.equal(bad.status, 400, bad.text);
    const token = await linkFor(ids.other);
    const before = await account(ids.other);
    const arrayPassword = await saveJson(token, ["a-long-enough-pw"]);
    assert.equal(arrayPassword.status, 400, arrayPassword.text);
    const arrayToken = await saveJson([token], "a-long-enough-pw");
    assert.equal(arrayToken.status, 400, arrayToken.text);
    assert.deepEqual(await account(ids.other), before);
  });

  test("F9: an access token is not a reset link, and a reset link is not an access token", async () => {
    const before = await account(ids.other);
    const access = issueAuthToken({ id: ids.other, email: addr("other"), username: null, authVersion: before.auth_version } as any);
    assert.equal(await reset.resolveResetToken(access), null);
    assert.equal(await me(await linkFor(ids.other)), 401, "a reset link presented as a session cookie is refused");
    assert.deepEqual(await account(ids.other), before);
  });

  test("F10: at most three emails per account per hour", async () => {
    reset.resetPasswordResetThrottleForTests();
    const outcomes = [];
    const now = Date.now();
    for (let i = 0; i < 5; i++) outcomes.push(await reset.requestPasswordReset(addr("throttle"), "https://chefsire.test", now + i));
    assert.deepEqual(outcomes, ["reset_link_sent", "reset_link_sent", "reset_link_sent", "throttled", "throttled"]);
    assert.equal(await reset.requestPasswordReset(addr("throttle"), "https://chefsire.test", now + 61 * 60 * 1000), "reset_link_sent", "an hour later it is allowed again");
  });

  test("F11: a Google-only account (no password) can set one through a link", async () => {
    const token = await linkFor(ids.google);
    assert.equal((await save(token, "google-now-pw-777")).status, 303);
    assert.equal((await signIn(addr("google"), "google-now-pw-777")).status, 200);
  });

  test("F12: the save is a compare-and-swap on the version, the password, the address and its verification, each alone", async () => {
    const { hashPassword } = await import("../lib/password-hash");
    const newHash = await hashPassword("cas-new-pw-888");
    const cases: [string, string][] = [
      ["the auth version moved (a session-ending change)", `UPDATE users SET auth_version = auth_version + 1 WHERE id = $1`],
      ["the password moved without a version bump", `UPDATE users SET password = 'some-other-hash' WHERE id = $1`],
      ["the address moved", `UPDATE users SET email = 'cas-moved-' || id || '@example.test' WHERE id = $1`],
      ["the address lost its verification", `UPDATE users SET email_verified_via = NULL WHERE id = $1`],
    ];
    for (const [why, change] of cases) {
      const id = await member(`cas${cases.findIndex((c) => c[0] === why)}`);
      const checked = await reset.resolveResetToken(await linkFor(id));
      assert.ok(checked, `the control for "${why}": the link resolved`);
      await local.query(change, [id]);
      const before = await account(id);
      assert.equal(await reset.swapPasswordForResetSubject(checked!, newHash), null, `nothing is written once ${why}`);
      assert.deepEqual(await account(id), before, why);
    }
    const id = await member("cas-control");
    const checked = await reset.resolveResetToken(await linkFor(id));
    assert.ok(await reset.swapPasswordForResetSubject(checked!, newHash), "the control: nothing moved, so the write lands");
  });

  test("F13: a link for an account whose address is not authoritatively verified is refused", async () => {
    assert.equal(await reset.resolveResetToken(await linkFor(ids.unverified)), null);
    const legacy = await member("legacy", { email_verified_via: null });
    assert.equal(await reset.resolveResetToken(await linkFor(legacy)), null, "a timestamp with no provenance is not verification");
  });
}
