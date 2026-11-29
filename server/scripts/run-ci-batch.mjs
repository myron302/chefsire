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
import { existsSync } from "node:fs";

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
const absent = files.filter((file) => !existsSync(file));
if (absent.length > 0) {
  console.error("");
  console.error(`run-ci-batch: ${absent.length} file(s) named in this batch DO NOT EXIST:`);
  for (const file of absent) console.error(`  - ${file}`);
  console.error("`node --test` reports these and still exits 0 when another file in the batch runs, so the");
  console.error("batch would be green with a suite silently missing. Fix the path, or remove it from the step.");
  process.exit(1);
}

if (files.length === 0) {
  console.error("run-ci-batch: no test files given");
  process.exit(1);
}

const child = spawn(
  process.execPath,
  ["--import", "tsx", "--test", "--test-concurrency=1", ...files],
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

  /*
   * A FILE THAT REGISTERS NO TESTS COUNTS AS A PASSING TEST, which made the `passed === 0` guard above
   * unreachable in the case it was written for.
   *
   * Codex found this on #1563, against my claim that a green exit here proves nothing was skipped. A
   * `.test.ts` containing only a comment makes Node count the successfully LOADED FILE as one passing test:
   * `# pass 1`, `# skipped 0`, exit 0, nothing exercised. I had read this function, traced two edge paths and
   * called the inference sound; this was the third.
   *
   * It is the same class of failure this wrapper exists to catch -- a batch green while proving nothing -- so
   * it belongs here rather than in a caveat. The detection is exact rather than a heuristic: in an aggregated
   * run Node reports each TEST by name, and a file appears as a top-level result named by its own path ONLY
   * when it registered none. Verified both ways in a two-file batch: the empty file shows as
   * `ok 1 - <path>` while the file with tests contributes only its test names.
   *
   * A file that throws on import is already a FAILURE (`not ok N - <path>`) and exits above, so this check is
   * about silence, not breakage: a renamed suite, a file whose tests all sit behind a condition that is now
   * never true, or a path in the workflow that no longer holds tests.
   */
  const quoted = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const registeredNothing = files.filter((file) => new RegExp(`^ok \\d+ - ${quoted(file)}$`, "m").test(output));
  if (registeredNothing.length > 0) {
    console.error("");
    console.error(`run-ci-batch: ${registeredNothing.length} file(s) in this batch REGISTERED NO TESTS.`);
    console.error("Node counts a file that loads without declaring any test as one passing test, so this");
    console.error("batch would otherwise be green while proving nothing about these files:");
    for (const file of registeredNothing) console.error(`  - ${file}`);
    console.error("Either the file has no tests, or every test in it sits behind a condition that is never");
    console.error("true. Both are the silent-green this wrapper exists to stop.");
    process.exit(1);
  }

  process.exit(0);
});
