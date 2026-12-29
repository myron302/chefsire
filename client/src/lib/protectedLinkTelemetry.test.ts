import assert from "node:assert/strict";
import test from "node:test";
import { suppressProtectedLinkTelemetry as suppress } from "./protectedLinkTelemetry";

test("ordinary recipe error and trace envelopes remain allowed", () => {
  assert.equal(suppress([{ event_id: "ordinary" }, [[{ type: "event" }, { request: { url: "https://example.invalid/recipes?q=carrot" } }]]], "https://example.invalid/recipes"), false);
  assert.equal(suppress([{ transaction: "/recipes" }, { spans: [{ data: { url: "/api/recipes/search?q=carrot" } }] }], "/recipes"), false);
  assert.equal(suppress({ request: { url: "/cook-together" } }, "/meal-planner/shared"), false);
  assert.equal(suppress({ request: { url: "/services/vendor-claim-guide" } }, "/recipes"), false);
  assert.equal(suppress({ request: { url: "/api/drinks/gifts" } }, "/drinks/gifts?tab=received"), false);
});

test("all confirmed protected link families are refused on the current route and in event context", () => {
  for (const url of [
    "/cook-together/SYNTHETIC_SESSION_ID",
    "/meal-planner/shared/SYNTHETIC_WEEK_ID",
    "/services/vendor-claim?token=SYNTHETIC_CLAIM",
    "/api/cook-together/SYNTHETIC_SESSION_ID",
    "/api/meal-planner/week/shared/SYNTHETIC_WEEK_ID/copy-impact",
    "/api/wedding/vendor-listings/claims/verify",
    "/drinks/gifts/SYNTHETIC_GIFT_CODE",
    "/api/drinks/gifts/SYNTHETIC_GIFT_CODE",
    "/api/drinks/gifts/SYNTHETIC_GIFT_CODE/claim",
  ]) {
    assert.equal(suppress({}, "https://example.invalid" + url), true, url);
    assert.equal(suppress([{ type: "event" }, { request: { url } }], "/recipes"), true, url);
    assert.equal(suppress({ breadcrumbs: [{ data: { from: url, to: "/recipes" } }] }, "/recipes"), true, url);
    assert.equal(suppress({ spans: [{ data: { "url.full": url } }] }, "/recipes"), true, url);
  }
});

test("embedded and encoded return URLs remain protected even with malformed unrelated escapes", () => {
  for (const link of ["/cook-together/SYNTHETIC_SESSION_ID", "/drinks/gifts/SYNTHETIC_GIFT_CODE"]) {
    for (const encoded of [link, encodeURIComponent(link), encodeURIComponent(encodeURIComponent(link))]) {
      assert.equal(suppress({ data: "/login?next=" + encoded + "&x=%ZZ" }, "/recipes"), true);
    }
  }
});

test("uninspectable envelope fails closed; no event contents are logged", () => {
  const cyclic: any = {};
  cyclic.self = cyclic;
  assert.equal(suppress(cyclic, "/recipes"), true);
  assert.equal(suppress({ attachment: new Uint8Array([1, 2, 3]) }, "/recipes"), true);
  assert.equal(suppress(undefined, "/recipes"), true);
});
