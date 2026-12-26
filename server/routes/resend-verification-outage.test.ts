/**
 * Token and mail failures are observable internally only. A public failure would identify eligible accounts.
 * Real Express + the real auth router + the real AuthService; only the leaves are replaced: the account lookup (`storage.findByEmail`), the token
 * table operations (deletion / insertion via the db module's chain) and the mailer.
 */
import "../test-support/accept-test-sessions";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import cookieParser from "cookie-parser";
import nodemailer from "nodemailer";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL ||= "postgres://app:secret@127.0.0.1:9/chefsire_unreachable_test";

// Install the SMTP double before the mailer constructs its transport. Both
// AuthService and the production mail template remain real; no network mail.
const outboundMail: Array<{ to: string; html: string }> = [];
const smtpFactory = mock.method(nodemailer, "createTransport", () => ({
  sendMail: async (message: { to: string; html: string }) => { outboundMail.push(message); },
}));

const { storage } = await import("../storage");
const { db } = await import("../db");
const { AuthService } = await import("../services/auth.service");
const { default: authRouter } = await import("./auth");
smtpFactory.mock.restore();

const SECRET = 'connect ECONNREFUSED ep-private-host.neon.tech:5432 role "neondb_owner" password authentication failed';
const unverified = { id: "u-1", email: "pending@example.test", emailVerifiedAt: null, emailVerifiedVia: null };
(storage as any).isUsernameTaken = async () => false;
(storage as any).findByEmail = async () => unverified;
const generic = { message: "Check your email. If verification is needed, look for a link in your inbox or spam folder." };

const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());
app.use("/api", authRouter);
const server = http.createServer(app);
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const realError = console.error;
console.error = () => {};
test.after(() => { console.error = realError; server.close(); server.closeAllConnections?.(); });

