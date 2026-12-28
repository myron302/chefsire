import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { previewReviewedAmounts } from "../scripts/preview-che13-reviewed-amount-manifest.mjs";

const MANIFEST = "152026778b161aea63248c7933af7913a5b6c0b35464d0c225d63f8069561235";
const BEFORE = "6797e1f11781488bde0947388a00e80c3a00165a32a3bed3bbdc610de4afcdc4";
const canonical=(v)=>v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?"["+v.map(canonical).join(",")+"]":"{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}";const sha=v=>createHash("sha256").update(v).digest("hex");const sorted=rows=>[...rows].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
const norm = s => s.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
const require = (ok, message) => { if (!ok) throw new Error(message); };

/** Offline only; the supplied observation is not a live attestation. */
export function preflight226(manifestBytes, observationBytes) {
  require(Buffer.isBuffer(manifestBytes) && manifestBytes.length <= 1024**2 && sha(manifestBytes) === MANIFEST, "Wrong exact 226 manifest");
  require(Buffer.isBuffer(observationBytes) && observationBytes.length <= 8*1024**2, "Invalid observation bytes");
  const manifest = JSON.parse(manifestBytes);
  let observation;
  try { observation = JSON.parse(observationBytes); }
  catch { throw new Error("Invalid observation JSON"); }
  require(Array.isArray(manifest.chunks) && manifest.chunks.length === 3 &&
    manifest.chunks.every((c,i) => c?.manifest?.entries?.length === [97,99,30][i]) &&
    Array.isArray(manifest.excludedRowIds) && new Set(manifest.excludedRowIds).size === 7, "Wrong manifest scope");
  require(observation?.sourceIds?.length === 139 && observation?.ingredients?.length === 7169 &&
    observation?.substitutions?.length === 752, "Incomplete pinned observation");
  const base = {sourceIds:[...observation.sourceIds].sort(), ingredients:sorted(observation.ingredients),
    substitutions:sorted(observation.substitutions)};
  require(sha(canonical(base)) === BEFORE, "Before drift, replay, or stale observation");
  const snapshot = {completeIngredients:true, completeSubstitutionSourceIds:base.sourceIds,
    ingredients:base.ingredients, substitutions:base.substitutions};
  const held = new Set(manifest.excludedRowIds);
  require(base.substitutions.filter(row => held.has(row.id) && row.ratio === "").length === 7, "Held rows differ");
  const changes = new Map();
  for (const {manifest: batch, reviewHash} of manifest.chunks) {
    const preview = previewReviewedAmounts(batch,snapshot);
    require(preview.reviewHash === reviewHash && preview.results.length === batch.entries.length, "Review hash differs");
    for (const [i, entry] of batch.entries.entries()) {
      const review = preview.results[i];
      require(review.status === "eligible-for-editorial-review" && review.key === entry.key, "Entry is not eligible");
      const sources = base.ingredients.filter(s => norm(s.ingredient) === norm(entry.from.ingredient));
      require(sources.length === 1, "Ambiguous source identity");
      const rows = base.substitutions.filter(r => r.ingredient_id === sources[0].id &&
        r.signature === entry.target.signature && r.signature_hash === entry.target.signatureSha256);
      require(rows.length === 1 && rows[0].ratio === "" && !held.has(rows[0].id) && !changes.has(rows[0].id) &&
        typeof review.draftDisplay === "string" && review.draftDisplay.length > 0, "Invalid, repeated, or held target");
      changes.set(rows[0].id, review.draftDisplay);
    }
  }
  require(changes.size === 226, "Incomplete scope");
  const after = {...base, substitutions:base.substitutions.map(r => changes.has(r.id) ? {...r, ratio:changes.get(r.id)} : r)};
  const extractBuckets = state => {
    const byId = new Map(state.ingredients.map(i => [i.id,i]));
    return state.sourceIds.map(id => sha(canonical({source:byId.get(id),rows:state.substitutions.filter(r => r.ingredient_id === id)})));
  };
  const beforeBuckets = extractBuckets(base), afterBuckets = extractBuckets(after);
  const proof = {version:"che13-226-offline-preflight-v1", manifestSha:MANIFEST, beforeSha:BEFORE,
    afterSha:sha(canonical(after)), beforeBucketSetSha:sha(canonical(beforeBuckets)),
    afterBucketSetSha:sha(canonical(afterBuckets)), sourceBuckets:139,
    changedBuckets:beforeBuckets.filter((h,i)=>h!==afterBuckets[i]).length,
    plannedAmounts:226, heldUntouched:7, writes:0, productionAuthority:false};
  return {...proof,receiptSha:sha(canonical(proof))};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    require(process.argv.length === 5 && process.argv[2] === "plan",
      "Usage: node che13-reviewed-226-preflight.mjs plan MANIFEST OBSERVATION; no apply mode");
    let inputs;
    try { inputs = await Promise.all(process.argv.slice(3).map(path => readFile(path))); }
    catch { throw new Error("Cannot read private preflight inputs"); }
    const result = preflight226(...inputs);
    process.stdout.write(JSON.stringify(result)+"\n");
  } catch (error) {
    process.stderr.write(String(error.message)+"\n");
    process.exitCode = 1;
  }
}
