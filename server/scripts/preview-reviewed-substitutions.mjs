import fs from "node:fs";
import { pathToFileURL } from "node:url";

const text = (value) => typeof value === "string" && value.trim().length > 0;
const name = (value) => typeof value === "string" ? value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ") : "";
const positive = (n) => Number.isFinite(n) && n > 0;
const units = new Set(["cup", "tbsp", "tsp", "dash", "small pinch"]);
const ingredientId = (row) => row.ingredientId ?? row.ingredient_id;
const unit = (value) => ({ tablespoon: "tbsp", teaspoon: "tsp", cups: "cup" })[name(value)] ?? name(value);
const signature = (ingredients) => JSON.stringify(ingredients.map(name).sort());
const allowedKeys = (object, keys) => object && typeof object === "object" && !Array.isArray(object) &&
  Object.keys(object).every((key) => keys.includes(key));

function checkMeasure(m, component = false) {
  return allowedKeys(m, component ? ["ingredient", "amount", "unit", "maxAmount", "measure"] : ["ingredient", "amount", "unit"]) &&
    text(m.ingredient) && positive(m.amount) && units.has(m.unit) &&
    (m.maxAmount === undefined || (positive(m.maxAmount) && m.maxAmount > m.amount && m.measure === undefined)) &&
    (m.measure === undefined || m.measure === "fill-to-total-after-first-component");
}

export function validatePilot(pilot) {
  if (!allowedKeys(pilot, ["schemaVersion", "status", "source", "entries"]) ||
      pilot.schemaVersion !== 1 || pilot.status !== "reviewed-preview-only" ||
      !allowedKeys(pilot.source, ["title", "author", "edition"]) ||
      !text(pilot.source.title) || !text(pilot.source.author) || !Number.isSafeInteger(pilot.source.edition) ||
      pilot.source.edition < 1 || !Array.isArray(pilot.entries) || !pilot.entries.length) {
    throw new Error("Invalid reviewed preview manifest");
  }
  const ids = new Set();
  const formulations = new Set();
  for (const x of pilot.entries) {
    if (!allowedKeys(x, ["id", "sourcePage", "original", "replacement", "components", "note"]) ||
        !text(x.id) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x.id) || ids.has(x.id) ||
        !Number.isSafeInteger(x.sourcePage) || x.sourcePage < 1 || !checkMeasure(x.original) ||
        !text(x.replacement) || !text(x.note) || !Array.isArray(x.components) || !x.components.length ||
        !x.components.every((m) => checkMeasure(m, true))) throw new Error("Invalid preview entry: " + (x?.id ?? "?"));
    const components = x.components.map((m) => name(m.ingredient));
    if (components.includes(name(x.original.ingredient)) || new Set(components).size !== components.length ||
        x.components.some((m, i) => m.measure !== undefined &&
          (m.measure !== "fill-to-total-after-first-component" || i !== 1 || x.components.length !== 2))) {
      throw new Error("Ambiguous component formulation: " + x.id);
    }
    const key = name(x.original.ingredient) + "\0" +
      JSON.stringify(x.components.map((m) => [name(m.ingredient), m.amount / x.original.amount, m.unit, m.maxAmount === undefined ? null : m.maxAmount / x.original.amount, m.measure ?? null]).sort()) +
      "\0" + x.original.unit;
    if (formulations.has(key)) throw new Error("Duplicate directional formulation: " + x.id);
    ids.add(x.id);
    formulations.add(key);
  }
  return pilot;
}

function existingComponents(row) {
  if (Array.isArray(row.components) && row.components.length) {
    const components = row.components.map((c) => name(c?.item ?? c?.ingredient));
    if (components.every(Boolean)) return components;
    return [];
  }
  if (!text(row.text)) return [];
  // Only recognize an exact label or an explicitly separated, unmeasured list;
  // no fuzzy matching, stripping quantities, or interpreting alternatives.
  return row.text.replace(/\s+\((?:general|dairy|baking|seasoning)\)\s*$/i, "").split("+").map(name);
}

