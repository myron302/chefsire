import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, symlink, link, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { persistPendingReceipt } from "./durable-pending-receipt.mjs";
import { observePendingFixture } from "./observe-pending-fixture.mjs";
const sha=b=>createHash("sha256").update(b).digest("hex");
const before=Buffer.from('{"created_at":"2026-01-01T00:00:00.123456Z","ratio":null}');
const after=Buffer.from('{"created_at":"2026-01-01T00:00:00.123456Z","ratio":"1 cup"}');
const targetSha=sha("synthetic-local"),schemaSha=sha("synthetic-schema"),scopeSha=sha("synthetic-scope");
const id="receipt-fixture", marker=id+".pending.json";
const r={id,status:"pending",applyAuthority:false,targetSha,scopeSha,beforeSha:sha(before),afterSha:sha(after)};
async function fixture(t) {
 const dir=await mkdtemp(join(tmpdir(),"chef13-observe-"));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const {pendingSha}=await persistPendingReceipt(dir,r,{before,after});
 const pins={pendingSha,id,targetSha,scopeSha,schemaSha};
 const obs=(image,more={})=>({image,targetSha,scopeSha,schemaSha,...more});
 return {dir,pins,obs,observer:(image,more)=>observePendingFixture(dir,pins,()=>obs(image,more))};
}
test("new reader compares independently pinned complete before and after",async t=>{
 const {observer}=await fixture(t);
 for(const [i,s] of [[before,"exact-before"],[after,"exact-after"]]){
  assert.deepEqual(await observer(i),{status:s,observedSha:sha(i),retry:false,productionAuthority:false});
 }
});
test("mixed rows and changed timestamp precision are drift",async t=>{
 const {observer}=await fixture(t);
 for(const i of [Buffer.from('{"ratio":"1 cup"}'),Buffer.from(after.toString().replace("123456","123000"))])
  assert.equal((await observer(i)).status,"row-drift");
});
test("schema drift before matching any image; wrong observation scope unavailable",async t=>{
 const {observer}=await fixture(t);
 assert.equal((await observer(after,{schemaSha:sha("drift")})).status,"schema-drift");
 assert.equal((await observer(after,{targetSha:sha("wrong-target")})).status,"unavailable");
 assert.equal((await observer(after,{scopeSha:sha("wrong-scope")})).status,"unavailable");
});
test("transport refusal or bad observation stays unavailable",async t=>{
 const {dir,pins}=await fixture(t);
 for(const observer of [()=>{throw Error("synthetic transport fail");},()=>({}),()=>null])
  assert.equal((await observePendingFixture(dir,pins,observer)).status,"unavailable");
});
test("hash mismatch or impossible status never touches database callback",async t=>{
 const {dir,pins}=await fixture(t);
 const filename=join(dir,marker);
 const x=JSON.parse(await readFile(filename,"utf8"));x.receipt.status="applied";
 const bytes=JSON.stringify(x); await writeFile(filename,bytes);
 for(const p of [pins,{...pins,pendingSha:sha(bytes)}]){
  let called=false;
  assert.equal((await observePendingFixture(dir,p,()=>{called=true;})).status,"invalid-pending");
  assert.equal(called,false);
 }
});
test("unsafe file mode, alternate hardlink and symlink are invalid",async t=>{
 const {dir,pins,observer}=await fixture(t), filename=join(dir,marker);
 await chmod(filename,0o644); assert.equal((await observer(after)).status,"invalid-pending");
 await chmod(filename,0o600); const alias=join(dir,"alias");await link(filename,alias);
 assert.equal((await observer(after)).status,"invalid-pending");
 await rm(filename);await symlink(alias,filename);
 assert.equal((await observePendingFixture(dir,pins,()=>assert.fail())).status,"invalid-pending");
});
test("missing marker is distinct and no callback runs",async t=>{
 const {dir,observer}=await fixture(t);await rm(join(dir,marker));
 assert.equal((await observer(after)).status,"missing-pending");
});
