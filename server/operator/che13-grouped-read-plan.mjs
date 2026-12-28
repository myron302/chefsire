import { TLSSocket, checkServerIdentity } from "node:tls";
import { groupedFingerprint as fp, plannedGroupedInsertIds, planGroupedRelease } from "./che13-grouped-release-plan.mjs";

const DIRECT = /^ep-[a-z0-9-]+(?:\.[a-z0-9-]+)+\.neon\.tech$/;
const TOKEN = /^[A-Za-z_][A-Za-z0-9_.-]{0,62}$/;
const NAME = /^[A-Za-z0-9_-]{1,63}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const ensure = (ok, msg) => { if (!ok) throw new Error(msg); };
const norm = val => val.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
const order = (a,b) => Buffer.compare(Buffer.from(a.id), Buffer.from(b.id));

/** Resolve an exact direct PostgreSQL transport and pin, never the app's connection string. */
export function groupedReadTarget(env, expectedTargetSha) {
  ensure(!env?.DATABASE_URL && DIGEST.test(expectedTargetSha ?? ""),
    "Expected a pinned read-only target with application DATABASE_URL unset");
  let u;
  try { u=new URL(env.CHE13_GROUPED_PREFLIGHT_DATABASE_URL); }
  catch { throw new Error("Missing dedicated grouped-preflight PostgreSQL URL"); }
  ensure(u.protocol==="postgresql:" && DIRECT.test(u.hostname) &&
    !u.hostname.split(".")[0].endsWith("-pooler") && (u.port==="" || u.port==="5432") &&
    !u.search && !u.hash && !/[?#]/.test(u.href),
  "Use the direct Neon host on port 5432 with no URL arguments");
  let role,password;
  try { role=decodeURIComponent(u.username);password=decodeURIComponent(u.password); }
  catch { throw new Error("Invalid dedicated connection credentials"); }
  const database=u.pathname.slice(1);
  ensure(TOKEN.test(role) && NAME.test(database) && password && !password.includes("\0"),
    "Invalid dedicated connection identity");
  const target={host:u.hostname,port:5432,database,role};
  ensure(fp(target)===expectedTargetSha,"Target pin does not match");
  return {target,connection:{host:target.host,port:target.port,database,user:role,password,
    ssl:{rejectUnauthorized:true,servername:target.host},connectionTimeoutMillis:5000,
    application_name:"chefsire-che13-grouped-read-plan"}};
}

export function assertGroupedReadSession(session,target) {
  ensure(session && session.db===target.database && session.role===target.role &&
    session.initial_role===target.role &&
    session.transaction_read_only==="on" && session.transaction_isolation==="repeatable read",
  "Database, session identity, or read-only isolation differs");
  // A read-only transaction is also required on a genuinely read-limited role.
  ensure(session.can_write===false && session.privileged_role===false,
    "Dedicated preflight role can mutate catalog data or has elevated role privileges");
}

function verifyTls(socket, host) {
  ensure(socket instanceof TLSSocket && !socket.destroyed && socket.encrypted===true &&
    socket.authorized===true && socket.servername===host,
  "Expected authenticated client TLS to the exact direct endpoint");
  const peer=socket.getPeerCertificate();
  ensure(peer && Object.keys(peer).length && !checkServerIdentity(host,peer),
    "Peer certificate does not match the direct endpoint");
}

async function verifyScope(client,target) {
  const {rows:[session]}=await client.query(`
    SELECT current_database() AS db,current_user::text AS role,session_user::text AS initial_role,
      current_setting('transaction_read_only') AS transaction_read_only,
      current_setting('transaction_isolation') AS transaction_isolation,
      EXISTS(SELECT FROM pg_catalog.pg_roles r WHERE
        (r.rolname=current_user OR pg_has_role(current_user,r.oid,'MEMBER')) AND
        (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)) AS privileged_role,
      EXISTS(SELECT FROM pg_catalog.pg_roles r WHERE
        (r.rolname=current_user OR pg_has_role(current_user,r.oid,'MEMBER')) AND
        (has_table_privilege(r.oid,'public.substitution_ingredients','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
         OR has_table_privilege(r.oid,'public.substitutions','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
         OR has_any_column_privilege(r.oid,'public.substitution_ingredients','INSERT,UPDATE')
         OR has_any_column_privilege(r.oid,'public.substitutions','INSERT,UPDATE'))) AS can_write`);
  assertGroupedReadSession(session,target);
  const {rows:tables}=await client.query(`
    SELECT c.relname AS name,c.relkind::text AS kind,c.relrowsecurity AS rls,c.relforcerowsecurity AS force_rls,
      EXISTS(SELECT FROM pg_catalog.pg_trigger z WHERE z.tgrelid=c.oid AND NOT z.tgisinternal) AS triggers,
      EXISTS(SELECT FROM pg_catalog.pg_rewrite z WHERE z.ev_class=c.oid) AS rules,
      EXISTS(SELECT FROM pg_catalog.pg_inherits z WHERE z.inhparent=c.oid OR z.inhrelid=c.oid) AS inheritance
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN ('substitution_ingredients','substitutions')`);
  ensure(tables.length===2 && tables.every(t=>t.kind==="r" && !t.rls && !t.force_rls &&
    !t.triggers && !t.rules && !t.inheritance),"Unsupported catalog table characteristics");
}

async function observe(client, packet, ids) {
  const target=new Set(packet.owners.map(o=>o.id));
  const {rows:roster}=await client.query("SELECT id,ingredient,aliases FROM public.substitution_ingredients LIMIT 50001");
  ensure(roster.length<=50000,"Bounded ingredient roster exceeded");
  const observed=new Map();
  for (const r of roster) {
    const label=norm(r.ingredient);
    observed.set(label,(observed.get(label)??0)+1);
  }
  const owners=roster.filter(r=>target.has(r.id)).sort(order)
    .map(r=>({...r,exactMatches:observed.get(norm(r.ingredient))??0}));
  const {rows}=await client.query(
    'SELECT to_jsonb(s) data FROM public.substitutions s WHERE ingredient_id=ANY($1::varchar[]) ORDER BY id COLLATE "C" LIMIT 18001',
    [[...target]]);
  ensure(rows.length<=18000,"Bounded row scope exceeded");
  const {rows:possible}=await client.query('SELECT id FROM public.substitutions WHERE id=ANY($1::varchar[]) ORDER BY id COLLATE "C"',[ids]);
  return {owners,rows:rows.map(r=>r.data),plannedIdRows:possible.map(r=>r.id)};
}

/** Read-only planning entrypoint. No fixture overrides, DML statements, apply mode or app integration. */
export async function planGroupedReadOnly(packet,pins,env) {
  const p=structuredClone(packet), e=structuredClone(pins);
  ensure(e && [e.targetSha,e.packetSha,e.observationSha].every(x=>typeof x==="string" && DIGEST.test(x)) &&
    e.packetSha===fp(p) && Array.isArray(p.owners) && p.owners.length>0 && p.owners.length<=250 &&
    p.owners.every(x=>typeof x?.id==="string" && /^[A-Za-z0-9_-]{1,96}$/.test(x.id)),
  "Expected independently pinned packet and before observation");
  const ids=plannedGroupedInsertIds(p);
  const c=groupedReadTarget(env,e.targetSha);
  const {Client}=(await import("pg")).default;
  const client=new Client(c.connection);
  let result,began=false;
  try {
    await client.connect();
    verifyTls(client.connection.stream,c.target.host);
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    began=true;
    await client.query("SET LOCAL statement_timeout='12s'; SET LOCAL lock_timeout='2s'; SET LOCAL search_path=pg_catalog; SET LOCAL TIME ZONE 'UTC'");
    await verifyScope(client,c.target);
    const observed=await observe(client,p,ids);
    const {receipt}=planGroupedRelease(p,observed,{packetSha:e.packetSha,observationSha:e.observationSha});
    result={version:"che13-grouped-read-only-v1",targetSha:e.targetSha,receipt,
      ownerCount:observed.owners.length,beforeRows:observed.rows.length,liveWrite:false,productionAuthority:false};
    return {...result,observationReceiptSha:fp(result)};
  } catch (cause) {
    // Connector failures may include credentials or target details; the caller
    // gets a fixed, non-sensitive error instead of forwarding driver diagnostics.
    if(cause instanceof Error && /^(Expected|Database|Dedicated|Unsupported|Bounded|Missing|Packet|Invalid before|Changed|Wrong|Colliding|Peer)/.test(cause.message) &&
      cause.constructor===Error && !Object.hasOwn(cause,"code")) {
      const controlled=[
        "Expected authenticated client TLS to the exact direct endpoint",
        "Peer certificate does not match the direct endpoint",
        "Database, session identity, or read-only isolation differs",
        "Dedicated preflight role can mutate catalog data or has elevated role privileges",
        "Unsupported catalog table characteristics","Bounded ingredient roster exceeded","Bounded row scope exceeded",
        "Packet or before-observation differs from its expected digest",
        "Invalid before-observation or insert ID already exists","Missing, stale, or ambiguous owner",
        "Changed or incomplete owner rows","Wrong, stale, repeated, or nonblank amount target",
        "Colliding insert or existing direction",
      ];
      if(controlled.includes(cause.message)) throw new Error(cause.message);
    }
    throw new Error("Grouped read-only database preflight failed; no mutation was attempted");
  } finally {
    try { if(began) await client.query("ROLLBACK").catch(()=>{}); }
    finally { await client.end().catch(()=>{}); }
  }
}