function measured(row) {
  return text(row.ratio) || (Array.isArray(row.components) && row.components.some((c) => positive(c?.amount)));
}

function exactMeasures(entry, row) {
  if (text(row.ratio) || !Array.isArray(row.components) || row.components.length !== entry.components.length || !(Array.isArray(row.provenance) && row.provenance.some((s) => s?.reviewedPilotId === entry.id && s?.printedPage === entry.sourcePage))) return false;
  // Existing curated measurements may differ. Even matching ingredient labels
  // don't prove this reviewed amount made it into the catalog. Free-form ratio\n  // text can conflict with structured amounts and always needs review.
  if (!row.original || name(row.original.ingredient) !== name(entry.original.ingredient) ||
      row.original.amount !== entry.original.amount || unit(row.original.unit) !== entry.original.unit) return false;
  return entry.components.every((c) => row.components.some((d) => name(d.item ?? d.ingredient) === name(c.ingredient) &&
    d.amount === c.amount && unit(d.unit) === c.unit && (d.maxAmount ?? null) === (c.maxAmount ?? null) &&
    (d.measure ?? null) === (c.measure ?? null)));
}

export function previewReviewedPilot(pilot, inventory) {
  validatePilot(pilot);
  if (!allowedKeys(inventory, ["ingredients", "substitutions"]) || !Array.isArray(inventory.ingredients) ||
      !Array.isArray(inventory.substitutions)) throw new Error("Expected complete inventory arrays");
  const ingredients = new Map();
  for (const row of inventory.ingredients) {
    if (!text(row?.id) || !text(row?.ingredient) || ingredients.has(row.id)) throw new Error("Invalid or duplicate ingredient ID");
    ingredients.set(row.id, row);
  }
  const rowIds = new Set();
  for (const row of inventory.substitutions) {
    if (!text(row?.id) || rowIds.has(row.id) || !ingredients.has(ingredientId(row))) throw new Error("Invalid, duplicate or orphaned substitution ID");
    rowIds.add(row.id);
  }
  return pilot.entries.map((entry) => {
    const ids = [...ingredients.values()].filter((row) => name(row.ingredient) === name(entry.original.ingredient)).map((row) => row.id).sort();
    const expectedComponents = entry.components.map((c) => c.ingredient);
    const key = signature(expectedComponents);
    const candidates = inventory.substitutions.filter((row) => ids.includes(ingredientId(row)));
    const matched = candidates.filter((row) => signature(existingComponents(row)) === key);
    const near = candidates.filter((row) => !matched.includes(row) &&
      existingComponents(row).some((value) => expectedComponents.some((c) => name(c) === value)));
    const action = ids.length === 0 ? "original-not-in-snapshot" :
      ids.length > 1 ? "ambiguous-ingredient-ids" :
      matched.length > 1 ? "ambiguous-existing-formulation" :
      matched.length === 0 ? (near.length ? "review-distinct-formulation" : "review-possible-addition") :
      exactMeasures(entry, matched[0]) ? "already-enriched" :
      measured(matched[0]) ? "preserve-and-review-existing-measurements" : "review-possible-enrichment";
    const stableRows = (rows) => rows.map((row) => row.id).sort();
    return { entryId: entry.id, printedPage: entry.sourcePage, ingredient: entry.original.ingredient,
      alternative: entry.replacement, action, ingredientIds: ids, matchedRowIds: stableRows(matched),
      partialComponentRowIds: stableRows(near) };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) throw new Error("Usage: node server/scripts/preview-reviewed-substitutions.mjs <pilot.json> <complete-read-only-inventory.json>");
    const read = (filename) => JSON.parse(fs.readFileSync(filename, "utf8"));
    const report = previewReviewedPilot(read(process.argv[2]), read(process.argv[3]));
    console.log(JSON.stringify({ mode: "preview-only", report }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
