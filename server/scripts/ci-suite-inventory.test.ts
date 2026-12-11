/**
 * Done-condition 1, as a test: every test suite in the repository runs in pr-validation, through the batch wrapper.
 *
 * Why this exists. On 2026-12-05 every tracked suite was named in `pr-validation.yml`. By 2026-12-11 fifteen were not:
 * they had been added with workflows of their own, each filtered to its own paths. Such a workflow runs a suite only
 * when the suite's own files change, so a change anywhere else that breaks it (a schema edit, a shared helper, the
 * route it calls) is never tested against it. Those workflows also called `node --test` directly, so a skipped test
 * there passes green -- the hole #1554 and #1570 closed in this file. Nothing failed when either happened, because
 * nothing compared the repository's suites with the workflow. This does.
 *
 * What counts as "named": an argument of a `node server/scripts/run-ci-batch.mjs` command on a non-comment line of
 * pr-validation.yml. A path that appears only in a YAML comment, or in a direct `node --test` command, does not count.
 *
 * The exception list is NOT_IN_PR_VALIDATION, each with its reason. It is empty, and an entry is checked to be
 * real: the file exists and really is not named.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const WORKFLOW = ".github/workflows/pr-validation.yml";
const SUITE = /\.test\.(ts|tsx|mjs|cjs|js)$/;

/** Suites that deliberately do not run in pr-validation, each with why and what would change that. */
const NOT_IN_PR_VALIDATION: Record<string, string> = {};

