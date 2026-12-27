/**
 * What the two public Google key routes tell a stranger. Both need no sign-in.
 *
 * Until 2026-12-27:
 *   - `GET /api/google/diagnostics` answered the server key's LENGTH as well as whether it was set;
 *   - `GET /api/google/maps-script` answered the server key ITSELF. That key is the one `server/routes/google.ts` uses for billed
 *     server-side calls (Places search and details, geocoding, photos, static maps). Server-side calls carry no browser referrer, so
 *     the key cannot be restricted to chefsire.com pages, and anyone who fetched it could spend on it.
 *
 * Now the browser can be given its own key, GOOGLE_MAPS_BROWSER_KEY, which Myron restricts in Google Cloud. With it set, the server key
 * never leaves the server. Without it, `/maps-script` still serves the server key (G4), so the maps keep working until the browser key
 * exists; G4 records that fallback as today's behaviour, and is the line to change if the fallback is ever closed.
 *
 *   G0 the real app serves both routes at /api/google/…;
 *   G1 diagnostics with both keys: exactly { ok, hasKey: true, hasBrowserKey: true, note }, no length, no 4-character piece of either key;
 *   G2 diagnostics with neither key (or whitespace for the browser key): both false;
 *   G3 maps-script with a browser key answers exactly the browser key, and no 4-character piece of the server key;
 *   G4 maps-script with no browser key (unset or whitespace) answers the server key, as before;
 *   G5 maps-script with neither key is the same 500 as before, naming no key;
 *   G6 with only a browser key, maps-script serves it, and diagnostics says the server key is missing.
 * G1 and G3 check the headers as well as the body, and G3/G4 that the key is never cached as public.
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

test("G4 without a browser key, maps-script still answers the server key (today's fallback)", async () => {
  for (const browser of [undefined, "", "   "]) {
    await withKeys({ server: SERVER_KEY, browser }, async () => {
      const { status, text } = await ask("maps-script");
      assert.equal(status, 200, text);
      assert.equal(text, SERVER_KEY, `with GOOGLE_MAPS_BROWSER_KEY=${JSON.stringify(browser)}`);
      const { cacheControl } = await ask("maps-script");
      assert.match(cacheControl ?? "", /\bprivate\b/, "a shared cache may keep the server key");
    });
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

test("G5 with neither key, maps-script is the same 500 as before", async () => {
  await withKeys({}, async () => {
    const { status, text } = await ask("maps-script");
    assert.equal(status, 500);
    assert.equal(text, "GOOGLE_MAPS_API_KEY not configured");
  });
});
