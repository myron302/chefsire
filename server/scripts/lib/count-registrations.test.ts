/**
 * The runtime registration count in `run-ci-batch.mjs`, driven end to end through the real wrapper.
 *
 * Fixtures are written to a temporary directory at run time and removed after, so no file in this repository registers nothing,
 * and the wrapper is spawned exactly as CI spawns it. Each case is one the static check got wrong or cannot see.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const WRAPPER = new URL("../run-ci-batch.mjs", import.meta.url).pathname;

// Inside the working directory, not the OS tmpdir: `--import tsx` resolves from the cwd, and a relative `./`
// spelling needs the files to be reachable from it.
function runBatch(sources: Record<string, string>, spell: (path: string) => string = (p) => p) {
  const dir = mkdtempSync(join(process.cwd(), ".tmp-count-registrations-"));
  try {
    const paths = Object.entries(sources).map(([name, body]) => {
      const path = join(dir, name);
      writeFileSync(path, body);
      return spell(path);
    });
    // NODE_TEST_CONTEXT is how a child knows it is inside a test run; inherited, it makes the wrapper's own
    // `node --test` skip running files entirely and report zero tests.
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(process.execPath, [WRAPPER, ...paths], { encoding: "utf8", env });
    const stderr = r.stderr ?? "";
    const flagged = [...stderr.matchAll(/^run-ci-batch: REGISTERED-NOTHING (.+)$/gm)].map((m) => m[1].split("/").pop());
    return { status: r.status, stderr, flagged };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const REAL = `import { describe, it } from "node:test";\ndescribe("g", () => { it("a", () => {}); });\n`;

test("a registration behind a condition that is false here is reported -- the case the static check cannot see", () => {
  const r = runBatch({
    "conditional.test.ts": `import { test } from "node:test";\nif (process.env.__NEVER_SET__) { test("x", () => {}); }\n`,
    "real.test.ts": REAL,
  });
  assert.deepEqual(r.flagged, ["conditional.test.ts"], r.stderr);
});

test("real suites are not reported, however their tests are named or nested", () => {
  const r = runBatch({
    "named-after-a-path.test.ts": `import test from "node:test";\ntest("server/x.test.ts", () => {});\n`,
    "nested.test.ts": REAL,
  });
  assert.deepEqual(r.flagged, [], r.stderr);
  assert.match(r.stderr, /REGISTRATION-COUNT ok -- all 2 file\(s\)/);
  assert.equal(r.status, 0);
});

test("the path spelling does not matter: ./relative is matched to the runner's absolute file", () => {
  // The static check's second bypass was a `./` prefix. Here the paths go in relative to the cwd, with `./`.
  const r = runBatch(
    { "conditional.test.ts": `import { test } from "node:test";\nif (process.env.__NEVER_SET__) { test("x", () => {}); }\n`, "real.test.ts": REAL },
    (p) => `./${relative(process.cwd(), p)}`,
  );
  assert.deepEqual(r.flagged, ["conditional.test.ts"], r.stderr);
});

test("report-only for now: a batch with a file that registered nothing still exits 0, and says so", () => {
  // This assertion is the switch. When REGISTRATION_GATE is turned on, it must be changed to expect exit 1 --
  // deliberately, in the same commit, with the measured count of what that turns red.
  const r = runBatch({
    "conditional.test.ts": `import { test } from "node:test";\nif (process.env.__NEVER_SET__) { test("x", () => {}); }\n`,
    "real.test.ts": REAL,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /report only: REGISTRATION_GATE is off/);
});
