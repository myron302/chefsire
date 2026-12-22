import { groupedFingerprint as fp } from "./che13-grouped-release-plan.mjs";

const MODE = "che13-exact-update-preflight-v1";
const MAX_OWNERS = 32, MAX_ROWS = 4096, MAX_EDITS = 250;
const allowed = new Set(["text", "context", "ratio", "components", "method"]);
const check = (condition, message) => { if (!condition) throw new Error(message); };
const shape = (o,keys) => !!o && Object.getPrototypeOf(o) === Object.prototype &&
  Object.keys(o).length === keys.length && keys.every(k=>Object.hasOwn(o,k));
const array = (v,limit) => Array.isArray(v) && v.length <= limit;
const id = s => typeof s === "string" && /^[A-Za-z0-9_-]{1,96}$/.test(s);
const digest = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const pgString = s => typeof s === "string" && !/[\u0000\uD800-\uDFFF]/u.test(s);
const text = (s,max) => pgString(s) && [...s].length <= max;
const plain = x => !!x && Object.getPrototypeOf(x) === Object.prototype;
const ownType = (o, validators) => plain(o) && Object.keys(o).every(k=>
  Object.hasOwn(validators,k) && validators[k](o[k]));
const amount = x => typeof x === "number" ? Number.isFinite(x) : text(x,160) && !!x.trim();
const duration = x => typeof x === "number" && Number.isFinite(x) && x >= 0;
const componentFields = {item:x=>text(x,160)&&!!x.trim(), amount, unit:x=>text(x,80), note:x=>text(x,1024)};
const methodFields = {action:x=>text(x,160), time_min:duration, time_max:duration, temperature:x=>text(x,160)};
function compatibleJson(value, depth=0){
  if(depth>32)return false;
  if(typeof value==="string")return pgString(value);
  if(typeof value==="number")return Number.isFinite(value);
  if(value===null||typeof value==="boolean")return true;
  if(Array.isArray(value))return Object.keys(value).length===value.length &&
    Object.keys(value).every((k,i)=>k===String(i)) && value.every(x=>compatibleJson(x,depth+1));
  return plain(value) && Object.entries(value).every(([k,x])=>pgString(k)&&compatibleJson(x,depth+1));
}
const cmp = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const ordered = (rows, key) => [...rows].sort((a,b)=>cmp(a[key],b[key]));
const unique = (rows,key) => new Set(rows.map(x=>x[key])).size === rows.length;
const normalized = s=>s.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu," ");
const same = (a,b)=>fp(a)===fp(b);
const canonicalFields = ["relname","relkind","relpersistence","relrowsecurity","relforcerowsecurity",
  "relispartition","inherits","policies","rewrite_rules","user_triggers","columns","constraints","indexes"];

export function exactUpdateSchemaFingerprint(rows) {
  check(array(rows,2) && rows.length===2 && unique(rows,"relname"), "Expected two catalog tables");
  for(const r of rows){
    check(shape(r,canonicalFields) && ["substitutions","substitution_ingredients"].includes(r.relname) &&
      r.relkind==="r" && r.relpersistence==="p" && r.relrowsecurity===false &&
      r.relforcerowsecurity===false && r.relispartition===false, "Unexpected table or row-security state");
    check([r.inherits,r.policies,r.rewrite_rules].every(x=>x==="0"||x===0) &&
      (r.user_triggers===null || Array.isArray(r.user_triggers)&&r.user_triggers.length===0),
      "Catalog inheritance, policy, trigger, or rewrite found");
    check(array(r.columns,128) && unique(r.columns,"name") && r.columns.every(x=>
      shape(x,["name","type","notnull","generated","identity","default"]) && id(x.name) &&
      text(x.type,100) && typeof x.notnull==="boolean" && text(x.generated,2) && text(x.identity,2) &&
      (x.default===null || text(x.default,1024))),"Unexpected column metadata");
    check(array(r.constraints,32) && unique(r.constraints,"def") && r.constraints.every(x=>
      shape(x,["type","def","validated","deferrable"]) && text(x.type,2) && text(x.def,1024) &&
      x.validated===true&&x.deferrable===false) &&
      r.constraints.some(x=>x.type==="p"&&x.def==="PRIMARY KEY (id)"),"Unexpected catalog constraint");
    check(array(r.indexes,64) && unique(r.indexes,"def") && r.indexes.every(x=>
      shape(x,["def","valid","ready","unique"]) && text(x.def,2048) &&
      x.valid===true&&x.ready===true&&typeof x.unique==="boolean"),"Unexpected catalog index");
    if(r.relname==="substitutions"){
      check(r.constraints.some(x=>x.type==="f"&&x.def==="FOREIGN KEY (ingredient_id) REFERENCES public.substitution_ingredients(id) ON DELETE CASCADE") &&
        r.indexes.some(x=>x.unique&&x.def.endsWith("USING btree (ingredient_id, signature_hash)")) &&
        [...allowed].every(k=>r.columns.some(x=>x.name===k&&x.generated===""&&x.identity==="")),
        "Expected exact owner and directional uniqueness constraints");
    }
  }
  return fp(ordered(rows,"relname").map(r=>({...r, inherits:0,policies:0,rewrite_rules:0,user_triggers:[],
    constraints:ordered(r.constraints,"def"),indexes:ordered(r.indexes,"def")})));
}

