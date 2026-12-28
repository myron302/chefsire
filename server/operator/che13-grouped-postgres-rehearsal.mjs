import { groupedFingerprint as fp, plannedGroupedInsertIds, planGroupedRelease } from "./che13-grouped-release-plan.mjs";

import { createHash } from "node:crypto";
import { persistPendingReceipt } from "./durable-pending-receipt.mjs";
import { previewGroupedInverse } from "./che13-grouped-inverse-plan.mjs";
import { observePendingFixture } from "./observe-pending-fixture.mjs";

const shaBytes=bytes=>createHash("sha256").update(bytes).digest("hex");
const exactImage=snap=>Buffer.from(JSON.stringify(snap));

const EXACT = "postgresql://che13_grouped_guard_ci:fixture-only@127.0.0.1:15624/chefsire_che13_grouped_guard_ci";
const MARKER = "che13-grouped-guard-postgres-disposable-v1";
const check=(ok,m)=>{if(!ok)throw Error(m);};
const norm=s=>s.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu," ");
const byId=(a,b)=>Buffer.compare(Buffer.from(a.id),Buffer.from(b.id));

/** No alternative host, port, db, role, password or URL options are accepted. */
export function exactGroupedFixtureConfig(env) {
  check(env?.CHE13_GROUPED_POSTGRES_FIXTURE === EXACT && !env.DATABASE_URL,
    "Use only the exact disposable CHE-13 PostgreSQL fixture; unset DATABASE_URL");
  return { host:"127.0.0.1",port:15624,database:"chefsire_che13_grouped_guard_ci",
    user:"che13_grouped_guard_ci",password:"fixture-only",ssl:false,connectionTimeoutMillis:4000 };
}

async function verifyFixture(client) {
  const {rows:[s]}=await client.query(
    "SELECT current_database() AS db, session_user::text AS login, current_user::text AS role");
  check(s?.db==="chefsire_che13_grouped_guard_ci" && s.role==="che13_grouped_guard_ci" && s.login===s.role,
    "Unexpected disposable database or roles");
  const {rows:m}=await client.query("SELECT token FROM public.che13_grouped_fixture_marker");
  check(m.length===1 && m[0].token===MARKER,"Missing exact disposable fixture marker");
  const {rows:t}=await client.query(`
    SELECT c.relname, c.relkind::text AS kind, c.relrowsecurity AS rls, c.relforcerowsecurity AS force_rls,
      EXISTS(SELECT FROM pg_catalog.pg_trigger z WHERE z.tgrelid=c.oid AND NOT z.tgisinternal) AS triggers,
      EXISTS(SELECT FROM pg_catalog.pg_rewrite z WHERE z.ev_class=c.oid) AS rules,
      EXISTS(SELECT FROM pg_catalog.pg_inherits z WHERE z.inhparent=c.oid OR z.inhrelid=c.oid) AS inheritance
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN ('substitution_ingredients','substitutions')`);
  check(t.length===2 && t.every(x=>x.kind==="r" && !x.rls && !x.force_rls &&
    !x.triggers && !x.rules && !x.inheritance),"Unexpected fixture relation characteristics");
}

async function snapshot(client, packet, ids) {
  const target=new Set(packet.owners.map(o=>o.id));
  const {rows:roster}=await client.query("SELECT id,ingredient,aliases FROM public.substitution_ingredients LIMIT 50001");
  check(roster.length<=50000,"Fixture roster exceeds review bound");
  const counts=new Map();
  for (const o of roster) counts.set(norm(o.ingredient),(counts.get(norm(o.ingredient))??0)+1);
  const owners=roster.filter(o=>target.has(o.id)).sort(byId)
    .map(o=>({...o,exactMatches:counts.get(norm(o.ingredient))}));
  const {rows:r}=await client.query(
    'SELECT to_jsonb(s) data FROM public.substitutions s WHERE ingredient_id=ANY($1::varchar[]) ORDER BY id COLLATE "C" LIMIT 18001',
    [[...target]]);
  check(r.length<=18000,"Fixture row scope exceeds review bound");
  const {rows:insertIds}=await client.query('SELECT id FROM public.substitutions WHERE id=ANY($1::varchar[]) ORDER BY id COLLATE "C"',[ids]);
  return {owners,rows:r.map(r=>r.data),plannedIdRows:insertIds.map(x=>x.id)};
}

async function connect(env) {
  const spec=exactGroupedFixtureConfig(env);
  const {Client}=(await import("pg")).default;
  const c=new Client(spec);
  try { await c.connect(); return c; }
  catch (e) { await c.end().catch(()=>{}); throw e; }
}

function pinInputs(packet,pins) {
  const p=structuredClone(packet), b=structuredClone(pins);
  check(Array.isArray(p?.owners) && p.owners.length>0 && p.owners.length<=250 &&
    p.owners.every(o=>typeof o?.id==="string" && /^[A-Za-z0-9_-]{1,96}$/.test(o.id)) &&
    b?.packetSha===fp(p),"Expected bounded packet with exact digest");
  return {p,b,ids:plannedGroupedInsertIds(p)};
}

/** Query the dedicated fixture in an explicitly read-only transaction. */
export async function readGroupedPostgresFixture(packet, env) {
  const {p,ids}=pinInputs(packet,{packetSha:fp(packet)});
  const c=await connect(env);
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await c.query("SET LOCAL statement_timeout='8s'; SET LOCAL search_path=pg_catalog; SET LOCAL TIME ZONE 'UTC'");
    await verifyFixture(c);
    return await snapshot(c,p,ids);
  } finally { try { await c.query("ROLLBACK"); } finally { await c.end(); } }
}

