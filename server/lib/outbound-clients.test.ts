/**
 * The SDK clients the server talks to other sites through (OpenAI, R2/S3, SMTP) give up on a silent peer within their stated bound, and
 * nothing in the server constructs one of them except through server/lib/outbound-clients.ts.
 *
 * B1-B3 point the real factories at a local server that accepts the connection and never says a word -- the shape that hangs a request
 * forever -- with only the address swapped, so the bound tested is the production bound, retries included. They run concurrently, so the
 * file costs about as long as the slowest (S3, two 20 s attempts). B4 is the other side of the S3 bound: an upload that keeps moving for
 * longer than the silence limit must SUCCEED -- a silent-peer test alone cannot tell an inactivity timeout from an elapsed-time deadline,
 * and an elapsed-time deadline would cut off a member's slow upload (Codex, #1597).
 *
 * G1 parses every server source file and fails on `new OpenAI(`, `new S3Client(` or `.createTransport(` anywhere but the factory file: a
 * client built elsewhere would carry the SDK's defaults (OpenAI 10 min x 3 attempts, S3 no socket timeout, SMTP 10 min) and this file
 * would never see it. Parsed, not grepped, for the same reason as outbound-fetch-timeout.test.ts.
 */
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import http from "node:http";
import { Readable } from "node:stream";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import {
  OPENAI_MAX_RETRIES, OPENAI_TIMEOUT_MS, S3_MAX_ATTEMPTS, S3_SOCKET_TIMEOUT_MS, SMTP_TIMEOUTS, openAIClient, s3Client, smtpTransport,
} from "./outbound-clients";

/** A TCP server that accepts every connection and never writes or closes. */
async function silentServer() {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => { sockets.add(socket); socket.on("error", () => undefined); socket.on("close", () => sockets.delete(socket)); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as net.AddressInfo).port;
  let connections = 0;
  server.on("connection", () => { connections += 1; });
  return {
    port,
    connections: () => connections,
    close: () => new Promise<void>((resolve) => { for (const s of sockets) s.destroy(); server.close(() => resolve()); }),
  };
}

/** Runs `attempt`, which must fail; returns how long it took. */
async function failureTime(attempt: () => Promise<unknown>) {
  const started = Date.now();
  await assert.rejects(attempt);
  return Date.now() - started;
}

const SLACK_MS = 5_000;

