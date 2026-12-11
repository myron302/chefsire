import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { previewReviewedAmounts } from "./preview-che13-reviewed-amount-manifest.mjs";

const SHA = /^[a-f0-9]{64}$/;
const hash = (data) => createHash("sha256").update(data).digest("hex");
const count = 27;
const norm = (v) => v.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");

/** Offline only. Pin both exact file bytes and #1624's canonical review fingerprint.
 * Returns a private plan; it does not contain SQL, deploy commands, credentials, or an apply mode.
 */
export function prepareAmountBatch(manifestBytes, snapshot, { expectedManifestSha, expectedReviewSha } = {}) {
  if (![expectedManifestSha, expectedReviewSha].every((s) => typeof s === "string" && SHA.test(s)))
    throw new Error("Explicit expected file and review SHA-256 digests are required");
  if (!Buffer.isBuffer(manifestBytes) || manifestBytes.length > 1024 * 1024 || hash(manifestBytes) !== expectedManifestSha)
    throw new Error("Private manifest bytes do not match the reviewed digest");
  const manifest = JSON.parse(manifestBytes.toString("utf8"));
  const preview = previewReviewedAmounts(manifest, snapshot);
  if (preview.reviewHash !== expectedReviewSha) throw new Error("Canonical review digest differs");
  if (preview.results.length !== count) throw new Error("Exactly 27 reviewed amount-only entries are required");
  const held = preview.results.filter((r) => r.status !== "eligible-for-editorial-review");
  if (held.length) throw new Error("Entire batch held: " + held.map((r) => r.key + ":" + r.reason).join(", "));
  const rows = manifest.entries.map((e, i) => {
    const source = snapshot.ingredients.find((s) => norm(s.ingredient) === norm(e.from.ingredient));
    const before = snapshot.substitutions.find((r) => r.ingredient_id === source.id && r.signature === e.target.signature);
    return { key: e.key, before, ratio: preview.results[i].draftDisplay };
  });
  if (new Set(rows.map((r) => r.before.id)).size !== count) throw new Error("Directional row targets are not distinct");
  return { mode: "offline-plan-only", expectedManifestSha, expectedReviewSha, rows };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv.length !== 6)
      throw new Error("Usage: prepare-che13-amount-batch.mjs <private-manifest> <private-snapshot> <exact-file-sha256> <canonical-review-sha256>");
    const [manifest, snapshot, expectedManifestSha, expectedReviewSha] = process.argv.slice(2);
    const result = prepareAmountBatch(await readFile(manifest), JSON.parse(await readFile(snapshot, "utf8")),
      { expectedManifestSha, expectedReviewSha });
    console.log(JSON.stringify({ mode: result.mode, expectedManifestSha, expectedReviewSha, eligible: result.rows.length }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
