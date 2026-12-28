/**
 * Done-condition 1, as a test: every test suite in the repository runs in pr-validation, through the batch wrapper, in a
 * step that can fail.
 *
 * Why this exists. On 2026-12-05 every tracked suite was named in `pr-validation.yml`. By 2026-12-11 fifteen were not:
 * they had been added with workflows of their own, each filtered to its own paths. Such a workflow runs a suite only
 * when the suite's own files change, so a change anywhere else that breaks it is never tested against it. Those
 * workflows also called `node --test` directly, where a skipped test exits 0 -- the hole #1554 and #1570 closed in this
 * file. Nothing failed when either happened, because nothing compared the repository's suites with the workflow.
 *
 * How it reads the workflow. It PARSES the YAML (Codex, #1632: matching physical lines counted a wrapper command left in
 * an unused `env:` block scalar) and holds the file to an allowlist, because the ways to make a named suite not run, or
 * not fail, are open-ended and a denylist only ever names the ones somebody thought of:
 *  - workflow, job and step keys are allowlisted, so `if:`, `continue-on-error:`, `shell:`, `defaults:`, `needs:` and the
 *    like cannot appear without this test being changed in review;
 *  - a step that runs the wrapper may contain only bare wrapper commands over suite paths, plus the exact extra lines in
 *    WRAPPER_STEP_EXTRA_LINES (Codex, #1632: `trap 'exit 0' ERR` before a wrapper kept the suite named and the step green);
 *  - every other `run:` is one of the exact SETUP_COMMANDS, so no step can rewrite the wrapper, the PATH or the env;
 *  - env names are allowlisted (CI, or *_URL / *_DATABASE / *_FIXTURE / *_ENABLED), and the file never mentions GITHUB_ENV or GITHUB_PATH;
 *  - every job runs on ubuntu-latest, whose `bash -e` stops a step at the first failing command;
 *  - the workflow runs on every pull request into main, with no path filter.
 *
 * Wrapper arguments must be literal suite paths (no quotes, `#`, `$`, globs), and the branch filter must be exactly [main].
 *
 * NOT_IN_PR_VALIDATION excuses a suite with a reason. It is empty, and an entry is checked to be real.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
// `yaml` is in the lockfile as a dependency of the build tooling, not of this package. If it ever disappears this import
// fails, loudly; it cannot make the test pass by finding nothing.
import { parse } from "yaml";

const WORKFLOW = ".github/workflows/pr-validation.yml";
const SUITE = /\.test\.(ts|tsx|mjs|cjs|js)$/;
const WRAPPER_LINE = /^node\s+server\/scripts\/run-ci-batch\.mjs\s+(.+)$/;

/** Suites that deliberately do not run in pr-validation, each with why and what would change that. */
const NOT_IN_PR_VALIDATION: Record<string, string> = {};