describe("SDK clients give up on a silent peer within their bound", { concurrency: true }, () => {
  test("B1 OpenAI: one attempt, abandoned after OPENAI_TIMEOUT_MS", { timeout: OPENAI_TIMEOUT_MS + 20_000 }, async () => {
    assert.equal(OPENAI_MAX_RETRIES, 0);
    const silent = await silentServer();
    try {
      const client = openAIClient("sk-test", { baseURL: `http://127.0.0.1:${silent.port}/v1` });
      const took = await failureTime(() => client.chat.completions.create({ model: "gpt-4o-mini", messages: [{ role: "user", content: "x" }] }));
      assert.ok(took >= OPENAI_TIMEOUT_MS - 1_000 && took <= OPENAI_TIMEOUT_MS + SLACK_MS, `gave up after ${took} ms`);
      assert.equal(silent.connections(), 1, "a retry was made");
    } finally { await silent.close(); }
  });

  test("B2 S3/R2: S3_MAX_ATTEMPTS attempts of S3_SOCKET_TIMEOUT_MS silence each, then the error", { timeout: S3_MAX_ATTEMPTS * S3_SOCKET_TIMEOUT_MS + 20_000 }, async () => {
    const silent = await silentServer();
    try {
      const client = s3Client({ region: "auto", endpoint: `http://127.0.0.1:${silent.port}`, forcePathStyle: true, credentials: { accessKeyId: "x", secretAccessKey: "y" } });
      const took = await failureTime(() => client.send(new PutObjectCommand({ Bucket: "b", Key: "k", Body: "fixture" })));
      const bound = S3_MAX_ATTEMPTS * S3_SOCKET_TIMEOUT_MS;
      assert.ok(took >= S3_SOCKET_TIMEOUT_MS - 1_000 && took <= bound + SLACK_MS, `gave up after ${took} ms (bound ${bound})`);
      assert.ok(silent.connections() <= S3_MAX_ATTEMPTS, `${silent.connections()} attempts`);
    } finally { await silent.close(); }
  });

  test("B4 S3/R2: an upload still moving after S3_SOCKET_TIMEOUT_MS is not cut off -- the bound is silence, not elapsed time", { timeout: S3_SOCKET_TIMEOUT_MS + 30_000 }, async () => {
    // A peer that reads the whole body, however long it takes, then answers 200.
    let received = 0;
    const server = http.createServer((req, res) => {
      req.on("data", (chunk) => { received += chunk.length; });
      req.on("end", () => { res.writeHead(200, { ETag: '"fixture"' }); res.end(); });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    try {
      const port = (server.address() as net.AddressInfo).port;
      const client = s3Client({ region: "auto", endpoint: `http://127.0.0.1:${port}`, forcePathStyle: true, credentials: { accessKeyId: "x", secretAccessKey: "y" } });
      // One chunk a second, for longer than the silence limit allows in total.
      const chunks = Math.ceil(S3_SOCKET_TIMEOUT_MS / 1000) + 5;
      const chunk = Buffer.alloc(1024, 97);
      async function* slow() { for (let i = 0; i < chunks; i += 1) { await new Promise((r) => setTimeout(r, 1000)); yield chunk; } }
      const started = Date.now();
      await client.send(new PutObjectCommand({ Bucket: "b", Key: "k", Body: Readable.from(slow()), ContentLength: chunks * chunk.length }));
      const took = Date.now() - started;
      assert.ok(took > S3_SOCKET_TIMEOUT_MS, `finished in ${took} ms -- not a test of a transfer longer than the bound`);
      assert.ok(received >= chunks * chunk.length, `the peer received ${received} bytes`);
    } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
  });

  test("B3 SMTP: a server that never greets is abandoned after greetingTimeout, and a caller cannot switch the timeouts off", { timeout: SMTP_TIMEOUTS.greetingTimeout + 20_000 }, async () => {
    const silent = await silentServer();
    try {
      // The caller's own timeouts (0 = none) are what a careless edit to mailer.ts would pass; the factory's must win.
      const transport = smtpTransport({ host: "127.0.0.1", port: silent.port, secure: false, ignoreTLS: true, connectionTimeout: 0, greetingTimeout: 0, socketTimeout: 0 } as any);
      const took = await failureTime(() => transport.sendMail({ from: "a@test.invalid", to: "b@test.invalid", subject: "x", text: "x" }));
      assert.ok(took >= SMTP_TIMEOUTS.greetingTimeout - 1_000 && took <= SMTP_TIMEOUTS.greetingTimeout + SLACK_MS, `gave up after ${took} ms`);
      transport.close();
    } finally { await silent.close(); }
  });
});

const ROOT = join(import.meta.dirname, "..");
const FACTORY = join(ROOT, "lib", "outbound-clients.ts");

/** Server code that runs in the server: the same set outbound-fetch-timeout.test.ts guards. */
function serverSources(dir = ROOT): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (["node_modules", "test-support", "scripts", "__tests__"].includes(name)) continue;
      out.push(...serverSources(path));
    } else if (/\.(ts|mts|cts)$/.test(name) && !/\.(test|spec)\.[mc]?ts$/.test(name) && !name.endsWith(".d.ts")) {
      out.push(path);
    }
  }
  return out;
}

const CLIENT_CLASSES = new Set(["OpenAI", "S3Client"]);

export function clientConstructions(fileName: string, source: string): string[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const at = (node: ts.Node) => `${fileName}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const visit = (node: ts.Node) => {
    if (ts.isNewExpression(node)) {
      const name = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : "";
      if (CLIENT_CLASSES.has(name)) found.push(`${at(node)} new ${name}(`);
    }
    if (ts.isCallExpression(node)) {
      const name = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : "";
      if (name === "createTransport") found.push(`${at(node)} createTransport(`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

test("G0 the guard sees the shapes it is for", () => {
  assert.equal(clientConstructions("x.ts", `const a = new OpenAI({ apiKey });`).length, 1);
  assert.equal(clientConstructions("x.ts", `const a = new sdk.S3Client({});`).length, 1);
  assert.equal(clientConstructions("x.ts", `const t = nodemailer.createTransport({\n host });`).length, 1);
  assert.equal(clientConstructions("x.ts", `const t = createTransport({});`).length, 1);
  assert.equal(clientConstructions("x.ts", `const a = openAIClient(key); const t = smtpTransport({});`).length, 0);
});

test("G1 no server file builds an OpenAI, S3 or SMTP client except through outbound-clients.ts", () => {
  const files = serverSources();
  assert.ok(files.length > 200, `only ${files.length} server files found -- the walk is broken`);
  assert.ok(files.includes(FACTORY), "the factory itself is not in the walk");
  const outside = files.filter((f) => f !== FACTORY).flatMap((f) => clientConstructions(relative(ROOT, f), readFileSync(f, "utf8")));
  assert.deepEqual(outside, [], "build these through server/lib/outbound-clients.ts so they carry its timeouts");
  // And the factory really does construct all three, so G1 is not vacuous.
  assert.equal(clientConstructions("outbound-clients.ts", readFileSync(FACTORY, "utf8")).length, 3);
});
