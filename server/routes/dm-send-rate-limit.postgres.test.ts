/**
 * One member's direct messages are rate limited, by ONE budget shared by POST /api/dm/threads/:id/messages and the
 * socket `send` event, and new conversations by a second budget (server/lib/dm-send-limit.ts).
 *
 * Before 2026-12-18 neither transport had any limit: a member could write messages, and a notification row per
 * recipient per message, as fast as the server took them, and open a conversation with every member in turn.
 *
 * Real dm router over HTTP, real `attachDmRealtime` with a real Socket.IO client, real PostgreSQL (CS_TEST_PG_URL;
 * skipped otherwise). Each test uses its own members, because the budget lives in this process for its whole life.
 */
import "../test-support/accept-test-sessions";
import { TEST_JWT_SECRET, testAuthHeader } from "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";
import { PG_URL, connectLocalPg, ddl } from "../test-support/authz-pg-harness";
import { createSlidingWindowLimiter, DM_MESSAGE_LIMITS, DM_NEW_RECIPIENT_LIMITS, DM_NEW_THREAD_LIMITS } from "../lib/dm-send-limit";

const PER_MINUTE = DM_MESSAGE_LIMITS[0].limit;
const NEW_THREADS_PER_HOUR = DM_NEW_THREAD_LIMITS[0].limit;
const NEW_PEOPLE_PER_HOUR = DM_NEW_RECIPIENT_LIMITS[0].limit;

test("L0 the sliding window counts what was taken, refuses at the limit with a real wait, and gives back what was released", () => {
  const limiter = createSlidingWindowLimiter([{ ms: 60_000, limit: 3 }, { ms: 3_600_000, limit: 5 }]);
  const t0 = 1_000_000;
  const a = limiter.take("m", t0);
  assert.ok(a.ok);
  assert.ok(limiter.take("m", t0 + 1).ok);
  assert.ok(limiter.take("m", t0 + 2).ok);
  const refused = limiter.take("m", t0 + 3);
  assert.equal(refused.ok, false);
  assert.equal(!refused.ok && refused.retryAfterSeconds, 60, "the wait is until the oldest of the three leaves the minute");
  assert.ok(limiter.take("other", t0 + 3).ok, "one member's budget is not another's");
  if (a.ok) { a.release(); a.release(); }
  assert.ok(limiter.take("m", t0 + 4).ok, "a released unit is spendable again");
  assert.equal(limiter.take("m", t0 + 5).ok, false, "a double release gave back two units");
  // Held now: t0+1, t0+2, t0+4. The minute clears; the hour still holds them, so two more fit (4th and 5th) and the 6th is refused.
  assert.ok(limiter.take("m", t0 + 61_000).ok);
  assert.ok(limiter.take("m", t0 + 61_001).ok);
  const hourly = limiter.take("m", t0 + 61_002);
  assert.equal(hourly.ok, false, "the hourly window was not enforced");
  assert.ok(!hourly.ok && hourly.retryAfterSeconds > 60 * 50, "the hourly wait is about an hour, not a minute");
});

test("L0b a take can cost several units at once, is refused whole when they do not all fit, and gives them all back", () => {
  const limiter = createSlidingWindowLimiter([{ ms: 60_000, limit: 5 }]);
  const t0 = 2_000_000;
  const three = limiter.take("g", t0, 3);
  assert.ok(three.ok);
  const tooMany = limiter.take("g", t0 + 1, 3);
  assert.equal(tooMany.ok, false, "3 + 3 units fitted a budget of 5");
  assert.ok(limiter.take("g", t0 + 2, 2).ok, "the remaining 2 units were not available after a refused take");
  assert.equal(limiter.take("g", t0 + 3, 1).ok, false);
  if (three.ok) three.release();
  assert.ok(limiter.take("g", t0 + 4, 3).ok, "a released 3-unit take gave back fewer than 3");
  assert.equal(limiter.take("h", t0, 6).ok, false, "a take larger than the whole budget was allowed");
});