let ip = 1;
const resend = async (checkoutReturn?: string) => {
  const r = await fetch(`${base}/api/auth/resend-verification`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.9.${ip >> 8}.${ip++ & 255}` }, body: JSON.stringify({ email: "pending@example.test", checkoutReturn }) });
  const text = await r.text();
  let json: any; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, text, json, retryAfter: r.headers.get("retry-after") };
};
const chain = (rejectWith?: unknown): any => new Proxy(function () {}, {
  get: (_t, p) => (p === "then" ? (res: any, rej: any) => (rejectWith ? rej(rejectWith) : res([])) : () => chain(rejectWith)),
  apply: () => chain(rejectWith),
});
const restore = { del: (db as any).delete, ins: (db as any).insert, send: (AuthService as any).sendVerificationEmail };
test.afterEach(() => { Object.assign(db as any, { delete: restore.del, insert: restore.ins }); (AuthService as any).sendVerificationEmail = restore.send; });
const sent: string[] = [];
const mailerOk = async (email: string, token: string) => { sent.push(`${email}:${token.length}`); };
const outage = (code = "ECONNREFUSED") => Object.assign(new Error(SECRET), { code });

function assertClean(text: string) {
  for (const s of ["ECONNREFUSED", "neon.tech", "neondb_owner", "password authentication", "5432", "secret@"]) assert.ok(!text.includes(s), `leaked ${s}: ${text}`);
}

test("healthy: token deleted, token inserted, e-mail sent -> 200", async () => {
  (db as any).delete = () => chain();
  (db as any).insert = () => chain();
  (AuthService as any).sendVerificationEmail = mailerOk;
  const r = await resend();
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json, generic);
  assert.equal(sent.length, 1);
});

// Older links are deleted only AFTER the new one is stored and delivered (verification-link-recovery.postgres.test.ts), so an outage
// on that delete comes after the mail went out. It used to come first, and this test asserted that no mail went out; that
// expectation followed the old order, which destroyed the member's existing link whenever the insert or the send then failed.
test("database outage while RETIRING older links, after the new one was delivered, stays private", async () => {
  sent.length = 0;
  (db as any).delete = () => chain(outage());
  (db as any).insert = () => chain();
  (AuthService as any).sendVerificationEmail = mailerOk;
  const r = await resend();
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json, generic);
  assert.equal(r.retryAfter, null);
  assertClean(r.text);
  assert.equal(sent.length, 1, "the new link was stored before the delete, so its e-mail goes out");
});

test("database outage while INSERTING stays private", async () => {
  sent.length = 0;
  (db as any).delete = () => chain();
  (db as any).insert = () => chain(outage("ETIMEDOUT"));
  (AuthService as any).sendVerificationEmail = mailerOk;
  const r = await resend();
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json, generic);
  assertClean(r.text);
  assert.deepEqual(sent, []);
});

test("every connectivity signature stays private", async () => {
  for (const e of [new Error("Connection terminated unexpectedly"), new Error("timeout exceeded when trying to connect"), outage("57P01"), outage("08006")]) {
    (db as any).delete = () => chain(e);
    (AuthService as any).sendVerificationEmail = mailerOk;
    const r = await resend();
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json, generic);
  }
});

test("ordinary e-mail DELIVERY failure stays private", async () => {
  (db as any).delete = () => chain();
  (db as any).insert = () => chain();
  for (const err of [new Error("SMTP 550 mailbox unavailable"), Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:587"), { code: "ECONNREFUSED" })]) {
    (AuthService as any).sendVerificationEmail = async () => { throw err; };
    const r = await resend();
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json, generic);
    assert.equal(r.retryAfter, null);
  }
});

test("a non-connectivity database error stays private", async () => {
  (AuthService as any).sendVerificationEmail = mailerOk;
  for (const code of ["23505", "42P01"]) {
    (db as any).delete = () => chain();
    (db as any).insert = () => chain(Object.assign(new Error(`relation "email_verification_tokens" violates ${code}`), { code }));
    const r = await resend();
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json, generic);
    assert.ok(!r.text.includes("email_verification_tokens"));
  }
});

// ---- the service contract and its other callers --------------------------------------------------------------------------------------------
test("service contract: structured cause, sanitized message for database failures, original message kept for delivery failures; never throws", async () => {
  (AuthService as any).sendVerificationEmail = mailerOk;
  // The database is first needed to STORE the new token (it used to be the delete of the old ones, which now comes last).
  (db as any).delete = () => chain();
  (db as any).insert = () => chain(outage());
  const dbDown: any = await AuthService.createAndSendVerification("u-1", "a@example.test");
  assert.equal(dbDown.success, false);
  assert.equal(dbDown.cause, "database_unavailable");
  assertClean(JSON.stringify(dbDown));

  // An outage while retiring older links, after the new one was delivered, is still a success: that link works.
  (db as any).insert = () => chain();
  (db as any).delete = () => chain(outage());
  assert.deepEqual(await AuthService.createAndSendVerification("u-1", "a@example.test"), { success: true });

  (db as any).delete = () => chain();
  (db as any).insert = () => chain();
  (AuthService as any).sendVerificationEmail = async () => { throw new Error("SMTP 550 mailbox unavailable"); };
  const mailFail: any = await AuthService.createAndSendVerification("u-1", "a@example.test");
  assert.deepEqual({ success: mailFail.success, cause: mailFail.cause, error: mailFail.error }, { success: false, cause: "email_delivery", error: "SMTP 550 mailbox unavailable" });

  (db as any).insert = () => chain(Object.assign(new Error("boom"), { code: "23505" }));
  const other: any = await AuthService.createAndSendVerification("u-1", "a@example.test");
  assert.equal(other.cause, "unknown");

  (db as any).insert = () => chain();
  (AuthService as any).sendVerificationEmail = mailerOk;
  assert.deepEqual(await AuthService.createAndSendVerification("u-1", "a@example.test"), { success: true });
});

test("signup keeps token storage failures private", async () => {
  const originalFind = (storage as any).findByEmail;
  const originalCreate = (storage as any).createUser;
  (storage as any).findByEmail = async () => undefined;
  (storage as any).createUser = async (u: any) => ({ id: "u-new", email: u.email });
  (db as any).delete = () => chain(outage());
  (AuthService as any).sendVerificationEmail = mailerOk;
  try {
    const r = await fetch(`${base}/api/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "10.77.0.1" },
      body: JSON.stringify({ firstName: "A", lastName: "B", username: "newbie", email: "new@example.test", password: "correct-horse-1" }),
    });
    const text = await r.text();
    assert.equal(r.status, 200, text);
    assert.deepEqual(JSON.parse(text), generic);
    assertClean(text);
  } finally {
    (storage as any).findByEmail = originalFind;
    (storage as any).createUser = originalCreate;
  }
});

