/**
 * What the two public Google key routes tell a stranger. Both need no sign-in.
 *
 * Until 2026-12-27:
 *   - `GET /api/google/diagnostics` answered the server key's LENGTH as well as whether it was set;
 *   - `GET /api/google/maps-script` answered the server key ITSELF. That key is the one `server/routes/google.ts` uses for billed
 *     server-side calls (Places search and details, geocoding, photos, static maps). Server-side calls carry no browser referrer, so
 *     the key cannot be restricted to chefsire.com pages, and anyone who fetched it could spend on it.
 *
 * Now the browser gets its own key, GOOGLE_MAPS_BROWSER_KEY, which Myron restricts in Google Cloud, and nothing else: without a usable
 * one (unset, blank, or the server key itself), `/maps-script` fails closed with a generic 503 (GPT's decision, 2026-12-27 07:38 UTC).
 *
 *   G0 the real app serves both routes at /api/google/…;
 *   G1 diagnostics with both keys: exactly { ok, hasKey: true, hasBrowserKey: true, note }, no length, no 4-character piece of either key;
 *   G2 diagnostics with neither key (or whitespace for the browser key): both false;
 *   G3 maps-script with a browser key answers exactly the browser key, and no 4-character piece of the server key;
 *   G4 maps-script with no usable browser key (unset, empty, whitespace, or equal to the server key, padded or not) is a generic 503,
 *      not cached, naming no key, length or setting;
 *   G5 the same with neither key;
 *   G6 with only a browser key, maps-script serves it, and diagnostics says the server key is missing.
 * G1 and G3 check the headers as well as the body, G3 that the key is never cached as public, and G4/G5 that a refusal is never cached.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
// Imported before the app: it records mount paths as routers register.
import { enumerateMethod, type Layer } from "../test-support/live-route-walk";

process.env.DATABASE_URL ||= "postgres://u:p@google-key-exposure.invalid/none";
const SERVER_KEY = "AIzaSrvQ7xZ9pLm3vT8wK2rB5nY4hJ6dF1sA0gE";
const BROWSER_KEY = "AIzaBrwM4cN8qR2tV6yX0zA3dG7jK1mP5sU9wC";

const { default: realApp } = await import("../app");
const { googleRouter } = await import("./google");
const app = express();
app.use("/api/google", googleRouter);
let server: Server;
test.before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
});
test.after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });

// `text` is the body; `headers` is every response header as "name: value" lines, so a key in a header is caught too (a fresh agent's
// mutations put the server key in X-Key and ETag, and its length in a header, and the body-only checks passed all three).
async function ask(path: string): Promise<{ status: number; text: string; headers: string; cacheControl: string | null }> {
  const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/google/${path}`, { redirect: "manual" });
  const headers = [...r.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n");
  return { status: r.status, text: await r.text(), headers, cacheControl: r.headers.get("cache-control") };
}

async function withKeys<T>(keys: { server?: string; browser?: string }, run: () => Promise<T>): Promise<T> {
  const saved = { server: process.env.GOOGLE_MAPS_API_KEY, browser: process.env.GOOGLE_MAPS_BROWSER_KEY };
  const put = (name: string, value: string | undefined) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; };
  put("GOOGLE_MAPS_API_KEY", keys.server);
  put("GOOGLE_MAPS_BROWSER_KEY", keys.browser);
  try { return await run(); } finally { put("GOOGLE_MAPS_API_KEY", saved.server); put("GOOGLE_MAPS_BROWSER_KEY", saved.browser); }
}

function piecesOf(key: string, text: string): string[] {
  const found: string[] = [];
  // From index 4: every Google key starts "AIza", so that prefix says nothing about which key it is.
  for (let i = 4; i + 4 <= key.length; i++) if (text.includes(key.slice(i, i + 4))) found.push(key.slice(i, i + 4));
  return found;
}

test("G0 the real app serves diagnostics and maps-script under /api/google", () => {
  const stack = (realApp as unknown as { _router: { stack: Layer[] } })._router.stack;
  const gets = enumerateMethod(stack, "get").paths;
  assert.ok(gets.length > 100, `the walk saw only ${gets.length} GET paths`);
  for (const path of ["/api/google/diagnostics", "/api/google/maps-script"]) assert.ok(gets.includes(path), `not served at ${path}`);
});

test("G1 diagnostics says whether each key is set, and nothing about either key", async () => {
  await withKeys({ server: SERVER_KEY, browser: BROWSER_KEY }, async () => {
    const { status, text } = await ask("diagnostics");
    assert.equal(status, 200, text);
    const body = JSON.parse(text);
    assert.deepEqual(Object.keys(body).sort(), ["hasBrowserKey", "hasKey", "note", "ok"]);
    assert.equal(body.ok, true);
    assert.equal(body.hasKey, true);
    assert.equal(body.hasBrowserKey, true);
    assert.equal(typeof body.note, "string");
    assert.doesNotMatch(text, new RegExp(`\\b(${SERVER_KEY.length}|${BROWSER_KEY.length})\\b`), "the answer carries a key's length");
    assert.deepEqual(piecesOf(SERVER_KEY, text), [], "the answer carries part of the server key");
    assert.deepEqual(piecesOf(BROWSER_KEY, text), [], "the answer carries part of the browser key");
    const { headers } = await ask("diagnostics");
    for (const key of [SERVER_KEY, BROWSER_KEY]) {
      assert.deepEqual(piecesOf(key, headers), [], `a header carries part of a key:\n${headers}`);
      assert.doesNotMatch(headers, new RegExp(`:\\s*${key.length}\\s*$`, "m"), `a header carries a key's length:\n${headers}`);
    }
  });
});

test("G2 diagnostics with neither key says both are missing", async () => {
  for (const browser of [undefined, "   "]) {
    await withKeys({ browser }, async () => {
      const { status, text } = await ask("diagnostics");
      assert.equal(status, 200, text);
      const body = JSON.parse(text);
      assert.equal(body.hasKey, false, text);
      assert.equal(body.hasBrowserKey, false, `with GOOGLE_MAPS_BROWSER_KEY=${JSON.stringify(browser)}: ${text}`);
    });
  }
});

test("G3 with a browser key, maps-script answers that key and never the server key", async () => {
  await withKeys({ server: SERVER_KEY, browser: BROWSER_KEY }, async () => {
    const { status, text } = await ask("maps-script");
    assert.equal(status, 200, text);
    assert.equal(text, BROWSER_KEY);
    assert.deepEqual(piecesOf(SERVER_KEY, text), [], "maps-script carries part of the server key");
    const { headers, cacheControl } = await ask("maps-script");
    assert.deepEqual(piecesOf(SERVER_KEY, headers), [], `a header carries part of the server key:\n${headers}`);
    assert.match(cacheControl ?? "", /\bprivate\b/, "a shared cache may keep the key");
  });
  // Padded in Plesk: the browser key is trimmed, not padded through, and still preferred.
  await withKeys({ server: SERVER_KEY, browser: ` ${BROWSER_KEY}\n` }, async () => {
    const { status, text } = await ask("maps-script");
    assert.equal(status, 200, text);
    assert.equal(text, BROWSER_KEY);
  });
});

// Fail closed (GPT, #1536, 2026-12-27 07:38 UTC): with no usable browser key, the server key is never served instead.
function assertUnavailable(r: { status: number; text: string; headers: string; cacheControl: string | null }, label: string) {
  assert.equal(r.status, 503, `${label}: ${r.text}`);
  assert.deepEqual(JSON.parse(r.text), { error: "maps_unavailable", message: "The map is not available right now." }, label);
  assert.match(r.cacheControl ?? "", /no-store/, `${label}: a refusal must not be cached`);
  for (const key of [SERVER_KEY, BROWSER_KEY]) {
    assert.deepEqual(piecesOf(key, `${r.headers}\n${r.text}`), [], `${label}: the refusal carries part of a key`);
    assert.doesNotMatch(r.text, new RegExp(`\\b${key.length}\\b`), `${label}: the refusal carries a key's length`);
  }
  assert.doesNotMatch(r.text, /GOOGLE_|_API_KEY|_BROWSER_KEY|Plesk|process\.env|\.env\b/, `${label}: the refusal names a setting`);
}

test("G4 without a usable browser key, maps-script refuses and never serves the server key", async () => {
  const cases: Array<[string, string | undefined]> = [
    ["unset", undefined], ["empty", ""], ["whitespace", "   "],
    ["the server key itself", SERVER_KEY], ["the server key, padded", `  ${SERVER_KEY}\n`],
  ];
  for (const [label, browser] of cases) {
    await withKeys({ server: SERVER_KEY, browser }, async () => assertUnavailable(await ask("maps-script"), `browser key ${label}`));
  }
});

test("G6 with only a browser key, maps-script serves it and diagnostics says the server key is missing", async () => {
  await withKeys({ browser: BROWSER_KEY }, async () => {
    const script = await ask("maps-script");
    assert.equal(script.status, 200, script.text);
    assert.equal(script.text, BROWSER_KEY);
    const diag = await ask("diagnostics");
    const body = JSON.parse(diag.text);
    assert.equal(body.hasKey, false, diag.text);
    assert.equal(body.hasBrowserKey, true, diag.text);
  });
});

test("G5 with neither key, maps-script refuses the same way", async () => {
  await withKeys({}, async () => assertUnavailable(await ask("maps-script"), "neither key"));
});
