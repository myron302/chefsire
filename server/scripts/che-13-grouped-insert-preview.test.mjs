import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { directionalHash, fingerprint, previewInsertGroup } from "./che-13-grouped-insert-preview.mjs";

const row = (id, from, text) => ({ id, ingredient_id: from, text, signature: id, signature_hash: fingerprint(id),
  ratio: "", context: "general", components: [], method: {}, provenance: [], diet_tags: [], allergen_flags: [], variants: [] });
function fixture() {
  const ingredients = Array.from({ length: 14 }, (_, i) => ({ id: "fictional-id-" + i,
    ingredient: i < 7 ? "fixture source " + i : "fixture target " + (i - 7), aliases: [] }));
  const buckets = ingredients.slice(0, 7).map((x, i) => ({
    sourceId: x.id, complete: true, rows: [row("prior-" + i, x.id, "prior stand-alone alternative " + i)],
  }));
  const entries = buckets.map((bucket, i) => {
    const src = ingredients[i], dst = ingredients[i + 7];
    return {
      key: (i + 1).toString(16).padStart(24, "0"),
      from: { ingredient: src.ingredient, amount: 1, unit: i === 0 ? "whole" : "cup" },
      to: { ingredient: dst.ingredient, amount: 1, unit: i === 0 ? "whole" : "cup" },
      sourceVocabulary: [], targetVocabulary: [], optionVocabulary: [],
      expected: { sourceIdentity: fingerprint(src), targetIdentity: fingerprint(dst), directionalRows: directionalHash(bucket.rows) },
      action: i === 0 ? "Keep the synthetic qualifier." : null,
    };
  });
  return {
    manifest: { version: "chef13-grouped-insert-preview-v1", mode: "review-only", ingredientCount: ingredients.length, entries },
    snapshot: { version: "chef13-direction-observation-v1", completeIngredientRoster: true, ingredients, buckets },
  };
}
const run = ({ manifest, snapshot }) => previewInsertGroup(manifest, snapshot);
function repin(f, i) { f.manifest.entries[i].expected.directionalRows = directionalHash(f.snapshot.buckets[i].rows); }
test("seven synthetic forward plans, reproducible, measured, no live identity leakage or writes", () => {
  const f = fixture(), before = structuredClone(f), result = run(f);
  assert.deepEqual(f, before);
  assert.equal(result.disposition, "review-only-no-write");
  assert.equal(result.planned.length, 7);
  assert.equal(result.planned[0].ratio, "1 whole fixture target 0 per 1 whole fixture source 0");
  assert.deepEqual(result.planned[0].components, [{ item: "fixture target 0", amount: 1, unit: "whole" }]);
  assert.deepEqual(result.planned[0].method, { action: "Keep the synthetic qualifier." });
  assert.deepEqual(result.planned[1].method, {});
  assert.ok(result.planned.every((x) => !x.dietTags.length && !x.allergenFlags.length));
  assert.doesNotMatch(JSON.stringify(result), /fictional-id-|prior stand-alone|INSERT INTO/);
  f.snapshot.ingredients.reverse();
  f.snapshot.buckets.reverse();
  assert.deepEqual(run(f), result);
});
test("eighth synthetic singular/plural fork holds the whole group rather than picking a target", () => {
  const f = fixture();
  f.snapshot.ingredients.push(
    { id: "held-source", ingredient: "fixture held source", aliases: [] },
    { id: "held-singular", ingredient: "fixture sprout", aliases: [] },
    { id: "held-plural", ingredient: "fixture sprouts", aliases: [] },
  );
  f.manifest.ingredientCount += 3;
  f.snapshot.buckets.push({ sourceId: "held-source", complete: true, rows: [] });
  f.manifest.entries.push({
    key: "8".padStart(24, "0"), from: { ingredient: "fixture held source", amount: 1, unit: "lb" },
    to: { ingredient: "fixture sprouts", amount: 1, unit: "lb" },
    sourceVocabulary: [], targetVocabulary: ["fixture sprout"], optionVocabulary: [], action: null,
    expected: { sourceIdentity: fingerprint(f.snapshot.ingredients.at(-3)),
      targetIdentity: fingerprint(f.snapshot.ingredients.at(-1)), directionalRows: directionalHash([]) },
  });
  assert.throws(() => run(f), /ambiguous ingredient/);
});
test("NFKC source collisions and target aliases are refused", () => {
  const f = fixture();
  f.snapshot.ingredients[1].aliases.push("Ｆｉｘｔｕｒｅ　ｓｏｕｒｃｅ 0");
  assert.throws(() => run(f), /ambiguous ingredient/);
  f.snapshot.ingredients[1].aliases = ["fixture target 0"];
  assert.throws(() => run(f), /ambiguous ingredient/);
});
test("pinned aliases collide with other canonical labels, other aliases and existing options", () => {
  for (const side of ["source", "target"]) {
    const f = fixture();
    const pinned = f.snapshot.ingredients[side === "source" ? 0 : 7], clash = f.snapshot.ingredients[1];
    pinned.aliases = [clash.ingredient];
    f.manifest.entries[0].expected[side + "Identity"] = fingerprint(pinned);
    assert.throws(() => run(f), /ambiguous ingredient/);
    pinned.aliases = ["Fixture alias"];
    clash.aliases = ["Ｆｉｘｔｕｒｅ　ａｌｉａｓ"];
    f.manifest.entries[0].expected[side + "Identity"] = fingerprint(pinned);
    assert.throws(() => run(f), /ambiguous ingredient/);
  }
  const g = fixture();
  const target = g.snapshot.ingredients[7];
  target.aliases = ["Fixture alias"];
  g.manifest.entries[0].expected.targetIdentity = fingerprint(target);
  g.snapshot.buckets[0].rows.push(row("prior-alias", "fictional-id-0", "Fixture alias"));
  repin(g, 0);
  assert.throws(() => run(g), /competing or near option/);
});
test("missing roster, partial bucket, and changed row each fail closed", () => {
  const f = fixture();
  f.snapshot.ingredients.pop();
  assert.throws(() => run(f), /incomplete ingredient roster/);
  const g = fixture();
  g.snapshot.buckets[0].complete = false;
  assert.throws(() => run(g), /partial/);
  const h = fixture();
  h.snapshot.buckets[0].rows[0].context = "baking";
  assert.throws(() => run(h), /baseline changed/);
});
test("even with a current fingerprint, same-direction exact, blend, and near alternatives are held", () => {
  for (const [str, comp, near] of [
    ["fixture target 0", [], []],
    ["other stuff", [{ item: "fixture target 0" }, { item: "other" }], []],
    ["2 cups fixture alias", [], ["fixture alias"]],
  ]) {
    const f = fixture();
    f.snapshot.buckets[0].rows.push({ ...row("new", "fictional-id-0", str), components: comp });
    f.manifest.entries[0].optionVocabulary = near;
    repin(f, 0);
    assert.throws(() => run(f), /competing or near option/);
  }
});
test("related reverse does not turn into a forward collision; planned reverse is separate", () => {
  const f = fixture();
  const original = f.manifest.entries[0];
  f.snapshot.buckets.push({ sourceId: "fictional-id-7", complete: true, rows: [] });
  f.manifest.entries.push({ ...original, key: "8".padStart(24, "0"), from: original.to, to: original.from,
    expected: { sourceIdentity: original.expected.targetIdentity, targetIdentity: original.expected.sourceIdentity,
      directionalRows: directionalHash([]) },
  });
  assert.equal(run(f).planned.length, 8);
  f.snapshot.buckets.at(-1).rows.push(row("reverse", "fictional-id-7", original.from.ingredient));
  f.manifest.entries.at(-1).expected.directionalRows = directionalHash(f.snapshot.buckets.at(-1).rows);
  assert.throws(() => run(f), /competing or near option/);
});
test("duplicate planned direction and invalid units fail closed", () => {
  const f = fixture();
  f.manifest.entries.push({ ...f.manifest.entries[0], key: "8".padStart(24, "0") });
  assert.throws(() => run(f), /duplicate planned direction/);
  const g = fixture();
  g.manifest.entries[0].to.unit = "bottle";
  assert.throws(() => run(g), /invalid review entry/);
});
test("CLI uses explicit synthetic JSON files, refuses invalid arguments, and emits no partial plan", (t) => {
  const script = fileURLToPath(new URL("./che-13-grouped-insert-preview.mjs", import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), "che13-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = join(dir, "manifest.json"), b = join(dir, "snapshot.json");
  const f = fixture();
  writeFileSync(a, JSON.stringify(f.manifest));
  writeFileSync(b, JSON.stringify(f.snapshot));
  const success = spawnSync(process.execPath, [script, a, b], { encoding: "utf8" });
  assert.equal(success.status, 0, success.stderr);
  assert.deepEqual(JSON.parse(success.stdout), run(f));
  f.snapshot.buckets[6].rows[0].ratio = "synthetic override";
  writeFileSync(b, JSON.stringify(f.snapshot));
  const refused = spawnSync(process.execPath, [script, a, b], { encoding: "utf8" });
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, "");
  assert.match(refused.stderr, /baseline changed/);
  const result = spawnSync(process.execPath, [script],
    { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /usage:/);
});
