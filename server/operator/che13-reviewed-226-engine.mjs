// No connector, CLI, credential loading, or authorization implementation.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
const H = x => createHash("sha256").update(x).digest("hex");
const canon = v => v===null||typeof v!=="object" ? JSON.stringify(v) : Array.isArray(v)
  ? "["+v.map(canon).join(",")+"]"
  : "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canon(v[k])).join(",")+"}";
const hash=v=>H(canon(v));
const ordered=a=>[...a].sort((x,y)=>x.id<y.id?-1:x.id>y.id?1:0);
const BEFORE="6797e1f11781488bde0947388a00e80c3a00165a32a3bed3bbdc610de4afcdc4";
const AFTER="204c1b5563f4df10a4df59da971636a024659b54ed63654171a1fc11cda0182c";
const PLAN="3855f8fcc771b5466fdd9e48900deb724f4e48dfff239000801548c5bbaaf1a8";
const MANIFEST="152026778b161aea63248c7933af7913a5b6c0b35464d0c225d63f8069561235";
const BUCKET_BEFORE="bbe2fde2b780f13b43cd440fbea13c28fd150ab3cdd535d1d65c3da3653349ab";
const BUCKET_AFTER="a5571cb9bd99e55450a551d215783452ba404fec5717adbf91198d56e3691b15";
const defs=[
"SELECT table_name,column_name,data_type,udt_name,is_nullable,column_default,ordinal_position FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('substitution_ingredients','substitutions') ORDER BY table_name,ordinal_position",
"SELECT c.relname AS table_name, t.contype AS kind, pg_get_constraintdef(t.oid) AS definition FROM pg_constraint t JOIN pg_class c ON c.oid=t.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('substitution_ingredients','substitutions') ORDER BY c.relname,t.contype,definition",
"SELECT event_object_table,trigger_name,event_manipulation,action_timing FROM information_schema.triggers WHERE trigger_schema='public' AND event_object_table IN ('substitution_ingredients','substitutions') ORDER BY event_object_table,trigger_name,event_manipulation",
"SELECT table_name,column_name,character_maximum_length,datetime_precision,collation_name FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('substitution_ingredients','substitutions') ORDER BY table_name,ordinal_position",
"SELECT tablename AS table_name,indexname AS name,indexdef AS definition FROM pg_indexes WHERE schemaname='public' AND tablename IN ('substitution_ingredients','substitutions') ORDER BY tablename,indexname"
];
async function verifyShape(client,expect) {
 const actual=[]; for(const q of defs)actual.push((await client.query(q)).rows);
 const fk=(await client.query("SELECT n.nspname AS schema,c.relname AS name FROM pg_catalog.pg_constraint a JOIN pg_catalog.pg_class c ON c.oid=a.confrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE a.conrelid='public.substitutions'::pg_catalog.regclass AND a.contype='f'")).rows;
 assert.deepEqual(fk,[{schema:'public',name:'substitution_ingredients'}],'foreign key must still target exact public roster');
 for(const x of actual[1])if(x.table_name==='substitutions'&&x.kind==='f')x.definition=x.definition.replace(/^FOREIGN KEY \(ingredient_id\) REFERENCES public\.substitution_ingredients\(id\) ON DELETE CASCADE$/,'FOREIGN KEY (ingredient_id) REFERENCES substitution_ingredients(id) ON DELETE CASCADE');
 assert.deepEqual(actual,expect.describe,'schema, constraints, indexes or trigger drift');
}
export function createExecutionEngine(options) {
  try { return createEngine(options); }
  catch { throw new Error("226 engine: configuration or exact scope pins rejected"); }
}
function createEngine({manifestBytes,preflight,before,ratios,schemaBytes,target,authorize,verifyApplied,verifyConnection}) {
  assert([authorize,verifyApplied,verifyConnection].every(v=>typeof v==="function"));
  assert(Buffer.isBuffer(schemaBytes) && H(schemaBytes)==="517d5002b3528b62da2c0e627b962093ca53317a48246dbe74b705ac108499e6");
  const schema=JSON.parse(schemaBytes);
  assert(target&&typeof target==="object");
  assert.deepEqual(Object.keys(target).sort(),["address","brokerOwner","database","host","identity","port","role"]);
  assert(typeof target.brokerOwner==="string"&&target.brokerOwner.length);
  const pin=Object.freeze(structuredClone(target));
  assert(typeof pin.host==="string" && typeof pin.database==="string" && typeof pin.role==="string");
  assert(Number.isInteger(pin.port)&&pin.port>0&&pin.port<65536&&pin.host.length&&pin.role.length&&pin.database.length);
  assert(typeof pin.address==="string"&&pin.address.length&&typeof pin.identity==="string"&&pin.identity.length);

  const {receiptSha,...proof}=preflight;
  assert.equal(H(manifestBytes),MANIFEST);
  assert.equal(receiptSha,PLAN);
  assert.equal(hash(proof),PLAN);
  assert.equal(proof.manifestSha,MANIFEST);
  assert.equal(proof.beforeSha,BEFORE);
  assert.equal(proof.afterSha,AFTER);
  assert.equal(proof.beforeBucketSetSha,BUCKET_BEFORE);
  assert.equal(proof.afterBucketSetSha,BUCKET_AFTER);
  assert.equal(hash(before),BEFORE);
  // Do not trust mutable caller inputs once the exact pin checks have passed.
  const b=structuredClone(before), p=structuredClone(ratios);
  const excluded=new Set(JSON.parse(manifestBytes).excludedRowIds);
  assert.equal(excluded.size,7);
  const targets=new Map(p.map(x=>[x.id,x.ratio]));
  assert.equal(p.length,226);assert.equal(targets.size,226);
  const touched=b.substitutions.filter(x=>targets.has(x.id));
  assert.equal(touched.length,226);
  assert(touched.every(x=>!excluded.has(x.id)&&x.ratio===""&&typeof targets.get(x.id)==="string"&&targets.get(x.id)!==""));
  const after={...b,substitutions:b.substitutions.map(x=>targets.has(x.id)?{...x,ratio:targets.get(x.id)}:x)};
  assert.equal(hash(after),AFTER);
  const buckets=s=>s.sourceIds.map(id=>hash({source:s.ingredients.find(x=>x.id===id),rows:s.substitutions.filter(x=>x.ingredient_id===id)}));
  const bb=buckets(b), ab=buckets(after);
  assert.equal(bb.length,139); assert.equal(bb.filter((x,i)=>x!==ab[i]).length,136);
  assert.equal(hash(bb),BUCKET_BEFORE);assert.equal(hash(ab),BUCKET_AFTER);
  async function identity(c,operation) {
    // Independent trusted wiring attests TLS host/peer, externally verified target identity,
    // and client ownership. SQL alone cannot verify the transport endpoint.
    if(await verifyConnection({client:c,target:pin,operation})!==true)throw Error("connection attestation");
    const {rows}=await c.query("SELECT current_database() db, current_user role, session_user login, host(inet_server_addr()) addr, inet_server_port() port, pg_backend_pid() pid");
    assert.equal(rows.length,1);
    const r=rows[0];
    assert.deepEqual([r.db,r.role,r.login,r.addr,r.port],[pin.database,pin.role,pin.role,pin.address,pin.port]);
    assert(Number.isInteger(r.pid));return r.pid;
  }
  async function guardWriter(c) {
    const {rows:[r]}=await c.query(`SELECT
      p.prosecdef definer,p.proconfig settings,p.prosrc body,
      pg_catalog.pg_get_userbyid(p.proowner) AS owner,
      EXISTS(SELECT 1 FROM pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_execute,
      has_function_privilege(current_user,p.oid,'EXECUTE') AS allowed_execute,
      has_table_privilege(current_user,'public.substitutions','UPDATE,INSERT,DELETE,TRUNCATE,TRIGGER,REFERENCES') bad_swaps,
      has_table_privilege(current_user,'public.substitution_ingredients','UPDATE,INSERT,DELETE,TRUNCATE,TRIGGER,REFERENCES') bad_roster,
      has_any_column_privilege(current_user,'public.substitution_ingredients','UPDATE') bad_roster_column,
      has_any_column_privilege(current_user,'public.substitution_ingredients','INSERT') bad_roster_insert,
      has_any_column_privilege(current_user,'public.substitutions','INSERT') bad_swap_insert,
      EXISTS(SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname IN ('public','che13_226_manual_lock') AND pg_has_role(current_user,n.nspowner,'USAGE')) bad_schema_owner,
      EXISTS(SELECT 1 FROM pg_catalog.pg_database d JOIN pg_catalog.pg_roles r ON r.oid=d.datdba WHERE d.datname=current_database() AND r.rolname=current_user) bad_database_owner,
      EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles r ON r.oid=m.member WHERE r.rolname=current_user) bad_membership,
      has_column_privilege(current_user,'public.substitutions','ratio','UPDATE') ratio_allowed,
      EXISTS(SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid='public.substitutions'::regclass AND a.attnum>0 AND NOT a.attisdropped AND a.attname<>'ratio' AND has_column_privilege(current_user,a.attrelid,a.attnum,'UPDATE')) bad_swap_column,
      EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=current_user AND (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb)) bad_role
      FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('che13_226_manual_lock.lock_catalog()')`);
    assert(r && r.definer && !r.public_execute && r.allowed_execute && r.ratio_allowed && !r.bad_swaps && !r.bad_roster && !r.bad_roster_column && !r.bad_swap_column && !r.bad_roster_insert && !r.bad_swap_insert && !r.bad_membership && !r.bad_schema_owner && !r.bad_database_owner && !r.bad_role);
    assert.equal(r.owner,pin.brokerOwner);assert.notEqual(r.owner,pin.role);
    assert.deepEqual(r.settings,["search_path=pg_catalog, pg_temp"]);
    assert.equal(r.body.replace(/\s+/g," ").trim(),"BEGIN LOCK TABLE public.substitution_ingredients, public.substitutions IN SHARE ROW EXCLUSIVE MODE; END");
  }
  async function guardTables(c) {
    await verifyShape(c,schema);
    const {rows}=await c.query(`SELECT relkind kind,relrowsecurity rls,relforcerowsecurity force,pg_catalog.pg_get_userbyid(relowner) owner,
      EXISTS(SELECT 1 FROM pg_catalog.pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) triggers,
      EXISTS(SELECT 1 FROM pg_catalog.pg_rewrite r WHERE r.ev_class=c.oid) rules,
      EXISTS(SELECT 1 FROM pg_catalog.pg_inherits a WHERE c.oid IN(a.inhrelid,a.inhparent)) inheritance,
      EXISTS(SELECT 1 FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=ANY(k.confkey) WHERE k.contype='f' AND k.confrelid=c.oid AND a.attname='ratio') ratio_fk
      FROM pg_catalog.pg_class c WHERE c.oid IN ('public.substitutions'::regclass,'public.substitution_ingredients'::regclass)`);
    assert.equal(rows.length,2);
    assert(rows.every(x=>x.kind==="r"&&x.owner===pin.brokerOwner&&!x.rls&&!x.force&&!x.triggers&&!x.rules&&!x.inheritance&&!x.ratio_fk));
  }
  async function snapshot(c) {
    const ingredients=(await c.query('SELECT id,ingredient,aliases FROM public.substitution_ingredients ORDER BY id COLLATE "C"')).rows;
    const r=(await c.query(`SELECT (to_jsonb(s)-'created_at') doc,s.created_at::text generated FROM public.substitutions s WHERE ingredient_id=ANY($1::text[]) ORDER BY id COLLATE "C"`,[b.sourceIds])).rows;
    return {state:{sourceIds:b.sourceIds,ingredients:ordered(ingredients),substitutions:ordered(r.map(x=>x.doc))},generated:r.map(x=>x.generated)};
  }
  const bound=(direction,operationId)=>Object.freeze({direction,operationId,target:pin,manifest:MANIFEST,preflight:PLAN,before:BEFORE,after:AFTER});
  async function run(client,{direction,operationId,authorization,appliedReceipt}) {
    let phase="start",pid;
    try {
      assert(["apply","inverse"].includes(direction) && /^[A-Za-z0-9_-]{16,100}$/.test(operationId ?? ""));
      const binding=bound(direction,operationId),apply=direction==="apply";
      // Trusted verifier must atomically claim this exact one-off request before SQL.
      assert(authorization!=null && await authorize({authorization,binding})===true);
      if(!apply) assert(appliedReceipt!=null && await verifyApplied({receipt:appliedReceipt,binding})===true);
      pid=await identity(client,direction);
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      phase="active";
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query("SET LOCAL statement_timeout = '45s'");
      await client.query("SET LOCAL idle_in_transaction_session_timeout = '15s'");
      await client.query("SET LOCAL search_path = pg_catalog");
      await guardWriter(client);
      await client.query("SELECT che13_226_manual_lock.lock_catalog()");
      const {rows:locks}=await client.query(`SELECT relation::regclass::text AS name FROM pg_catalog.pg_locks WHERE pid=pg_backend_pid() AND granted AND mode='ShareRowExclusiveLock' AND relation IN ('public.substitutions'::regclass,'public.substitution_ingredients'::regclass)`);
      assert.equal(new Set(locks.map(x=>x.name)).size,2);
      await guardWriter(client);
      await guardTables(client);
      // A separate READ COMMITTED statement after lock acquisition sees intervening commits.
      const prev=await snapshot(client);assert.equal(hash(prev.state),apply?BEFORE:AFTER);
      for(const row of touched) {
        const expected=apply?row:{...row,ratio:targets.get(row.id)}, value=apply?targets.get(row.id):"";
        const actual=await client.query("UPDATE public.substitutions AS s SET ratio=$1 WHERE s.id=$2 AND (to_jsonb(s)-'created_at')=$3::jsonb RETURNING (to_jsonb(s)-'created_at') doc",[value,row.id,JSON.stringify(expected)]);
        assert.deepEqual(actual.rows,[{doc:{...expected,ratio:value}}]);
      }
      const next=await snapshot(client);assert.equal(hash(next.state),apply?AFTER:BEFORE);assert.deepEqual(next.generated,prev.generated);
      phase="commit-sent";
      await client.query("COMMIT");
      return {status:"committed",pid};
    } catch(error) {
      if(phase==="commit-sent")return {status:"unknown-commit",pid}; // discard connection; never retry
      if(phase==="active")try { await client.query("ROLLBACK"); } catch { return {status:"connection-discard-required",pid}; }
      throw new Error("226 engine: execution refused");
    }
  }
  async function observe(fresh,oldPid) {
    let begun=false;
    try {
      assert(Number.isInteger(oldPid));assert.notEqual(await identity(fresh,"observe"),oldPid);
      await fresh.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");begun=true;
      await fresh.query("SET LOCAL statement_timeout = '45s'");
      await fresh.query("SET LOCAL search_path = pg_catalog");
      await guardTables(fresh);
      const d=hash((await snapshot(fresh)).state);
      // Is a state classification, not an authenticated applied receipt.
      return {status:d===AFTER?"exact-after":d===BEFORE?"exact-before":"different"};
    } catch { throw new Error("226 engine: independent observation refused"); }
    finally { if(begun) await fresh.query("ROLLBACK").catch(()=>{throw new Error("226 engine: observer connection discard required");}); }
  }
  return Object.freeze({run,observe});
}
