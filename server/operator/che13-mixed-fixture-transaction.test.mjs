import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { fingerprint } from "./che13-mixed-fixture-plan.mjs";
import { createMixedMemoryFixture, readMixedMemoryFixture, rehearseMixedMemoryTransaction,
  observeMixedMemoryReceipt, restoreMixedMemoryFixture } from "./che13-mixed-fixture-transaction.mjs";

const fixtureDate = "2099-01-01T00:00:00.000Z";
const generatedDate = "2099-01-01T00:00:00.018Z";
const owner = "fixture-source";
const sha = s => createHash("sha256").update(s).digest("hex");
const row = (id, text) => ({ id, ingredient_id: owner, text, signature: text,
  signature_hash: sha(text), ratio: "", context: "", components: [], method: {},
  diet_tags: [], allergen_flags: [], variants: [], provenance: [], created_at: fixtureDate });
const bucket = () => ({ kind: "ordinary", rls: false, forceRls: false,
  triggers: [], rules: [], parents: [], children: [] });
function fixture() {
  const current = { mode: "synthetic-only", session: { database: "fixture-che13",
    role: "fixture-reviewer", transport: "in-memory", isolation: "read-committed" },
    relations: { substitution_ingredients: bucket(), substitutions: bucket() },
    buckets: [{ owner: { id: owner, name: "synthetic source", aliases: [] },
      rows: [row("fixture-existing", "synthetic existing"), row("fixture-neighbor", "synthetic neighbor")] }] };
  const { created_at: _unused, ...insert } = row("fixture-added", "synthetic insertion");
  const original = current.buckets[0].rows[0];
  const packet = { version: "che13-synthetic-mixed-v1", changes: [
    { kind: "enrich", ownerId: owner, rowId: original.id, beforeRowSha: fingerprint(original), ratio: "1 synthetic cup",
      componentNote: {item:original.text,note:"synthetic note"} },
    { kind: "insert", row: { ...insert, ratio: "1 synthetic pound",
      components: [{ item: "synthetic ingredient", note: "" }] } },
  ] };
  const pins = { beforeSha: fingerprint(current), packetSha: fingerprint(packet) };
  return { handle:createMixedMemoryFixture(current), current, packet, pins };
}
const options = (more = {}) => ({ receiptId: "fixture-first", clock: () => generatedDate, ...more });
const mutate = ({handle,packet,pins}, more) => rehearseMixedMemoryTransaction(handle,packet,pins,options(more));

test("in-memory scope is visible only at commit and the inverse restores every original", () => {
  const f = fixture();
  const outcome = mutate(f, {probe: () => {
    assert.deepEqual(readMixedMemoryFixture(f.handle), f.current);
    assert.throws(() => mutate(f), /lock contended/);
    assert.throws(() => observeMixedMemoryReceipt(f.handle,"fixture-first"), /lock contended/);
  }});
  assert.equal(outcome.outcome,"commit-acknowledged");
  assert.throws(() => restoreMixedMemoryFixture(f.handle,outcome), /Exact applied/);
  const after = readMixedMemoryFixture(f.handle).buckets[0].rows;
  assert.equal(after[0].ratio,"1 synthetic cup");
  assert.deepEqual(after[1],f.current.buckets[0].rows[1]);
  assert.equal(after[2].created_at,generatedDate);
  assert.throws(() => mutate(f),/already attempted/);
  assert.throws(() => mutate(f,{receiptId:"fixture-replay"}),/fingerprint differs/);
  const found=observeMixedMemoryReceipt(f.handle,"fixture-first");
  assert.equal(found.status,"exact-after");
  const {appliedSha,...rest}=found;
  assert.throws(() => restoreMixedMemoryFixture(f.handle,{...rest, observedSha:sha("forged"), appliedSha}),
    /forged/);
  assert.equal(restoreMixedMemoryFixture(f.handle,found).status,"restored");
  assert.deepEqual(readMixedMemoryFixture(f.handle),f.current);
  assert.equal(observeMixedMemoryReceipt(f.handle,"fixture-first").status,"restored");
  assert.throws(() => restoreMixedMemoryFixture(f.handle,found),/replayed/);
  assert.throws(() => mutate(f),/already attempted/);
});

