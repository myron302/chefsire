import assert from "node:assert/strict";
import { test } from "node:test";
import { groupedFingerprint as fp } from "./che13-grouped-release-plan.mjs";
import { exactUpdateSchemaFingerprint as schemaFingerprint, preflightExactUpdates as verify } from "./che13-exact-update-preflight.mjs";

const col=(name,type="character varying(160)")=>({name,type,notnull:true,generated:"",identity:"",default:null});
const table=(relname,columns)=>({relname,relkind:"r",relpersistence:"p",relrowsecurity:false,relforcerowsecurity:false,
  relispartition:false,inherits:"0",policies:"0",rewrite_rules:"0",user_triggers:null,columns,
  constraints:[{type:"p",def:"PRIMARY KEY (id)",validated:true,deferrable:false}],indexes:[]});
function fixture(){
  const a=table("substitution_ingredients",[col("id"),col("ingredient"),col("aliases","jsonb")]);
  const b=table("substitutions",[
    col("id"),col("ingredient_id"),col("text","text"),col("signature"),col("signature_hash"),col("ratio"),
    col("context"),col("components","jsonb"),col("method","jsonb"),col("diet_tags","jsonb")]);
  b.constraints.push({type:"f",def:"FOREIGN KEY (ingredient_id) REFERENCES public.substitution_ingredients(id) ON DELETE CASCADE",validated:true,deferrable:false});
  b.indexes.push({def:"CREATE UNIQUE INDEX fixture_direction ON public.substitutions USING btree (ingredient_id, signature_hash)",valid:true,ready:true,unique:true});
  const owner={id:"fixture",ingredient:"Synthetic ingredient",aliases:[],exactMatches:1};
  const row={id:"r1",ingredient_id:owner.id,text:"old",signature:"fixture1",signature_hash:"b".repeat(64),
    ratio:"",context:"",components:[],method:{},diet_tags:[]};
  const neighbor={...row,id:"r2",text:"neighbor",signature:"fixture2",signature_hash:"c".repeat(64)};
  const replacement={text:"measured fixture",context:"baking",ratio:"1 fixture cup",components:[{item:"sample"}],method:{action:"test"}};
  const {exactMatches,...o}=owner;
  const packet={version:"che13-exact-update-preflight-v1",owners:[{...o,aliases:[...o.aliases],beforeSha:fp([row,neighbor])}],
    edits:[{rowId:row.id,ownerId:owner.id,beforeSha:fp(row),afterSha:fp({...row,...replacement}),replacement}]};
  return { observation:{schema:[a,b],owners:[owner],rows:[neighbor,row],complete:true}, packet,
    pins:{packetSha:fp(packet),schemaSha:schemaFingerprint([a,b])}};
}
test("exact scoped update predicts only, retaining the unedited full row",()=>{
  const {packet,observation,pins}=fixture();
  const untouched=fp(observation);
  const r=verify(packet,observation,pins);
  assert.equal(r.afterSha,fp([{...observation.rows[1],...packet.edits[0].replacement},observation.rows[0]]));
  assert.equal(r.checkedRows,2);assert.equal(r.exactEdits,1);assert.equal(r.productionAuthority,false);
  assert.equal(r.retry,false);assert.equal(fp(observation),untouched);
});
test("schema pin ignores order only where metadata is unordered",()=>{
  const {packet,observation,pins}=fixture();
  observation.schema.reverse();observation.schema[0].constraints.reverse();
  assert.equal(verify(packet,observation,pins).exactEdits,1);
  observation.schema[0].columns.reverse();
  assert.throws(()=>verify(packet,observation,pins),/schema fingerprint/);
});
for(const [name,mutate,pattern] of [
  ["trigger",x=>x.observation.schema[1].user_triggers=[{test:true}],/trigger/],
  ["RLS",x=>x.observation.schema[1].relrowsecurity=true,/row-security/],
  ["index drift",x=>x.observation.schema[1].indexes[0].valid=false,/catalog index/],
  ["changed column default",x=>x.observation.schema[1].columns.at(-1).default="'test'",/schema fingerprint/],
  ["incomplete scan",x=>x.observation.complete=false,/Incomplete/],
  ["owner fork",x=>x.observation.owners[0].exactMatches=2,/Ambiguous/],
  ["owner alias drift",x=>x.observation.owners[0].aliases.push("new"),/aliases changed/],
  ["neighbor drift",x=>x.observation.rows[0].text="other",/bucket changed/],
  ["neighbor disappearance",x=>x.observation.rows.shift(),/bucket changed/],
  ["direction collision",x=>x.observation.rows[0].signature_hash="b".repeat(64),/Duplicate directional/],
  ["changed packet",x=>x.packet.edits[0].replacement.text="other",/packet fingerprint/],
  ["duplicate target",x=>{x.packet.edits.push(x.packet.edits[0]);x.pins.packetSha=fp(x.packet);},/duplicate target/],
  ["attempt to change tags even with new packet digest",x=>{x.packet.edits[0].replacement.diet_tags=["vegan"];x.pins.packetSha=fp(x.packet);},/Invalid replacement fields/],
  ["attempt to clear measured ratio",x=>{x.packet.edits[0].replacement.ratio="";x.pins.packetSha=fp(x.packet);},/Invalid replacement fields/],
  ["too-long ratio",x=>{x.packet.edits[0].replacement.ratio="x".repeat(161);x.pins.packetSha=fp(x.packet);},/column width/],
  ["wrong expected after image",x=>{x.packet.edits[0].afterSha="a".repeat(64);x.pins.packetSha=fp(x.packet);},/after-image/],
]){
  test("rejects "+name,()=>{const x=fixture();mutate(x);assert.throws(()=>verify(x.packet,x.observation,x.pins),pattern);});
}

