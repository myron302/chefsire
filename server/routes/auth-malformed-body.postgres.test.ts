/**
 * The public sign-in routes answer a malformed body with a 400, never a 500.
 *
 * Why this exists. `POST /api/auth/login`, `/auth/signup` and `/auth/resend-verification` are the most-called unauthenticated
 * routes in the app, and each checked its fields only for truthiness. A field sent as a number, an object or an array passed
 * that check and reached code that needs a string -- bcrypt, `.toLowerCase()`, `.trim()` -- which threw, and the route
 * answered 500 (login also logged it as "CRITICAL ERROR"). Nothing was granted or revealed, but a 500 tells the caller and
 * monitoring that the server broke when it was the request that was wrong, and an alert on login 500s would fire on any
 * script sending junk. `write-path-sweep` M1 covers an EMPTY body on every write; this covers wrong TYPES on these three.
 *
 * Each case: one field replaced by a non-string. Sign-in and signup must answer 400 and create nothing. Resend-verification
 * already answered its generic 200 without sending, which is fine, so there the property is only "no 5xx, nothing sent".
 *
 * Real HTTP, the real app, real SQL, on the production-shaped database (CS_TEST_PG_URL; skipped otherwise). The limiters
 * allow 10 sign-ins, 5 signups and a few verification sends per window per address; the suite stays under each and asserts
 * no 429.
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
  test("auth routes answer malformed bodies with 400 (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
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
  const scratch = await cloneProductionShapedDatabase(PG_URL, "xauthbody");
  const local = new pg.Pool({ ...scratch.config, max: 6 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@xauthbody.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { AuthService } = await import("../services/auth.service");
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const insert = makeInsert(local);
  const sent: string[] = [];
  (AuthService as any).sendVerificationEmail = async (email: string) => { sent.push(email); };

  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tag = randomUUID().slice(0, 8);
  const member = { email: `authbody-${tag}@example.test`, username: `authbody_${tag}`, password: "real-pw-12345" };

  async function post(path: string, body: unknown) {
    const res = await realFetch(base() + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
    const text = await res.text();
    assert.notEqual(res.status, 429, `the suite must stay under the limiter: ${path}`);
    return { status: res.status, text };
  }
  const userCount = async () => Number((await local.query(`SELECT count(*)::int AS n FROM users`)).rows[0].n);

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    await insert("users", { username: member.username, email: member.email, display_name: "Body", password: await bcrypt.hash(member.password, 10), email_verified_at: new Date(), provider: "local" });
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = realFetch;
    await local.end();
    await scratch.drop();
    assert.deepEqual(stray, [], "no request may leave the machine");
  });

  const junk: [string, unknown][] = [["a number", 12345678], ["an object", { a: "b" }], ["an array", ["x", "y"]]];

  test("L: sign-in with a non-string password or identifier is a 400", async () => {
    for (const [what, value] of junk) {
      const pw = await post("/api/auth/login", { email: member.email, password: value });
      assert.equal(pw.status, 400, `password as ${what}: ${pw.text}`);
    }
    const id = await post("/api/auth/login", { email: 12345678, password: member.password });
    assert.equal(id.status, 400, `identifier as a number: ${id.text}`);
    // The control: the same member, well-formed, signs in.
    assert.equal((await post("/api/auth/login", { email: member.email, password: member.password })).status, 200);
  });

  test("S: signup with a non-string email, username or name is a 400 and creates nothing", async () => {
    const before = await userCount();
    const good = { firstName: "A", lastName: "B", username: `fresh_${tag}`, email: `fresh-${tag}@example.test`, password: "pw-123456" };
    // Five cases: the signup limiter allows 5 per hour per address. lastName shares firstName's check.
    for (const [field, value] of [["email", 12345678], ["password", { a: 1 }], ["username", 12345678], ["firstName", ["x"]], ["selectedTitle", { a: 1 }]] as [string, unknown][]) {
      const r = await post("/api/auth/signup", { ...good, [field]: value });
      assert.equal(r.status, 400, `${field} as a non-string: ${r.text}`);
    }
    assert.equal(await userCount(), before, "no malformed signup created an account");
  });

  test("R: resend-verification with a non-string email is never a 5xx and sends nothing", async () => {
    // Corrected expectation, written before any fix: this route already answers a non-string email with its generic
    // "if that email exists" 200 and sends nothing. That is a fine answer, so the property here is "no 5xx, no send".
    for (const [what, value] of junk) {
      const r = await post("/api/auth/resend-verification", { email: value });
      assert.ok(r.status < 500, `email as ${what}: ${r.status} ${r.text}`);
    }
    assert.deepEqual(sent, [], "nothing was sent");
  });
}
