import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { operate, readConfig } from "./che-13-reviewed-enrichment.mjs";

const fixtureUrl = "postgresql://che13_operator_ci:fixture-only@127.0.0.1:55436/chefsire_che13_operator_ci";
const target = "127.0.0.1:55436/chefsire_che13_operator_ci@che13_operator_ci";
const writeEnv = { CHE13_OPERATOR_DATABASE_URL: fixtureUrl, CHE13_OPERATOR_WRITE_OPT_IN: "three-reviewed-enrichments-only",
  CHE13_OPERATOR_CONFIRM_TARGET: target };

test("config does not use DATABASE_URL and rejects connection parameters", async () => {
  assert.throws(() => readConfig({ DATABASE_URL: fixtureUrl }), /explicit CHE13_OPERATOR_DATABASE_URL/);
  assert.throws(() => readConfig({ CHE13_OPERATOR_DATABASE_URL: fixtureUrl + "?sslmode=disable" }), /without parameters/);
  const loopback = readConfig({ CHE13_OPERATOR_DATABASE_URL: fixtureUrl });
  assert.equal(loopback.connection.ssl, false);
  const remote = readConfig({ CHE13_OPERATOR_DATABASE_URL: fixtureUrl.replace("127.0.0.1", "db.example") });
  assert.deepEqual(remote.connection.ssl, { rejectUnauthorized: true });
  await assert.rejects(operate({ mode: "apply", env: { CHE13_OPERATOR_DATABASE_URL: fixtureUrl }, receipt: { kind: "plan" } }), /Write disabled/);
  await assert.rejects(operate({ mode: "apply", env: { ...writeEnv, CHE13_OPERATOR_CONFIRM_TARGET: "other" },
    receipt: { kind: "plan" } }), /exact target confirmation/);
  await assert.rejects(operate({ mode: "rollback", env: writeEnv, receipt: { kind: "plan" } }), /prior applied receipt/);
});

