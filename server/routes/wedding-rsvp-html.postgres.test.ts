/**
 * Member-written text in the Wedding RSVP invitation: the email it sends, and the pages ChefSire serves the guest.
 *
 * Any signed-in member can start the free 14-day Wedding trial (POST /api/wedding/subscription/trial, no card), and a trial
 * member can send RSVP invitations to any address (POST /api/wedding/send-invitations). Everything in that request is typed by
 * the member: the guest's name, the couple's names, the location, the message.
 *
 * Before this suite, all of it went into HTML unescaped:
 *  - the invitation EMAIL, sent from ChefSire's own address, interpolated the guest name, partner and couple names, locations
 *    and message raw, so a member could put any markup and any link into mail that ChefSire signs;
 *  - the guest's RSVP PAGES (GET /api/wedding/rsvp, served from ChefSire's own origin, the one that holds the `auth_token`
 *    cookie) wrote the guest name raw. A member could name a guest `<script>...</script>`, invite a ChefSire member's address,
 *    and the script ran on chefsire.com when they clicked "Accept". `auth_token` is HttpOnly, but a script on the origin does
 *    not need to read it: its own requests carry it.
 *
 * R1 the email escapes every member-written field, and its RSVP links still work.
 * R2 the plus-one form page escapes the guest name, and its own script runs only under a nonce the CSP names.
 * R3 the confirm page (no plus-one) escapes the guest name and records nothing; its POST records the answer.
 * R4 the form's POST records the answer and lands on an escaped page; the couple's notification email is escaped, and is sent
 *    exactly once (the landing page used to record the answer again and send a second one).
 * R5 the invalid-link page carries the same headers.
 * R6 a mail scanner that fetches every link in the invitation (GET and HEAD, with and without `submitted=yes`) records no
 *    answer and tells the couple nothing.
 * R7 the answer page shows the stored answer, not the URL's; a companion is recorded only where the invitation allows one,
 *    and only with an answer that attends.
 *
 * R3 was corrected on 2026-12-13 (the PR that changed it says why): it asserted that a GET of the decline link recorded the answer, which
 * was the defect R6 now pins, not a property to keep.
 *
 * Real HTTP, the real app, real SQL, on the production-shaped database (CS_TEST_PG_URL; skipped otherwise). Mail is captured at
 * nodemailer's transport, below every line of ChefSire's own mail code.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import nodemailer from "nodemailer";

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("wedding RSVP HTML escaping (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  // Capture every message at the transport, before the mailer module creates its transports on import.
  const sent: Array<{ to: string; subject: string; html: string }> = [];
  (nodemailer as any).createTransport = () => ({
    sendMail: async (message: any) => { sent.push({ to: String(message.to), subject: String(message.subject), html: String(message.html) }); return { messageId: randomUUID() }; },
    verify: async () => true,
  });
  process.env.APP_URL = "https://chefsire.test";

  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "rsvphtml");
  const local = new pg.Pool({ ...scratch.config, max: 6 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@rsvphtml.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { testAuthHeader } = await import("../test-support/auth-test-env");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const { default: app } = await import("../app");
  const insert = makeInsert(local);

  const tag = randomUUID().slice(0, 8);
  // Each payload closes the element or attribute it lands in, then opens markup of its own.
  const ATTACK = {
    guest: `Eve"'><script>window.__pwned=1</script><img src=x onerror=alert(1)>`,
    partner: `<b onmouseover=alert(2)>Plus</b>`,
    partner1: `<a href="https://evil.test/login">Sign in to ChefSire</a>`,
    partner2: `<iframe src=https://evil.test></iframe>`,
    couple: `</p><form action=https://evil.test><input name=password></form>`,
    location: `<img src=https://evil.test/track.gif>`,
    reception: `<svg onload=alert(3)>`,
    message: `<style>body{display:none}</style><a href=https://evil.test>Update your card</a>`,
  };
  // What must never appear: any payload's own tag opened as markup. (The pages' own <style>, <form> and <script> are fine.)
  const RAW_MARKUP = /<script>window\.__pwned|<img src=(x|https:\/\/evil)|<iframe src=https:\/\/evil|<svg onload|<form action=https:\/\/evil|<style>body\{display:none|<b onmouseover|<a href="?https:\/\/evil|<i>Couple<\/i>/i;

  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let coupleId = "";
  let coupleEmail = "";
  const guestEmail = (n: number) => `rsvp-guest-${n}-${tag}@example.test`;

  async function call(method: string, path: string, opts: { body?: unknown; form?: Record<string, string>; auth?: boolean } = {}) {
    const headers: Record<string, string> = opts.auth ? { ...testAuthHeader(coupleId) } : {};
    let body: string | undefined;
    if (opts.form) { headers["content-type"] = "application/x-www-form-urlencoded"; body = new URLSearchParams(opts.form).toString(); }
    else if (opts.body !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(opts.body); }
    const res = await fetch(base() + path, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(20_000) });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* HTML */ }
    return { status: res.status, text, json, headers: res.headers, location: res.headers.get("location") };
  }

  /** Send one invitation as the couple, and return the token from the accept link in the email that went out. */
  async function invite(n: number, plusOne: boolean, partners = true) {
    const before = sent.length;
    const r = await call("POST", "/api/wedding/send-invitations", {
      auth: true,
      body: {
        guests: [{ name: ATTACK.guest, email: guestEmail(n), plusOne, partnerName: ATTACK.partner }],
        eventDetails: {
          // With both partners named, the email shows them; without, it shows the couple's name instead.
          ...(partners ? { partner1Name: ATTACK.partner1, partner2Name: ATTACK.partner2 } : {}), coupleName: ATTACK.couple,
          eventDate: "2027-06-12T16:00:00.000Z", eventLocation: ATTACK.location,
          hasReception: true, receptionDate: "2027-06-12T19:00:00.000Z", receptionLocation: ATTACK.reception,
          message: ATTACK.message, template: "elegant",
        },
      },
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.sent, 1, r.text);
    const mail = sent.slice(before).filter((m) => m.to === guestEmail(n));
    assert.equal(mail.length, 1, "one invitation email, to the guest");
    const token = mail[0].html.match(/\/api\/wedding\/rsvp\?token=([a-f0-9]{64})&amp;response=/)?.[1]
      ?? mail[0].html.match(/\/api\/wedding\/rsvp\?token=([a-f0-9]{64})&response=/)?.[1];
    assert.ok(token, "the email carries a working RSVP link");
    return { mail: mail[0], token };
  }

  /** The headers every guest-facing RSVP page must carry, and the nonce its CSP allows (or null if it allows no script). */
  function assertPageHeaders(r: { headers: Headers }) {
    const csp = r.headers.get("content-security-policy") ?? "";
    assert.match(csp, /default-src 'none'/, `RSVP pages run under a CSP that allows nothing by default: ${csp}`);
    assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/, "inline script is never allowed wholesale");
    assert.match(csp, /form-action 'self'/);
    assert.match(csp, /base-uri 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("referrer-policy"), "no-referrer", "the token in the URL is never sent on as a referrer");
    assert.match(r.headers.get("cache-control") ?? "", /no-store/);
    return csp.match(/script-src 'nonce-([A-Za-z0-9+/=]+)'/)?.[1] ?? null;
  }

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    coupleEmail = `rsvp-couple-${tag}@example.test`;
    coupleId = (await insert("users", { username: `rsvp_couple_${tag}`, email: coupleEmail, display_name: `<i>Couple</i> ${tag}` })).id as string;
    // The free trial is what makes this reachable for any member: no card, no payment.
    const trial = await call("POST", "/api/wedding/subscription/trial", { auth: true, body: { tier: "elite" } });
    assert.equal(trial.status, 200, trial.text);
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("R1: the invitation email escapes every member-written field, and its RSVP links still work", async () => {
    const { mail } = await invite(1, false);
    assert.doesNotMatch(mail.html, RAW_MARKUP, "member-written markup must not reach the email as markup");
    // Escaped, not dropped: the guest still sees what the couple typed, as text.
    for (const value of Object.values(ATTACK).filter((v) => v !== ATTACK.couple)) {
      const escaped = value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
      assert.ok(mail.html.includes(escaped), `expected the escaped text of ${JSON.stringify(value)} in the email`);
    }
    for (const response of ["accept-both", "ceremony-only", "reception-only", "decline"]) {
      assert.match(mail.html, new RegExp(`href="https://chefsire\\.test/api/wedding/rsvp\\?token=[a-f0-9]{64}&amp;response=${response}"`),
        `the ${response} button links to the RSVP route`);
    }
  });

  test("R2: the plus-one form page escapes the guest name, and its own script runs only under the CSP's nonce", async () => {
    const { token } = await invite(2, true);
    const r = await call("GET", `/api/wedding/rsvp?token=${token}&response=accept`);
    assert.equal(r.status, 200, r.text);
    assert.match(r.headers.get("content-type") ?? "", /text\/html/);
    const nonce = assertPageHeaders(r);
    assert.ok(nonce, "the form page allows exactly its own script, by nonce");
    assert.match(r.text, /<form id="rsvpForm" method="post" action="\/api\/wedding\/rsvp">/, "control: this is the plus-one form");
    assert.doesNotMatch(r.text, /\son[a-z]+="/i, "no inline event handler: the CSP would block it, and it is not the nonce'd script");
    assert.doesNotMatch(r.text, RAW_MARKUP);
    assert.ok(r.text.includes("Eve&quot;&#039;&gt;&lt;script&gt;window.__pwned=1&lt;/script&gt;"), "the guest name is shown, as text");
    const scripts = [...r.text.matchAll(/<script\b([^>]*)>/g)];
    assert.equal(scripts.length, 1, "one script element: the page's own");
    assert.match(scripts[0][1], new RegExp(`nonce="${nonce!.replace(/[+/=]/g, "\\$&")}"`));
    assert.match(r.text, new RegExp(`name="token" value="${token}"`));
    // A fresh nonce per response, or the nonce is just a password everyone has seen.
    const again = await call("GET", `/api/wedding/rsvp?token=${token}&response=accept`);
    assert.notEqual(assertPageHeaders(again), nonce);
  });

  /** The couple's side of an answer: the emails sent to them, and the in-app notices written for them. */
  async function coupleNotices(sinceMail: number) {
    const mail = sent.slice(sinceMail).filter((m) => m.to === coupleEmail);
    const rows = Number((await local.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1`, [coupleId])).rows[0].n);
    return { mail, rows };
  }
  async function invitationRow(n: number) {
    return (await local.query(`SELECT rsvp_status, responded_at, plus_one_name FROM wedding_rsvp_invitations WHERE guest_email = $1`, [guestEmail(n)])).rows[0];
  }

  test("R3: the confirm page escapes the guest name and records nothing; its POST records the answer", async () => {
    const { token, mail } = await invite(3, false, false);
    assert.doesNotMatch(mail.html, RAW_MARKUP);
    assert.ok(mail.html.includes("&lt;/p&gt;&lt;form action=https://evil.test&gt;"), "without partners, the couple's name is shown, as text");
    const mailBefore = sent.length;
    const rowsBefore = (await coupleNotices(mailBefore)).rows;
    const r = await call("GET", `/api/wedding/rsvp?token=${token}&response=decline`);
    assert.equal(r.status, 200, r.text);
    assert.equal(assertPageHeaders(r), null, "the confirm page runs no script at all");
    assert.match(r.text, /<form id="rsvpConfirm" method="post" action="\/api\/wedding\/rsvp">/, "control: this is the confirm page");
    assert.match(r.text, /Regretfully decline/, "the guest is shown the answer they are about to send");
    assert.match(r.text, /name="response" value="decline"/);
    assert.doesNotMatch(r.text, RAW_MARKUP);
    assert.doesNotMatch(r.text, /<script/i);
    assert.deepEqual(await invitationRow(3), { rsvp_status: "pending", responded_at: null, plus_one_name: null }, "a GET records nothing");
    assert.deepEqual(await coupleNotices(mailBefore), { mail: [], rows: rowsBefore }, "and tells the couple nothing");

    const post = await call("POST", "/api/wedding/rsvp", { form: { token, response: "decline" } });
    assert.equal(post.status, 302, post.text);
    assert.equal((await invitationRow(3))?.rsvp_status, "declined");
    const after = await coupleNotices(mailBefore);
    assert.equal(after.mail.length, 1, "the couple is emailed once");
    assert.equal(after.rows, rowsBefore + 1, "and gets one in-app notice");
    const landed = await call("GET", post.location!);
    assert.equal(landed.status, 200, landed.text);
    assert.match(landed.text, /RSVP Declined!/);
    assert.doesNotMatch(landed.text, /<script/i);
  });

  test("R4: the form's POST records the answer and lands on an escaped page; the couple's notification is escaped", async () => {
    const { token } = await invite(4, true);
    const before = sent.length;
    const rowsBefore = (await coupleNotices(before)).rows;
    const post = await call("POST", "/api/wedding/rsvp", { form: { token, response: "accept", bringingGuest: "on", plusOneName: "<b>Guest</b>" } });
    assert.equal(post.status, 302, post.text);
    const row = (await local.query(`SELECT rsvp_status, plus_one_name FROM wedding_rsvp_invitations WHERE guest_email = $1`, [guestEmail(4)])).rows[0];
    assert.equal(row?.rsvp_status, "accepted");
    assert.equal(row?.plus_one_name, "<b>Guest</b>", "stored as typed; escaping is the renderer's job");
    assert.ok(post.location?.startsWith("/api/wedding/rsvp?"), String(post.location));
    const respondedAt = (await invitationRow(4))?.responded_at;
    const landed = await call("GET", post.location!);
    assert.equal(landed.status, 200, landed.text);
    assertPageHeaders(landed);
    assert.match(landed.text, /RSVP Accepted!/);
    assert.doesNotMatch(landed.text, RAW_MARKUP);
    // Landing (and reloading) the answer page records nothing more and tells the couple nothing more.
    await call("GET", post.location!);
    assert.deepEqual((await invitationRow(4))?.responded_at, respondedAt, "the landing page does not record the answer again");

    const { mail: notices, rows } = await coupleNotices(before);
    assert.equal(notices.length, 1, "the couple is emailed exactly once for one answer");
    assert.equal(rows, rowsBefore + 1, "and gets exactly one in-app notice");
    for (const notice of notices) {
      assert.doesNotMatch(notice.html, RAW_MARKUP);
      assert.doesNotMatch(notice.html, /<i>Couple<\/i>/, "the couple's own display name is text too");
      assert.ok(notice.html.includes("Eve&quot;&#039;&gt;&lt;script&gt;"), "the guest name is shown, as text");
    }
  });

  test("R5: an invalid or expired link gets the same headers", async () => {
    const r = await call("GET", `/api/wedding/rsvp?token=${"0".repeat(64)}&response=accept`);
    assert.equal(r.status, 400);
    assertPageHeaders(r);
    assert.match(r.text, /Invalid or Expired RSVP Link/);
    const posted = await call("POST", "/api/wedding/rsvp", { form: { token: "0".repeat(64), response: "accept" } });
    assert.equal(posted.status, 400);
    assertPageHeaders(posted);
  });

  test("R6: a mail scanner that fetches every link in the invitation records no answer and tells the couple nothing", async () => {
    for (const [n, plusOne] of [[6, false], [7, true]] as const) {
      const { mail } = await invite(n, plusOne);
      const links = [...mail.html.matchAll(/href="https:\/\/chefsire\.test(\/api\/wedding\/rsvp\?[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
      assert.ok(links.length >= 4, `control: the invitation carries its answer links (${links.length})`);
      const mailBefore = sent.length;
      const rowsBefore = (await coupleNotices(mailBefore)).rows;
      // What Safe Links and its kind do: fetch each link, sometimes with HEAD first, in whatever order. Also the landing URL a
      // scanner could build or replay.
      for (const link of [...links, ...links.map((l) => `${l}&submitted=yes`)]) {
        for (const method of ["HEAD", "GET"]) {
          const r = await fetch(base() + link, { method, redirect: "manual", signal: AbortSignal.timeout(20_000) });
          const body = await r.text();
          assert.equal(r.status, 200, `${method} ${link}`);
          if (method === "GET") {
            // Nobody has answered, so no page may say an answer was recorded, `submitted=yes` or not: each one asks instead.
            assert.doesNotMatch(body, /has been recorded/, `GET ${link} must not claim an answer was recorded`);
            assert.match(body, /method="post" action="\/api\/wedding\/rsvp"/, `GET ${link} asks the guest to confirm`);
          }
        }
      }
      assert.deepEqual(await invitationRow(n), { rsvp_status: "pending", responded_at: null, plus_one_name: null },
        `invitation ${n} (plus-one ${plusOne}): no fetch of a link records an answer`);
      assert.deepEqual(await coupleNotices(mailBefore), { mail: [], rows: rowsBefore }, "and none tells the couple anything");
    }
  });

  test("R7: the answer page shows the stored answer; a companion is recorded only where allowed, and only when attending", async () => {
    // An invitation without a plus-one: a hand-made companion is not stored.
    const solo = await invite(8, false);
    let post = await call("POST", "/api/wedding/rsvp", { form: { token: solo.token, response: "accept", bringingGuest: "on", plusOneName: "Gatecrasher" } });
    assert.equal(post.status, 302, post.text);
    assert.deepEqual({ ...(await invitationRow(8)), responded_at: null }, { rsvp_status: "accepted", responded_at: null, plus_one_name: null });

    // An invitation with one: accepted with a companion, then declined. The decline clears the companion.
    const pair = await invite(9, true);
    post = await call("POST", "/api/wedding/rsvp", { form: { token: pair.token, response: "accept", bringingGuest: "on", plusOneName: "Sam" } });
    assert.equal((await invitationRow(9))?.plus_one_name, "Sam");
    post = await call("POST", "/api/wedding/rsvp", { form: { token: pair.token, response: "decline", bringingGuest: "on", plusOneName: "Sam" } });
    assert.deepEqual({ ...(await invitationRow(9)), responded_at: null }, { rsvp_status: "declined", responded_at: null, plus_one_name: null });

    // The URL says accept; the row says declined. The page says what the row says.
    const shown = await call("GET", `/api/wedding/rsvp?token=${pair.token}&response=accept&submitted=yes`);
    assert.equal(shown.status, 200, shown.text);
    assert.match(shown.text, /RSVP Declined!/);
    assert.doesNotMatch(shown.text, /RSVP Accepted/);
  });
}
