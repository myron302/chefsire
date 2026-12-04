#!/usr/bin/env node
/**
 * Runs a batch of test files and fails when any test was skipped.
 *
 * Why this exists: every suite in the restored CI batches that can skip, skips for exactly one reason -- the
 * database connection string it reads was not in the environment. When that happens the suite registers a single
 * skipped placeholder, the runner exits 0, and the job turns green while asserting nothing. Three catering HTTP
 * suites did exactly that on #1522 and the PR merged before anyone noticed.
 *
 * A skipped test in these batches is therefore never a deliberate exclusion. It is a missing variable. So this
 * wrapper treats it as a failure and names the suites involved, instead of letting the batch pass quietly.
 *
 * Usage: node server/scripts/run-ci-batch.mjs <test file> [...]
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { declaresTest } from "./lib/declares-test.mjs";

const files = process.argv.slice(2);

/*
 * A FILE THE BATCH NAMES BUT THAT DOES NOT EXIST IS A SILENT GREEN, and a third distinct mechanism for it.
 *
 * `node --test` prints "Could not find '<path>'" and, when at least one OTHER file in the batch does run,
 * exits 0. Measured:
 *
 *   node --test <missing>                      -> exit 1
 *   run-ci-batch <missing>                     -> exit 1
 *   run-ci-batch <missing> <a real suite>      -> exit 0   <-- green, one suite silently not run
 *
 * So a batch loses a suite to a rename or a typo and says nothing, which is the same failure as the missing
 * connection string (#1554) and the file that registers no tests (below), by a different route.
 *
 * Nothing in the workflow triggers it today: all 514 named files exist, checked. This is here because it
 * costs one `existsSync` and the alternative is finding out from a suite that quietly stopped running.
 */
/*
 * A FILE THAT DECLARES NO TEST IS ALSO A SILENT GREEN, and this is checked STATICALLY rather than from the
 * runner's output, because the output cannot tell the two cases apart.
 *
 * The hole, which Codex found on #1563: a `.test.ts` containing only a comment makes Node count the
 * successfully LOADED FILE as one passing test, so `# pass 1`, `# skipped 0`, exit 0, nothing exercised.
 *
 * My first fix read the TAP for a top-level `ok N - <path>` and claimed that appears if and only if the file
 * registered nothing. Codex broke that in BOTH directions on #1565 and both are reproduced here:
 *
 *   - FALSE POSITIVE: a real test *named* after its own file path produces the identical line, so a valid
 *     suite was rejected. I had considered this case while writing it and dismissed it as contrived.
 *   - BYPASS: passed as `./path`, Node strips the `./` from the result name, the verbatim match misses, and
 *     the empty file exits 0 again.
 *
 * Normalising paths would fix the bypass and not the false positive, and for THIS gate a false hit is the
 * expensive direction -- it breaks CI on a valid test, exactly the asymmetry the campaign record draws
 * between this tool and `audit-assert-coverage.mjs`. So the question is asked of the SOURCE, where it has one
 * answer: does this file contain a test registration at all? That is immune to how a test is named and to how
 * the path is spelled.
 *
 * WHAT IT DOES NOT CATCH, stated because the stronger check was the one that did: a file whose only
 * registrations sit behind a condition that is never true still passes this. At runtime such a file either
 * registers a skipped placeholder -- caught by the skip check below -- or registers nothing and is counted as
 * a passing file, which this cannot see. Closing that needs the runner's own registration metadata rather
 * than either its output or the source text.
 */
const declaresNoTest = files.filter((file) => {
  if (!existsSync(file)) return false;
  try { return !declaresTest(readFileSync(file, "utf8"), file); } catch { return false; }
});

const absent = files.filter((file) => !existsSync(file));
if (absent.length > 0) {
  console.error("");
  console.error(`run-ci-batch: ${absent.length} file(s) named in this batch DO NOT EXIST:`);
  for (const file of absent) console.error(`  - ${file}`);
  console.error("`node --test` reports these and still exits 0 when another file in the batch runs, so the");
  console.error("batch would be green with a suite silently missing. Fix the path, or remove it from the step.");
  process.exit(1);
}

