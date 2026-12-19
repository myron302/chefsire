/**
 * How much mail one member can make ChefSire send through Wedding RSVP invitations.
 *
 * Every invitation is an email from ChefSire's own address to an address the member typed. Any signed-in member can start the
 * free 14-day Wedding trial with no card, and the trial lets them choose Elite. Before this suite:
 *  - Elite had no invitation cap, so one trial account could make ChefSire mail any number of strangers;
 *  - the same address could be invited again and again, one fresh email each time, so one stranger could be mailed without limit
 *    even under Premium's 150 cap;
 *  - the address went to the mail transport as typed, so `"a@x.test, b@x.test"` was one invitation row and one email to TWO
 *    recipients, and neither cap counted the second.
 *
 * V1 a cardless Elite trial holds at most TRIAL_ELITE_INVITATION_CAP invitations; the refused one sends no mail.
 * V2 one invitation per address per account, whatever its case or spacing, in one request or across two; and no disguised form of
 *    it (a comment, a group, quotes) that nodemailer would deliver to the same mailbox.
 * V3 an address that is not one deliverable address (a list, a display name, no domain) is refused and sends no mail.
 * V4 a Premium trial keeps Premium's cap of 150.
 * V5 an invitation whose email the mailer refused is not kept, so the guest can be invited again.
 * V6 a lost acknowledgment preserves the emailed link and blocks a second send.
 * V7 a refused TCP connection releases the address for retry.
 * V8 a disconnect, reset or timeout after DATA keeps the link and prevents a second send.
 * V9 a greeting timeout releases the address.
 * V10 a 421 reply to EHLO releases the address for immediate retry.
 * In every failure the couple is told one of four fixed categories (GPT's decision on #1536, 2026-12-19): never the mail server's
 * own text, which names its host and port (`connect ECONNREFUSED 127.0.0.1:2525`) or carries provider diagnostics.
 * (Paid Elite stays uncapped: `server/lib/wedding-invitations.test.ts`, because paid evidence needs the Square sandbox gates.)
 *
 * Real HTTP, the real app, real SQL, on the production-shaped database (CS_TEST_PG_URL; skipped otherwise). Mail goes through a
 * real Nodemailer transports, either in memory or against a loopback-only SMTP fixture.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type AddressInfo } from "node:net";
import { once } from "node:events";
import { createInterface } from "node:readline";
import type { Server } from "node:http";
import pg from "pg";
import nodemailer from "nodemailer";

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("wedding invitation volume (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  // Use the stream transport for envelope checks and real SMTP for the two socket tests.
  let socketSend: ((message: any) => Promise<unknown>) | undefined;
  const sent: Array<{ to: string; html: string }> = [];
  const loseAckFor = new Set<string>();
  const failFor = new Set<string>();
  const realCreateTransport = nodemailer.createTransport.bind(nodemailer);
  const stream = realCreateTransport({ streamTransport: true, buffer: true });
  (nodemailer as any).createTransport = () => ({
    sendMail: async (message: any) => {
      if (socketSend) return socketSend(message);
      if (failFor.has(String(message.to))) {
        throw Object.assign(new Error("smtp refused"), { code: "EENVELOPE", command: "RCPT TO", responseCode: 550 });
      }
      const info: any = await stream.sendMail({ ...message, from: "invites@chefsire.test" });
      for (const one of info.envelope.to as string[]) sent.push({ to: one, html: message.html });
      if (loseAckFor.has(String(message.to))) {
        throw Object.assign(new Error("Connection lost"), { code: "ECONNRESET", command: "DATA" });
      }
      return { messageId: randomUUID() };
    },
    verify: async () => true,
  });
  process.env.APP_URL = "https://chefsire.test";

  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "invvolume");
  const local = new pg.Pool({ ...scratch.config, max: 6 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@invvolume.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { testAuthHeader } = await import("../test-support/auth-test-env");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const { TRIAL_ELITE_INVITATION_CAP, PREMIUM_INVITATION_CAP, INVITATION_FAILURE_MESSAGES } = await import("../lib/wedding-invitations");
  const { default: app } = await import("../app");
  const insert = makeInsert(local);

  const tag = randomUUID().slice(0, 8);
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function call(userId: string, method: string, path: string, body?: unknown) {
    const headers: Record<string, string> = { ...testAuthHeader(userId), "content-type": "application/json" };
    const res = await fetch(base() + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, text, json };
  }

  /** A member who has started the cardless trial at `tier`, the way any member can. */
  async function trialMember(name: string, tier: "premium" | "elite") {
    const id = (await insert("users", { username: `inv_${name}_${tag}`, email: `inv-${name}-${tag}@example.test` })).id as string;
    const trial = await call(id, "POST", "/api/wedding/subscription/trial", { tier });
    assert.equal(trial.status, 200, trial.text);
    assert.equal(trial.json.currentTier, tier);
    return id;
  }

  /** Invitations already saved for this member, as if sent earlier. Direct SQL: the cap counts rows, not requests. */
  async function seedInvitations(userId: string, n: number) {
    await local.query(
      `INSERT INTO wedding_rsvp_invitations (user_id, guest_name, guest_email, token_hash)
       SELECT $1::varchar, 'Seeded ' || g, 'seeded-' || g || '-' || $2::text || '@example.test', md5($1::text || g::text)
         FROM generate_series(1, $3::int) AS g`,
      [userId, tag, n],
    );
  }
  const countRows = async (userId: string) =>
    Number((await local.query(`SELECT count(*)::int AS n FROM wedding_rsvp_invitations WHERE user_id = $1`, [userId])).rows[0].n);

  async function send(userId: string, guests: Array<{ name: unknown; email: unknown }>) {
    const before = sent.length;
    const r = await call(userId, "POST", "/api/wedding/send-invitations", { guests, eventDetails: { coupleName: "Ann & Bo" } });
    assert.equal(r.status, 200, r.text);
    return { ...r.json, mail: sent.slice(before).map((m) => m.to) };
  }

  /**
   * The response to a one-guest send reports exactly `reason`'s fixed message for that guest, and none of the mail server's own words
   * appear anywhere in it: not in another field of the entry, not in another entry, not at the top level, in any casing. The guest's
   * address is the couple's own input and must come back as submitted, so it is checked for equality and then left out of the search
   * (a port or a host could otherwise match it by chance).
   */
  function assertFailure(response: any, submitted: string, reason: keyof typeof INVITATION_FAILURE_MESSAGES, ...serverWords: string[]) {
    const { mail: _mail, ...body } = response;
    assert.deepEqual(Object.keys(body).sort(), ["errors", "invitations", "ok", "sent", "total"], JSON.stringify(body));
    assert.equal(body.errors.length, 1, JSON.stringify(body));
    const [entry] = body.errors;
    assert.deepEqual(Object.keys(entry).sort(), ["email", "error", "reason"]);
    assert.equal(entry.email, submitted);
    assert.equal(entry.reason, reason, JSON.stringify(entry));
    assert.equal(entry.error, INVITATION_FAILURE_MESSAGES[reason]);
    const whole = JSON.stringify(body).split(JSON.stringify(submitted)).join('""').toLowerCase();
    for (const word of serverWords) {
      assert.ok(!whole.includes(word.toLowerCase()), `the answer repeats the mail server's ${JSON.stringify(word)}: ${whole}`);
    }
  }

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("V1: a cardless Elite trial holds at most the trial cap, and the refused invitation sends no mail", async () => {
    const id = await trialMember("elite", "elite");
    await seedInvitations(id, TRIAL_ELITE_INVITATION_CAP - 1);
    const last = await send(id, [{ name: "Last", email: `last-${tag}@example.test` }, { name: "Over", email: `over-${tag}@example.test` }]);
    assert.equal(last.sent, 1, JSON.stringify(last));
    assert.deepEqual(last.mail, [`last-${tag}@example.test`], "only the invitation inside the cap is mailed");
    assert.equal(last.errors?.length, 1);
    assert.match(last.errors[0].error, new RegExp(`free trial supports ${TRIAL_ELITE_INVITATION_CAP} guests`));
    assert.equal(await countRows(id), TRIAL_ELITE_INVITATION_CAP);
    // Control: the cap is about the trial, not a ceiling Elite always had. A row removed makes room for exactly one more.
    await local.query(`DELETE FROM wedding_rsvp_invitations WHERE user_id = $1 AND guest_email LIKE 'seeded-1-%'`, [id]);
    const again = await send(id, [{ name: "Over", email: `over-${tag}@example.test` }]);
    assert.equal(again.sent, 1, JSON.stringify(again));
  });

  test("V2: one invitation per address per account, whatever its case or spacing", async () => {
    const id = await trialMember("dupe", "elite");
    const one = await send(id, [
      { name: "Guest", email: `Dupe-${tag}@Example.test` },
      { name: "Guest again", email: `  dupe-${tag}@example.TEST ` },
    ]);
    assert.equal(one.sent, 1, JSON.stringify(one));
    assert.deepEqual(one.mail, [`dupe-${tag}@example.test`], "one email to the guest, not two");
    assert.match(one.errors?.[0]?.error ?? "", /already been invited/);
    // Nodemailer drops a comment and opens a group, so these would reach the same mailbox under different stored strings.
    const disguised = await send(id, [
      { name: "Guest", email: `dupe-${tag}(one)@example.test` },
      { name: "Guest", email: `dupe-${tag}@example.test(two)` },
      { name: "Guest", email: `one:dupe-${tag}@example.test;` },
      { name: "Guest", email: `one:dupe-${tag}@example.test` },
      { name: "Guest", email: `"dupe-${tag}"@example.test` },
    ]);
    assert.equal(disguised.sent, 0, JSON.stringify(disguised));
    assert.deepEqual(disguised.mail, [], "no disguised form of the address is mailed");
    const later = await send(id, [{ name: "Guest", email: `DUPE-${tag}@example.test` }]);
    assert.equal(later.sent, 0, JSON.stringify(later));
    assert.deepEqual(later.mail, [], "a second request mails nobody");
    assert.equal(await countRows(id), 1);
    // Another couple may invite the same guest: the rule is per account.
    const other = await trialMember("dupe2", "premium");
    const theirs = await send(other, [{ name: "Guest", email: `dupe-${tag}@example.test` }]);
    assert.equal(theirs.sent, 1, JSON.stringify(theirs));
  });

  test("V3: an address that is not one deliverable address is refused and sends no mail", async () => {
    const id = await trialMember("shape", "elite");
    const bad = [
      `first-${tag}@example.test, second-${tag}@example.test`,
      `first-${tag}@example.test;second-${tag}@example.test`,
      `"Name" <first-${tag}@example.test>`,
      `first-${tag}@example.test second-${tag}@example.test`,
      `no-domain-${tag}`,
      `no-dot-${tag}@localhost`,
      `${"a".repeat(250)}@example.test`,
      `list: first-${tag}@example.test, second-${tag}@example.test;`,
      `first-${tag}(comment)@example.test`,
      `"first ${tag}"@example.test`,
      `first-${tag}@[127.0.0.1]`,
      `.first-${tag}@example.test`,
      `first..${tag}@example.test`,
      `first-${tag}@example.test.`,
    ];
    const r = await send(id, [...bad.map((email) => ({ name: "Guest", email })), { name: "Guest", email: ["x@example.test", "y@example.test"] }, { name: 7, email: `num-${tag}@example.test` }]);
    assert.equal(r.sent, 0, JSON.stringify(r));
    assert.deepEqual(r.mail, [], "no address in the list was mailed");
    assert.equal(r.errors?.length, bad.length + 2);
    assert.equal(await countRows(id), 0);
    // Control: a plain address with surrounding spaces is one address, and is mailed trimmed.
    const ok = await send(id, [{ name: "Guest", email: ` plain-${tag}@example.test ` }]);
    assert.deepEqual(ok.mail, [`plain-${tag}@example.test`]);
  });

  test("V5: an invitation whose email the mailer refused can be sent again", async () => {
    const id = await trialMember("retry", "elite");
    const address = `retry-${tag}@example.test`;
    failFor.add(address);
    const failed = await send(id, [{ name: "Guest", email: address }]);
    assert.equal(failed.sent, 0, JSON.stringify(failed));
    assertFailure(failed, address, "rejected_recipient", "smtp refused", "550", "RCPT");
    assert.equal(await countRows(id), 0, "the unsent invitation is not kept");
    failFor.delete(address);
    const retried = await send(id, [{ name: "Guest", email: address }]);
    assert.equal(retried.sent, 1, JSON.stringify(retried));
    assert.deepEqual(retried.mail, [address]);
    assert.equal(await countRows(id), 1);
  });

  test("V6: a lost SMTP acknowledgment keeps the original RSVP link valid across a retry", async () => {
    const id = await trialMember("lostack", "elite");
    const address = `lostack-${tag}@example.test`;
    const guests = [{ name: "Guest", email: address }];
    loseAckFor.add(address);
    const first = await send(id, guests);
    loseAckFor.delete(address);
    assert.deepEqual(first.mail, [address]);
    assert.equal(first.sent, 0);
    assertFailure(first, address, "delivery_uncertain", "Connection lost", "ECONNRESET");
    assert.equal(await countRows(id), 1);
    const retry = await send(id, guests);
    assert.equal(retry.sent, 0);
    assert.deepEqual(retry.mail, []);
    assert.match(retry.errors?.[0]?.error ?? "", /already been invited/i);
    assert.equal(await countRows(id), 1);
    await checkLink(id, sent.at(-1)!.html);
  });

  async function checkLink(id: string, html: string) {
    const link = html.match(/href="([^"]+&amp;response=accept)"/)?.[1];
    assert.ok(link, "the email includes an accept link");

    const url = new URL(link.replaceAll("&amp;", "&"));
    const page = await call(id, "GET", url.pathname + url.search);
    assert.equal(page.status, 200, page.text);
    assert.match(page.text, /<form/i);
  }

  type SmtpBehavior = "accept" | "throttle once" | "disconnect" | "reset" | "idle" | "no greeting";

  async function localSmtp(t: test.TestContext, behavior: SmtpBehavior) {
    const attempts: string[] = [];
    const messages: string[] = [];
    const smtp = createServer((socket) => {
      if (behavior === "no greeting") {
        socket.resume();
        return;
      }
      socket.write("220 localhost ready\r\n");
      let data: string[] | undefined;
      createInterface({ input: socket }).on("line", (line) => {
        if (data) {
          if (line !== ".") {
            data.push(line);
            return;
          }
          messages.push(data.join("\n"));
          if (behavior === "disconnect") socket.end();
          if (behavior === "reset") socket.resetAndDestroy();
          if (behavior === "accept") socket.end("250 queued\r\n");
        } else if (behavior === "throttle once" && line.startsWith("EHLO ")) {
          behavior = "accept";
          socket.end("421 temporarily throttled\r\n");
        } else if (line === "DATA") {
          data = [];
          socket.write("354 send message\r\n");
        } else {
          socket.write("250 OK\r\n");
        }
      });
    });
    const host = "127.0.0.1";
    smtp.listen(0, host);
    await once(smtp, "listening");
    const port = (smtp.address() as AddressInfo).port;
    const transport = realCreateTransport({
      host, port, secure: false, ignoreTLS: true,
      greetingTimeout: behavior === "no greeting" ? 200 : 3000,
      socketTimeout: behavior === "idle" ? 500 : 3000,
    });
    socketSend = (message) => {
      attempts.push(message.html);
      return transport.sendMail({ ...message, from: "invites@chefsire.test" });
    };
    t.after(async () => {
      socketSend = undefined;
      if (smtp.listening) await new Promise<void>((resolve) => smtp.close(() => resolve()));
    });
    return { smtp, host, port, attempts, messages };
  }

  test("V7: Nodemailer connection refusal permits one successful retry after recovery", async (t) => {
    const id = await trialMember("refused", "elite");
    const guests = [{ name: "Guest", email: `refused-${tag}@example.test` }];
    const { smtp, port, host, attempts, messages } = await localSmtp(t, "accept");
    await new Promise<void>((resolve) => smtp.close(() => resolve()));
    const first = await send(id, guests);
    assert.equal(first.sent, 0);
    assertFailure(first, guests[0].email, "service_unavailable", "ECONNREFUSED", host, String(port), "connect");
    assert.equal(await countRows(id), 0);
    assert.equal(messages.length, 0);

    smtp.listen(port, host);
    await once(smtp, "listening");
    const retry = await send(id, guests);
    assert.equal(retry.sent, 1, JSON.stringify(retry));
    assert.equal(attempts.length, 2);
    assert.equal(messages.length, 1);
    assert.equal(await countRows(id), 1);
  });

  for (const behavior of ["disconnect", "reset", "idle"] as const) {
    test(`V8: Nodemailer ${behavior} after DATA keeps the token and blocks a duplicate`, async (t) => {
      const id = await trialMember(behavior, "elite");
      const guests = [{ name: "Guest", email: `disconnect-${tag}@example.test` }];
      const { attempts, messages } = await localSmtp(t, behavior);
      const first = await send(id, guests);
      assert.equal(messages.length, 1);
      assert.equal(first.sent, 0);
      assertFailure(first, guests[0].email, "delivery_uncertain", "127.0.0.1", "ECONN", "ETIMEDOUT", "ESOCKET", "timeout");
      assert.equal(await countRows(id), 1);

      const retry = await send(id, guests);
      assert.equal(retry.sent, 0);
      assert.match(retry.errors?.[0]?.error ?? "", /already been invited/i);
      assert.equal(attempts.length, 1);
      assert.equal(await countRows(id), 1);
      await checkLink(id, attempts[0]);
    });
  }

  test("V9: Nodemailer greeting timeout releases the address", async (t) => {
    const id = await trialMember("greeting", "elite");
    const { messages } = await localSmtp(t, "no greeting");
    const first = await send(id, [{ name: "Guest", email: `greeting-${tag}@example.test` }]);
    assert.equal(first.sent, 0);
    assertFailure(first, `greeting-${tag}@example.test`, "service_unavailable", "Greeting", "ETIMEDOUT");
    assert.equal(messages.length, 0);
    assert.equal(await countRows(id), 0);
  });

  test("V10: Nodemailer EHLO 421 releases the address and retry mails once", async (t) => {
    const id = await trialMember("throttle", "elite");
    const guests = [{ name: "Guest", email: `throttle-${tag}@example.test` }];
    const { attempts, messages, host, port } = await localSmtp(t, "throttle once");
    const first = await send(id, guests);
    assert.equal(first.sent, 0);
    assertFailure(first, guests[0].email, "temporary", "421", "throttled", host, String(port));
    assert.equal(messages.length, 0);
    assert.equal(await countRows(id), 0);

    const retry = await send(id, guests);
    assert.equal(retry.sent, 1, JSON.stringify(retry));
    assert.equal(attempts.length, 2);
    assert.equal(messages.length, 1);
    assert.equal(await countRows(id), 1);
  });

  test("V4: a Premium trial keeps Premium's cap", async () => {
    const id = await trialMember("premium", "premium");
    await seedInvitations(id, PREMIUM_INVITATION_CAP - 1);
    const r = await send(id, [{ name: "Last", email: `p-last-${tag}@example.test` }, { name: "Over", email: `p-over-${tag}@example.test` }]);
    assert.equal(r.sent, 1, JSON.stringify(r));
    assert.match(r.errors?.[0]?.error ?? "", new RegExp(`Premium supports ${PREMIUM_INVITATION_CAP} guests`));
    assert.equal(await countRows(id), PREMIUM_INVITATION_CAP);
  });
}
