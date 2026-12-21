import { createHash } from "node:crypto";

const VERSION = "che13-grouped-release-plan-v1";
const LIMIT = 250;
const ROW = ["id", "ingredient_id", "text", "signature", "signature_hash",
  "ratio", "context", "components", "method", "diet_tags", "allergen_flags",
  "variants", "provenance", "created_at"];
const check = (ok, message) => { if (!ok) throw Error(message); };
const object = x => x !== null && typeof x === "object" && Object.getPrototypeOf(x) === Object.prototype;
const list = (x, max) => Array.isArray(x) && x.length <= max;
const exact = (x, ...keys) => object(x) && Object.keys(x).length === keys.length &&
  keys.every(k => Object.hasOwn(x, k));
const str = (x, max) => typeof x === "string" && !x.includes("\0") && [...x].length <= max;
const nonempty = (x, max) => str(x, max) && !!x.trim();
const digest = x => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
const id = x => typeof x === "string" && /^[A-Za-z0-9_-]{1,96}$/.test(x);
const sha = x => createHash("sha256").update(x).digest("hex");
const norm = x => x.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
const compareId = (a,b) => Buffer.compare(Buffer.from(a.id), Buffer.from(b.id));

function canonical(x, depth = 0) {
  check(depth <= 32, "JSON nesting limit exceeded");
  if (Array.isArray(x)) {
    check(Object.keys(x).length === x.length &&
      Object.keys(x).every((k, i) => k === String(i)), "Sparse or extended JSON array");
    return "[" + x.map(v => canonical(v, depth+1)).join(",") + "]";
  }
  if (object(x)) return "{" + Object.keys(x).sort().map(k =>
    JSON.stringify(k) + ":" + canonical(x[k], depth+1)).join(",") + "}";
  check(x === null || typeof x === "boolean" || typeof x === "string" ||
    typeof x === "number" && Number.isFinite(x), "Expected a JSON value");
  return JSON.stringify(x);
}

export const groupedFingerprint = value => sha(canonical(value));

function stableInsertId(ownerId, key) {
  const h = sha(VERSION + "\0" + ownerId + "\0" + key);
  // UUIDv8 layout; the digest binds the stable identity, not authorisation.
  return h.slice(0,8)+"-"+h.slice(8,12)+"-8"+h.slice(13,16)+"-8"+h.slice(17,20)+"-"+h.slice(20,32);
}

export function plannedGroupedInsertIds(packet) {
  check(list(packet?.changes,LIMIT) && packet.changes.length,"Invalid bounded insert scope");
  return packet.changes.filter(c=>c?.kind==="insert").map(c=>{
    check(id(c.ownerId) && digest(c.key),"Invalid insert identity");
    return stableInsertId(c.ownerId,c.key);
  });
}

function partsOk(parts) {
  return list(parts, 24) && parts.every(p => object(p) && nonempty(p.item, 256) &&
    Object.keys(p).every(k => ["item","amount","unit","note"].includes(k)) &&
    (!Object.hasOwn(p,"amount") || nonempty(p.amount, 120) ||
      typeof p.amount === "number" && Number.isFinite(p.amount) && p.amount >= 0) &&
    (!Object.hasOwn(p,"unit") || str(p.unit, 80)) && (!Object.hasOwn(p,"note") || str(p.note, 640)));
}

