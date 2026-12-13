/**
 * The gate's own soundness, in both directions.
 *
 * `audit-assert-coverage.mjs` fails CI on any test block that reaches no assertion, which makes it a thing
 * other people's work depends on being right. Codex reviewed the first version of it on #1540 and found two
 * ways it was wrong, and both were real -- reproduced before being fixed:
 *
 *   1. Any options object carrying a `skip` property at all was excluded, whatever the value. So
 *      `test("x", { skip: false }, () => {})`, which Node RUNS, asserted nothing and passed the gate. The same
 *      went for `{ skip: !process.env.SOME_URL }`, the shape a dozen suites here use to skip without a
 *      database: outside CI they skip, and in CI they run, and the gate could not see them where it counted.
 *   2. Same-file helpers were collected into one name-keyed map, so the last declaration of a name won. An
 *      empty block passed because an unrelated block's same-named helper asserted, and a legitimate test
 *      reading through an outer helper was rejected because some later block declared an empty one.
 *
 * Each case below is a fixture written to a temporary directory -- NOT into the repository, where the
 * repository-wide scan would pick the fixtures up as real suites -- and the script is run over it as a
 * subprocess, the way CI runs it. A fixture that should be flagged and a fixture that should not are both
 * asserted, because a gate that flags everything and a gate that flags nothing fail in the same way.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const SCRIPT = join(process.cwd(), "server/scripts/audit-assert-coverage.mjs");

type Run = {
  hits: { file: string; title: string }[];
  viaCallback: { file: string; title: string }[];
  unrecognised: string[];
  status: number;
};

/** Run the auditor over one fixture source and return what it decided. */
function audit(source: string, { ci = false, ext = "ts" }: { ci?: boolean; ext?: string } = {}): Run {
  const dir = mkdtempSync(join(tmpdir(), "assert-coverage-fixture-"));
  try {
    writeFileSync(join(dir, `fixture.test.${ext}`), source);
    const args = [SCRIPT, "--json", dir];
    if (ci) args.push("--ci");
    let status = 0;
    let stdout = "";
    try {
      stdout = execFileSync(process.execPath, args, { cwd: process.cwd(), encoding: "utf8" });
    } catch (err) {
      const e = err as { status?: number; stdout?: string };
      status = e.status ?? -1;
      stdout = e.stdout ?? "";
    }
    const parsed = JSON.parse(stdout) as {
      hits: { file: string; title: string }[];
      viaCallback: { file: string; title: string }[];
      unrecognised: string[];
    };
    return { hits: parsed.hits, viaCallback: parsed.viaCallback ?? [], unrecognised: parsed.unrecognised, status };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const titles = (r: Run) => r.hits.map((h) => h.title).sort();

test("a block asserting directly is not flagged", () => {
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    test("direct", () => { assert.equal(1, 1); });
  `);
  assert.deepEqual(titles(r), []);
});

test("a block with nothing in it is flagged", () => {
  const r = audit(`
    import test from "node:test";
    test("empty", () => {});
  `);
  assert.deepEqual(titles(r), ["empty"]);
});

test("an assertion reached through a same-file helper is not flagged", () => {
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    const arrowHelper = (n: number) => { assert.ok(n > 0); };
    function declaredHelper() { assert.equal(1, 1); }
    function oneMoreHop() { declaredHelper(); }
    test("via arrow", () => { arrowHelper(1); });
    test("via declaration", () => { declaredHelper(); });
    test("via two hops", () => { oneMoreHop(); });
    test("via rejects", async () => { await assert.rejects(async () => { throw new Error("x"); }); });
  `);
  assert.deepEqual(titles(r), []);
});

/* ---- Codex finding 1: only an unconditional skip may be excluded ---- */

test("skip: true and a string skip reason are excluded", () => {
  const r = audit(`
    import test from "node:test";
    test("off for good", { skip: true }, () => {});
    test("off with a reason", { skip: "no database here" }, () => {});
    test.skip("off by member call", () => {});
  `);
  assert.deepEqual(titles(r), []);
});

test("skip: false asserts nothing and Node runs it, so it is flagged", () => {
  const r = audit(`
    import test from "node:test";
    test("runs despite the skip property", { skip: false }, () => {});
  `);
  assert.deepEqual(
    titles(r),
    ["runs despite the skip property"],
    "the first version of the gate excluded any object with a skip property, whatever its value",
  );
});

test("a conditional skip is flagged, because in CI the condition is false and the block runs", () => {
  const r = audit(`
    import test from "node:test";
    const noDb = !process.env.SOME_TEST_URL;
    test("conditionally skipped", { skip: noDb }, () => {});
    test("shorthand skip", { skip: noDb }, () => {});
  `);
  assert.deepEqual(titles(r), ["conditionally skipped", "shorthand skip"]);
});

/* ---- Codex finding 2: helpers resolve to their lexical binding ---- */

test("an empty block is flagged even when an unrelated block has an asserting helper of the same name", () => {
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    test("empty through a shadowed name", () => {
      const verify = () => { /* nothing */ };
      verify();
    });
    test("unrelated, and its own verify does assert", () => {
      const verify = () => { assert.equal(1, 1); };
      verify();
    });
  `);
  assert.deepEqual(
    titles(r),
    ["empty through a shadowed name"],
    "a flat name-keyed helper map let the later declaration vouch for the earlier block",
  );
});

test("a block reading through an asserting outer helper is not flagged when a later block shadows the name", () => {
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    const verify = (n: number) => { assert.equal(n, n); };
    test("legitimately asserts through the outer helper", () => { verify(1); });
    test("declares an empty verify of its own and asserts directly", () => {
      const verify = () => { /* nothing */ };
      verify();
      assert.ok(true);
    });
  `);
  assert.deepEqual(
    titles(r),
    [],
    "the same flat map rejected a valid test because an unrelated inner declaration won the name",
  );
});

