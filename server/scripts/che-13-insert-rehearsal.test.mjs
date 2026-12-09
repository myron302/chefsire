import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import express from "express";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";

// Test-only. No exported mutation primitive, app DB, live IDs, or caller-provided write payload.
const FIXTURE = "postgresql://che13_insert_ci:fixture-only@127.0.0.1:55438/chefsire_che13_insert_ci";
const IDENTITY = { db: "chefsire_che13_insert_ci", role: "che13_insert_ci" };
const rows = [
  { id: "qa-lemon-lime", source: "qa-meyer-lemon", target: "qa-lime", from: "Meyer lemon", to: "lime",
    ratio: "1 whole lime per 1 whole Meyer lemon", item: { item: "lime", amount: 1, unit: "whole" },
    action: "Use whole fruit; do not use this as a juice or zest measurement.", near: ["key lime", "lime juice", "lime zest"] },
  { id: "qa-rice-oat", source: "qa-rice-bran", target: "qa-oat-bran", from: "rice bran", to: "oat bran",
    ratio: "1 cup oat bran per 1 cup rice bran", item: { item: "oat bran", amount: 1, unit: "cup" },
    action: "Measure the bran by volume, not weight.", near: ["oat flour", "oats", "oat oil"] },
  { id: "qa-swedish-corn", source: "qa-swedish-light", target: "qa-corn-light", from: "Swedish light syrup", to: "light corn syrup",
    ratio: "1 cup light corn syrup per 1 cup Swedish light syrup", item: { item: "light corn syrup", amount: 1, unit: "cup" },
    action: "Use the light variety; this ratio does not cover dark or unlabeled syrup.", near: ["corn syrup", "dark corn syrup"] },
];
const norm = (x) => String(x ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
const clean = (x) => norm(x).replace(/\s+\((?:general|baking|dairy|seasoning)\)$/, "");
const sha = (x) => createHash("sha256").update(x).digest("hex");
const direction = (x) => norm(x.from) + " => " + norm(x.to) + " | context:general";
const expected = (x) => ({
  id: x.id, ingredient_id: x.source, text: x.to, signature: direction(x), signature_hash: sha(direction(x)),
  ratio: x.ratio, context: "general", components: [x.item], method: { action: x.action },
  provenance: [{ source: "synthetic-rehearsal" }], diet_tags: [], allergen_flags: [], variants: [],
});
const rowShape = "id, ingredient_id, text, signature, signature_hash, ratio, context, components, method, provenance, diet_tags, allergen_flags, variants";

function assertIdentity(ingredients, expectedId, label) {
  const key = norm(label);
  const matches = ingredients.filter((i) => norm(i.ingredient) === key || i.aliases.some((a) => norm(a) === key));
  assert.deepEqual(matches, [{ id: expectedId, ingredient: label, aliases: [] }], "source or target identity changed: " + label);
}

async function rehearseLocalInsert(c) {
  await c.query("BEGIN");
  try {
    const ingredients = (await c.query("SELECT id, ingredient, aliases FROM pg_temp.substitution_ingredients")).rows;
    const old = (await c.query("SELECT " + rowShape + " FROM pg_temp.substitutions")).rows;
    const fresh = [];
    for (const candidate of rows) {
      assertIdentity(ingredients, candidate.source, candidate.from);
      assertIdentity(ingredients, candidate.target, candidate.to);
      const desired = expected(candidate);
      const watched = new Set([norm(candidate.to), ...candidate.near.map(norm)]);
      const related = old.filter((x) => x.ingredient_id === candidate.source &&
        (x.id === desired.id || x.signature_hash === desired.signature_hash || x.signature === desired.signature ||
          watched.has(clean(x.text)) || x.components.some((p) => watched.has(clean(p?.item)))));
      if (!related.length) {
        assert.ok(!old.some((x) => x.id === desired.id), "same fixture ID on another direction");
        fresh.push(desired);
        continue;
      }
      assert.equal(related.length, 1, "more than one competing same-direction option");
      assert.deepEqual(related[0], desired, "existing same-direction duplicate, near match, or stale shape");
    }
    assert.ok(fresh.length === rows.length || fresh.length === 0, "mixed already-present and missing batch");
    for (const x of fresh) {
      const result = await c.query("INSERT INTO pg_temp.substitutions (" + rowShape + ") VALUES (" +
        "$1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb)",
        [x.id, x.ingredient_id, x.text, x.signature, x.signature_hash, x.ratio, x.context,
          ...[x.components, x.method, x.provenance, x.diet_tags, x.allergen_flags, x.variants].map((p) => JSON.stringify(p))]);
      assert.equal(result.rowCount, 1);
    }
    await c.query("COMMIT");
    return fresh.length;
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  }
}

test("disposable PostgreSQL direction rehearsal: reject conflicts, atomically insert only three exact options, verify real Cook HTTP", async (t) => {
  assert.equal(process.env.CHE13_INSERT_TEST_FIXTURE, FIXTURE, "refusing any endpoint except the exact disposable fixture");
  assert.ok(!process.env.DATABASE_URL, "no app/hosted database configuration permitted");
  const c = new pg.Client({ connectionString: FIXTURE, connectionTimeoutMillis: 4000 });
  await c.connect();
  t.after(() => c.end());
  assert.deepEqual((await c.query("SELECT current_database() AS db,current_user AS role")).rows[0], IDENTITY);
  const { findCookSwaps } = await import("../routes/substitutions.ts");
  const q = (s, args) => c.query(s, args);
  // All fixture DDL and DML is temp-scoped; there is no permanent schema path.
  await q("CREATE TEMP TABLE substitution_ingredients (id varchar PRIMARY KEY, ingredient varchar(160) NOT NULL," +
    "aliases jsonb NOT NULL DEFAULT '[]'); CREATE TEMP TABLE substitutions (" +
    "id varchar PRIMARY KEY, ingredient_id varchar NOT NULL REFERENCES pg_temp.substitution_ingredients(id)," +
    "text text NOT NULL, signature varchar(256) NOT NULL, signature_hash varchar(64) NOT NULL, ratio varchar(160) DEFAULT ''," +
    "context varchar(80) DEFAULT '', components jsonb NOT NULL DEFAULT '[]', method jsonb NOT NULL DEFAULT '{}'," +
    "provenance jsonb NOT NULL DEFAULT '[]', diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]'," +
    "variants jsonb NOT NULL DEFAULT '[]', UNIQUE(ingredient_id,signature_hash));");
  const addIngredient = (id, name) => q("INSERT INTO pg_temp.substitution_ingredients(id,ingredient) VALUES ($1,$2)", [id, name]);
  const addPrior = (id, source, other) => q(
    "INSERT INTO pg_temp.substitutions(id,ingredient_id,text,signature,signature_hash) VALUES ($1,$2,$3,$4,$5)",
    [id, source, other, "fixture:" + id, sha("fixture:" + id)],
  );
  for (const c of rows) {
    await addIngredient(c.source, c.from);
    await addIngredient(c.target, c.to);
  }
  await addIngredient("qa-plain-lemon", "lemon");
  await addIngredient("qa-key-lime", "key lime");
  await addIngredient("qa-gold", "golden syrup");
  await addIngredient("qa-unqualified-corn", "corn syrup");
  // Controls are synthetic approximations, not copied catalog rows.
  await addPrior("prior-lemon-lime", "qa-plain-lemon", "lime");
  await addPrior("prior-key-citrus", "qa-key-lime", "citrus blend");
  await addPrior("prior-lime-lemon", "qa-lime", "lemon");
  await addPrior("prior-bran", "qa-rice-bran", "bran blend");
  await addPrior("prior-syrup", "qa-swedish-light", "golden syrup");
  await addPrior("prior-dark-syrup", "qa-unqualified-corn", "caramel");
  const snapshot = async () => (await q("SELECT " + rowShape + " FROM pg_temp.substitutions ORDER BY id")).rows;
  const ingredients = async () => (await q("SELECT * FROM pg_temp.substitution_ingredients ORDER BY id")).rows;
  const baseline = await snapshot();
  const initialIngredients = await ingredients();

  const app = express();
  app.get("/api/substitutions", async (req, res, next) => {
    try { await findCookSwaps(drizzle(c), req, res); }
    catch (error) { next(error); }
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
  t.after(() => new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const lookup = async (term, diet) => {
    const p = new URLSearchParams({ view: "cook", q: term });
    if (diet) p.set("diet", diet);
    const answer = await fetch("http://127.0.0.1:" + server.address().port + "/api/substitutions?" + p);
    assert.equal(answer.status, 200, await answer.clone().text());
    return answer.json();
  };

  for (const c of rows) assert.ok(!(await lookup(c.from)).direct.some((x) => x.text === c.to));
  await addIngredient("qa-collision", "Ｍｅｙｅｒ  ｌｅｍｏｎ");
  await assert.rejects(rehearseLocalInsert(c), /identity changed/);
  await q("DELETE FROM pg_temp.substitution_ingredients WHERE id='qa-collision'");
  await q("UPDATE pg_temp.substitution_ingredients SET ingredient='Meyer lemon juice' WHERE id='qa-meyer-lemon'");
  await assert.rejects(rehearseLocalInsert(c), /identity changed/);
  await q("UPDATE pg_temp.substitution_ingredients SET ingredient='Meyer lemon' WHERE id='qa-meyer-lemon'");
  await q("UPDATE pg_temp.substitution_ingredients SET aliases='[\"lime\"]' WHERE id='qa-key-lime'");
  await assert.rejects(rehearseLocalInsert(c), /identity changed/);
  await q("UPDATE pg_temp.substitution_ingredients SET aliases='[]' WHERE id='qa-key-lime'");
  await q("UPDATE pg_temp.substitution_ingredients SET ingredient='oat brans' WHERE id='qa-oat-bran'");
  await assert.rejects(rehearseLocalInsert(c), /identity changed/);
  await q("UPDATE pg_temp.substitution_ingredients SET ingredient='oat bran' WHERE id='qa-oat-bran'");
  await addPrior("qa-near", "qa-meyer-lemon", "lime juice");
  await assert.rejects(rehearseLocalInsert(c), /duplicate, near match, or stale shape/);
  await q("DELETE FROM pg_temp.substitutions WHERE id='qa-near'");
  await addPrior("qa-duplicate", "qa-rice-bran", "oat bran (general)");
  await addPrior("qa-near", "qa-rice-bran", "oat flour");
  await assert.rejects(rehearseLocalInsert(c), /competing same-direction option/);
  await q("DELETE FROM pg_temp.substitutions WHERE id IN ('qa-duplicate','qa-near')");
  assert.deepEqual(await snapshot(), baseline);

  await q("ALTER TABLE pg_temp.substitutions ADD CONSTRAINT force_third_failure CHECK (id <> 'qa-swedish-corn')");
  await assert.rejects(rehearseLocalInsert(c), /force_third_failure/);
  assert.deepEqual(await snapshot(), baseline, "two earlier additions must roll back on the third failure");
  await q("ALTER TABLE pg_temp.substitutions DROP CONSTRAINT force_third_failure");
  assert.equal(await rehearseLocalInsert(c), 3);
  const after = await snapshot();
  assert.deepEqual(after.filter((r) => !rows.some((x) => x.id === r.id)), baseline, "all existing rows are untouched");
  assert.deepEqual(await ingredients(), initialIngredients, "no source or target ingredient is inserted or changed");
  assert.equal(await rehearseLocalInsert(c), 0);
  assert.deepEqual(await snapshot(), after);

  for (const c of rows) {
    const out = await lookup(c.from);
    assert.equal(out.ingredient, c.from);
    const best = out.direct[0];
    assert.equal(best.id, c.id, "reviewed measured swap first among exact direct options");
    assert.equal(best.ingredient, c.from);
    assert.equal(best.text, c.to);
    assert.equal(best.ratio, c.ratio);
    assert.deepEqual(best.components, [c.item]);
    assert.deepEqual(best.method, { action: c.action });
    assert.deepEqual(best.dietTags, []);
    assert.deepEqual(best.allergenFlags, []);
    assert.ok(!(await lookup(c.to)).direct.some((x) => x.id === c.id || x.text === c.from.toLowerCase()), "no auto-created reverse swap");
    assert.ok(!(await lookup(c.from, "vegan")).direct.some((x) => x.id === c.id), "no implicit vegan tag");
  }
  for (const term of ["lemon", "key lime", "corn syrup"]) {
    assert.ok(!(await lookup(term)).direct.some((x) => rows.some((r) => r.id === x.id)), "no broad or neighboring label in Direct");
  }

  await q("UPDATE pg_temp.substitutions SET ratio='operator edit' WHERE id='qa-swedish-corn'");
  const stale = await snapshot();
  await assert.rejects(rehearseLocalInsert(c), /duplicate, near match, or stale shape/);
  assert.deepEqual(await snapshot(), stale, "an existing reviewed shape that drifted is never overwritten");
  await q("DELETE FROM pg_temp.substitutions WHERE id='qa-swedish-corn'");
  const mixed = await snapshot();
  await assert.rejects(rehearseLocalInsert(c), /mixed already-present and missing batch/);
  assert.deepEqual(await snapshot(), mixed);
});
