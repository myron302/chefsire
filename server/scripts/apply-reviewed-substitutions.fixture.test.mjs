import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { enrichFixture, loadReviewedManifest, openFixture, validateFixtureUrl } from "./apply-reviewed-substitutions.fixture.mjs";

const ids = ["miso-to-soy-sauce", "almond-extract-to-almond-liqueur", "buttermilk-to-yogurt-milk"];
const url = process.env.CHE13_FIXTURE_DATABASE_URL;
const local = "postgresql://che13_fixture:fixture-only@127.0.0.1:5432/chefsire_che13_fixture";
test("rejects hosted, disguised, option-bearing and wrong-role URLs", () => {
  for (const s of [undefined, "", local.replace("127.0.0.1", "ep-example.neon.tech"), local.replace("127.0.0.1", "127.0.0.1.example.org"),
    local + "?host=somewhere.example", local.replace("che13_fixture:", "owner:"), local.replace("/chefsire_che13_fixture", "/production")])
    assert.throws(() => validateFixtureUrl(s), /loopback CHE-13 fixture URL/);
  assert.equal(validateFixtureUrl(local).host, "127.0.0.1");
});
test("real fixture transaction verifies preview, rollback, guards and replay", async () => {
  assert.ok(url, "Supply the isolated loopback fixture URL; this test must not silently skip");
  const c = await openFixture(url);
  const q = (s) => c.query(s);
  try {
    assert.deepEqual((await q("SELECT current_database() AS db, current_user AS role")).rows[0],
      { db: "chefsire_che13_fixture", role: "che13_fixture" });
    await q(`
      CREATE SCHEMA che13_pilot_fixture;
      CREATE TABLE che13_pilot_fixture.marker (token text NOT NULL);
      INSERT INTO che13_pilot_fixture.marker VALUES ('wrong-marker');
      CREATE TABLE che13_pilot_fixture.ingredients (id text PRIMARY KEY, ingredient text NOT NULL);
      CREATE TABLE che13_pilot_fixture.substitutions (
        id text PRIMARY KEY, ingredient_id text NOT NULL REFERENCES che13_pilot_fixture.ingredients(id),
        text text NOT NULL, signature text NOT NULL, signature_hash text NOT NULL, ratio text,
        components jsonb NOT NULL, method jsonb NOT NULL, provenance jsonb NOT NULL, context text,
        diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]',
        UNIQUE (ingredient_id, signature_hash)
      );
      INSERT INTO che13_pilot_fixture.ingredients VALUES
        ('i1','Miso'), ('i2','almond extract'), ('i3','Buttermilk'), ('i4','worcestershire sauce'), ('i5','worcestershire  sauce');
      INSERT INTO che13_pilot_fixture.substitutions VALUES
        ('miso','i1','soy sauce (general)','miso => soy sauce | context:general','0bdb00c610e1b1047683f1deabb46865a1f7f102be99977461df99eb8e6897f4','','[{"item":"soy sauce"}]','{}',
          '[{"source":"substitution_pairs.json","ingredient_original_id":"08115073","ingredient_processed_id":"82a61595","substitution_original_id":"865a9052","substitution_processed_id":"dab33b61"}]','general','["existing-tag"]','["existing-flag"]'),
        ('almond','i2','almond liqueur','almond liqueur','616a1f9a53598244dcf60b01e8006a72772f204de10f235e44dfaaff96375b79','','[]','{}','[]','','[]','[]'),
        ('yogurt','i3','plain yogurt + milk','plain yogurt + milk','b6a0c16e859ff16a344d565cc006abd479ef499d5ed8ec555d2f27e5aa6a2075','','[]','{}','[]','','[]','[]'),
        ('held','i4','brown sauce','brown sauce','held-old-value','','[]','{}','[]','','[]','[]');
    `);
    const read = async () => (await q("SELECT * FROM che13_pilot_fixture.substitutions ORDER BY id")).rows;
    const baseline = await read(), pilot = await loadReviewedManifest();
    const apply = (changes = {}) => enrichFixture(c, { pilot, ids, apply: true, ...changes });
    await assert.rejects(apply(), /fixture marker/);
    assert.deepEqual(await read(), baseline);
    await q("UPDATE che13_pilot_fixture.marker SET token='chef-sire-che13-ephemeral-fixture-v1'");
    const cli = spawnSync(process.execPath, [
      fileURLToPath(new URL("./apply-reviewed-substitutions.fixture.mjs", import.meta.url)), "--preview-fixture", ...ids,
    ], { encoding: "utf8", env: process.env, timeout: 10000 });
    assert.equal(cli.status, 0, cli.stderr);
    assert.deepEqual(JSON.parse(cli.stdout).map((r) => r.action), ids.map(() => "would-enrich-fixture"));
    assert.deepEqual(await read(), baseline);

    const tampered = structuredClone(pilot);
    tampered.entries[0].components[0].amount = 2;
    await assert.rejects(apply({ pilot: tampered }), /Manifest differs/);
    await assert.rejects(apply({ ids: [ids[0], "worcestershire-to-hp-sauce"] }), /explicitly selected/);
    assert.deepEqual(await read(), baseline);

    await q("UPDATE che13_pilot_fixture.substitutions SET ratio='existing custom value' WHERE id='almond'");
    const conflict = await read();
    await assert.rejects(apply(), /Expected old values differ/);
    assert.deepEqual(await read(), conflict, "the earlier attempted miso change rolled back");
    await q("UPDATE che13_pilot_fixture.substitutions SET ratio='' WHERE id='almond'");

    await q("INSERT INTO che13_pilot_fixture.ingredients VALUES ('variant','ＭＩＳＯ')");
    await assert.rejects(apply(), /Ambiguous or missing reviewed pair/);
    assert.deepEqual(await read(), baseline);
    await q("DELETE FROM che13_pilot_fixture.ingredients WHERE id='variant'");

    assert.deepEqual((await apply()).map((x) => x.action), ids.map(() => "enriched-fixture"));
    const after = await read(), miso = after.find((r) => r.id === "miso");
    assert.deepEqual(after.find((r) => r.id === "held"), baseline.find((r) => r.id === "held"));
    assert.equal(miso.ratio, "1 tsp soy sauce per 1 tbsp miso");
    assert.deepEqual(miso.components, [{ item: "soy sauce", amount: 1, unit: "tsp" }]);
    assert.deepEqual(miso.diet_tags, ["existing-tag"]);
    assert.deepEqual(miso.allergen_flags, ["existing-flag"]);
    assert.equal(miso.provenance.length, 2);
    assert.equal(miso.provenance[0].source, "substitution_pairs.json");
    assert.equal(miso.provenance[1].printedPage, 349);
    assert.deepEqual((await apply()).map((x) => x.action), ids.map(() => "unchanged"));
    assert.deepEqual(await read(), after);
  } finally { await c.end(); }
});
