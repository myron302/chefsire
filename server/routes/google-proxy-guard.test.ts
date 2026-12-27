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
 *   P4 with no key, all four refuse before any outbound request (photo and static map with 503; search and details keep their 500);
 *   P5 under production's own trust setting (lib/proxy-trust's default, one hop), a client cannot escape its budget by putting other
 *      addresses in X-Forwarded-For: the budget follows the entry the nearest proxy appended, and another client keeps its own;
 *   P6 IPv6 clients are grouped by /56 (the limiter's default), so rotating addresses inside one allocation shares one budget, another
 *      /56 has its own, and an IPv4-mapped IPv6 address shares its IPv4 address's budget;
 *   P7 once a client's budget is spent, no other spelling of the same request walks around it: HEAD, a trailing slash, upper case, a
 *      doubled slash or an encoded path, each refused (or never routed) with no outbound request.
 *
 * What these do NOT prove (GPT asked, #1536 08:38 UTC): that production's proxy chain is one hop. That is Plesk's configuration, not the
 * repository's; if a second proxy sat in front, every visitor would share one budget, and if none appended X-Forwarded-For, the address
 * would be the client's to choose. The login limiters already rely on the same `req.ip`. The budgets are in-memory and per process, and a
 * caller spread over many addresses is not bounded in total: these are per-client ceilings, not a spend cap.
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
const { resolveTrustProxy } = await import("../lib/proxy-trust");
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

// The real client is the entry the trusted proxy appended (the rightmost); everything before it is whatever the client sent.
async function serveBehindProductionProxy(router: express.Router) {
  const app = express();
  app.set("trust proxy", resolveTrustProxy({}).setting); // the setting production runs with when TRUST_PROXY is unset
  app.use("/api/google", router);
  const server: Server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const ask = async (path: string, forwardedFor: string) => {
    const before = outbound.length;
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/google/${path}`, { redirect: "manual", headers: { "x-forwarded-for": forwardedFor } });
    const text = await r.text();
    return { status: r.status, text, outbound: outbound.slice(before) };
  };
  return { ask, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

test("P5 a client cannot leave its budget by adding addresses to X-Forwarded-For", async () => {
  assert.equal(resolveTrustProxy({}).setting, 1, "production's default trust setting changed; re-check what req.ip means before trusting P5");
  const { googleRouter } = await import(`./google.ts?spoof=${Date.now()}`);
  const { ask, close } = await serveBehindProductionProxy(googleRouter);
  const client = "203.0.113.50";
  try {
    // Every call claims a different origin in front of the proxy's entry. All of them are one client.
    for (let i = 0; i < GOOGLE_SEARCH_LIMIT_PER_15_MIN; i++) {
      const r = await ask(i % 2 ? DETAILS : SEARCH, `10.${i % 250}.${Math.floor(i / 250)}.7, 198.18.${i % 250}.1, ${client}`);
      assert.notEqual(r.status, 429, `throttled early, at call ${i + 1}`);
    }
    const spoofed = await ask(SEARCH, `192.0.2.${Date.now() % 250}, ${client}`);
    assert.equal(spoofed.status, 429, `a fresh spoofed entry escaped the budget: ${spoofed.status}`);
    assert.deepEqual(spoofed.outbound, [], "a throttled spoofed call still called out");
    const bare = await ask(SEARCH, client);
    assert.equal(bare.status, 429, "the same client without the extra entries was not throttled");
    // Another client, even one that names the spent client's address in front of its own, keeps its own budget.
    const other = await ask(SEARCH, `${client}, 203.0.113.51`);
    assert.notEqual(other.status, 429, "another client was throttled by the first client's spending");
    assert.ok(other.outbound.includes("maps.googleapis.com"), "another client did not reach Google");
  } finally {
    await close();
  }
});

test("P6 IPv6 clients share a budget per /56, and an IPv4-mapped address shares its IPv4 budget", async () => {
  const { googleRouter } = await import(`./google.ts?ipv6=${Date.now()}`);
  const { ask, close } = await serveBehindProductionProxy(googleRouter);
  try {
    // Every call from a different address inside 2001:db8:abcd:1200::/56.
    for (let i = 0; i < GOOGLE_SEARCH_LIMIT_PER_15_MIN; i++) {
      const r = await ask(SEARCH, `2001:db8:abcd:12${(i % 256).toString(16).padStart(2, "0")}:${(i + 1).toString(16)}::${(i % 7) + 1}`);
      assert.notEqual(r.status, 429, `throttled early, at call ${i + 1}`);
    }
    const sameSlash56 = await ask(SEARCH, "2001:db8:abcd:12ff:ffff:ffff:ffff:fffe");
    assert.equal(sameSlash56.status, 429, "a new address in the same /56 escaped the budget");
    assert.deepEqual(sameSlash56.outbound, []);
    const otherSlash56 = await ask(SEARCH, "2001:db8:abcd:1300::1");
    assert.notEqual(otherSlash56.status, 429, "another /56 was throttled by the first one's spending");

    // IPv4, then the same address written as IPv4-mapped IPv6.
    const v4 = "203.0.113.60";
    for (let i = 0; i < GOOGLE_SEARCH_LIMIT_PER_15_MIN; i++) {
      const r = await ask(DETAILS, v4);
      assert.notEqual(r.status, 429, `IPv4 throttled early, at call ${i + 1}`);
    }
    const mapped = await ask(DETAILS, `::ffff:${v4}`);
    assert.equal(mapped.status, 429, "an IPv4-mapped address escaped its IPv4 budget");
    assert.deepEqual(mapped.outbound, []);
  } finally {
    await close();
  }
});

test("P7 a spent budget holds for every spelling of the same request", async () => {
  const { googleRouter } = await import(`./google.ts?spellings=${Date.now()}`);
  const app = express();
  app.set("trust proxy", resolveTrustProxy({}).setting);
  app.use("/api/google", googleRouter);
  const server: Server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const client = "203.0.113.70";
  // Raw http, so the path goes out exactly as written (fetch would normalise "//" and case nothing, but this is explicit).
  const raw = (method: string, path: string) => new Promise<{ status: number; outbound: string[] }>((resolve, reject) => {
    const before = outbound.length;
    const req = http.request({ host: "127.0.0.1", port, method, path, agent: false, headers: { "x-forwarded-for": client } }, (res) => {
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode ?? 0, outbound: outbound.slice(before) }));
    });
    req.on("error", reject);
    req.end();
  });
  try {
    for (let i = 0; i < GOOGLE_SEARCH_LIMIT_PER_15_MIN; i++) {
      const r = await raw("GET", `/api/google/${i % 2 ? DETAILS : SEARCH}`);
      assert.notEqual(r.status, 429, `throttled early, at call ${i + 1}`);
    }
    for (let i = 0; i < GOOGLE_IMAGE_LIMIT_PER_15_MIN; i++) {
      const r = await raw("GET", `/api/google/${i % 2 ? STATIC : PHOTO}`);
      assert.notEqual(r.status, 429, `images throttled early, at call ${i + 1}`);
    }
    const spellings: Array<[string, string]> = [];
    for (const path of [SEARCH, DETAILS, PHOTO, STATIC]) {
      const [route, query] = path.split("?");
      const q = query ? `?${query}` : "";
      spellings.push(["HEAD", `/api/google/${path}`], ["GET", `/api/google/${route}/${q}`], ["GET", `/API/GOOGLE/${route.toUpperCase()}${q}`],
        ["GET", `/api/google//${route}${q}`], ["GET", `/api/google/${route.replace(/^(.)/, (c) => `%${c.charCodeAt(0).toString(16)}`)}${q}`]);
    }
    const walkedAround: string[] = [];
    let refusedCount = 0;
    for (const [method, path] of spellings) {
      const r = await raw(method, path);
      // A spelling the router does not serve (404) is not a way around the budget; one it does serve must be refused.
      if (r.status === 429) refusedCount += 1;
      if (r.outbound.length > 0 || (r.status !== 429 && r.status !== 404)) walkedAround.push(`${method} ${path} -> ${r.status}${r.outbound.length ? ` and called ${r.outbound}` : ""}`);
    }
    assert.deepEqual(walkedAround, []);
    // Not vacuous: measured 2026-12-27, 17 of the 20 spellings are served and refused (only an encoded first letter of search, photo and
    // staticmap is not routed; details takes it as part of the place id).
    assert.ok(refusedCount >= 17, `only ${refusedCount} of ${spellings.length} spellings reached a limiter`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
