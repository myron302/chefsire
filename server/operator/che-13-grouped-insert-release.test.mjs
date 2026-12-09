import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { once } from "node:events";
import net from "node:net";
import tls from "node:tls";
import express from "express";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { directionalHash, fingerprint } from "../scripts/che-13-grouped-insert-preview.mjs";
import { matchesInsertTransport, operateGroupedInsert } from "./che-13-grouped-insert-release.mjs";

const FIXTURE = "postgresql://che13_grouped_ci:fixture-only@127.0.0.1:55439/chefsire_che13_grouped_ci";
const ENV = { CHE13_GROUPED_RELEASE_DATABASE_URL: FIXTURE };
const OPT = "seven-reviewed-directions-insert-only";
const ROW = "id, ingredient_id, text, signature, signature_hash, ratio, context, components, method, provenance, diet_tags, allergen_flags, variants";
const fixtureId = (i) => "fixture-only-id-" + i;
const term = (i) => "Fixture ingredient " + i;
const forward = [[0, 7], [1, 8], [8, 9], [3, 10], [4, 11], [10, 3], [6, 13]];

test("insert transport binds the actual authenticated client TLS socket to the pinned host", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "che13-insert-tls-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const certPath = join(dir, "test-cert.pem");
  const keyPath = join(dir, "test-key.pem");
  const keygen = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-keyout", keyPath, "-out", certPath, "-days", "1", "-subj", "/CN=fixture.example",
    "-addext", "subjectAltName=DNS:fixture.example"], { encoding: "utf8" });
  assert.equal(keygen.status, 0, keygen.error?.message ?? keygen.stderr);
  const cert = readFileSync(certPath);
  const server = tls.createServer({ cert, key: readFileSync(keyPath) });
  const sockets = [];
  t.after(() => { for (const s of sockets) s.destroy(); server.close(); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const opts = { host: "127.0.0.1", port: server.address().port, servername: "fixture.example" };
  const target = { tls: true, host: "fixture.example" };
  const verified = tls.connect({ ...opts, ca: cert, rejectUnauthorized: true });
  sockets.push(verified);
  await once(verified, "secureConnect");
  assert.equal(matchesInsertTransport(verified, target), true);
  assert.equal(matchesInsertTransport(verified, { ...target, host: "wrong.example" }), false);
  assert.equal(matchesInsertTransport(verified, { tls: false }), false);
  const unverified = tls.connect({ ...opts, rejectUnauthorized: false });
  sockets.push(unverified);
  await once(unverified, "secureConnect");
  assert.equal(unverified.authorized, false);
  assert.equal(matchesInsertTransport(unverified, target), false);
  const plain = new net.Socket();
  sockets.push(plain);
  assert.equal(matchesInsertTransport(plain, target), false);
  assert.equal(matchesInsertTransport(plain, { tls: false }), true);
  assert.equal(matchesInsertTransport({ encrypted: true, authorized: true, servername: target.host }, target), false);
  assert.equal(matchesInsertTransport(undefined, target), false);
  verified.destroy();
  assert.equal(matchesInsertTransport(verified, target), false);
});

test("release refuses the wrong host, URL query overrides, wrong manifest size and apply without opt-in", async () => {
  const manifest = { version: "chef13-grouped-insert-preview-v1", mode: "review-only", entries: Array(7).fill({}) };
  await assert.rejects(operateGroupedInsert({ manifest, env: { CHE13_GROUPED_RELEASE_DATABASE_URL:
    "postgresql://fixture:only@127.0.0.1:55439/not_the_fixture" } }), /pinned direct catalog endpoint/);
  await assert.rejects(operateGroupedInsert({ manifest, env: { CHE13_GROUPED_RELEASE_DATABASE_URL:
    FIXTURE + "?sslmode=disable" } }), /parameters/);
  await assert.rejects(operateGroupedInsert({ manifest, mode: "apply", env: ENV }), /apply disabled/);
  await assert.rejects(operateGroupedInsert({ manifest: { ...manifest, entries: [] }, env: ENV }), /exact seven/);
});