/* ---- Alias resolution, and the honest denominator ---- */

test("a block declared through a local alias of test is examined, not invisible", () => {
  const r = audit(`
    import test from "node:test";
    const url = process.env.SOME_TEST_URL;
    const postgresTest = url ? test : test.skip;
    postgresTest("empty, declared through an alias", () => {});
  `);
  assert.deepEqual(titles(r), ["empty, declared through an alias"]);
  assert.deepEqual(r.unrecognised, [], "the alias is resolved, so the file counts as examined");
});

test("a file whose test-declaring call is not recognised is reported rather than counted as clean", () => {
  const r = audit(`
    import { test } from "node:test";
    const wrapped = (...args: unknown[]) => (test as unknown as (...a: unknown[]) => void)(...args);
    wrapped("invisible to the detector", () => {});
  `);
  assert.deepEqual(titles(r), []);
  assert.equal(r.unrecognised.length, 1, "an unexamined file must not read as an examined one");
});

/* ---- Codex's second round, on the fixed version: three more holes, all reproduced first ---- */

test("a parameter shadowing a helper name stops the search, so the block reads as empty", () => {
  // Node runs this and passes while asserting nothing -- confirmed with a probe. The `verify()` inside `run`
  // is the PARAMETER, whose value comes from the call site, and the first fix walked past it to the unrelated
  // outer `verify`, which asserts. "Not declared here" and "bound here to something I cannot follow" had to
  // stop being the same answer.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function verify() { assert.fail("unused"); }
    function run(verify: () => void) { verify(); }
    test("empty through a shadowing parameter", () => run(() => {}));
  `);
  assert.deepEqual(titles(r), ["empty through a shadowing parameter"]);
});

test("a destructured parameter shadows just as a plain one does", () => {
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    const verify = () => { assert.fail("unused"); };
    function run({ verify }: { verify: () => void }) { verify(); }
    test("empty through a destructured parameter", () => run({ verify: () => {} }));
  `);
  assert.deepEqual(titles(r), ["empty through a destructured parameter"]);
});

test("a binding that is not a literal function shadows the outer helper of the same name", () => {
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function verify() { assert.fail("unused"); }
    const make = () => () => {};
    test("empty through a non-literal binding", () => {
      const verify = make();
      verify();
    });
  `);
  assert.deepEqual(titles(r), ["empty through a non-literal binding"]);
});

test("a helper still resolves when nothing shadows it", () => {
  // The other direction of the same change: stopping at bindings must not stop at every call.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function verify() { assert.equal(1, 1); }
    function run(fn: () => void) { fn(); verify(); }
    test("asserts through an unshadowed helper", () => run(() => {}));
  `);
  assert.deepEqual(titles(r), []);
});

test("a spread after a literal skip makes the skip conditional, so the block is audited", () => {
  // Node runs this and reports `ok`, not `# SKIP` -- confirmed. A later spread wins, so a check that looked
  // for a literal `skip: true` anywhere in the object excused a block that executes.
  const r = audit(`
    import test from "node:test";
    const options = { skip: false };
    test("empty, and the spread turns the skip off", { skip: true, ...options }, () => {});
  `);
  assert.deepEqual(titles(r), ["empty, and the spread turns the skip off"]);
});

test("a spread BEFORE a literal skip cannot override it, so that block is still excluded", () => {
  const r = audit(`
    import test from "node:test";
    const options = { skip: false };
    test("off for good", { ...options, skip: true }, () => {});
  `);
  assert.deepEqual(titles(r), [], "the later literal wins, so this one really is skipped");
});

test("JavaScript suites are discovered, not silently passed over", () => {
  // The extension filter matched only ts/tsx/mts, so three suites the workflow executes -- two .mjs and one
  // .cjs -- were never opened, and removing every assertion from one left the gate green. They were kept out
  // of the unrecognised report too, so the tool could not even tell on itself about them.
  for (const ext of ["mjs", "cjs", "js"]) {
    const r = audit(`
      import test from "node:test";
      test("empty ${ext} suite", () => {});
    `, { ext });
    assert.deepEqual(titles(r), [`empty ${ext} suite`], `a .${ext} suite must be scanned`);
  }
});

/* ---- Codex's third round: three more, every one a thing the tool could not see ---- */

test("a method that merely shares a name with an assertion is not one", () => {
  // `String.prototype.match` is not `assert.match`. Node runs this and it asserts nothing. A real suite,
  // sample-post-counts.postgres.test.ts, calls `seed.match(...)` for setup, so deleting its actual assertion
  // would have left the block reading as covered.
  const r = audit(`
    import test from "node:test";
    test("empty, but match looks like an assertion", () => {
      "anything".match(/missing/);
    });
  `);
  assert.deepEqual(titles(r), ["empty, but match looks like an assertion"]);
});

