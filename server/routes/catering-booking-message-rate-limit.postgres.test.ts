/**
 * A catering booking message spends the SAME per-member message budget as a direct message (server/lib/dm-send-limit.ts).
 *
 * Why this exists. #1776 limited POST /api/dm/threads/:id/messages and the socket `send` with one budget per member, and left
 * POST /api/catering/bookings/:id/messages open. That route writes the same rows (a booking conversation is a dm_threads row, its
 * messages are dm_messages rows, and each one notifies the counterpart), so it was a third, unlimited door to the same write.
 *
 *  R1 a member who has spent the budget on direct messages is refused a booking message (429, Retry-After, the client's own
 *     `message` field, nothing written), and the reverse: booking messages spend what a direct message then lacks.
 *  R2 a send refused for another reason, or answered as a duplicate of an accepted one, spends nothing.
 *  R3 out of budget, someone who is not a party to the booking is still told 404: the limit comes after the booking check.
 *  R4 out of budget, a retry of an already-accepted send still gets its message back, not a 429.
 *
 * Real HTTP, the real app, real SQL, on the production-shaped database (CS_TEST_PG_URL; skipped otherwise). Each test uses its own
 * members, because the budget lives in this process for its whole life.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { testAuthHeader } from "../test-support/auth-test-env";

const PG_URL = process.env.CS_TEST_PG_URL;

if (!PG_URL) {
  test("booking message rate limit (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "booking_msg_limit");
  const local = new pg.Pool({ ...scratch.config, max: 8 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@booking-msg-limit.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  const { makeInsert } = await import("../test-support/fixture-insert");
  const { DM_MESSAGE_LIMITS } = await import("../lib/dm-send-limit");
  const insert = makeInsert(local);
  const PER_MINUTE = DM_MESSAGE_LIMITS[0].limit;

  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  });
  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  async function post(path: string, as: string, body: unknown) {
    const res = await fetch(base() + path, {
      method: "POST", signal: AbortSignal.timeout(20_000),
      headers: { ...testAuthHeader(as), "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text: text.slice(0, 300), retryAfter: res.headers.get("retry-after") };
  }
  async function members(n: number) {
    const ids: string[] = [];
    for (let i = 0; i < n; i += 1) {
      const id = `rl-${randomUUID().slice(0, 12)}`;
      await insert("users", { id, username: id, email: `${id}@test.invalid`, display_name: `Member ${id}` });
      ids.push(id);
    }
    return ids;
  }
  async function booking(provider: string, customer: string, status = "confirmed") {
    const eventDate = new Date(Date.now() + 30 * 86400_000);
    const inquiry = await insert("catering_inquiries", { customer_id: customer, chef_id: provider, event_date: eventDate, message: "Rate-limit inquiry", status: "accepted" });
    return (await insert("catering_bookings", {
      inquiry_id: inquiry.id, provider_id: provider, customer_id: customer, event_date: eventDate.toISOString().slice(0, 10),
      event_type: "Rate-limit event", status, agreed_price: "100.00", currency: "USD",
    })).id as string;
  }
  const bookingMessage = (id: string, as: string, text: string, clientRequestId?: string) =>
    post(`/api/catering/bookings/${id}/messages`, as, clientRequestId ? { text, clientRequestId } : { text });
  const written = async (sender: string) => Number((await local.query(`SELECT count(*)::int AS n FROM dm_messages WHERE sender_id = $1`, [sender])).rows[0].n);
  async function dmThread(a: string, b: string) {
    const created = await post("/api/dm/threads", a, { participantIds: [b] });
    assert.equal(created.status, 200, created.text);
    return created.json.threadId as string;
  }

  test("R1 one budget for every message a member writes: direct messages spend what a booking message then lacks, and the reverse", async () => {
    const [sender, other] = await members(2);
    const id = await booking(sender, other);
    const thread = await dmThread(sender, other);
    for (let i = 0; i < PER_MINUTE; i += 1) assert.equal((await post(`/api/dm/threads/${thread}/messages`, sender, { text: `dm ${i}` })).status, 200, `direct message ${i}`);
    const refused = await bookingMessage(id, sender, "one too many");
    assert.equal(refused.status, 429, `a booking message was a way around the direct-message budget: ${refused.text}`);
    assert.equal(refused.json?.code, "rate_limited");
    // BookingCommunication.tsx shows `message` to the member.
    assert.match(String(refused.json?.message), /too quickly/);
    assert.ok(Number(refused.retryAfter) >= 1, `no Retry-After: ${refused.retryAfter}`);
    assert.equal(await written(sender), PER_MINUTE, "a refused booking message was written");

    const [customer, provider] = await members(2);
    const other2 = await booking(provider, customer);
    const thread2 = await dmThread(customer, provider);
    for (let i = 0; i < PER_MINUTE; i += 1) assert.equal((await bookingMessage(other2, customer, `booking ${i}`)).status, 201, `booking message ${i}`);
    assert.equal((await bookingMessage(other2, customer, "over")).status, 429);
    const dm = await post(`/api/dm/threads/${thread2}/messages`, customer, { text: "and by direct message" });
    assert.equal(dm.status, 429, `booking messages did not spend the shared budget: ${dm.text}`);
    assert.equal(await written(customer), PER_MINUTE);
  });

  test("R2 a send that writes nothing spends nothing: a closed booking's refusal, and a retry answered as a duplicate", async () => {
    const [provider, customer] = await members(2);
    const closed = await booking(provider, customer, "cancelled");
    const open = await booking(provider, customer);
    for (let i = 0; i < PER_MINUTE + 5; i += 1) {
      const r = await bookingMessage(closed, customer, `closed ${i}`);
      assert.equal(r.status, 409, `a send to a closed booking: ${r.text}`);
    }
    const once = randomUUID();
    const first = await bookingMessage(open, customer, "once", once);
    assert.equal(first.status, 201, first.text);
    for (let i = 0; i < PER_MINUTE + 5; i += 1) {
      const again = await bookingMessage(open, customer, "once", once);
      assert.equal(again.status, 200, again.text);
      assert.equal(again.json?.duplicate, true);
    }
    // Only the one accepted send has been spent.
    for (let i = 1; i < PER_MINUTE; i += 1) assert.equal((await bookingMessage(open, customer, `fresh ${i}`)).status, 201, `message ${i}: a refused or duplicate send spent the budget`);
    assert.equal((await bookingMessage(open, customer, "over")).status, 429);
  });

  test("R3 out of budget, a member who is not a party to the booking is still told 404", async () => {
    const [sender, other, provider, customer] = await members(4);
    const mine = await booking(sender, other);
    const theirs = await booking(provider, customer);
    for (let i = 0; i < PER_MINUTE; i += 1) assert.equal((await bookingMessage(mine, sender, `m ${i}`)).status, 201);
    assert.equal((await bookingMessage(mine, sender, "over")).status, 429);
    const stranger = await bookingMessage(theirs, sender, "not my booking");
    assert.equal(stranger.status, 404, `the limit answered before the booking check, so it says the booking exists: ${stranger.text}`);
  });

  test("R4 out of budget, a retry of an accepted send gets its message back rather than a 429", async () => {
    const [provider, customer] = await members(2);
    const id = await booking(provider, customer);
    const firstRequest = randomUUID();
    const accepted = await bookingMessage(id, provider, "first", firstRequest);
    assert.equal(accepted.status, 201, accepted.text);
    for (let i = 1; i < PER_MINUTE; i += 1) assert.equal((await bookingMessage(id, provider, `m ${i}`)).status, 201);
    assert.equal((await bookingMessage(id, provider, "over")).status, 429);
    const retry = await bookingMessage(id, provider, "first", firstRequest);
    assert.equal(retry.status, 200, `a retry of a delivered message was refused, so the member is shown a failure for it: ${retry.text}`);
    assert.equal(retry.json?.duplicate, true);
    assert.equal(retry.json?.message?.id, accepted.json?.message?.id);
    const unknown = await bookingMessage(id, provider, "never sent", randomUUID());
    assert.equal(unknown.status, 429, "a token that names no accepted send is not a way around the budget");
    assert.equal(await written(provider), PER_MINUTE);
  });
}
