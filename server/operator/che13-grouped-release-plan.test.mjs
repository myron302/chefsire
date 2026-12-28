import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { groupedFingerprint as fp, planGroupedRelease } from "./che13-grouped-release-plan.mjs";

const hex=x=>createHash("sha256").update(x).digest("hex");
const sample=()=>{
  const title="A legacy substitute",sig="legacy => a legacy substitute | context:test";
  const row={id:"legacy-a",ingredient_id:"owner-a",text:title,ratio:"",context:"test",
    signature:sig,signature_hash:hex(sig),components:[{item:"A legacy substitute",note:"Keep this"}],
    method:{note:"Existing method"},provenance:[{source:"fixture"}],variants:[],
    diet_tags:["vegetarian"],allergen_flags:["dairy"],created_at:"2099-01-01T00:00:00"};
  const keep={...structuredClone(row),id:"unrelated",text:"Not touched",ratio:"1 cup",
    signature:"untouched",signature_hash:hex("untouched")};
  const roster=[{id:"owner-a",ingredient:"Mock Spice",aliases:["Mock Blend"],exactMatches:1}];
  const rows=[row,keep],observation={owners:roster,rows,plannedIdRows:[]};
  const packet={version:"che13-grouped-release-plan-v1",
    owners:[{id:"owner-a",ingredient:"Mock Spice",aliases:["Mock Blend"],beforeBucketSha:fp(rows)}],
    changes:[{kind:"enrich",key:hex("1"),ownerId:"owner-a",rowId:"legacy-a",beforeRowSha:fp(row),
      ratio:"1 tsp per 1 tbsp",components:null},
    {kind:"insert",key:hex("2"),ownerId:"owner-a",text:"Fixture measured mix",ratio:"⅛–¼ tsp per serving",
      context:"Cooking only",components:[{item:"Fixture powder",amount:"⅛–¼",unit:"tsp"}]}]};
  return {packet,observation};
};
const run=({packet,observation},pins={packetSha:fp(packet),observationSha:fp(observation)})=>
  planGroupedRelease(packet,observation,pins);