/** Convert one bounded, exact before-observation into an offline plan. No I/O, credentials, SQL, or authority. */
export function planGroupedRelease(packet, observation, pins) {
  check(exact(packet,"version","owners","changes") && packet.version === VERSION &&
    list(packet.owners,LIMIT) && packet.owners.length && list(packet.changes,LIMIT) && packet.changes.length,
  "Invalid grouped packet");
  check(exact(pins,"packetSha","observationSha") && digest(pins.packetSha) && digest(pins.observationSha) &&
    groupedFingerprint(packet) === pins.packetSha && groupedFingerprint(observation) === pins.observationSha,
  "Packet or before-observation differs from its expected digest");
  check(exact(observation,"owners","rows","plannedIdRows") && list(observation.owners,LIMIT) &&
    list(observation.rows,18000) && list(observation.plannedIdRows,LIMIT) &&
    observation.plannedIdRows.length === 0, "Invalid before-observation or insert ID already exists");
  const spec = new Map(), seenNames = new Set(), live = new Map(), seenRows = new Map();
  const buckets = new Map(), blocked = new Map();
  for (const o of packet.owners) {
    check(exact(o,"id","ingredient","aliases","beforeBucketSha") && id(o.id) &&
      nonempty(o.ingredient,160) && list(o.aliases,120) && o.aliases.every(x=>nonempty(x,160)) &&
      digest(o.beforeBucketSha) && !spec.has(o.id) && !seenNames.has(norm(o.ingredient)),
    "Duplicate or invalid claimed owner");
    spec.set(o.id,o); seenNames.add(norm(o.ingredient)); buckets.set(o.id,[]);
  }
  for (const o of observation.owners) {
    check(exact(o,"id","ingredient","aliases","exactMatches") && o.exactMatches === 1 &&
      spec.has(o.id) && !live.has(o.id) && o.ingredient === spec.get(o.id).ingredient &&
      canonical(o.aliases) === canonical(spec.get(o.id).aliases), "Missing, stale, or ambiguous owner");
    live.set(o.id,o);
  }
  check(live.size === spec.size,"Incomplete owner observation");
  for (const row of observation.rows) {
    check(exact(row,...ROW) && id(row.id) && spec.has(row.ingredient_id) && !seenRows.has(row.id) &&
      nonempty(row.text,8192) && nonempty(row.signature,256) && digest(row.signature_hash) &&
      str(row.created_at,80), "Bad or repeated baseline row");
    const k = row.ingredient_id;
    if (!blocked.has(k)) blocked.set(k,{ signatures:new Set(), directions:new Set() });
    const b=blocked.get(k);
    check(!b.signatures.has(row.signature_hash),"Repeated baseline signature");
    b.signatures.add(row.signature_hash);
    b.directions.add(norm(row.text));
    buckets.get(k).push(row);
    seenRows.set(row.id,row);
  }
  for (const [key, rows] of buckets) {
    rows.sort(compareId);
    check(groupedFingerprint(rows) === spec.get(key).beforeBucketSha,"Changed or incomplete owner rows");
    if (!blocked.has(key)) blocked.set(key,{ signatures:new Set(), directions:new Set() });
  }

  const keys=new Set(), targets=new Set(), touchedOwners=new Set(), changes=[];
  for (const entry of packet.changes) {
    const fields = ["kind","key","ownerId","ratio","components"];
    check(entry?.kind === "enrich"
      ? exact(entry,...fields,"rowId","beforeRowSha")
      : entry?.kind === "insert" && exact(entry,...fields,"text","context"),"Unsupported mutation");
    check(digest(entry.key) && !keys.has(entry.key) && live.has(entry.ownerId) &&
      nonempty(entry.ratio,160) && (entry.kind === "enrich" && entry.components === null ||
        partsOk(entry.components) && entry.components.length > 0), "Bad or repeated operation");
    keys.add(entry.key); touchedOwners.add(entry.ownerId);
    if (entry.kind === "enrich") {
      const before=seenRows.get(entry.rowId);
      check(before?.ingredient_id === entry.ownerId && before.ratio === "" &&
        groupedFingerprint(before) === entry.beforeRowSha && !targets.has(before.id),
      "Wrong, stale, repeated, or nonblank amount target");
      targets.add(before.id);
      changes.push({kind:entry.kind,before:structuredClone(before),
        after:{...structuredClone(before),ratio:entry.ratio,
          components:structuredClone(entry.components ?? before.components)}});
    } else {
      check(nonempty(entry.text,256) && str(entry.context,80), "Invalid insert direction");
      const iid=stableInsertId(entry.ownerId,entry.key), b=blocked.get(entry.ownerId);
      const sig=norm(spec.get(entry.ownerId).ingredient)+" => "+norm(entry.text)+" | context:"+norm(entry.context);
      const h=sha(sig);
      check(str(sig,256) && !seenRows.has(iid) && !targets.has(iid) &&
        !b.signatures.has(h) && !b.directions.has(norm(entry.text)), "Colliding insert or existing direction");
      targets.add(iid);b.signatures.add(h);b.directions.add(norm(entry.text));
      changes.push({kind:entry.kind,before:null,after:{id:iid,ingredient_id:entry.ownerId,text:entry.text,
        signature:sig,signature_hash:h,ratio:entry.ratio,context:entry.context,
        components:structuredClone(entry.components),method:{},diet_tags:[],allergen_flags:[],
        provenance:[{source:"ChefSire reviewed directional substitution"}],variants:[]}});
    }
  }
  check(touchedOwners.size===spec.size,"Unused owner in packet");
  const receipt={version:VERSION,...pins,changesSha:groupedFingerprint(changes),
    inserted:changes.filter(x=>x.kind==="insert").length,enriched:changes.filter(x=>x.kind==="enrich").length,
    writes:0,productionAuthority:false};
  return {receipt:{...receipt,receiptSha:groupedFingerprint(receipt)},changes};
}