test("a matcher chained onto an assertion API still counts", () => {
  // The other direction of the receiver change: tightening must not reject expect-style chains.
  //
  // My first version of this fixture asserted that `(globalThis as any).assert(1)` counts, and it does not.
  // That was a WRONG EXPECTATION rather than a defect: the receiver of that call is `globalThis`, and the
  // whole point of the change is that the receiver decides. Recorded here rather than quietly deleted,
  // because a reader will otherwise wonder whether the rule is too strict. It is strict in the safe
  // direction -- an unrecognised receiver makes a block read as empty, which is a question in the report.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    declare const expect: (v: unknown) => { toBe: (v: unknown) => void; not: { toBe: (v: unknown) => void } };
    test("expect chain", () => { expect(1).toBe(1); });
    test("longer expect chain", () => { expect(1).not.toBe(2); });
    test("bare assert call", () => { assert(1); });
  `);
  assert.deepEqual(titles(r), []);
});

test("a computed key that cannot be read voids the skip decision", () => {
  // `{ skip: true, [key]: false }` with a computed key: Node runs it, and a later property wins.
  const r = audit(`
    import test from "node:test";
    const key = ["skip"].join("");
    test("empty, and a computed key turns the skip off", { skip: true, [key]: false }, () => {});
  `);
  assert.deepEqual(titles(r), ["empty, and a computed key turns the skip off"]);
});

test("a computed key that IS readable is read, not treated as unknown", () => {
  const r = audit(`
    import test from "node:test";
    test("off for good", { ["skip"]: true }, () => {});
  `);
  assert.deepEqual(titles(r), [], "a string-literal computed key is as good as a plain one");
});

test("an assertion in a helper that nothing calls does not count", () => {
  // The worst of the five in this file: deleting a helper's INVOCATION did not trip the gate as long as the
  // definition stayed inside the test body.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    test("empty, with an assertion in a helper nothing calls", () => {
      function unused() { assert.fail("never called"); }
    });
  `);
  assert.deepEqual(titles(r), ["empty, with an assertion in a helper nothing calls"]);
});

test("a callback handed straight to a call is still followed", () => {
  // The over-correction direction. Refusing to look inside any function would reject most of this repository:
  // forEach callbacks, assert.rejects bodies and promise executors all run.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    test("asserts inside a forEach callback", () => {
      [1, 2].forEach((n) => { assert.ok(n > 0); });
    });
    test("asserts inside an assert.rejects body", async () => {
      await assert.rejects(async () => { throw new Error("x"); });
    });
    test("asserts inside a promise executor", async () => {
      await new Promise<void>((resolve) => { assert.ok(true); resolve(); });
    });
    test("asserts through a named helper it does call", () => {
      const verify = () => { assert.equal(1, 1); };
      verify();
    });
  `);
  assert.deepEqual(titles(r), [], "every one of these runs its callback");
});

/* ---- Codex's fourth round: calling a property of a helper, and registering a callback ---- */

test("calling a property of a helper is not calling the helper", () => {
  // `verify.bind(null)` and `verify.toString()` run no assertion. Splitting the callee at the first dot
  // treated both as invocations, so replacing a real call with either silently bypassed the gate.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function verify() { assert.fail("not invoked"); }
    test("only binds the helper", () => { verify.bind(null); });
    test("only stringifies the helper", () => { verify.toString(); });
    test("actually calls it", () => { verify(); });
  `);
  assert.deepEqual(titles(r), ["only binds the helper", "only stringifies the helper"]);
});

test("a callback a same-file helper calls by position is followed", () => {
  // The commonest shape here: a helper that sets up, calls what it was given, and tears down. This is a
  // resolved invocation, so it must NOT be reported -- and the parameter position matters, which the second
  // block checks: `ignoresIt` never calls `before`, so an assertion only there is not reached.
  //
  // My first version of this test expected the second block to be a HARD hit, and it is soft. That is the
  // design and not a defect, but the design is weaker here than it could be: an assertion is reachable by
  // SOME route, so the two-pass split files it as soft -- even though in this case the tool positively knows
  // the parameter is never called, which is stronger evidence than "an API I cannot resolve". Distinguishing
  // those would mean tracking WHY the strict pass failed. Recorded rather than hidden, because a reader
  // comparing this test against the header will otherwise think one of them is wrong.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function withKeys(key: string, unused: undefined, fn: () => void) { fn(); }
    function ignoresIt(before: () => void, fn: () => void) { fn(); }
    test("asserts inside a helper-invoked callback", () => {
      withKeys("k", undefined, () => { assert.ok(true); });
    });
    test("asserts only in the argument the helper never calls", () => {
      ignoresIt(() => { assert.fail("never called"); }, () => {});
    });
  `);
  assert.deepEqual(titles(r), [], "the helper-invoked callback is followed, so neither is a hard hit");
  assert.deepEqual(
    r.viaCallback.map((h) => h.title),
    ["asserts only in the argument the helper never calls"],
    "the argument the helper never calls is reported in the soft category",
  );
});

test("a callback merely registered is reported apart, and does not fail the gate", () => {
  // Codex is right that registering is not calling, and the strict rule that closes it reports 276 blocks on
  // this repository -- most of them legitimate, because the callback goes through a value no parser can
  // follow. A 276-hit gate gets skimmed, and then its real hits get skimmed too. So this is reported in its
  // own category and --ci stays clean. The header explains the trade in full.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    import { EventEmitter } from "node:events";
    test("the listener is never called", () => {
      const emitter = new EventEmitter();
      emitter.on("never-emitted", () => { assert.fail("not invoked"); });
    });
  `, { ci: true });
  assert.deepEqual(titles(r), [], "not a hit: an assertion is reachable by some route");
  assert.deepEqual(
    r.viaCallback.map((h) => h.title),
    ["the listener is never called"],
    "but it is reported as reachable only through a callback this tool cannot resolve",
  );
  assert.equal(r.status, 0, "the soft category must not fail the build");
});