const TOP_KEYS = new Set(["name", "on", "permissions", "concurrency", "jobs"]);
const JOB_KEYS = new Set(["name", "runs-on", "timeout-minutes", "services", "env", "steps"]);
const STEP_KEYS = new Set(["name", "run", "uses", "with", "env"]);
const ACTIONS = new Set(["actions/checkout@v4", "actions/setup-node@v4"]);
const SETUP_COMMANDS = new Set([
  "npm ci",
  "npm run build",
  "npx playwright install --with-deps chromium",
  "sudo apt-get update -qq && sudo apt-get install -y -qq ffmpeg",
  // The same install with the runner image's packages.microsoft.com apt source removed first (it answered 403 on
  // 2026-12-12 and failed `apt-get update`). The only files it can delete are apt source lists naming that host, so
  // it cannot touch a test or the wrapper. Since 2026-12-25 each apt-get is bounded by `timeout` with one retry, and the
  // second failure exits 1 (on #1901 an unbounded apt-get hung 18 minutes until the job limit cancelled every later
  // step). Listed exactly, like every setup command.
  "for source in $(grep -rl 'packages.microsoft.com' /etc/apt/sources.list.d/ 2>/dev/null || true); do sudo rm -f \"$source\"; done\n" +
    "for attempt in 1 2; do\n" +
    "  if sudo timeout -k 30 120 apt-get update -qq && sudo timeout -k 30 240 apt-get install -y -qq ffmpeg; then break; fi\n" +
    "  if [ \"$attempt\" = 2 ]; then echo \"::error::apt-get could not install ffmpeg in two bounded attempts\"; exit 1; fi\n" +
    "  echo \"::warning::apt-get attempt $attempt did not finish; retrying once\"\n" +
    "  sleep 15\n" +
    "done\n" +
    "ffmpeg -version | head -n 1",
  // #1540, condition 2's floor, REPORTING ONLY: it reads test files and prints, and exits 0 without `--ci`. What fails CI
  // for it is its own suite, which runs through the wrapper like any other. Listed exactly, so `--ci`, a different
  // script, or extra shell on the line is still refused.
  "node server/scripts/audit-assert-coverage.mjs",
  // Starts the built server bundle and waits for /healthz, failing if it exits or never answers. It runs no test files,
  // so it cannot hide a named suite. Listed exactly, so another script or extra shell on the line is still refused.
  "node server/scripts/server-startup-smoke.mjs",
]);
/** Lines allowed beside wrapper commands in a wrapper step: plain node scripts with no shell syntax, listed exactly. */
const WRAPPER_STEP_EXTRA_LINES = new Set([
  "node --max-old-space-size=6144 server/scripts/check-unresolved-names.mjs -p . -p scripts",
]);
/**
 * Step and job env is ALLOWLISTED by name, not denylisted (Codex, #1632 round 3: `SHELLOPTS: noexec` makes bash read the
 * wrapper and run nothing, exit 0, after BASH_ENV, NODE_OPTIONS and PATH had been denied by name). Only CI and names ending in
 * _URL, _DATABASE, _FIXTURE or _ENABLED, none of which bash, Node or npm read, and none in the runner's own namespaces.
 */
const ALLOWED_ENV = /^(CI|[A-Z][A-Z0-9_]*_(URL|DATABASE|FIXTURE|ENABLED))$/;
const RESERVED_ENV_PREFIX = /^(GITHUB_|RUNNER_|ACTIONS_|NODE_|NPM_|BASH|SHELL)/;

type Report = { named: Set<string>; problems: string[] };

const codeLines = (run: string) => run.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
/**
 * A literal suite path and nothing else: no quotes, `#`, `$`, globs, backslashes or any other character the shell would read as
 * syntax (Codex, #1632: `a.test.ts #b.test.ts c.test.ts` ends the command at the `#`, so b and c never ran yet were counted).
 */
const LITERAL_SUITE = /^[A-Za-z0-9_][A-Za-z0-9_./-]*\.test\.(ts|tsx|mjs|cjs|js)$/;
const suiteArgs = (line: string) => {
  const m = line.match(WRAPPER_LINE);
  if (!m) return null;
  const args = m[1].trim().split(/\s+/);
  return args.every((a) => LITERAL_SUITE.test(a)) ? args : null;
};

