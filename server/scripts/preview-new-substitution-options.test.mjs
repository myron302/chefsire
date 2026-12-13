import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { previewNewSubstitutionOptions } from "./preview-new-substitution-options.mjs";

const scope = "complete_identity_and_directional_formulation_snapshot";
const row = (name, options = [], aliases = []) => ({ name, options, aliases });
const option = (text, components = []) => ({ text, components });
const capture = (...ingredients) => ({ complete: true, scope, ingredients });
const key = "serpa-pdo-to-serra-da-estrela-pdo";

test("only two separately reviewed directions are emitted and absent Serpa is an identity-only proposal", () => {
  const results = previewNewSubstitutionOptions(capture(row("hazelnut liqueur", [option("walnut liqueur")])));
  assert.deepEqual(results.map(({ key }) => key), ["hazelnut-liqueur-to-hazelnut-extract", key]);
  assert.equal(results[0].status, "REVIEW_NEW_DIRECTIONAL_OPTION");
  assert.deepEqual(results[0].formulation.replacementAmount, { min: 0.5, max: 0.75, unit: "US teaspoon" });
  assert.ok(results[0].formulation.conditions.some((condition) => /conditional/.test(condition)));
  assert.equal(results[0].source, "Hazelnut liqueur");
  assert.equal(results[0].replacement, "Hazelnut extract");
  assert.deepEqual(results[1], { key, status: "PROPOSE_CANONICAL_IDENTITY_FOR_REVIEW", canonicalSource: "Queijo Serpa PDO" });
});

test("a known canonical Serpa permits only the distinct equal-weight directional candidate", () => {
  const result = previewNewSubstitutionOptions(capture(
    row("Queijo Serpa PDO", [option("Nisa cheese")], ["Serpa"]),
    row("Queijo Serra da Estrela PDO", [], ["Serra da Estrela"]),
  ))[1];
  assert.equal(result.status, "REVIEW_NEW_DIRECTIONAL_OPTION");
  assert.equal(result.source, "Queijo Serpa PDO");
  assert.equal(result.replacement, "Queijo Serra da Estrela PDO");
  assert.deepEqual(result.formulation.sourceAmount, { value: 1, unit: "ounce by weight" });
  assert.deepEqual(result.formulation.replacementAmount, { min: 1, max: 1, unit: "ounce by weight" });
  assert.notEqual(result.source, result.replacement);
});

test("exact, variant, or near labelled directional formulations HOLD instead of proposing duplicates", () => {
  for (const existing of [
    option("Hazelnut extract"),
    option("Hazelnut extact (baking)"),
    option("Flavouring mix", ["hazelnut essence"]),
    option("Water plus culinary hazelnut extract"),
  ]) {
    const result = previewNewSubstitutionOptions(capture(row("hazelnut liqueur", [existing])))[0];
    assert.deepEqual([result.status, result.reason], ["HOLD", "existing_or_near_directional_formulation"]);
  }
  const result = previewNewSubstitutionOptions(capture(row("Queijo Serpa PDO", [option("1 oz Serra da Estrella")])))[1];
  assert.deepEqual([result.status, result.reason], ["HOLD", "existing_or_near_directional_formulation"]);
});

test("source aliases, near matches, duplicate identities, and inverse directions fail closed", () => {
  for (const input of [
    capture(row("Serpa cheese")),
    capture(row("Hidden source", [], ["Queijo Serpa DOP"])),
    capture(row("Queijo Serpa PDO"), row("Queijo Serpa PDO")),
  ]) {
    assert.equal(previewNewSubstitutionOptions(input)[1].reason, "source_identity_or_alias_needs_review");
  }
  assert.equal(previewNewSubstitutionOptions(capture(row("Queijo Serra da Estrela PDO", [option("Serpa")])))[1].reason, "reverse_formulation_needs_direction_review");
  assert.equal(previewNewSubstitutionOptions(capture(row("Queijo Serpa PDO"), row("Queijo da Serra da Estrela")))[1].reason, "replacement_identity_or_alias_needs_review");
  assert.equal(previewNewSubstitutionOptions(capture(row("Walnut liqueur")))[0].reason, "reviewed_canonical_source_not_found");
});

test("resolved capture aliases catch collisions in both directions without echoing them", () => {
  const forward = previewNewSubstitutionOptions(capture(
    row("Hazelnut liqueur", [option("Sweet flavour", ["Nut concentrate"])]),
    row("Hazelnut extract", [], ["Nut concentrate"]),
  ))[0];
  assert.equal(forward.reason, "existing_or_near_directional_formulation");
  assert.doesNotMatch(JSON.stringify(forward), /Nut concentrate/);
  const reverse = previewNewSubstitutionOptions(capture(
    row("Hazelnut liqueur", [], ["Frangelico"]),
    row("Hazelnut extract", [option("Frangelico")]),
  ))[0];
  assert.equal(reverse.reason, "reverse_formulation_needs_direction_review");
  assert.doesNotMatch(JSON.stringify(reverse), /Frangelico/);
});

test("a canonical snapshot alias claimed by a second ingredient row is ambiguous", () => {
  const source = previewNewSubstitutionOptions(capture(
    row("Hazelnut liqueur", [], ["Frangelico"]),
    row("Frangelico", [option("Hazelnut extract")]),
  ))[0];
  assert.equal(source.reason, "source_identity_or_alias_needs_review");
  const replacement = previewNewSubstitutionOptions(capture(
    row("Hazelnut liqueur"),
    row("Hazelnut extract", [], ["Nut concentrate"]),
    row("Other flavoring", [], ["Nut concentrate"]),
  ))[0];
  assert.equal(replacement.reason, "replacement_identity_or_alias_needs_review");
});

test("incomplete and malformed capture cannot imply absence", () => {
  for (const sample of [
    null, [], { complete: true, scope, ingredients: [] },
    { ...capture(row("hazelnut liqueur")), complete: false },
    { ...capture(row("hazelnut liqueur")), scope: "partial" },
    capture({ name: "hazelnut liqueur", aliases: [] }),
    capture(row("hazelnut liqueur", [{ text: "Hazelnut extract", components: [{ item: "hazelnut extract" }] }])),
  ]) {
    assert.ok(previewNewSubstitutionOptions(sample).every((result) =>
      result.status === "HOLD" && result.reason === "snapshot_incomplete_or_malformed"));
  }
});

test("CLI reads stdin, emits review decisions only, and does not echo malformed input", () => {
  const script = fileURLToPath(new URL("./preview-new-substitution-options.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script], { encoding: "utf8", input: JSON.stringify(capture(row("hazelnut liqueur"))) });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout)[0].status, "REVIEW_NEW_DIRECTIONAL_OPTION");
  const malformed = spawnSync(process.execPath, [script], { encoding: "utf8", input: "private-malformed-marker\n" });
  assert.equal(malformed.status, 2);
  assert.ok(JSON.parse(malformed.stdout).every((entry) => entry.status === "HOLD"));
  assert.doesNotMatch(malformed.stdout + malformed.stderr, /private-malformed-marker/);
});