test("seven-insert operator fresh plan, rollback on seventh failure, locked exact readback, Cook API and replay", async (t) => {
  assert.equal(process.env.CHE13_GROUPED_INSERT_EXACT_FIXTURE, FIXTURE, "require the isolated CI fixture explicitly");
  assert.ok(!process.env.DATABASE_URL, "no application database URL in this fixture");
  const client = new pg.Client({ connectionString: FIXTURE, connectionTimeoutMillis: 4000 });
  await client.connect();
  t.after(() => client.end());
  assert.deepEqual((await client.query("SELECT current_database() AS db,current_user AS role")).rows[0],
    { db: "chefsire_che13_grouped_ci", role: "che13_grouped_ci" });
  const { findCookSwaps } = await import("../routes/substitutions.ts");
  const q = (s, params) => client.query(s, params);
  await q(
    "CREATE TABLE public.substitution_ingredients (id varchar PRIMARY KEY,ingredient varchar(160) NOT NULL,aliases jsonb NOT NULL DEFAULT '[]');"
      + "CREATE TABLE public.substitutions (id varchar PRIMARY KEY,ingredient_id varchar NOT NULL REFERENCES public.substitution_ingredients(id),"
      + "text text NOT NULL, signature varchar(256) NOT NULL,signature_hash varchar(64) NOT NULL,ratio varchar(160) DEFAULT '',"
      + "context varchar(80) DEFAULT '',components jsonb NOT NULL DEFAULT '[]',method jsonb NOT NULL DEFAULT '{}',"
      + "provenance jsonb NOT NULL DEFAULT '[]', diet_tags jsonb NOT NULL DEFAULT '[]', allergen_flags jsonb NOT NULL DEFAULT '[]',"
      + "variants jsonb NOT NULL DEFAULT '[]',UNIQUE(ingredient_id,signature_hash));");
  const ingredients = Array.from({ length: 14 }, (_, i) => ({ id: fixtureId(i), ingredient: term(i), aliases: [] }));
  for (const x of ingredients) await q("INSERT INTO public.substitution_ingredients(id,ingredient) VALUES($1,$2)", [x.id, x.ingredient]);
  for (const [from] of forward) {
    await q("INSERT INTO public.substitutions(id, ingredient_id, text, signature, signature_hash) VALUES($1,$2,$3,$4,$5)",
      ["prior-" + from, fixtureId(from), "fixture unrelated option " + from, "prior fixture " + from, fingerprint(from)]);
  }
  const snapshot = async () => (await q("SELECT " + ROW + " FROM public.substitutions ORDER BY id")).rows;
  const baseline = await snapshot();
  const originalRoster = (await q("SELECT * FROM public.substitution_ingredients ORDER BY id")).rows;
  const entries = forward.map(([from, to], i) => ({
    key: (i + 1).toString(16).padStart(24, "0"),
    from: { ingredient: term(from), amount: 1, unit: "cup" },
    to: { ingredient: term(to), amount: 1, unit: "cup" },
    action: i === 0 ? "Synthetic detail for direction." : null,
    sourceVocabulary: [], targetVocabulary: [], optionVocabulary: [],
    expected: { sourceIdentity: fingerprint(ingredients[from]), targetIdentity: fingerprint(ingredients[to]),
      directionalRows: directionalHash(baseline.filter((x) => x.ingredient_id === fixtureId(from))) },
  }));
  const manifest = { version: "chef13-grouped-insert-preview-v1", mode: "review-only", ingredientCount: ingredients.length, entries };
  const app = express();
  app.get("/api/substitutions", async (req, res, next) => {
    try { await findCookSwaps(drizzle(client), req, res); } catch (e) { next(e); }
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const lookup = async (query, selectedDiet) => {
    const p = new URLSearchParams({ q: query, view: "cook" });
    if (selectedDiet) p.set("diet", selectedDiet);
    const a = await fetch("http://127.0.0.1:" + server.address().port + "/api/substitutions?" + p);
    assert.equal(a.status, 200, await a.clone().text());
    return a.json();
  };
  const cli = fileURLToPath(new URL("./che-13-grouped-insert-release.mjs", import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), "che13-release-fixture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "manifest.json");
  writeFileSync(path, JSON.stringify(manifest));
  const dry = spawnSync(process.execPath, [cli, path], { encoding: "utf8", env: { ...process.env, ...ENV } });
  assert.equal(dry.status, 0, dry.stderr);
  const plan = JSON.parse(dry.stdout);
  assert.equal(plan.kind, "read-only-plan");
  assert.equal(plan.state, "before");
  assert.equal(plan.changes, 0);
  assert.deepEqual(await snapshot(), baseline);
  const writeEnv = { ...ENV, CHE13_GROUPED_RELEASE_OPT_IN: OPT, CHE13_GROUPED_CONFIRM_TARGET: plan.targetFingerprint };
  const apply = (receipt = plan) => operateGroupedInsert({ mode: "apply", manifest, receipt, env: writeEnv });
  await assert.rejects(apply({ ...plan, targetFingerprint: "0".repeat(64) }), /wrong-target/);
  const { fingerprint: unused, ...data } = plan;
  const stale = { ...data, plannedAt: new Date(Date.now() - 3600000).toISOString() };
  await assert.rejects(apply({ ...stale, fingerprint: fingerprint(stale) }), /stale/);
  await q("UPDATE public.substitutions SET context='changed-fixture' WHERE id='prior-0'");
  await assert.rejects(apply(), /baseline changed/);
  await q("UPDATE public.substitutions SET context='' WHERE id='prior-0'");
  await q("CREATE FUNCTION public.fixture_noop_trigger() RETURNS trigger LANGUAGE plpgsql AS $che13_fixture$ BEGIN RETURN NEW; END; $che13_fixture$");
  await q("CREATE TRIGGER fixture_noop BEFORE INSERT ON public.substitutions FOR EACH ROW EXECUTE FUNCTION public.fixture_noop_trigger()");
  await assert.rejects(apply(), /unexpected table type, triggers/);
  assert.deepEqual(await snapshot(), baseline);
  await q("DROP TRIGGER fixture_noop ON public.substitutions; DROP FUNCTION public.fixture_noop_trigger()");
  await q("ALTER TABLE public.substitutions ADD CONSTRAINT force_seventh_fixture_failure CHECK(text <> 'Fixture ingredient 13')");
  await assert.rejects(apply(), /force_seventh_fixture_failure/);
  assert.deepEqual(await snapshot(), baseline, "all first six additions must roll back");
  await q("ALTER TABLE public.substitutions DROP CONSTRAINT force_seventh_fixture_failure");
  const answer = await apply();
  assert.equal(answer.state, "after");
  assert.equal(answer.changes, 7);
  assert.equal(answer.rowSetHash, plan.rowSetHash);
  const after = await snapshot();
  assert.deepEqual(after.filter((r) => r.id.startsWith("prior-")), baseline);
  assert.deepEqual((await q("SELECT * FROM public.substitution_ingredients ORDER BY id")).rows, originalRoster);
  assert.equal((await apply()).changes, 0);
  assert.deepEqual(await snapshot(), after);
  assert.equal((await operateGroupedInsert({ manifest, env: ENV })).state, "after");

  for (const [from, to] of forward) {
    const ans = await lookup(term(from));
    assert.equal(ans.ingredient, term(from));
    assert.equal(ans.direct[0].text, term(to));
    assert.equal(ans.direct[0].ratio, "1 cup " + term(to) + " per 1 cup " + term(from));
    assert.deepEqual(ans.direct[0].components, [{ item: term(to), amount: 1, unit: "cup" }]);
    assert.deepEqual(ans.direct[0].dietTags, []);
    assert.deepEqual(ans.direct[0].allergenFlags, []);
    assert.ok(!(await lookup(term(from), "vegan")).direct.some((x) => x.text === term(to)));
    const reverseExpected = forward.some(([f, z]) => f === to && z === from);
    assert.equal((await lookup(term(to))).direct.some((x) => x.text === term(from)), reverseExpected);
  }
  await q("DELETE FROM public.substitutions WHERE id NOT LIKE 'prior-%' AND text='Fixture ingredient 13'");
  const mixed = await snapshot();
  await assert.rejects(apply(), /mixed before\/after/);
  assert.deepEqual(await snapshot(), mixed);
});
