// Review only. This module opens no database and is not imported by serving code.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const manifest = JSON.parse(readFileSync(new URL("../data/substitutions/che-13-reviewed-new-options.json", import.meta.url), "utf8"));
const scope = "complete_identity_and_directional_formulation_snapshot";
const MAX_SNAPSHOT_BYTES = 80 * 1024 * 1024;

const normalize = (value) => value.normalize("NFKD").replace(/\p{M}/gu, "")
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const nameSet = (identity) => [identity.name, ...identity.aliases].map(normalize);
const collisionNames = (identity) => identity.collisionNames.map(normalize);
const text = (value) => typeof value === "string" && value.trim() !== "" && normalize(value).length > 0;
const texts = (values) => Array.isArray(values) && values.every(text);
const phraseIn = (haystack, needle) => (" " + haystack + " ").includes(" " + needle + " ");

function oneEditApart(left, right) {
  if (left === right || Math.abs(left.length - right.length) > 1) return false;
  let i = 0;
  while (i < Math.min(left.length, right.length) && left[i] === right[i]) i++;
  if (left.length === right.length) return left.slice(i + 1) === right.slice(i + 1)
    || (left[i] === right[i + 1] && left[i + 1] === right[i] && left.slice(i + 2) === right.slice(i + 2));
  if (left.length > right.length) return left.slice(i + 1) === right.slice(i);
  return left.slice(i) === right.slice(i + 1);
}

function nearName(query, expected) {
  if (collisionNames(expected).includes(query)) return true;
  return nameSet(expected).some((candidate) => candidate.length >= 5 && (
    oneEditApart(query, candidate) || (candidate.includes(" ") && (phraseIn(query, candidate) || (query.includes(" ") && phraseIn(candidate, query))))
  ));
}

function identities(rows, expected) {
  const approvedNames = new Set(nameSet(expected));
  const canonicalName = normalize(expected.name);
  const canonical = [], ambiguous = [];
  for (const row of rows) {
    const name = normalize(row.name);
    const aliases = row.aliases.map(normalize);
    if (name === canonicalName) {
      canonical.push(row);
    } else if (approvedNames.has(name) || aliases.some((alias) => approvedNames.has(alias))
      || [name, ...aliases].some((candidate) => nearName(candidate, expected))) {
      ambiguous.push(row);
    }
  }
  return { canonical, ambiguous };
}

function hasNearPhrase(value, name) {
  const tokens = value.split(" ");
  const count = name.split(" ").length;
  if (name.length < 5 || count < 2) return false;
  return tokens.some((_, index) => index + count <= tokens.length && oneEditApart(tokens.slice(index, index + count).join(" "), name));
}

function hasFormulation(row, identity) {
  const names = nameSet(identity);
  const near = collisionNames(identity);
  // A mention, qualifier, unreviewed spelling, or partial match is sufficient to HOLD.
  // It is never interpreted as proof that the existing option is interchangeable.
  return [normalize(row.text), ...row.components.map(normalize)].some((candidate) =>
    [...names, ...near].some((name) => phraseIn(candidate, name) || hasNearPhrase(candidate, name)) || nearName(candidate, identity));
}

function structurallyComplete(capture) {
  return capture?.complete === true && capture.scope === scope && Array.isArray(capture.ingredients)
    && capture.ingredients.length > 0 && capture.ingredients.every((row) =>
      row && text(row.name) && texts(row.aliases) && Array.isArray(row.options)
      && row.options.every((option) => option && text(option.text) && texts(option.components)));
}

const hold = (candidate, reason) => ({ key: candidate.key, status: "HOLD", reason });

export function previewNewSubstitutionOptions(capture) {
  if (!structurallyComplete(capture)) return manifest.candidates.map((candidate) => hold(candidate, "snapshot_incomplete_or_malformed"));
  const rows = capture.ingredients;
  return manifest.candidates.map((candidate) => {
    const source = identities(rows, candidate.source);
    const replacement = identities(rows, candidate.replacement);
    if (source.canonical.length > 1 || source.ambiguous.length)
      return hold(candidate, "source_identity_or_alias_needs_review");
    if (replacement.canonical.length > 1 || replacement.ambiguous.length)
      return hold(candidate, "replacement_identity_or_alias_needs_review");
    // Canonical capture aliases suppress a candidate on collision, but never become approved or appear in output.
    const sourceForCollision = { ...candidate.source, aliases: [...candidate.source.aliases, ...(source.canonical[0]?.aliases ?? [])] };
    const replacementForCollision = { ...candidate.replacement, aliases: [...candidate.replacement.aliases, ...(replacement.canonical[0]?.aliases ?? [])] };
    if (source.canonical[0]?.options.some((option) => hasFormulation(option, replacementForCollision)))
      return hold(candidate, "existing_or_near_directional_formulation");
    if (replacement.canonical[0]?.options.some((option) => hasFormulation(option, sourceForCollision)))
      return hold(candidate, "reverse_formulation_needs_direction_review");
    if (!source.canonical.length) {
      if (candidate.sourceDisposition !== "allow_missing_canonical_proposal")
        return hold(candidate, "reviewed_canonical_source_not_found");
      // An absent ingredient is a review item, not a creation payload.
      return { key: candidate.key, status: "PROPOSE_CANONICAL_IDENTITY_FOR_REVIEW", canonicalSource: candidate.source.name };
    }
    return {
      key: candidate.key,
      status: "REVIEW_NEW_DIRECTIONAL_OPTION",
      source: candidate.source.name,
      replacement: candidate.replacement.name,
      formulation: structuredClone(candidate.formulation),
      references: structuredClone(candidate.references),
    };
  });
}

async function cli() {
  try {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      if (bytes > MAX_SNAPSHOT_BYTES) throw new Error("snapshot_too_large");
      chunks.push(chunk);
    }
    const capture = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    console.log(JSON.stringify(previewNewSubstitutionOptions(capture), null, 2));
  } catch {
    // Do not print caller input or identifiers on malformed data.
    console.log(JSON.stringify(previewNewSubstitutionOptions(null), null, 2));
    process.exitCode = 2;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await cli();
