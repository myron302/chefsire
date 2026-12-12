import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { fingerprint, normalize, previewInsertGroup } from "./che-13-grouped-insert-preview.mjs";
import { previewReviewedAmounts } from "./preview-che13-reviewed-amount-manifest.mjs";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const pinnedInput = "12058dd3d251c2ce96b6e64d7b7fa2ee354b86dd3789fec92d3657e0f47c4339";
const pinnedPrerequisite = "ec2ec3ae1f18ef639c7f44ef60f12a2aa5f3d333bff7ecf98c5eefa3eaa9210f";
const needs = (condition, detail) => { if (!condition) throw new Error(detail); };
const fields = (value, names) => value && Object.keys(value).sort().join(",") === [...names].sort().join(",");

/**
 * Offline only. The snapshot is a consistent post-prerequisite observation of the full roster
 * and every affected source bucket, before either follow-on lane has made any writes.
 * The prerequisite digest binds the input's scope, not proof of a live production release.
 */
export function previewChe13FollowOnBatch(inputBytes, snapshot) {
  return previewSealedChe13FollowOn(inputBytes, snapshot, pinnedInput);
}

// A pure projection primitive lets CI exercise a sealed synthetic bundle without shipping live data.
export function previewSealedChe13FollowOn(inputBytes, snapshot, expectedDigest) {
  needs(sha(inputBytes) === expectedDigest, "sealed input digest mismatch");
  const input = JSON.parse(inputBytes);
  needs(fields(input, ["schema", "mode", "prerequisite233InputSha256", "amount", "inserts"]) &&
    input.schema === "chef13-followon-185-preview-v1" && input.mode === "review-only" &&
    input.prerequisite233InputSha256 === pinnedPrerequisite, "invalid scope");
  needs(snapshot?.version === "chef13-direction-observation-v1" &&
    snapshot.completeIngredientRoster === true && Array.isArray(snapshot.ingredients) &&
    snapshot.ingredients.length === 7169 && Array.isArray(snapshot.buckets) &&
    snapshot.buckets.length === 108, "incomplete scoped snapshot");

  const byName = new Map();
  for (const ingredient of snapshot.ingredients) {
    const label = normalize(ingredient.ingredient);
    byName.set(label, [...(byName.get(label) ?? []), ingredient.id]);
  }
  const ids = new Set();
  const buckets = new Map();
  for (const bucket of snapshot.buckets) {
    needs(bucket?.complete === true && Array.isArray(bucket.rows) && !buckets.has(bucket.sourceId),
      "incomplete or duplicate snapshot bucket");
    for (const row of bucket.rows) {
      needs(row.ingredient_id === bucket.sourceId && !ids.has(row.id), "wrong source or repeated snapshot row");
      ids.add(row.id);
    }
    buckets.set(bucket.sourceId, bucket);
  }
  const allUsed = new Set();
  const bucketFor = (name) => {
    const matched = byName.get(normalize(name));
    needs(matched?.length === 1 && buckets.has(matched[0]), "missing or nonunique source bucket");
    allUsed.add(matched[0]);
    return buckets.get(matched[0]);
  };

  const amount = input.amount.manifest;
  needs(amount.entries.length === 60, "amount count changed");
  const amountBuckets = [...new Set(amount.entries.map((entry) => bucketFor(entry.from.ingredient)))];
  const checkedAmounts = previewReviewedAmounts(amount, {
    completeIngredients: true, ingredients: snapshot.ingredients,
    completeSubstitutionSourceIds: amountBuckets.map((b) => b.sourceId), substitutions: amountBuckets.flatMap((b) => b.rows),
  });
  needs(checkedAmounts.reviewHash === input.amount.reviewHash, "amount review digest changed");
  const amountRows = new Set();
  const amounts = checkedAmounts.results.map((row, i) => {
    const entry = amount.entries[i];
    needs(row.key === entry.key && row.status === "eligible-for-editorial-review", "amount no longer eligible");
    const bucket = bucketFor(entry.from.ingredient);
    const match = bucket.rows.filter((r) => r.signature_hash === entry.target.signatureSha256 && r.signature === entry.target.signature);
    needs(match.length === 1 && !amountRows.has(match[0].id), "missing or repeated amount target");
    amountRows.add(match[0].id);
    return { id: match[0].id, ingredientId: bucket.sourceId, signatureHash: match[0].signature_hash, ratio: row.draftDisplay };
  });

  needs(input.inserts.length === 5, "insert partition count changed");
  const seenDirections = new Set();
  const inserts = input.inserts.flatMap((partition, i) => {
    needs(partition.manifest.entries.length === [30, 30, 30, 30, 5][i], "insert partition size changed");
    const selected = [...new Set(partition.manifest.entries.map((entry) => bucketFor(entry.from.ingredient)))];
    const checked = previewInsertGroup(partition.manifest, { ...snapshot, buckets: selected });
    needs(checked.reviewHash === partition.reviewHash && fingerprint(checked.planned) === partition.projectionHash,
      "insert review digest changed");
    return checked.planned.map((row) => {
      const direction = JSON.stringify([normalize(row.source), normalize(row.target)]);
      needs(!seenDirections.has(direction), "direction repeated across partitions");
      seenDirections.add(direction);
      return { ...row, ingredientId: bucketFor(row.source).sourceId };
    });
  });
  needs(allUsed.size === buckets.size, "unexpected extra snapshot bucket");
  return { mode: "review-only-no-write", inputSha256: expectedDigest, amounts, inserts };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    needs(process.argv.length === 4, "usage: node server/scripts/preview-che13-followon-batch.mjs PRIVATE_BUNDLE PRIVATE_SNAPSHOT");
    const [input, snap] = await Promise.all(process.argv.slice(2).map((path) => readFile(path)));
    const plan = previewChe13FollowOnBatch(input, JSON.parse(snap));
    console.log(JSON.stringify({ mode: plan.mode, amounts: plan.amounts.length, inserts: plan.inserts.length }));
  } catch {
    console.error("Follow-on preview refused: verify the sealed input and post-prerequisite snapshot.");
    process.exitCode = 1;
  }
}
