import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { canonicalRowSha256, previewReviewedAmounts } from "../scripts/preview-che13-reviewed-amount-manifest.mjs";

const run = promisify(execFile);
const sha = (s) => createHash("sha256").update(s).digest("hex");
const op = fileURLToPath(new URL("./che13-reviewed-233-amounts.mjs", import.meta.url));
const db = "chefsire_che13_release_233_ci", role = "che13_release_233_ci";
const url = "postgresql://" + role + ":fixture-only@127.0.0.1:55441/" + db;
const target = "127.0.0.1:55441/" + db + "@" + role;
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CHE13_233_DATABASE_URL: url };
const row = (id, source, label) => ({
  id, ingredient_id: source, text: label, signature: "test:" + id, signature_hash: sha("test:" + id),
  context: "general", ratio: "", components: [{ item: label }], method: {}, provenance: [], diet_tags: [],
  allergen_flags: [], variants: [],
});
const pairs = Array.from({ length: 233 }, (_, i) => {
  const ingredient = "fixture herb " + i, swap = "fixture seed " + i;
  const source = { id: "s" + i, ingredient, aliases: [] };
  const before = row("r" + String(i).padStart(2, "0"), source.id, swap);
  const basis = { amount: 1, unit: ["count", "cup", "lb"][i % 3] };
  return { source, before, entry: {
    key: "fixture-" + i, scope: "plain-directional-recipe", qualification: "none",
    from: { ingredient, basis }, to: { ingredient: swap, basis },
    target: { signature: before.signature, signatureSha256: before.signature_hash,
      expectedRowSha256: canonicalRowSha256(ingredient, before) },
  } };
});
const other = row("control", pairs[0].source.id, "unrelated fixture leaf");
const snapshot = { completeIngredients: true, completeSubstitutionSourceIds: pairs.map((p) => p.source.id),
  ingredients: pairs.map((p) => p.source), substitutions: [...pairs.map((p) => p.before), other] };
const chunks = [0, 100, 200].map((start) => {
  const manifest = { version: "chef13-reviewed-amount-preview-v1", mode: "review-only",
    entries: pairs.slice(start, start + 100).map((p) => p.entry) };
  return { manifest, ...previewReviewedAmounts(manifest, snapshot) };
});
const bytes = JSON.stringify({ version: "che13-amount-233-review-only-v1",
  chunks: chunks.map(({ manifest, reviewHash }) => ({ manifest, reviewHash })) });
const pin = sha(bytes);
const reviewPin = sha(JSON.stringify(chunks.map(({ reviewHash }) => reviewHash)));
const results = chunks.flatMap(({results}) => results);

function invoke(script, args, environment) {
  return run(process.execPath, [script, ...args], { env: environment, timeout: 30000 })
    .then((r) => JSON.parse(r.stdout), (err) => { throw new Error(err.stderr || err.message); });
}

