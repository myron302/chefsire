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

test("a TODO test fails the batch: its body never ran and its failure would be ignored", () => {
  /*
   * CODEX, #1642, P1 -- and the direct answer to the question this PR's own source had labelled unfalsified.
   * Having written that no shape was known where neither the skipped total nor a `# SKIP` marker reports a
   * test that did not run, I asked whether one existed, and `test.todo` is it:
   *
   *   ok 1 - not implemented # TODO ; # pass 1 ; # skipped 0 ; # todo 1
   *
   * The skip gate sees nothing there. A todo body never runs and a failure inside it is ignored by the
   * runner, which is exactly what this wrapper refuses.
   */
  const r = runBatch({ "a.test.ts": `import test from "node:test";\ntest.todo("not implemented");\ntest("passing", () => {});\n` });
  assert.match(r.out, /^# skipped 0$/m, "the skip gate's two sources both see nothing here");
  assert.match(r.out, /^# todo 1$/m);
  assert.equal(r.status, 1, `the batch must fail: ${r.out}`);
  assert.match(r.out, /are TODO/);
  assert.match(r.out, /not implemented/, "and name it");
});

test("a TODO inside a suite is caught too, from the indented directive", () => {
  const r = runBatch({
    "a.test.ts":
      `import { describe, it } from "node:test";\n`
      + `describe("outer", () => { it.todo("unfinished child"); it("a passing child", () => {}); });\n`,
  });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /unfinished child/);
});

test("a batch with neither a skip nor a todo still passes", () => {
  // The both-gates-off case, so neither gate can be satisfied by refusing everything.
  const r = runBatch({ "a.test.ts": PASSING, "b.test.ts": PASSING });
  assert.equal(r.status, 0, r.out);
});

test("an aborted test fails the batch, whichever way the runner classifies it", () => {
  /*
   * REWRITTEN AFTER CODEX FOUND IT FLAKY ON #1642, AND THE FIRST VERSION WAS THE EXACT MISTAKE THIS CAMPAIGN
   * ALREADY PAID FOR. It asserted `# cancelled 1` and `# fail 0`, having seen those once. On Codex's run the
   * timeout fired after the test had started, so Node called it an ordinary failure -- `# cancelled 0`,
   * `# fail 1` -- and my new test failed. A suite that fails at random and a suite that asserts nothing are
   * the same failure seen from two sides, and this one was in the suite that exists to stop the second.
   *
   * The classification is a race between the abort and the runner. The INVARIANT is not: whichever side wins,
   * a test that did not complete must make the batch red and be named. So that is what is asserted, and the
   * classification is only read to confirm the fixture really did abort rather than pass.
   *
   * Why the case is here at all: `# cancelled N` sits in the same summary as skipped and todo, so the obvious
   * reading is that it needs a gate of its own. It does not -- the failure parser reads `not ok` result lines
   * before any directive gate -- and that is worth pinning, because when the runner does say `# cancelled 1`
   * it says `# fail 0` beside a `not ok` line, and anyone reading that total in a log would conclude wrongly
   * that nothing failed. Trusting a summary number is this file's entire history.
   */
  const r = runBatch({
    "a.test.ts":
      `import test from "node:test";\n`
      + `test("a passing one", () => {});\n`
      + `test("aborted by signal", { signal: AbortSignal.timeout(50) }, () => new Promise(() => {}));\n`,
  });
  const cancelled = Number(/^# cancelled (\d+)$/m.exec(r.out)?.[1] ?? 0);
  const failed = Number(/^# fail (\d+)$/m.exec(r.out)?.[1] ?? 0);
  assert.equal(cancelled + failed, 1, `the fixture must abort one test, either way: ${r.out}`);
  assert.equal(r.status, 1, `and the batch must be red whichever way it was classified: ${r.out}`);
  assert.match(r.out, /FAILED: aborted by signal/, "and name it, or the red is unactionable");
  if (cancelled === 1) {
    assert.match(r.out, /^# fail 0$/m, "when it IS cancelled, the fail total is 0 -- the misleading shape");
  }
});

test("a file that throws while loading fails the batch, and is named", () => {
  /*
   * The other shape worth ruling out: if a file throws at import, the suites it names never run. Node reports
   * the FILE itself as a failing test (`not ok 2 - b.test.ts`), so the batch fails -- again through the
   * result lines, with `# fail 1` here. Pinned so that a future change to the failure parser cannot quietly
   * turn a batch of five files where the third throws into a short green.
   */
  const r = runBatch({
    "a.test.ts": PASSING,
    "b.test.ts": `import test from "node:test";\nthrow new Error("boom before registering");\ntest("never registered", () => {});\n`,
    "c.test.ts": PASSING,
  });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /b\.test\.ts/, "and the file is named, or the red is unactionable");
});
