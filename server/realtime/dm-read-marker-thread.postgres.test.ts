/**
 * A DM read marker must be a message of the thread it marks, on the socket as over HTTP.
 *
 * Before 2026-12-11 both `POST /api/dm/threads/:id/read` and the socket's `read` event stored whatever
 * `lastReadMessageId` the caller sent, so a participant could set their marker to a message of another thread, and
 * the socket then relayed that foreign id to the thread's other participants as a read receipt. The catering read
 * route already refused this (`messageInThread`); the generic paths did not. The HTTP path is held by
 * cross-member-create's `POST /api/dm/threads/:id/read` case (the attacker's own thread with the owner's message id
 * answers 400 and writes nothing). This file holds the socket path.
 *
 * Real `attachDmRealtime`, real Socket.IO clients, real PostgreSQL (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/accept-test-sessions";
import { TEST_JWT_SECRET } from "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import jwt from "jsonwebtoken";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";
import { PG_URL, connectLocalPg, ddl } from "../test-support/authz-pg-harness";
import { attachDmRealtime } from "./dmSocket";

const tokenFor = (id: string) =>
  jwt.sign({ id, av: 1, email: `${id}@chefsire.test` }, TEST_JWT_SECRET, { algorithm: "HS256", expiresIn: "5m" });

const SCHEMA = (usersDdl: string) => `
  DROP TABLE IF EXISTS catering_booking_conversations, dm_messages, dm_participants, dm_threads, users CASCADE;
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
`;

const nextEvent = (socket: ClientSocket, event: string, ms: number) =>
  new Promise<any>((resolve) => {
    const timer = setTimeout(() => { socket.off(event, on); resolve(null); }, ms);
    const on = (payload: any) => { clearTimeout(timer); socket.off(event, on); resolve(payload); };
    socket.on(event, on);
  });

if (!PG_URL) {
  test("DM read marker thread (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  test("R1 a socket read naming another thread's message is refused, writes nothing and relays nothing; one naming this thread's message is stored and relayed", async () => {
    const local = await connectLocalPg();
    const { users } = await import("../../shared/schema");
    await local.query(SCHEMA(ddl(users, "users")));
    const [reader, peer, outsider] = (await local.query(`
      INSERT INTO users(username,email,display_name) VALUES
        ('rm-reader','rm-reader@example.test','Reader'), ('rm-peer','rm-peer@example.test','Peer'), ('rm-out','rm-out@example.test','Out')
      RETURNING id`)).rows.map((r: any) => String(r.id));
    await local.query("INSERT INTO dm_threads(id) VALUES ('rm-thread'), ('rm-elsewhere')");
    await local.query(`INSERT INTO dm_participants(thread_id,user_id) VALUES ('rm-thread',$1),('rm-thread',$2),('rm-elsewhere',$1),('rm-elsewhere',$3)`, [reader, peer, outsider]);
    await local.query(`INSERT INTO dm_messages(id,thread_id,sender_id,body) VALUES ('rm-here','rm-thread',$1,'here'),('rm-there','rm-elsewhere',$2,'there')`, [peer, outsider]);
    const marker = async () => (await local.query("SELECT last_read_message_id AS m, last_read_at AS at FROM dm_participants WHERE thread_id='rm-thread' AND user_id=$1", [reader])).rows[0];

    const httpServer = http.createServer();
    attachDmRealtime(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
    const address = httpServer.address();
    const url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
    const open = (id: string) => new Promise<ClientSocket>((resolve, reject) => {
      const socket = connect(`${url}/dm`, { path: "/socket.io", transports: ["websocket"], reconnection: false, forceNew: true, auth: { token: tokenFor(id) } });
      socket.on("connect", () => resolve(socket));
      socket.on("connect_error", reject);
      setTimeout(() => reject(new Error("socket connect timeout")), 5000).unref?.();
    });
    const sockets: ClientSocket[] = [];
    try {
      const me = await open(reader); sockets.push(me);
      const them = await open(peer); sockets.push(them);
      for (const s of [me, them]) {
        const joined = nextEvent(s, "joined", 5000);
        s.emit("join", { threadId: "rm-thread" });
        assert.ok(await joined, "join");
      }

      const before = await marker();
      const refused = nextEvent(me, "error", 5000);
      const relayed = nextEvent(them, "read", 1500);
      me.emit("read", { threadId: "rm-thread", lastReadMessageId: "rm-there" });
      assert.deepEqual(await refused, { error: "message_not_in_thread" });
      assert.equal(await relayed, null, "a foreign message id was relayed to the thread's other participant");
      assert.deepEqual(await marker(), before, "a foreign message id was stored as the read marker");

      // Control: the same call with this thread's own message is stored and relayed, so the refusal above is about the id.
      const relayedOk = nextEvent(them, "read", 5000);
      me.emit("read", { threadId: "rm-thread", lastReadMessageId: "rm-here" });
      assert.deepEqual(await relayedOk, { threadId: "rm-thread", userId: reader, lastReadMessageId: "rm-here" });
      const after = await marker();
      assert.equal(after.m, "rm-here");
      assert.ok(after.at, "last_read_at is set");

      // R2: a marker that is not a string is refused, as POST /api/dm/threads/:id/read refuses it (z.string()). Before
      // 2026-12-12 the socket checked `String(marker)` against the thread and then stored and relayed the RAW value: an
      // array holding this thread's own message id passed the check, and a falsy marker skipped it altogether.
      for (const bad of [["rm-here"], 0, false, { id: "rm-here" }]) {
        const kept = await marker();
        const refusedBad = nextEvent(me, "error", 5000);
        const relayedBad = nextEvent(them, "read", 1500);
        me.emit("read", { threadId: "rm-thread", lastReadMessageId: bad });
        assert.deepEqual(await refusedBad, { error: "invalid_read" }, `marker ${JSON.stringify(bad)}`);
        assert.equal(await relayedBad, null, `marker ${JSON.stringify(bad)} was relayed`);
        assert.deepEqual(await marker(), kept, `marker ${JSON.stringify(bad)} was stored`);
      }
    } finally {
      for (const s of sockets) s.disconnect();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await local.end?.();
    }
  });
}