/** Reads a workflow's source: which suites it runs through the wrapper in a step that can fail, and everything it refuses. */
export function inspectWorkflow(source: string): Report {
  const named = new Set<string>();
  const problems: string[] = [];
  for (const variable of ["GITHUB_ENV", "GITHUB_PATH", "BASH_ENV"]) {
    if (source.includes(variable)) problems.push(`the workflow mentions ${variable}, which can change later steps' environment`);
  }
  const wf = parse(source) ?? {};
  for (const k of Object.keys(wf)) if (!TOP_KEYS.has(k)) problems.push(`workflow key "${k}" is not allowlisted`);
  const pr = wf.on?.pull_request;
  // Exactly [main]: GitHub reads branch patterns in order, so a later "!main" excludes main again (Codex, #1632).
  if (!pr || !Array.isArray(pr.branches) || pr.branches.length !== 1 || pr.branches[0] !== "main") {
    problems.push("the workflow must run on pull requests into main, with on.pull_request.branches exactly [main]");
  }
  for (const k of Object.keys(pr ?? {})) if (k !== "branches") problems.push(`on.pull_request.${k}: a filter would skip this workflow for some pull requests`);
  const checkEnv = (where: string, env: Record<string, unknown> | undefined) => {
    for (const k of Object.keys(env ?? {})) if (!ALLOWED_ENV.test(k) || RESERVED_ENV_PREFIX.test(k)) problems.push(`${where}: env ${k} is not allowed`);
  };
  for (const [jobId, job] of Object.entries<any>(wf.jobs ?? {})) {
    for (const k of Object.keys(job)) if (!JOB_KEYS.has(k)) problems.push(`job ${jobId}: key "${k}" is not allowlisted`);
    // Codex, #1632 round 4: on a Windows runner the default shell is pwsh, where a failing native command does not stop the step,
    // so an earlier wrapper in a multi-line block could fail and the step still pass. Only ubuntu-latest's `bash -e` is accepted.
    if (job["runs-on"] !== "ubuntu-latest") problems.push(`job ${jobId}: runs-on must be ubuntu-latest (bash -e), not ${JSON.stringify(job["runs-on"])}`);
    checkEnv(`job ${jobId}`, job.env);
    for (const [i, step] of (job.steps ?? []).entries()) {
      const where = `job ${jobId}, step ${i + 1} (${step.name ?? step.uses ?? "unnamed"})`;
      for (const k of Object.keys(step)) if (!STEP_KEYS.has(k)) problems.push(`${where}: key "${k}" is not allowlisted`);
      checkEnv(where, step.env);
      if (step.uses !== undefined && !ACTIONS.has(step.uses)) problems.push(`${where}: action ${step.uses} is not allowlisted`);
      // An action's inputs are allowlisted too: checkout takes none (a `ref:` would test some other commit than the pull request's),
      // and setup-node takes exactly the Node 22 + npm cache this file has always used.
      if (step.with !== undefined && JSON.stringify(step.with) !== JSON.stringify({ "node-version": "22", cache: "npm" })) {
        problems.push(`${where}: inputs ${JSON.stringify(step.with)} are not allowlisted`);
      }
      if (step.with !== undefined && step.uses !== "actions/setup-node@v4") problems.push(`${where}: only setup-node takes inputs`);
      if (typeof step.run !== "string") continue;
      const lines = codeLines(step.run);
      if (!step.run.includes("run-ci-batch.mjs")) {
        if (!SETUP_COMMANDS.has(step.run.trim())) problems.push(`${where}: "${step.run.trim()}" is not a wrapper step or an allowlisted setup command`);
        continue;
      }
      const bad = lines.filter((l) => !suiteArgs(l) && !WRAPPER_STEP_EXTRA_LINES.has(l));
      if (bad.length) {
        problems.push(`${where}: a wrapper step may hold only bare wrapper commands over suite paths, but has: ${bad.join(" | ")}`);
        continue; // a step that might not fail counts nothing
      }
      for (const l of lines) for (const a of suiteArgs(l) ?? []) named.add(a);
    }
  }
  return { named, problems };
}

function trackedSuites(): string[] {
  return execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter((f) => SUITE.test(f)).sort();
}

test("every tracked test suite runs in pr-validation through run-ci-batch, or is listed with why it does not", () => {
  const tracked = trackedSuites();
  // A floor, so an empty `git ls-files` (no .git in the checkout) cannot make this pass by finding nothing.
  assert.ok(tracked.length > 500, `expected 500+ tracked suites, found ${tracked.length}`);
  const { named } = inspectWorkflow(readFileSync(WORKFLOW, "utf8"));
  const missing = tracked.filter((f) => !named.has(f) && !(f in NOT_IN_PR_VALIDATION));
  assert.deepEqual(missing, [],
    "these suites are in the repository but pr-validation never runs them. A workflow of their own, filtered to\n"
    + "their own paths, does not count: it skips them whenever something else breaks them. Add each to a\n"
    + "`node server/scripts/run-ci-batch.mjs` step in " + WORKFLOW + ", or to NOT_IN_PR_VALIDATION with the reason:\n  "
    + missing.join("\n  "));
});

