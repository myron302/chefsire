import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";
import pg from "pg";

const url = "postgresql://che13_followon_ci:fixture-only@127.0.0.1:55441/chefsire_che13_followon_ci";
const identity = { database: "chefsire_che13_followon_ci", role: "che13_followon_ci" };
const sha = (s) => createHash("sha256").update(s).digest("hex");
const scope = {
  prerequisiteBytes: Buffer.from("synthetic prerequisite"), followOnBytes: Buffer.from("synthetic follow-on"),
  prerequisiteSources: ["prior"], followOnSources: ["amount", "insert"], identity,
};
const displayRatio = "2 g replacement per 1 g original";
const initialRows = Array.from({ length: 61 }, (_, i) => ["amount-" + i, "amount", "Fixture " + i, sha("amount-" + i), ""]);
const prior = ["prior-one", "prior", "Prerequisite", sha("prior"), "recorded"];
const outside = ["external", "outside", "Unrelated", sha("unrelated"), "not in scope"];

const projected = {
  inputSha256: sha(scope.followOnBytes),
  amounts: initialRows.slice(0, 60).map(([id, ingredientId, , signatureHash]) => ({ id, ingredientId, signatureHash, ratio: displayRatio })),
  inserts: Array.from({ length: 125 }, (_, i) => ({
    key: sha("fixture option " + i).slice(0, 24), ingredientId: "insert", source: "Insert fixture",
    target: "Replacement " + i, ratio: displayRatio, components: [{ item: "Replacement " + i }],
    method: {}, dietTags: [], allergenFlags: [],
  })),
};

async function importFixtureTransaction() {
  // Only the private-input verifier entry points are replaced, and only for
  // imports from the planner within this test process. The production modules
  // retain their fixed pins. The real planner, SQL, and observation checks run.
  const planner = new URL("./plan-che13-followon-185.mjs", import.meta.url).href;
  const stubs = {
    "../scripts/verify-che13-prerequisite-233.mjs": `
      import assert from "node:assert/strict";
      export function verifyChe13Published233(bytes, snapshot) {
        assert.equal(bytes.toString(), "synthetic prerequisite");
        assert.deepEqual(snapshot.completeSubstitutionSourceIds, ["prior"]);
        assert.equal(snapshot.substitutions.length, 1);
        assert.equal(snapshot.substitutions[0].ratio, "recorded");
      }`,
    "../scripts/preview-che13-followon-batch.mjs": `
      import assert from "node:assert/strict";
      export function previewChe13FollowOnBatch(bytes, snapshot) {
        assert.equal(bytes.toString(), "synthetic follow-on");
        assert.deepEqual(snapshot.buckets.map(x => x.sourceId), ["amount", "insert"]);
        return ${JSON.stringify(projected)};
      }`,
  };
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL === planner && Object.hasOwn(stubs, specifier))
        return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
      return nextResolve(specifier, context);
    },
  });
  try {
    return await import("./transaction-che13-followon-185.mjs");
  } finally {
    hook.deregister();
  }
}

