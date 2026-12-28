/**
 * A failure inside a DM socket handler is answered with a fixed code, never with the error's own text.
 *
 * Until 2026-12-19 `join`, `send` and `read` answered `socket.emit("error", { error: e?.message || "join failed" })`, so a database
 * failure sent the driver's message -- host, role, table and constraint names -- to the connected member. The notification socket was
 * fixed the same way earlier (notification-socket-error-disclosure.test.ts); this is its sibling, and the socket half of
 * routes/error-detail-sweep.test.ts.
 *
 * The real namespace over a real server with a real client. The membership lookup is injected and throws, which is the first database
 * call each of the three handlers makes after validating its payload.
 */
import "../test-support/accept-test-sessions";
import { TEST_JWT_SECRET } from "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import jwt from "jsonwebtoken";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";

import { attachDmRealtime } from "./dmSocket";

const SECRET = 'relation "dm_participants_canary" does not exist; connect ECONNREFUSED ep-private-host.neon.tech:5432 role "neondb_owner"';
let asked = 0;
let httpServer: http.Server;
let realtime: ReturnType<typeof attachDmRealtime>;
let client: ClientSocket;

test.before(async () => {
  httpServer = http.createServer();
  realtime = attachDmRealtime(httpServer, {
    isThreadParticipant: async () => {
      asked += 1;
      throw Object.assign(new Error(SECRET), { code: "42P01" });
    },
  });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
  const address = httpServer.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const token = jwt.sign({ id: "member", av: 1, email: "member@chefsire.test" }, TEST_JWT_SECRET, { algorithm: "HS256", expiresIn: "5m" });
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

function answerTo(event: string, payload: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer to ${event} within 5s`)), 5_000);
    client.once("error", (answer: unknown) => {
      clearTimeout(timer);
      resolve(answer);
    });
    client.emit(event, payload);
  });
}

test("join, send and read answer a database failure with a fixed code and none of its text", async () => {
  const quiet = console.error;
  console.error = () => undefined;
  try {
    const cases: Array<[string, unknown, string]> = [
      ["join", { threadId: "thread-1" }, "join failed"],
      ["send", { threadId: "thread-1", text: "hello" }, "send failed"],
      ["read", { threadId: "thread-1" }, "read failed"],
    ];
    for (const [event, payload, expected] of cases) {
      const before = asked;
      const body = await answerTo(event, payload);
      // The handler did reach the failing lookup: a refusal before it (a payload this suite got wrong) would also carry no secret.
      assert.equal(asked, before + 1, `${event} never reached the membership lookup`);
      assert.deepEqual(body, { error: expected }, event);
      for (const leaked of ["dm_participants_canary", "ECONNREFUSED", "neon.tech", "neondb_owner"]) {
        assert.ok(!JSON.stringify(body).includes(leaked), `${event} leaked ${leaked}`);
      }
    }
  } finally {
    console.error = quiet;
  }
});
