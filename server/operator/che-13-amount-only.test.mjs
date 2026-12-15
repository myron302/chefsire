import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import express from "express";
import { drizzle } from "drizzle-orm/node-postgres";
import { findCookSwaps } from "../routes/substitutions.ts";
import { operate, readConfig } from "./che-13-amount-only.mjs";

const fixture = "postgresql://che13_amount_ci:fixture-only@127.0.0.1:55437/chefsire_che13_amount_ci";
const env = { CHE13_AMOUNT_DATABASE_URL: fixture, CHE13_AMOUNT_WRITE_OPT_IN: "che13-two-amounts-v1",
  CHE13_AMOUNT_CONFIRM_TARGET: "127.0.0.1:55437/chefsire_che13_amount_ci@che13_amount_ci" };
const hash = (s) => createHash("sha256").update(s).digest("hex");

test("operator defaults to plan and fails closed on missing or mismatching explicit write gates", async () => {
  assert.throws(() => readConfig({ DATABASE_URL: fixture }), /explicit CHE13_AMOUNT_DATABASE_URL/);
  assert.throws(() => readConfig({ CHE13_AMOUNT_DATABASE_URL: fixture + "?sslmode=disable" }), /without parameters/);
  assert.deepEqual(readConfig({ CHE13_AMOUNT_DATABASE_URL: fixture.replace("127.0.0.1", "db.example") }).connection.ssl,
    { rejectUnauthorized: true });
  await assert.rejects(operate({ mode: "apply", env: { CHE13_AMOUNT_DATABASE_URL: fixture }, receipt: {} }), /Write disabled/);
  await assert.rejects(operate({ mode: "rollback", env: { ...env, CHE13_AMOUNT_CONFIRM_TARGET: "wrong target" }, receipt: {} }), /Write disabled/);
  await assert.rejects(operate({ mode: "apply", env }), /Write disabled/);
});