test("every NOT_IN_PR_VALIDATION entry is a real suite that really is not run, so the list cannot go stale", () => {
  const { named } = inspectWorkflow(readFileSync(WORKFLOW, "utf8"));
  for (const [file, why] of Object.entries(NOT_IN_PR_VALIDATION)) {
    assert.ok(existsSync(file), `${file} is excused but does not exist; remove the entry`);
    assert.ok(!named.has(file), `${file} is excused but pr-validation runs it; remove the entry`);
    assert.ok(why.trim().length > 20, `${file} needs a reason, not a placeholder`);
  }
});

test("pr-validation holds to the allowlist: nothing in it can stop a named suite from running or from failing its step", () => {
  assert.deepEqual(inspectWorkflow(readFileSync(WORKFLOW, "utf8")).problems, []);
});

/* ------------------------------------------------------------------ the inspector itself, on small workflows */

const wf = (steps: string, extra = "") => `name: t
on:
  pull_request:
    branches: [main]
jobs:
  j:
    runs-on: ubuntu-latest
${extra}    steps:
      - uses: actions/checkout@v4
${steps}`;
const ok = (source: string) => { const r = inspectWorkflow(source); assert.deepEqual(r.problems, [], source); return [...r.named].sort(); };
const refused = (source: string, pattern: RegExp) => {
  const r = inspectWorkflow(source);
  assert.ok(r.problems.some((p) => pattern.test(p)), `expected a problem matching ${pattern}, got ${JSON.stringify(r.problems)}`);
  return [...r.named].sort();
};

test("the inspector counts wrapper arguments in run values, and only there", () => {
  assert.deepEqual(ok(wf(`      - run: node server/scripts/run-ci-batch.mjs a/one.test.ts b/two.test.mjs c/three.test.cjs
      - name: block
        run: |
          # a comment line
          node server/scripts/run-ci-batch.mjs e/five.test.tsx
          node --max-old-space-size=6144 server/scripts/check-unresolved-names.mjs -p . -p scripts
      - name: mentions only/in-a-name.test.ts
        run: npm ci
`)), ["a/one.test.ts", "b/two.test.mjs", "c/three.test.cjs", "e/five.test.tsx"]);
  // Codex #1632 P2 (1): a wrapper command in a block scalar that is not a run value is not a suite run.
  assert.deepEqual(ok(wf(`      - name: x
        env:
          UNUSED_URL: |
            node server/scripts/run-ci-batch.mjs f/env.test.ts
        run: npm ci
`)), []);
});