test("a block that reaches no assertion by any route still fails the gate", () => {
  const r = audit(`
    import test from "node:test";
    test("empty", () => {});
  `, { ci: true });
  assert.deepEqual(titles(r), ["empty"]);
  assert.deepEqual(r.viaCallback, []);
  assert.equal(r.status, 1);
});

/* ---- Codex's fifth round: binding an assertion, and a callback passed by name ---- */

test("binding an assertion is not making one, but .call still is", () => {
  // `assert.equal.bind(null, 1, 2)` is rooted at `assert`, so reducing the chain to its root counted it.
  // Node runs the block and asserts nothing. `call` and `apply` DO execute, so they must still count --
  // which is the half that stops this becoming "reject anything with a dot in it".
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    test("only binds an assertion", () => { assert.equal.bind(null, 1, 2); });
    test("only stringifies an assertion", () => { assert.equal.toString(); });
    test("calls one through .call", () => { assert.equal.call(null, 1, 1); });
    test("calls one through .apply", () => { assert.equal.apply(null, [1, 1]); });
  `);
  assert.deepEqual(titles(r), ["only binds an assertion", "only stringifies an assertion"]);
});

test("an asserting callback passed BY NAME at a position that runs is not a hit", () => {
  // The only one of the twelve findings that was a false POSITIVE, and so the only one that would have
  // broken someone's build: extracting an inline callback into a same-file helper made a passing test fail
  // the gate. The positional analysis knew argument zero runs; walking the identifier never reached its body.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function run(cb: () => void) { cb(); }
    const verify = () => { assert.ok(true); };
    function silent() { /* nothing */ }
    test("valid: an asserting named callback at an invoked position", () => run(verify));
    test("empty: a named callback that asserts nothing", () => run(silent));
  `, { ci: true });
  assert.deepEqual(titles(r), ["empty: a named callback that asserts nothing"]);
  assert.equal(r.status, 1, "the empty one is still a hit");
});

test("a named asserting callback at a position the helper never calls does not count", () => {
  // The position has to matter here too, not just for inline arrows. Without this the resolver would clear a
  // block because SOME argument happens to name an asserting function, whether or not the helper calls it --
  // which is the round-three mistake (an assertion in a helper nothing calls) wearing an identifier.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function ignoresIt(before: () => void, fn: () => void) { fn(); }
    const asserter = () => { assert.ok(true); };
    test("the asserting callback goes to the argument never called", () => {
      ignoresIt(asserter, () => {});
    });
  `);
  assert.deepEqual(titles(r), ["the asserting callback goes to the argument never called"]);
});

/* ---- Codex's sixth round: both of these were false positives that failed CI on correct code ---- */

test("a helper invoked through .call or .apply is reached, while bind and toString are not", () => {
  // Round five restricted helper resolution to bare identifiers so that `verify.bind(null)` would stop
  // counting -- and over-corrected into failing CI on two forms that genuinely run the helper.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function verify() { assert.ok(true); }
    test("valid through .call", () => { verify.call(null); });
    test("valid through .apply", () => { verify.apply(null, []); });
    test("empty through .bind", () => { verify.bind(null); });
    test("empty through .toString", () => { verify.toString(); });
  `, { ci: true });
  assert.deepEqual(titles(r), ["empty through .bind", "empty through .toString"]);
  assert.equal(r.status, 1, "the two that never run the body are still hits");
});

test("a named callback handed to an API we cannot resolve is soft, not a build failure", () => {
  // `emitter.once("ready", verify); emitter.emit("ready")` runs the assertion. The gate failed CI on it while
  // the INLINE-listener version was correctly soft, so extracting an inline listener into a named one broke
  // the build. Ignorance about an API belongs in the soft category; it is not knowledge that nothing runs.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    import { EventEmitter } from "node:events";
    const verify = () => { assert.ok(true); };
    test("a named listener that is actually emitted", () => {
      const emitter = new EventEmitter();
      emitter.once("ready", verify);
      emitter.emit("ready");
    });
  `, { ci: true });
  assert.deepEqual(titles(r), [], "an unresolved API is ignorance, not a hard hit");
  assert.deepEqual(r.viaCallback.map((h) => h.title), ["a named listener that is actually emitted"]);
  assert.equal(r.status, 0);
});

test("a resolved helper that demonstrably ignores the argument is still a hard hit", () => {
  // The other side of the same change, and the line between the two: here the tool can READ that the
  // parameter is never called, so "nothing runs" is knowledge rather than ignorance, and it stays hard.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function ignoresIt(before: () => void, fn: () => void) { fn(); }
    const asserter = () => { assert.ok(true); };
    test("the asserting callback goes to the argument never called", () => {
      ignoresIt(asserter, () => {});
    });
  `, { ci: true });
  assert.deepEqual(titles(r), ["the asserting callback goes to the argument never called"]);
  assert.equal(r.status, 1);
});