test("mixed release is atomic and its commit is independently observable", async (t) => {
  assert.equal(process.env.CHE13_FOLLOWON_TEST_FIXTURE, url, "set the exact disposable fixture URL");
  assert.ok(!process.env.DATABASE_URL, "unset the application DATABASE_URL");
  const db = new pg.Client({ connectionString: url, ssl: false, connectionTimeoutMillis: 5000 });
  const observer = new pg.Client({ connectionString: url, ssl: false, connectionTimeoutMillis: 5000 });
  t.after(async () => { await Promise.all([db.end(), observer.end()]); });
  await Promise.all([db.connect(), observer.connect()]);
  const ident = async (c) => (await c.query("SELECT current_database() AS database, current_user AS role")).rows[0];
  assert.deepEqual(await ident(db), identity);
  assert.deepEqual(await ident(observer), identity);
  const { runChe13FollowOnTransaction: run, inspectChe13FollowOnRecovery: inspect } = await importFixtureTransaction();
  await db.query(`
    CREATE TABLE public.substitution_ingredients (
      id text PRIMARY KEY, ingredient text NOT NULL, aliases jsonb NOT NULL DEFAULT '[]'
    );
    CREATE TABLE public.substitutions (
      id text PRIMARY KEY, ingredient_id text NOT NULL REFERENCES public.substitution_ingredients(id),
      text text NOT NULL, signature text NOT NULL, signature_hash text NOT NULL, ratio text NOT NULL,
      context text NOT NULL DEFAULT 'general', components jsonb NOT NULL DEFAULT '[]', method jsonb NOT NULL DEFAULT '{}',
      provenance jsonb NOT NULL DEFAULT '[]', diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]',
      variants jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (ingredient_id, signature_hash)
    );
    INSERT INTO public.substitution_ingredients (id, ingredient)
      VALUES ('amount','Amount fixture'),('insert','Insert fixture'),('prior','Prior fixture'),('outside','Outside fixture');
  `);
  const seed = (r) => db.query(
    "INSERT INTO public.substitutions (id,ingredient_id,text,signature,signature_hash,ratio) VALUES ($1,$2,$3,$3,$4,$5)", r);
  for (const row of [...initialRows, prior, outside]) await seed(row);
  const state = async () => (await observer.query("SELECT * FROM public.substitutions ORDER BY id")).rows;
  const before = await state();
  await assert.rejects(run(db, "plan", scope), /wrong fixture database identity/);
  await db.query("SET chefsire.followon_fixture TO 'isolated-che13-185'");
  const receipt = await run(db, "plan", scope);
  assert.equal(receipt.amounts, 60);
  assert.equal(receipt.inserts, 125);
  await assert.rejects(inspect(observer, { ...receipt, version: "wrong" }, receipt.receiptSha), /unpinned plan receipt/);
  await assert.rejects(inspect(observer, receipt, "0".repeat(64)), /unpinned plan receipt/);
  await observer.query("SET chefsire.followon_fixture TO 'isolated-che13-185'");
  const readRecovery = () => inspect(observer, receipt, receipt.receiptSha);
  const assertOutcome = async (outcome) =>
    assert.deepEqual(await readRecovery(), { outcome, planReceiptSha: receipt.receiptSha, automaticRetryPermitted: false });
  await assertOutcome("exact-before");
  assert.deepEqual(await state(), before);
  await assert.rejects(run(db, "apply", scope, { ...receipt, physicalBeforeSha: "different" }), /exact current plan/);

  let inserts = 0;
  let firstId;
  const finalInsertFault = {
    query(sql, args) {
      if (sql.startsWith("INSERT INTO public.substitutions")) {
        inserts++;
        firstId ??= args[0];
        if (inserts === 125) return db.query(sql, [firstId, ...args.slice(1)]);
      }
      return db.query(sql, args);
    },
  };
  await assert.rejects(run(finalInsertFault, "apply", scope, receipt), { code: "23505" });
  assert.equal(inserts, 125);
  await assertOutcome("exact-before");
  assert.deepEqual(await state(), before);

  await seed([firstId, "outside", "Global collision", sha("global collision"), ""]);
  await assertOutcome("different-or-incomplete");
  await assert.rejects(run(db, "plan", scope), /deterministic insert identity already exists/);
  await db.query("DELETE FROM public.substitutions WHERE id=$1", [firstId]);
  assert.deepEqual(await state(), before);

  const lostCommitReply = {
    async query(sql, args) {
      const response = await db.query(sql, args);
      if (sql === "COMMIT") throw new Error("simulated driver disconnect after commit");
      return response;
    },
  };
  await assert.rejects(run(lostCommitReply, "apply", scope, receipt), /Commit outcome uncertain; do not retry/);
  await assertOutcome("exact-after");
  const after = await state();
  const byId = new Map(after.map((row) => [row.id, row]));
  const changed = new Set(projected.amounts.map((row) => row.id));
  assert.equal(after.length, before.length + 125);
  for (const row of before) assert.deepEqual(byId.get(row.id), changed.has(row.id) ? { ...row, ratio: displayRatio } : row);
  assert.deepEqual(new Set(after.filter((x) => x.ingredient_id === "insert").map((x) => x.text)),
    new Set(projected.inserts.map((x) => x.target)));
  await assert.rejects(run(db, "apply", scope, receipt), /exact update target changed/);
  // A pre-existing timestamp is preserved in the recovery digest even though
  // timestamps do not enter the logical planner. A later change is not success.
  await db.query("UPDATE public.substitutions SET created_at = created_at + interval '1 second' WHERE id='amount-60'");
  await assertOutcome("different-or-incomplete");
  await db.query("UPDATE public.substitutions SET created_at = created_at - interval '1 second' WHERE id='amount-60'");
  await assertOutcome("exact-after");
  await db.query("DELETE FROM public.substitutions WHERE id=$1", [firstId]);
  await assertOutcome("different-or-incomplete");
});
