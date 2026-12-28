import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { persistPendingReceipt } from "./durable-pending-receipt.mjs";
const images={before:Buffer.from("[{\"id\":\"fixture-row\",\"ratio\":\"\"}]"),after:Buffer.from("[{\"id\":\"fixture-row\",\"ratio\":\"1 fixture cup\"}]")};
const sha=b=>createHash("sha256").update(b).digest("hex");
const envelope=id=>({receipt:receipt(id),images:Object.fromEntries(Object.entries(images).map(([key,value])=>[key,value.toString("base64")]))});
const receipt=(id)=>({id,status:"pending",applyAuthority:false,targetSha:"a".repeat(64),
  scopeSha:"b".repeat(64),beforeSha:sha(images.before),afterSha:sha(images.after)});
const fixture=async fn=>{
 const d=await fs.mkdtemp(join(os.tmpdir(),"chef13-receipt."));
 try{await fn(d);}finally{await fs.rm(d,{recursive:true,force:true});}
};
test("exact pending document is private and a duplicate cannot replace it",()=>fixture(async d=>{
 const a=await persistPendingReceipt(d,receipt("fixture-one"),images);
 assert.equal(a.status,"pending");assert.equal(a.liveAttestation,false);
 const p=join(d,"fixture-one.pending.json");
 assert.equal((await fs.stat(p)).mode&0o777,0o600);
 await assert.rejects(persistPendingReceipt(d,{...receipt("fixture-one"),scopeSha:"f".repeat(64)},images),{code:"EEXIST"});
 assert.deepEqual(JSON.parse(await fs.readFile(p,"utf8")),envelope("fixture-one"));
 assert.deepEqual(await fs.readdir(d),["fixture-one.pending.json"]);
}));
test("a failure before file sync leaves no final receipt and refuses success",()=>fixture(async d=>{
 await assert.rejects(persistPendingReceipt(d,receipt("fixture-fail"),images,{beforeFileSync:()=>{throw Error("fixture file sync failure");}}),/file sync failure/);
 assert.deepEqual(await fs.readdir(d),[]);
}));
test("directory sync failure leaves a pending marker, forbids receipt reuse, and never attests a commit",()=>fixture(async d=>{
 await assert.rejects(persistPendingReceipt(d,receipt("fixture-maybe"),images,{beforeDirSync:()=>{throw Error("fixture directory sync failure");}}),/durability unconfirmed/);
 await assert.rejects(persistPendingReceipt(d,receipt("fixture-maybe"),images),{code:"EEXIST"});
 assert.deepEqual(JSON.parse(await fs.readFile(join(d,"fixture-maybe.pending.json"),"utf8")),envelope("fixture-maybe"));
}));
test("rejects authorization claims, unknown data, path traversal, and non-private directories",()=>fixture(async d=>{
 for(const r of [{...receipt("fixture-one"),applyAuthority:true},{...receipt("fixture-one"),password:"invalid"},{...receipt("../other")}])
  await assert.rejects(persistPendingReceipt(d,r,images),/Invalid pending/);
 await fs.chmod(d,0o755);
 await assert.rejects(persistPendingReceipt(d,receipt("fixture-one"),images),/private/);
}));
test("refuses a path replacement and does not create the receipt in the replacement",()=>fixture(async parent=>{
 const dir=join(parent,"initial"), relocated=join(parent,"relocated");
 await fs.mkdir(dir,0o700);
 await assert.rejects(persistPendingReceipt(dir,receipt("fixture-path"),images,{beforeFileSync:async()=>{
  await fs.rename(dir,relocated); await fs.mkdir(dir,0o700);
 }}),/directory changed/);
 assert.deepEqual(await fs.readdir(dir),[]);
 assert.deepEqual(await fs.readdir(relocated),[]);
}));

test("an image that differs from its pinned preimage is never persisted",()=>fixture(async d=>{
 await assert.rejects(persistPendingReceipt(d,receipt("fixture-digest"),{...images,before:Buffer.from("changed")}),/image digest differs/);
 assert.deepEqual(await fs.readdir(d),[]);
}));

test("a started write owns a stable copy of its validated input",()=>fixture(async d=>{
 const original=receipt("fixture-stable");
 const source={...original};
 const supplied={before:Buffer.from(images.before),after:Buffer.from(images.after)};
 const writing=persistPendingReceipt(d,source,supplied);
 source.id="fixture-next";
 source.scopeSha="f".repeat(64);
 supplied.after.fill(0);
 await writing;
 assert.deepEqual(await fs.readdir(d),["fixture-stable.pending.json"]);
 assert.deepEqual(JSON.parse(await fs.readFile(join(d,"fixture-stable.pending.json"),"utf8")),envelope("fixture-stable"));
}));
