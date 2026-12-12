import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { directionalHash, fingerprint, previewInsertGroup } from "./che-13-grouped-insert-preview.mjs";
import { canonicalRowSha256, previewReviewedAmounts } from "./preview-che13-reviewed-amount-manifest.mjs";
import { previewChe13FollowOnBatch, previewSealedChe13FollowOn } from "./preview-che13-followon-batch.mjs";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const fixture = () => {
  const roster = (prefix, n) => Array.from({ length: n }, (_, i) => ({
    id: prefix + "-" + i, ingredient: prefix + " fixture " + i, aliases: [],
  }));
  const amounts = roster("measured", 60);
  const sources = roster("source", 48);
  const targets = roster("target", 125);
  const ingredients = [...amounts, ...sources, ...targets, ...roster("padding", 7169 - 233)];
  const rows = amounts.map((x, i) => ({
    id: "ratio-" + i, ingredient_id: x.id, text: targets[i].ingredient,
    signature: "synthetic-ratio-" + i, signature_hash: sha("synthetic-ratio-" + i), ratio: "",
    context: "general", components: [], method: {}, provenance: [], diet_tags: [], allergen_flags: [], variants: [],
  }));
  const buckets = [
    ...amounts.map((x, i) => ({ sourceId: x.id, complete: true, rows: [rows[i]] })),
    ...sources.map((x) => ({ sourceId: x.id, complete: true, rows: [] })),
  ];
  const bucketMap = new Map(buckets.map((b) => [b.sourceId, b]));
  const snapshot = { version: "chef13-direction-observation-v1", completeIngredientRoster: true, ingredients, buckets };
  const amountManifest = {
    version: "chef13-reviewed-amount-preview-v1", mode: "review-only",
    entries: rows.map((r, i) => ({
      key: r.id, scope: "plain-directional-recipe", qualification: "none",
      from: { ingredient: amounts[i].ingredient, basis: { amount: 1, unit: "cup" } },
      to: { ingredient: r.text, basis: { amount: 2, unit: "cup" } },
      target: { signature: r.signature, signatureSha256: r.signature_hash, expectedRowSha256: canonicalRowSha256(amounts[i].ingredient, r) },
    })),
  };
  const a = previewReviewedAmounts(amountManifest, {
    completeIngredients: true, ingredients, completeSubstitutionSourceIds: amounts.map((x) => x.id), substitutions: rows,
  });
  const partitions = [0, 30, 60, 90, 120].map((start) => {
    const picked = targets.slice(start, start + 30);
    const sourceIds = new Set();
    const entries = picked.map((target, i) => {
      const source = sources[(start + i) % sources.length];
      sourceIds.add(source.id);
      return { key: sha(target.id).slice(0, 24),
        from: { ingredient: source.ingredient, amount: 1, unit: "cup" },
        to: { ingredient: target.ingredient, amount: 1, unit: "cup" },
        sourceVocabulary: [], targetVocabulary: [], optionVocabulary: [], action: null,
        expected: { sourceIdentity: fingerprint(source), targetIdentity: fingerprint(target), directionalRows: directionalHash([]) },
      };
    });
    const manifest = { version: "chef13-grouped-insert-preview-v1", mode: "review-only", ingredientCount: ingredients.length, entries };
    const r = previewInsertGroup(manifest, { ...snapshot, buckets: [...sourceIds].map((id) => bucketMap.get(id)) });
    return { manifest, reviewHash: r.reviewHash, projectionHash: fingerprint(r.planned) };
  });
  const input = { schema: "chef13-followon-185-preview-v1", mode: "review-only",
    prerequisite233InputSha256: "ec2ec3ae1f18ef639c7f44ef60f12a2aa5f3d333bff7ecf98c5eefa3eaa9210f",
    amount: { manifest: amountManifest, reviewHash: a.reviewHash }, inserts: partitions };
  const bytes = Buffer.from(JSON.stringify(input));
  return { bytes, snapshot, digest: sha(bytes) };
};

let base;
const fresh = () => {
  base ??= fixture();
  return { ...base, snapshot: structuredClone(base.snapshot) };
};

test("offline preview composes all 185 synthetic entries without changing the snapshot", () => {
  const { bytes, snapshot, digest } = fresh();
  const before = structuredClone(snapshot);
  const plan = previewSealedChe13FollowOn(bytes, snapshot, digest);
  assert.deepEqual(snapshot, before);
  assert.equal(plan.mode, "review-only-no-write");
  assert.equal(plan.amounts.length, 60);
  assert.equal(plan.inserts.length, 125);
  assert.match(plan.amounts[59].ratio, /^2 cup target fixture 59 per 1 cup/);
  assert.deepEqual(plan.inserts[124].dietTags, []);
  assert.deepEqual(plan.inserts[124].allergenFlags, []);
});

test("fixed production preview pin and synthetic pin both reject different bytes", () => {
  const { bytes, snapshot, digest } = fresh();
  assert.throws(() => previewChe13FollowOnBatch(bytes, snapshot), /sealed input digest mismatch/);
  assert.throws(() => previewSealedChe13FollowOn(Buffer.concat([bytes, Buffer.from(" ")]), snapshot, digest), /digest mismatch/);
});

test("stale amount, stale insert bucket and missing bucket fail closed", () => {
  const { bytes, snapshot, digest } = fresh();
  snapshot.buckets[0].rows[0].ratio = "unreviewed";
  assert.throws(() => previewSealedChe13FollowOn(bytes, snapshot, digest), /amount no longer eligible/);
  snapshot.buckets[0].rows[0].ratio = "";
  snapshot.buckets[60].rows.push({ ...snapshot.buckets[0].rows[0], ingredient_id: "source-0", id: "drift" });
  assert.throws(() => previewSealedChe13FollowOn(bytes, snapshot, digest), /directional baseline changed/);
  snapshot.buckets.pop();
  assert.throws(() => previewSealedChe13FollowOn(bytes, snapshot, digest), /incomplete scoped snapshot/);
});

test("wrong source, duplicated row and duplicate bucket cannot be passed as complete", () => {
  const { bytes, snapshot, digest } = fresh();
  const original = snapshot.buckets[1];
  snapshot.buckets[1] = { ...original, rows: [snapshot.buckets[0].rows[0]] };
  assert.throws(() => previewSealedChe13FollowOn(bytes, snapshot, digest), /wrong source or repeated/);
  snapshot.buckets[1].rows[0] = { ...snapshot.buckets[0].rows[0], ingredient_id: original.sourceId };
  assert.throws(() => previewSealedChe13FollowOn(bytes, snapshot, digest), /wrong source or repeated/);
  snapshot.buckets[1] = snapshot.buckets[0];
  assert.throws(() => previewSealedChe13FollowOn(bytes, snapshot, digest), /incomplete or duplicate/);
});
