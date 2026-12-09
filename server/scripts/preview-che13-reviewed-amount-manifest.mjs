import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const VERSION = "chef13-reviewed-amount-preview-v1";
const SCOPE = "plain-directional-recipe";
const SHA = /^[a-f0-9]{64}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const NAME = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} '\u2019-]{0,119}$/u;
const forbidden = new Set(["__proto__", "prototype", "constructor"]);
const dimensions = new Map([["count", "count"], ["g", "mass"], ["kg", "mass"], ["oz", "mass"], ["lb", "mass"],
  ["mL", "volume"], ["L", "volume"], ["tsp", "volume"], ["tbsp", "volume"], ["cup", "volume"]]);
const ingredientFields = ["id", "ingredient", "aliases"];
const rowFields = ["id", "ingredient_id", "text", "signature", "signature_hash", "context",
  "ratio", "components", "method", "provenance", "diet_tags", "allergen_flags", "variants"];

const invalid = (path, why) => { throw new Error(path + ": " + why); };
const normalized = (s) => s.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const plain = (o) => o && typeof o === "object" && !Array.isArray(o) &&
  (Object.getPrototypeOf(o) === null || Object.getPrototypeOf(o) === Object.prototype);
const canonical = (x) => x === null || typeof x !== "object" ? JSON.stringify(x) : Array.isArray(x)
  ? "[" + x.map(canonical).join(",") + "]"
  : "{" + Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + canonical(x[k])).join(",") + "}";

function checkJson(value, path = "input", depth = 0) {
  if (depth > 12) invalid(path, "JSON nesting is too deep");
  if (typeof value === "number" ? Number.isFinite(value) : value === null || ["string", "boolean"].includes(typeof value)) return;
  if (Array.isArray(value)) {
    if (Reflect.ownKeys(value).length !== value.length + 1) invalid(path, "non-JSON array");
    for (let i = 0; i < value.length; i += 1) {
      const item = Object.getOwnPropertyDescriptor(value, String(i));
      if (!item || !own(item, "value")) invalid(path, "non-JSON array item");
      checkJson(item.value, path + "[" + i + "]", depth + 1);
    }
    return;
  }
  if (!plain(value) || Reflect.ownKeys(value).length !== Object.keys(value).length) invalid(path, "expected plain JSON");
  for (const key of Object.keys(value)) {
    if (forbidden.has(key)) invalid(path, "unsafe JSON key");
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (!own(property, "value")) invalid(path, "non-JSON accessor");
    checkJson(property.value, path + "." + key, depth + 1);
  }
}

function fields(obj, names, path) {
  if (!plain(obj) || Object.keys(obj).length !== names.length || names.some((key) => !own(obj, key)))
    invalid(path, "unknown or missing fields; expected " + names.join(", "));
}
function str(value, path, limit, allowEmpty = false) {
  if (typeof value !== "string" || value.length > limit || /\p{Cc}/u.test(value) ||
      (!allowEmpty && !value.trim())) invalid(path, "invalid text");
}
function list(value, path, limit) {
  if (!Array.isArray(value) || value.length > limit) invalid(path, "invalid or too large list");
}
function name(value, path) {
  str(value, path, 120);
  if (!NAME.test(value) || value !== value.trim()) invalid(path, "ingredient name must be a single label");
}
function basis(value, path) {
  fields(value, ["amount", "unit"], path);
  if (!dimensions.has(value.unit) || typeof value.amount !== "number" ||
      !/^\d{1,4}(?:\.\d{1,4})?$/.test(String(value.amount)) || value.amount <= 0 || value.amount > 1000 ||
      (value.unit === "count" && !Number.isSafeInteger(value.amount)))
    invalid(path, "positive explicit quantity and supported unit required; count must be whole");
}
function details(row, path) {
  fields(row, rowFields, path);
  for (const key of ["id", "ingredient_id"]) str(row[key], path + "." + key, 180);
  for (const key of ["text", "signature"]) str(row[key], path + "." + key, 2000);
  if (typeof row.signature_hash !== "string" || !SHA.test(row.signature_hash)) invalid(path, "invalid signature hash");
  for (const key of ["ratio", "context"]) if (row[key] !== null) str(row[key], path + "." + key, 2000, true);
  for (const key of ["components", "provenance", "diet_tags", "allergen_flags", "variants"])
    list(row[key], path + "." + key, 100);
  if (!plain(row.method)) invalid(path + ".method", "expected metadata object");
}

