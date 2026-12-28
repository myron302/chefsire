/**
 * The socket `send` event holds a message to the same rules as POST /api/dm/threads/:id/messages.
 *
 * Before: the HTTP route validated its body (text 1..8000 characters, attachments `{ name, url, type? }`), and the
 * socket event validated nothing. No client emits `send`, so it was only a second door around those rules: a message
 * about 125 times the HTTP limit (up to Socket.IO's 1 MB frame), an empty one, a non-string text, or attachments of
 * any JSON, all written to `dm_messages` as given. Measured on main at b70fb951 with this suite's payloads: every one
 * reached the membership check, which is the step before the write.
 *
 * Runs the REAL namespace over a real server with a real client. The membership lookup is injected and RECORDED, so
 * the decisive assertion is that an invalid message is refused before the server asks anything about the thread --
 * the same order the HTTP route uses (parse the body, then check membership). No database is needed: nothing valid
 * gets past a non-member refusal.
 */
import "../test-support/accept-test-sessions";
import { TEST_JWT_SECRET } from "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";

import { attachDmRealtime } from "./dmSocket";
import { dmMessageBodySchema } from "../lib/dm-message-body";

let asked: string[] = [];
let httpServer: http.Server;
let realtime: ReturnType<typeof attachDmRealtime>;
let client: ClientSocket;

test.before(async () => {
  httpServer = http.createServer();
  realtime = attachDmRealtime(httpServer, {
    isThreadParticipant: async (threadId) => {
      asked.push(String(threadId));
      return false; // a valid message stops at "forbidden": nothing is ever written
    },
  });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  const address = httpServer.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const token = jwt.sign({ id: "sender", av: 1, email: "sender@chefsire.test" }, TEST_JWT_SECRET, { algorithm: "HS256", expiresIn: "5m" });
  client = await new Promise<ClientSocket>((resolve, reject) => {
    const socket = connect(`http://127.0.0.1:${port}/dm`, { path: "/socket.io", transports: ["websocket"], reconnection: false, forceNew: true, auth: { token } });
    socket.on("connect", () => resolve(socket));
    socket.on("connect_error", reject);
  });
});

test.after(async () => {
  client.close();
  await realtime.namespace.server.close();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
});

/** Emits `send` and resolves with the server's `error` answer. */
function send(payload: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no answer within 5s")), 5_000);
    client.once("error", (answer: unknown) => {
      clearTimeout(timer);
      resolve(answer);
    });
    client.emit("send", payload);
  });
}

const THREAD = "thread-1";
const URL_OK = "https://chefsire.com/f.png";

const INVALID: [string, unknown][] = [
  ["empty text", { threadId: THREAD, text: "" }],
  ["text over 8000 characters", { threadId: THREAD, text: "x".repeat(8001) }],
  ["text near Socket.IO's frame limit", { threadId: THREAD, text: "x".repeat(900_000) }],
  ["text that is not a string", { threadId: THREAD, text: 42 }],
  ["text missing", { threadId: THREAD }],
  ["attachments not an array", { threadId: THREAD, text: "hi", attachments: "x" }],
  ["an attachment without a url", { threadId: THREAD, text: "hi", attachments: [{ name: "a" }] }],
  ["an attachment url that is not a URL", { threadId: THREAD, text: "hi", attachments: [{ name: "a", url: "not a url" }] }],
  ["an attachment that is not an object", { threadId: THREAD, text: "hi", attachments: [7] }],
  ["threadId missing", { text: "hi" }],
  ["threadId not a string", { threadId: 5, text: "hi" }],
  ["threadId empty", { threadId: "", text: "hi" }],
];

for (const [label, payload] of INVALID) {
  test(`refused before the membership check: ${label}`, async () => {
    asked = [];
    assert.deepEqual(await send(payload), { error: "invalid_message" });
    assert.deepEqual(asked, [], "the server asked nothing about the thread");
  });
}

const VALID: [string, unknown][] = [
  ["one character", { threadId: THREAD, text: "x" }],
  ["exactly 8000 characters", { threadId: THREAD, text: "x".repeat(8000) }],
  ["with attachments", { threadId: THREAD, text: "hi", attachments: [{ name: "a", url: URL_OK, type: "image/png" }] }],
  ["with an empty attachment list", { threadId: THREAD, text: "hi", attachments: [] }],
];

for (const [label, payload] of VALID) {
  test(`a valid message still reaches the membership check: ${label}`, async () => {
    asked = [];
    assert.deepEqual(await send(payload), { error: "forbidden" });
    assert.deepEqual(asked, [THREAD]);
  });
}

test("both transports use the one schema object", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const http = fs.readFileSync(path.join(here, "..", "routes", "dm.ts"), "utf8");
  const socket = fs.readFileSync(path.join(here, "dmSocket.ts"), "utf8");
  assert.match(http, /parseRequestBody\(dmMessageBodySchema, req\.body, res\)/);
  assert.match(socket, /dmMessageBodySchema\.safeParse\(payload\)/);
  assert.match(http, /parseRequestBody\(dmReadBodySchema, req\.body, res\)/);
  assert.match(socket, /dmReadBodySchema\.safeParse\(payload\)/);
  // And the schema is the one the HTTP route documented: same bounds.
  assert.equal(dmMessageBodySchema.safeParse({ text: "x".repeat(8000) }).success, true);
  assert.equal(dmMessageBodySchema.safeParse({ text: "x".repeat(8001) }).success, false);
});

/** Emits `read` and resolves with the server's `error` answer. */
function read(payload: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no answer within 5s")), 5_000);
    client.once("error", (answer: unknown) => {
      clearTimeout(timer);
      resolve(answer);
    });
    client.emit("read", payload);
  });
}

// The read marker, held to POST /api/dm/threads/:id/read's rule (a string or absent) by dmReadBodySchema. What the
// raw value used to do to the stored marker is proved against PostgreSQL in dm-read-marker-thread R2.
for (const [label, payload] of [
  ["a marker that is an array", { threadId: THREAD, lastReadMessageId: ["m-1"] }],
  ["a marker that is 0", { threadId: THREAD, lastReadMessageId: 0 }],
  ["a marker that is false", { threadId: THREAD, lastReadMessageId: false }],
  ["a marker that is an object", { threadId: THREAD, lastReadMessageId: { id: "m-1" } }],
  ["a read with no threadId", { lastReadMessageId: "m-1" }],
  ["a read whose threadId is not a string", { threadId: ["t"], lastReadMessageId: "m-1" }],
] as [string, unknown][]) {
  test(`read refused before the membership check: ${label}`, async () => {
    asked = [];
    assert.deepEqual(await read(payload), { error: "invalid_read" });
    assert.deepEqual(asked, [], "the server asked nothing about the thread");
  });
}

for (const [label, payload] of [
  ["a string marker", { threadId: THREAD, lastReadMessageId: "m-1" }],
  ["no marker", { threadId: THREAD }],
] as [string, unknown][]) {
  test(`a valid read still reaches the membership check: ${label}`, async () => {
    asked = [];
    assert.deepEqual(await read(payload), { error: "forbidden" });
    assert.deepEqual(asked, [THREAD]);
  });
}
