/** Only a delivered quote request may be called sent (Codex on #1987); a saved-only one says so. */
import assert from "node:assert/strict";
import test from "node:test";
import { quoteRequestToast } from "./quote-request-toast";

test("Q1 a delivered request is called sent", () => {
  assert.equal(quoteRequestToast({ ok: true, delivered: true }).title, "Quote request sent");
  assert.equal(quoteRequestToast({ ok: true, delivered: true }).variant, undefined);
});

test("Q2 a request that was only saved is never called sent", () => {
  for (const response of [{ ok: true, delivered: false }, { ok: true }, { delivered: "true" }, null, undefined, "ok"]) {
    const t = quoteRequestToast(response);
    assert.equal(t.title, "Request saved, not delivered", JSON.stringify(response));
    assert.doesNotMatch(`${t.title} ${t.description}`, /\bsent\b/i, JSON.stringify(response));
    assert.equal(t.variant, "destructive");
  }
});