/* ---- The gate itself ---- */

test("--ci exits non-zero on a hit and zero without one", () => {
  const bad = audit(`
    import test from "node:test";
    test("empty", () => {});
  `, { ci: true });
  assert.equal(bad.status, 1, "a block that cannot fail must fail the build");

  const good = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    test("fine", () => { assert.ok(true); });
  `, { ci: true });
  assert.equal(good.status, 0);
});

test("call and apply deliver arguments at the helper's own positions, not the call site's", () => {
  // Codex on #1540. `run.call(null, verify)` writes `null` first, so matching the helper's parameter indexes
  // against the call site's arguments was off by one through `.call`, and `.apply` does not pass its arguments
  // positionally at all. Every block here runs its assertion, so none may be a hard hit.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function run(cb: () => void) { cb(); }
    test("through call", () => { run.call(null, () => { assert.ok(true); }); });
    test("through apply", () => { run.apply(null, [() => { assert.ok(true); }]); });
  `);
  assert.deepEqual(titles(r), [], "both forms run the callback");
});

test("apply with an unreadable argument list is unknown, not wrong", () => {
  // The arguments are built elsewhere, so which position the callback lands in cannot be read. That is
  // ignorance, and ignorance belongs in the soft category rather than in a build failure.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function run(cb: () => void) { cb(); }
    const args: [() => void] = [() => { assert.ok(true); }];
    test("through apply with a variable", () => { run.apply(null, args); });
  `);
  assert.deepEqual(titles(r), [], "an unreadable argument list must not fail the build");
});

test("a parameter called only inside an uncalled nested function is not treated as invoked", () => {
  // Codex on #1540: the parameter walk descended into nested declarations, so `function run(cb) { function
  // unused() { cb(); } }` read cb as invoked and the block as asserting. Nothing calls `unused`, so nothing
  // asserts, and the block must be reported.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function run(cb: () => void) { function unused() { cb(); } }
    test("nothing actually asserts here", () => {
      run(() => { assert.fail("never called"); });
    });
  `);
  assert.ok(
    titles(r).includes("nothing actually asserts here") ||
      r.viaCallback.some((h) => h.title === "nothing actually asserts here"),
    "the block must be reported in one category or the other, never treated as asserting",
  );
});

test("a parameter called inside a nested function that IS called stays readable", () => {
  // The other direction of the same fix. Here `go()` runs, so `cb` really is invoked; refusing to look inside
  // would have made a genuinely asserting test a hard hit.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function run(cb: () => void) { function go() { cb(); } go(); }
    test("this one does assert", () => { run(() => { assert.ok(true); }); });
  `);
  assert.deepEqual(titles(r), [], "a called nested function must not produce a hard hit");
});

/*
 * Blocks in NEITHER report, found 2026-12-11 by answering the question left on #1540: "is there any case
 * left where a vacuous block appears in neither category?" There were three shapes. Each was run under
 * `node --test` first and Node passed it, so each is a block that runs, asserts nothing, and was invisible.
 * The tool returned no block at all for them -- not a hit, not soft, not counted -- so a file holding one
 * beside an ordinary block looked fully covered.
 */

const softTitles = (r: Run) => r.viaCallback.map((h) => h.title).sort();

test("a block whose body is a same-file function by NAME is audited through it, in both directions", () => {
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function empty() {}
    function checks() { assert.equal(1, 1); }
    test("named empty body", empty);
    test("named asserting body", checks);
  `);
  assert.deepEqual(titles(r), ["named empty body"]);
  assert.deepEqual(softTitles(r), []);
});

test("a test call with no function at all is a hard hit, because Node runs it as a no-op that passes", () => {
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    test("control", () => { assert.equal(1, 1); });
    test("no function");
    test("options and no function", { timeout: 1000 });
    test("skipped and no function", { skip: true });
  `);
  assert.deepEqual(titles(r), ["no function", "options and no function"]);
});

test("a body this tool cannot resolve is reported soft, not dropped", () => {
  const r = audit(`
    import test from "node:test";
    import { imported } from "./elsewhere";
    const table = { run() {} };
    test("imported body", imported);
    test("property body", table.run);
  `);
  assert.deepEqual(titles(r), []);
  assert.deepEqual(softTitles(r), ["imported body", "property body"]);
});

test("node:test imported under another name is still read as test, including beside a plain import", () => {
  const r = audit(`
    import test, { test as spec, it as check } from "node:test";
    import nodeTest from "node:test";
    import * as nt from "node:test";
    import assert from "node:assert/strict";
    test("plain control", () => { assert.equal(1, 1); });
    spec("renamed empty", () => {});
    check("renamed it empty", () => {});
    nodeTest("default-name empty", () => {});
    nt.test("namespace empty", () => {});
    nt.it.only("namespace it.only empty", () => {});
    nt.test("namespace asserting", () => { assert.equal(1, 1); });
    nt.test.skip("namespace skipped", () => {});
  `);
  assert.deepEqual(titles(r), [
    "default-name empty", "namespace empty", "namespace it.only empty", "renamed empty", "renamed it empty",
  ]);
  assert.deepEqual(r.unrecognised, []);
});

