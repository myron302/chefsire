import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const cli = fileURLToPath(new URL("./che13-reviewed-226-preflight.mjs", import.meta.url));
test("226 preflight CLI fails closed without disclosing inputs or opening a DB", () => {
  const tmp = mkdtempSync(join(tmpdir(),"chef13-226-"));
  try {
    const manifest = join(tmp,"private-manifest.json");
    const observation = join(tmp,"private-observation.json");
    const marker = "private-226-test-marker";
    const env = {...process.env, DATABASE_URL: `postgres://u:${marker}@127.0.0.1:1/fixture`};
    writeFileSync(observation, marker);
    function refuse(args, message) {
      const r=spawnSync(process.execPath,[cli,...args],{encoding:"utf8",env,timeout:5000});
      assert.ifError(r.error);
      assert.equal(r.status,1);
      assert.equal(r.stdout,"");
      assert.equal(r.stderr,message+"\n");
      assert.ok(!r.stderr.includes(marker) && !r.stderr.includes(tmp));
    }
    for (const mode of ["apply","rollback","restore","write","verify"]) {
      refuse([mode,manifest,observation], "Usage: node che13-reviewed-226-preflight.mjs plan MANIFEST OBSERVATION; no apply mode");
    }
    refuse(["plan",manifest,observation], "Cannot read private preflight inputs");
    for (const patch of [
      {version:"che13-amount-233-review-only-v1",chunks:[100,100,33]},
      {version:"che13-226-editorial-hold-review-only-v1",chunks:[97,99,30],tampered:marker},
      marker
    ]) {
      writeFileSync(manifest,JSON.stringify(patch));
      refuse(["plan",manifest,observation],"Wrong exact 226 manifest");
    }
  } finally { rmSync(tmp,{recursive:true,force:true}); }
});
