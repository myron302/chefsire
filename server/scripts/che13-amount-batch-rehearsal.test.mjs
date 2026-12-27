import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { canonicalRowSha256, previewReviewedAmounts } from "./preview-che13-reviewed-amount-manifest.mjs";
import { prepareAmountBatch } from "./prepare-che13-amount-batch.mjs";

const url = "postgresql://che13_batch_ci:fixture-only@127.0.0.1:55439/chefsire_che13_batch_ci";
const sha = (s) => createHash("sha256").update(s).digest("hex");
const ingredient = (id, name) => ({ id, ingredient: name, aliases: [] });
const basis = (i) => ({ amount: i % 3 === 1 ? 0.25 : 1, unit: ["count", "cup", "lb"][i % 3] });
const row = (id, source, target) => ({
  id, ingredient_id: source, text: target, signature: "fixture:" + id, signature_hash: sha("fixture:" + id), ratio: "",
  context: "general", components: [{ item: target }], method: {}, provenance: [{ source: "synthetic" }],
  diet_tags: [], allergen_flags: [], variants: [],
});
const pairs = Array.from({ length: 27 }, (_, i) => {
  const source = ingredient("s-" + i, "fixture root " + i), target = ingredient("t-" + i, "fixture tuber " + i);
  const before = row("r-" + String(i).padStart(2, "0"), source.id, target.ingredient);
  return { source, target, before, entry: {
    key: "fixture-" + i, scope: "plain-directional-recipe", qualification: "none",
    from: { ingredient: source.ingredient, basis: basis(i) },
    to: { ingredient: target.ingredient, basis: basis(i) },
    target: { signature: before.signature, signatureSha256: before.signature_hash,
      expectedRowSha256: canonicalRowSha256(source.ingredient, before) },
  } };
});
const manifest = { version: "chef13-reviewed-amount-preview-v1", mode: "review-only", entries: pairs.map((p) => p.entry) };
const unrelated = row("control", pairs[0].source.id, "Unrelated fixture vegetable");
const expectedSnapshot = {
  completeIngredients: true, ingredients: pairs.flatMap((p) => [p.source, p.target]),
  completeSubstitutionSourceIds: pairs.map((p) => p.source.id), substitutions: [unrelated, ...pairs.map((p) => p.before)],
};
const raw = Buffer.from(JSON.stringify(manifest));
const pins = { expectedManifestSha: sha(raw), expectedReviewSha: previewReviewedAmounts(manifest, expectedSnapshot).reviewHash };
const plan = prepareAmountBatch(raw, expectedSnapshot, pins);

test("offline pinning rejects tampered, held, incomplete, mixed-operation and wrong-size payloads", () => {
  assert.equal(plan.rows.length, 27);
  assert.throws(() => prepareAmountBatch(raw, expectedSnapshot), /Explicit expected/);
  assert.throws(() => prepareAmountBatch(Buffer.concat([raw, Buffer.from(" ")]), expectedSnapshot, pins), /reviewed digest/);
  assert.throws(() => prepareAmountBatch(raw, expectedSnapshot, { ...pins, expectedReviewSha: "0".repeat(64) }), /Canonical review digest/);
  const hold = structuredClone(expectedSnapshot);
  hold.substitutions.at(-1).ratio = "already has a measurement";
  assert.throws(() => prepareAmountBatch(raw, hold, pins), /Entire batch held/);
  hold.substitutions.pop();
  hold.completeSubstitutionSourceIds.pop();
  assert.throws(() => prepareAmountBatch(raw, hold, pins), /incomplete-source-options/);
  const wrong = { ...manifest, entries: manifest.entries.slice(1) }, wrongBytes = Buffer.from(JSON.stringify(wrong));
  assert.throws(() => prepareAmountBatch(wrongBytes, expectedSnapshot,
    { expectedManifestSha: sha(wrongBytes), expectedReviewSha: previewReviewedAmounts(wrong, expectedSnapshot).reviewHash }), /Exactly 27/);
  const mixed = Buffer.from(JSON.stringify({ ...manifest, entries: [...manifest.entries.slice(1), { ...manifest.entries[0], insert: true }] }));
  assert.throws(() => prepareAmountBatch(mixed, expectedSnapshot, { ...pins, expectedManifestSha: sha(mixed) }), /unknown or missing fields/);
});