test("a RegExp's .test is not a test block, so the root check keeps it from reading as one with no body", () => {
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    const re = /x/;
    /x/.test("x");
    re.test("x");
    test("control", () => { assert.ok(/x/.test("x")); });
  `);
  assert.deepEqual(titles(r), []);
  assert.deepEqual(softTitles(r), []);
});

test("a computed string member, require bindings and a dynamic import namespace are read as test", () => {
  const r = audit(`
    const test = require("node:test");
    const { it: spec } = require("node:test");
    const assert = require("node:assert");
    test("control", () => { assert.ok(1); });
    test["only"]("computed member empty", () => {});
    spec("require renamed it empty", () => {});
  `, { ext: "cjs" });
  assert.deepEqual(titles(r), ["computed member empty", "require renamed it empty"]);
  const d = audit(`
    import assert from "node:assert/strict";
    const nt = await import("node:test");
    nt.test("dynamic namespace control", () => { assert.ok(1); });
    nt.test("dynamic namespace empty", () => {});
  `, { ext: "mjs" });
  assert.deepEqual(titles(d), ["dynamic namespace empty"]);
});

test("the backstop: a call to a test binding in a shape this tool cannot read is soft, never in neither list", () => {
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    const which = ["only"][0];
    test("control", () => { assert.ok(1); });
    test[which]("unreadable key", () => {});
    test.mock.fn(() => {});
    test.before(() => {});
  `);
  assert.deepEqual(titles(r), []);
  assert.equal(r.viaCallback.length, 1, JSON.stringify(r.viaCallback));
  assert.match(r.viaCallback[0].title, /test binding this tool does not read: test\[which\]/);
});

test("an alias of a namespace member, a namespace alias and a namespace destructure are all read as test", () => {
  const r = audit(`
    import * as nt from "node:test";
    import assert from "node:assert/strict";
    const spec = nt.test;
    const n2 = nt;
    const { it: check } = n2;
    nt.test("control", () => { assert.ok(1); });
    spec("member alias empty", () => {});
    n2.test("namespace alias empty", () => {});
    check("namespace destructure empty", () => {});
  `);
  assert.deepEqual(titles(r), ["member alias empty", "namespace alias empty", "namespace destructure empty"]);
});

test("a helper whose parameter is re-bound inside it cannot vouch for the callback: soft, not neither", () => {
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function run(cb) { { const cb = () => {}; cb(); } }
    function runs(cb) { cb(); }
    test("re-bound parameter", () => run(() => assert.fail("never called")));
    test("plain parameter", () => runs(() => assert.ok(1)));
  `);
  assert.deepEqual(titles(r), []);
  assert.deepEqual(softTitles(r), ["re-bound parameter"]);
});

test("the human report the workflow prints names each unread call, with its file and line", () => {
  const dir = mkdtempSync(join(tmpdir(), "assert-coverage-fixture-"));
  try {
    writeFileSync(join(dir, "fixture.test.ts"), `
      import test from "node:test";
      import assert from "node:assert/strict";
      const which = ["only"][0];
      test("control", () => { assert.ok(1); });
      test[which]("unreadable key", () => {});
    `);
    const out = execFileSync(process.execPath, [SCRIPT, dir], { cwd: process.cwd(), encoding: "utf8" });
    assert.match(out, /1 call\(s\) to a node:test binding in a shape this tool does not read/);
    assert.match(out, /fixture\.test\.ts:6 {2}\(a call to a test binding this tool does not read: test\[which\]\)/);
    assert.doesNotMatch(out, /^Every test block reaches an assertion/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a callback FORWARDED to another same-file helper is followed, in both directions", () => {
  // Codex, #1540 round 9: forwarding read as "never called", so this valid test was a HARD hit and --ci failed.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function invoke(cb) { cb(); }
    function run(cb) { invoke(cb); }
    function drop(cb) { return 1; }
    function runDropped(cb) { drop(cb); }
    function verify() { assert.ok(1); }
    test("valid forwarded", () => run(verify));
    test("forwarded to a helper that ignores it", () => runDropped(verify));
  `, { ci: true });
  assert.deepEqual(titles(r), ["forwarded to a helper that ignores it"]);
  assert.deepEqual(softTitles(r), []);
});

test("a callback forwarded somewhere unreadable is soft; a known invoker runs it; a cycle ends unknown", () => {
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function later(cb) { setTimeout(cb, 0); }
    function each(cb) { [1].forEach(cb); }
    function ping(cb) { pong(cb); }
    function pong(cb) { ping(cb); }
    function verify() { assert.ok(1); }
    test("forwarded to an unresolvable API", () => later(verify));
    test("forwarded to forEach", () => each(verify));
    test("forwarded in a cycle", () => ping(verify));
  `, { ci: true });
  assert.deepEqual(titles(r), []);
  assert.deepEqual(softTitles(r), ["forwarded in a cycle", "forwarded to an unresolvable API"]);
  assert.equal(r.status, 0);
});

test("forwarding one parameter somewhere unread leaves the helper's OTHER parameters known", () => {
  // The first fix for round 9 made the whole helper unknown, and softened 20 correct tests shaped like this.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function withEnv(values, fn) { Object.keys(values); fn(); }
    test("direct call through a helper that also forwards data", () => {
      withEnv({ A: "1" }, () => { assert.equal(1, 1); });
    });
  `);
  assert.deepEqual(titles(r), []);
  assert.deepEqual(softTitles(r), []);
});