/** Pin the exact projected row and canonical source; deliberately includes all ratio and non-ratio fields. */
export function canonicalRowSha256(ingredient, row) {
  checkJson({ ingredient, row });
  str(ingredient, "ingredient", 300);
  details(row, "row");
  return sha(canonical({ ingredient, row }));
}

function reviewManifest(m) {
  fields(m, ["version", "mode", "entries"], "manifest");
  if (m.version !== VERSION || m.mode !== "review-only") invalid("manifest", "only amount-only review is supported");
  list(m.entries, "entries", 100);
  if (!m.entries.length) invalid("manifest.entries", "at least one entry is required");
  const keys = new Set(), directions = new Set();
  for (const [i, e] of m.entries.entries()) {
    const p = "entries[" + i + "]";
    fields(e, ["key", "scope", "qualification", "from", "to", "target"], p);
    if (typeof e.key !== "string" || !SLUG.test(e.key) || keys.has(e.key)) invalid(p, "invalid or repeated key");
    keys.add(e.key);
    if (e.scope !== SCOPE || !["none", "review-required"].includes(e.qualification))
      invalid(p, "only plain directional recipe amounts are supported");
    for (const k of ["from", "to"]) {
      fields(e[k], ["ingredient", "basis"], p + "." + k);
      name(e[k].ingredient, p + "." + k + ".ingredient");
      basis(e[k].basis, p + "." + k + ".basis");
    }
    const from = normalized(e.from.ingredient), to = normalized(e.to.ingredient);
    if (from === to) invalid(p, "self-substitution is not directional");
    fields(e.target, ["signature", "signatureSha256", "expectedRowSha256"], p + ".target");
    str(e.target.signature, p + ".target.signature", 2000);
    if (e.target.signatureSha256 !== sha(e.target.signature) || typeof e.target.expectedRowSha256 !== "string" ||
        !SHA.test(e.target.expectedRowSha256)) invalid(p, "invalid exact signature or expected row fingerprint");
    const direction = canonical([from, to]);
    if (directions.has(direction)) invalid(p, "repeated directional pair");
    directions.add(direction);
  }
}

function inventory(snapshot) {
  fields(snapshot, ["completeIngredients", "completeSubstitutionSourceIds", "ingredients", "substitutions"], "snapshot");
  if (snapshot.completeIngredients !== true) invalid("snapshot", "ingredient roster must be declared complete");
  list(snapshot.ingredients, "ingredients", 30000);
  list(snapshot.substitutions, "substitutions", 100000);
  list(snapshot.completeSubstitutionSourceIds, "completeSubstitutionSourceIds", 30000);
  const IDs = new Set(), names = new Map(), aliasNames = new Map();
  const add = (index, k, value) => { const found = index.get(k) ?? []; found.push(value); index.set(k, found); };
  for (const i of snapshot.ingredients) {
    fields(i, ingredientFields, "ingredient");
    str(i.id, "ingredient.id", 180);
    str(i.ingredient, "ingredient.ingredient", 300);
    if (IDs.has(i.id)) invalid("snapshot.ingredients", "duplicate ingredient id");
    IDs.add(i.id);
    add(names, normalized(i.ingredient), i);
    list(i.aliases, "ingredient.aliases", 100);
    for (const alias of i.aliases) {
      str(alias, "ingredient.alias", 300);
      add(aliasNames, normalized(alias), i);
    }
  }
  const complete = new Set();
  for (const id of snapshot.completeSubstitutionSourceIds) {
    if (typeof id !== "string" || !IDs.has(id) || complete.has(id)) invalid("snapshot", "invalid complete source id");
    complete.add(id);
  }
  const rows = new Map(), rowIDs = new Set();
  for (const r of snapshot.substitutions) {
    details(r, "substitution");
    if (rowIDs.has(r.id) || !complete.has(r.ingredient_id)) invalid("snapshot", "duplicate row or row outside declared scope");
    rowIDs.add(r.id);
    add(rows, r.ingredient_id, r);
  }
  return { names, aliasNames, rows, complete };
}

