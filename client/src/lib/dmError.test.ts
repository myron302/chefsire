import test from "node:test";
import assert from "node:assert/strict";
import { dmErrorMessage } from "./dmError";

const reply = (status: number, body: unknown) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("a rate-limited DM request shows the server's plain reason", async () => {
  const reason = "You're sending messages too quickly. Please wait a moment and try again.";
  assert.equal(await dmErrorMessage(reply(429, { ok: false, code: "rate_limited", error: reason }), "Failed to send"), reason);
});

test("any other failure keeps the caller's own wording, even when the body has an error field", async () => {
  assert.equal(await dmErrorMessage(reply(403, { ok: false, error: "forbidden" }), "Failed to send"), "Failed to send");
  assert.equal(await dmErrorMessage(reply(500, { error: "internal detail" }), "Failed to send"), "Failed to send");
});

test("a 429 without a usable reason falls back", async () => {
  assert.equal(await dmErrorMessage(reply(429, "<html>Too Many Requests</html>"), "Failed to send"), "Failed to send");
  assert.equal(await dmErrorMessage(reply(429, { error: "" }), "Failed to send"), "Failed to send");
  assert.equal(await dmErrorMessage(reply(429, { error: 42 }), "Failed to send"), "Failed to send");
});
