import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, chmod, lstat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { exactGroupedFixtureConfig, readGroupedPostgresFixture, rehearseGroupedPostgresFixture, exerciseGroupedFixtureCommitRecovery } from "./che13-grouped-postgres-rehearsal.mjs";
import { groupedFingerprint as fp } from "./che13-grouped-release-plan.mjs";

const hex=x=>createHash("sha256").update(x).digest("hex");
const env={ ...process.env };
const fixtureUrl="postgresql://che13_grouped_guard_ci:fixture-only@127.0.0.1:15624/chefsire_che13_grouped_guard_ci";
test("PostgreSQL adapter refuses an application URL, non-loopback, non-fixture, or overridden target",()=>{
  for (const e of [ {}, {DATABASE_URL:"not-allowed",CHE13_GROUPED_POSTGRES_FIXTURE:fixtureUrl},
    ...["localhost","db.invalid","127.0.0.2"].map(host=>({CHE13_GROUPED_POSTGRES_FIXTURE:fixtureUrl.replace("127.0.0.1",host)})),
    {CHE13_GROUPED_POSTGRES_FIXTURE:fixtureUrl+"?options=bad"},
    {CHE13_GROUPED_POSTGRES_FIXTURE:fixtureUrl.replace("15624","5432")},
    {CHE13_GROUPED_POSTGRES_FIXTURE:fixtureUrl.replace("fixture-only","different")}]) {
    assert.throws(()=>exactGroupedFixtureConfig(e),/exact disposable/);
  }
  assert.equal(exactGroupedFixtureConfig({CHE13_GROUPED_POSTGRES_FIXTURE:fixtureUrl}).ssl,false);
});

