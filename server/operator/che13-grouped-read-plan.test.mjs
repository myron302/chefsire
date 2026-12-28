import test from "node:test";
import assert from "node:assert/strict";
import { groupedFingerprint as fp } from "./che13-grouped-release-plan.mjs";
import { groupedReadTarget, assertGroupedReadSession, planGroupedReadOnly } from "./che13-grouped-read-plan.mjs";

const host="ep-fixture-name.region.aws.neon.tech";
const target={host,port:5432,database:"fixture_database",role:"fixture_reader"};
const env={CHE13_GROUPED_PREFLIGHT_DATABASE_URL:`postgresql://fixture_reader:private%21fixture@${host}/fixture_database`};

test("requires a separately pinned direct target and verified TLS config, regardless of caller URL",()=>{
  const x=groupedReadTarget(env,fp(target));
  assert.deepEqual(x.target,target);
  assert.deepEqual(x.connection.ssl,{rejectUnauthorized:true,servername:host});
  assert.equal(x.connection.password,"private!fixture");
  assert.throws(()=>groupedReadTarget(env,fp({...target,role:"wrong"})),/Target pin/);
});

test("refuses alternate transports, app credentials, connection arguments and pooled endpoints",()=>{
  for(const u of [env.CHE13_GROUPED_PREFLIGHT_DATABASE_URL+"?sslmode=disable",
    env.CHE13_GROUPED_PREFLIGHT_DATABASE_URL+"#",
    env.CHE13_GROUPED_PREFLIGHT_DATABASE_URL.replace(host,host.replace(".region","-pooler.region")),
    env.CHE13_GROUPED_PREFLIGHT_DATABASE_URL.replace(host,"localhost"),
    env.CHE13_GROUPED_PREFLIGHT_DATABASE_URL.replace(host,host+":15440"),
    env.CHE13_GROUPED_PREFLIGHT_DATABASE_URL.replace("postgresql:","http:"),
    env.CHE13_GROUPED_PREFLIGHT_DATABASE_URL.replace("private%21fixture","%FF")]){
    assert.throws(()=>groupedReadTarget({CHE13_GROUPED_PREFLIGHT_DATABASE_URL:u},fp(target)),
      /direct Neon|Invalid dedicated/);
  }
  assert.throws(()=>groupedReadTarget({...env,DATABASE_URL:"application-source"},fp(target)),/DATABASE_URL unset/);
});

test("effective and session role, read-only isolation and no mutation privileges are mandatory",()=>{
  const ok={db:target.database,role:target.role,initial_role:target.role,
    transaction_read_only:"on",transaction_isolation:"repeatable read",can_write:false,privileged_role:false};
  assert.doesNotThrow(()=>assertGroupedReadSession(ok,target));
  for(const wrong of [{db:"other"},{initial_role:"other"},{role:"other"}, {transaction_read_only:"off"},
    {transaction_isolation:"read committed"},{can_write:true},{privileged_role:true},{can_write:null}]){
    assert.throws(()=>assertGroupedReadSession({...ok,...wrong},target),/differs|privileges/);
  }
});

test("missing pins or invalid packet are refused without initiating a connection",async()=>{
  await assert.rejects(planGroupedReadOnly({owners:[]},{targetSha:fp(target)},env),/independently pinned/);
  const packet={owners:[],changes:[]};
  await assert.rejects(planGroupedReadOnly(packet,{targetSha:fp(target),packetSha:fp(packet),observationSha:fp([])},env),
    /independently pinned/);
});