const SCHEMA = (usersDdl: string, notificationsDdl: string) => `
  DROP TABLE IF EXISTS notifications, catering_booking_conversations, dm_messages, dm_participants, dm_threads, users CASCADE;
  ${usersDdl};
  CREATE TABLE dm_threads(id varchar PRIMARY KEY DEFAULT gen_random_uuid(),is_group boolean NOT NULL DEFAULT false,
    title text,created_at timestamp NOT NULL DEFAULT now());
  CREATE TABLE dm_participants(id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_id varchar NOT NULL, user_id varchar NOT NULL,role text NOT NULL DEFAULT 'member',
    last_read_message_id varchar,last_read_at timestamp,notifications_muted boolean NOT NULL DEFAULT false,
    created_at timestamp DEFAULT now());
  CREATE TABLE dm_messages(id varchar PRIMARY KEY DEFAULT gen_random_uuid(),thread_id varchar NOT NULL,
    sender_id varchar NOT NULL,body text NOT NULL,attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamp DEFAULT now());
  CREATE TABLE catering_booking_conversations(booking_id varchar PRIMARY KEY,thread_id varchar UNIQUE);
  ${notificationsDdl};
`;

const tokenFor = (id: string) =>
  jwt.sign({ id, av: 1, email: `${id}@chefsire.test` }, TEST_JWT_SECRET, { algorithm: "HS256", expiresIn: "5m" });

const nextEvent = (socket: ClientSocket, event: string, ms: number) =>
  new Promise<any>((resolve) => {
    const timer = setTimeout(() => { socket.off(event, on); resolve(null); }, ms);
    const on = (payload: any) => { clearTimeout(timer); socket.off(event, on); resolve(payload); };
    socket.on(event, on);
  });