test("spread arguments are expanded before matching positions, and an unreadable spread is unknown", () => {
  // Codex, #1540 round 10: syntactic indexes are not parameter indexes once a spread is involved.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function run(unused, cb) { cb(); }
    function first(cb) { cb(); }
    function forwards(cb) { first(...xs, cb); }
    function verify() { assert.ok(1); }
    const xs = [];
    test("empty spread shifts the callback off the invoked parameter", () => run(...[], verify, () => {}));
    test("a readable spread delivers the callback", () => first(...[verify]));
    test("an unreadable spread at the call", () => run(...xs, verify, () => {}));
    test("an unreadable spread inside a forwarding helper", () => forwards(verify));
  `, { ci: true });
  assert.deepEqual(titles(r), ["empty spread shifts the callback off the invoked parameter"]);
  assert.deepEqual(softTitles(r), ["an unreadable spread at the call", "an unreadable spread inside a forwarding helper"]);
});

test("a known callback API vouches only for the positions it invokes; an IIFE is read by its parameters", () => {
  // Codex, #1540 round 11: every argument of a listed API counted as run, so a thisArg vouched for its block.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function verify() { assert.ok(1); }
    const getRunner = () => (cb) => cb();
    test("thisArg is not a callback", () => { [1].map((x) => x, verify); });
    test("Array.from runs its second argument", () => { Array.from([1], verify); });
    test("then runs its second argument", async () => { await Promise.reject(new Error("x")).then(undefined, verify); });
    test("an IIFE that ignores its argument", () => { ((cb) => {})(verify); });
    test("an IIFE that calls its argument", () => { ((cb) => cb())(verify); });
    test("an unreadable callee", () => { getRunner()(verify); });
  `, { ci: true });
  assert.deepEqual(titles(r), ["an IIFE that ignores its argument", "thisArg is not a callback"]);
  assert.deepEqual(softTitles(r), ["an unreadable callee"]);
});

test("a hook assigned to a local name stays a hook, not an empty test block", () => {
  // Codex, #1540 round 12: `const before = test.before` made setup code a hard hit.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    const before = test.before;
    const afterEachHook = test.afterEach;
    const spy = test.mock;
    before(() => {});
    afterEachHook(() => {});
    test("control", () => { assert.ok(1); });
  `, { ci: true });
  assert.deepEqual(titles(r), []);
  assert.equal(r.status, 0);
});

test("a parameter that escapes is unknown; one that is only inspected stays known", () => {
  // Codex, #1540 round 12: `const invoke = cb; invoke();` read as never calling cb, a false hard hit.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function viaLocal(cb) { const invoke = cb; invoke(); }
    function returned(cb) { return cb; }
    function stored(cb) { return { cb }; }
    function bound(cb) { const f = cb.bind(null); f(); }
    function checksThenCalls(cb) { if (typeof cb === "function" && !!cb) cb(); }
    function onlyChecks(cb) { if (typeof cb !== "function" || cb === undefined || !cb) throw new Error("missing"); }
    function verify() { assert.ok(1); }
    test("through a local alias", () => viaLocal(verify));
    test("returned", () => returned(verify));
    test("stored in an object", () => stored(verify));
    test("bound", () => bound(verify));
    test("inspected, then called", () => checksThenCalls(verify));
    test("inspected, never called", () => onlyChecks(verify));
  `, { ci: true });
  assert.deepEqual(titles(r), ["inspected, never called"]);
  assert.deepEqual(softTitles(r), ["bound", "returned", "stored in an object", "through a local alias"]);
});

test("an unconditional skip alias keeps its status; a conditional one is still audited", () => {
  // Codex, #1540 round 13: `const off = test.skip` lost its status and a skipped block was a hard hit.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    const off = test.skip;
    const later = test.todo;
    const offAgain = off;
    const maybe = process.env.SOME_URL ? test : test.skip;
    off("aliased skip", () => {});
    later("aliased todo", () => {});
    offAgain("alias of a skip alias", () => {});
    maybe("conditional alias, runs in CI", () => {});
    test("control", () => { assert.ok(1); });
  `, { ci: true });
  assert.deepEqual(titles(r), ["conditional alias, runs in CI"]);
});

test("a parameter default runs when its argument is omitted, and only then", () => {
  // Codex, #1540 round 13: `function run(cb = () => assert.ok(true)) { cb(); }` with `run()` was a hard hit.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function run(cb = () => assert.ok(true)) { cb(); }
    function neverCalls(cb = () => assert.ok(true)) { return 1; }
    function evaluates(x = assert.ok(true)) { return x; }
    test("omitted, default invoked", () => run());
    test("explicit undefined, default invoked", () => run(undefined));
    test("omitted, default never invoked", () => neverCalls());
    test("omitted, non-function default evaluated", () => evaluates());
    test("given, default unused", () => run(() => {}));
  `, { ci: true });
  assert.deepEqual(titles(r), ["given, default unused", "omitted, default never invoked"]);
  assert.deepEqual(softTitles(r), []);
});

