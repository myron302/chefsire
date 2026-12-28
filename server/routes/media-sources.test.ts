import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import type { AddressInfo } from "node:net";
import mediaSources from "./media-sources";

test("GET /api/media/sources answers the normalised R2 public base and nothing else, or null when unset or unusable", async () => {
  const app = express();
  app.use("/api/media", mediaSources);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const previous = process.env.R2_PUBLIC_BASE_URL;
  try {
    const get = async () => {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/media/sources`);
      return { status: res.status, body: await res.json() as Record<string, unknown> };
    };
    process.env.R2_PUBLIC_BASE_URL = "https://media.chefsire.example/";
    assert.deepEqual(await get(), { status: 200, body: { ok: true, r2PublicBaseUrl: "https://media.chefsire.example" } });
    for (const unusable of ["", "not a url", "https://key:secret@media.example", "https://media.example/?token=x"]) {
      process.env.R2_PUBLIC_BASE_URL = unusable;
      assert.deepEqual(await get(), { status: 200, body: { ok: true, r2PublicBaseUrl: null } }, unusable);
    }
    delete process.env.R2_PUBLIC_BASE_URL;
    assert.deepEqual((await get()).body, { ok: true, r2PublicBaseUrl: null });
  } finally {
    if (previous === undefined) delete process.env.R2_PUBLIC_BASE_URL; else process.env.R2_PUBLIC_BASE_URL = previous;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
