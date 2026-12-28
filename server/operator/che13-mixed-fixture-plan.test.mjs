import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { fingerprint, planMixedFixture, verifyFixtureObservation } from "./che13-mixed-fixture-plan.mjs";

const timestamp = "2099-01-01T00:00:00.000Z";
const observedTimestamp = "2099-01-01T00:00:00.051Z";
const digest = value => createHash("sha256").update(value).digest("hex");
const relation = () => ({ kind: "ordinary", rls: false, forceRls: false,
  triggers: [], rules: [], parents: [], children: [] });
const row = (id, owner, label) => ({ id: `fixture-${id}`, ingredient_id: owner, text: label,
  signature: label, signature_hash: digest(label), ratio: "", context: "", components: [],
  method: {}, diet_tags: [], allergen_flags: [], variants: [], provenance: [], created_at: timestamp });
const pins = (fixture, packet) => ({ beforeSha: fingerprint(fixture), packetSha: fingerprint(packet) });
function inputs(scale = false) {
  const buckets = [], changes = [];
  for (let i = 0; i < (scale ? 62 : 2); i++) {
    const id = `fixture-owner-${i}`;
    buckets.push({ owner: { id, name: `Synthetic source ${i}`, aliases: [`Synthetic alias ${i}`] },
      rows: Array.from({ length: i < 40 ? 8 : 7 }, (_, j) => row(`row-${i}-${j}`, id, `synthetic option ${j}`)) });
  }
  const existing = buckets.flatMap(bucket => bucket.rows.slice(0, 2)).slice(0, scale ? 109 : 2);
  for (const [i, r] of existing.entries()) changes.push({ kind: "enrich", ownerId: r.ingredient_id,
    rowId: r.id, beforeRowSha: fingerprint(r), ratio: "1 fixture unit",
    componentNote: i < (scale ? 54 : 1) ? null : { item: r.text, note: "Synthetic note" } });
  for (let i = 0; i < (scale ? 12 : 1); i++) {
    const { created_at: _ignored, ...insert } = row(`new-${i}`, buckets[i].owner.id, "synthetic new option");
    changes.push({ kind: "insert", row: { ...insert, ratio: "2 fixture units", components: [{ item: "synthetic component", note: "" }] } });
  }
  return { fixture: { mode: "synthetic-only", session: { database: "fixture-che13", role: "fixture-reviewer",
    transport: "in-memory", isolation: "read-committed" }, relations: { substitution_ingredients: relation(),
    substitutions: relation() }, buckets }, packet: { version: "che13-synthetic-mixed-v1", changes } };
}
function materialize(projected) {
  const result = structuredClone(projected);
  for (const bucket of result.buckets) for (const entry of bucket.rows)
    if (!Object.hasOwn(entry, "created_at")) entry.created_at = observedTimestamp;
  return result;
}
test("full-size 121 synthetic scope preserves all 365 neighbor rows", () => {
  const { fixture, packet } = inputs(true);
  const pin = pins(fixture, packet);
  const result = planMixedFixture(fixture, packet, pin);
  assert.equal(fixture.buckets.flatMap(bucket => bucket.rows).length, 474);
  assert.equal(fingerprint(fixture), pin.beforeSha);
  assert.deepEqual([result.proof.enriched, result.proof.withNote, result.proof.inserted], [109, 55, 12]);
  assert.equal(result.proof.writes, 0);
  assert.equal(result.proof.productionAuthority, false);
  const rows = new Map(result.projected.buckets.flatMap(bucket => bucket.rows).map(row => [row.id, row]));
  const untouched = fixture.buckets.flatMap(bucket => bucket.rows).filter(row =>
    !packet.changes.some(change => change.rowId === row.id));
  assert.equal(untouched.length, 365);
  for (const row of untouched) assert.deepEqual(rows.get(row.id), row);
  assert.deepEqual(planMixedFixture(fixture, packet, pin), result);
  assert.equal(verifyFixtureObservation(fixture, packet, pin, materialize(result.projected)).syntheticMatch, true);
});
for (const [name, change, error] of [
  ["unapproved mode", f => f.mode = "production", /session/],
  ["wrong database", f => f.session.database = "another", /session/],
  ["wrong role", f => f.session.role = "owner", /session/],
  ["wrong transport", f => f.session.transport = "tcp", /session/],
  ["wrong isolation", f => f.session.isolation = "serializable", /session/],
  ["RLS", f => f.relations.substitution_ingredients.rls = true, /relation/],
  ["force RLS", f => f.relations.substitution_ingredients.forceRls = true, /relation/],
  ["partition", f => f.relations.substitution_ingredients.children.push("fixture-child"), /relation/],
  ["rule", f => f.relations.substitution_ingredients.rules.push("fixture-rule"), /relation/],
  ["trigger", f => f.relations.substitution_ingredients.triggers.push("fixture-trigger"), /relation/],
  ["normalized alias collision", f => f.buckets[0].owner.aliases.push("  SYNTHETIC alias 1"), /Ambiguous/],
  ["duplicate row ID", f => f.buckets[1].rows[0].id = f.buckets[0].rows[0].id, /Duplicate/],
  ["unknown columns", f => f.buckets[0].rows[0].unmodeled = 4, /fields/],
]) test(`fixture rejects ${name} even when repinned`, () => {
  const { fixture, packet } = inputs();
  change(fixture);
  assert.throws(() => planMixedFixture(fixture, packet, pins(fixture, packet)), error);
});
for (const [name, change, error] of [
  ["forged authority", p => p.productionAuthority = true, /fields/],
  ["scope-changing diet field", p => p.changes[0].diet_tags = [], /fields/],
  ["repeat target", p => p.changes.push(p.changes[0]), /repeated/],
  ["wrong row hash", p => p.changes[0].beforeRowSha = "a".repeat(64), /stale/],
  ["stale owner", p => p.changes[0].ownerId = "fixture-owner-1", /Wrong/],
  ["ratio beyond width", p => p.changes[0].ratio = "x".repeat(161), /Wrong/],
  ["repeat insertion", p => p.changes.push(p.changes.at(-1)), /Colliding/],
  ["asserted generated timestamp", p => p.changes.at(-1).row.created_at = timestamp, /fields/],
  ["dialed-up dietary assertion", p => p.changes.at(-1).row.diet_tags = ["vegan"], /unsupported/],
  ["existing signature insert collision", p => Object.assign(p.changes.at(-1).row, {
    text: "synthetic option 0", signature: "synthetic option 0", signature_hash: digest("synthetic option 0"),
  }), /Colliding/],
]) test(`packet rejects ${name} even when repinned`, () => {
  const { fixture, packet } = inputs();
  change(packet);
  assert.throws(() => planMixedFixture(fixture, packet, pins(fixture, packet)), error);
});
test("before pin guards untouched neighbors, and expected observation cannot replay as preimage", () => {
  const { fixture, packet } = inputs();
  const pin = pins(fixture, packet);
  const after = materialize(planMixedFixture(fixture, packet, pin).projected);
  assert.throws(() => planMixedFixture(after, packet, pin), /fingerprint/);
  fixture.buckets[1].rows[0].context = "changed";
  assert.throws(() => planMixedFixture(fixture, packet, pin), /fingerprint/);
});
test("a partial after image, missing timestamp, or changed neighbor never passes verification", () => {
  const { fixture, packet } = inputs();
  const pin = pins(fixture, packet);
  const { projected } = planMixedFixture(fixture, packet, pin);
  assert.throws(() => verifyFixtureObservation(fixture, packet, pin, projected), /fields/);
  const observed = materialize(projected);
  const partial = structuredClone(observed);
  partial.buckets[0].rows.pop();
  assert.throws(() => verifyFixtureObservation(fixture, packet, pin, partial), /exact projection/);
  observed.buckets[1].rows[0].context = "changed";
  assert.throws(() => verifyFixtureObservation(fixture, packet, pin, observed), /exact projection/);
});