for(const [name,patch,pattern] of [
  ["NUL in unbounded display text",{text:"bad\0text"},/PostgreSQL text/],
  ["lone Unicode surrogate",{text:"bad\uD800text"},/PostgreSQL text/],
  ["NUL in component note",{components:[{item:"sample",note:"bad\0note"}]},/component fields/],
  ["object-valued component note",{components:[{item:"sample",note:{}}]},/component fields/],
  ["array-valued component amount",{components:[{item:"sample",amount:[]}]},/component fields/],
  ["extra component property",{components:[{item:"sample",keyword:"unused"}]},/component fields/],
  ["object-valued method action",{method:{action:{}}},/method fields/],
  ["NUL in method action",{method:{action:"bad\0action"}},/method fields/],
  ["backwards method time",{method:{time_min:8,time_max:2}},/method fields/],
  ["string method time",{method:{time_min:"5"}},/method fields/],
]){
  test("rejects "+name+" even with matching packet and after-image digests",()=>{
    const {packet,observation,pins}=fixture(), e=packet.edits[0];
    Object.assign(e.replacement,patch);
    e.afterSha=fp({...observation.rows[1],...e.replacement});
    pins.packetSha=fp(packet);
    assert.throws(()=>verify(packet,observation,pins),pattern);
  });
}
test("allows Unicode supplementary characters, fractions and optional display fields",()=>{
  const {packet,observation,pins}=fixture(), e=packet.edits[0];
  Object.assign(e.replacement,{text:"Recipe 🥄",components:[{item:"sample",amount:"¼",unit:"cup",note:"mix first"}],
    method:{action:"mix",time_min:0,time_max:1,temperature:"room temperature"}});
  e.afterSha=fp({...observation.rows[1],...e.replacement});pins.packetSha=fp(packet);
  assert.equal(verify(packet,observation,pins).exactEdits,1);
});
test("rejects PostgreSQL-incompatible JSONB even outside the editable fields",()=>{
  const {packet,observation,pins}=fixture();
  observation.rows[0].diet_tags=["bad\0tag"];
  assert.throws(()=>verify(packet,observation,pins),/PostgreSQL JSONB/);
});
