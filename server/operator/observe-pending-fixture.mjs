import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { createHash } from "node:crypto";
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const digest=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const equalKeys=(x, keys)=>x!==null&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).sort().join(",")===keys;
const imageLimit=8*1024*1024;
const fileLimit=(Math.ceil(imageLimit/3)*4)*2+4096;
const pinDir=info=>info.isDirectory()&&info.uid===process.getuid()&&(info.mode&0o7777)===0o700;
const fail=x=>{throw Error(x);};
const decode=x=>{
 if(typeof x!=="string"||!x.length||x.length>(fileLimit/2))fail("Invalid image encoding");
 const b=Buffer.from(x,"base64");
 if(!b.length||b.length>imageLimit||b.toString("base64")!==x)fail("Invalid image encoding");
 return b;
};
async function readPending(directory,id) {
 if(!isAbsolute(directory)||await realpath(directory)!==directory)fail("Expected exact private path");
 const expected=await lstat(directory);
 if(!pinDir(expected))fail("Expected private directory");
 const sameDir=info=>pinDir(info)&&info.ino===expected.ino&&info.dev===expected.dev;
 const dir=await open(directory,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 try {
  if(!sameDir(await dir.stat()))fail("Directory changed");
  const file=await open(join("/proc/self/fd",String(dir.fd),id+".pending.json"),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
   const a=await file.stat();
   if(!a.isFile()||a.uid!==process.getuid()||(a.mode&0o7777)!==0o600||a.nlink!==1||a.size<=0||a.size>fileLimit)
    fail("Pending marker must be a bounded private regular file");
   // Read a bounded number of bytes even if the file grows after stat.
   const b=Buffer.alloc(a.size+1);
   let n=0;
   while(n<b.length){const r=await file.read(b,n,b.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
   const z=await file.stat();
   const named=await lstat(join("/proc/self/fd",String(dir.fd),id+".pending.json"));
   if(named.ino!==a.ino||named.dev!==a.dev)fail("Pending marker replaced");
   if(n!==a.size||z.size!==a.size||z.mtimeMs!==a.mtimeMs||z.ctimeMs!==a.ctimeMs||z.nlink!==1||!sameDir(await lstat(directory)))
    fail("Pending marker or directory changed");
   return b.subarray(0,n);
  } finally {await file.close();}
 } finally {await dir.close();}
}
/** Fixture-only read-side evidence. Never authorizes publication, retry, rollback or a write. */
export async function observePendingFixture(directory,pins,observeReadOnly) {
 if(!equalKeys(pins,"id,pendingSha,schemaSha,scopeSha,targetSha")||typeof pins.id!=="string"||
  !/^[a-z0-9][a-z0-9-]{1,79}$/.test(pins.id)||!["pendingSha","schemaSha","scopeSha","targetSha"].every(k=>digest(pins[k]))||
  typeof observeReadOnly!=="function")fail("Invalid independent pins");
 const {id,pendingSha,schemaSha,scopeSha,targetSha}=pins;
 const result=(status,observedSha=null)=>({status,observedSha,retry:false,productionAuthority:false});
 let bytes;
 try {bytes=await readPending(directory,id);} catch(e) {
  if(e?.code==="ENOENT")return result("missing-pending");
  return result("invalid-pending");
 }
 if(sha(bytes)!==pendingSha)return result("invalid-pending");
 let before,after;
 try {
  const envelope=JSON.parse(bytes.toString("utf8"));
  if(!equalKeys(envelope,"images,receipt")||!equalKeys(envelope.images,"after,before")||
    !equalKeys(envelope.receipt,"afterSha,applyAuthority,beforeSha,id,scopeSha,status,targetSha"))fail("Unexpected envelope");
  const r=envelope.receipt;
  if(r.id!==id||r.status!=="pending"||r.applyAuthority!==false||r.targetSha!==targetSha||r.scopeSha!==scopeSha||
    !digest(r.beforeSha)||!digest(r.afterSha)||r.beforeSha===r.afterSha)fail("Wrong receipt scope");
  before=decode(envelope.images.before);after=decode(envelope.images.after);
  if(sha(before)!==r.beforeSha||sha(after)!==r.afterSha)fail("Row-image digest mismatch");
 } catch {return result("invalid-pending");}
 let current;
 try {current=await observeReadOnly();} catch {return result("unavailable");}
 if(!equalKeys(current,"image,schemaSha,scopeSha,targetSha")||!Buffer.isBuffer(current.image)||
    !current.image.length||current.image.length>imageLimit||current.targetSha!==targetSha||current.scopeSha!==scopeSha)
  return result("unavailable");
 if(current.schemaSha!==schemaSha)return result("schema-drift");
 const observedSha=sha(current.image);
 if(current.image.equals(before))return result("exact-before",observedSha);
 if(current.image.equals(after))return result("exact-after",observedSha);
 return result("row-drift",observedSha);
}