test("real PostgreSQL fixture rehearsal", {skip:!env.CHE13_GROUPED_POSTGRES_FIXTURE,timeout:60_000},async t=>{
  const {Client}=(await import("pg")).default;
  const c=new Client(exactGroupedFixtureConfig(env));
  await c.connect();
  try {
    const {rows:[id]}=await c.query("SELECT current_database() db,current_user::text name,session_user::text login");
    assert.deepEqual(id,{db:"chefsire_che13_grouped_guard_ci",name:"che13_grouped_guard_ci",login:"che13_grouped_guard_ci"});
    await c.query(`
      CREATE TABLE public.che13_grouped_fixture_marker(token text NOT NULL);
      INSERT INTO public.che13_grouped_fixture_marker VALUES('che13-grouped-guard-postgres-disposable-v1');
      CREATE TABLE public.substitution_ingredients(id varchar PRIMARY KEY,ingredient varchar(160) NOT NULL,aliases jsonb NOT NULL);
      CREATE TABLE public.substitutions(
        id varchar PRIMARY KEY, ingredient_id varchar NOT NULL REFERENCES public.substitution_ingredients(id),
        text text NOT NULL CHECK(text <> 'Fixture forced late failure'), signature varchar(256) NOT NULL,
        signature_hash varchar(64) NOT NULL, ratio varchar(160) DEFAULT '', context varchar(80) DEFAULT '',
        components jsonb NOT NULL, method jsonb NOT NULL, diet_tags jsonb NOT NULL, allergen_flags jsonb NOT NULL,
        variants jsonb NOT NULL, provenance jsonb NOT NULL, created_at timestamp NOT NULL DEFAULT now(),
        UNIQUE(ingredient_id,signature_hash)
      );`);
    const owners=[],ops=[];
    const synthetic=(i)=>String(i).padStart(3,"0");
    const add=async (owner,i,n)=>{
      const signature=`native-fixture-row-${i}-${n}`;
      await c.query(`INSERT INTO public.substitutions
        (id,ingredient_id,text,signature,signature_hash,ratio,context,components,method,diet_tags,allergen_flags,variants,provenance)
        VALUES($1,$2,$3,$4,$5,$6,'','[{"item":"old fixture item","note":"preserve"}]','{}','["historical"]','[]','[]','[{"source":"synthetic"}]')`,
      [`${owner.id}-row-${n}`,owner.id,`Existing fixture direction ${i}-${n}`,signature,hex(signature),n?"1 cup":""]);
    };
    for(let i=0;i<128;i++){
      const owner={id:"fixture-"+synthetic(i),ingredient:"Fixture ingredient "+synthetic(i),aliases:["Alias "+synthetic(i)]};
      owners.push(owner);
      await c.query("INSERT INTO public.substitution_ingredients VALUES($1,$2,$3::jsonb)",
        [owner.id,owner.ingredient,JSON.stringify(owner.aliases)]);
      // 13 originals for the first 127 buckets and 14 in the last: 1665 total.
      for(let n=0;n<(i===127?14:13);n++) await add(owner,i,n);
      if(i<34)ops.push({kind:"enrich",key:hex(`e${i}`),ownerId:owner.id,rowId:owner.id+"-row-0",
        ratio:"1 tsp per 1 tbsp",components:null});
      for(let j=0;j<(i<11?2:1);j++)ops.push({kind:"insert",key:hex(`i${i}-${j}`),ownerId:owner.id,
        text:`Synthetic measured direction ${i}-${j}`,context:"cooking",
        ratio:"⅛–¼ tsp per 1 tbsp",components:[{item:"Fixture component",amount:"⅛–¼",unit:"tsp"}]});
    }
    const packet={version:"che13-grouped-release-plan-v1",owners,changes:ops};
    const initial=await readGroupedPostgresFixture(packet,env);
    assert.equal(initial.rows.length,1665); assert.equal(initial.owners.length,128);
    for(const o of owners) o.beforeBucketSha=fp(initial.rows.filter(r=>r.ingredient_id===o.id));
    for(const x of ops) if(x.kind==="enrich") x.beforeRowSha=fp(initial.rows.find(r=>r.id===x.rowId));
    const buildPins=(p,b=initial)=>({packetSha:fp(p),observationSha:fp(b)});

    await t.test("173 synthetic changes, exact in-transaction postimage and independent rollback verification",async()=>{
      const r=await rehearseGroupedPostgresFixture(packet,buildPins(packet),env);
      assert.equal(r.inserted,139);assert.equal(r.enriched,34);
      assert.equal(r.checkedExactPostimage,true);assert.equal(r.checkedExactRollback,true);
      assert.equal(r.commits,0);assert.equal(r.productionAuthority,false);
    });
    await t.test("late rejected insert rolls back earlier inserts and amount edits",async()=>{
      const p=structuredClone(packet);
      p.changes.at(-1).text="Fixture forced late failure";
      await assert.rejects(rehearseGroupedPostgresFixture(p,buildPins(p),env),/check constraint/i);
      assert.deepEqual(await readGroupedPostgresFixture(packet,env),initial);
    });
    await t.test("durable pending receipt stores actual PostgreSQL images without a commit path",async t=>{
      const dir=await mkdtemp(join(tmpdir(),"che13-grouped-pg-"));
      t.after(()=>rm(dir,{recursive:true,force:true}));
      const r=await rehearseGroupedPostgresFixture(packet,buildPins(packet),env,dir);
      assert.equal(r.pendingObservation.status,"exact-before");
      assert.equal(r.pendingObservation.retry,false);
      assert.equal(r.pendingObservation.productionAuthority,false);
      assert.equal((await lstat(join(dir,r.pendingPins.id+".pending.json"))).mode&0o777,0o600);
      await assert.rejects(rehearseGroupedPostgresFixture(packet,buildPins(packet),env,dir),{code:"EEXIST"});
      assert.deepEqual(await readGroupedPostgresFixture(packet,env),initial);
      await chmod(dir,0o755);
      await assert.rejects(rehearseGroupedPostgresFixture(packet,buildPins(packet),env,dir),/owned and private/);
      assert.deepEqual(await readGroupedPostgresFixture(packet,env),initial);
    });
    await t.test("outside snapshot change and newly ambiguous owner refuse before activity",async()=>{
      await c.query("INSERT INTO public.substitution_ingredients VALUES('fixture-twin',' Fixture ingredient 000 ','[]')");
      const changed=await readGroupedPostgresFixture(packet,env);
      assert.equal(changed.owners[0].exactMatches,2);
      await assert.rejects(rehearseGroupedPostgresFixture(packet,buildPins(packet,changed),env),/ambiguous/);
      assert.deepEqual(await readGroupedPostgresFixture(packet,env),changed);
    });
    await t.test("actual disposable commit with deliberately withheld acknowledgement recovers exact after, no replay",async t=>{
      const dir=await mkdtemp(join(tmpdir(),"che13-grouped-commit-"));
      t.after(()=>rm(dir,{recursive:true,force:true}));
      const owner=packet.owners[1];
      const p={...packet,owners:[owner],changes:packet.changes.filter(op=>op.ownerId===owner.id)};
      const prior=await readGroupedPostgresFixture(p,env);
      const pins=buildPins(p,prior);
      const r=await exerciseGroupedFixtureCommitRecovery(p,pins,env,dir);
      assert.equal(r.acknowledgement,"withheld");
      assert.equal(r.observation.status,"exact-after");
      assert.equal(r.checkedOfflineInverse,true);
      assert.equal(r.productionAuthority,false);
      assert.equal(r.retry,false);
      assert.equal(r.attemptedFixtureCommits,1);
      const after=await readGroupedPostgresFixture(p,env);
      await assert.rejects(exerciseGroupedFixtureCommitRecovery(p,pins,env,dir),/expected digest/);
      assert.deepEqual(await readGroupedPostgresFixture(p,env),after);
      assert.equal(after.rows.length,prior.rows.length+2);
    });
  } finally { await c.end(); }
});
