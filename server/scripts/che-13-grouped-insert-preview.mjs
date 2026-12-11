import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Offline report only: no database, network, mutations, or production-ready SQL.
const UNIT = new Set(["cup", "lb", "oz", "tsp", "tbsp", "whole"]);
const ROW = ["id", "ingredient_id", "text", "signature", "signature_hash", "ratio", "context", "components", "method",
  "provenance", "diet_tags", "allergen_flags", "variants"].sort();
export const normalize = (s) => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
const shape = (v) => {
  if (Array.isArray(v)) return v.map(shape);
  if (v !== null && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape(v[k])]));
  return v;
};
export const fingerprint = (v) => createHash("sha256").update(JSON.stringify(shape(v))).digest("hex");
const order = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
export const directionalHash = (rows) => fingerprint([...rows].sort(order));
const require = (yes, why) => { if (!yes) throw Error(why); };
const label = (v) => typeof v === "string" && !!normalize(v) && v.length <= 160 && !/[\p{Cc}]/u.test(v);
const rowText = (v) => typeof v === "string" && v.length <= 160 && !/[\p{Cc}]/u.test(v);
const digest = (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const terms = (v) => normalize(v).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const strictLabels = (v) => Array.isArray(v) && v.every(label);
const basis = (v) => v && label(v.ingredient) && typeof v.amount === "number" && Number.isFinite(v.amount) && v.amount > 0 && UNIT.has(v.unit);
const displayUnit = (v) => v.amount === 1 ? v.unit : (v.unit === "cup" ? "cups" : v.unit);
const side = (v) => v.unit === "whole"
  ? v.amount + " whole " + v.ingredient
  : v.amount + " " + displayUnit(v) + " " + v.ingredient;

function identity(ingredients, d, watched, pinned) {
  const key = normalize(d.ingredient);
  const exact = ingredients.filter((x) => normalize(x.ingredient) === key);
  require(exact.length === 1, "missing or ambiguous ingredient: " + d.ingredient);
  const names = new Set([key, ...exact[0].aliases.map(normalize), ...watched.map(normalize)]);
  const matches = ingredients.filter((x) => [x.ingredient, ...x.aliases].some((a) => names.has(normalize(a))));
  require(matches.length === 1 && normalize(matches[0].ingredient) === key, "missing or ambiguous ingredient: " + d.ingredient);
  require(fingerprint(matches[0]) === pinned, "ingredient identity changed: " + d.ingredient);
  return matches[0];
}

function collision(row, watches, expectedSignature) {
  if (row.signature === expectedSignature || row.signature_hash === createHash("sha256").update(expectedSignature).digest("hex")) return true;
  const walk = (v) => typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(walk)
    : v && typeof v === "object" ? Object.values(v).flatMap(walk) : [];
  return [row.text, row.ratio, ...walk(row.components), ...walk(row.method), ...walk(row.variants)]
    .filter((v) => typeof v === "string").some((v) => {
      const haystack = " " + terms(v) + " ";
      return watches.some((w) => haystack.includes(" " + w + " "));
    });
}

export function previewInsertGroup(manifest, snapshot) {
  require(manifest?.version === "chef13-grouped-insert-preview-v1" && manifest.mode === "review-only"
    && Number.isSafeInteger(manifest.ingredientCount) && manifest.ingredientCount > 0
    && Array.isArray(manifest.entries) && manifest.entries.length > 0 && manifest.entries.length <= 30,
    "invalid review-only manifest");
  require(snapshot?.version === "chef13-direction-observation-v1" && snapshot.completeIngredientRoster === true
    && Array.isArray(snapshot.ingredients) && snapshot.ingredients.length === manifest.ingredientCount
    && Array.isArray(snapshot.buckets), "incomplete ingredient roster or snapshot");
  const ids = new Set();
  for (const x of snapshot.ingredients) {
    require(x && label(x.id) && label(x.ingredient) && strictLabels(x.aliases) && !ids.has(x.id)
      && Object.keys(x).length === 3, "invalid or repeated roster identity");
    ids.add(x.id);
  }
  const buckets = new Map(), priorIds = new Set();
  for (const b of snapshot.buckets) {
    require(b && ids.has(b.sourceId) && b.complete === true && Array.isArray(b.rows)
      && !buckets.has(b.sourceId), "missing, partial or repeated directional bucket");
    for (const r of b.rows) {
      require(r && Object.keys(r).sort().join(",") === ROW.join(",") && label(r.id) && r.ingredient_id === b.sourceId
        && !priorIds.has(r.id) && typeof r.text === "string" && typeof r.signature === "string" && digest(r.signature_hash)
        && Array.isArray(r.components) && Array.isArray(r.variants) && Array.isArray(r.diet_tags)
        && Array.isArray(r.allergen_flags) && Array.isArray(r.provenance), "invalid directional baseline row");
      priorIds.add(r.id);
    }
    buckets.set(b.sourceId, b.rows);
  }
  const seen = new Set(), keys = new Set(), usedBuckets = new Set();
  const planned = manifest.entries.map((e) => {
    require(e && typeof e.key === "string" && /^[a-f0-9]{24}$/.test(e.key) && !keys.has(e.key)
      && basis(e.from) && basis(e.to) && normalize(e.from.ingredient) !== normalize(e.to.ingredient)
      && strictLabels(e.sourceVocabulary) && strictLabels(e.targetVocabulary)
      && strictLabels(e.optionVocabulary)
      && (e.action === null || rowText(e.action) && !!normalize(e.action))
      && digest(e.expected?.sourceIdentity) && digest(e.expected?.targetIdentity)
      && digest(e.expected?.directionalRows), "invalid review entry");
    keys.add(e.key);
    const a = identity(snapshot.ingredients, e.from, e.sourceVocabulary, e.expected.sourceIdentity);
    const b = identity(snapshot.ingredients, e.to, e.targetVocabulary, e.expected.targetIdentity);
    require(a.id !== b.id, "self substitution");
    const arc = JSON.stringify([a.id, b.id]);
    require(!seen.has(arc), "duplicate planned direction");
    seen.add(arc);
    const old = buckets.get(a.id);
    require(old, "no complete source-direction bucket: " + e.from.ingredient);
    usedBuckets.add(a.id);
    require(directionalHash(old) === e.expected.directionalRows, "directional baseline changed: " + e.from.ingredient);
    const ratio = side(e.to) + " per " + side(e.from);
    require(ratio.length <= 160, "ratio exceeds display contract");
    const sig = normalize(e.from.ingredient) + " => " + normalize(e.to.ingredient) + " | context:general";
    const watches = [e.to.ingredient, ...b.aliases, ...e.targetVocabulary, ...e.optionVocabulary].map(terms);
    require(watches.every(Boolean), "empty watch term");
    require(!old.some((r) => collision(r, watches, sig)), "competing or near option: " + e.key);
    return {
      key: e.key, source: e.from.ingredient, target: e.to.ingredient, ratio,
      components: [{ item: e.to.ingredient, amount: e.to.amount, unit: e.to.unit }],
      method: e.action === null ? {} : { action: e.action }, dietTags: [], allergenFlags: [],
    };
  });
  require(usedBuckets.size === buckets.size, "unexpected extra source-direction bucket");
  return {
    disposition: "review-only-no-write",
    reviewHash: fingerprint({ manifest, planned }),
    planned,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    require(process.argv.length === 4, "usage: node che-13-grouped-insert-preview.mjs manifest.json snapshot.json");
    const [manifest, snapshot] = process.argv.slice(2).map((p) => JSON.parse(readFileSync(p, "utf8")));
    process.stdout.write(JSON.stringify(previewInsertGroup(manifest, snapshot), null, 2) + "\n");
  } catch (e) {
    process.stderr.write("grouped insert review refused: " + e.message + "\n");
    process.exitCode = 1;
  }
}
