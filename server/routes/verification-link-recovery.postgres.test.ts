/**
 * Asking for another verification email must never cost the member the link they already have.
 *
 * GPT's offline evidence (#1536, 2026-12-21 04:36 ET, CHE-6) showed the prior unexpired link lost when a resend failed:
 * `createVerificationToken` deleted EVERY token of the account and only then inserted the new one, with no transaction, and the
 * send came after both. So a failed insert left no link at all, and a failed send left only a link nobody had received. Now the
 * new token is stored first, sent, and only once it has been delivered are the account's OLDER tokens retired.
 * GPT's 2026-12-21 15:38 ET evidence: the token-bearing `/api/auth/verify-email` answers did not all carry the shared
 * `setServerPageHeaders` protections that password recovery uses. Now every answer does, a limiter's 429 included.
 *
 *  R1  a send that fails leaves the earlier link working, and leaves no extra token behind;
 *  R2  an insert that fails leaves the earlier link working;
 *  R3  a resend that succeeds retires the earlier link (only the newest link sent works, as before), and the new one works once;
 *  R4  two resends at once both succeed, at least one of the two delivered links works, and the link from before both is gone;
 *  R5  if retiring the older links fails after the new one was delivered, the answer is still success and the new link works;
 *  R6  every answer of GET and POST /api/auth/verify-email (the form, each error, and the limiter's 429) carries the server-page
 *      headers, and the public resend answer stays the same generic 200 whatever happened inside;
 *  R8  a resend retires only the asking account's links: another member's earlier link survives;
 *  R9  a link lives 30 minutes, production's measured life (GPT, #1536, 2026-12-25 17:36 ET), on the schema as drizzle-kit pushes it;
 *  R7  the real form, under those headers, in Chromium at 320, 390 and 1280 px: nothing overflows sideways, the field and button
 *      are on screen, the page runs no script and is not blocked by its own policy, and submitting it verifies the account.
 *
 * Real HTTP, the real app, real SQL on the production-shaped database (CS_TEST_PG_URL; skipped otherwise). Mail is captured by
 * replacing `AuthService.sendVerificationEmail`; nothing leaves the machine.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("verification link recovery (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "xverifyrecover");
  const local = new pg.Pool({ ...scratch.config, max: 6 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@xverifyrecover.invalid/none";
  const { pool, db } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { AuthService } = await import("../services/auth.service");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const insert = makeInsert(local);

  // Captured mail: each delivered link's raw token, by address. A send can be made to fail.
  const delivered: { to: string; token: string }[] = [];
  let failSend: Error | null = null;
  let sendAttempts = 0;
  // When set, each send waits until `need` sends have arrived, so racing resends really overlap: every token is stored before
  // any of them is delivered and retires the others.
  let barrier: { need: number; arrived: number; release: () => void; all: Promise<void> } | null = null;
  const holdSends = (need: number) => {
    let release!: () => void;
    const all = new Promise<void>((r) => { release = r; });
    barrier = { need, arrived: 0, release, all };
  };
  (AuthService as any).sendVerificationEmail = async (to: string, token: string) => {
    sendAttempts++;
    if (barrier) {
      const b = barrier;
      if (++b.arrived >= b.need) b.release();
      await b.all;
    }
    if (failSend) throw failSend;
    delivered.push({ to, token });
  };
  const realError = console.error;
  console.error = () => {};

  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tag = randomUUID().slice(0, 8);

  async function call(method: string, path: string, body?: Record<string, string>) {
    const headers: Record<string, string> = {};
    let payload: string | undefined;
    if (body) {
      headers["content-type"] = "application/x-www-form-urlencoded";
      payload = new URLSearchParams(body).toString();
    }
    const res = await fetch(base() + path, { method, headers, body: payload, redirect: "manual", signal: AbortSignal.timeout(20_000) });
    return { status: res.status, text: await res.text(), headers: res.headers };
  }
  const resend = async (email: string) => {
    const r = await fetch(base() + "/api/auth/resend-verification", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }), signal: AbortSignal.timeout(20_000),
    });
    return { status: r.status, json: await r.json() };
  };
  const GENERIC = { message: "Check your email. If verification is needed, look for a link in your inbox or spam folder." };
  /** The token of the newest delivered link to `to`. */
  const lastLink = (to: string) => [...delivered].reverse().find((d) => d.to === to)!.token;
  const tokenRows = async (userId: string) => Number((await local.query(`SELECT count(*) FROM email_verification_tokens WHERE user_id = $1`, [userId])).rows[0].count);
  /**
   * Whether a link could still be redeemed: its row exists, unconsumed and unexpired. Read from the table, because the GET form
   * deliberately checks nothing but the token's shape (it never consumes or looks up a token), so it cannot tell a dead link.
   */
  const live = async (token: string) => (await local.query(
    `SELECT 1 FROM email_verification_tokens WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > now()`, [AuthService.hashToken(token)],
  )).rowCount === 1;
  /** Redeems a link, which consumes it. 303 means the account was verified. */
  const redeem = (token: string, password = "chosen-pw-123") => call("POST", "/api/auth/verify-email", { token, password });
  const verified = async (userId: string) => (await local.query(`SELECT email_verified_at FROM users WHERE id = $1`, [userId])).rows[0].email_verified_at !== null;

  async function pending(who: string) {
    const email = `recover-${who}-${tag}@example.test`;
    const id = (await insert("users", {
      username: `recover_${who}_${tag}`, email, display_name: `Recover ${who}`, password: null, provider: "local",
      email_verified_at: null, email_verified_via: null,
    })).id as string;
    return { id, email };
  }
  /** An account with one delivered, unexpired link. Through the service, not the route, to stay inside the route's email budget. */
  async function withLink(who: string) {
    const m = await pending(who);
    assert.deepEqual(await AuthService.createAndSendVerification(m.id, m.email), { success: true });
    return { ...m, first: lastLink(m.email) };
  }
  const until = async (what: string, ok: () => Promise<boolean> | boolean, ms = 10_000) => {
    const deadline = Date.now() + ms;
    while (!(await ok())) {
      if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  });
  test.after(async () => {
    console.error = realError;
    server?.close();
    server?.closeAllConnections?.();
    await local.end();
    await scratch.drop();
  });

  test("R1: a send that fails leaves the earlier link working, and leaves no extra token behind", async () => {
    const m = await withLink("sendfail");
    assert.equal(await tokenRows(m.id), 1);
    failSend = new Error("SMTP 550 mailbox unavailable");
    try {
      const outcome = await AuthService.createAndSendVerification(m.id, m.email);
      assert.equal(outcome.cause, "email_delivery");
      // And through the public route, which sends in the background: the same generic answer, then wait for its send to run.
      const attempts = sendAttempts;
      assert.deepEqual(await resend(m.email), { status: 200, json: GENERIC });
      await until("the background send", () => sendAttempts > attempts);
      await until("the undelivered token to be discarded", async () => (await tokenRows(m.id)) === 1, 5_000);
    } finally {
      failSend = null;
    }
    assert.equal(await tokenRows(m.id), 1, "the undelivered tokens were discarded");
    assert.equal(await live(m.first), true, "the link already in the inbox is still live");
    assert.equal((await redeem(m.first)).status, 303, "and still verifies the account");
    assert.equal(await verified(m.id), true);
  });

  test("R2: an insert that fails leaves the earlier link working", async () => {
    const m = await withLink("insertfail");
    const realInsert = (db as any).insert;
    (db as any).insert = () => { throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.9:5432"), { code: "ECONNREFUSED" }); };
    try {
      const outcome = await AuthService.createAndSendVerification(m.id, m.email);
      assert.equal(outcome.success, false);
      assert.equal(outcome.cause, "database_unavailable");
    } finally {
      (db as any).insert = realInsert;
    }
    assert.equal(await tokenRows(m.id), 1);
    assert.equal((await redeem(m.first)).status, 303, "the link already in the inbox still verifies the account");
  });

  test("R3: a resend that succeeds retires the earlier link, and the new one works once", async () => {
    const m = await withLink("success");
    assert.deepEqual(await resend(m.email), { status: 200, json: GENERIC });
    await until("the resent link", () => delivered.filter((d) => d.to === m.email).length === 2);
    const second = lastLink(m.email);
    assert.notEqual(second, m.first);
    // The retire runs after the send, in the background; wait for it, then check what it did.
    await until("the earlier link to be retired", async () => (await tokenRows(m.id)) === 1, 5_000);
    assert.equal(await live(m.first), false, "the earlier link is retired");
    assert.equal((await redeem(m.first)).status, 400, "and refused");
    assert.equal((await redeem(second)).status, 303);
    assert.equal((await redeem(second)).status, 400, "and works once");
  });

  test("R4: two resends at once both succeed; one of the two delivered links works, and the one from before both is gone", async () => {
    const m = await withLink("race");
    const before = delivered.length;
    holdSends(2);
    let outcomes;
    try {
      outcomes = await Promise.all([AuthService.createAndSendVerification(m.id, m.email), AuthService.createAndSendVerification(m.id, m.email)]);
    } finally {
      barrier = null;
    }
    assert.deepEqual(outcomes, [{ success: true }, { success: true }]);
    const raced = delivered.slice(before).filter((d) => d.to === m.email).map((d) => d.token);
    assert.equal(raced.length, 2);
    assert.equal(await live(m.first), false, "the link from before both is retired");
    const working = [];
    for (const t of raced) if (await live(t)) working.push(t);
    assert.ok(working.length >= 1, "at least one delivered link survives the race");
    assert.equal((await redeem(working[0])).status, 303);
  });

  test("R5: if retiring older links fails after the new one was delivered, the answer is success and the new link works", async () => {
    const m = await withLink("retirefail");
    const realDelete = (db as any).delete;
    let deletes = 0;
    (db as any).delete = () => {
      deletes++;
      throw Object.assign(new Error("Connection terminated unexpectedly"), { code: "57P01" });
    };
    try {
      assert.deepEqual(await AuthService.createAndSendVerification(m.id, m.email), { success: true });
    } finally {
      (db as any).delete = realDelete;
    }
    assert.equal(deletes, 1, "the retire was attempted once, after delivery");
    assert.equal((await redeem(lastLink(m.email))).status, 303, "the delivered link works");
  });

  test("R7: the real form at 320, 390 and 1280 px fits, runs no script, is not blocked by its policy, and verifies the account", async () => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch();
    try {
      for (const width of [320, 390, 1280]) {
        const m = await withLink(`form${width}`);
        const page = await browser.newPage({ viewport: { width, height: 800 } });
        const violations: string[] = [];
        page.on("console", (msg) => { if (/Content Security Policy|Refused to/i.test(msg.text())) violations.push(msg.text()); });
        await page.goto(`${base()}/api/auth/verify-email?token=${m.first}`);
        await page.waitForSelector('input[name="password"]');
        // A string, not a function: tsx's keepNames would put a `__name(...)` call in it, which the page does not have.
        const layout = await page.evaluate(`(() => {
          const box = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
          return {
            viewport: window.innerWidth,
            scroll: document.documentElement.scrollWidth,
            input: box('input[name="password"]'),
            button: box('button[type="submit"]'),
            heading: box("h1"),
            scripts: document.scripts.length,
          };
        })()`) as { viewport: number; scroll: number; scripts: number } & Record<"input" | "button" | "heading", { left: number; right: number; top: number; bottom: number }>;
        assert.ok(layout.scroll <= layout.viewport, `${width}px: the page scrolls sideways (${layout.scroll} > ${layout.viewport})`);
        for (const key of ["input", "button", "heading"] as const) {
          const b = layout[key];
          assert.ok(b.left >= 0 && b.right <= layout.viewport && b.right > b.left, `${width}px: the ${key} is off screen (${JSON.stringify(b)})`);
        }
        assert.ok(layout.input.right - layout.input.left >= Math.min(width, 26 * 16) * 0.6, `${width}px: the password field is too narrow`);
        assert.equal(layout.scripts, 0, "the form page carries no script");
        await page.fill('input[name="password"]', "chosen-pw-123");
        const [response] = await Promise.all([
          page.waitForResponse((r) => r.url().endsWith("/api/auth/verify-email") && r.request().method() === "POST"),
          page.click('button[type="submit"]'),
        ]);
        assert.equal(response.status(), 303, `${width}px: the form submits under form-action 'self'`);
        assert.deepEqual(violations, [], `${width}px: the page's own policy blocked something`);
        assert.equal(await verified(m.id), true, `${width}px: submitting the form verified the account`);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  });

  const SERVER_PAGE = {
    "content-security-policy": /^default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'$/,
    "referrer-policy": /^no-referrer$/,
    "x-content-type-options": /^nosniff$/,
    "cache-control": /^no-store$/,
  };
  const assertServerPage = (r: { status: number; headers: Headers }, what: string) => {
    for (const [name, want] of Object.entries(SERVER_PAGE)) assert.match(r.headers.get(name) ?? "(missing)", want, `${what} (${r.status}): ${name}`);
  };

  test("R9: a link lives 30 minutes, as in production, and an expired one is refused", async () => {
    const m = await withLink("lifetime");
    const [row] = (await local.query(
      `SELECT extract(epoch FROM expires_at - created_at) AS seconds FROM email_verification_tokens WHERE token_hash = $1`, [AuthService.hashToken(m.first)],
    )).rows;
    assert.ok(row, "the delivered link is stored");
    assert.ok(Math.abs(Number(row.seconds) - 30 * 60) <= 5, `a link lives ${row.seconds}s, not 1800s`);
    // Past its life, the same link is refused and the account stays unverified.
    await local.query(`UPDATE email_verification_tokens SET expires_at = now() - interval '1 second' WHERE token_hash = $1`, [AuthService.hashToken(m.first)]);
    assert.equal((await redeem(m.first)).status, 400);
    assert.equal(await verified(m.id), false);
  });

  test("R8: a resend retires only the asking account's links: another member's earlier link survives it", async () => {
    // Found by an independent review of #1898: without the account condition, every resend deleted EVERY account's older tokens,
    // and R1 to R7 all stayed green, because each redeems only a link created moments before.
    const bystander = await withLink("bystander");
    const asker = await withLink("asker");
    assert.deepEqual(await AuthService.createAndSendVerification(asker.id, asker.email), { success: true });
    assert.equal(await live(asker.first), false, "the asker's own earlier link is retired");
    assert.equal(await live(bystander.first), true, "another member's earlier link is untouched");
    assert.equal((await redeem(bystander.first)).status, 303, "and still verifies their account");
  });

  // Last, because it spends the redemption limiter's whole budget on purpose (R7 runs first for that reason).
  test("R6: every answer of GET and POST /api/auth/verify-email carries the server-page headers, the limiter's 429 included", async () => {
    const m = await withLink("headers");
    const token = m.first;
    const wrong = "a".repeat(64);
    const cases: [string, () => Promise<{ status: number; text: string; headers: Headers }>, number][] = [
      ["GET, the form", () => call("GET", `/api/auth/verify-email?token=${token}`), 200],
      ["GET, a malformed token", () => call("GET", "/api/auth/verify-email?token=nope"), 400],
      ["GET, no token", () => call("GET", "/api/auth/verify-email"), 400],
      ["POST, a malformed token", () => call("POST", "/api/auth/verify-email", { token: "nope", password: "chosen-pw-123" }), 400],
      ["POST, a short password (the form again, with an error)", () => call("POST", "/api/auth/verify-email", { token, password: "x" }), 400],
      ["POST, an unknown token", () => call("POST", "/api/auth/verify-email", { token: wrong, password: "chosen-pw-123" }), 400],
    ];
    for (const [what, run, status] of cases) {
      const r = await run();
      assert.equal(r.status, status, `${what}: ${r.text.slice(0, 120)}`);
      assertServerPage(r, what);
    }
    // The short-password answer is the form again, with the token, so it is exactly the page these headers are for.
    assert.match((await call("POST", "/api/auth/verify-email", { token, password: "x" })).text, new RegExp(`value="${token}"`));
    // The redemption limiter allows ten failed attempts per window; keep failing until it answers 429, then check that answer.
    let limited: Awaited<ReturnType<typeof call>> | null = null;
    for (let i = 0; i < 12 && !limited; i++) {
      const r = await call("POST", "/api/auth/verify-email", { token: wrong, password: "chosen-pw-123" });
      if (r.status === 429) limited = r;
    }
    assert.ok(limited, "the limiter answered 429");
    assertServerPage(limited!, "POST, rate-limited");
    // The public resend answer is the same for an account that is sent a link and for an address with no account. (A failing send
    // cannot change it: the route answers before its background send runs, which is why R1 checks the send's effects directly.)
    for (const email of [m.email, `nobody-${tag}@example.test`]) assert.deepEqual(await resend(email), { status: 200, json: GENERIC });
  });

}
