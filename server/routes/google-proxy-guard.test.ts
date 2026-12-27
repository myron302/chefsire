/**
 * BiteMap's billed Google proxies: open to guests, but no longer a way to spend on the server key without limit.
 *
 * `/api/google/search`, `/:placeId/details`, `/photo` and `/staticmap` each make a billed Google request on the server key. They are
 * public on purpose (BiteMap is signed-out discovery), and until 2026-12-27 nothing limited them. GPT's scope (#1536, 07:38 UTC): a
 * throttle with the existing limiter, guest discovery preserved, fail closed without a key, and proof that a refusal makes no outbound
 * call. No request here reaches Google: every outbound HTTP(S) request is recorded and refused before a socket opens.
 *
 *   P0 the real app serves the four routes under /api/google;
 *   P1 a guest's search, details, photo and static map all reach Google (they are not gated behind sign-in);
 *   P2 search and details share a per-IP budget: past it, both answer 429 rate_limited and make NO outbound request;
 *   P3 photos and static maps have their own, larger budget, untouched by searches; past it, 429 and no outbound request;
 *   P4 with no key, all four refuse before any outbound request (photo and static map with 503; search and details keep their 500).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { enumerateMethod, type Layer } from "../test-support/live-route-walk";

process.env.DATABASE_URL ||= "postgres://u:p@google-proxy-guard.invalid/none";
process.env.GOOGLE_MAPS_API_KEY = "AIzaPrxQ7xZ9pLm3vT8wK2rB5nY4hJ6dF1sA0gE";

// Every outbound request is recorded by host and refused. Loopback (this test's own server) passes.
const outbound: string[] = [];
for (const mod of [http, https] as const) {
  for (const method of ["request", "get"] as const) {
    const original = (mod as any)[method].bind(mod);
    (mod as any)[method] = (...args: any[]) => {
      const [first, second] = args;
      const options = second && typeof second === "object" && typeof second !== "function" ? second : first && typeof first === "object" && !(first instanceof URL) ? first : undefined;
      const host = options?.hostname || options?.host?.split(":")[0] || (typeof first === "string" ? new URL(first).hostname : first instanceof URL ? first.hostname : "");
      if (!host || host === "127.0.0.1" || host === "localhost") return original(...args);
      outbound.push(host);
      throw new Error(`google-proxy-guard: outbound request to ${host} refused`);
    };
  }
}

const { default: realApp } = await import("../app");
const { GOOGLE_SEARCH_LIMIT_PER_15_MIN, GOOGLE_IMAGE_LIMIT_PER_15_MIN } = await import("../middleware/rate-limit");

// `as`: a client address, through one trusted proxy hop as in production. The limiters are shared by every copy of the router (they
// live in middleware/rate-limit.ts), so a case that must not inherit another's spent budget comes from its own address.
async function serve(router: express.Router, as?: string) {
  const app = express();
  if (as) app.set("trust proxy", 1);
  app.use("/api/google", router);
  const server: Server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const ask = async (path: string) => {
    const before = outbound.length;
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/google/${path}`, { redirect: "manual", headers: as ? { "x-forwarded-for": as } : {} });
    const text = await r.text();
    return { status: r.status, text, outbound: outbound.slice(before) };
  };
  return { ask, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const SEARCH = "search?q=pizza&ll=41.76,-72.68";
const DETAILS = "ChIJfixturePlaceId/details";
const PHOTO = "photo?ref=fixture-photo-ref";
const STATIC = "staticmap?center=41.76,-72.68&markers=41.76,-72.68";

test("P0 the real app serves the four proxies under /api/google", () => {
  const stack = (realApp as unknown as { _router: { stack: Layer[] } })._router.stack;
  const gets = enumerateMethod(stack, "get").paths;
  for (const path of ["/api/google/search", "/api/google/:placeId/details", "/api/google/photo", "/api/google/staticmap"]) {
    assert.ok(gets.includes(path), `not served at ${path}`);
  }
});

test("P1-P3 guests reach Google, within two separate per-IP budgets, and a throttled call makes no outbound request", async () => {
  // A fresh copy of the router, so its limiters start empty and P0's app is untouched.
  const { googleRouter } = await import(`./google.ts?budget=${Date.now()}`);
  const { ask, close } = await serve(googleRouter);
  try {
    // P1: each proxy, as a guest, gets past the guard to Google (which this test refuses, hence the error answers).
    for (const path of [SEARCH, DETAILS, PHOTO, STATIC]) {
      const r = await ask(path);
      assert.ok(![401, 403, 429].includes(r.status), `${path} refused a guest: ${r.status} ${r.text}`);
      assert.ok(r.outbound.includes("maps.googleapis.com"), `${path} did not reach Google: ${r.outbound}`);
    }
    // P2: search and details share one budget. Two calls are spent above (one search, one details).
    for (let i = 2; i < GOOGLE_SEARCH_LIMIT_PER_15_MIN; i++) {
      const r = await ask(i % 2 ? DETAILS : SEARCH);
      assert.notEqual(r.status, 429, `throttled early, at call ${i + 1} of ${GOOGLE_SEARCH_LIMIT_PER_15_MIN}`);
    }
    for (const path of [SEARCH, DETAILS]) {
      const r = await ask(path);
      assert.equal(r.status, 429, `${path} past the budget: ${r.status} ${r.text}`);
      assert.equal(JSON.parse(r.text).error, "rate_limited");
      assert.deepEqual(r.outbound, [], `${path} past the budget still called out`);
    }
    // P3: images are untouched by the search budget, and have their own.
    for (let i = 2; i < GOOGLE_IMAGE_LIMIT_PER_15_MIN; i++) {
      const r = await ask(i % 2 ? STATIC : PHOTO);
      assert.notEqual(r.status, 429, `images throttled early, at call ${i + 1} of ${GOOGLE_IMAGE_LIMIT_PER_15_MIN}`);
      if (i === 2) assert.ok(r.outbound.includes("maps.googleapis.com"), "a photo after the search budget ran out did not reach Google");
    }
    for (const path of [PHOTO, STATIC]) {
      const r = await ask(path);
      assert.equal(r.status, 429, `${path} past the image budget: ${r.status} ${r.text}`);
      assert.deepEqual(r.outbound, [], `${path} past the budget still called out`);
    }
  } finally {
    await close();
  }
});

test("P4 with no key, every proxy refuses before any outbound request", async () => {
  const saved = process.env.GOOGLE_MAPS_API_KEY;
  delete process.env.GOOGLE_MAPS_API_KEY;
  // google.ts reads the key when it loads, so a fresh copy is loaded with none.
  const { googleRouter } = await import(`./google.ts?nokey=${Date.now()}`);
  process.env.GOOGLE_MAPS_API_KEY = saved;
  const { ask, close } = await serve(googleRouter, "198.51.100.4");
  try {
    for (const [path, status] of [[PHOTO, 503], [STATIC, 503], [SEARCH, 500], [DETAILS, 500]] as const) {
      const r = await ask(path);
      assert.equal(r.status, status, `${path}: ${r.text}`);
      assert.deepEqual(r.outbound, [], `${path} with no key still called out`);
    }
  } finally {
    await close();
  }
});
