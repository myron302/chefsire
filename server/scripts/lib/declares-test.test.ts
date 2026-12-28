/**
 * The corpus IS the test.
 *
 * `run-ci-batch.mjs` fails a batch that names a file declaring no test, because Node counts a file that loads
 * without declaring one as a passing test — so such a batch goes green while proving nothing. Three versions
 * of that predicate were wrong, each about a different spelling of "this file registers a test", and each was
 * green against fixtures when it shipped. The third rejected ten real suites and turned two CI jobs red.
 *
 * Fixtures cannot catch that class of error: whoever writes the predicate writes the fixtures from the same
 * assumptions. So the guard that matters is this one — run the predicate over EVERY file the workflow names
 * and require that none is rejected. A suite added later with a fourth registration style fails here, in its
 * own pull request, with a message naming it, instead of turning a postgres job red thirty minutes in.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { declaresTest, registrationAliases, filesNamedByWorkflow } from "./declares-test.mjs";

const WORKFLOW = ".github/workflows/pr-validation.yml";

test("every test file the workflow names declares a test, by this predicate", () => {
  const named = filesNamedByWorkflow(readFileSync(WORKFLOW, "utf8"));
  // A floor, so a broken extractor cannot make this pass by finding nothing. The count only grows.
  assert.ok(named.length > 450, `expected the workflow to name 450+ test files, found ${named.length}`);
  const rejected = named.filter((file) => existsSync(file) && !declaresTest(readFileSync(file, "utf8")));
  assert.deepEqual(rejected, [],
    `run-ci-batch would fail these real suites as declaring no test. Either they use a registration style the\n`
    + `predicate does not recognise -- add it to declares-test.mjs -- or they genuinely declare none:\n  `
    + rejected.join("\n  "));
});

test("every file the workflow names exists, because a missing one is silently skipped", () => {
  // `node --test` reports a missing file and still exits 0 when another file in the batch runs, so a rename
  // that misses the workflow costs a suite silently. run-ci-batch now refuses it; this says the workflow is
  // currently consistent, and is the cheaper place to find out.
  const named = filesNamedByWorkflow(readFileSync(WORKFLOW, "utf8"));
  assert.deepEqual(named.filter((file) => !existsSync(file)), []);
});

test("the alias form this repository actually uses is recognised", () => {
  // `const postgresTest = adminUrl ? test : test.skip;` is the dominant postgres gate here, and the version
  // of the predicate that missed it rejected ten real suites.
  const src = `import test from "node:test";\nconst postgresTest = adminUrl ? test : test.skip;\npostgresTest("x", () => {});\n`;
  assert.equal(declaresTest(src), true);
  assert.deepEqual([...registrationAliases(src)], ["postgresTest"]);
});

test("a file that declares nothing is still rejected, and a test named after its own path is not", () => {
  assert.equal(declaresTest("// nothing here\n"), false, "the case this check exists for");
  assert.equal(declaresTest(`import test from "node:test";\ntest("server/x.test.ts", () => {});\n`), true,
    "a test NAMED after a path is a real test; the first version of this predicate rejected it");
});

/*
 * NON-CODE TEXT MUST NOT SATISFY THE PREDICATE. Codex's fourth finding against this file, and the first that
 * was a MISS rather than a false positive: a suite whose registrations are commented out instead of deleted
 * was accepted, so a file registering nothing passed the check meant to catch exactly that. The corpus
 * assertion could not help -- it only looks for rejections, and this is an acceptance.
 *
 * That is what moved this predicate from text matching to the parse tree. Comments, string literals and names
 * that merely contain "test" are all free once a parser is doing the reading, which is the same conclusion
 * `audit-ci-skips.mjs` reached about its own regexes.
 */
test("registrations that are commented out do not count", () => {
  assert.equal(declaresTest(`// test('temporarily disabled', () => {});\n`), false,
    "a commented-out registration registers nothing");
  assert.equal(declaresTest(`/* test("disabled", () => {}); */\n`), false, "block comments too");
  assert.equal(declaresTest(`import test from "node:test";\n// test("old", () => {});\ntest("live", () => {});\n`), true,
    "but a real registration beside a commented-out one still counts");
});

test("a registration inside a string literal does not count", () => {
  assert.equal(declaresTest(`const sample = "test(\\"x\\", () => {})";\n`), false,
    "text that looks like a call but is data");
  assert.equal(declaresTest(`const name = "describe";\n`), false, "a runner NAME as a string is not a call");
});

test("a function whose name merely contains a runner word is not a registration", () => {
  assert.equal(declaresTest(`function testHelper() {}\ntestHelper();\n`), false,
    "`testHelper()` is not `test()`; the regex version depended on a lookbehind for this");
  assert.equal(declaresTest(`latest();\n`), false, "nor is `latest()`");
});

test("a runner imported under another name is recognised -- Codex's P2 on #1565", () => {
  assert.equal(declaresTest(`import { test as check } from "node:test";\ncheck("x", () => {});\n`), true,
    "the renamed named import Codex reproduced");
  assert.equal(declaresTest(`import * as nt from "node:test";\nnt.test("x", () => {});\n`), true, "a namespace import");
  assert.equal(declaresTest(`import { describe as group, it } from "node:test";\ngroup("g", () => { it("a", () => {}); });\n`), true);
  assert.equal(declaresTest(`import { mock } from "node:test";\nmock.fn();\n`), false,
    "importing something else from the runner is not a registration");
});

test("a quoted workflow step still yields its last path -- Codex's P2 on #1565", () => {
  const yaml = [
    `        run: 'node server/scripts/run-ci-batch.mjs server/a.test.ts server/b.test.ts'`,
    `        run: "node --import tsx --test client/c.test.tsx"`,
    `        run: node server/scripts/run-ci-batch.mjs server/d.test.ts`,
  ].join("\n");
  assert.deepEqual(filesNamedByWorkflow(yaml), ["client/c.test.tsx", "server/a.test.ts", "server/b.test.ts", "server/d.test.ts"]);
});
