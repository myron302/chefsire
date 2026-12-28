/**
 * `GET /api/meal-planner/ai/debug-status` is public (no sign-in), so it may say whether the OpenAI key is loaded and nothing else.
 *
 * Until 2026-12-27 (`…KhTBgx`) it answered anyone the key's first 7 characters, NODE_ENV and the server's working directory. For an
 * older `sk-` key that is four characters of the secret itself; the directory names the host's file layout. The boot log already says
 * whether the key is set, so the route keeps only that.
 *
 * The real router, unauthenticated, with a distinctive canary key. (The real app answers every `/api/meal-planner` path 503 until the
 * advanced planner's tables are ready, which needs a database; D0 proves instead that the real app serves this router at that path.)
 *   D0 the real app's GET routes include /api/meal-planner/ai/debug-status;
 *   D1 with a key, the answer is exactly { hasKey: true }, and holds no 4-character piece of the key, no cwd and no NODE_ENV;
 *   D2 with no key (or only whitespace), it is exactly { hasKey: false }.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
// Imported before the app: it records mount paths as routers register.
import { enumerateMethod, type Layer } from "../test-support/live-route-walk";

process.env.DATABASE_URL ||= "postgres://u:p@debug-status.invalid/none";
const KEY = "sk-cnryQ7xZ9pLm3vT8wK2rB5nY4hJ6dF1sA0gE";

const { default: realApp } = await import("../app");
const { default: router } = await import("./meal-nutrition-ai");
const app = express();
app.use("/api/meal-planner", router);
let server: Server;
test.before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
});
test.after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });

test("D0 the real app serves this route at /api/meal-planner/ai/debug-status", () => {
  const stack = (realApp as unknown as { _router: { stack: Layer[] } })._router.stack;
  const gets = enumerateMethod(stack, "get").paths;
  assert.ok(gets.length > 100, `the walk saw only ${gets.length} GET paths`);
  assert.ok(gets.includes("/api/meal-planner/ai/debug-status"), "not served at /api/meal-planner/ai/debug-status");
});

async function ask(): Promise<{ status: number; text: string }> {
  const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/meal-planner/ai/debug-status`, { redirect: "manual" });
  return { status: r.status, text: await r.text() };
}

test("D1 with a key loaded, a stranger learns only that it is loaded", async () => {
  const saved = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = KEY;
  try {
    const { status, text } = await ask();
    assert.equal(status, 200, text);
    assert.deepEqual(JSON.parse(text), { hasKey: true });
    const pieces: string[] = [];
    for (let i = 0; i + 4 <= KEY.length; i++) if (text.includes(KEY.slice(i, i + 4))) pieces.push(KEY.slice(i, i + 4));
    assert.deepEqual(pieces, [], "the answer carries part of the key");
    assert.ok(!text.includes(process.cwd()), "the answer names the server's directory");
    assert.doesNotMatch(text, /nodeEnv|NODE_ENV|cwd|keyPrefix|"test"|"production"/i, "the answer describes the environment");
  } finally {
    if (saved === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = saved;
  }
});

test("D2 with no key, or only whitespace, it says so and nothing else", async () => {
  const saved = process.env.OPENAI_API_KEY;
  try {
    for (const value of [undefined, "   "]) {
      if (value === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = value;
      const { status, text } = await ask();
      assert.equal(status, 200, text);
      assert.deepEqual(JSON.parse(text), { hasKey: false }, `with OPENAI_API_KEY=${JSON.stringify(value)}`);
    }
  } finally {
    if (saved === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = saved;
  }
});