/** Rollback-only entry point on the isolated fixture. */
export async function rehearseGroupedPostgresFixture(packet,pins,env,receiptDirectory) {
  return runDisposableGroupedTransaction(packet,pins,env,receiptDirectory,false);
}

/** CI fixture only. Withhold the result of COMMIT and recover by a separate read; never replay. */
export async function exerciseGroupedFixtureCommitRecovery(packet,pins,env,receiptDirectory) {
  check(typeof receiptDirectory==="string","A private pending receipt directory is required for the fixture commit");
  return runDisposableGroupedTransaction(packet,pins,env,receiptDirectory,true);
}

async function runDisposableGroupedTransaction(packet,pins,env,receiptDirectory,commitFixture) {
  const {p,b,ids}=pinInputs(packet,pins);
  const c=await connect(env);
  let before, projected, pendingPins, after, commitAttempted=false;
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    await c.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='8s'; SET LOCAL search_path=pg_catalog; SET LOCAL TIME ZONE 'UTC'");
    await c.query("LOCK TABLE public.che13_grouped_fixture_marker, public.substitution_ingredients, public.substitutions IN SHARE ROW EXCLUSIVE MODE");
    await verifyFixture(c);
    before=await snapshot(c,p,ids);
    projected=planGroupedRelease(p,before,b);
    for (const x of projected.changes) {
      const a=x.after;
      const q=x.kind==="enrich"
        ? await c.query("UPDATE public.substitutions SET ratio=$3,components=$4::jsonb " +
          "WHERE id=$1 AND ingredient_id=$2 AND ratio='' RETURNING id",[a.id,a.ingredient_id,a.ratio,JSON.stringify(a.components)])
        : await c.query(`INSERT INTO public.substitutions
            (id,ingredient_id,text,signature,signature_hash,ratio,context,components,method,diet_tags,allergen_flags,variants,provenance)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb) RETURNING id`,
          [a.id,a.ingredient_id,a.text,a.signature,a.signature_hash,a.ratio,a.context,
            ...[a.components,a.method,a.diet_tags,a.allergen_flags,a.variants,a.provenance].map(v=>JSON.stringify(v))]);
      check(q.rowCount===1 && q.rows[0]?.id===a.id,"Fixture mutation did not return the exact planned ID");
    }
    after=await snapshot(c,p,ids);
    const expected=new Map(before.rows.map(r=>[r.id,r])), fresh=new Set(ids);
    for(const x of projected.changes) expected.set(x.after.id,x.after);
    const observed=after.rows.map(r=>{
      if(!fresh.has(r.id))return r;
      const copy={...r};
      check(typeof copy.created_at==="string","No database-generated creation timestamp");
      delete copy.created_at;
      return copy;
    });
    check(fp(observed)===fp([...expected.values()].sort(byId)) &&
      fp(after.owners)===fp(before.owners) && fp(after.plannedIdRows)===fp([...ids].sort()),
    "Full fixture after-image differs from exact projection");
    if (receiptDirectory !== undefined) {
      // Preserve the actual checked fixture rows, including generated timestamps.
      const images={before:exactImage(before),after:exactImage(after)};
      const id="grouped-fixture-"+b.packetSha.slice(0,40);
      const targetSha=fp({fixture:MARKER,connection:EXACT});
      const scopeSha=fp({packet:b.packetSha,projection:projected.receipt.changesSha});
      const {pendingSha}=await persistPendingReceipt(receiptDirectory,{
        id,status:"pending",applyAuthority:false,targetSha,scopeSha,
        beforeSha:shaBytes(images.before),afterSha:shaBytes(images.after)
      },images);
      pendingPins={id,pendingSha,targetSha,scopeSha,schemaSha:fp({fixtureContract:MARKER})};
    }
    if(commitFixture) {
      check(pendingPins,"Fixture commit requires a durable pending receipt");
      commitAttempted=true;
      // Intentionally ignore success and failure alike. This simulates an absent
      // acknowledgement at the caller, not a forced network outage.
      try { await c.query("COMMIT"); } catch { /* Resolve only by independent observation. */ }
    }
  } finally {
    try { if(!commitAttempted)await c.query("ROLLBACK"); }
    finally {
      if(commitAttempted)await c.end().catch(()=>{});
      else await c.end();
    }
  }
  if(commitAttempted) {
    let current;
    const observation=await observePendingFixture(receiptDirectory,pendingPins,async()=>{
      current=await readGroupedPostgresFixture(p,env);
      return {image:exactImage(current),targetSha:pendingPins.targetSha,
        scopeSha:pendingPins.scopeSha,schemaSha:pendingPins.schemaSha};
    });
    const inverse=observation.status==="exact-after"
      ? previewGroupedInverse(p,before,after,current,{...b,afterSha:fp(after)})
      : null;
    return {fixtureOnly:true,productionAuthority:false,attemptedFixtureCommits:1,
      acknowledgement:"withheld",observation,retry:false,
      checkedOfflineInverse:inverse?.restoredSha===fp(before)};
  }
  const restored=await readGroupedPostgresFixture(p,env);
  check(fp(restored)===fp(before),"A separate read did not confirm exact fixture restoration");
  let pendingObservation;
  if(pendingPins) {
    pendingObservation=await observePendingFixture(receiptDirectory,pendingPins,async()=>({
      image:exactImage(restored),targetSha:pendingPins.targetSha,scopeSha:pendingPins.scopeSha,schemaSha:pendingPins.schemaSha
    }));
    check(pendingObservation.status==="exact-before","Pending fixture receipt did not confirm the independent before-image");
  }
  return { ...projected.receipt,...(pendingPins?{pendingPins,pendingObservation}:{}),checkedExactPostimage:true,checkedExactRollback:true,
    fixtureOnly:true,commits:0 };
}