test("mixed exact projection preserves existing fields, fractions and deterministic row identity",()=>{
  const s=sample(), before=structuredClone(s), p=run(s);
  assert.deepEqual(s,before);
  assert.equal(p.receipt.inserted,1); assert.equal(p.receipt.enriched,1);
  assert.equal(p.receipt.writes,0); assert.equal(p.receipt.productionAuthority,false);
  assert.equal(p.receipt.receiptSha,fp(Object.fromEntries(Object.entries(p.receipt).filter(([k])=>k!=="receiptSha"))));
  const [e,i]=p.changes;
  assert.deepEqual(e.before,s.observation.rows[0]);
  assert.deepEqual(e.after,{...e.before,ratio:s.packet.changes[0].ratio});
  assert.equal(i.before,null);
  assert.equal(i.after.components[0].amount,"⅛–¼");
  assert.match(i.after.id,/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-8[a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.deepEqual(i.after.diet_tags,[]);
  assert.deepEqual(i.after.allergen_flags,[]);
  assert.deepEqual(run(s),p);
});

test("explicit measured components change only the approved enrichment fields",()=>{
  const s=sample();
  s.packet.changes[0].components=[{item:"A legacy substitute",amount:1,unit:"tsp",note:"Keep this"}];
  const {changes:[x]}=run(s);
  assert.deepEqual(x.after,{...x.before,ratio:"1 tsp per 1 tbsp",components:s.packet.changes[0].components});
});
test("independent packet and before pins prevent drift by either input",()=>{
  const s=sample(),pins={packetSha:fp(s.packet),observationSha:fp(s.observation)};
  s.packet.changes[0].ratio="new";
  assert.throws(()=>run(s,pins),/expected digest/);
  s.packet.changes[0].ratio="1 tsp per 1 tbsp";s.observation.rows[1].text="new";
  assert.throws(()=>run(s,pins),/expected digest/);
});
test("owner mismatch, overlap, absent owner and duplicate exact-label evidence fail closed",()=>{
  for(const mutate of [
    s=>{s.observation.owners[0].exactMatches=2;},
    s=>{s.observation.owners[0].aliases=[];},
    s=>{s.observation.owners=[];},
    s=>{s.packet.owners.push({...s.packet.owners[0],id:"two",ingredient:" mock   spice "});},
  ]){const s=sample();mutate(s);assert.throws(()=>run(s),/owner/i);}
});
test("reject incomplete owner rows, changed unrelated row, original nonblank and stale target",()=>{
  const missing=sample();missing.observation.rows.pop();
  assert.throws(()=>run(missing),/incomplete/);
  const changed=sample();changed.observation.rows[1].provenance=[];
  assert.throws(()=>run(changed),/incomplete/);
  const stale=sample();stale.packet.changes[0].beforeRowSha=hex("different");
  assert.throws(()=>run(stale),/stale/);
  const current=sample();current.observation.rows[0].ratio="already there";
  current.packet.owners[0].beforeBucketSha=fp(current.observation.rows);
  current.packet.changes[0].beforeRowSha=fp(current.observation.rows[0]);
  assert.throws(()=>run(current),/nonblank/);
});
test("reject repeated IDs, replay and same-title insert disguised with context",()=>{
  const dup=sample();dup.packet.changes.push({...dup.packet.changes[0],key:hex("3")});
  assert.throws(()=>run(dup),/repeated/);
  const text=sample();text.packet.changes[1].text="  Ａ LEGACY    substitute";
  assert.throws(()=>run(text),/existing direction/);
  const replay=sample();replay.observation.plannedIdRows=[run(replay).changes[1].after.id];
  assert.throws(()=>run(replay),/already exists/);
});
test("cannot request deletion, arbitrary payload fields or dietary claims",()=>{
  for(const mutate of [
    s=>{s.packet.changes[0].kind="delete";},
    s=>{s.packet.changes[1].diet_tags=["vegan"];},
    s=>{s.packet.changes[0].signature="new";},
    s=>{s.packet.changes[0].components=[{item:"fixture",amount:{grams:1}}];},
  ]){const s=sample();mutate(s);assert.throws(()=>run(s),/unsupported|bad/i);}
});
test("bound ratios, component counts and signatures before database work",()=>{
  const long=sample();long.packet.changes[0].ratio="a".repeat(161);
  assert.throws(()=>run(long),/bad/i);
  const sig=sample();sig.packet.changes[1].text="a".repeat(253);
  assert.throws(()=>run(sig),/colliding/i);
  const parts=sample();parts.packet.changes[1].components=Array(25).fill({item:"a"});
  assert.throws(()=>run(parts),/bad/i);
});

const inverseFixture=()=>{
  const s=sample(), {changes}=run(s);
  const [edit,insert]=changes;
  const after={owners:structuredClone(s.observation.owners),rows:[edit.after,structuredClone(s.observation.rows[1]),
    {...insert.after,created_at:"2026-12-21T17:42:00.123456"}],plannedIdRows:[insert.after.id]};
  const pins={packetSha:fp(s.packet),observationSha:fp(s.observation),afterSha:fp(after)};
  return {...s,after,pins};
};
test("offline inverse preview restores the complete before-image without writing",async()=>{
  const {previewGroupedInverse}=await import("./che13-grouped-inverse-plan.mjs");
  const {packet,observation,after,pins}=inverseFixture();
  const p=previewGroupedInverse(packet,observation,after,structuredClone(after),pins);
  assert.equal(p.restoredSha,fp(observation));
  assert.deepEqual(p.inverse.map(x=>x.kind),["preview-remove-insert","preview-restore-enrichment"]);
  assert.equal(p.inverse[1].restore.ratio,"");
  assert.deepEqual(p.inverse[1].restore.components,observation.rows[0].components);
  assert.equal(p.writes,0); assert.equal(p.productionAuthority,false);
  assert.equal(fp(after),pins.afterSha);
});
test("changed timestamp, unrelated row or owner prevents exact inverse even when the edited row matches",async()=>{
  const {previewGroupedInverse}=await import("./che13-grouped-inverse-plan.mjs");
  const {packet,observation,after,pins}=inverseFixture();
  for(const mutate of [
    x=>{x.rows[1].context="later editorial work";},
    x=>{x.rows[2].created_at="2026-12-21T17:43:00";},
    x=>{x.owners[0].exactMatches=2;},
    x=>{x.plannedIdRows=[];},
    x=>{x.rows.push({...x.rows[1],id:"later-row"});},
  ]) {
    const current=structuredClone(after);mutate(current);
    assert.throws(()=>previewGroupedInverse(packet,observation,after,current,pins),/drift|observation/);
  }
});
test("self-consistent after pins cannot widen scope beyond the forward plan",async()=>{
  const {previewGroupedInverse}=await import("./che13-grouped-inverse-plan.mjs");
  for(const mutate of [
    x=>{x.rows[1].components=[];},
    x=>{x.rows[2].diet_tags=["unreviewed"];},
    x=>{delete x.rows[2].created_at;},
  ]) {
    const {packet,observation,after,pins}=inverseFixture();mutate(after);
    assert.throws(()=>previewGroupedInverse(packet,observation,after,after,{...pins,afterSha:fp(after)}),
      /forward projection|timestamp/);
  }
});