test("the inspector refuses each way a named suite could not fail its step", () => {
  // Codex #1632 P2 (2): a trap before an unchanged wrapper turns its failure into exit 0.
  assert.deepEqual(refused(wf(`      - run: |
          trap 'exit 0' ERR
          node server/scripts/run-ci-batch.mjs g/trap.test.ts
`), /bare wrapper commands/), []);
  assert.deepEqual(refused(wf(`      - run: node server/scripts/run-ci-batch.mjs h/or.test.ts || true\n`), /bare wrapper commands/), []);
  assert.deepEqual(refused(wf(`      - run: echo node server/scripts/run-ci-batch.mjs i/echo.test.ts\n`), /bare wrapper commands/), []);
  assert.deepEqual(refused(wf(`      - run: node server/scripts/run-ci-batch.mjs j/pipe.test.ts | tee log\n`), /bare wrapper commands/), []);
  refused(wf(`      - run: node --import tsx --test k/direct.test.ts\n`), /not a wrapper step or an allowlisted setup command/);
  // Codex #1632 round 2: shell syntax inside apparent suite arguments. Bash ends the command at "#", expands "$", globs "*".
  for (const args of ["p/a.test.ts #p/b.test.ts p/c.test.ts", "'p/q.test.ts'", "p/$X.test.ts", "p/*.test.ts", "p/a.test.ts\\"]) {
    assert.deepEqual(refused(wf(`      - run: |\n          node server/scripts/run-ci-batch.mjs ${args}\n`), /bare wrapper commands/), [], args);
  }
  // Codex #1632 round 2: a later "!main" excludes main again; the filter must be exactly [main].
  refused(wf("").replace("    branches: [main]", "    branches: [main, '!main']"), /exactly \[main\]/);
  refused(wf("").replace("    branches: [main]", "    branches: ['**']"), /exactly \[main\]/);
  refused(wf(`      - run: sed -i s/exit/true/ server/scripts/run-ci-batch.mjs\n`), /bare wrapper commands/);
  refused(wf(`      - run: rm server/scripts/lib/declares-test.mjs\n`), /not a wrapper step or an allowlisted setup command/);
  for (const key of ["continue-on-error: true", "if: false", "shell: bash {0}", "working-directory: elsewhere"]) {
    refused(wf(`      - ${key}\n        run: node server/scripts/run-ci-batch.mjs l/key.test.ts\n`), /is not allowlisted/);
  }
  for (const key of ["if: false", "needs: other", "continue-on-error: true", "defaults:\n      run:\n        shell: bash {0}"]) {
    refused(wf(`      - run: node server/scripts/run-ci-batch.mjs m/job.test.ts\n`, `    ${key}\n`), /is not allowlisted/);
  }
  refused(wf(`      - run: node server/scripts/run-ci-batch.mjs n/env.test.ts\n        env:\n          NODE_OPTIONS: --require ./x.cjs\n`), /env NODE_OPTIONS/);
  refused(wf(`      - run: node server/scripts/run-ci-batch.mjs o/env.test.ts\n`, `    env:\n      BASH_ENV: /tmp/x\n`), /BASH_ENV/);
  refused(wf(`      - run: echo PATH=/tmp >> $GITHUB_PATH\n`), /GITHUB_PATH/);
  // A checkout of another ref would run every suite against code that is not the pull request's.
  refused(wf(`      - uses: actions/checkout@v4\n        with:\n          ref: main\n`), /only setup-node takes inputs|not allowlisted/);
  refused(wf(`      - uses: actions/setup-node@v4\n        with:\n          node-version: "18"\n`), /not allowlisted/);
  // Codex #1632 round 4: pwsh on Windows does not stop at a failing native command.
  for (const runner of ["windows-latest", "macos-latest", "[self-hosted]", "${{ matrix.os }}"]) {
    refused(wf(`      - run: |\n          node server/scripts/run-ci-batch.mjs r/a.test.ts\n          node server/scripts/run-ci-batch.mjs r/b.test.ts\n`).replace("runs-on: ubuntu-latest", `runs-on: ${runner}`), /runs-on must be ubuntu-latest/);
  }
  // Codex #1632 round 3: bash imports SHELLOPTS at startup, and noexec reads the wrapper without running it, exit 0.
  for (const name of ["SHELLOPTS", "BASHOPTS", "PS4", "IFS", "NODE_EXTRA_CA_CERTS", "NODE_TEST_URL", "GITHUB_TOKEN_URL"]) {
    refused(wf(`      - run: node server/scripts/run-ci-batch.mjs q/env.test.ts\n        env:\n          ${name}: x\n`), new RegExp(`env ${name} is not allowed`));
  }
  refused(wf(`      - uses: some/action@v1\n`), /action some\/action@v1/);
  refused(wf("").replace("    branches: [main]", "    branches: [main]\n    paths: ['x/**']"), /on\.pull_request\.paths/);
  refused(wf("").replace("  pull_request:\n    branches: [main]", "  push:\n    branches: [main]"), /pull requests into main/);
});