test("an exact component note populates only a blank note on the same item and preserves method", () => {
  const { fixture, packet } = inputs();
  const r = fixture.buckets[0].rows[1];
  r.components = [{ item: r.text, note: "" }];
  r.method = { note: "Already verified preparation" };
  packet.changes[1].beforeRowSha = fingerprint(r);
  const after = planMixedFixture(fixture, packet, pins(fixture, packet)).projected.buckets[0].rows[1];
  assert.deepEqual(after.method, r.method);
  assert.deepEqual(after.components, [{ item: r.text, note: "Synthetic note" }]);
  for (const components of [[{ item: "different", note: "" }], [{ item: r.text, note: "Preserve me" }]]) {
    r.components = components;
    packet.changes[1].beforeRowSha = fingerprint(r);
    assert.throws(() => planMixedFixture(fixture, packet, pins(fixture, packet)), /existing component evidence/);
  }
});

test("row ceiling permits an exact 2,000-row observation but rejects overflow across buckets", () => {
  const { fixture, packet } = inputs();
  const first = fixture.buckets[0], second = fixture.buckets[1];
  first.rows = Array.from({ length: 1000 }, (_, i) => row(`row-0-${i}`, first.owner.id, `synthetic option ${i}`));
  second.rows = Array.from({ length: 999 }, (_, i) => row(`row-1-${i}`, second.owner.id, `synthetic option ${i}`));
  const pin = pins(fixture, packet);
  const { projected } = planMixedFixture(fixture, packet, pin);
  assert.equal(projected.buckets.flatMap(bucket => bucket.rows).length, 2000);
  assert.equal(verifyFixtureObservation(fixture, packet, pin, materialize(projected)).syntheticMatch, true);
  second.rows.push(row("row-1-999", second.owner.id, "synthetic option 999"));
  assert.throws(() => planMixedFixture(fixture, packet, pins(fixture, packet)), /Projected fixture row limit/);
});

