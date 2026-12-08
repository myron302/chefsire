import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { previewAmountOnly, readAmountOnlyManifest } from "./preview-che13-amount-only.mjs";

const manifest = readAmountOnlyManifest();
function fixture() {
  return { completeSnapshot: true,
    ingredients: manifest.entries.map((e, i) => ({ id: "fake-i-" + i, ingredient: e.target.ingredient })),
    substitutions: manifest.entries.map(({ target: t }, i) => ({
      id: "fake-s-" + i, ingredient_id: "fake-i-" + i, ratio: "",
      text: t.text, signature: t.signature, context: t.context,
      signature_hash: createHash("sha256").update(t.signature).digest("hex"),
      components: structuredClone(t.expectedComponents), method: {},
      provenance: t.expectedProvenanceSource ? [{ source: t.expectedProvenanceSource, other: "old-source-record" }] : [],
      diet_tags: ["unchanged"], allergen_flags: ["unchanged"], variants: ["unchanged"],
    })),
  };
}
const run = (snapshot = fixture()) => previewAmountOnly(manifest, snapshot);

test("reports exactly two measured proposals and changes no input or unrelated fields", () => {
  const f = fixture(), before = structuredClone(f);
  const r = run(f);
  assert.deepEqual(r.map((x) => x.printedPage), [43, 383]);
  assert.ok(r.every((x) => x.status === "review-amount-only" && x.matchingIngredientCount === 1 && x.matchingRowCount === 1));
  assert.deepEqual(r.map((x) => x.proposal), [
    { expected: { ratio: "" }, set: { ratio: "1 cup ripe mangosteen segments per 1 cup ripe bael fruit" } },
    { expected: { ratio: "" }, set: { ratio: "1 tbsp onion flakes per 1 tsp onion powder" } },
  ]);
  assert.deepEqual(f, before);
  assert.doesNotMatch(JSON.stringify(r), /fake-i-|fake-s-|unchanged/);
});

test("holds compatibility and whitespace duplicate IDs without choosing one", () => {
  const f = fixture();
  f.ingredients.push({ id: "fake-i-duplicate", ingredient: "ＯＮＩＯＮ   powder" });
  assert.equal(run(f)[1].status, "hold-ambiguous-ingredient");
  assert.equal(run(f)[1].proposal, null);
});

test("holds a second singular/plural or formatting match even when signature differs", () => {
  const f = fixture();
  f.substitutions.push({ ...f.substitutions[1], id: "fake-s-alt", text: "ONION FLAKES (Seasoning)",
    signature: "old alternate", signature_hash: "another-row" });
  assert.equal(run(f)[1].status, "hold-ambiguous-substitution");
});

test("preserves nonempty, whitespace, and null ratios and contradictory older structured amounts", () => {
  for (const value of ["existing", " ", null, "1 tbsp onion flakes per 1 tsp onion powder"]) {
    const f = fixture();
    f.substitutions[1].ratio = value;
    assert.equal(run(f)[1].status, "hold-ratio-not-exactly-empty");
    assert.equal(f.substitutions[1].ratio, value);
  }
  const f = fixture();
  f.substitutions[1].components[0].amount = 3;
  assert.equal(run(f)[1].status, "hold-existing-details-differ");
});

test("holds direction, signature, context, and source identity mismatches", () => {
  let f = fixture();
  f.ingredients[1].ingredient = "Onion flakes";
  f.substitutions[1].text = "onion powder";
  assert.equal(run(f)[1].status, "hold-ingredient-not-found");
  for (const [key, value] of [["signature_hash", "changed"], ["context", "baking"]]) {
    f = fixture();
    f.substitutions[1][key] = value;
    assert.equal(run(f)[1].status, "hold-identity-mismatch");
  }
  f = fixture();
  f.substitutions[1].provenance = [{ source: "other" }];
  assert.equal(run(f)[1].status, "hold-existing-details-differ");
});

test("refuses unreviewed content, incomplete inventory and orphaned rows", () => {
  const changed = structuredClone(manifest);
  changed.entries[0].sourceIngredient.amount = 2;
  assert.throws(() => previewAmountOnly(changed, fixture()), /Unreviewed/);
  assert.throws(() => run({ ...fixture(), completeSnapshot: false }), /complete/);
  const f = fixture();
  f.substitutions[1].ingredient_id = "unknown";
  assert.throws(() => run(f), /orphaned/);
});

test("actual CLI prints a review-only report using an isolated synthetic file", () => {
  const dir = fs.mkdtempSync(join(tmpdir(), "che13-review-only-"));
  try {
    const p = join(dir, "inventory.json");
    fs.writeFileSync(p, JSON.stringify(fixture()));
    const script = fileURLToPath(new URL("./preview-che13-amount-only.mjs", import.meta.url));
    const r = spawnSync(process.execPath, [script, p], { encoding:"utf8", timeout:10000 });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).mode, "review-only");
  } finally { fs.rmSync(dir, { force:true, recursive:true }); }
});
