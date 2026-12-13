import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { canonicalRowSha256, previewReviewedAmounts } from "./preview-che13-reviewed-amount-manifest.mjs";

const sha = (s) => createHash("sha256").update(s).digest("hex");
const ingredient = (id, name, aliases = []) => ({ id, ingredient: name, aliases });
const row = (id, src, to, patch = {}) => {
  const signature = id + ":directional:" + to;
  return { id, ingredient_id: src, text: to, signature, signature_hash: sha(signature), context: "", ratio: "",
    components: [{ item: to }], method: {}, provenance: [{ source: "synthetic" }],
    diet_tags: [], allergen_flags: [], variants: [], ...patch };
};
const entry = (from, r, amount, unit, toAmount = amount, toUnit = unit) => ({
  key: r.id, scope: "plain-directional-recipe", qualification: "none",
  from: { ingredient: from, basis: { amount, unit } },
  to: { ingredient: r.text, basis: { amount: toAmount, unit: toUnit } },
  target: { signature: r.signature, signatureSha256: r.signature_hash, expectedRowSha256: canonicalRowSha256(from, r) },
});
const fixture = () => {
  const ingredients = [ingredient("i1", "pear"), ingredient("i2", "black beans"), ingredient("i3", "lemon juice"),
    ingredient("i4", "apple")];
  const rows = [row("pear-apple", "i1", "apple"), row("black-pinto", "i2", "pinto beans"),
    row("lemon-lime", "i3", "lime juice"), row("apple-pear", "i4", "pear")];
  return { manifest: { version: "chef13-reviewed-amount-preview-v1", mode: "review-only", entries: [
    entry("pear", rows[0], 1, "count", 2), entry("black beans", rows[1], 1, "lb"),
    entry("lemon juice", rows[2], 1, "tsp", 0.5, "tbsp"),
  ] }, snapshot: { completeIngredients: true, completeSubstitutionSourceIds: ["i1", "i2", "i3", "i4"],
    ingredients, substitutions: rows } };
};

test("review-only direct fixtures retain explicit count, lb, and unlike volume units without conversion", () => {
  const { manifest, snapshot } = fixture();
  const before = JSON.stringify([manifest, snapshot]);
  const answer = previewReviewedAmounts(manifest, snapshot);
  assert.equal(answer.mode, "review-only");
  assert.deepEqual(answer.results.map(({ status, draftDisplay, quantities }) => [status, draftDisplay, quantities]), [
    ["eligible-for-editorial-review", "2 apple per 1 pear", { from: { amount: 1, unit: "count" }, to: { amount: 2, unit: "count" } }],
    ["eligible-for-editorial-review", "1 lb pinto beans per 1 lb black beans", { from: { amount: 1, unit: "lb" }, to: { amount: 1, unit: "lb" } }],
    ["eligible-for-editorial-review", "0.5 tbsp lime juice per 1 tsp lemon juice", { from: { amount: 1, unit: "tsp" }, to: { amount: 0.5, unit: "tbsp" } }],
  ]);
  assert.equal(JSON.stringify([manifest, snapshot]), before);
  assert.ok(!JSON.stringify(answer).includes("ingredient_id"));
  assert.ok(!JSON.stringify(answer).includes("fixtureReference"));
});

test("review hash is stable under object key order, changes with amount, and keeps entry order", () => {
  const { manifest, snapshot } = fixture();
  const first = previewReviewedAmounts(manifest, snapshot).reviewHash;
  assert.match(first, /^[a-f0-9]{64}$/);
  const rearranged = { entries: manifest.entries.map((e) => Object.fromEntries(Object.entries(e).reverse())),
    mode: manifest.mode, version: manifest.version };
  assert.equal(previewReviewedAmounts(rearranged, snapshot).reviewHash, first);
  assert.notEqual(previewReviewedAmounts({ ...manifest, entries: [...manifest.entries].reverse() }, snapshot).reviewHash, first);
  manifest.entries[0].to.basis.amount += 1;
  assert.notEqual(previewReviewedAmounts(manifest, snapshot).reviewHash, first);
});

test("holds reverse-only, missing or ambiguous source and option, and incomplete snapshots", () => {
  const { manifest, snapshot } = fixture();
  const first = () => previewReviewedAmounts(manifest, snapshot).results[0];
  snapshot.substitutions.shift();
  assert.equal(first().reason, "directional-option-is-missing-or-ambiguous", "reverse record cannot satisfy plain direction");
  snapshot.substitutions.unshift(fixture().snapshot.substitutions[0]);
  snapshot.substitutions.push(row("pear-apple-copy", "i1", "apple"));
  assert.equal(first().reason, "directional-option-is-missing-or-ambiguous");
  snapshot.substitutions.pop();
  snapshot.ingredients.push(ingredient("i5", "Ｐｅａｒ"));
  assert.equal(first().reason, "source-is-missing-or-ambiguous");
  snapshot.ingredients.pop();
  snapshot.ingredients.push(ingredient("i5", "different fruit", ["pear"]));
  assert.equal(first().reason, "source-is-missing-or-ambiguous");
  snapshot.ingredients.pop();
  snapshot.completeSubstitutionSourceIds = ["i2", "i3", "i4"];
  snapshot.substitutions.shift();
  assert.equal(first().reason, "incomplete-source-options");
  snapshot.completeIngredients = false;
  assert.throws(first, /must be declared complete/);
});