test("row ceiling refuses a batch of two insertions that overflows a single bucket", () => {
  const { fixture, packet } = inputs();
  const first = fixture.buckets[0];
  first.rows = Array.from({ length: 1999 }, (_, i) => row(`row-0-${i}`, first.owner.id, `synthetic option ${i}`));
  fixture.buckets[1].rows = [];
  const original = packet.changes.at(-1).row;
  const label = "synthetic second option";
  packet.changes.push({ kind: "insert", row: { ...original, id: "fixture-new-second",
    text: label, signature: label, signature_hash: digest(label) } });
  assert.throws(() => planMixedFixture(fixture, packet, pins(fixture, packet)), /Projected fixture row limit/);
});

test("compound fixture preserves exact component values and preparation action", () => {
  const { fixture, packet } = inputs();
  const insertion = packet.changes.at(-1).row;
  insertion.components = [
    { item: "synthetic liquid", amount: 1, unit: "tablespoon" },
    { item: "synthetic powder", amount: "⅛–¼", unit: "teaspoon", note: "optional synthetic note" },
  ];
  insertion.method = { action: "Mix completely." };
  const pin = pins(fixture, packet);
  const { projected, proof } = planMixedFixture(fixture, packet, pin);
  const result = projected.buckets[0].rows.at(-1);
  assert.deepEqual(result, insertion);
  assert.equal(proof.writes, 0);
  assert.equal(proof.productionAuthority, false);
  const observed = materialize(projected);
  assert.equal(verifyFixtureObservation(fixture, packet, pin, observed).syntheticMatch, true);
  observed.buckets[0].rows.at(-1).components[1].amount = 0.125;
  assert.throws(() => verifyFixtureObservation(fixture, packet, pin, observed), /exact projection/);
});

for (const [label, mutate] of [
  ["missing unit", component => delete component.unit],
  ["blank unit", component => component.unit = " "],
  ["missing amount", component => delete component.amount],
  ["zero denominator", component => component.amount = "1/0"],
  ["trailing newline", component => component.amount = "1\n"],
  ["negative amount", component => component.amount = -1],
  ["nonfinite amount", component => component.amount = Infinity],
  ["unexpected component field", component => component.other = "extra"],
  ["NUL in unit", component => component.unit = "cup\0"],
  ["unpaired surrogate in item", component => component.item = "item\uD800"],
]) test(`repinned measured insert rejects ${label}`, () => {
  const {fixture, packet} = inputs();
  const component = {item: "synthetic liquid", amount: 1, unit: "cup"};
  mutate(component);
  packet.changes.at(-1).row.components = [component];
  assert.throws(() => planMixedFixture(fixture, packet, pins(fixture, packet)), /fixture|fields/i);
});