test("untouched release CLI refuses synthetic input before attempting any connection", async (t) => {
  const dir = await mkdtemp(join(dirname(op), ".che13-refuse-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "manifest.json");
  await writeFile(path, bytes);
  for (const args of [["plan", path], ["apply", path, path], ["rollback", path, path]]) {
    await assert.rejects(invoke(op, args, { ...env, CHE13_233_WRITE_OPT_IN: "che13-reviewed-233-amounts-v1",
      CHE13_233_CONFIRM_TARGET: target, CHE13_233_CONFIRM_MANIFEST_SHA: pin }), /pinned exact file bytes/);
  }
});

test("identical operator body with two synthetic pins, hosted disposable PostgreSQL", async (t) => {
  assert.equal(process.env.CHE13_233_TEST_DATABASE, url, "CI only: exact isolated loopback database");
  assert.ok(!process.env.DATABASE_URL, "application endpoint cannot be available to this test");
  const { default: pg } = await import("pg");
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 4000 });
  await c.connect();
  t.after(() => c.end());
  const q = (sql, args) => c.query(sql, args);
  assert.deepEqual((await q("SELECT current_database() AS db,current_user AS role")).rows[0], { db, role });
  await q("CREATE TABLE public.substitution_ingredients(id varchar PRIMARY KEY, ingredient varchar(160) NOT NULL, " +
    "aliases jsonb NOT NULL, created_at timestamp DEFAULT now()); " +
    "CREATE TABLE public.substitutions(id varchar PRIMARY KEY, ingredient_id varchar NOT NULL REFERENCES public.substitution_ingredients(id)," +
    "text text NOT NULL,signature varchar(256) NOT NULL,signature_hash varchar(64) NOT NULL,ratio varchar(160)," +
    "context varchar(80),components jsonb NOT NULL,method jsonb NOT NULL,provenance jsonb NOT NULL,diet_tags jsonb NOT NULL," +
    "allergen_flags jsonb NOT NULL,variants jsonb NOT NULL,created_at timestamp DEFAULT now(),UNIQUE(ingredient_id,signature_hash));");
  for (const x of snapshot.ingredients)
    await q("INSERT INTO public.substitution_ingredients(id,ingredient,aliases) VALUES ($1,$2,$3)",
      [x.id, x.ingredient, JSON.stringify(x.aliases)]);
  const add = async (x) => {
    const keys = Object.keys(x);
    const columnList = keys.join(",");
    await q("INSERT INTO public.substitutions(" + columnList + ") SELECT " + columnList +
       " FROM jsonb_populate_record(NULL::public.substitutions,$1)", [JSON.stringify(x)]);
  };
  for (const x of snapshot.substitutions) await add(x);
  const read = async () => ({
    ingredients: (await q("SELECT to_jsonb(i) AS data FROM public.substitution_ingredients i ORDER BY id")).rows,
    rows: (await q("SELECT to_jsonb(s) AS data FROM public.substitutions s ORDER BY id")).rows,
  });
  const baseline = await read();

  const dir = await mkdtemp(join(dirname(op), ".che13-synthetic-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const [script, mp, pp, ap, fp] = ["test-operator.mjs", "manifest.json", "plan.json", "applied.json", "forged.json"]
    .map((name) => join(dir, name));
  // No test-mode API in the shipping operator. Substitute only the two private data pins in
  // a transient module and rebase its relative preview import one directory for resolution.
  const original = await readFile(op, "utf8");
  const patched = original.replace(/const MANIFEST_SHA = "[a-f0-9]{64}";/, 'const MANIFEST_SHA = "' + pin + '";')
    .replace(/const REVIEW_SHA = "[a-f0-9]{64}";/, 'const REVIEW_SHA = "' + reviewPin + '";')
    .replace('from "../scripts/', 'from "../../scripts/');
  assert.notEqual(original, patched);
  await Promise.all([writeFile(script, patched), writeFile(mp, bytes)]);

  const writeEnv = { ...env, CHE13_233_WRITE_OPT_IN: "che13-reviewed-233-amounts-v1",
    CHE13_233_CONFIRM_TARGET: target, CHE13_233_CONFIRM_MANIFEST_SHA: pin };
  const cmd = (mode, file, e = writeEnv) => invoke(script, file ? [mode, mp, file] : [mode, mp], e);
  const plan = await cmd("plan", null, env);
  assert.equal(plan.status, "before");
  assert.equal(plan.changed, 0);
  assert.equal(plan.target.host, "127.0.0.1");
  assert.deepEqual(await read(), baseline);
  await writeFile(pp, JSON.stringify(plan));
  await assert.rejects(cmd("apply", pp, env), /Write disabled/);
  await assert.rejects(cmd("apply", pp, { ...writeEnv, CHE13_233_CONFIRM_TARGET: target + "-typo" }), /Write disabled/);
  await assert.rejects(cmd("plan", null, { ...env, DATABASE_URL: "existing" }), /Unset application/);
  await assert.rejects(cmd("plan", null, { ...env, CHE13_233_DATABASE_URL: url + "?sslmode=disable" }), /without parameters/);
  await writeFile(fp, JSON.stringify({ ...plan, scope: "forged" }));
  await assert.rejects(cmd("apply", fp), /Receipt does not match/);
  await q("ALTER TABLE public.substitutions ENABLE ROW LEVEL SECURITY");
  await assert.rejects(cmd("apply", pp), /row-level security/);
  await q("ALTER TABLE public.substitutions DISABLE ROW LEVEL SECURITY");
  await q("INSERT INTO public.substitution_ingredients(id,ingredient,aliases) VALUES ('alias','different','[\"fixture herb 232\"]')");
  await assert.rejects(cmd("apply", pp), /source-is-missing-or-ambiguous/);
  await q("DELETE FROM public.substitution_ingredients WHERE id='alias'");
  await add(row("twin", "s232", "fixture seed 232"));
  await assert.rejects(cmd("apply", pp), /directional-option-is-missing-or-ambiguous/);
  await q("DELETE FROM public.substitutions WHERE id='twin'");
  await q("UPDATE public.substitutions SET created_at=created_at + interval '1 second' WHERE id='r232'");
  await assert.rejects(cmd("apply", pp), /Receipt does not match/);
  await q("UPDATE public.substitutions SET created_at=created_at - interval '1 second' WHERE id='r232'");
  const ratio232 = results[232].draftDisplay;
  await q("UPDATE public.substitutions SET ratio=$1 WHERE id='r232'", [ratio232]);
  await assert.rejects(cmd("apply", pp), /Mixed before\/after/);
  await q("UPDATE public.substitutions SET ratio='late correction' WHERE id='r232'");
  await assert.rejects(cmd("apply", pp), /Unexpected ratio/);
  await q("UPDATE public.substitutions SET ratio='' WHERE id='r232'");
  await q("ALTER TABLE public.substitutions ADD CONSTRAINT fail_last CHECK (id <> 'r232' OR ratio = '')");
  await assert.rejects(cmd("apply", pp), /fail_last/);
  assert.deepEqual(await read(), baseline, "the first 232 changes were rolled back when write 233 failed");
  await q("ALTER TABLE public.substitutions DROP CONSTRAINT fail_last");

  const applied = await cmd("apply", pp);
  assert.equal(applied.changed, 233);
  await writeFile(ap, JSON.stringify(applied));
  const after = await read();
  const ratioById = new Map(pairs.map((p, i) => [p.before.id, results[i].draftDisplay]));
  assert.deepEqual(after, { ...baseline, rows: baseline.rows.map(({ data }) =>
    ({ data: { ...data, ratio: ratioById.get(data.id) ?? data.ratio } })) });
  // Exercise the same Cook handler used by the live ingredient search, using only this CI database.
  const { default: express } = await import("express");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { findCookSwaps } = await import("../routes/substitutions.ts");
  const app = express();
  app.get("/api/substitutions", async (req, res, next) => {
    try { await findCookSwaps(drizzle(c), req, res); }
    catch (err) { next(err); }
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
  t.after(() => new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const getDirect = async (name) => {
    const query = new URLSearchParams({ view: "cook", q: name });
    const response = await fetch("http://127.0.0.1:" + server.address().port + "/api/substitutions?" + query);
    assert.equal(response.status, 200);
    return (await response.json()).direct;
  };
  for (const i of [0, 99, 100, 199, 200, 232]) {
    const p = pairs[i];
    const hit = (await getDirect(p.source.ingredient)).find(x => x.id === p.before.id);
    assert.ok(hit, "the updated option must be a direct Cook result");
    assert.equal(hit.ratio, results[i].draftDisplay);
    assert.equal(hit.text, p.before.text);
    assert.deepEqual(hit.components, p.before.components);
    assert.deepEqual(hit.dietTags, []);
    assert.deepEqual(hit.allergenFlags, []);
  }
  const replay = await cmd("apply", pp);
  assert.equal(replay.changed, 0);
  await writeFile(fp, JSON.stringify(replay));
  await assert.rejects(cmd("rollback", fp), /Receipt does not match/);
  const independent = await cmd("plan", null, env);
  assert.equal(independent.status, "after");
  assert.equal(independent.scope, applied.scope);

  await q("UPDATE public.substitutions SET ratio='later correction' WHERE id='r232'");
  await assert.rejects(cmd("rollback", ap), /Unexpected ratio/);
  await q("UPDATE public.substitutions SET ratio=$1 WHERE id='r232'", [ratio232]);
  assert.equal((await cmd("rollback", ap)).changed, 233);
  assert.equal((await cmd("rollback", ap)).changed, 0);
  assert.deepEqual(await read(), baseline);
});