test("all 27 synthetic rows: zero partial updates, replay-safe inverse, accurate Cook API", async (t) => {
  assert.equal(process.env.CHE13_BATCH_TEST_FIXTURE, url);
  assert.ok(!process.env.DATABASE_URL, "app DB must not be configured");
  const { default: pg } = await import("pg");
  const { default: express } = await import("express");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 4000 });
  await c.connect();
  t.after(() => c.end());
  const q = (sql, args) => c.query(sql, args);
  assert.deepEqual((await q("SELECT current_database() AS db, current_user AS role")).rows[0],
    { db: "chefsire_che13_batch_ci", role: "che13_batch_ci" });
  await q("CREATE TEMP TABLE substitution_ingredients(id varchar PRIMARY KEY, ingredient varchar(160) NOT NULL, aliases jsonb NOT NULL);" +
    "CREATE TEMP TABLE substitutions(id varchar PRIMARY KEY, ingredient_id varchar NOT NULL REFERENCES pg_temp.substitution_ingredients(id)," +
    "text text NOT NULL,signature varchar(256) NOT NULL,signature_hash varchar(64) NOT NULL,ratio varchar(160) NOT NULL," +
    "context varchar(80),components jsonb NOT NULL,method jsonb NOT NULL,provenance jsonb NOT NULL,diet_tags jsonb NOT NULL," +
    "allergen_flags jsonb NOT NULL,variants jsonb NOT NULL,UNIQUE(ingredient_id,signature_hash));");
  for (const x of expectedSnapshot.ingredients)
    await q("INSERT INTO pg_temp.substitution_ingredients VALUES ($1,$2,$3)", [x.id, x.ingredient, JSON.stringify(x.aliases)]);
  for (const x of expectedSnapshot.substitutions)
    await q("INSERT INTO pg_temp.substitutions SELECT (jsonb_populate_record(NULL::pg_temp.substitutions,$1)).*", [JSON.stringify(x)]);
  const snapshot = async () => ({
    ...expectedSnapshot,
    ingredients: (await q("SELECT * FROM pg_temp.substitution_ingredients ORDER BY id")).rows,
    substitutions: (await q("SELECT * FROM pg_temp.substitutions ORDER BY id")).rows,
  });
  const before = await snapshot();
  const expectedAfter = { ...before, substitutions: before.substitutions.map((r) =>
    ({ ...r, ratio: plan.rows.find((p) => p.before.id === r.id)?.ratio ?? r.ratio })) };

  // Test-only #1622 transaction pattern; this accepts no endpoint, manifest, or SQL from an external caller.
  async function rehearse(undo = false) {
    await q("BEGIN");
    try {
      await q("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='8s'; " +
        "LOCK TABLE pg_temp.substitution_ingredients, pg_temp.substitutions IN SHARE ROW EXCLUSIVE MODE");
      const current = await snapshot();
      const byId = new Map(plan.rows.map((p) => [p.before.id, p]));
      const states = new Set();
      const normalized = { ...current, substitutions: current.substitutions.map((r) => {
        const item = byId.get(r.id);
        if (!item) return r;
        assert.ok(r.ratio === "" || r.ratio === item.ratio, "stale amount");
        states.add(r.ratio === "" ? "before" : "after");
        return { ...r, ratio: "" };
      }) };
      assert.equal(states.size, 1, "mixed allocation");
      assert.deepEqual(prepareAmountBatch(raw, normalized, pins), plan, "direction and all projected prior fields pinned");
      const status = [...states][0], goal = undo ? "before" : "after";
      if (status !== goal) for (const p of plan.rows) {
        const result = await q("UPDATE pg_temp.substitutions SET ratio=$1 WHERE id=$2 AND ingredient_id=$3 " +
          "AND signature=$4 AND signature_hash=$5 AND ratio=$6",
        [undo ? "" : p.ratio, p.before.id, p.before.ingredient_id, p.before.signature, p.before.signature_hash, undo ? p.ratio : ""]);
        assert.equal(result.rowCount, 1, "conditional change must target exactly one directional row");
      }
      assert.deepEqual(await snapshot(), undo ? before : expectedAfter, "all non-ratio data and control rows must stay unchanged");
      await q("COMMIT");
      return status === goal ? 0 : plan.rows.length;
    } catch (err) {
      await q("ROLLBACK");
      throw err;
    }
  }
  const setRatio = (ratio) => q("UPDATE pg_temp.substitutions SET ratio=$1 WHERE id='r-26'", [ratio]);
  await setRatio("manual correction");
  await assert.rejects(rehearse(), /stale amount/);
  assert.equal((await snapshot()).substitutions.at(-1).ratio, "manual correction");
  await setRatio(plan.rows.at(-1).ratio);
  await assert.rejects(rehearse(), /mixed allocation/);
  await setRatio("");
  await q("UPDATE pg_temp.substitutions SET provenance='[]' WHERE id='r-26'");
  await assert.rejects(rehearse(), /expected-row-drift/);
  await q("UPDATE pg_temp.substitutions SET provenance=$1 WHERE id='r-26'", [JSON.stringify(pairs.at(-1).before.provenance)]);
  await q("ALTER TABLE pg_temp.substitutions ADD CONSTRAINT reject_last CHECK (id <> 'r-26' OR ratio = '')");
  await assert.rejects(rehearse(), /reject_last/);
  assert.deepEqual(await snapshot(), before, "failure of write 27 must roll back 26 earlier writes");
  await q("ALTER TABLE pg_temp.substitutions DROP CONSTRAINT reject_last");
  assert.equal(await rehearse(), 27);
  assert.equal(await rehearse(), 0);

  const { findCookSwaps } = await import("../routes/substitutions.ts");
  const app = express();
  app.get("/api/substitutions", async (req, res, next) => {
    try { await findCookSwaps(drizzle(c), req, res); }
    catch (err) { next(err); }
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
  t.after(() => new Promise((resolve, reject) => server.close((e) => e ? reject(e) : resolve())));
  async function lookup(name) {
    const query = new URLSearchParams({ view: "cook", q: name });
    const res = await fetch("http://127.0.0.1:" + server.address().port + "/api/substitutions?" + query);
    assert.equal(res.status, 200);
    return res.json();
  }
  for (const i of [0, 1, 2, 26]) {
    const p = pairs[i];
    const direct = (await lookup(p.source.ingredient)).direct;
    assert.equal(direct[0]?.id, p.before.id);
    assert.equal(direct[0].ratio, plan.rows[i].ratio);
    assert.equal(direct[0].text, p.target.ingredient);
    assert.deepEqual(direct[0].components, p.before.components);
    assert.deepEqual(direct[0].method, p.before.method);
    assert.deepEqual(direct[0].dietTags, []);
    assert.deepEqual(direct[0].allergenFlags, []);
  }
  assert.equal(await rehearse(true), 27);
  assert.equal(await rehearse(true), 0);
  assert.deepEqual(await snapshot(), before);
});
