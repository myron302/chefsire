import { createHash } from "node:crypto";
import { fingerprint, normalize } from "../scripts/che-13-grouped-insert-preview.mjs";
import { previewChe13FollowOnBatch } from "../scripts/preview-che13-followon-batch.mjs";
import { verifyChe13Published233 } from "../scripts/verify-che13-prerequisite-233.mjs";

const namespace = "chef13-followon-185:v1:";
const sha = (v) => createHash("sha256").update(v).digest("hex");
const need = (ok, detail) => { if (!ok) throw new Error(detail); };
const order = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const fields = ["id", "ingredient_id", "text", "signature", "signature_hash", "ratio", "context",
  "components", "method", "provenance", "diet_tags", "allergen_flags", "variants"].sort().join(",");
function rowId(key) {
  const chars = sha(namespace + key).slice(0, 32).split("");
  // UUID version 8 is application-defined; the namespace binds this batch's row IDs.
  chars[12] = "8";
  chars[16] = "8";
  const s = chars.join("");
  return s.slice(0, 8) + "-" + s.slice(8, 12) + "-" + s.slice(12, 16) + "-" + s.slice(16, 20) + "-" + s.slice(20);
}

function normalizedObservation(observation) {
  need(observation?.completeIngredientRoster === true && Array.isArray(observation.ingredients) &&
    Array.isArray(observation.buckets), "expected a complete transaction observation");
  const ingredients = [...observation.ingredients].sort(order);
  const seen = new Set(), allRows = new Set(), signatures = new Set();
  const buckets = [...observation.buckets].sort((a, b) => order({ id: a.sourceId }, { id: b.sourceId })).map((b) => {
    need(b.complete === true && !seen.has(b.sourceId) && Array.isArray(b.rows), "invalid transaction observation bucket");
    seen.add(b.sourceId);
    const rows = [...b.rows].sort(order);
    for (const row of rows) {
      const signatureKey = row.ingredient_id + ":" + row.signature_hash;
      need(Object.keys(row).sort().join(",") === fields && row.ingredient_id === b.sourceId &&
        !allRows.has(row.id) && !signatures.has(signatureKey), "invalid observed row identity");
      allRows.add(row.id);
      signatures.add(signatureKey);
    }
    return { sourceId: b.sourceId, complete: true, rows };
  });
  return { ingredients, buckets };
}

function subset(observed, sourceIds) {
  const set = new Set(sourceIds);
  need(set.size === sourceIds.length, "repeated requested source bucket");
  const rows = observed.buckets.filter((b) => set.has(b.sourceId));
  need(rows.length === set.size, "required source bucket not observed");
  return rows;
}

/**
 * Computes the complete logical before/after shape using one observation for both batches.
 * No database access or executable write mode. A future transaction owner must supply a locked
 * authoritative observation, check the approved receipt and scan for insert ID collisions globally.
 */
export function planChe13FollowOn185(prerequisiteBytes, followOnBytes, observation, prerequisiteSources, followOnSources) {
  const before = normalizedObservation(observation);
  const required = new Set([...prerequisiteSources, ...followOnSources]);
  need(before.buckets.length === required.size, "transaction observation has unexpected buckets");
  const prerequisiteBuckets = subset(before, prerequisiteSources);
  const followOnBuckets = subset(before, followOnSources);
  verifyChe13Published233(prerequisiteBytes, {
    completeIngredients: true, ingredients: before.ingredients,
    completeSubstitutionSourceIds: prerequisiteSources, substitutions: prerequisiteBuckets.flatMap((b) => b.rows),
  });
  const projected = previewChe13FollowOnBatch(followOnBytes, {
    version: "chef13-direction-observation-v1", completeIngredientRoster: true,
    ingredients: before.ingredients, buckets: followOnBuckets,
  });

  return projectVerifiedFollowOnObservation(observation, projected);
}

// Pure projection for testing and composition. It is not a release authorization or input verifier.
export function projectVerifiedFollowOnObservation(observation, projected) {
  const before = normalizedObservation(observation);
  const updates = new Map(projected.amounts.map((r) => [r.id, r]));
  const processed = new Set();
  const inserts = projected.inserts.map((r) => {
    const signature = normalize(r.source) + " => " + normalize(r.target) + " | context:general";
    need(signature.length <= 256 && r.dietTags.length === 0 && r.allergenFlags.length === 0, "unsupported insert attributes");
    return { id: rowId(r.key), ingredient_id: r.ingredientId, text: r.target, signature, signature_hash: sha(signature),
      ratio: r.ratio, context: "general", components: r.components, method: r.method,
      provenance: [{ source: "ChefSire reviewed directional substitution", reviewedFactId: r.key }],
      diet_tags: [], allergen_flags: [], variants: [] };
  });
  need(updates.size === 60 && inserts.length === 125, "wrong mixed change counts");
  const afterBuckets = before.buckets.map((b) => {
    const rows = b.rows.map((r) => {
      const update = updates.get(r.id);
      if (!update) return r;
      need(r.ratio === "" && update.ingredientId === r.ingredient_id && update.signatureHash === r.signature_hash,
        "exact update target changed");
      processed.add(r.id);
      return { ...r, ratio: update.ratio };
    });
    rows.push(...inserts.filter((r) => r.ingredient_id === b.sourceId));
    return { ...b, rows };
  });
  need(processed.size === updates.size, "update escaped the scoped observation");
  const after = normalizedObservation({ completeIngredientRoster: true, ingredients: before.ingredients, buckets: afterBuckets });
  need(after.buckets.flatMap((b) => b.rows).length === before.buckets.flatMap((b) => b.rows).length + inserts.length,
    "insert escaped the scoped observation");
  return { mode: "plan-only", updates: projected.amounts, inserts, beforeSha: fingerprint(before), afterSha: fingerprint(after), inputSha: projected.inputSha256 };
}

/** Call on an independently observed state, not the in-memory expected result. */
export function assertChe13FollowOnObservation(observation, expectedSha) {
  need(/^[0-9a-f]{64}$/.test(expectedSha) && fingerprint(normalizedObservation(observation)) === expectedSha,
    "transaction observation differs from the exact expected state");
}