test("holds wrong directional text, printed context, free text, component metadata, and existing amounts", () => {
  for (const [mutate, expected] of [
    [(e, r) => { r.text = "orange"; }, "direction-or-signature-mismatch"],
    [(e, r) => { r.text = "apple or banana"; }, "direction-or-signature-mismatch"],
    [(e) => { e.qualification = "review-required"; }, "qualified-or-composite-direction"],
    [(e, r) => { r.text += " (baking)"; }, "existing-method-context-or-variant-needs-review"],
    [(e, r) => { r.method = { note: "filling only" }; }, "existing-method-context-or-variant-needs-review"],
    [(e, r) => { r.components.push({ item: "orange" }); }, "existing-method-context-or-variant-needs-review"],
    [(e, r) => { r.components[0].unit = "count"; }, "existing-component-needs-review"],
    [(e, r) => { r.ratio = null; }, "existing-ratio-is-not-exactly-blank"],
    [(e, r) => { r.ratio = "1:1"; }, "existing-ratio-is-not-exactly-blank"],
    [(e, r) => { r.provenance = [{ source: "edited" }]; }, "expected-row-drift"],
    [(e, r) => { r.diet_tags = ["edited"]; }, "expected-row-drift"],
  ]) {
    const { manifest, snapshot } = fixture();
    mutate(manifest.entries[0], snapshot.substitutions[0]);
    const hit = previewReviewedAmounts(manifest, snapshot).results[0];
    assert.equal(hit.reason, expected);
    assert.equal(hit.draftDisplay, undefined, "held result must not render as eligible");
    if (expected === "expected-row-drift") assert.match(hit.observedRowSha256, /^[a-f0-9]{64}$/);
  }
});

test("rejects unknown/mixed write fields, unknown units, counts that are not whole, and a false signature", () => {
  for (const [mutate, pattern] of [
    [(m) => { m.mode = "apply"; }, /only amount-only review/],
    [(m) => { m.entries[0].op = "insert"; }, /unknown or missing/],
    [(m) => { m.entries[0].target.apply = true; }, /unknown or missing/],
    [(m) => { m.entries[0].scope = "ingredient-for-all-recipes"; }, /only plain directional/],
    [(m) => { m.entries[0].from.basis.unit = "dash"; }, /supported unit/],
    [(m) => { m.entries[0].from.basis.amount = 0.5; }, /count must be whole/],
    [(m) => { m.entries[0].from.ingredient = m.entries[0].to.ingredient; }, /self-substitution/],
    [(m) => { m.entries[0].target.signatureSha256 = "0".repeat(64); }, /invalid exact signature/],
    [(m) => { m.entries.push({ ...m.entries[0], key: "different" }); }, /repeated directional pair/],
  ]) {
    const { manifest, snapshot } = fixture();
    mutate(manifest);
    assert.throws(() => previewReviewedAmounts(manifest, snapshot), pattern);
  }
  const { manifest, snapshot } = fixture();
  manifest.entries[0].from.basis.unit = "lb";
  assert.equal(previewReviewedAmounts(manifest, snapshot).results[0].reason, "different-measure-dimensions");
});

test("rejects poison JSON keys on either input and opaque extras on snapshot records", () => {
  const { manifest, snapshot } = fixture();
  for (const key of ["constructor", "__proto__", "prototype"]) {
    const poison = JSON.parse('{"' + key + '":{"polluted":true}}');
    assert.throws(() => previewReviewedAmounts({ ...manifest, ...poison }, snapshot), /unsafe JSON key/);
    const bad = structuredClone(snapshot);
    bad.substitutions[0].provenance.push(poison);
    assert.throws(() => previewReviewedAmounts(manifest, bad), /unsafe JSON key/);
  }
  snapshot.substitutions[0].write = true;
  assert.throws(() => previewReviewedAmounts(manifest, snapshot), /unknown or missing/);
  assert.equal({}.polluted, undefined);
});

test("rejects caller-controlled getters, sparse arrays, and rows outside declared coverage", () => {
  const { manifest, snapshot } = fixture();
  let accessed = false;
  Object.defineProperty(manifest.entries[0], "qualification", { enumerable: true, get() { accessed = true; return "none"; } });
  assert.throws(() => previewReviewedAmounts(manifest, snapshot), /non-JSON accessor/);
  assert.equal(accessed, false);
  const good = fixture();
  const sparse = new Array(1);
  sparse.extra = good.manifest.entries[0];
  assert.throws(() => previewReviewedAmounts({ ...good.manifest, entries: sparse }, snapshot), /non-JSON array item/);
  snapshot.completeSubstitutionSourceIds.shift();
  assert.throws(() => previewReviewedAmounts(good.manifest, snapshot), /outside declared scope/);
});
