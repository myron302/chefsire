import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { canonicalRowSha256, previewReviewedAmounts } from "./preview-che13-reviewed-amount-manifest.mjs";
import { verifyChe13Prerequisite, verifyChe13Published233 } from "./verify-che13-prerequisite-233.mjs";

const sha = (v) => createHash("sha256").update(v).digest("hex");
const fixture = () => {
  const ingredients = Array.from({ length: 233 }, (_, n) => ({
    id: "source-" + n, ingredient: "test ingredient " + n, aliases: [],
  }));
  const rows = ingredients.map((ingredient, n) => ({
    id: "draft-row-" + n, ingredient_id: ingredient.id, text: "test replacement " + n,
    ratio: "", signature: "fixture-direction-" + n, signature_hash: sha("fixture-direction-" + n),
    context: "", components: [], method: {}, provenance: [], diet_tags: [], allergen_flags: [], variants: [],
  }));
  const before = { completeIngredients: true, ingredients, completeSubstitutionSourceIds: ingredients.map((x) => x.id), substitutions: rows };
  const entries = rows.map((row, n) => ({
    key: row.id, scope: "plain-directional-recipe", qualification: "none",
    from: { ingredient: ingredients[n].ingredient, basis: { amount: 1, unit: "cup" } },
    to: { ingredient: row.text, basis: { amount: 1, unit: "cup" } },
    target: { signature: row.signature, signatureSha256: row.signature_hash, expectedRowSha256: canonicalRowSha256(ingredients[n].ingredient, row) },
  }));
  const after = { ...before, substitutions: rows.map((r) => ({ ...r })) };
  const chunks = [0, 100, 200].map((start) => {
    const manifest = { version: "chef13-reviewed-amount-preview-v1", mode: "review-only", entries: entries.slice(start, start + 100) };
    const r = previewReviewedAmounts(manifest, before);
    r.results.forEach((x, i) => { after.substitutions[start + i].ratio = x.draftDisplay; });
    return { manifest, reviewHash: r.reviewHash };
  });
  const bytes = Buffer.from(JSON.stringify({ version: "che13-amount-233-review-only-v1", chunks }));
  return { bytes, pins: { inputSha: sha(bytes), checksSha: sha(JSON.stringify(chunks.map((c) => c.reviewHash))) }, before, after };
};

test("requires all 233 scoped after-state observations, not just the sealed input", () => {
  const { bytes, pins, before, after } = fixture();
  const original = structuredClone(after);
  assert.deepEqual(verifyChe13Prerequisite(bytes, after, pins), { mode: "observed-after-only", rows: 233 });
  assert.deepEqual(after, original);
  assert.throws(() => verifyChe13Prerequisite(bytes, before, pins), /after-state missing or stale/);
  after.substitutions[232].ratio = "";
  assert.throws(() => verifyChe13Prerequisite(bytes, after, pins), /after-state missing or stale/);
});

test("refuses changed immutable metadata, partial buckets, and a repeated directional row", () => {
  const { bytes, pins, after } = fixture();
  after.substitutions[232].provenance = [{ source: "different" }];
  assert.throws(() => verifyChe13Prerequisite(bytes, after, pins), /after-state missing or stale/);
  after.substitutions[232].provenance = [];
  const row = after.substitutions.pop();
  assert.throws(() => verifyChe13Prerequisite(bytes, after, pins), /missing or repeated prerequisite direction/);
  after.substitutions.push(row, { ...row, id: "extra-direction" });
  assert.throws(() => verifyChe13Prerequisite(bytes, after, pins), /missing or repeated prerequisite direction/);
});

test("production pin rejects any synthetic release file; individual pins are checked", () => {
  const { bytes, pins, after } = fixture();
  assert.throws(() => verifyChe13Published233(bytes, after), /wrong prerequisite bundle digest/);
  assert.throws(() => verifyChe13Prerequisite(bytes, after, { ...pins, checksSha: "0".repeat(64) }), /wrong prerequisite scope/);
});
