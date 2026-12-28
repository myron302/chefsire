import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const MANIFEST_SHA = "b85baa3a2786c771b0fe938479400e3bfdf2b026648ab0fe04a76496b4457850";
const MANIFEST = new URL("../data/substitutions/che-13-amount-only-next-batch.json", import.meta.url);
export const readAmountOnlyManifest = () => JSON.parse(readFileSync(MANIFEST, "utf8"));
const sha = (s) => createHash("sha256").update(s).digest("hex");
const norm = (s) => typeof s === "string" ? s.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ") : "";
const label = (s) => norm(s).replace(/\s+\((?:general|seasoning|baking|dairy)\)$/, "");
const aliases = {
  "ripe-bael-fruit-to-ripe-mangosteen": new Set(["ripe mangosteen", "ripe mangosteen segments"]),
  "onion-powder-to-onion-flakes": new Set(["onion flake", "onion flakes"]),
};
const component = (item) => typeof item === "object" && item !== null && !Array.isArray(item) &&
  Object.keys(item).length === 1 && typeof item.item === "string";

function inventoryShape(inventory) {
  if (!Array.isArray(inventory?.ingredients) || !Array.isArray(inventory?.substitutions) ||
      inventory.completeSnapshot !== true) throw new Error("Expected a complete, unfiltered inventory snapshot");
  const ingredients = new Set(), substitutions = new Set();
  for (const i of inventory.ingredients) {
    if (typeof i?.id !== "string" || !i.id || !norm(i.ingredient) || ingredients.has(i.id))
      throw new Error("Invalid or duplicate ingredient ID");
    ingredients.add(i.id);
  }
  for (const s of inventory.substitutions) {
    if (typeof s?.id !== "string" || !s.id || substitutions.has(s.id) || !ingredients.has(s.ingredient_id))
      throw new Error("Invalid, duplicate or orphaned substitution ID");
    substitutions.add(s.id);
  }
}

function candidate(row, entry) {
  const right = aliases[entry.key];
  return row.signature_hash === sha(entry.target.signature) || row.signature === entry.target.signature ||
    right.has(label(row.text)) || (Array.isArray(row.components) && row.components.length === 1 &&
      right.has(label(row.components[0]?.item)));
}

function exactOldState(row, target) {
  return Array.isArray(row.components) && row.components.every(component) &&
    row.components.length === target.expectedComponents.length &&
    row.components.every((c, i) => c.item === target.expectedComponents[i].item) &&
    !!row.method && typeof row.method === "object" && !Array.isArray(row.method) &&
    Object.keys(row.method).length === 0 &&
    Array.isArray(row.provenance) &&
    (target.expectedProvenanceSource === null ? row.provenance.length === 0 :
      row.provenance.length === 1 && row.provenance[0]?.source === target.expectedProvenanceSource);
}

export function previewAmountOnly(manifest, inventory) {
  if (sha(JSON.stringify(manifest)) !== MANIFEST_SHA) throw new Error("Unreviewed amount-only manifest");
  inventoryShape(inventory);
  const format = (x) => x.amount + " " + x.unit + " " + x.name;
  return manifest.entries.map((entry) => {
    const t = entry.target;
    const matchingIngredients = inventory.ingredients.filter((i) => norm(i.ingredient) === norm(t.ingredient));
    const ingredientIds = new Set(matchingIngredients.map((i) => i.id));
    const rows = inventory.substitutions.filter((r) => ingredientIds.has(r.ingredient_id) && candidate(r, entry));
    const row = rows[0];
    const exact = row?.text === t.text && row?.signature === t.signature &&
      row?.signature_hash === sha(t.signature) && row?.context === t.context;
    const status = ingredientIds.size === 0 ? "hold-ingredient-not-found" :
      ingredientIds.size > 1 ? "hold-ambiguous-ingredient" :
      rows.length === 0 ? "hold-substitution-not-found" :
      rows.length > 1 ? "hold-ambiguous-substitution" :
      !exact ? "hold-identity-mismatch" :
      row.ratio !== t.expectedRatio ? "hold-ratio-not-exactly-empty" :
      !exactOldState(row, t) ? "hold-existing-details-differ" : "review-amount-only";
    return {
      key: entry.key, printedPage: entry.printedPage, status,
      matchingIngredientCount: ingredientIds.size, matchingRowCount: rows.length,
      proposal: status === "review-amount-only" ? { expected: { ratio: t.expectedRatio },
        set: { ratio: format(entry.replacement) + " per " + format(entry.sourceIngredient) } } : null,
    };
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv.length !== 3) throw new Error("Use: node server/scripts/preview-che13-amount-only.mjs <complete-inventory.json>");
    const data = JSON.parse(readFileSync(process.argv[2], "utf8"));
    console.log(JSON.stringify({ mode: "review-only", results: previewAmountOnly(readAmountOnlyManifest(), data) }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