test("signup and resend mail the exact checkout link, or a token-only link without a valid return", async (t) => {
  const next = "/checkout?productId=product-id&quantity=2";
  const unrelated = next + "&note=private";
  (db as any).delete = () => chain();
  (db as any).insert = () => chain();
  t.mock.method(storage, "findByEmail", async (email: string) => email === unverified.email ? unverified as any : undefined);
  t.mock.method(storage, "createUser", async (user) => ({ id: "u-new", email: user.email } as any));

  for (const [index, checkoutReturn] of [next, unrelated, undefined].entries()) {
    outboundMail.length = 0;
    const signupEmail = `new${index}@example.test`;
    const form = new FormData();
    for (const [key, value] of Object.entries({
      firstName: "A", lastName: "B", username: "newbie", email: signupEmail, password: "correct-horse-1",
    })) form.append(key, value);
    if (checkoutReturn !== undefined) form.append("checkoutReturn", checkoutReturn);

    const signup = await fetch(`${base}/api/auth/signup`, {
      method: "POST",
      headers: { "x-forwarded-for": `10.77.3.${index + 1}` },
      body: form,
    });
    assert.equal(signup.status, 200, await signup.text());
    assert.equal((await resend(checkoutReturn)).status, 200);
    assert.deepEqual(outboundMail.map(({ to }) => to), [signupEmail, unverified.email]);
    for (const { html } of outboundMail) {
      const href = html.match(/href="([^"]+)"[^>]*>\s*Verify Email/)?.[1];
      assert.ok(href, "outbound message has a verification link");
      const link = new URL(href.replaceAll("&amp;", "&"));
      assert.equal(link.pathname, "/api/auth/verify-email");
      assert.match(link.searchParams.get("token") ?? "", /^[0-9a-f]{64}$/);
      assert.deepEqual([...link.searchParams.keys()], index === 0 ? ["token", "next"] : ["token"]);
      assert.equal(link.searchParams.get("next"), index === 0 ? next : null);
    }
  }
});

test("verification return survives the real password form and successful POST, without cookies or tab storage", async (t) => {
  const next = "/checkout?productId=product-id&quantity=2";
  const token = "a".repeat(64);
  const verify = t.mock.method(AuthService, "verifyEmailToken", async () => ({ success: true }));
  const path = `${base}/api/auth/verify-email`;
  const sampleIp = "10.77.0.12";
  const entry = await fetch(`${path}?${new URLSearchParams({ token, next })}`, { headers: { "x-forwarded-for": sampleIp } });
  assert.equal(entry.status, 200);
  assert.match(await entry.text(), /name="next" value="\/checkout\?productId=product-id&amp;quantity=2"/);
  assert.equal(verify.mock.callCount(), 0, "the GET must not redeem the token");

  const post = (next: string, password: string, ip: string) => fetch(path, {
    method: "POST", redirect: "manual",
    headers: { "x-forwarded-for": ip },
    body: new URLSearchParams({ token, password, next }),
  });
  const failedPassword = await post(next, "short", sampleIp);
  assert.equal(failedPassword.status, 400);
  assert.match(await failedPassword.text(), /name="next" value="\/checkout\?productId=product-id&amp;quantity=2"/);
  const completed = await post(next, "correct-horse-1", sampleIp);
  assert.equal(completed.status, 303);
  const location = new URL(completed.headers.get("location")!, base);
  assert.equal(location.pathname, "/verify/success");
  assert.deepEqual([...location.searchParams], [["next", next]]);
  assert.equal(verify.mock.callCount(), 1);
  for (const [i, destination] of ["", "/feed", "/checkout?productId=product-id&quantity=101", "/checkout?productId=product-id&quantity=2&quantity=3"].entries()) {
    const result = await post(destination, "correct-horse-1", `10.77.1.${i + 1}`);
    assert.equal(result.status, 303);
    assert.equal(result.headers.get("location"), "/verify/success");
  }
});