test("disposable PostgreSQL proves read-only preview, full apply, no-op replay and conditional inverse", async () => {
  assert.equal(process.env.CHE13_OPERATOR_TEST_FIXTURE, fixtureUrl, "Test refuses any endpoint other than its exact local fixture");
  const pg = await import("pg");
  const { Client } = pg.default ?? pg;
  const c = new Client(readConfig(writeEnv).connection);
  await c.connect();
  try {
    const q = (sql) => c.query(sql);
    assert.deepEqual((await q("SELECT current_database() AS db, current_user AS role")).rows[0],
      { db: "chefsire_che13_operator_ci", role: "che13_operator_ci" });
    await q(`
      CREATE TABLE public.substitution_ingredients (id text PRIMARY KEY, ingredient text NOT NULL);
      CREATE TABLE public.substitutions (
        id text PRIMARY KEY, ingredient_id text NOT NULL REFERENCES public.substitution_ingredients(id),
        text text NOT NULL, context text, ratio text, components jsonb NOT NULL, method jsonb NOT NULL,
        signature text NOT NULL, signature_hash text NOT NULL, provenance jsonb NOT NULL,
        diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]',
        UNIQUE (ingredient_id, signature_hash)
      );
      INSERT INTO public.substitution_ingredients VALUES
        ('i1','Miso'), ('i2','almond extract'), ('i3','Buttermilk'), ('i4','worcestershire sauce'), ('i5','worcestershire  sauce');
      INSERT INTO public.substitutions VALUES
        ('miso','i1','soy sauce (general)','general','','[{"item":"soy sauce"}]','{}','miso => soy sauce | context:general',
          '0bdb00c610e1b1047683f1deabb46865a1f7f102be99977461df99eb8e6897f4',
          '[{"source":"substitution_pairs.json","ingredient_original_id":"08115073","ingredient_processed_id":"82a61595","substitution_original_id":"865a9052","substitution_processed_id":"dab33b61"}]',
          '["existing-tag"]','["existing-flag"]'),
        ('almond','i2','almond liqueur','','','[]','{}','almond liqueur',
          '616a1f9a53598244dcf60b01e8006a72772f204de10f235e44dfaaff96375b79','[]','[]','[]'),
        ('yogurt','i3','plain yogurt + milk','','','[]','{}','plain yogurt + milk',
          'b6a0c16e859ff16a344d565cc006abd479ef499d5ed8ec555d2f27e5aa6a2075','[]','[]','[]'),
        ('held','i4','brown sauce','','','[]','{}','brown sauce','held-old-value','[]','[]','[]');
    `);
    const snapshot = async () => (await q("SELECT * FROM public.substitutions ORDER BY id")).rows;
    const before = await snapshot();
    const command = fileURLToPath(new URL("./che-13-reviewed-enrichment.mjs", import.meta.url));
    const cli = spawnSync(process.execPath, [command], { encoding: "utf8", timeout: 10000,
      env: { ...process.env, CHE13_OPERATOR_DATABASE_URL: fixtureUrl } });
    assert.equal(cli.status, 0, cli.stderr);
    const plan = JSON.parse(cli.stdout);
    assert.equal(plan.kind, "plan");
    assert.equal(plan.status, "before");
    assert.equal(plan.changed, 0);
    assert.equal(plan.rows.length, 3);
    assert.deepEqual(await snapshot(), before);
    const apply = (receipt = plan) => operate({ mode: "apply", env: writeEnv, receipt });
    const undo = (receipt) => operate({ mode: "rollback", env: writeEnv, receipt });

    const tampered = structuredClone(plan);
    tampered.target.port++;
    await assert.rejects(apply(tampered), /Receipt does not match/);
    await q("INSERT INTO public.substitution_ingredients VALUES ('variant','ＭＩＳＯ')");
    await assert.rejects(apply(), /ambiguous exact pair/);
    await q("DELETE FROM public.substitution_ingredients WHERE id='variant'");
    await q("UPDATE public.substitutions SET ratio='later value' WHERE id='almond'");
    const conflict = await snapshot();
    await assert.rejects(apply(), /Unexpected old values/);
    assert.deepEqual(await snapshot(), conflict);
    await q("UPDATE public.substitutions SET ratio='' WHERE id='almond'");

    await q(`
      CREATE FUNCTION public.che13_test_abort() RETURNS trigger LANGUAGE plpgsql AS $che13_test$
        BEGIN IF NEW.id = 'almond' THEN RAISE EXCEPTION 'fixture failing second update'; END IF; RETURN NEW; END; $che13_test$;
      CREATE TRIGGER che13_test_abort BEFORE UPDATE ON public.substitutions FOR EACH ROW EXECUTE FUNCTION public.che13_test_abort();
    `);
    await assert.rejects(apply(), /fixture failing second update/);
    assert.deepEqual(await snapshot(), before, "failure on second UPDATE must undo the first UPDATE");
    await q("DROP TRIGGER che13_test_abort ON public.substitutions");

    const applied = await apply();
    const after = await snapshot();
    assert.equal(applied.kind, "applied");
    assert.equal(applied.changed, 3);
    assert.equal(applied.status, "after");
    const liveReadback = await operate({ env: { CHE13_OPERATOR_DATABASE_URL: fixtureUrl } });
    assert.equal(liveReadback.status, "after");
    assert.deepEqual(liveReadback.rows, applied.rows);
    const miso = after.find((row) => row.id === "miso");
    assert.equal(miso.ratio, "1 tsp soy sauce per 1 tbsp miso");
    assert.deepEqual(miso.components, [{ item: "soy sauce", amount: 1, unit: "tsp" }]);
    assert.equal(miso.provenance[1].printedPage, 349);
    assert.deepEqual(miso.diet_tags, ["existing-tag"]);
    assert.deepEqual(miso.allergen_flags, ["existing-flag"]);
    assert.deepEqual(after.find((row) => row.id === "held"), before.find((row) => row.id === "held"));
    assert.equal((await apply()).changed, 0);
    assert.deepEqual(await snapshot(), after);

    const forged = { ...plan, kind: "applied", status: "after" };
    await assert.rejects(undo(forged), /Receipt does not match/);
    await q("UPDATE public.substitutions SET ratio='later curator edit' WHERE id='miso'");
    const later = await snapshot();
    await assert.rejects(undo(applied), /later edit/);
    assert.deepEqual(await snapshot(), later);
    await q("UPDATE public.substitutions SET ratio='1 tsp soy sauce per 1 tbsp miso' WHERE id='miso'");
    const reverted = await undo(applied);
    assert.equal(reverted.kind, "rolled-back");
    assert.equal(reverted.changed, 3);
    assert.deepEqual(await snapshot(), before);
    assert.equal((await undo(applied)).changed, 0);
    assert.deepEqual(await snapshot(), before);
  } finally { await c.end(); }
});
