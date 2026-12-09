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
const op = fileURLToPath(new URL("./che13-reviewed-27-amounts.mjs", import.meta.url));
const db = "chefsire_che13_release_27_ci", role = "che13_release_27_ci";
const url = "postgresql://" + role + ":fixture-only@127.0.0.1:55440/" + db;
const target = "127.0.0.1:55440/" + db + "@" + role;
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CHE13_27_DATABASE_URL: url };
const row = (id, source, label) => ({
  id, ingredient_id: source, text: label, signature: "test:" + id, signature_hash: sha("test:" + id),
  context: "general", ratio: "", components: [{ item: label }], method: {}, provenance: [], diet_tags: [],
  allergen_flags: [], variants: [],
});
const pairs = Array.from({ length: 27 }, (_, i) => {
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
const manifest = { version: "chef13-reviewed-amount-preview-v1", mode: "review-only", entries: pairs.map((p) => p.entry) };
const snapshot = { completeIngredients: true, completeSubstitutionSourceIds: pairs.map((p) => p.source.id),
  ingredients: pairs.map((p) => p.source), substitutions: [...pairs.map((p) => p.before), other] };
const bytes = JSON.stringify(manifest), pin = sha(bytes), preview = previewReviewedAmounts(manifest, snapshot);

function invoke(script, args, environment) {
  return run(process.execPath, [script, ...args], { env: environment, timeout: 25000 })
    .then((r) => JSON.parse(r.stdout), (err) => { throw new Error(err.stderr || err.message); });
}

test("untouched release CLI refuses synthetic input before attempting any connection", async (t) => {
  const dir = await mkdtemp(join(dirname(op), ".che13-refuse-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "manifest.json");
  await writeFile(path, bytes);
  for (const args of [["plan", path], ["apply", path, path], ["rollback", path, path]]) {
    await assert.rejects(invoke(op, args, { ...env, CHE13_27_WRITE_OPT_IN: "che13-reviewed-27-amounts-v1",
      CHE13_27_CONFIRM_TARGET: target, CHE13_27_CONFIRM_MANIFEST_SHA: pin }), /pinned exact file bytes/);
  }
});

test("identical operator body with two synthetic pins, hosted disposable PostgreSQL", async (t) => {
  assert.equal(process.env.CHE13_27_TEST_DATABASE, url, "CI only: exact isolated loopback database");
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
    .replace(/const REVIEW_SHA = "[a-f0-9]{64}";/, 'const REVIEW_SHA = "' + preview.reviewHash + '";')
    .replace('from "../scripts/', 'from "../../scripts/');
  assert.notEqual(original, patched);
  await Promise.all([writeFile(script, patched), writeFile(mp, bytes)]);

  const writeEnv = { ...env, CHE13_27_WRITE_OPT_IN: "che13-reviewed-27-amounts-v1",
    CHE13_27_CONFIRM_TARGET: target, CHE13_27_CONFIRM_MANIFEST_SHA: pin };
  const cmd = (mode, file, e = writeEnv) => invoke(script, file ? [mode, mp, file] : [mode, mp], e);
  const plan = await cmd("plan", null, env);
  assert.equal(plan.status, "before");
  assert.equal(plan.changed, 0);
  assert.equal(plan.target.host, "127.0.0.1");
  assert.deepEqual(await read(), baseline);
  await writeFile(pp, JSON.stringify(plan));
  await assert.rejects(cmd("apply", pp, env), /Write disabled/);
  await assert.rejects(cmd("apply", pp, { ...writeEnv, CHE13_27_CONFIRM_TARGET: target + "-typo" }), /Write disabled/);
  await assert.rejects(cmd("plan", null, { ...env, DATABASE_URL: "existing" }), /Unset application/);
  await assert.rejects(cmd("plan", null, { ...env, CHE13_27_DATABASE_URL: url + "?sslmode=disable" }), /without parameters/);
  await writeFile(fp, JSON.stringify({ ...plan, scope: "forged" }));
  await assert.rejects(cmd("apply", fp), /Receipt does not match/);
  await q("ALTER TABLE public.substitutions ENABLE ROW LEVEL SECURITY");
  await assert.rejects(cmd("apply", pp), /row-level security/);
  await q("ALTER TABLE public.substitutions DISABLE ROW LEVEL SECURITY");
  await q("INSERT INTO public.substitution_ingredients(id,ingredient,aliases) VALUES ('alias','different','[\"fixture herb 26\"]')");
  await assert.rejects(cmd("apply", pp), /source-is-missing-or-ambiguous/);
  await q("DELETE FROM public.substitution_ingredients WHERE id='alias'");
  await add(row("twin", "s26", "fixture seed 26"));
  await assert.rejects(cmd("apply", pp), /directional-option-is-missing-or-ambiguous/);
  await q("DELETE FROM public.substitutions WHERE id='twin'");
  await q("UPDATE public.substitutions SET created_at=created_at + interval '1 second' WHERE id='r26'");
  await assert.rejects(cmd("apply", pp), /Receipt does not match/);
  await q("UPDATE public.substitutions SET created_at=created_at - interval '1 second' WHERE id='r26'");
  const ratio26 = preview.results[26].draftDisplay;
  await q("UPDATE public.substitutions SET ratio=$1 WHERE id='r26'", [ratio26]);
  await assert.rejects(cmd("apply", pp), /Mixed before\/after/);
  await q("UPDATE public.substitutions SET ratio='late correction' WHERE id='r26'");
  await assert.rejects(cmd("apply", pp), /Unexpected ratio/);
  await q("UPDATE public.substitutions SET ratio='' WHERE id='r26'");
  await q("ALTER TABLE public.substitutions ADD CONSTRAINT fail_last CHECK (id <> 'r26' OR ratio = '')");
  await assert.rejects(cmd("apply", pp), /fail_last/);
  assert.deepEqual(await read(), baseline, "the first 26 changes were rolled back when write 27 failed");
  await q("ALTER TABLE public.substitutions DROP CONSTRAINT fail_last");

  const applied = await cmd("apply", pp);
  assert.equal(applied.changed, 27);
  await writeFile(ap, JSON.stringify(applied));
  const after = await read();
  const ratioById = new Map(pairs.map((p, i) => [p.before.id, preview.results[i].draftDisplay]));
  assert.deepEqual(after, { ...baseline, rows: baseline.rows.map(({ data }) =>
    ({ data: { ...data, ratio: ratioById.get(data.id) ?? data.ratio } })) });
  const replay = await cmd("apply", pp);
  assert.equal(replay.changed, 0);
  await writeFile(fp, JSON.stringify(replay));
  await assert.rejects(cmd("rollback", fp), /Receipt does not match/);
  const independent = await cmd("plan", null, env);
  assert.equal(independent.status, "after");
  assert.equal(independent.scope, applied.scope);

  await q("UPDATE public.substitutions SET ratio='later correction' WHERE id='r26'");
  await assert.rejects(cmd("rollback", ap), /Unexpected ratio/);
  await q("UPDATE public.substitutions SET ratio=$1 WHERE id='r26'", [ratio26]);
  assert.equal((await cmd("rollback", ap)).changed, 27);
  assert.equal((await cmd("rollback", ap)).changed, 0);
  assert.deepEqual(await read(), baseline);
});