if (!PG_URL) {
  test("DM send rate limit (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  let local: any;
  let api: http.Server;
  let sockets: http.Server;
  let base = "";
  let socketUrl = "";
  const open: ClientSocket[] = [];
  let seq = 0;

  test.before(async () => {
    local = await connectLocalPg();
    const { users, notifications } = await import("../../shared/schema");
    await local.query(SCHEMA(ddl(users, "users"), ddl(notifications, "notifications")));
    const { default: dmRouter } = await import("./dm");
    const { attachDmRealtime } = await import("../realtime/dmSocket");
    const app = express();
    app.use(express.json());
    app.use("/api/dm", dmRouter);
    api = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => api.once("listening", () => resolve()));
    base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    sockets = http.createServer();
    attachDmRealtime(sockets);
    await new Promise<void>((resolve) => sockets.listen(0, "127.0.0.1", () => resolve()));
    socketUrl = `http://127.0.0.1:${(sockets.address() as AddressInfo).port}`;
  });

  test.after(async () => {
    for (const s of open) s.disconnect();
    await new Promise<void>((resolve) => api.close(() => resolve()));
    await new Promise<void>((resolve) => sockets.close(() => resolve()));
    await local?.end?.();
  });

  const members = async (n: number) => {
    const ids: string[] = [];
    for (let i = 0; i < n; i += 1) {
      seq += 1;
      const name = `rl-${process.pid}-${seq}`;
      ids.push(String((await local.query(`INSERT INTO users(username,email,display_name) VALUES ($1,$2,$1) RETURNING id`, [name, `${name}@example.test`])).rows[0].id));
    }
    return ids;
  };
  const thread = async (...participants: string[]) => {
    seq += 1;
    const id = `rl-thread-${process.pid}-${seq}`;
    await local.query("INSERT INTO dm_threads(id) VALUES ($1)", [id]);
    for (const p of participants) await local.query("INSERT INTO dm_participants(thread_id,user_id) VALUES ($1,$2)", [id, p]);
    return id;
  };
  const post = async (path: string, userId: string, payload: unknown) => {
    const response = await fetch(base + path, {
      method: "POST",
      headers: { ...testAuthHeader(userId), "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { status: response.status, retryAfter: response.headers.get("retry-after"), data: await response.json() as any };
  };
  const messagesFrom = async (sender: string) =>
    Number((await local.query("SELECT count(*)::int AS n FROM dm_messages WHERE sender_id = $1", [sender])).rows[0].n);
  const notificationsFor = async (recipient: string) =>
    Number((await local.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1", [recipient])).rows[0].n);
  const socketFor = (id: string) => new Promise<ClientSocket>((resolve, reject) => {
    const socket = connect(`${socketUrl}/dm`, { path: "/socket.io", transports: ["websocket"], reconnection: false, forceNew: true, auth: { token: tokenFor(id) } });
    socket.on("connect", () => { open.push(socket); resolve(socket); });
    socket.on("connect_error", reject);
    setTimeout(() => reject(new Error("socket connect timeout")), 5000).unref?.();
  });
  /** Emits `send` and resolves with the server's answer: the sender's own `message` echo, or its `error`. */
  const socketSend = (socket: ClientSocket, threadId: string, text: string) => new Promise<{ kind: "message" | "error"; payload: any }>((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error("no answer to send within 5s")); }, 5000);
    const onMessage = (payload: any) => { cleanup(); resolve({ kind: "message", payload }); };
    const onError = (payload: any) => { cleanup(); resolve({ kind: "error", payload }); };
    const cleanup = () => { clearTimeout(timer); socket.off("message", onMessage); socket.off("error", onError); };
    socket.on("message", onMessage);
    socket.on("error", onError);
    socket.emit("send", { threadId, text });
  });

  test("L1 over HTTP, a member's message past the per-minute budget is refused 429 with Retry-After, writes nothing and alerts no one; another member is unaffected", async () => {
    const [sender, recipient, other] = await members(3);
    const t = await thread(sender, recipient, other);
    for (let i = 0; i < PER_MINUTE; i += 1) {
      const ok = await post(`/api/dm/threads/${t}/messages`, sender, { text: `m${i}` });
      assert.equal(ok.status, 200, `message ${i} within the budget: ${JSON.stringify(ok.data)}`);
    }
    assert.equal(await messagesFrom(sender), PER_MINUTE);
    const alertsBefore = await notificationsFor(recipient);
    const refused = await post(`/api/dm/threads/${t}/messages`, sender, { text: "one too many" });
    assert.equal(refused.status, 429, JSON.stringify(refused.data));
    assert.equal(refused.data.code, "rate_limited");
    assert.ok(Number(refused.retryAfter) >= 1 && Number(refused.retryAfter) <= 60, `Retry-After ${refused.retryAfter}`);
    assert.equal(await messagesFrom(sender), PER_MINUTE, "a refused message was written");
    assert.equal(await notificationsFor(recipient), alertsBefore, "a refused message alerted its recipient");
    const otherSends = await post(`/api/dm/threads/${t}/messages`, other, { text: "I am not the sender" });
    assert.equal(otherSends.status, 200, "one member's budget refused another member");
  });

  test("L2 the socket and HTTP share one budget: a member cannot get past the HTTP limit by switching to the socket, or back", async () => {
    const [sender, recipient] = await members(2);
    const t = await thread(sender, recipient);
    const half = Math.floor(PER_MINUTE / 2);
    for (let i = 0; i < half; i += 1) assert.equal((await post(`/api/dm/threads/${t}/messages`, sender, { text: `h${i}` })).status, 200);
    const socket = await socketFor(sender);
    const joined = nextEvent(socket, "joined", 5000);
    socket.emit("join", { threadId: t });
    assert.ok(await joined, "join");
    for (let i = half; i < PER_MINUTE; i += 1) {
      const answer = await socketSend(socket, t, `s${i}`);
      assert.equal(answer.kind, "message", `socket message ${i} within the budget: ${JSON.stringify(answer.payload)}`);
    }
    assert.equal(await messagesFrom(sender), PER_MINUTE);
    const overSocket = await socketSend(socket, t, "over, by socket");
    assert.equal(overSocket.kind, "error");
    assert.equal(overSocket.payload?.error, "rate_limited", JSON.stringify(overSocket.payload));
    const overHttp = await post(`/api/dm/threads/${t}/messages`, sender, { text: "over, by HTTP" });
    assert.equal(overHttp.status, 429, JSON.stringify(overHttp.data));
    assert.equal(await messagesFrom(sender), PER_MINUTE, "a message past the shared budget was written");
  });

  test("L3 a member out of budget who is not in the thread is still told 'forbidden', on both transports: the limit is no oracle and comes after the participant check", async () => {
    const [sender, recipient, stranger1, stranger2] = await members(4);
    const mine = await thread(sender, recipient);
    const theirs = await thread(stranger1, stranger2);
    for (let i = 0; i < PER_MINUTE; i += 1) assert.equal((await post(`/api/dm/threads/${mine}/messages`, sender, { text: `x${i}` })).status, 200);
    assert.equal((await post(`/api/dm/threads/${mine}/messages`, sender, { text: "over" })).status, 429);
    const http403 = await post(`/api/dm/threads/${theirs}/messages`, sender, { text: "not my thread" });
    assert.equal(http403.status, 403, JSON.stringify(http403.data));
    const socket = await socketFor(sender);
    const answer = await socketSend(socket, theirs, "not my thread");
    assert.deepEqual(answer, { kind: "error", payload: { error: "forbidden" } });
  });

  test("L4 a message that is refused for another reason spends nothing: the budget counts messages written", async () => {
    const [sender, recipient] = await members(2);
    const t = await thread(sender, recipient);
    const booked = await thread(sender, recipient);
    await local.query("INSERT INTO catering_booking_conversations(booking_id,thread_id) VALUES ($1,$2)", [`rl-booking-${booked}`, booked]);
    for (let i = 0; i < PER_MINUTE + 5; i += 1) {
      const refused = await post(`/api/dm/threads/${booked}/messages`, sender, { text: `b${i}` });
      assert.notEqual(refused.status, 200);
      assert.notEqual(refused.status, 429, "a refused booking-thread message spent the budget");
    }
    for (let i = 0; i < PER_MINUTE; i += 1) {
      assert.equal((await post(`/api/dm/threads/${t}/messages`, sender, { text: `ok${i}` })).status, 200, `message ${i}`);
    }
  });

  test("L5 new conversations have their own budget; past it, a new one is refused 429 and creates nothing, and a conversation the member already has still opens", async () => {
    const [starter, ...others] = await members(NEW_THREADS_PER_HOUR + 2);
    const opened: string[] = [];
    for (let i = 0; i < NEW_THREADS_PER_HOUR; i += 1) {
      const created = await post("/api/dm/threads", starter, { participantIds: [others[i]] });
      assert.equal(created.status, 200, `conversation ${i}: ${JSON.stringify(created.data)}`);
      assert.equal(created.data.reused, false);
      opened.push(created.data.threadId);
    }
    const threadsBefore = Number((await local.query("SELECT count(*)::int AS n FROM dm_threads")).rows[0].n);
    const refused = await post("/api/dm/threads", starter, { participantIds: [others[NEW_THREADS_PER_HOUR]] });
    assert.equal(refused.status, 429, JSON.stringify(refused.data));
    assert.equal(refused.data.code, "rate_limited");
    assert.ok(Number(refused.retryAfter) >= 1);
    assert.equal(Number((await local.query("SELECT count(*)::int AS n FROM dm_threads")).rows[0].n), threadsBefore, "a refused conversation was created");
    const reopened = await post("/api/dm/threads", starter, { participantIds: [others[0]] });
    assert.equal(reopened.status, 200, `a member out of new-conversation budget could not open one they already have: ${JSON.stringify(reopened.data)}`);
    assert.equal(reopened.data.reused, true);
    assert.equal(reopened.data.threadId, opened[0]);
    // Messages are a separate budget: the member can still write in a conversation they have.
    assert.equal((await post(`/api/dm/threads/${opened[0]}/messages`, starter, { text: "still here" })).status, 200);
  });

  test("L4b a message refused INSIDE the write (a sender closed after signing in) gives its unit back, on both transports", async () => {
    // The refusal L4 exercises comes before the budget is touched. This one comes after: the participant and booking checks
    // pass, the unit is taken, and the write transaction then refuses the closed sender. Without the give-back, a closed
    // sender's attempts would be answered 429 after the budget, not 409.
    const [sender, recipient] = await members(2);
    const t = await thread(sender, recipient);
    const socket = await socketFor(sender); // connected while still active, as a socket opened before a closure stays
    await local.query("INSERT INTO account_status(user_id,status,reason) VALUES($1,'closed','Closed for L4b')", [sender]);
    try {
      for (let i = 0; i < PER_MINUTE + 5; i += 1) {
        const refused = await post(`/api/dm/threads/${t}/messages`, sender, { text: `c${i}` });
        assert.equal(refused.status, 409, `attempt ${i}: a write refused inside the transaction spent the budget: ${JSON.stringify(refused.data)}`);
      }
      for (let i = 0; i < PER_MINUTE + 5; i += 1) {
        const answer = await socketSend(socket, t, `s${i}`);
        assert.equal(answer.kind, "error");
        assert.notEqual(answer.payload?.error, "rate_limited", `socket attempt ${i}: a refused write spent the budget`);
      }
      assert.equal(await messagesFrom(sender), 0);
    } finally {
      await local.query("DELETE FROM account_status WHERE user_id = $1", [sender]);
    }
    // Reopened, the member has their whole budget: none of the refused attempts was counted.
    for (let i = 0; i < PER_MINUTE; i += 1) {
      assert.equal((await post(`/api/dm/threads/${t}/messages`, sender, { text: `after${i}` })).status, 200, `message ${i} after reopening`);
    }
  });

  test("L5b a group counts every person put into it: groups cannot reach more people than one-to-one conversations can", async () => {
    const people = await members(NEW_PEOPLE_PER_HOUR + 12);
    const [starter, ...others] = people;
    const big = Math.floor(NEW_PEOPLE_PER_HOUR * 0.6);
    const first = await post("/api/dm/threads", starter, { participantIds: others.slice(0, big), isGroup: true });
    assert.equal(first.status, 200, JSON.stringify(first.data));
    const threadsBefore = Number((await local.query("SELECT count(*)::int AS n FROM dm_threads")).rows[0].n);
    const second = await post("/api/dm/threads", starter, { participantIds: others.slice(big, big * 2), isGroup: true });
    assert.equal(second.status, 429, `a second group took the member past ${NEW_PEOPLE_PER_HOUR} new people an hour: ${JSON.stringify(second.data)}`);
    assert.equal(second.data.code, "rate_limited");
    assert.equal(Number((await local.query("SELECT count(*)::int AS n FROM dm_threads")).rows[0].n), threadsBefore, "a refused group was created");
    // What remains of the people budget is still usable, one person at a time (up to the conversation budget, which the
    // first group spent one unit of).
    for (let i = 0; i < Math.min(NEW_PEOPLE_PER_HOUR - big, NEW_THREADS_PER_HOUR - 1); i += 1) {
      const one = await post("/api/dm/threads", starter, { participantIds: [others[big + i]] });
      assert.equal(one.status, 200, `person ${i} within the remaining budget: ${JSON.stringify(one.data)}`);
    }
  });

  test("L6 reopening an existing conversation spends nothing from the new-conversation budget", async () => {
    const [starter, friend, ...others] = await members(NEW_THREADS_PER_HOUR + 2);
    const first = await post("/api/dm/threads", starter, { participantIds: [friend] });
    assert.equal(first.status, 200);
    for (let i = 0; i < NEW_THREADS_PER_HOUR * 2; i += 1) {
      const again = await post("/api/dm/threads", starter, { participantIds: [friend] });
      assert.equal(again.status, 200);
      assert.equal(again.data.reused, true);
    }
    for (let i = 0; i < NEW_THREADS_PER_HOUR - 1; i += 1) {
      assert.equal((await post("/api/dm/threads", starter, { participantIds: [others[i]] })).status, 200, `new conversation ${i} after reopening`);
    }
  });
}