for(const [fault,status,error] of [
  ["pending-persistence","missing-pending",/persistence failure/],
  ["before-commit","exact-before",/before commit/],
  ["rollback-reply-lost","exact-before",null],
  ["commit-reply-lost","exact-after",null],
]) test(`reconciles ${fault} without autonomous retry`,()=>{
  const f=fixture();
  if(error)assert.throws(()=>mutate(f,{fault}),error);
  else assert.equal(mutate(f,{fault}).outcome,"unknown");
  const observed=observeMixedMemoryReceipt(f.handle,"fixture-first");
  assert.equal(observed.status,status);
  assert.equal(observed.retry,false);
  assert.throws(()=>mutate(f),/already attempted/);
  assert.throws(()=>mutate(f,{receiptId:"fixture-new-receipt"}),
    status==="exact-after" ? /fingerprint differs/ : /plan already attempted/);
  if(status==="exact-after")assert.equal(restoreMixedMemoryFixture(f.handle,observed).status,"restored");
  else assert.throws(()=>restoreMixedMemoryFixture(f.handle,observed),/Exact applied/);
  assert.deepEqual(readMixedMemoryFixture(f.handle),f.current);
});

test("later change to an untouched neighbor prevents older inverse from reverting it",()=>{
  const f=fixture(); mutate(f);
  const observed=observeMixedMemoryReceipt(f.handle,"fixture-first");
  const updated=readMixedMemoryFixture(f.handle);
  const neighbor=updated.buckets[0].rows[1];
  const followup={version:"che13-synthetic-mixed-v1",changes:[{kind:"enrich",ownerId:owner,
    rowId:neighbor.id,beforeRowSha:fingerprint(neighbor),ratio:"subsequent fixture evidence",componentNote:null}]};
  rehearseMixedMemoryTransaction(f.handle,followup,
    {beforeSha:fingerprint(updated),packetSha:fingerprint(followup)},options({receiptId:"fixture-second"}));
  assert.throws(()=>restoreMixedMemoryFixture(f.handle,observed),/drift prevents inverse/);
  assert.equal(observeMixedMemoryReceipt(f.handle,"fixture-first").status,"drift");
  assert.equal(readMixedMemoryFixture(f.handle).buckets[0].rows[1].ratio,"subsequent fixture evidence");
});

test("unrecognized adapters, forged applied receipt, and malformed generated timestamp fail closed",()=>{
  const f=fixture();
  assert.throws(()=>rehearseMixedMemoryTransaction({database:"production"},f.packet,f.pins,options()),/Unrecognized/);
  assert.throws(()=>mutate(f,{productionAuthority:true}),/Invalid fixture/);
  assert.throws(()=>mutate(f,{clock:()=>"wrong date"}),/timestamp/);
  assert.equal(observeMixedMemoryReceipt(f.handle,"fixture-first").status,"missing-pending");
  assert.throws(()=>restoreMixedMemoryFixture(f.handle,{status:"exact-after",receiptId:"fixture-first"}),/forged/);
  assert.deepEqual(readMixedMemoryFixture(f.handle),f.current);
});

test("mixed correction plus enrichment and insertion survives a lost reply and exact inverse",()=>{
  const f=fixture();
  const target=f.current.buckets[0].rows[1];
  f.packet.version="che13-synthetic-mixed-v2";
  f.packet.changes.push({kind:"correct",ownerId:owner,rowId:target.id,beforeRowSha:fingerprint(target),
    replacement:{text:"corrected synthetic neighbor",ratio:"1 fixture cup",method:{action:"mix"},
      components:[{item:"fixture measure",amount:"½",unit:"fixture cup"}]}});
  f.pins.packetSha=fingerprint(f.packet);
  assert.equal(mutate(f,{fault:"commit-reply-lost"}).outcome,"unknown");
  const after=readMixedMemoryFixture(f.handle).buckets[0].rows;
  assert.equal(after[1].id,target.id);
  assert.equal(after[1].created_at,fixtureDate);
  assert.equal(after[1].signature_hash,sha("corrected synthetic neighbor"));
  assert.equal(after[2].created_at,generatedDate);
  const receipt=observeMixedMemoryReceipt(f.handle,"fixture-first");
  assert.equal(receipt.status,"exact-after");
  assert.equal(receipt.retry,false);
  assert.equal(restoreMixedMemoryFixture(f.handle,receipt).status,"restored");
  assert.deepEqual(readMixedMemoryFixture(f.handle),f.current);
});
