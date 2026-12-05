/**
 * The barcode lookup's call to OpenFoodFacts is bounded. It had no timeout: an upstream that accepted the connection and never answered
 * held the member's scan open until their client gave up, and made the parameterised GET sweep fail at random in CI (#1588, where
 * `/api/lookup/:barcode` timed out at 15 s). These tests point the real router at local servers instead of the internet, so they are
 * deterministic and need no network.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { createLookupRouter, LOOKUP_UPSTREAM_TIMEOUT_MS } from "./lookup";

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function appWith(upstream: string, timeoutMs: number) {
  const app = express();
  app.use("/api/lookup", createLookupRouter({ baseUrl: upstream, timeoutMs }));
  const server = createServer(app);
  return { server, base: await listen(server) };
}

test("T0 the production bound is a few seconds, not unbounded and not longer than a member would hold a phone over a barcode", () => {
  assert.ok(LOOKUP_UPSTREAM_TIMEOUT_MS > 0 && LOOKUP_UPSTREAM_TIMEOUT_MS <= 10_000, `${LOOKUP_UPSTREAM_TIMEOUT_MS}`);
});

test("T1 an upstream that never answers is abandoned at the bound, and the scan is told 'not found' (null)", async () => {
  const held: Array<import("node:http").ServerResponse> = [];
  // Accepts the request and never responds: the shape that hung the sweep.
  const hanging = createServer((_req, res) => { held.push(res); });
  const upstream = await listen(hanging);
  const { server, base } = await appWith(upstream, 300);
  try {
    const started = Date.now();
    const r = await fetch(`${base}/api/lookup/0000000000000`, { signal: AbortSignal.timeout(5_000) });
    const elapsed = Date.now() - started;
    assert.equal(r.status, 200);
    assert.equal(await r.text(), "null");
    assert.ok(elapsed >= 250 && elapsed < 3_000, `answered after ${elapsed} ms; the bound is 300 ms`);
  } finally {
    for (const res of held) res.destroy();
    hanging.closeAllConnections();
    await new Promise<void>((resolve) => hanging.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("T2 an upstream that answers inside the bound is used: the bound does not cut off a normal lookup", async () => {
  const answering = createServer((req, res) => {
    assert.match(req.url ?? "", /^\/api\/v2\/product\/0012345678905\.json\?fields=/);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ status: 1, product: { product_name: "Fixture beans", brands: "Fixture", quantity: "400 g", categories_tags: ["en:canned-foods"] } }));
  });
  const upstream = await listen(answering);
  const { server, base } = await appWith(upstream, 2_000);
  try {
    const r = await fetch(`${base}/api/lookup/0012345678905`, { signal: AbortSignal.timeout(5_000) });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { name: "Fixture beans", category: "canned", quantity: 400, unit: "g", brand: "Fixture", upc: "0012345678905" });
  } finally {
    await new Promise<void>((resolve) => answering.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
