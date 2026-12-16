import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { canonicalDisplayJson, hashDisplayJson, createSyntheticCookDisplayFixture } from "./che13-reviewed-cook-display.mjs";

const initial = 10_000;
const target = "fixture:project/branch/disposable";
const nonce = "req-immutable-snapshot-nonce-01";
const operation = "owner-unique-scope-operation-01";
const label = "ordinary fixture";
const fixtureRow = (id, text) => ({
  id, ingredient_id: "ing-test", text, ratio: "", context: "", components: [],
  method: {}, diet_tags: [], allergen_flags: [], provenance: [],
});
const given = () => {
  let time = initial;
  const approval = generateKeyPairSync("ed25519"), reader = generateKeyPairSync("ed25519");
  const targetRow = fixtureRow("test-swap-picked", "fixture cooking option");
  const heldRow = fixtureRow("test-swap-held", "explicit hold");
  const before = { sourceIds: ["ing-test"], ingredients: [{ id: "ing-test", ingredient: label, aliases: [] }], substitutions: [targetRow, heldRow] };
  const ratios = [{ id: targetRow.id, ratio: "equal weight" }];
  const manifestBytes = Buffer.from(JSON.stringify({ excludedRowIds: [heldRow.id] }));
  const manifest = createHash("sha256").update(manifestBytes).digest("hex");
  const after = { ...before, substitutions: [{ ...targetRow, ratio: ratios[0].ratio }, heldRow] };
  const p = { manifestSha: manifest, beforeSha: hashDisplayJson(before), afterSha: hashDisplayJson(after) };
  const receipt = { ...p, receiptSha: hashDisplayJson(p) };
  const pin = { manifest, receipt: receipt.receiptSha, before: p.beforeSha, after: p.afterSha, count: ratios.length, held: 1 };
  const config = { target, manifestBytes, receipt, before, ratios, authorityPublicKey: approval.publicKey, observerPublicKey: reader.publicKey, now: () => time };
  const app = createSyntheticCookDisplayFixture(pin, config);
  const bound = { purpose: "ChefSire/Cook/exact-ratio-display/v1", target, ...pin };
  const grantDoc = { ...bound, kind: "display-approval", operation, from: initial - 100, expires: initial + 60_000 };
  const observationDoc = { ...bound, kind: "read-observation", operation, nonce, observedAt: initial, expires: initial + 10_000, coherentReadOnly: true };
  const seal = (document, key) => ({ document, signature: sign(null, Buffer.from(canonicalDisplayJson(document)), key.privateKey).toString("base64url") });
  const guard = { grant: seal(grantDoc, approval), observation: seal(observationDoc, reader), snapshot: before, nonce };
  const toApi = r => ({
    id: r.id, ingredientId: r.ingredient_id, text: r.text, ratio: r.ratio, context: r.context,
    components: r.components, method: r.method, dietTags: r.diet_tags, allergenFlags: r.allergen_flags, provenance: r.provenance,
  });
  const direct = [toApi(heldRow), toApi(targetRow)], body = { direct, related: [direct[1]], directPage: { nextCursor: "unchanged-fixture-cursor" } };
  return { app, pin, config, guard, body, grantDoc, observationDoc, seal, approval, reader, clock: n => (time = n) };
};

test("changes only the exact pinned ratio and never mutates ordering, holds or input", () => {
  const f = given(), result = f.app.openScope(f.guard)(f.body);
  assert.deepEqual(result, { ...f.body,
    direct: [f.body.direct[0], { ...f.body.direct[1], ratio: "equal weight" }],
    related: [{ ...f.body.related[0], ratio: "equal weight" }],
  });
  assert.equal(f.body.direct[1].ratio, "");
  assert.strictEqual(result.directPage, f.body.directPage);
});

test("no amount overlay without two independent trusted signatures and exact nonce/scope", () => {
  const f = given();
  const grant = (d, key = f.approval) => f.seal({ ...f.grantDoc, ...d }, key);
  const observe = (d, key = f.reader) => f.seal({ ...f.observationDoc, ...d }, key);
  for (const inputs of [
    undefined, null, {}, { ...f.guard, nonce: "other-immutable-snapshot-nonce" },
    { ...f.guard, grant: grant({}, f.reader) },
    { ...f.guard, observation: observe({}, f.approval) },
    { ...f.guard, grant: grant({ count: 233 }) },
    { ...f.guard, grant: grant({ kind: "write-approval" }) },
    { ...f.guard, grant: grant({ target: "fixture:different-target" }) },
    { ...f.guard, grant: grant({ unexpected: 1 }) },
    { ...f.guard, observation: observe({ operation: "different-owner-scope-operation" }) },
    { ...f.guard, observation: observe({ coherentReadOnly: false }) },
    { ...f.guard, observation: observe({ expires: initial + 30_001 }) },
    { ...f.guard, observation: observe({ observedAt: initial + 1 }) },
    { ...f.guard, observation: observe({ observedAt: initial - 30_001 }) },
    { ...f.guard, grant: { ...f.guard.grant, document: { ...f.grantDoc, count: 233 } } },
    { ...f.guard, snapshot: { ...f.guard.snapshot, ingredients: [] } },
  ]) assert.strictEqual(f.app.openScope(inputs)(f.body), f.body);
});

test("late drift of one displayed row disables the entire response without overwriting editorial values", () => {
  const f = given(), apply = f.app.openScope(f.guard);
  for (const field of ["ratio", "ingredientId", "context", "text", "method"]) {
    const value = field === "method" ? { action: "edited" } : "editorial change";
    const payload = { ...f.body, related: [{ ...f.body.related[0], [field]: value }] };
    assert.strictEqual(apply(payload), payload);
  }
  assert.strictEqual(apply(null), null);
  f.clock(initial + 10_000);
  assert.strictEqual(apply(f.body), f.body);
  f.clock(initial - 1);
  assert.strictEqual(apply(f.body), f.body);
});

test("out-of-scope data, spoofed fixture targets, collisions and reused keys cannot create a projector", () => {
  const f = given(), { config, pin } = f;
  assert.throws(() => createSyntheticCookDisplayFixture(pin, { ...config, target: "live-target" }));
  assert.throws(() => createSyntheticCookDisplayFixture(pin, { ...config, observerPublicKey: config.authorityPublicKey }));
  assert.throws(() => createSyntheticCookDisplayFixture(pin, { ...config, ratios: [{ id: "test-swap-held", ratio: "3" }] }));
  assert.throws(() => createSyntheticCookDisplayFixture(pin, { ...config, ratios: [{ id: "test-swap-picked", ratio: "3" }] }));
  assert.throws(() => createSyntheticCookDisplayFixture(pin, { ...config, manifestBytes: Buffer.from("{}") }));
  assert.throws(() => canonicalDisplayJson({ a: [undefined] }), /plain JSON/);
  assert.throws(() => canonicalDisplayJson({ a: Infinity }), /plain JSON/);
});
