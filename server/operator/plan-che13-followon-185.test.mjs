import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { assertChe13FollowOnObservation, projectVerifiedFollowOnObservation } from "./plan-che13-followon-185.mjs";

const sha = (s) => createHash("sha256").update(s).digest("hex");
const fixture = () => {
  const row = (i) => ({ id: "row-" + i, ingredient_id: "source", text: "old " + i, signature: "old " + i,
    signature_hash: sha("old " + i), ratio: "", context: "", components: [], method: {}, provenance: [],
    diet_tags: [], allergen_flags: [], variants: [] });
  const rows = Array.from({ length: 61 }, (_, i) => row(i));
  const observation = {
    completeIngredientRoster: true,
    ingredients: [{ id: "source", ingredient: "Fixture grain", aliases: [] }, { id: "more", ingredient: "Fixture herb", aliases: [] }],
    buckets: [{ sourceId: "source", complete: true, rows }, { sourceId: "more", complete: true, rows: [] }],
  };
  const projected = { inputSha256: sha("fixture-only"),
    amounts: rows.slice(0, 60).map((r) => ({ id: r.id, ingredientId: r.ingredient_id, signatureHash: r.signature_hash, ratio: "1:1" })),
    inserts: Array.from({ length: 125 }, (_, i) => ({ key: sha("choice-" + i).slice(0, 24), ingredientId: "more",
      source: "Fixture herb", target: "Alternative " + i, ratio: "2:1",
      components: [{ item: "Alternative " + i, unit: "cup", amount: 2 }], method: {}, dietTags: [], allergenFlags: [] })),
  };
  return { observation, projected };
};

test("projects 60 ratios and 125 deterministic inserts with exact observed before/after receipts", () => {
  const { observation, projected } = fixture();
  const initial = structuredClone(observation);
  const plan = projectVerifiedFollowOnObservation(observation, projected);
  assert.deepEqual(observation, initial);
  assert.equal(plan.mode, "plan-only");
  assert.equal(plan.updates.length, 60);
  assert.equal(plan.inserts.length, 125);
  assert.equal(new Set(plan.inserts.map((x) => x.id)).size, 125);
  assert(plan.inserts.every((r) => /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/.test(r.id)));
  assert.deepEqual(plan, projectVerifiedFollowOnObservation({ ...observation, buckets: [...observation.buckets].reverse() }, projected));
  assertChe13FollowOnObservation(observation, plan.beforeSha);
  const after = structuredClone(observation);
  for (let i = 0; i < 60; i++) after.buckets[0].rows[i].ratio = "1:1";
  after.buckets[1].rows.push(...plan.inserts);
  assertChe13FollowOnObservation(after, plan.afterSha);
  after.buckets[0].rows[60].method = { action: "unexpected" };
  assert.throws(() => assertChe13FollowOnObservation(after, plan.afterSha), /differs/);
});

test("refuses stale amount rows, cross-bucket and out-of-scope targets, and changed counts", () => {
  const { observation, projected } = fixture();
  observation.buckets[0].rows[0].ratio = "existing";
  assert.throws(() => projectVerifiedFollowOnObservation(observation, projected), /exact update target changed/);
  observation.buckets[0].rows[0].ratio = "";
  projected.amounts[0].ingredientId = "more";
  assert.throws(() => projectVerifiedFollowOnObservation(observation, projected), /exact update target changed/);
  projected.amounts[0].ingredientId = "source";
  projected.inserts[0].ingredientId = "elsewhere";
  assert.throws(() => projectVerifiedFollowOnObservation(observation, projected), /insert escaped/);
  projected.inserts.pop();
  assert.throws(() => projectVerifiedFollowOnObservation(observation, projected), /wrong mixed change counts/);
});

test("refuses insert ID or signature collisions and unexpected tags", () => {
  const { observation, projected } = fixture();
  const dup = projected.inserts[0];
  projected.inserts[1].key = dup.key;
  assert.throws(() => projectVerifiedFollowOnObservation(observation, projected), /invalid observed row identity/);
  projected.inserts[1].key = sha("different key").slice(0, 24);
  projected.inserts[1].target = dup.target;
  assert.throws(() => projectVerifiedFollowOnObservation(observation, projected), /invalid observed row identity/);
  projected.inserts[1].target = "Different target";
  projected.inserts[1].allergenFlags = ["unexpected"];
  assert.throws(() => projectVerifiedFollowOnObservation(observation, projected), /unsupported insert attributes/);
});
