import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { previewReviewedPilot, validatePilot } from "./preview-reviewed-substitutions.mjs";

const pilot = JSON.parse(fs.readFileSync(new URL("../data/substitutions/che-13-reviewed-pilot.json", import.meta.url), "utf8"));
const original = (ingredient, id = "i") => ({ id, ingredient });
const sub = (id, item, details = {}) => ({ id, ingredient_id: "i", components: [{ item }], ...details });
const result = (entryId, ingredients = [], substitutions = []) =>
  previewReviewedPilot(pilot, { ingredients, substitutions }).find((r) => r.entryId === entryId);
const miso = "miso-to-soy-sauce";

test("validates source quantities and refuses guessed dietary claims", () => {
  assert.equal(validatePilot(pilot).entries.length, 7);
  const altered = structuredClone(pilot);
  altered.entries[0].dietTags = ["gluten-free"];
  assert.throws(() => validatePilot(altered), /Invalid preview entry/);
  delete altered.entries[0].dietTags;
  altered.entries[1].components[1].maxAmount = 0;
  assert.throws(() => validatePilot(altered), /Invalid preview entry/);
});

test("recommendation is directional and does not merge related originals", () => {
  const rows = [original("soy sauce", "s"), original("red miso", "r")];
  assert.equal(result(miso, rows, [sub("reverse", "miso", { ingredient_id: "s" })]).action, "original-not-in-snapshot");
  assert.equal(result(miso, [original("  MiSo ")], [sub("direct", "soy sauce")]).action, "review-possible-enrichment");
});

test("never picks a duplicate ingredient ID or duplicate matching row", () => {
  const b = result(miso, [original("ｍｉｓｏ", "j"), original("miso")], [sub("only", "soy sauce")]);
  assert.equal(b.action, "ambiguous-ingredient-ids");
  assert.deepEqual(b.ingredientIds, ["i", "j"]);\n  assert.equal(result("worcestershire-to-hp-sauce", [original("worcestershire  sauce"), original("worcestershire sauce", "j")]).action, "ambiguous-ingredient-ids");
  assert.equal(result(miso, [original("Miso")], [sub("z", "soy sauce"), sub("a", "soy sauce")]).action, "ambiguous-existing-formulation");
});

test("keeps plain dry sherry distinct from sherry plus sugar, and parses explicit lists only", () => {
  const id = "mirin-to-sweetened-dry-sherry";
  const unmeasured = sub("plain", "dry sherry");
  let r = result(id, [original("mirin")], [unmeasured]);
  assert.equal(r.action, "review-distinct-formulation");
  assert.deepEqual(r.partialComponentRowIds, ["plain"]);
  r = result(id, [original("mirin")], [unmeasured, sub("blend", null, { components: [], text: "Sugar + dry sherry" })]);
  assert.equal(r.action, "review-possible-enrichment");
  assert.deepEqual(r.matchedRowIds, ["blend"]);
});

test("preserves existing measurements instead of considering them a blank", () => {
  assert.equal(result(miso, [original("miso")], [
    sub("measured", "soy sauce", { ratio: "site editor's amount" }),
  ]).action, "preserve-and-review-existing-measurements");
});

test("reports an exact, attributed replay as a stable no-op but rejects changed amounts", () => {
  const i = [original("miso")];
  const replacement = {
    id: "reviewed",
    ingredient_id: "i",
    original: { ingredient: "miso", amount: 1, unit: "tablespoon" },
    components: [{ item: "soy sauce", amount: 1, unit: "teaspoon" }],
    provenance: [{ reviewedPilotId: miso, printedPage: 349 }],
  };
  const before = JSON.stringify(replacement);
  const expected = result(miso, i, [replacement]);
  assert.equal(expected.action, "already-enriched");
  assert.deepEqual(result(miso, i, [replacement]), expected);
  assert.equal(JSON.stringify(replacement), before);\n  assert.equal(result(miso, i, [{ ...replacement, ratio: "1 tbsp soy sauce for 1 tbsp miso" }]).action,\n    "preserve-and-review-existing-measurements");
  assert.equal(result(miso, i, [{ ...replacement, components: [{ item: "soy sauce", amount: 2, unit: "tsp" }] }]).action,
    "preserve-and-review-existing-measurements");
  assert.equal(result(miso, i, [{ ...replacement, provenance: { reviewedPilotId: miso } }]).action,
    "preserve-and-review-existing-measurements");
});

test("refuses orphaned or duplicate snapshot IDs", () => {
  assert.throws(() => result(miso, [original("miso")], [sub("x", "soy sauce", { ingredient_id: "other" })]), /orphaned/);
  assert.throws(() => result(miso, [original("miso")], [sub("x", "soy sauce"), sub("x", "soy sauce")]), /duplicate/);
});