test("fixture: two directional matches, stale and ambiguous aborts, atomic amount-only apply and conditional inverse", async () => {
  assert.equal(process.env.CHE13_AMOUNT_TEST_FIXTURE, fixture, "Requires this exact disposable PostgreSQL fixture");
  const { Client } = (await import("pg")).default;
  const c = new Client(readConfig(env).connection);
  await c.connect();
  const q = (sql, args) => c.query(sql, args);
  const snapshot = async () => (await q("SELECT * FROM public.substitutions ORDER BY id")).rows;
  const app = express();
  app.get("/api/substitutions", async (req, res, next) => {
    try { await findCookSwaps(drizzle(c), req, res); }
    catch (error) { next(error); }
  });
  const http = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => { http.once("listening", resolve); http.once("error", reject); });
  const readCookRatio = async (name, id) => {
    const params = new URLSearchParams({ q: name, view: "cook" });
    const answer = await fetch("http://127.0.0.1:" + http.address().port + "/api/substitutions?" + params);
    assert.equal(answer.status, 200, await answer.clone().text());
    const { direct } = await answer.json();
    assert.equal(direct.length, name === "bael fruit" ? 2 : 1);
    const selected = direct.find((row) => row.id === id);
    assert.ok(selected, "Exact reviewed row is in the site's direct API response");
    return selected.ratio;
  };
  const withReceipt = (mode, receipt) => operate({ mode, env, receipt });
  const add = async (id, ingredient, text, signature, context, components, provenance) => q(
    "INSERT INTO public.substitutions (id, ingredient_id, text, context, ratio, components, method, signature, signature_hash, provenance, diet_tags, allergen_flags) VALUES ($1,$2,$3,$4,'',$5::jsonb,'{}',$6,$7,$8::jsonb,'[]','[]')",
    [id, ingredient, text, context, JSON.stringify(components), signature, hash(signature), JSON.stringify(provenance)]
  );
  try {
    assert.deepEqual((await q("SELECT current_database() AS db, current_user AS role")).rows[0],
      { db: "chefsire_che13_amount_ci", role: "che13_amount_ci" });
    await q(
      "CREATE TABLE public.substitution_ingredients (id text PRIMARY KEY, ingredient text NOT NULL, aliases jsonb NOT NULL DEFAULT '[]');" +
      "CREATE TABLE public.substitutions (id text PRIMARY KEY, ingredient_id text NOT NULL REFERENCES public.substitution_ingredients(id)," +
      "text text NOT NULL, context text NOT NULL, ratio text, components jsonb NOT NULL, method jsonb NOT NULL, signature text NOT NULL," +
      "signature_hash text NOT NULL, provenance jsonb NOT NULL, diet_tags jsonb NOT NULL, allergen_flags jsonb NOT NULL, variants jsonb NOT NULL DEFAULT '[]');" +
      "INSERT INTO public.substitution_ingredients (id, ingredient) VALUES ('bael','Bael Fruit'),('onion','onion powder'),('reverse','onion flakes');"
    );
    await add("bael-target", "bael", "ripe mangosteen segments", "ripe mangosteen segments", "", [], []);
    await add("onion-target", "onion", "onion flake (general)", "onion powder => onion flake | context:general", "general",
      [{ item: "onion flake" }], [{ source: "substitution_pairs.json", stableReference: "fixture" }]);
    await add("untargeted-reverse", "reverse", "onion powder", "reverse", "", [], []);
    await add("untargeted-near", "bael", "mangosteen juice", "different formulation", "", [], []);
    const before = await snapshot();

    const plan = await operate({ env: { CHE13_AMOUNT_DATABASE_URL: fixture } });
    assert.equal(plan.kind, "plan");
    assert.equal(plan.status, "before");
    assert.equal(plan.changed, 0);
    assert.deepEqual(plan.rows.map(({ identity, before, after }) => [identity.id, before, after]), [
      ["bael-target", "", "1 cup ripe mangosteen segments per 1 cup ripe bael fruit"],
      ["onion-target", "", "1 tbsp onion flakes per 1 tsp onion powder"],
    ]);
    assert.deepEqual(await snapshot(), before);
    await assert.rejects(withReceipt("apply", { ...plan, status: "after" }), /Receipt does not match/);

    await q("INSERT INTO public.substitution_ingredients (id, ingredient) VALUES ('ambiguous','Ｏｎｉｏｎ  ｐｏｗｄｅｒ')");
    await assert.rejects(withReceipt("apply", plan), /ambiguous-ingredient/);
    await q("DELETE FROM public.substitution_ingredients WHERE id='ambiguous'");
    await add("conflicting-formulation", "onion", "onion flakes", "competing candidate", "", [], []);
    await assert.rejects(withReceipt("apply", plan), /ambiguous-substitution/);
    await q("DELETE FROM public.substitutions WHERE id='conflicting-formulation'");
    await q("UPDATE public.substitutions SET ratio='stale' WHERE id='onion-target'");
    await assert.rejects(withReceipt("apply", plan), /Unexpected ratio/);
    await q("UPDATE public.substitutions SET ratio='' WHERE id='onion-target'");
    await q("UPDATE public.substitutions SET diet_tags='[\"new-value\"]' WHERE id='onion-target'");
    await assert.rejects(withReceipt("apply", plan), /Receipt does not match/);
    await q("UPDATE public.substitutions SET diet_tags='[]' WHERE id='onion-target'");
    await q("UPDATE public.substitutions SET ratio=$1 WHERE id='onion-target'", [plan.rows[1].after]);
    await assert.rejects(withReceipt("apply", plan), /Mixed before\/after/);
    await q("UPDATE public.substitutions SET ratio='' WHERE id='onion-target'");

    await q("CREATE FUNCTION public.che13_amount_abort() RETURNS trigger LANGUAGE plpgsql AS $$" +
      " BEGIN IF NEW.id='onion-target' THEN RAISE EXCEPTION 'fixture failing second row'; END IF; RETURN NEW; END; $$;" +
      "CREATE TRIGGER che13_amount_abort BEFORE UPDATE ON public.substitutions FOR EACH ROW EXECUTE FUNCTION public.che13_amount_abort();");
    await assert.rejects(withReceipt("apply", plan), /fixture failing second row/);
    assert.deepEqual(await snapshot(), before);
    await q("DROP TRIGGER che13_amount_abort ON public.substitutions");

    const applied = await withReceipt("apply", plan);
    assert.equal(applied.changed, 2);
    const amounts = new Map(plan.rows.map((row) => [row.identity.id, row.after]));
    const after = before.map((row) => ({ ...row, ratio: amounts.get(row.id) ?? row.ratio }));
    assert.deepEqual(await snapshot(), after);
    assert.equal(await readCookRatio("bael fruit", "bael-target"), plan.rows[0].after);
    assert.equal(await readCookRatio("onion powder", "onion-target"), plan.rows[1].after);
    assert.equal((await withReceipt("apply", plan)).changed, 0);
    const afterPlan = await operate({ env: { CHE13_AMOUNT_DATABASE_URL: fixture } });
    assert.equal(afterPlan.status, "after");
    await assert.rejects(withReceipt("apply", afterPlan), /Receipt does not match/);

    await q("UPDATE public.substitutions SET ratio='staff edit' WHERE id='onion-target'");
    await assert.rejects(withReceipt("rollback", applied), /Unexpected ratio/);
    assert.equal((await snapshot()).find((row) => row.id === "bael-target").ratio, plan.rows[0].after);
    await q("UPDATE public.substitutions SET ratio=$1 WHERE id='onion-target'", [plan.rows[1].after]);
    assert.equal((await withReceipt("rollback", applied)).changed, 2);
    assert.deepEqual(await snapshot(), before);
    assert.equal((await withReceipt("rollback", applied)).changed, 0);
    assert.equal(await readCookRatio("bael fruit", "bael-target"), "");
    assert.equal(await readCookRatio("onion powder", "onion-target"), "");
  } finally {
    await new Promise((resolve, reject) => http.close((error) => error ? reject(error) : resolve()));
    await c.end();
  }
});
