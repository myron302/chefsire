import { createHash } from "node:crypto";
import { previewReviewedAmounts } from "./preview-che13-reviewed-amount-manifest.mjs";

const p = Object.freeze({
  inputSha: "ec2ec3ae1f18ef639c7f44ef60f12a2aa5f3d333bff7ecf98c5eefa3eaa9210f",
  checksSha: "83055edfc8db34a5310e84c1389a26269882599b05c1f57305111b3ce7885f7e",
});
const sha = (data) => createHash("sha256").update(data).digest("hex");
const norm = (s) => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
const require = (ok, message) => { if (!ok) throw new Error(message); };

/** Proof from a caller-supplied snapshot only; no proof of endpoint identity or live deployment. */
export function verifyChe13Published233(bytes, snapshot) {
  return verifyChe13Prerequisite(bytes, snapshot, p);
}

// Allows full-sized, sealed synthetic fixtures without the release manifest.
export function verifyChe13Prerequisite(bytes, snapshot, pins) {
  require(Buffer.isBuffer(bytes) && bytes.length <= 1024 * 1024 && sha(bytes) === pins.inputSha,
    "wrong prerequisite bundle digest");
  const b = JSON.parse(bytes);
  require(b?.version === "che13-amount-233-review-only-v1" && Array.isArray(b.chunks) && b.chunks.length === 3 &&
    b.chunks.every((chunk, i) => chunk?.manifest?.entries?.length === [100, 100, 33][i]) &&
    sha(JSON.stringify(b.chunks.map((c) => c.reviewHash))) === pins.checksSha, "wrong prerequisite scope");
  require(snapshot?.completeIngredients === true && Array.isArray(snapshot.ingredients) &&
    Array.isArray(snapshot.completeSubstitutionSourceIds) && Array.isArray(snapshot.substitutions), "incomplete prerequisite observation");
  const names = new Map();
  for (const ingredient of snapshot.ingredients) {
    const k = norm(ingredient.ingredient);
    names.set(k, [...(names.get(k) ?? []), ingredient.id]);
  }
  const buckets = new Set(snapshot.completeSubstitutionSourceIds);
  require(buckets.size === snapshot.completeSubstitutionSourceIds.length, "duplicate prerequisite source bucket");
  const observed = new Map();
  for (const row of snapshot.substitutions) {
    require(typeof row.id === "string" && !observed.has(row.id) && buckets.has(row.ingredient_id),
      "invalid or out-of-scope prerequisite row");
    observed.set(row.id, row);
  }
  const entries = b.chunks.flatMap((c) => c.manifest.entries);
  const ids = new Set(), keys = new Set(), allUsed = new Set();
  const inverse = entries.map((entry) => {
    const from = names.get(norm(entry.from.ingredient));
    require(from?.length === 1 && buckets.has(from[0]), "missing or nonunique prerequisite source");
    allUsed.add(from[0]);
    const matches = snapshot.substitutions.filter((row) => row.ingredient_id === from[0] &&
      row.signature === entry.target.signature && row.signature_hash === entry.target.signatureSha256);
    require(matches.length === 1 && !ids.has(matches[0].id) && !keys.has(entry.key), "missing or repeated prerequisite direction");
    ids.add(matches[0].id);
    keys.add(entry.key);
    return matches[0];
  });
  require(allUsed.size === buckets.size, "unexpected extra prerequisite bucket");
  const before = {
    ...snapshot,
    substitutions: snapshot.substitutions.map((row) => ids.has(row.id) ? { ...row, ratio: "" } : row),
  };
  let k = 0;
  for (const chunk of b.chunks) {
    const result = previewReviewedAmounts(chunk.manifest, before);
    require(result.reviewHash === chunk.reviewHash, "prerequisite checker hash changed");
    for (const r of result.results) {
      const row = inverse[k++];
      require(r.status === "eligible-for-editorial-review" && typeof r.draftDisplay === "string" &&
        r.draftDisplay.length > 0 && row.ratio === r.draftDisplay, "prerequisite after-state missing or stale");
    }
  }
  require(k === 233, "prerequisite count changed");
  return { mode: "observed-after-only", rows: k };
}