test("a destructured parameter is unknown, so its defaults and object-held callbacks count only as soft", () => {
  // Codex, #1540 round 14: `function run({ verify = () => assert.ok(true) } = {}) { verify(); }` with `run()`
  // was a hard hit. And its neighbour: a named callback handed inside an object to a destructuring helper.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function run({ verify = () => assert.ok(true) } = {}) { verify(); }
    function runObj({ cb }) { cb(); }
    function mixed(label, { cb }) { cb(); }
    function verifyIt() { assert.ok(1); }
    test("destructured default", () => run());
    test("named callback inside an object argument", () => runObj({ cb: verifyIt }));
    test("shorthand inside an object argument", () => { function cb() { assert.ok(1); } runObj({ cb }); });
    test("empty callback inside an object argument", () => runObj({ cb: () => {} }));
    test("object argument beside a plain parameter", () => mixed("x", { cb: verifyIt }));
  `, { ci: true });
  assert.deepEqual(titles(r), ["empty callback inside an object argument"]);
  assert.deepEqual(softTitles(r), [
    "destructured default", "named callback inside an object argument", "object argument beside a plain parameter",
    "shorthand inside an object argument",
  ]);
});

test("the strict pass enters a function only by an established invocation path, never by where it is stored", () => {
  // Codex, #1540 round 15: an uninvoked callback in an array counted as an assertion -- a block in neither list.
  // Same for a returned closure and a class method. Each is now soft; each control below must stay clean.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    test("array element", () => { const callbacks = [() => assert.fail("never")]; });
    test("returned closure", () => { const make = () => () => assert.fail("never"); make(); });
    test("class method", () => { class K { m() { assert.fail("never"); } } new K(); });
    test("class getter", () => { class G { get g() { return assert.fail("never"); } } new G(); });
    test("control: IIFE", () => { (() => { assert.ok(1); })(); });
    test("control: .call on a literal", () => { (function () { assert.ok(1); }).call(null); });
    test("control: new Promise", async () => { await new Promise((resolve) => { assert.ok(1); resolve(); }); });
    test("control: forEach", () => { [1].forEach(() => { assert.ok(1); }); });
  `, { ci: true });
  assert.deepEqual(titles(r), []);
  assert.deepEqual(softTitles(r), ["array element", "class getter", "class method", "returned closure"]);
});

test("an instance field initializer is not entered strictly; a static field and a computed name are", () => {
  // Codex, #1540 round 16: an assertion in an instance field of a class never constructed read as reachable.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    test("unused instance field", () => { class K { f = assert.fail("never"); } });
    test("control: static field", () => { class S { static f = assert.ok(1); } });
    test("control: computed field name", () => { class C { [String(assert.ok(1))] = 1; } });
  `, { ci: true });
  assert.deepEqual(titles(r), []);
  assert.deepEqual(softTitles(r), ["unused instance field"]);
});

test("an assigned parameter is unknown; destructured and bound test functions are read; anything else derived is tainted", () => {
  // Codex, #1540 (15:18 review of 52b969ea, missed by this session's own polling until 18:1x): three blocks
  // in neither list. Plus the taint backstop, so a derivation nobody listed (`wrap(test)`) is reported.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    function run(cb) { cb = () => {}; cb(); }
    function runD(cb) { [cb] = [() => {}]; cb(); }
    const { only: spec, skip: off } = test;
    const bound = test.bind(null);
    const wrapped = ((f) => f)(test);
    const doubled = [1].map((it) => it * 2);
    test("control", () => { assert.ok(1); });
    test("assigned parameter", () => run(() => assert.fail("never")));
    test("destructuring-assigned parameter", () => runD(() => assert.fail("never")));
    spec("destructured only", () => {});
    off("destructured skip", () => {});
    bound("bound test", () => {});
    wrapped("wrapped test", () => {});
    doubled.filter((x) => x > 1);
    doubled.join("not a test");
  `, { ci: true });
  assert.deepEqual(titles(r), ["bound test", "destructured only"]);
  assert.deepEqual(softTitles(r), [
    "(a call to a test binding this tool does not read: wrapped)",
    "assigned parameter", "destructuring-assigned parameter",
  ]);
});

test("an assignment carries test provenance as a declaration does", () => {
  // Codex, #1540 round 18: `let spec; spec = test;` was invisible.
  const r = audit(`
    import test from "node:test";
    import * as nt from "node:test";
    import assert from "node:assert/strict";
    let spec; spec = test;
    let space; space = nt;
    let other; ({ other } = { other: test.only });
    let plain; plain = [1, 2];
    test("control", () => { assert.ok(1); });
    spec("assigned alias", () => {});
    space.test("assigned namespace", () => {});
    other("destructuring-assigned alias", () => {});
    plain.join("not a test");
  `, { ci: true });
  assert.deepEqual(titles(r), ["assigned alias", "assigned namespace"]);
  assert.deepEqual(softTitles(r), ["(a call to a test binding this tool does not read: other)"]);
});

test("a skip alias is exempt only if every value it receives skips, and taint survives a second alias", () => {
  // Codex, #1540 round 19, both in code written the same day for rounds 13 and 8b.
  const r = audit(`
    import test from "node:test";
    import assert from "node:assert/strict";
    let spec = test.skip; spec = test;
    let off = test.skip; off = test.todo;
    const [first] = [test]; const again = first;
    test("control", () => { assert.ok(1); });
    spec("skip alias later runnable", () => {});
    off("skip alias later todo", () => {});
    again("taint through a second alias", () => {});
  `, { ci: true });
  assert.deepEqual(titles(r), ["skip alias later runnable"]);
  assert.deepEqual(softTitles(r), ["(a call to a test binding this tool does not read: again)"]);
});