if (declaresNoTest.length > 0) {
  console.error("");
  console.error(`run-ci-batch: ${declaresNoTest.length} file(s) in this batch DECLARE NO TEST:`);
  for (const file of declaresNoTest) console.error(`  - ${file}`);
  console.error("Node counts a file that loads without declaring a test as one passing test, so the batch");
  console.error("would be green while proving nothing about these files. Add a test, or remove the path.");
  process.exit(1);
}

if (files.length === 0) {
  console.error("run-ci-batch: no test files given");
  process.exit(1);
}

/*
 * THE RUNTIME REGISTRATION COUNT, alongside the static check above rather than instead of it -- for now.
 *
 * The static check reads source, and every version of it has been wrong about some spelling of a test
 * registration. The runner knows exactly: `count-registrations.mjs` watches whether each file's own wrapper
 * test is reported as a result, which Node does only when the file registered nothing. (It counted
 * `test:enqueue` events per file first; Codex showed on #1565 that a test registered through an imported helper
 * carries the helper's path, so a valid suite counted as empty.) That also sees a registration behind a
 * condition that is false here, which no source reading can.
 *
 * It is REPORT-ONLY until it has been measured against every batch in the workflow, because it is STRICTER
 * than the static check on exactly that conditional shape, and each such suite is a currently-green batch
 * that would turn red. A gate whose false hits break valid suites is the expensive direction for this tool,
 * so the count of what it would flip is measured first and the switch is a separate, deliberate change.
 */
const REGISTRATION_GATE = false;
const registrationDir = mkdtempSync(join(tmpdir(), "run-ci-batch-"));
const registrationFile = join(registrationDir, "registrations.json");
const registrationReporter = fileURLToPath(new URL("./lib/count-registrations.mjs", import.meta.url));

function filesThatRegisteredNothing() {
  let counts;
  try {
    counts = JSON.parse(readFileSync(registrationFile, "utf8"));
  } catch {
    // No report at all is not evidence of anything; say so rather than guess in either direction.
    return null;
  } finally {
    rmSync(registrationDir, { recursive: true, force: true });
  }
  // A file the runner never queued has no verdict at all; that is "nothing", never "safe".
  return files.filter((file) => counts[resolve(file)] !== "registered");
}

const child = spawn(
  process.execPath,
  [
    "--import", "tsx", "--test", "--test-concurrency=1",
    // TAP to stdout is what this script parses below, and is what Node already emitted to a pipe by default.
    "--test-reporter=tap", "--test-reporter-destination=stdout",
    `--test-reporter=${registrationReporter}`, `--test-reporter-destination=${registrationFile}`,
    ...files,
  ],
  { stdio: ["inherit", "pipe", "inherit"] },
);

let output = "";
child.stdout.on("data", (chunk) => {
  const text = String(chunk);
  output += text;
  process.stdout.write(text);
});

/**
 * What failed, printed LAST, because last is the only place anyone can read.
 *
 * A job's log is fetched as a tail, and these jobs end with the postgres service container dumping its own log
 * -- hundreds of lines of constraint violations that the constraint tests caused on purpose. The actual
 * `not ok` line sits thousands of lines above that and is unreachable without downloading the whole log. On
 * 2026-11-28 batch 7 of 17 failed once, passed on a sibling PR at the same base eight minutes later, and could
 * not be named at all for that reason: five local reruns could not reproduce it, and the one record of which
 * test it was could not be read.
 *
 * A flake nobody can name is a flake nobody fixes, and that is the same damage as a suite asserting nothing.
 * So the names go at the very end of the job log, after everything else, where a 40-line tail still has them.
 */
