/**
 * No socket event a signed-in member can send may exit the server.
 *
 * server/index.ts answers `unhandledRejection` and `uncaughtException` with `process.exit(1)`. Socket.IO consumes
 * neither a listener's synchronous throw nor the promise an async listener returns. Every DM and notification
 * handler destructured its payload in its parameter list, which runs BEFORE the handler's own try/catch, so one
 * `socket.emit("join")` with no payload -- or `null` -- from any signed-in member's browser console restarted
 * ChefSire for everyone. Measured on main at b70fb951, before the fix:
 *
 *   dm join / send / read           -> unhandledRejection ("Cannot destructure property 'threadId' of 'undefined'")
 *   dm leave (a sync listener)      -> uncaughtException  (same TypeError)
 *   notifications mark_read         -> unhandledRejection
 *   notifications get_recent        -> unhandledRejection ("Cannot read properties of undefined (reading 'limit')")
 *
 * The source-text guard in dm-socket-safety.test.ts ("every async listener has a try/catch") was satisfied by all
 * of these, because the throw happened before the `try`. So this suite does not read source. It connects real
 * clients to the REAL namespaces, asks each server-side socket which events it actually listens for, and sends
 * every one of them a set of malformed payloads. A listener added later is covered without editing this file.
 */
import "../test-support/accept-test-sessions";
import { TEST_JWT_SECRET } from "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import jwt from "jsonwebtoken";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";

import { attachDmRealtime } from "./dmSocket";
import { attachNotificationRealtime } from "./notificationSocket";

/** What would have reached server/index.ts's exit handlers while this suite ran. */
const escaped: string[] = [];
const onRejection = (error: unknown) => escaped.push(`unhandledRejection: ${(error as Error)?.message ?? String(error)}`);
const onException = (error: unknown) => escaped.push(`uncaughtException: ${(error as Error)?.message ?? String(error)}`);

/** Socket.IO's own lifecycle events, which a client cannot emit. */
const RESERVED = new Set(["disconnect", "disconnecting", "error", "newListener", "removeListener"]);

/**
 * The events each namespace must expose. Pinned, so this suite cannot pass by enumerating nothing: an event removed
 * or renamed fails here, and an event ADDED is still emitted below because the list sent is read from the server.
 */
const EXPECTED = {
  "/dm": ["join", "leave", "read", "send", "typing"],
  "/notifications": ["get_recent", "get_unread_count", "mark_all_read", "mark_read"],
} as const;

/** Payloads a hostile or buggy client can send. `undefined` is `socket.emit(event)` with no argument. */
const MALFORMED: unknown[] = [undefined, null, 0, 1, "", "x", true, [], {}, { threadId: null }, { notificationId: 7 }, { limit: "x" }];

let httpServer: http.Server;
let dm: ReturnType<typeof attachDmRealtime>;
let notifications: ReturnType<typeof attachNotificationRealtime>;
let url = "";
const clients: ClientSocket[] = [];

const tokenFor = (id: string) =>
  jwt.sign({ id, av: 1, email: `${id}@chefsire.test` }, TEST_JWT_SECRET, { algorithm: "HS256", expiresIn: "5m" });

function open(namespace: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const socket = connect(`${url}${namespace}`, {
      path: "/socket.io",
      transports: ["websocket"],
      reconnection: false,
      forceNew: true,
      auth: { token: tokenFor("member-who-sends-garbage") },
    });
    socket.on("connect", () => {
      clients.push(socket);
      resolve(socket);
    });
    socket.on("connect_error", reject);
  });
}

/** Resolves with the first of `expect` the server sends on this socket, which proves it is still serving it. */
function roundTrip(socket: ClientSocket, send: () => void, ...expect: string[]): Promise<{ event: string; payload: unknown }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`none of ${expect.join(", ")} within 5s`)), 5_000);
    const listeners = expect.map((event) => {
      const listener = (payload: unknown) => {
        clearTimeout(timer);
        for (const [name, fn] of listeners) socket.off(name, fn);
        resolve({ event, payload });
      };
      socket.on(event, listener);
      return [event, listener] as const;
    });
    send();
  });
}

test.before(async () => {
  process.on("unhandledRejection", onRejection);
  process.on("uncaughtException", onException);
  httpServer = http.createServer();
  // No membership: every DM handler stops at "forbidden" once its payload has been read, so nothing here needs a
  // database. The defect is in reading the payload, which happens before any of that.
  dm = attachDmRealtime(httpServer, { isThreadParticipant: async () => false });
  notifications = attachNotificationRealtime(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  const address = httpServer.address();
  url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});

test.after(async () => {
  for (const socket of clients) socket.close();
  await dm.namespace.server.close();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  process.off("unhandledRejection", onRejection);
  process.off("uncaughtException", onException);
});

for (const namespace of Object.keys(EXPECTED) as (keyof typeof EXPECTED)[]) {
  test(`${namespace}: every event a client can send survives every malformed payload`, async () => {
    const client = await open(namespace);
    const live = namespace === "/dm" ? dm.namespace : notifications.namespace;
    const serverSide = live.sockets.get(client.id!);
    assert.ok(serverSide, "the server-side socket for this client exists");

    const events = serverSide.eventNames().map(String).filter((name: string) => !RESERVED.has(name)).sort();
    assert.deepEqual(events, [...EXPECTED[namespace]].sort(), "the events this namespace listens for");

    const errors: unknown[] = [];
    client.on("error", (payload: unknown) => errors.push(payload));

    for (const event of events) {
      for (const payload of MALFORMED) {
        const before = escaped.length;
        if (payload === undefined) client.emit(event);
        else client.emit(event, payload);
        // A listener's throw is synchronous with the packet; its rejection settles within a few ticks. Give both
        // time to surface before deciding none did.
        await new Promise((resolve) => setTimeout(resolve, 25));
        assert.deepEqual(escaped.slice(before), [], `${namespace} "${event}" with ${JSON.stringify(payload) ?? "no payload"} escaped to the process`);
        assert.equal(client.connected, true, `${namespace} "${event}" with ${JSON.stringify(payload) ?? "no payload"} dropped the connection`);
      }
    }

    // The connection is still SERVED, not merely open: the server answers a fresh request on it after all of that.
    if (namespace === "/dm") {
      const refusal = await roundTrip(client, () => client.emit("join", { threadId: "after-the-garbage" }), "error");
      assert.deepEqual(refusal, { event: "error", payload: { error: "forbidden" } });
    } else {
      // With a database this is the count; without one (locally) the handler's own bounded error. Either is an
      // answer from a server that is still running.
      const answer = await roundTrip(client, () => client.emit("get_unread_count"), "unread_count", "error");
      assert.ok(answer.payload && typeof answer.payload === "object");
    }

    // The client was told something went wrong each time a payload could not be read, rather than left waiting.
    assert.ok(errors.length > 0, "malformed payloads were answered");
    // And never with the underlying exception text.
    for (const error of errors) assert.equal(/destructure|Cannot read properties/i.test(JSON.stringify(error)), false, JSON.stringify(error));
  });
}