function validRow(row,columns){
  check(shape(row,columns.map(c=>c.name)) && id(row.id)&&id(row.ingredient_id) &&
    digest(row.signature_hash)&&text(row.signature,256)&&row.signature.trim(),"Unexpected full catalog row");
  for(const c of columns){
    if(row[c.name]===null){check(!c.notnull,"Unexpected SQL null");continue;}
    const width=c.type.match(/^character varying\((\d+)\)$/)?.[1];
    if(width)check(text(row[c.name],Number(width)),"Value exceeds observed column width or is not PostgreSQL-compatible");
    else if(c.type==="text"||c.type==="character varying")check(pgString(row[c.name]),"Invalid PostgreSQL text");
    if(c.type==="jsonb")check(compatibleJson(row[c.name]),"Invalid PostgreSQL JSONB content");
  }
}

export function preflightExactUpdates(packet, observation, pins) {
  check(shape(pins,["packetSha","schemaSha"])&&Object.values(pins).every(digest),"Exact independent pins required");
  check(shape(packet,["version","owners","edits"])&&packet.version===MODE&&
    array(packet.owners,MAX_OWNERS)&&packet.owners.length&&array(packet.edits,MAX_EDITS)&&packet.edits.length,
    "Unexpected update packet");
  check(fp(packet)===pins.packetSha,"Update packet fingerprint changed");
  check(shape(observation,["schema","owners","rows","complete"])&&observation.complete===true&&
    array(observation.owners,MAX_OWNERS)&&array(observation.rows,MAX_ROWS),"Incomplete catalog observation");
  check(exactUpdateSchemaFingerprint(observation.schema)===pins.schemaSha,"Catalog schema fingerprint changed");
  const columns=observation.schema.find(r=>r.relname==="substitutions").columns;
  const owners=new Map(), rows=new Map(), scopes=new Map();
  for(const a of observation.owners){
    check(shape(a,["id","ingredient","aliases","exactMatches"])&&id(a.id)&&text(a.ingredient,160)&&
      a.ingredient.trim()&&array(a.aliases,64)&&a.aliases.every(x=>text(x,160))&&a.exactMatches===1&&
      !owners.has(a.id),"Ambiguous catalog owner");
    owners.set(a.id,a);
  }
  for(const o of packet.owners){
    check(shape(o,["id","ingredient","aliases","beforeSha"])&&digest(o.beforeSha)&&owners.has(o.id)&&
      !scopes.has(o.id),"Invalid or duplicate scoped owner");
    const actual=owners.get(o.id);
    check(actual.ingredient===o.ingredient&&same(actual.aliases,o.aliases),"Owner identity or aliases changed");
    check(![...scopes.values()].some(x=>normalized(x.ingredient)===normalized(o.ingredient)),"Duplicate scoped name");
    scopes.set(o.id,{...o,rows:[]});
  }
  check(scopes.size===owners.size,"Extra observed owner");
  const directions=new Set();
  for(const r of observation.rows){
    validRow(r,columns);
    check(scopes.has(r.ingredient_id)&&!rows.has(r.id),"Duplicate row or wrong bucket");
    const scopedDirection=r.ingredient_id+":"+r.signature_hash;
    check(!directions.has(scopedDirection),"Duplicate directional signature");
    directions.add(scopedDirection);
    scopes.get(r.ingredient_id).rows.push(r);
    rows.set(r.id,r);
  }
  for(const o of scopes.values()){
    check(o.rows.length&&fp(ordered(o.rows,"id"))===o.beforeSha,"Full owner bucket changed");
  }
  const edits=new Map(), touchedOwners=new Set();
  for(const e of packet.edits){
    check(shape(e,["rowId","ownerId","beforeSha","afterSha","replacement"])&&digest(e.beforeSha)&&digest(e.afterSha)&&
      rows.has(e.rowId)&&!edits.has(e.rowId)&&scopes.has(e.ownerId),"Unexpected or duplicate target");
    const old=rows.get(e.rowId);
    check(old.ingredient_id===e.ownerId&&fp(old)===e.beforeSha&&old.ratio==="","Target row no longer exact and unmeasured");
    const patch=e.replacement;
    check(!!patch&&Object.getPrototypeOf(patch)===Object.prototype&&Object.keys(patch).length>0&&
      Object.keys(patch).every(k=>allowed.has(k)&&!same(old[k],patch[k]))&&typeof patch.ratio==="string"&&
      patch.ratio.trim(),"Invalid replacement fields");
    if(Object.hasOwn(patch,"components"))check(array(patch.components,12)&&patch.components.every(x=>
      ownType(x,componentFields)&&Object.hasOwn(x,"item")),"Invalid component fields");
    if(Object.hasOwn(patch,"method")){
      const m=patch.method;
      check(ownType(m,methodFields)&&
        (!Object.hasOwn(m,"time_min")||!Object.hasOwn(m,"time_max")||m.time_min<=m.time_max),
        "Invalid method fields");
    }
    for(const key of ["text","context"])if(Object.hasOwn(patch,key))check(pgString(patch[key]),"Invalid PostgreSQL text");
    const projected={...old,...patch};
    validRow(projected,columns);
    check(fp(projected)===e.afterSha,"Expected exact after-image differs");
    edits.set(e.rowId,projected);
    touchedOwners.add(e.ownerId);
  }
  check(touchedOwners.size===scopes.size,"Observed owner outside exact update scope");
  const before=ordered([...rows.values()],"id");
  const after=before.map(r=>edits.get(r.id)??r);
  return { checkedOwners:scopes.size, checkedRows:before.length, exactEdits:edits.size,
    beforeSha:fp(before),afterSha:fp(after), productionAuthority:false,retry:false };
}