/** Strip a YAML comment: `#` at line start, or after whitespace, outside quotes is good enough for this file. */
function codeOf(line: string): string {
  if (/^\s*#/.test(line)) return "";
  const m = line.match(/^(.*?)\s#.*$/);
  return m ? m[1] : line;
}

const WRAPPER = "server/scripts/run-ci-batch.mjs";
/** A wrapper command as the whole of a `run:` value or of a line in a `run: |` block, and nothing else on the line. */
const WRAPPER_LINE = /^\s*(?:-\s+)?(?:run:\s+)?node\s+server\/scripts\/run-ci-batch\.mjs\s+(.+)$/;

/**
 * Every path given to run-ci-batch.mjs as a command of its own. A line that mentions the wrapper any other way
 * (`echo node ...`, `... || true`, `...; echo`) contributes nothing, and wrapperLinesThatCannotFail names it.
 */
export function suitesRunByWrapper(workflow: string): Set<string> {
  const named = new Set<string>();
  for (const raw of workflow.split("\n")) {
    const m = codeOf(raw).match(WRAPPER_LINE);
    if (!m) continue;
    const args = m[1].trim().split(/\s+/).map((a) => a.replace(/^['"]|['"]$/g, "").replace(/^\.\//, ""));
    if (!args.every((a) => SUITE.test(a))) continue;
    for (const a of args) named.add(a);
  }
  return named;
}

/** Code lines that mention the wrapper but are not a bare wrapper command over suite paths. */
export function wrapperLinesThatCannotFail(workflow: string): string[] {
  return workflow.split("\n").map(codeOf).filter((line) => line.includes(WRAPPER)).filter((line) => {
    const m = line.match(WRAPPER_LINE);
    return !m || !m[1].trim().split(/\s+/).every((a) => SUITE.test(a.replace(/^['"]|['"]$/g, "")));
  }).map((l) => l.trim());
}

/** Settings that let a step whose command failed still leave the run green, or not run at all. */
export function failureMaskingSettings(workflow: string): string[] {
  return workflow.split("\n").map(codeOf)
    .filter((line) => /^\s*(?:-\s+)?(continue-on-error|if|shell):/.test(line) || /\bset\s+\+e\b/.test(line))
    .map((l) => l.trim());
}

/** Non-comment lines that run the Node test runner without the wrapper. */
export function directTestRunnerLines(workflow: string): string[] {
  return workflow.split("\n").map(codeOf).filter((line) => /\bnode\b.*\s--test(\s|$)/.test(line)).map((l) => l.trim());
}

function trackedSuites(): string[] {
  return execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter((f) => SUITE.test(f)).sort();
}

test("every tracked test suite runs in pr-validation through run-ci-batch, or is listed with why it does not", () => {
  const tracked = trackedSuites();
  // A floor, so an empty `git ls-files` (no .git in the checkout) cannot make this pass by finding nothing.
  assert.ok(tracked.length > 500, `expected 500+ tracked suites, found ${tracked.length}`);
  const named = suitesRunByWrapper(readFileSync(WORKFLOW, "utf8"));
  const missing = tracked.filter((f) => !named.has(f) && !(f in NOT_IN_PR_VALIDATION));
  assert.deepEqual(missing, [],
    "these suites are in the repository but pr-validation never runs them. A workflow of their own, filtered to\n"
    + "their own paths, does not count: it skips them whenever something else breaks them. Add each to a\n"
    + "`node server/scripts/run-ci-batch.mjs` step in " + WORKFLOW + ", or to NOT_IN_PR_VALIDATION with the reason:\n  "
    + missing.join("\n  "));
});

test("every NOT_IN_PR_VALIDATION entry is a real suite that really is not run, so the list cannot go stale", () => {
  const named = suitesRunByWrapper(readFileSync(WORKFLOW, "utf8"));
  for (const [file, why] of Object.entries(NOT_IN_PR_VALIDATION)) {
    assert.ok(existsSync(file), `${file} is excused but does not exist; remove the entry`);
    assert.ok(!named.has(file), `${file} is excused but pr-validation runs it; remove the entry`);
    assert.ok(why.trim().length > 20, `${file} needs a reason, not a placeholder`);
  }
});

test("no pr-validation step runs node --test directly, where a skipped test exits 0", () => {
  assert.deepEqual(directTestRunnerLines(readFileSync(WORKFLOW, "utf8")), []);
});

test("no wrapper command is written so that its failure cannot fail the step", () => {
  assert.deepEqual(wrapperLinesThatCannotFail(readFileSync(WORKFLOW, "utf8")), []);
});

test("no step or job can turn a failed suite green or skip itself (continue-on-error, if:, shell:, set +e)", () => {
  // None of these is in pr-validation today. Each would let a named suite fail, or not run, under a green check.
  assert.deepEqual(failureMaskingSettings(readFileSync(WORKFLOW, "utf8")), []);
});

test("the parser counts only wrapper arguments on code lines", () => {
  const sample = [
    "      # node server/scripts/run-ci-batch.mjs only/in-a-comment.test.ts",
    "      - name: x # mentions also/in-a-comment.test.ts",
    "        run: node --import tsx --test direct/runner.test.ts",
    "        run: node server/scripts/run-ci-batch.mjs a/one.test.ts './b/two.test.mjs' c/three.test.cjs # d/four.test.ts",
    "        run: |",
    "          node server/scripts/run-ci-batch.mjs e/five.test.tsx",
    "          node --max-old-space-size=6144 server/scripts/not-a-suite.mjs f/six.test.ts",
    "        run: echo server/scripts/run-ci-batch.mjs g/seven.test.ts",
    "        run: echo node server/scripts/run-ci-batch.mjs h/eight.test.ts",
    "        run: node server/scripts/run-ci-batch.mjs i/nine.test.ts || true",
    "          node server/scripts/run-ci-batch.mjs j/ten.test.ts; echo done",
  ].join("\n");
  assert.deepEqual([...suitesRunByWrapper(sample)].sort(), ["a/one.test.ts", "b/two.test.mjs", "c/three.test.cjs", "e/five.test.tsx"]);
  assert.deepEqual(directTestRunnerLines(sample), ["run: node --import tsx --test direct/runner.test.ts"]);
  assert.deepEqual(wrapperLinesThatCannotFail(sample), [
    "run: echo server/scripts/run-ci-batch.mjs g/seven.test.ts",
    "run: echo node server/scripts/run-ci-batch.mjs h/eight.test.ts",
    "run: node server/scripts/run-ci-batch.mjs i/nine.test.ts || true",
    "node server/scripts/run-ci-batch.mjs j/ten.test.ts; echo done",
  ]);
  assert.deepEqual(failureMaskingSettings([
    "      - name: a", "        continue-on-error: true", "        if: false", "        shell: bash {0}",
    "        run: |", "          set +e", "    # if: commented out", "        run: echo fine",
  ].join("\n")), ["continue-on-error: true", "if: false", "shell: bash {0}", "set +e"]);
});
