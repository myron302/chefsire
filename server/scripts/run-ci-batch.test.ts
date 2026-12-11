/**
 * The skip gate in `run-ci-batch.mjs`, driven end to end through the real wrapper.
 *
 * This gate is the campaign's one runtime answer to "did everything CI names actually run", and for its whole
 * life it read a single number: `# skipped N` from the runner's summary. Codex found on #1641 that a SKIPPED
 * SUITE BLOCK never enters that total, so `describe("…", { skip: true }, …)` beside one passing test exited 0
 * with the block unexecuted. These cases pin both halves, and the hazard the fix could have introduced.
 *
 * Fixtures are written to a temporary directory at run time and removed after, so no file in this repository
 * is itself a skipped placeholder, and the wrapper is spawned exactly as CI spawns it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const WRAPPER = new URL("./run-ci-batch.mjs", import.meta.url).pathname;

/** Inside the working directory, not the OS tmpdir: `--import tsx` resolves from the cwd. */
function runBatch(sources: Record<string, string>) {
  const dir = mkdtempSync(join(process.cwd(), ".tmp-run-ci-batch-"));
  try {
    for (const [name, body] of Object.entries(sources)) writeFileSync(join(dir, name), body);
    // NODE_TEST_CONTEXT is how a child knows it is inside a test run; inherited, it makes the wrapper's own
    // `node --test` skip running files entirely and report zero tests.
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    delete env.MISSING_URL;
    const r = spawnSync(process.execPath, [WRAPPER, ...Object.keys(sources).map((n) => join(dir, n))], {
      encoding: "utf8",
      env,
    });
    return { status: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const PASSING = `import test from "node:test";\ntest("a real one", () => {});\n`;

test("a skipped SUITE BLOCK fails the batch, though the summary total does not count it", () => {
  const r = runBatch({
    "a.test.ts":
      `import test, { describe, it } from "node:test";\n`
      + `const PG = process.env.MISSING_URL;\n`
      + `describe("the database half", { skip: !PG }, () => { it("asserts the protection", () => {}); });\n`
      + `test("an unrelated passing test in the same file", () => {});\n`,
  });
  assert.match(r.out, /^# skipped 0$/m, "the summary total really is 0, or this case has stopped being the case");
  assert.equal(r.status, 1, `the batch must fail: ${r.out}`);
  assert.match(r.out, /a skipped SUITE BLOCK is not counted in that total/, "and say why the total disagrees");
  assert.match(r.out, /the database half/, "and name the block that did not run");
});

test("a skipped TEST still fails the batch, from the summary total as before", () => {
  const r = runBatch({ "a.test.ts": `import test from "node:test";\ntest("placeholder", { skip: true }, () => {});\n` });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /1 test\(s\) were SKIPPED/);
  assert.doesNotMatch(r.out, /SUITE BLOCK is not counted/, "this one IS in the total, so the extra note is wrong here");
});

test("a batch where nothing is skipped passes", () => {
  const r = runBatch({ "a.test.ts": PASSING });
  assert.equal(r.status, 0, r.out);
});

test("a test whose NAME contains the directive is not read as a skip", () => {
  /*
   * The hazard this fix could have introduced, and the one mistake this repository has already paid for twice:
   * reading a test's TITLE as control flow. `audit-ci-skips.mjs` once flagged a suite because a test was NAMED
   * "unchanged invoice is skipped". Counting `# SKIP` off result lines is the same trap one layer along.
   *
   * It is safe because node escapes `#` inside a name as `\#`, so a real directive is the only ` # SKIP` with
   * an unescaped hash -- but "safe because of how another program escapes its output" is exactly the kind of
   * thing that holds until it does not, so it is pinned here rather than trusted.
   */
  const r = runBatch({
    "a.test.ts":
      `import test from "node:test";\n`
      + `test("handles # SKIP directives in reports", () => {});\n`
      + `test("another named # skip and # SKIP reason here", () => {});\n`,
  });
  assert.match(r.out, /\\# SKIP/, "node must still escape the hash in a name, or the reasoning above is stale");
  assert.equal(r.status, 0, `nothing was skipped, so the batch must pass: ${r.out}`);
});

test("a skipped block among several files is still caught, and the batch still names the files", () => {
  const r = runBatch({
    "a.test.ts": PASSING,
    "b.test.ts":
      `import { describe, it } from "node:test";\n`
      + `describe("gated", { skip: !process.env.MISSING_URL }, () => { it("x", () => {}); });\n`,
    "c.test.ts": PASSING,
  });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /gated/);
});

test("a skipped child inside a passing suite is caught by the summary total, which the markers miss", () => {
  /*
   * The other direction of the asymmetry, and it exists only because a mutation demanded it: swapping
   * `Math.max(skipped, markers)` for the marker count alone killed nothing, so this case was being claimed in
   * a comment and asserted nowhere. Node reports the skipped child INDENTED, under a suite line that carries
   * no directive of its own, so the total is the source that sees it.
   */
  const r = runBatch({
    "a.test.ts":
      `import { describe, it } from "node:test";\n`
      + `describe("a suite that runs", () => { it("a passing child", () => {}); it("a skipped child", { skip: true }, () => {}); });\n`,
  });
  assert.match(r.out, /^# skipped 1$/m, "the total counts the child");
  assert.equal(r.status, 1, `the batch must fail: ${r.out}`);
});

test("a skipped block NESTED in another block is caught, where neither the total nor an anchored match sees it", () => {
  /*
   * The shape that makes the leading-whitespace allowance necessary rather than tidy: the marker is indented
   * AND the total is 0, so a match anchored at the line start would have missed it in both directions at once.
   */
  const r = runBatch({
    "a.test.ts":
      `import { describe, it } from "node:test";\n`
      + `describe("outer", () => {\n`
      + `  describe("inner gated block", { skip: !process.env.MISSING_URL }, () => { it("x", () => {}); });\n`
      + `  it("a passing child", () => {});\n`
      + `});\n`,
  });
  assert.match(r.out, /^# skipped 0$/m, "the total does not see a nested block either");
  assert.equal(r.status, 1, `the batch must fail: ${r.out}`);
  assert.match(r.out, /inner gated block/, "and name it");
});

test("a file whose registration is conditional on something absent FAILS the batch, not just reports", () => {
  /*
   * The other way past the skip gate Codex named on #1641. The file registers nothing, so Node counts the
   * loaded file as one passing test: `# pass 1`, `# skipped 0`, and before REGISTRATION_GATE was turned on,
   * exit 0 -- with `run-ci-batch: REGISTERED-NOTHING` printed. A hole named in the output and left open.
   *
   * The gate was report-only pending a measurement over every batch, which run 48823911897 supplied: 153
   * batches, 153 "REGISTRATION-COUNT ok", 0 of anything else. This test is what keeps it on.
   */
  const r = runBatch({
    "a.test.ts": `import test from "node:test";\nif (process.env.MISSING_URL) { test("database", () => {}); }\n`,
    "b.test.ts": PASSING,
  });
  assert.match(r.out, /^# skipped 0$/m, "nothing is skipped: the registration simply never happened");
  assert.match(r.out, /REGISTERED-NOTHING .*a\.test\.ts/);
  assert.equal(r.status, 1, `the batch must fail, not merely report: ${r.out}`);
  assert.doesNotMatch(r.out, /report only/, "the report-only caveat must be gone with the gate on");
});