test("note-only enrichment cannot discard existing component measurements", () => {
  const { fixture, packet } = inputs();
  const existing = fixture.buckets[0].rows[1];
  existing.components = [{item: existing.text, amount: 1, unit: "cup", note: ""}];
  packet.changes[1].beforeRowSha = fingerprint(existing);
  assert.throws(() => planMixedFixture(fixture, packet, pins(fixture, packet)), /existing component evidence/);
});

for (const action of [null, {}, "bad\0action", "bad\uD800action"]) {
  test(`repinned measured insert rejects invalid method ${JSON.stringify(action)}`, () => {
    const { fixture, packet } = inputs();
    packet.changes.at(-1).row.method = { action };
    assert.throws(() => planMixedFixture(fixture, packet, pins(fixture, packet)), /method text/);
  });
}

function measuredCorrection() {
  const { fixture, packet } = inputs();
  packet.version = "che13-synthetic-mixed-v2";
  const source = fixture.buckets[0].rows[3];
  source.ratio = "Incorrect synthetic fraction";
  source.context = "fixture baking";
  source.components = [{ item: "synthetic Meal X", amount: "½", unit: "test cup" }];
  source.diet_tags = ["fixture-only"];
  source.provenance = ["fixture debug tag"];
  packet.changes.push({ kind: "correct", ownerId: source.ingredient_id, rowId: source.id,
    beforeRowSha: fingerprint(source), replacement: { text: "Synthetic measured correction",
      ratio: "2 test cups", components: [{ item: "synthetic Meal Y", amount: 2, unit: "test cup" }],
      method: { action: "Combine for fixture" } } });
  return { fixture, packet, source };
}
test("mixed v2 rekeys the same synthetic row, preserves scope and verifies exact readback", () => {
  const { fixture, packet, source } = measuredCorrection();
  const pin = pins(fixture, packet);
  const result = planMixedFixture(fixture, packet, pin);
  const actual = result.projected.buckets[0].rows[3];
  assert.deepEqual(actual,{ ...source, ...packet.changes.at(-1).replacement,
    signature: "synthetic measured correction | fixture baking",
    signature_hash: digest("synthetic measured correction | fixture baking") });
  assert.deepEqual([result.proof.enriched,result.proof.inserted,result.proof.corrected],[2,1,1]);
  assert.equal(result.proof.productionAuthority,false);
  assert.equal(verifyFixtureObservation(fixture,packet,pin,materialize(result.projected)).syntheticMatch,true);
});
for (const [name, corrupt, error] of [
  ["legacy v1", (f,p)=>p.version="che13-synthetic-mixed-v1", /fields/],
  ["stale before row", (f,p)=>p.changes.at(-1).beforeRowSha="0".repeat(64), /stale/],
  ["wrong owner", (f,p)=>p.changes.at(-1).ownerId=f.buckets[1].owner.id, /Wrong/],
  ["repeat within packet", (f,p)=>p.changes.push(p.changes.at(-1)), /repeated/],
  ["replacement supplies dietary tags", (f,p)=>p.changes.at(-1).replacement.diet_tags=[], /fields/],
  ["replacement supplies a signature", (f,p)=>p.changes.at(-1).replacement.signature="forged", /fields/],
  ["correction to unmeasured component", (f,p)=>delete p.changes.at(-1).replacement.components[0].amount, /Incomplete/],
  ["existing destination", (f,p)=>{ const r=f.buckets[0].rows[4];r.signature="synthetic measured correction | fixture baking";r.signature_hash=digest(r.signature); }, /reserved/],
  ["late insert into a freed original key",(f,p,s)=>{
    const i=p.changes.splice(-2,1)[0];i.row.text=s.text;i.row.signature=s.signature;i.row.signature_hash=s.signature_hash;
    p.changes.push(i);
  }, /Colliding/],
  ["late correction into earlier insert key",(f,p,s)=>{
    s.context=""; p.changes.at(-1).beforeRowSha=fingerprint(s);p.changes.at(-1).replacement.text=p.changes.at(-2).row.text;
  }, /reserved/],
]) test(`mixed v2 rejects ${name}`, () => {
  const { fixture, packet, source } = measuredCorrection();
  corrupt(fixture,packet,source);
  assert.throws(()=>planMixedFixture(fixture,packet,pins(fixture,packet)),error);
});
