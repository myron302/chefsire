/**
 * A request body the app-wide parsers refuse is answered as the caller's mistake, never echoed, and never written to the log.
 *
 * Measured on `main` at 37ebc0df (2026-12-25): malformed JSON, a body over 2 MB, too many form fields, an unknown charset and an unknown
 * content encoding were each answered 500 "Internal Server Error" by app.ts's last error handler, with none of the server-page headers.
 * And that handler logged `console.error("[ERROR]", err)`: for malformed JSON, body-parser's SyntaxError carries `.body`, the whole raw
 * request, so `POST /api/auth/reset-password` with one stray comma wrote the member's reset token into the server log, and the staff
 * portal's login wrote the password the same way.
 *
 *  B0  the classifier: only body-parser's own kinds with their own 4xx status are refusals; its 5xx stream faults, look-alikes with
 *      another status, and anything else are not;
 *  B1  each kind of refusal, on the token-bearing auth routes: the exact 4xx, a fixed body with no part of the request in it, JSON, and
 *      the server-page headers;
 *  B2  for every request in B1 and B3, nothing logged carries the request's canary (which is in the body, and in B3 in the path too),
 *      and the refusal WAS logged, by kind, so this is not passing because the request never reached the handler;
 *  B3  every POST, PUT, PATCH and DELETE route the live app serves, called with malformed JSON holding a canary (in the body, and in
 *      every path parameter): 400 with the fixed body. The staff portal's routes are called on its own host;
 *  B4  a well-formed body is untouched: a probe route right after the parsers receives exactly the body sent, and rawBody is the
 *      exact bytes (the Square signature checks read it).
 *
 * No database: the pool's two doors are replaced by ones that fail, as in error-detail-sweep.test.ts. A parser refusal happens before
 * any route runs, so nothing here should reach them at all, and B3 asserts that it did not.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { inspect } from "node:util";
import type { AddressInfo } from "node:net";
import { request as httpRequest, type Server } from "node:http";
// Imported before the app: it records mount paths as routers register.
import { enumerateMethod, type Layer } from "../test-support/live-route-walk";
import { classifyBodyParseRefusal, markParserErrors } from "../lib/body-parse-refusal";

const CANARY = `cs_body_canary_${randomBytes(6).toString("hex")}`;
// V8 quotes only about ten characters around a JSON fault, and body-parser copies the charset and content-encoding header values into
// its messages, so a long canary can never show whether the parser's MESSAGE reached the log. This one is short enough to be quoted
// whole, is placed right at the fault and in those header values, and is matched case-insensitively (body-parser upper-cases a charset).
// Found by the independent review on #1908: with only the long canary, logging the message stayed green.
const SHORT = `Q${randomBytes(3).toString("hex")}z`;
const OPS = "ops.body-parse-refusal.invalid";
process.env.OPS_HOST = OPS;
process.env.DATABASE_URL = "postgres://u:p@body-parse-refusal.invalid/none";
const { pool } = await import("../db/index");
let queries = 0;
(pool as any).query = async () => { queries += 1; throw new Error("no database in this test"); };
(pool as any).connect = async () => { queries += 1; throw new Error("no database in this test"); };

// Everything the process writes to the console while a request is handled, formatted the way the console would format it (so an error's
// `.body` property is included, as it was in production).
const logged: string[] = [];
const real = { error: console.error, warn: console.warn, log: console.log, info: console.info, debug: console.debug };
for (const k of Object.keys(real) as (keyof typeof real)[]) {
  (console as any)[k] = (...args: unknown[]) => { logged.push(args.map((a) => (typeof a === "string" ? a : inspect(a, { depth: 6 }))).join(" ")); };
}

const { default: app } = await import("../app");
const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;

let server: Server;
const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
test.before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
});
test.after(async () => {
  Object.assign(console, real);
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const FIXED = {
  400: "The request body could not be read.",
  413: "The request body is too large.",
  415: "The request body's encoding is not supported.",
} as const;

type Sent = { status: number; text: string; headers: Record<string, string | string[] | undefined>; log: string };
// node:http rather than fetch, because fetch will not send a Host header of the caller's choosing, and the staff portal lives on its own host.
async function send(method: string, path: string, headers: Record<string, string>, body: string | Buffer, host?: string): Promise<Sent> {
  logged.length = 0;
  const { port } = server.address() as AddressInfo;
  const payload = typeof body === "string" ? Buffer.from(body) : body;
  const res = await new Promise<{ status: number; text: string; headers: Sent["headers"] }>((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, method, path, headers: { ...headers, "content-length": String(payload.length), ...(host ? { host } : {}) }, timeout: 15_000 }, (r) => {
      const chunks: Buffer[] = [];
      r.on("data", (c) => chunks.push(c));
      r.on("end", () => resolve({ status: r.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8"), headers: r.headers }));
      r.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end(payload);
  });
  // The handler logs synchronously before answering, so the line is already captured.
  return { ...res, log: logged.join("\n") };
}

function assertRefused(name: string, r: Sent, status: 400 | 413 | 415, type: string) {
  assert.equal(r.status, status, `${name}: status ${r.status} ${r.text.slice(0, 200)}`);
  assert.deepEqual(JSON.parse(r.text), { error: FIXED[status] }, `${name}: body`);
  assert.match(String(r.headers["content-type"] ?? ""), /^application\/json/, `${name}: content type`);
  assert.equal(r.headers["cache-control"], "no-store", `${name}: cache-control`);
  assert.equal(r.headers["referrer-policy"], "no-referrer", `${name}: referrer-policy`);
  assert.equal(r.headers["x-content-type-options"], "nosniff", `${name}: nosniff`);
  assert.match(String(r.headers["content-security-policy"] ?? ""), /default-src 'none'/, `${name}: CSP`);
  assert.ok(!r.text.includes(CANARY), `${name}: the answer echoes the request`);
  // B2, for this request: the refusal was logged by kind, and nothing logged carries the request.
  assert.ok(r.log.includes(`[request body refused] ${type} (${status})`), `${name}: refusal not logged by kind: ${r.log.slice(0, 300)}`);
  assert.ok(!r.log.includes(CANARY), `${name}: the log carries the request: ${r.log.slice(0, 400)}`);
  assert.ok(!r.log.toLowerCase().includes(SHORT.toLowerCase()), `${name}: the log carries the request (short canary): ${r.log.slice(0, 400)}`);
  assert.ok(!r.text.toLowerCase().includes(SHORT.toLowerCase()), `${name}: the answer echoes the request (short canary)`);
}

// What a wrapped parser passes on: run the error through markParserErrors exactly as app.ts does.
function fromParser(err: unknown): unknown {
  let out: unknown;
  markParserErrors((_req, _res, next) => next(err))({} as any, {} as any, (e?: unknown) => { out = e; });
  return out;
}

test("B0 only what a wrapped parser passed on is a refusal; its 4xx are the caller's, its 5xx stay the server's", () => {
  const e = (type: unknown, status: unknown) => Object.assign(new Error("x"), { type, status, statusCode: status });
  assert.deepEqual(classifyBodyParseRefusal(fromParser(e("entity.parse.failed", 400))), { status: 400, kind: "entity.parse.failed", error: FIXED[400], clientFault: true });
  assert.equal(classifyBodyParseRefusal(fromParser(e("entity.too.large", 413)))?.status, 413);
  assert.equal(classifyBodyParseRefusal(fromParser(e("charset.unsupported", 415)))?.status, 415);
  assert.deepEqual(classifyBodyParseRefusal(fromParser(e("entity.verify.failed", 403))), { status: 403, kind: "entity.verify.failed", error: "The request body was refused.", clientFault: true });
  // A 4xx with no message of its own is answered as the generic 400, not with its own status.
  assert.deepEqual(classifyBodyParseRefusal(fromParser(e("x.other", 422))), { status: 400, kind: "x.other", error: FIXED[400], clientFault: true });
  // zlib's error for a gzip body that does not inflate: body-parser gives it a status and no type.
  assert.deepEqual(classifyBodyParseRefusal(fromParser(Object.assign(new Error("incorrect header check"), { code: "Z_DATA_ERROR", status: 400 }))), { status: 400, kind: "Z_DATA_ERROR", error: FIXED[400], clientFault: true });
  // body-parser's own server-side faults stay server errors.
  assert.deepEqual(classifyBodyParseRefusal(fromParser(e("stream.not.readable", 500))), { status: 500, kind: "stream.not.readable", error: "Internal Server Error", clientFault: false });
  assert.equal(classifyBodyParseRefusal(fromParser(new Error("no status")))?.status, 500);
  // A kind that is not a short identifier is not logged as given.
  assert.equal(classifyBodyParseRefusal(fromParser(e(`x ${CANARY} y`, 400)))?.kind, "unknown");
  // NOT from a parser: a route's error that looks exactly like body-parser's is not downgraded to a client error.
  assert.equal(classifyBodyParseRefusal(e("entity.parse.failed", 400)), null);
  assert.equal(classifyBodyParseRefusal(Object.assign(new SyntaxError("x"), { type: "entity.parse.failed", status: 400, body: CANARY })), null);
  assert.equal(classifyBodyParseRefusal(null), null);
  assert.equal(classifyBodyParseRefusal("entity.parse.failed"), null);
  // A parser that passes nothing on passes nothing on.
  assert.equal(fromParser(undefined), undefined);
});

test("B1 each kind of refused body, on the token-bearing auth routes, is a fixed 4xx with the server-page headers", async () => {
  const json = { "content-type": "application/json" };
  const form = { "content-type": "application/x-www-form-urlencoded" };
  for (const path of ["/api/auth/reset-password", "/api/auth/verify-email", "/api/auth/login"]) {
    assertRefused(`${path} malformed JSON`, await send("POST", path, json, `{"token":"${CANARY}","password":"${CANARY}",`), 400, "entity.parse.failed");
    // V8 quotes the text near the fault in its message: the canary is right at it.
    assertRefused(`${path} JSON with a bad token`, await send("POST", path, json, `{"token":${CANARY}}`), 400, "entity.parse.failed");
    // body-parser's strict mode: a primitive at top level is refused before JSON.parse, with the text in the message.
    assertRefused(`${path} top-level string`, await send("POST", path, json, `"${CANARY}"`), 400, "entity.parse.failed");
    assertRefused(`${path} over 2 MB`, await send("POST", path, json, `{"token":"${CANARY}","pad":"${"a".repeat(2 * 1024 * 1024 + 10)}"}`), 413, "entity.too.large");
    assertRefused(`${path} too many form fields`, await send("POST", path, form, `token=${CANARY}&` + Array.from({ length: 1001 }, (_, i) => `f${i}=1`).join("&")), 413, "parameters.too.many");
    assertRefused(`${path} unknown charset`, await send("POST", path, { "content-type": "application/json; charset=x-unknown" }, `{"token":"${CANARY}"}`), 415, "charset.unsupported");
    assertRefused(`${path} unknown content encoding`, await send("POST", path, { ...json, "content-encoding": "x-unknown" }, `{"token":"${CANARY}"}`), 415, "encoding.unsupported");
    // The short canary, where the parser's message would quote it: at a JSON fault, as a strict-mode top-level string, and in the two
    // header values body-parser copies into its messages.
    assertRefused(`${path} short secret at the fault`, await send("POST", path, json, `{"t":"x","p":${SHORT}}`), 400, "entity.parse.failed");
    assertRefused(`${path} short top-level string`, await send("POST", path, json, `"${SHORT}"`), 400, "entity.parse.failed");
    assertRefused(`${path} short secret as the charset`, await send("POST", path, { "content-type": `application/json; charset=${SHORT}` }, `{"t":"x"}`), 415, "charset.unsupported");
    assertRefused(`${path} short secret as the content encoding`, await send("POST", path, { ...json, "content-encoding": SHORT }, `{"t":"x"}`), 415, "encoding.unsupported");
    // A gzip body that does not inflate.
    assertRefused(`${path} broken gzip`, await send("POST", path, { ...json, "content-encoding": "gzip" }, Buffer.from(`\x1f\x8b\x08\x00${CANARY}`, "latin1")), 400, "Z_DATA_ERROR");
  }
});

test("B3 every write route of the live app, the staff portal's on its own host, refuses malformed JSON with the fixed 400", { timeout: 10 * 60_000 }, async () => {
  const METHODS = ["post", "put", "patch", "delete"] as const;
  const routes = [...new Set(METHODS.flatMap((m) => enumerateMethod(stack, m).paths.map((p) => `${m.toUpperCase()} ${p}`)))].sort();
  // MEASURED 2026-12-25: 434 write routes, the staff portal's 18 included. A floor, so a walk that stops seeing routers cannot pass by calling nothing.
  assert.ok(routes.length >= 400, `only ${routes.length} write routes found -- the walk stopped seeing routers`);
  const before = queries;
  const failures: string[] = [];
  for (const route of routes) {
    const [method, path] = route.split(" ");
    // The staff portal's API exists only on its own host (lib/ops-host); everywhere else it is a 404 by design.
    const host = path.startsWith("/api/ops/") ? OPS : undefined;
    // The canary is in every path parameter too: some paths carry a token (`/shared/:token`, `/gifts/:token`), so the log must not
    // carry the path either.
    const url = path.replace(/:[A-Za-z_]+(\([^)]*\))?/g, () => CANARY);
    let r: Sent;
    try {
      r = await send(method, url, { "content-type": "application/json" }, `{"token":"${CANARY}",`, host);
    } catch (error) {
      failures.push(`${route}: no answer (${String(error).slice(0, 80)})`);
      continue;
    }
    try {
      assertRefused(route, r, 400, "entity.parse.failed");
    } catch (error) {
      failures.push(String((error as Error).message).split("\n")[0].slice(0, 240));
    }
  }
  assert.ok(routes.some((r) => r === "POST /api/ops/auth/login"), "the staff portal's login is not among the routes walked");
  assert.deepEqual(failures, [], `${failures.length} of ${routes.length} write routes did not refuse a malformed body as the caller's mistake`);
  // A refusal happens before any route runs.
  assert.equal(queries, before, "a refused body reached the database");
});

test("B4 a well-formed body is untouched: the route receives exactly what was sent, and rawBody is the exact bytes", async () => {
  // A probe route spliced in directly after the two parsers, so it sees what every real route sees (Square's signature checks read
  // rawBody). The independent review on #1908 found the first B4 passed with the wrapper emptying every body and with rawBody removed.
  const appStack = (app as unknown as { _router: { stack: Array<{ handle: any }> } })._router.stack;
  const nameOf = (l: { handle: any }) => (l.handle?.[Symbol.for("chefsire.asyncOriginal")] ?? l.handle)?.name;
  const at = appStack.findIndex((l) => nameOf(l) === "urlencodedParserMarked");
  assert.ok(at > 0 && nameOf(appStack[at - 1]) === "jsonParserMarked", `the two wrapped parsers are not where app.ts puts them: ${appStack.map(nameOf).join(", ")}`);
  const express = (await import("express")).default;
  const probe = express.Router();
  probe.post("/__body-echo", (req, res) => res.json({ body: req.body, rawBody: (req as any).rawBody ?? null }));
  app.use(probe);
  const layer = appStack.pop()!;
  appStack.splice(at + 1, 0, layer);
  try {
    const json = JSON.stringify({ token: "abc", n: 2, nested: { a: [1, "é"] } });
    const j = await send("POST", "/__body-echo", { "content-type": "application/json; charset=utf-8" }, json);
    assert.equal(j.status, 200, j.text);
    assert.deepEqual(JSON.parse(j.text), { body: JSON.parse(json), rawBody: json });
    const form = "token=abc&n=2&x%5By%5D=%C3%A9";
    const f = await send("POST", "/__body-echo", { "content-type": "application/x-www-form-urlencoded" }, form);
    assert.equal(f.status, 200, f.text);
    assert.deepEqual(JSON.parse(f.text), { body: { token: "abc", n: "2", x: { y: "é" } }, rawBody: form });
    assert.ok(!j.log.includes("[request body refused]") && !f.log.includes("[request body refused]"), "a well-formed body was logged as refused");
  } finally {
    appStack.splice(appStack.indexOf(layer), 1);
  }
  // And a real route still answers a well-formed body in its own words.
  const r = await send("POST", "/api/auth/verify-email", { "content-type": "application/json" }, JSON.stringify({ token: "short" }));
  assert.notEqual(r.status, 500);
  assert.ok(!Object.values(FIXED).some((m) => r.text.includes(m)), `a well-formed body was refused: ${r.status} ${r.text.slice(0, 200)}`);
});
