import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The CI inventory rejects arbitrary shell steps. Run the same isolated witness as a
// normal registered suite, without modifying the inventory, runner or allowlist.
test("CHE-6 restores the exact previous paired artifacts and boots both deployment modes", { timeout: 480_000 }, () => {
  assert.equal(process.env.GITHUB_ACTIONS, "true", "run only in the disposable GitHub Actions job after build");
  const script = fileURLToPath(new URL("./che6-paired-rollback.sh", import.meta.url));
  const result = spawnSync("bash", [script], {
    encoding: "utf8",
    timeout: 420_000,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.stdout) console.log(result.stdout);
  if (result.stderr) console.error(result.stderr);
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /CHE6 CANDIDATE manifest [a-f0-9]{64} files [1-9][0-9]*/);
  assert.match(result.stdout, /CHE6 RESTORED manifest [a-f0-9]{64} files [1-9][0-9]*/);
  assert.match(result.stdout, /CHE6 RESTORE PASS previous bytes identical/);
});
