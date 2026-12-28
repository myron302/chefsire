import { groupedFingerprint as fp, planGroupedRelease } from "./che13-grouped-release-plan.mjs";

const requireExact=(condition,message)=>{if(!condition)throw Error(message);};
const byId=(a,b)=>Buffer.compare(Buffer.from(a.id),Buffer.from(b.id));
const KEYS="afterSha,observationSha,packetSha";

/**
 * Offline exact-image inverse preview. A digest or preview does not authorize
 * row removal. There is deliberately no SQL, adapter or write path here.
 */
export function previewGroupedInverse(packet,before,recordedAfter,current,pins) {
  requireExact(pins && Object.keys(pins).sort().join(",")===KEYS &&
    typeof pins.afterSha==="string" && /^[a-f0-9]{64}$/.test(pins.afterSha),
    "Expected exact independent before and after pins");
  const {changes,receipt}=planGroupedRelease(packet,before,{
    packetSha:pins.packetSha,observationSha:pins.observationSha,
  });
  const expected=new Map(before.rows.map(row=>[row.id,row]));
  const inserted=changes.filter(x=>x.kind==="insert");
  const sortedIds=inserted.map(x=>x.after.id).sort();
  for(const x of changes) expected.set(x.after.id,x.after);
  for(const snap of [recordedAfter,current]) {
    requireExact(snap && Object.keys(snap).sort().join(",")==="owners,plannedIdRows,rows" &&
      Array.isArray(snap.rows) && snap.rows.length===expected.size &&
      Array.isArray(snap.owners) && snap.owners.length===before.owners.length &&
      Array.isArray(snap.plannedIdRows) && snap.plannedIdRows.length===sortedIds.length,
      "Incomplete or widened inverse observation");
  }
  requireExact(fp(recordedAfter)===pins.afterSha && fp(current)===pins.afterSha,
    "Recorded or current after-image drifted; do not restore");
  requireExact(fp(recordedAfter.owners)===fp(before.owners) &&
    fp(recordedAfter.plannedIdRows)===fp(sortedIds),"Owner or generated ID after-image drifted");
  const found=new Set(), insertedIds=new Set(sortedIds);
  const opsById=new Map();
  for(const actual of recordedAfter.rows) {
    requireExact(actual && expected.has(actual.id) && !found.has(actual.id),
      "Unexpected or repeated row in the after-image");
    found.add(actual.id);
    const predicted=expected.get(actual.id);
    if(insertedIds.has(actual.id)) {
      requireExact(typeof actual.created_at==="string" &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(actual.created_at),
      "Insert is missing its database-generated timestamp");
      requireExact(fp(actual)===fp({...predicted,created_at:actual.created_at}),"After-image is not the exact forward projection");
    } else requireExact(fp(actual)===fp(predicted),"After-image is not the exact forward projection");
    opsById.set(actual.id,actual);
  }
  const inverse=changes.slice().reverse().map(x=>{
    const row=opsById.get(x.after.id);
    const requiredRowSha=fp(row);
    return x.kind==="insert"
      ? {kind:"preview-remove-insert",id:row.id,ownerId:row.ingredient_id,requiredRowSha}
      : {kind:"preview-restore-enrichment",id:row.id,ownerId:row.ingredient_id,requiredRowSha,
        restore:{ratio:x.before.ratio,components:structuredClone(x.before.components)}};
  });
  const restored=structuredClone(current);
  const rows=new Map(restored.rows.map(row=>[row.id,row]));
  for(const x of inverse) {
    if(x.kind==="preview-remove-insert")rows.delete(x.id);
    else rows.set(x.id,{...rows.get(x.id),...x.restore});
  }
  restored.rows=[...rows.values()].sort(byId);
  restored.plannedIdRows=[];
  const wanted={...before,rows:[...before.rows].sort(byId)};
  requireExact(fp(restored)===fp(wanted),"Preview did not restore the exact before-image");
  return {previewOnly:true,writes:0,productionAuthority:false,changesSha:receipt.changesSha,
    restoredSha:fp(restored),inverse};
}