function summariseFailures(tap) {
  const lines = tap.split("\n");
  const failures = [];
  for (let i = 0; i < lines.length; i += 1) {
    // Codex on #1538: the first version anchored at the start of the line, and Node INDENTS a child's TAP
    // result under its parent. So a failing `t.test()` inside another test was invisible, and the summary
    // named only the parent -- located at the parent's declaration, not at the line that failed. That left
    // exactly the hole this function exists to close. Indentation is now part of the match, and the depth it
    // gives is what bounds the search for the failure's own YAML block.
    const failed = /^(\s*)not ok (\d+) - (.+)$/.exec(lines[i]);
    if (!failed) continue;
    const [, indent, , name] = failed;
    let location = "";
    for (let j = i + 1; j < Math.min(i + 40, lines.length); j += 1) {
      // Stop at the next result AT THIS DEPTH OR SHALLOWER: a deeper one belongs to a child, and its own
      // location would be attributed to this failure.
      const sibling = /^(\s*)(not ok|ok) /.exec(lines[j]);
      if (sibling && sibling[1].length <= indent.length) break;
      const found = /^\s*location:\s*'?([^'\n]+?)'?\s*$/.exec(lines[j]);
      if (found) { location = found[1]; break; }
    }
    failures.push({ name, location, depth: indent.length });
  }
  // Every failure is reported, parents included: a parent fails because a child did, and naming both says
  // which outer test the failing child was inside. The child comes first because Node prints it first, and
  // the output indents by depth so the nesting is visible rather than implied.
  return failures;
}

child.on("close", (code, signal) => {
  if (signal) {
    console.error(`run-ci-batch: runner terminated by ${signal}`);
    process.exit(1);
  }

  const registeredNothing = filesThatRegisteredNothing();

  if (code !== 0) {
    const failures = summariseFailures(output);
    console.error("");
    console.error("================ run-ci-batch: FAILED TESTS IN THIS BATCH ================");
    if (failures.length === 0) {
      // Exit code without a `not ok` line: a crash, an unhandled rejection, or a suite that died on import.
      console.error("The runner exited non-zero but printed no `not ok` line. That usually means a suite failed");
      console.error("to load, or the process died outside a test. The batch was:");
      for (const file of files) console.error(`  - ${file}`);
    } else {
      for (const failure of failures) {
        const pad = " ".repeat(failure.depth);
        console.error(`  ${pad}FAILED: ${failure.name}`);
        if (failure.location) console.error(`  ${pad}        at ${failure.location}`);
      }
    }
    console.error("=========================================================================");
    process.exit(code ?? 1);
  }

  // Node's runner prints "# skipped N" in the summary, not "# skip N".
  const skipped = Number(/^# skipped (\d+)$/m.exec(output)?.[1] ?? 0);
  const passed = Number(/^# pass (\d+)$/m.exec(output)?.[1] ?? 0);

  if (skipped > 0) {
    // Name the suites so the fix is obvious: the skip reason is printed by each suite above this line.
    const names = [...output.matchAll(/^# Subtest: (.+)$/gm)].map((m) => m[1]);
    console.error("");
    console.error(`run-ci-batch: ${skipped} test(s) were SKIPPED, so this batch proved less than it appears to.`);
    console.error("In these batches a skip means a database connection string was missing from the job");
    console.error("environment, not a deliberate exclusion. Set the name the suite reads, then re-run.");
    console.error(`Suites in this batch: ${names.join(", ")}`);
    process.exit(1);
  }

  if (passed === 0) {
    console.error("");
    console.error("run-ci-batch: the batch reported zero passing tests. Nothing was exercised.");
    process.exit(1);
  }

  // Printed last so a log tail has it. The marker is fixed text so every batch's report can be collected.
  if (registeredNothing === null) {
    console.error("run-ci-batch: REGISTRATION-COUNT unavailable -- the counting reporter wrote nothing");
    if (REGISTRATION_GATE) process.exit(1);
  } else if (registeredNothing.length > 0) {
    console.error("");
    for (const file of registeredNothing) console.error(`run-ci-batch: REGISTERED-NOTHING ${file}`);
    console.error(`run-ci-batch: ${registeredNothing.length} file(s) loaded and registered no test at runtime. Node`);
    console.error("counts each as one passing test, so this batch proves nothing about them.");
    if (REGISTRATION_GATE) process.exit(1);
    console.error("(report only: REGISTRATION_GATE is off until every batch has been measured)");
  } else {
    console.error(`run-ci-batch: REGISTRATION-COUNT ok -- all ${files.length} file(s) registered at least one test`);
  }

  process.exit(0);
});