function label(s) {
  return normalized(s).replace(/\s+\((?:general|baking|dairy|seasoning)\)$/, "");
}
const complex = (s) => /\b(?:and|or|with|plus|except|only|unless|optional|chopped|minced|divided|melted|drained|thawed|sifted|as needed|to taste|room temperature)\b/i.test(s);
const knownContext = new Set([null, "", "general"]);
const format = (e) => e.basis.amount + " " + (e.basis.unit === "count" ? "" : e.basis.unit + " ") + e.ingredient;

/** Inspect only; no database client, write instructions, or install path. */
export function previewReviewedAmounts(manifest, snapshot) {
  checkJson(manifest, "manifest");
  reviewManifest(manifest);
  checkJson(snapshot, "snapshot");
  const catalog = inventory(snapshot);
  const reviewHash = sha(canonical(manifest));
  const results = manifest.entries.map((e) => {
    const from = normalized(e.from.ingredient), to = normalized(e.to.ingredient);
    const held = (reason, extra = {}) => ({ key: e.key, status: "hold", reason, ...extra });
    if (e.qualification !== "none" || complex(from) || complex(to)) return held("qualified-or-composite-direction");
    if (dimensions.get(e.from.basis.unit) !== dimensions.get(e.to.basis.unit)) return held("different-measure-dimensions");
    const matches = catalog.names.get(from) ?? [];
    const alternateSources = (catalog.aliasNames.get(from) ?? []).some((i) => !matches.some((m) => m.id === i.id));
    if (matches.length !== 1 || alternateSources) return held("source-is-missing-or-ambiguous");
    const [source] = matches;
    if (!catalog.complete.has(source.id)) return held("incomplete-source-options");
    const rows = catalog.rows.get(source.id) ?? [];
    const candidates = rows.filter((r) => r.signature === e.target.signature || r.signature_hash === e.target.signatureSha256 ||
      label(r.text) === to || r.components.some((c) => plain(c) && typeof c.item === "string" && label(c.item) === to));
    if (candidates.length !== 1) return held("directional-option-is-missing-or-ambiguous");
    const [row] = candidates;
    if (row.signature !== e.target.signature || row.signature_hash !== e.target.signatureSha256 || label(row.text) !== to)
      return held("direction-or-signature-mismatch");
    if (!knownContext.has(row.context) || normalized(row.text).endsWith("(baking)") ||
        normalized(row.text).endsWith("(seasoning)") || normalized(row.text).endsWith("(dairy)") ||
        row.variants.length || Object.keys(row.method).length || row.components.length > 1)
      return held("existing-method-context-or-variant-needs-review");
    if (row.components.length) {
      const [c] = row.components;
      if (!plain(c) || Object.keys(c).length !== 1 || !own(c, "item") || typeof c.item !== "string" ||
          normalized(c.item) !== to) return held("existing-component-needs-review");
    }
    if (row.ratio !== "") return held("existing-ratio-is-not-exactly-blank");
    const seen = canonicalRowSha256(source.ingredient, row);
    if (seen !== e.target.expectedRowSha256) return held("expected-row-drift", { observedRowSha256: seen });
    const display = format(e.to) + " per " + format(e.from);
    if (display.length > 160) return held("display-exceeds-existing-ratio-field");
    return { key: e.key, status: "eligible-for-editorial-review", observedRowSha256: seen,
      draftDisplay: display, quantities: { from: { ...e.from.basis }, to: { ...e.to.basis } } };
  });
  return { version: VERSION, mode: "review-only", reviewHash, results };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv.length !== 4) throw new Error("Use: node server/scripts/preview-che13-reviewed-amount-manifest.mjs <private-manifest.json> <private-snapshot.json>");
    const [manifestFile, snapshotFile] = process.argv.slice(2);
    const [manifest, snapshot] = await Promise.all([manifestFile, snapshotFile].map(async (file) =>
      JSON.parse(await readFile(file, "utf8"))));
    console.log(JSON.stringify(previewReviewedAmounts(manifest, snapshot), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
