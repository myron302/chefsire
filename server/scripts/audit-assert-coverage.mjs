#!/usr/bin/env node
/**
 * Finds test blocks that cannot fail: a `test()` or `it()` whose body reaches no assertion.
 *
 * Done-condition 2 of the launch campaign is "no suite passes while asserting nothing, and no suite fails at
 * random". Four suites of the first kind were found by hand in two days -- the rendering smoke check's media
 * floor and colour probe, the drink-builder payload fixture, the premium-access fixture -- which is reason to
 * think there are more, and a poor reason to keep finding them by luck.
 *
 * An earlier attempt split the files on `test(` with a regular expression and reported 5,487 hits with
 * unreadable names, because that does not find test blocks. This walks the TypeScript AST instead, which the
 * repository already depends on.
 *
 * WHAT IT CAN AND CANNOT SEE. A block counts as asserting when an assertion appears anywhere inside it, or
 * inside a function declared in the same file that it calls (one hop, and the hop is followed transitively
 * through same-file helpers). So:
 *
 *   - a block whose only assertion lives in a helper imported from ANOTHER file reads as empty here. That is a
 *     false positive and the report says so, rather than the tool pretending otherwise.
 *   - a block that asserts on something vacuous -- `assert.ok(true)`, a "does not contain" check on an error
 *     body, a fixture arranged so the assertion cannot fail -- reads as asserting. Those are the interesting
 *     ones and no static tool finds them. This finds only the floor: blocks with nothing at all.
 *
 * So treat a hit as a question, not a verdict. The point is to make the list short enough to read.
 *
 * THE CALLBACK QUESTION, and why this reports two numbers instead of failing on one.
 *
 * Codex's tenth finding: handing a function to a call does not mean the function runs.
 *
 *     const emitter = new EventEmitter();
 *     emitter.on("never-emitted", () => { assert.fail("not invoked"); });
 *
 * Node passes that block, nothing emits, and the assertion never executes -- so deleting the emission from a
 * test whose only assertion is in its listener left the gate green. Real, and worth closing.
 *
 * The obvious close is to follow a callback only into APIs known to invoke it. That was implemented and
 * MEASURED, and it reported 800 blocks. Following callbacks into same-file helpers that call their own
 * parameter -- `withKeys(key, undefined, () => { ... })`, resolved by position, which is a resolved
 * invocation rather than a guess -- brought it to 276. The remainder are not fixable by reading syntax: in
 * `square-config-error-disconnect.postgres.test.ts` the callback goes to `during`, a function pulled out of an
 * array by a `for` loop, and no amount of parsing says whether it is called.
 *
 * 276 hits in a gate is the failure this script's own history is a record of: a tool whose output is mostly
 * noise gets skimmed, and then the two real hits in it are skimmed too. So the two questions are kept apart:
 *
 *   - reaches NO assertion by any route        -> a hit. Fails --ci. 0 of these today.
 *   - reaches one ONLY through a callback this
 *     tool cannot resolve                     -> reported, does not fail. 276 today.
 *
 * The second number is an honest statement of the gate's reach, not a to-do list. It can only shrink by the
 * suites changing shape or by a type-aware rewrite that resolves what a value actually is -- and the right
 * place to argue for that is the PR, not a silent 276-line failure in CI.
 *
 * IN CI IT REPORTS AND DOES NOT FAIL, on the reviewer's recommendation. `--ci` still exists and still exits 1
 * on a hard hit, so a person or a future workflow can gate on it -- but the workflow step does not, and the
 * reason belongs here rather than in a commit nobody will find.
 *
 * Codex reviewed this six times and found thirteen holes. Every one was real. The last three were false
 * POSITIVES: correct tests that the gate failed, which is the failure mode that costs other people their
 * time instead of quietly letting something through. Asked outright whether to gate or report, the reviewer
 * said report for now. So the honest state is: the floor is MEASURED on every PR and printed, and it is not
 * yet trustworthy enough to block on. What would change that is type-aware resolution with the real
 * TypeScript checker -- which is a rewrite, not a fix, and would make most of the thirteen impossible rather
 * than corrected one at a time.
 *
 * What DOES fail CI is this script's own test suite, which is the part that is trustworthy: 63 fixtures and
 * 101 mutations as of 2026-12-11, every known hole among them.
 *
 * WHAT IS INVISIBLE, the only failure that matters now. A block in the soft list is an honest statement of
 * reach; a block in NEITHER list is a block nobody is told about. Asked on #1540 whether any such case was
 * left, and answered 2026-12-11 by probes run under `node --test` first: three shapes were. A body passed by
 * NAME (`test("x", check)`), a test call with NO function (`test("x")`, which Node passes as a no-op), and
 * `node:test` imported under another name, a default name or a namespace beside a plain `test`. Probing
 * further found three more: `test["only"](...)`, a renamed `require("node:test")` destructure, and a namespace
 * from `await import("node:test")`. All six are now read; none occurred in the repository when fixed. Six
 * shapes found one at a time is a denylist, so there is also a BACKSTOP: any call rooted at a node:test
 * binding that is not read as a block or a fixture, and carries a function or a leading string, is reported
 * soft. A seventh shape lands in a list instead of in neither. Still invisible, knowingly: a local
 * object NAMED like an assertion API (`const assert = { equal() {} }`) counts as one, because this tool
 * judges by name and not by type -- the type-aware rewrite above is what would close it. And a subtest made
 * with `t.test(...)` is part of its parent block, not a block of its own.
 *
 * KNOWN INVISIBLE, by policy (2026-12-11, after nineteen review rounds on #1540). This tool is syntactic and
 * flow-insensitive, and reads ONE file. Every round from 8 on found one more way for a value to carry a test
 * function where a syntactic walk does not follow it, and each was fixed while it was an ordinary way to write
 * a test. What remains, knowingly:
 *   - a test wrapper IMPORTED from another module (`import { pgTest } from "./helpers"`) beside a plain `test`
 *     in the same file. A file using only such a wrapper shows in `unrecognised`; a mixed file does not. This
 *     is the most realistic gap left, and the fix is cross-file resolution, which the type-aware rewrite gives;
 *   - provenance that passes through a function call, a container read, or control flow the taint walk does
 *     not see. The taint backstop reports most of these as unread; deliberately obfuscated registration can
 *     still get past it.
 * A finding of a NEW ordinary shape is a bug to fix. A finding that needs deliberately unusual code goes on
 * this list, because the cost of a syntactic tool chasing JavaScript's full binding semantics is unbounded
 * and the step reports rather than gates.
 *
 * KNOWN FALSE POSITIVE, left on purpose (2026-12-11): an alias of a same-file helper is not followed, so
 * `const f = verify; run(f)` reads as handing `run` something unknown that asserts nothing -- a hard hit on a
 * valid test. It costs nobody anything while the workflow step reports rather than gates; it must be fixed
 * before anyone gates on `--ci`. Rounds 9 to 14 of Codex's review on #1540 were mostly this family: places a
 * value moves between bindings that a syntactic walk does not track.
 *
 * Codex reviewed this six times and found thirteen holes, every one of them real. They are recorded at
 * the code that fixes them rather than summarised here, and each is a fixture in
 * audit-assert-coverage.test.ts. The pattern across all five is worth naming: each was a place where the
 * script treated something it could not see as something it had checked.
 *
 * Usage: node server/scripts/audit-assert-coverage.mjs [--ci] [--json] [paths...]
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const ci = args.includes("--ci");
const roots = args.filter((a) => !a.startsWith("--"));

/**
 * Blocks allowed to reach no assertion IN THIS FILE, each with the reason.
 *
 * The only legitimate reason is that the assertion lives in a helper imported from another module, which this
 * tool does not follow. "It is fine, trust me" is not a reason: a block that genuinely cannot fail belongs
 * fixed, not listed. Key is `<repo-relative file>::<test title>`.
 *
 * Empty, deliberately. 519 files, 6,398 blocks, 6,301 checked, zero that reach no assertion, as of
 * 2026-11-28 -- and that count now survives a much stricter definition of "reaches an assertion" than the
 * first version used: the receiver has to be an assertion API, and a helper has to actually be called.
 */
const ALLOWED = new Map([
  // ["path/to/suite.test.ts::the test title", "asserts via <helper> imported from <module>"],
]);

/**
 * Anything that can make a test fail -- judged by the RECEIVER, not by the method name.
 *
 * The first version also counted any call whose last member was in a list of assertion-sounding names, which
 * included `match`. Codex's probe was `test("empty", () => { "anything".match(/missing/); })`: Node runs it,
 * it asserts nothing, and the gate passed it because `String.prototype.match` shares a name with
 * `assert.match`. A real suite does the same thing for setup -- `sample-post-counts.postgres.test.ts` calls
 * `seed.match(...)` -- so deleting its actual assertion would have left the block reading as covered.
 *
 * A method name is not evidence. So an assertion is a call whose receiver is an assertion API: a head
 * identifier of `assert`/`expect`/`should`/`invariant` (which covers `assert.equal`, `assert.rejects`,
 * `assert(x)`), or a matcher chained onto a call to one of those (`expect(x).toBe(y)`).
 */
const ASSERTION = /^(assert|expect|should|invariant)$/i;

/**
 * Every suite extension this repository actually uses, not just the TypeScript ones.
 *
 * The first version matched `.test.(ts|tsx|mts)` and so never opened
 * `scripts/wedding-square-acceptance-evidence.test.mjs`, `scripts/wedding-square-sandbox-readiness.test.mjs`
 * or `operator/square-sandbox-fixtures.guard.test.cjs` -- all three executed by the workflow. Codex found it:
 * removing every assertion from one of them left the gate green. Worse, the filter also kept them out of the
 * `unrecognised` report, so the tool could not even tell on itself about them. A gate that silently declines
 * to look at a file is the thing this script exists to catch.
 */
const SUITE_FILE = /\.(?:test|spec)\.(?:tsx|ts|mts|cts|jsx|js|mjs|cjs)$/;
const SKIP_DIR = new Set(["node_modules", ".git", "dist", "build", "coverage", ".next", "uploads", "attached_assets"]);

function testFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIR.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) testFiles(full, out);
    else if (SUITE_FILE.test(entry)) out.push(full);
  }
  return out;
}

/** The name a call expression is calling, flattened: `assert.deepEqual` -> "assert.deepEqual". */
function calleeName(node) {
  const e = node.expression;
  if (ts.isIdentifier(e)) return e.text;
  const member = (n) => ts.isPropertyAccessExpression(n) ||
    (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression));
  if (member(e)) {
    const parts = [];
    let cur = e;
    // `test["only"](...)` is `test.only(...)` to Node, so a string-literal element access is read as a property.
    while (member(cur)) {
      parts.unshift(ts.isPropertyAccessExpression(cur) ? cur.name.text : cur.argumentExpression.text);
      cur = cur.expression;
    }
    if (ts.isIdentifier(cur)) parts.unshift(cur.text);
    return parts.join(".");
  }
  return "";
}

/** The identifier a chain of property accesses and calls bottoms out at: `expect(x).a.b()` -> "expect". */
function rootIdentifier(expr) {
  let cur = expr;
  for (;;) {
    if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) { cur = cur.expression; continue; }
    if (ts.isCallExpression(cur)) { cur = cur.expression; continue; }
    if (ts.isNonNullExpression(cur) || ts.isParenthesizedExpression(cur)) { cur = cur.expression; continue; }
    if (ts.isAwaitExpression(cur)) { cur = cur.expression; continue; }
    return ts.isIdentifier(cur) ? cur.text : "";
  }
}

/**
 * Function properties that hand back or describe a function instead of running it.
 *
 * Codex's eleventh finding: `assert.equal.bind(null, 1, 2)` is rooted at `assert`, so reducing the chain to
 * its root counted it as an assertion. Node runs that block and asserts nothing. `call` and `apply` are
 * deliberately NOT here -- `assert.equal.call(null, 1, 1)` does execute the assertion.
 */
/** Function properties that really do run the function: `f.call(…)` and `f.apply(…)` invoke `f`. */
const INVOKING_FUNCTION_PROPERTY = new Set(["call", "apply"]);

const DOES_NOT_INVOKE = new Set([
  "bind", "toString", "valueOf", "name", "length", "prototype", "constructor", "caller", "arguments",
]);

/**
 * The arguments a callee actually RECEIVES, by position. Codex, #1540 round 10: with a spread, syntactic
 * indexes are not parameter indexes -- `run(...[], verify, () => {})` delivered `verify` to parameter 0 while
 * the tool matched it to 1, and a vacuous block was in neither list. A spread of an array literal is expanded;
 * any other spread makes every position from there on unreadable, so the caller treats them as unknown.
 */
function receivedArguments(list) {
  const args = [];
  const expand = (items) => {
    for (const a of items) {
      if (!ts.isSpreadElement(a)) { args.push(a); continue; }
      if (!ts.isArrayLiteralExpression(a.expression) || !expand(a.expression.elements)) return false;
    }
    return true;
  };
  const readable = expand(list ?? []);
  return { args, readable };
}

function isAssertionCall(node) {
  const root = rootIdentifier(node.expression);
  if (root === "" || !ASSERTION.test(root)) return false;
  // The thing being CALLED has to be the assertion operation, not a property of it.
  const callee = node.expression;
  if (ts.isPropertyAccessExpression(callee) && DOES_NOT_INVOKE.has(callee.name.text)) return false;
  return true;
}

/**
 * `test("name", fn)` / `it(...)`, including `test.only`, `test.skip` and `test.todo`.
 *
 * NOT the hooks. `test.before`, `test.after`, `test.beforeEach` and `test.afterEach` correctly contain no
 * assertions -- they build and tear down fixtures -- and counting them produced 109 hits on the first run, of
 * which the overwhelming majority were exactly that. A tool whose output is mostly noise gets skimmed, which
 * is the failure this one exists to avoid.
 */
const HOOKS = new Set(["before", "after", "beforeEach", "afterEach", "describe", "suite"]);

/**
 * Whether an options property skips the block NO MATTER WHAT the environment is.
 *
 * The first version of this excluded any options object carrying a `skip` property at all, whatever its value,
 * and Codex was right that this is a hole in the gate rather than a rough edge. `test("x", { skip: false }, fn)`
 * is RUN by Node -- confirmed, it reports `ok` and not `# SKIP` -- so a block written that way asserted nothing
 * and passed the gate. The same went for `{ skip: !process.env.SOME_URL }`, which is how several suites in this
 * repository arrange to skip without a database: outside CI they skip, and IN CI, where the variable is set,
 * they run. Excluding those meant the gate was blind to them exactly where it matters.
 *
 * So only a literal that is always truthy counts: `skip: true`, or `skip: "a reason"`. An expression, a
 * shorthand `{ skip }`, and `skip: false` are all conditionally runnable, and a conditionally runnable block
 * gets audited. `todo` follows the same rule -- Node runs a todo block but will not fail on it.
 */
/** A property's key as written, or null when it cannot be read statically. */
function propertyKey(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) {
    return name.text;
  }
  if (ts.isNumericLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) {
    const e = name.expression;
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
    return null; // computed from something this tool does not evaluate
  }
  return null;
}

function alwaysTruthy(v) {
  return v.kind === ts.SyntaxKind.TrueKeyword || ts.isStringLiteral(v) ||
    ts.isNoSubstitutionTemplateLiteral(v);
}

/**
 * Whether an options OBJECT skips the block no matter what, reading its properties in order.
 *
 * Order matters because a later spread wins. Codex's probe was
 * `const options = { skip: false }; test("empty", { skip: true, ...options }, () => {})`, which Node runs --
 * confirmed, it reports `ok` -- while a check that merely looked for a literal `skip: true` anywhere in the
 * object excluded it. So a literal truthy skip counts only when no spread follows it; a spread whose contents
 * this tool cannot see makes the decision unknown, and an unknown skip decision gets audited rather than
 * excused. A block wrongly audited is a question in a list someone reads; a block wrongly excused is a hole.
 */
function unconditionallySkipped(obj) {
  let skipped = false;
  for (const prop of obj.properties) {
    if (ts.isSpreadAssignment(prop)) {
      // Anything could come out of a spread, including `skip: false`. Decision void from here on.
      skipped = false;
      continue;
    }
    if (!ts.isPropertyAssignment(prop)) {
      // Shorthand `{ skip }` is a variable, so conditional by definition.
      if (ts.isShorthandPropertyAssignment(prop) && ["skip", "todo"].includes(prop.name.text)) skipped = false;
      continue;
    }
    const key = propertyKey(prop.name);
    // A key this tool cannot read could BE "skip", and a later property wins. Codex's probe was
    // `{ skip: true, [key]: false }` with `const key = ["skip"].join("")`, which Node runs. So an unreadable
    // key voids the decision for the same reason a spread does.
    if (key === null) { skipped = false; continue; }
    if (key !== "skip" && key !== "todo") continue;
    skipped = alwaysTruthy(prop.initializer);
  }
  return skipped;
}

function testCall(node, aliases) {
  if (!ts.isCallExpression(node)) return null;
  const name = calleeName(node);
  let parts = name.split(".");
  // The callee must be ROOTED at a test binding. `calleeName` flattens `/x/.test(s)` to "test", because a
  // regular-expression literal is not an identifier and drops out; without this check a RegExp call would be
  // read as a test block with no body and reported as a hard hit.
  const root = rootIdentifier(node.expression);
  if (aliases.namespaces.has(root) && parts[0] === root && ["test", "it"].includes(parts[1])) {
    // `import * as nt from "node:test"; nt.test(...)`: drop the namespace and read it as `test(...)`.
    parts = parts.slice(1);
  } else if (!aliases.has(root)) {
    return null;
  }
  const head = parts[0];
  if (!aliases.has(head) && !["test", "it"].includes(head)) return null;
  // `test.before(...)` and friends are fixtures, not assertions-bearing blocks.
  if (parts.length > 1 && HOOKS.has(parts[1])) return null;
  if (parts.length > 1 && !["only", "skip", "todo"].includes(parts[1])) return null;
  const title = node.arguments.find(
    (a) => ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a) || ts.isTemplateExpression(a),
  );
  const body = node.arguments.find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a)) ?? null;
  // A block whose body is not written inline is still a block Node runs. Before 2026-12-11 this returned null
  // here, so `test("x", check)` and `test("x")` were not blocks at all: not checked, not counted, and not in
  // either report. Node runs both -- the second as a no-op that passes -- so a vacuous block in either shape
  // was invisible, which is the one failure this tool cannot afford (see "WHAT IS INVISIBLE" in the header).
  // `bodyRef` is the expression Node will call, read as the last argument that is not the title or options.
  let bodyRef = null;
  if (!body) {
    const candidates = node.arguments.filter((a) => a !== title && !ts.isObjectLiteralExpression(a));
    bodyRef = candidates.length > 0 ? candidates[candidates.length - 1] : null;
  }
  const skipped = name.endsWith(".skip") || name.endsWith(".todo") ||
    node.arguments.some((a) => ts.isObjectLiteralExpression(a) && unconditionallySkipped(a));
  const rendered = title
    ? (ts.isTemplateExpression(title) ? title.getText(title.getSourceFile()) : title.text)
    : "(title is not a literal)";
  const viaSkippingAlias = aliases.skipping?.has(head) ?? false;
  return { title: rendered, body, bodyRef, skipped: skipped || viaSkippingAlias || parts[1] === "skip" || parts[1] === "todo", node };
}

/**
 * Local aliases for `test`, because thirteen suites call one and the detector was blind to every block in them.
 *
 * The shape is always the same here: a suite that needs a database writes
 *
 *     const postgresTest = connectionString ? test : test.skip;
 *
 * so that it skips wholesale when the variable is unset -- `render-smoke.browser.test.ts` uses `smokeTest`,
 * the migration suites use `postgresTest`. Matching only the literal names `test` and `it` recognised no block
 * at all in those files, which means "515 files scanned" would have been true and misleading at the same time.
 * This resolves any local binding initialised from test/it, directly or through a conditional.
 */
function testAliases(sf) {
  const names = new Set(["test", "it"]);
  // Imports of `node:test` under another name. `import { test as spec }`, `import check from "node:test"` and
  // `import * as nt from "node:test"` were all invisible before 2026-12-11. A file using ONLY such a name was
  // at least caught by `unrecognised`; a file mixing one with plain `test` hid the aliased blocks entirely.
  const namespaces = new Set();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    if (!["node:test", "test"].includes(st.moduleSpecifier.text)) continue;
    const clause = st.importClause;
    if (!clause || clause.isTypeOnly) continue;
    // The default export IS `test`, and `test.test`/`test.it` are the same functions, so it is both.
    if (clause.name) { names.add(clause.name.text); namespaces.add(clause.name.text); }
    const nb = clause.namedBindings;
    if (nb && ts.isNamespaceImport(nb)) namespaces.add(nb.name.text);
    if (nb && ts.isNamedImports(nb)) {
      for (const el of nb.elements) {
        const imported = (el.propertyName ?? el.name).text;
        if (["test", "it"].includes(imported)) names.add(el.name.text);
      }
    }
  }
  // `require("node:test")` and `await import("node:test")`, bound whole or destructured with renames. The
  // .cjs suites here use require, and a renamed destructure was invisible the same way a renamed import was.
  const isTestModule = (expr) => {
    let e = expr;
    while (e && (ts.isAwaitExpression(e) || ts.isParenthesizedExpression(e))) e = e.expression;
    if (!e || !ts.isCallExpression(e)) return false;
    const callee = e.expression;
    const loads = (ts.isIdentifier(callee) && callee.text === "require") || callee.kind === ts.SyntaxKind.ImportKeyword;
    const arg = e.arguments[0];
    return loads && arg !== undefined && ts.isStringLiteralLike(arg) && ["node:test", "test"].includes(arg.text);
  };
  const visitRequires = (node) => {
    if (ts.isVariableDeclaration(node) && isTestModule(node.initializer)) {
      if (ts.isIdentifier(node.name)) { names.add(node.name.text); namespaces.add(node.name.text); }
      if (ts.isObjectBindingPattern(node.name)) {
        for (const el of node.name.elements) {
          if (!ts.isIdentifier(el.name)) continue;
          const key = el.propertyName && (ts.isIdentifier(el.propertyName) || ts.isStringLiteralLike(el.propertyName))
            ? el.propertyName.text : el.name.text;
          if (["test", "it"].includes(key)) names.add(el.name.text);
        }
      }
    }
    ts.forEachChild(node, visitRequires);
  };
  visitRequires(sf);
  names.namespaces = namespaces;
  // Is this expression a test function? A known name, or a member chain off one -- and a chain off a
  // NAMESPACE only through `.test`/`.it` (Codex, #1540 round 8: `const spec = nt.test` was invisible, and the
  // backstop could not see it either, because the lost alias was in neither binding set).
  const memberChain = (node) => {
    const segs = [];
    let cur = node;
    while (ts.isPropertyAccessExpression(cur) ||
           (ts.isElementAccessExpression(cur) && ts.isStringLiteralLike(cur.argumentExpression))) {
      segs.unshift(ts.isPropertyAccessExpression(cur) ? cur.name.text : cur.argumentExpression.text);
      cur = cur.expression;
    }
    return { root: ts.isIdentifier(cur) ? cur.text : "", segs };
  };
  const fromTest = (node) => {
    if (!node) return false;
    if (ts.isIdentifier(node)) return names.has(node.text);
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const { root, segs } = memberChain(node);
      // A hook stays a hook through an alias (Codex, #1540 round 12: `const before = test.before` made setup
      // code a hard hit). Fixtures carry no assertion by design, so they are never test blocks.
      if (segs.some((seg) => HOOKS.has(seg) || seg === "mock" || seg === "snapshot")) return false;
      if (names.has(root)) return true;
      return namespaces.has(root) && ["test", "it"].includes(segs[0]);
    }
    if (ts.isConditionalExpression(node)) return fromTest(node.whenTrue) || fromTest(node.whenFalse);
    if (ts.isBinaryExpression(node)) return fromTest(node.left) || fromTest(node.right);
    if (ts.isParenthesizedExpression(node)) return fromTest(node.expression);
    // `test.bind(null)` is still test (Codex, #1540 round 8b).
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "bind") return fromTest(node.expression.expression);
    return false;
  };
  const isNamespace = (node) => Boolean(node) && ts.isIdentifier(node) && namespaces.has(node.text);
    // A DIRECT mention only: not inside a nested function (where `it` is an ordinary parameter name) and not
    // a property NAME (`x.it`, `{ test: 1 }`). Measured: the undirected version reported 13 calls in real
    // suites, every one a false alarm.
    const mentionsTest = (x) => {
      if (ts.isArrowFunction(x) || ts.isFunctionExpression(x)) return false;
      if (ts.isIdentifier(x)) {
        const pa = x.parent;
        if (pa && ts.isPropertyAccessExpression(pa) && pa.name === x) return false;
        if (pa && (ts.isPropertyAssignment(pa) || ts.isBindingElement(pa)) && pa.name === x) return false;
        // Tainted names count too, so taint survives a second alias (round 19).
        return names.has(x.text) || namespaces.has(x.text) || tainted.has(x.text);
      }
      return ts.forEachChild(x, (c) => mentionsTest(c) || undefined) ?? false;
    };
  const skipping = new Set();
  const tainted = new Set();
  // Names that ever receive a RUNNABLE test function. A name is exempt as skipping only if EVERY value it
  // receives skips (Codex, #1540 round 19: `let spec = test.skip; spec = test;` ran, and was excused).
  const runnable = new Set();
  const isSkipChain = (x) => {
    while (x && ts.isParenthesizedExpression(x)) x = x.expression;
    return Boolean(x) && (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) &&
      memberChain(x).segs.some((seg) => seg === "skip" || seg === "todo");
  };
  // Repeat to a fixed point: an alias of an alias, of a namespace, or destructured from one.
  for (let pass = 0; pass < 5; pass += 1) {
    const before = names.size + namespaces.size + tainted.size + runnable.size;
    const visit = (node) => {
      if (ts.isVariableDeclaration(node) && node.initializer) {
        if (ts.isIdentifier(node.name)) {
          if (fromTest(node.initializer)) names.add(node.name.text);
          if (fromTest(node.initializer) && !isSkipChain(node.initializer) &&
              !(ts.isIdentifier(node.initializer) && skipping.has(node.initializer.text))) runnable.add(node.name.text);
          // `const off = test.skip` is a SKIPPING binding (Codex, #1540 round 13: it lost its status and an
          // aliased skip was a hard hit). Only a direct member chain counts; `url ? test : test.skip` is
          // conditional, runs in CI, and stays audited.
          let init = node.initializer;
          while (ts.isParenthesizedExpression(init)) init = init.expression;
          if ((ts.isPropertyAccessExpression(init) || ts.isElementAccessExpression(init)) && fromTest(init) &&
              memberChain(init).segs.some((seg) => seg === "skip" || seg === "todo")) skipping.add(node.name.text);
          if (ts.isIdentifier(init) && skipping.has(init.text)) skipping.add(node.name.text);
          if (isNamespace(node.initializer)) namespaces.add(node.name.text);
        }
        // Destructured from a namespace (`{ test } = nt`) or from a test FUNCTION (`{ only: spec } = test`,
        // Codex, #1540 round 8b): `test.only`, `.skip` and `.todo` register blocks too; skip/todo skip them.
        const fromFn = node.initializer && ts.isIdentifier(node.initializer) && names.has(node.initializer.text);
        if (ts.isObjectBindingPattern(node.name) && (isNamespace(node.initializer) || fromFn)) {
          for (const el of node.name.elements) {
            if (!ts.isIdentifier(el.name)) continue;
            const key = el.propertyName && (ts.isIdentifier(el.propertyName) || ts.isStringLiteralLike(el.propertyName))
              ? el.propertyName.text : el.name.text;
            if (["test", "it"].includes(key) || (fromFn && ["only", "skip", "todo"].includes(key))) names.add(el.name.text);
            if (fromFn && ["skip", "todo"].includes(key)) skipping.add(el.name.text);
          }
        }
        // TAINT, the backstop's reach for bindings: anything initialised from an expression that MENTIONS a test
        // binding and was not read as one above (`wrap(test)`, a shape nobody has listed) is remembered, and a
        // call through it is reported as unread rather than lost.
        if (mentionsTest(node.initializer)) {
          const bind = (nm) => {
            if (ts.isIdentifier(nm)) { if (!names.has(nm.text) && !namespaces.has(nm.text)) tainted.add(nm.text); }
            else for (const el of nm.elements ?? []) if (!ts.isOmittedExpression(el)) bind(el.name);
          };
          bind(node.name);
        }
      }
      // ASSIGNMENTS carry provenance as declarations do (Codex, #1540 round 18: `let spec; spec = test;` was
      // invisible). Flow-insensitive on purpose: a name that EVER held a test function is read as one, which
      // errs toward reading a block, never toward losing one.
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        let left = node.left;
        while (ts.isParenthesizedExpression(left)) left = left.expression;
        if (ts.isIdentifier(left)) {
          if (fromTest(node.right)) names.add(left.text);
          if (fromTest(node.right) && !isSkipChain(node.right)) runnable.add(left.text);
          if (isNamespace(node.right)) namespaces.add(left.text);
        }
        if (mentionsTest(node.right)) {
          const taint = (x) => {
            // Every identifier in the target, keys included: a key tainted by mistake can only make a call
            // through that name read as unread (soft), never hide a block.
            if (ts.isIdentifier(x)) { if (!names.has(x.text) && !namespaces.has(x.text)) tainted.add(x.text); return; }
            ts.forEachChild(x, taint);
          };
          taint(left);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    if (names.size + namespaces.size + tainted.size + runnable.size === before) break;
  }
  names.skipping = new Set([...skipping].filter((n) => !runnable.has(n)));
  names.tainted = new Set([...tainted].filter((t) => !names.has(t) && !namespaces.has(t)));
  return names;
}

function auditFile(file) {
  const text = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS);
  const aliases = testAliases(sf);

  /**
   * Same-file helper functions, so an assertion one hop away still counts -- resolved LEXICALLY.
   *
   * The first version collected every helper in the file into one name-keyed map, and Codex reproduced both
   * ways that goes wrong. A `const verify = ...` declared inside one test block overwrote a top-level
   * `verify` used by another, so a legitimate test reading through the outer helper was rejected; and with the
   * two swapped, an empty block passed because some unrelated block's same-named helper asserted. A flat map
   * answers "is there any function called verify in this file", which is not the question.
   *
   * This walks the parent chain from the call site outwards and takes the first scope that declares the name,
   * which is what the language does. The source file is parsed with parent pointers for exactly this.
   */
  function statementsOf(scope) {
    if (ts.isSourceFile(scope) || ts.isBlock(scope) || ts.isModuleBlock(scope)) return scope.statements;
    if (ts.isCaseClause(scope) || ts.isDefaultClause(scope)) return scope.statements;
    return null;
  }

  /** Does a parameter or variable name -- plain or destructured -- bind `name`? */
  function bindsName(nameNode, name) {
    if (!nameNode) return false;
    if (ts.isIdentifier(nameNode)) return nameNode.text === name;
    if (ts.isObjectBindingPattern(nameNode) || ts.isArrayBindingPattern(nameNode)) {
      return nameNode.elements.some((el) => ts.isBindingElement(el) && bindsName(el.name, name));
    }
    return false;
  }

  /**
   * What this scope says about `name`: a callable body, a binding whose body is unknown, or nothing.
   *
   * The three answers have to stay distinct. Codex's probe was
   *
   *     function verify() { assert.fail("unused"); }
   *     function run(verify: () => void) { verify(); }
   *     test("empty", () => run(() => {}));
   *
   * which Node runs and passes while asserting nothing -- confirmed. The call to `verify()` inside `run` is
   * the PARAMETER, and the parameter's value comes from the call site, so its body is unknown here. Treating
   * "no declaration in this scope" and "bound in this scope to something I cannot follow" as the same answer
   * made the walk continue outwards and find the unrelated outer `verify`, which asserts. The empty block
   * read as asserting.
   *
   * So a shadowing binding stops the search and yields no helper, which makes the block read as empty: a
   * question in the report rather than a hole in the gate. The same goes for a `const verify = makeIt()`
   * whose initializer is not a literal function, a catch variable, and an import -- an imported helper is the
   * one documented allowlist case, and it is reached by this path.
   */
  const FOUND = (body, fn) => ({ body, fn });
  const SHADOWED = { body: null, fn: null };

  function declaredIn(scope, name) {
    // Parameters belong to the function-like node, whose body block is a child, so the inner block is
    // examined first and this runs only when the block itself did not bind the name.
    if (ts.isFunctionDeclaration(scope) || ts.isFunctionExpression(scope) || ts.isArrowFunction(scope) ||
        ts.isMethodDeclaration(scope) || ts.isConstructorDeclaration(scope) ||
        ts.isGetAccessorDeclaration(scope) || ts.isSetAccessorDeclaration(scope)) {
      if (scope.parameters.some((param) => bindsName(param.name, name))) return SHADOWED;
    }
    if (ts.isCatchClause(scope) && bindsName(scope.variableDeclaration?.name, name)) return SHADOWED;

    const stmts = statementsOf(scope);
    if (!stmts) return undefined;
    for (const st of stmts) {
      if (ts.isFunctionDeclaration(st) && st.name && st.name.text === name) {
        return st.body ? FOUND(st.body, st) : SHADOWED;
      }
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (!bindsName(d.name, name)) continue;
          const callable = d.initializer &&
            (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer));
          // A binding of this name that is not a literal function shadows whatever is outside it.
          return callable ? FOUND(d.initializer.body, d.initializer) : SHADOWED;
        }
      }
      if (ts.isImportDeclaration(st)) {
        const clause = st.importClause;
        const named = clause?.namedBindings;
        const binds = (clause?.name && clause.name.text === name) ||
          (named && ts.isNamespaceImport(named) && named.name.text === name) ||
          (named && ts.isNamedImports(named) && named.elements.some((el) => el.name.text === name));
        if (binds) return SHADOWED;
      }
    }
    return undefined;
  }

  /**
   * Innermost binding of `name` visible from `fromNode`: its body if this file declares one, otherwise
   * undefined -- including when the name is bound to something whose body is not in this file.
   */
  function resolveHelper(name, fromNode) {
    for (let cur = fromNode; cur; cur = cur.parent) {
      const answer = declaredIn(cur, name);
      if (answer) return answer.body ? { body: answer.body, fn: answer.fn } : undefined;
    }
    return undefined;
  }

  /**
   * Which of a helper's parameters does its own body CALL?
   *
   * This is how a callback becomes reachable without a list of blessed API names. `withKeys(key, undefined,
   * () => { ...assertions... })` is the commonest shape in this repository -- a same-file helper that sets
   * something up, calls the function it was given, and tears down -- and it is a resolved invocation, not a
   * guess. Codex's `emitter.on("never-emitted", cb)` is not: `on` is a property of an object this tool knows
   * nothing about, there is no body to read, and the callback stays unreachable.
   *
   * Matched by position, so only the argument that is actually called is followed.
   */
  /**
   * Which of a helper's parameters it actually invokes, or null when that cannot be read.
   *
   * Codex on #1540: this walked the whole body, nested functions included, so
   * `function run(cb) { function unused() { cb(); } }` reported cb as invoked although nothing calls `unused`.
   * The rest of this file already refuses to look inside a declaration that only runs when called, and this
   * was the one place that did not.
   *
   * Skipping those bodies alone would swap one wrong answer for another: a parameter called only inside a
   * nested function that IS called would read as "demonstrably not invoked", which is a hard CI failure on a
   * test that genuinely asserts. So a parameter mentioned inside a skipped body makes the whole answer null --
   * unknown. Unknown lands in the soft category, which is where ignorance belongs; only what we can read
   * plainly produces a hard hit.
   */
  function invokedParameters(fn, visiting = new Set()) {
    const indexes = new Set();
    indexes.unknown = new Set();
    if (!fn || !fn.parameters || !fn.body) return indexes;
    // A cycle (helpers forwarding to each other) cannot be decided by this walk: unknown, not "ignored".
    if (visiting.has(fn)) return null;
    visiting.add(fn);
    const names = new Map();
    // A DESTRUCTURED parameter is not followed (Codex, #1540 round 14), so its position is unknown, not
    // "never invoked": what runs depends on the bindings inside the pattern.
    const destructured = new Set();
    fn.parameters.forEach((param, i) => {
      if (ts.isIdentifier(param.name)) names.set(param.name.text, i);
      else destructured.add(i);
    });
    if (names.size === 0) { indexes.unknown = destructured; return indexes; }
    // A parameter re-bound anywhere inside the body makes a call by that name ambiguous: Codex, #1540 round 8,
    // `function run(cb) { { const cb = () => {}; cb(); } }` read as calling the parameter, so a callback that
    // never ran counted as asserting and the block was in neither list. Resolving each call to its binding
    // is what a type-aware rewrite would do; until then a re-bound name makes the helper's positions UNKNOWN,
    // which reports the block soft rather than vouching for it.
    let rebound = false;
    const rebinds = (n) => {
      if (rebound) return;
      const bound = (nameNode) => bindsAny(nameNode);
      if ((ts.isVariableDeclaration(n) || ts.isBindingElement(n)) && bound(n.name)) rebound = true;
      else if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isFunctionExpression(n)) &&
               n.name && names.has(n.name.text)) rebound = true;
      else if (ts.isParameter(n) && bound(n.name)) rebound = true;
      else if (ts.isCatchClause(n) && n.variableDeclaration && bound(n.variableDeclaration.name)) rebound = true;
      // An ASSIGNMENT to a parameter replaces the caller's value (Codex, #1540 round 8b: `cb = () => {}; cb()`
      // read as running the callback). A destructuring target is scanned whole -- a key that merely shares the
      // name makes it unknown too, which errs soft, the safe side.
      else if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
               n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
        const mentions = (x) => (ts.isIdentifier(x) && names.has(x.text)) || (ts.forEachChild(x, (c) => mentions(c) || undefined) ?? false);
        if (mentions(n.left)) rebound = true;
      }
      if (!rebound) ts.forEachChild(n, rebinds);
    };
    const bindsAny = (nameNode) => [...names.keys()].some((name) => bindsName(nameNode, name));
    rebinds(fn.body);
    if (rebound) return null;
    const accountedFor = (id) => {
      let child = id;
      let parent = id.parent;
      while (parent && (ts.isParenthesizedExpression(parent) || ts.isNonNullExpression(parent) ||
             ts.isAsExpression(parent) || ts.isTypeAssertionExpression(parent))) { child = parent; parent = parent.parent; }
      if (!parent) return false;
      if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === child) return true;
      if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && (parent.arguments ?? []).includes(child)) return true;
      if (ts.isPropertyAccessExpression(parent) && parent.expression === child) {
        // `cb.call(...)`/`cb.apply(...)` invoke; `cb.length`, `cb.name` inspect; `cb.bind(...)` hands it on.
        return parent.name.text !== "bind";
      }
      if (ts.isTypeOfExpression(parent)) return true;
      if (ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken) return true;
      if (ts.isBinaryExpression(parent) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
        ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(parent.operatorToken.kind)) return true;
      if ((ts.isIfStatement(parent) || ts.isWhileStatement(parent)) && parent.expression === child) return true;
      if (ts.isConditionalExpression(parent) && parent.condition === child) return true;
      return false;
    };
    let uncertain = false;
    const unknown = new Set();
    const mentionsAParameter = (n) => {
      let hit = false;
      const scan = (node) => {
        if (hit) return;
        if (ts.isIdentifier(node) && names.has(node.text)) { hit = true; return; }
        ts.forEachChild(node, scan);
      };
      scan(n);
      return hit;
    };
    const walk = (n) => {
      if (onlyRunsWhenCalled(n)) {
        // Its body runs only if something calls it, and whether anything does is beyond this walk.
        if (mentionsAParameter(n)) uncertain = true;
        return;
      }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && names.has(n.expression.text)) {
        indexes.add(names.get(n.expression.text));
      }
      // `fn.call(...)` and `fn.apply(...)` reach the body too; `fn.bind(...)` does not.
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) &&
          ts.isIdentifier(n.expression.expression) && names.has(n.expression.expression.text) &&
          INVOKING_FUNCTION_PROPERTY.has(n.expression.name.text)) {
        indexes.add(names.get(n.expression.expression.text));
      }
      // A parameter FORWARDED to another call is not a parameter ignored (Codex, #1540 round 9:
      // `function run(cb) { invoke(cb); }` read as never calling `cb`, so a valid test through it was a HARD hit
      // and `--ci` failed). Follow the forward into a same-file helper and ask whether IT invokes that position;
      // a callee this tool cannot resolve, or an answer it cannot give, makes the whole helper unknown -- soft.
      // A parameter that ESCAPES is unknown (Codex, #1540 round 12: `const invoke = cb; invoke();` read as never
      // calling `cb`, a false hard hit). Every use must be accounted for -- called, `.call`/`.apply`, forwarded
      // as an argument (below), or merely inspected -- and any other use, such as an assignment, a return, an
      // object property or `.bind`, puts that parameter's position out of this walk's reach.
      if (ts.isIdentifier(n) && names.has(n.text) && !accountedFor(n)) unknown.add(names.get(n.text));
      // Uncertainty is PER PARAMETER: `withEnv(values, fn)` hands `values` to `Object.keys` and calls `fn()`,
      // and the first version of this made the whole helper unknown for that, softening 20 correct tests.
      if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
        // Positions as RECEIVED (round 10). An unreadable spread here needs no handling of its own: this helper's
        // body is walked as well, and the call-site rule in asserts() already treats an unreadable argument list
        // as possibly asserting in the permissive pass -- soft. A per-parameter "unknown" here was tried and
        // removed, because no mutation of it changed any result: code no test can see is not a guard.
        const received = receivedArguments(n.arguments);
        (received.readable ? received.args : []).forEach((arg, at) => {
          if (!ts.isIdentifier(arg) || !names.has(arg.text)) return;
          const param = names.get(arg.text);
          const known = knownInvokedPositions(n);
          if (known === null) { unknown.add(param); return; }
          if (known !== undefined) { if (known.has(at)) indexes.add(param); return; }
          const target = ts.isCallExpression(n) && ts.isIdentifier(n.expression) && !names.has(n.expression.text)
            ? resolveHelper(n.expression.text, n) : undefined;
          const inner = target ? invokedParameters(target.fn, visiting) : null;
          if (inner === null || inner.unknown.has(at)) { unknown.add(param); return; }
          if (inner.has(at)) indexes.add(param);
        });
      }
      ts.forEachChild(n, walk);
    };
    walk(fn.body);
    visiting.delete(fn);
    if (uncertain) return null;
    indexes.unknown = new Set([...unknown, ...destructured].filter((i) => !indexes.has(i)));
    return indexes;
  }

  /**
   * `seen` holds helper BODIES, not names: two different functions can share a name in one file, and keying
   * the recursion guard by name was how one of them could stand in for the other.
   */
  /**
   * A declaration whose body only runs if something calls it, so the walk must NOT descend into it.
   *
   * Codex's probe was `test("empty", () => { function unused() { assert.fail("never called"); } })`: Node runs
   * the block, nothing calls `unused`, and the walk counted the assertion inside it simply because the
   * declaration sat under the test body. That made the gate's central promise false in the worst direction --
   * deleting a helper's INVOCATION did not trip it as long as the definition stayed.
   *
   * A function expression passed straight to a call is different and is still followed: `rows.forEach(() =>
   * assert.ok(x))` and `await assert.rejects(async () => { ... })` run their callback, and refusing to look
   * inside those would reject most of the suites in this repository.
   */
  function isFunctionLike(n) {
    return ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n) ||
      ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n) || ts.isConstructorDeclaration(n);
  }

  function onlyRunsWhenCalled(n) {
    if (ts.isFunctionDeclaration(n)) return true;
    if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) {
      const parent = n.parent;
      // Bound to a name -- reachable only through a resolved call to that name.
      if (parent && (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent))) return true;
      return false;
    }
    return false;
  }

  /**
   * Calls that are known to RUN a function handed to them, so a callback's body is reachable through them.
   *
   * Codex's probe for why this cannot be "any call with a function argument":
   *
   *     const emitter = new EventEmitter();
   *     emitter.on("never-emitted", () => { assert.fail("not invoked"); });
   *
   * Node runs the block, nothing emits, and the assertion never executes -- so deleting the emission from a
   * test whose only assertion lives in its listener left the gate green. Registering a callback is not
   * calling it. The difference is not visible in the syntax, so this is a list of APIs that do invoke, and
   * anything not on it makes the block read as empty.
   *
   * That is the conservative direction on purpose: the cost is a hit on a block that does assert through
   * some invoking API not listed here, and a hit is a question in a report that someone reads. The cost the
   * other way is a block that cannot fail, reading as coverage forever.
   */
  // Each API with the argument POSITIONS it invokes (Codex, #1540 round 11: a flat list certified every
  // argument, so `[1].map(x => x, verify)` -- `verify` is the unused thisArg -- vouched for an empty block).
  const INVOKES_ITS_CALLBACK = new Map([
    // array and iterable traversal: the callback is first; a second argument is thisArg or an initial value
    ...["forEach", "map", "filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex",
      "flatMap", "reduce", "reduceRight", "sort"].map((k) => [k, [0]]),
    ["from", [1]], // Array.from(items, mapFn)
    // assertion APIs that call the function they are given
    ...["rejects", "throws", "doesNotThrow", "doesNotReject"].map((k) => [k, [0]]),
    // promise shapes: then(onFulfilled, onRejected); the combinators take iterables, never a callback
    ["then", [0, 1]], ["catch", [0]], ["finally", [0]],
    ...["all", "allSettled", "race", "any"].map((k) => [k, []]),
  ]);

  /** `new Promise(fn)` and `new Map([...])`-style constructors that run what they are given. */
  function constructorInvokes(n) {
    if (!ts.isNewExpression(n)) return false;
    return ts.isIdentifier(n.expression) && n.expression.text === "Promise";
  }

  /**
   * The argument positions a call is KNOWN to invoke: a Set (possibly empty, which is knowledge too), null when
   * it cannot be read (soft), or undefined when the callee is none of these and a same-file helper decides.
   */
  function knownInvokedPositions(n) {
    if (constructorInvokes(n)) return new Set([0]);
    if (!ts.isCallExpression(n)) return undefined;
    let e = n.expression;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    // An immediately-invoked function runs by definition; WHICH of its arguments it then calls is read from
    // its own parameters, as a helper's would be. Before round 11 every argument counted as run.
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) {
      const p = invokedParameters(e);
      return p === null || p.unknown.size > 0 ? null : new Set(p);
    }
    const name = calleeName(n);
    // Cannot read the callee: unknown, so soft. Before round 11 this assumed every argument ran.
    if (name === "") return null;
    const tail = name.split(".").pop() ?? "";
    if (INVOKES_ITS_CALLBACK.has(tail)) return new Set(INVOKES_ITS_CALLBACK.get(tail));
    // A same-file helper called with a callback: the helper's own body decides, and it is followed below.
    return undefined;
  }

  function asserts(node, seen, strict) {
    let found = false;
    // Function-like nodes the STRICT pass may enter, because an invocation path to them is established: an
    // argument at a position that runs, an IIFE, or `.call`/`.apply` on a literal. Codex, #1540 round 15: the
    // old rule listed where a function does NOT run (assigned to a variable or an object property) and missed
    // an array element, a returned closure and a class method -- a block asserting nothing read as covered.
    // An allowlist of entry, not a denylist of storage. The permissive pass keeps its old reach, so what the
    // strict pass now declines is reported soft rather than lost.
    const entered = new Set();
    const unparen = (x) => { while (x && ts.isParenthesizedExpression(x)) x = x.expression; return x; };
    const walk = (n) => {
      if (found) return;
      // A helper whose concise body IS a function (`const make = () => () => assert.fail()`) RETURNS it; calling
      // the helper does not run it (round 15). Strictly not entered; permissively it is, so the block is soft.
      if (n === node && strict && isFunctionLike(n) && n.parent && ts.isArrowFunction(n.parent) && n.parent.body === n) return;
      if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
        if (ts.isCallExpression(n) && isAssertionCall(n)) { found = true; return; }
        // Only a BARE identifier callee invokes a same-file helper. `verify.bind(null)` and
        // `verify.toString()` call a property OF the function and never run its body -- splitting the callee
        // at the first dot treated those as invocations, which Codex reproduced both ways.
        let calledParams = null;
        let resolvedHelper = false;
        // The identifier whose body this call actually runs: `verify()`, and also `verify.call(null)` and
        // `verify.apply(null, [])`, which Codex pointed out do invoke it. Round five restricted resolution to
        // bare identifiers to stop `verify.bind(null)` counting, and over-corrected into failing CI on two
        // forms that genuinely run the helper. `bind` and `toString` stay excluded by the same list that
        // excludes them for assertion chains.
        const invokedHelperName = (() => {
          if (!ts.isCallExpression(n)) return "";
          const e = n.expression;
          if (ts.isIdentifier(e)) return e.text;
          if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) &&
              INVOKING_FUNCTION_PROPERTY.has(e.name.text)) {
            return e.expression.text;
          }
          return "";
        })();
        if (invokedHelperName !== "") {
          const helper = resolveHelper(invokedHelperName, n);
          if (helper) {
            calledParams = invokedParameters(helper.fn);
            resolvedHelper = helper.fn;
            if (!seen.has(helper.body)) {
              seen.add(helper.body);
              if (asserts(helper.body, seen, strict)) { found = true; return; }
            }
          }
        }
        // The receiver still runs: `f().g()` executes `f()`.
        const callee = unparen(n.expression);
        if (callee && isFunctionLike(callee)) entered.add(callee);
        if (callee && ts.isPropertyAccessExpression(callee) && INVOKING_FUNCTION_PROPERTY.has(callee.name.text)) {
          const target = unparen(callee.expression);
          if (target && isFunctionLike(target)) entered.add(target);
        }
        if (n.expression) walk(n.expression);
        // A known API or an IIFE supplies its positions the way a resolved helper does: invoked, known not
        // invoked, or (null) unknown. A resolved same-file helper keeps precedence.
        if (calledParams === null && !resolvedHelper) {
          const known = knownInvokedPositions(n);
          if (known !== undefined && known !== null) calledParams = Object.assign(known, { unknown: new Set() });
        }
        // Codex on #1540: the helper's parameter indexes were matched against the arguments written at the
        // CALL SITE, and `run.call(null, verify)` writes `null` first. Position 0 there is the `this` value,
        // not the helper's first parameter, so every index was off by one through `.call`, and `.apply` does
        // not pass its arguments positionally at all. These are the arguments the helper actually receives.
        // When `.apply` is handed something other than an array literal, what arrives is unreadable, so the
        // positions become unknown rather than wrong.
        let effectiveArgs = n.arguments ?? [];
        let positionsReadable = true;
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) &&
            INVOKING_FUNCTION_PROPERTY.has(n.expression.name.text)) {
          if (n.expression.name.text === "call") {
            effectiveArgs = (n.arguments ?? []).slice(1);
          } else {
            const spread = (n.arguments ?? [])[1];
            if (spread && ts.isArrayLiteralExpression(spread)) effectiveArgs = spread.elements;
            else { effectiveArgs = n.arguments ?? []; positionsReadable = false; }
          }
        }
        if (positionsReadable) {
          const received = receivedArguments(effectiveArgs);
          if (received.readable) effectiveArgs = received.args;
          else positionsReadable = false;
        }
        if (!positionsReadable) {
          calledParams = null;
          // An `.apply` whose argument list is built elsewhere hides where the callback lands and whether it
          // carries an assertion. That is ignorance, not knowledge that nothing asserts, so the permissive
          // pass treats it as possibly asserting and the strict pass does not -- which is exactly what files
          // the block in the soft category instead of failing the build on it.
          if (!strict) { found = true; return; }
        }
        // Parameter DEFAULTS run when their argument is omitted or undefined (Codex, #1540 round 13:
        // `function run(cb = () => assert.ok(true)) { cb(); }` with `run()` asserted, and was a hard hit). A
        // default that is a function counts where its position is invoked (or, permissively, unknown); any other
        // default is evaluated at the call, so it counts as written.
        if (resolvedHelper && positionsReadable) {
          resolvedHelper.parameters.forEach((param, i) => {
            if (found) return;
            // A destructured parameter's own defaults (`{ verify = () => assert.ok(true) } = {}`) are not mapped
            // to what the body invokes, so they count only permissively: soft, never hard (round 14).
            if (!ts.isIdentifier(param.name)) {
              if (!strict && asserts(param, seen, false)) found = true;
              return;
            }
            if (!param.initializer) return;
            const a = effectiveArgs[i];
            const omitted = a === undefined || (ts.isIdentifier(a) && a.text === "undefined") || ts.isVoidExpression(a);
            if (!omitted) return;
            const init = param.initializer;
            const isFnDefault = ts.isArrowFunction(init) || ts.isFunctionExpression(init);
            const runs = !isFnDefault || Boolean(calledParams && calledParams.has(i));
            const maybe = !strict && (calledParams === null || calledParams.unknown.has(i));
            if ((runs || maybe) && asserts(isFnDefault ? init.body : init, seen, strict)) found = true;
          });
          if (found) return;
        }
        effectiveArgs.forEach((arg, i) => {
          if (found) return;
          const isFn = ts.isArrowFunction(arg) || ts.isFunctionExpression(arg);
          const positionRuns = Boolean(calledParams && calledParams.has(i));
          // Did we resolve the callee to a same-file helper whose parameter use we can actually read? If so,
          // "this position is not invoked" is positive knowledge. If not, it is ignorance, and ignorance
          // belongs in the soft category rather than in a CI failure.
          // Known for THIS position (#1540 round 9): the helper was read, and this argument was not forwarded
          // somewhere unread.
          const helperKnown = calledParams !== null && !calledParams.unknown.has(i);
          // A callback passed BY NAME at a position that runs. Codex's twelfth finding, and the only one of
          // the twelve that was a false POSITIVE: `function run(cb) { cb(); }` with `run(verify)` executes
          // `verify`, but walking the identifier `verify` never reached its body, so a legitimate test became
          // a hard hit and failed CI. Extracting an inline callback into a same-file helper must not break
          // the build.
          // Codex's thirteenth: `emitter.once("ready", verify); emitter.emit("ready")` ran the assertion, and
          // the gate failed CI on it, while the same test with an INLINE listener was correctly soft. So
          // extracting an inline listener into a named one broke the build. In the permissive pass a named
          // callback handed to an API we could not resolve is now followed; in the strict pass it still is
          // not, which is what keeps it out of the hard count. A resolved helper that demonstrably ignores
          // the argument stays a hard hit in both passes, because there we KNOW.
          const namedCallbackReachable = positionRuns || (!strict && !helperKnown);
          // Permissively, a position this tool cannot read may run a helper named INSIDE an object or array
          // argument: `runObj({ cb: verify })` with `function runObj({ cb }) { cb(); }` (round 14's neighbour).
          if (!strict && !helperKnown && (ts.isObjectLiteralExpression(arg) || ts.isArrayLiteralExpression(arg))) {
            const inside = (x) => {
              if (found) return;
              const value = ts.isPropertyAssignment(x) ? x.initializer
                : ts.isShorthandPropertyAssignment(x) ? x.name : null;
              const id = value ?? (ts.isIdentifier(x) && !ts.isPropertyAssignment(x.parent) ? x : null);
              if (id && ts.isIdentifier(id)) {
                const named = resolveHelper(id.text, n);
                if (named && !seen.has(named.body)) {
                  seen.add(named.body);
                  if (asserts(named.body, seen, false)) { found = true; return; }
                }
              }
              ts.forEachChild(x, inside);
            };
            ts.forEachChild(arg, inside);
            if (found) return;
          }
          if (namedCallbackReachable && ts.isIdentifier(arg)) {
            const named = resolveHelper(arg.text, n);
            if (named && !seen.has(named.body)) {
              seen.add(named.body);
              if (asserts(named.body, seen, strict)) { found = true; return; }
            }
          }
          // In STRICT mode a function handed to something that is not known to call it is unreachable. In
          // permissive mode it is followed, which is what the gate did before and what most suites rely on.
          if (strict && isFn && !positionRuns) return;
          if (isFn) entered.add(arg);
          walk(arg);
        });
        return;
      }
      if (n !== node && onlyRunsWhenCalled(n)) return;
      if (n !== node && strict && isFunctionLike(n) && !entered.has(n)) return;
      // An INSTANCE field initializer runs only when the class is instantiated (Codex, #1540 round 16:
      // `class K { f = assert.fail() }`, never constructed, read as asserting). Strictly declined -- its computed
      // name, evaluated with the class, is still walked. A STATIC field runs with the class, so it is entered.
      if (n !== node && strict && ts.isPropertyDeclaration(n) &&
          !(n.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) {
        if (ts.isComputedPropertyName(n.name)) walk(n.name);
        return;
      }
      ts.forEachChild(n, walk);
    };
    walk(node);
    return found;
  }

  const empty = [];
  const viaCallback = [];
  let recognised = 0;
  let skipped = 0;
  const visit = (node) => {
    const t = testCall(node, aliases);
    if (t) recognised += 1;
    if (t && t.skipped) skipped += 1;
    if (!t && ts.isCallExpression(node)) {
      // THE BACKSTOP. Shapes were found one at a time on 2026-12-11 (six of them) and a list of shapes is a
      // denylist: it holds the ones somebody thought of. So a call ROOTED at a node:test binding that this
      // tool did not read as a block or a hook, and that carries a function or a leading string, is reported
      // soft. An unknown shape then appears in a list somebody reads instead of in neither.
      const root = rootIdentifier(node.expression);
      const bound = aliases.has(root) || aliases.namespaces.has(root) || aliases.tainted.has(root);
      const tail = calleeName(node).split(".").slice(1);
      const fixture = tail.some((p) => HOOKS.has(p) || p === "mock" || p === "snapshot");
      const blockLike = node.arguments.some((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a)) ||
        (node.arguments[0] !== undefined && ts.isStringLiteralLike(node.arguments[0]));
      if (bound && !fixture && blockLike) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        viaCallback.push({ file: relative(ROOT, file), line: line + 1, title: `(a call to a test binding this tool does not read: ${node.expression.getText(sf).slice(0, 60)})`, unread: true });
      }
    }
    if (t && !t.skipped && !t.body) {
      // Not written inline. With no function at all, Node runs a no-op that passes: a hard hit, because it
      // cannot fail whatever the code under test does. A NAME is resolved lexically, as helpers are, and its
      // body audited like an inline one. Anything else -- an import, a property, a call returning a function --
      // cannot be read from here, so it is reported soft: listed, not failing, and above all not invisible.
      const { line } = sf.getLineAndCharacterOfPosition(t.node.getStart(sf));
      const where = { file: relative(ROOT, file), line: line + 1, title: t.title };
      const named = t.bodyRef && ts.isIdentifier(t.bodyRef) ? resolveHelper(t.bodyRef.text, t.node) : undefined;
      if (!t.bodyRef) empty.push(where);
      else if (!named) viaCallback.push(where);
      else if (!asserts(named.body, new Set([named.body]), true)) {
        if (asserts(named.body, new Set([named.body]), false)) viaCallback.push(where); else empty.push(where);
      }
    }
    if (t && !t.skipped && t.body) {
      // Two questions, because the answers mean different things. STRICT: is an assertion reachable without
      // assuming that a function handed to an unknown API gets called? PERMISSIVE: is one reachable at all?
      const strictly = asserts(t.body, new Set(), true);
      if (!strictly) {
        const { line } = sf.getLineAndCharacterOfPosition(t.node.getStart(sf));
        const where = { file: relative(ROOT, file), line: line + 1, title: t.title };
        if (asserts(t.body, new Set(), false)) viaCallback.push(where); else empty.push(where);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { empty, viaCallback, recognised, skipped };
}

// From the repository root, not a hand-written list of directories: `operator/` held a suite the workflow
// runs and no list included it, which is the same silent exclusion one level up.
const files = roots.length > 0
  ? roots.flatMap((r) => (statSync(r).isDirectory() ? testFiles(r) : [r]))
  : testFiles(ROOT).map((f) => relative(ROOT, f));

const audited = files.map((f) => ({ file: relative(ROOT, f), ...auditFile(f) }));
const all = audited.flatMap((a) => a.empty);
const soft = audited.flatMap((a) => a.viaCallback);
const hits = all.filter((h) => !ALLOWED.has(`${h.file}::${h.title}`));
const excused = all.length - hits.length;
// The honest denominator: a file the detector finds no block in was not examined, whatever the scan count says.
const unrecognised = audited.filter((a) => a.recognised === 0).map((a) => a.file);

const blocks = audited.reduce((n, a) => n + a.recognised, 0);
const skippedBlocks = audited.reduce((n, a) => n + a.skipped, 0);

if (asJson) {
  console.log(JSON.stringify(
    { filesScanned: files.length, blocks, checked: blocks - skippedBlocks, unconditionallySkipped: skippedBlocks, hits, viaCallback: soft, excused, unrecognised },
    null, 2,
  ));
} else {
  console.log(`audit-assert-coverage: ${files.length} test files, ${blocks} test blocks, ${blocks - skippedBlocks} checked.`);
  // Say how many are outside the gate. A block the gate does not check is not a block it found clean, and
  // over-counting them is how the first version excluded 19 conditionally-skipped blocks that do run in CI.
  if (skippedBlocks > 0) console.log(`${skippedBlocks} unconditionally skipped (skip: true, a string reason, or test.skip), so not checked.`);
  if (unrecognised.length > 0) {
    // Say it out loud: these were counted as scanned and were not examined at all.
    console.log("");
    console.log(`${unrecognised.length} file(s) declare tests in a way this tool does not recognise, so NOTHING`);
    console.log("in them was examined. Each needs its test-declaring call taught to testAliases():");
    for (const f of unrecognised) console.log(`  ${f}`);
    console.log("");
  }
  // The backstop's entries are LISTED, never just counted (Codex, #1540 round 8: the workflow runs this without
  // --json, and a count of "soft" told nobody that a block in an unread shape existed, or where).
  const unread = soft.filter((h) => h.unread);
  if (hits.length === 0) {
    console.log(unread.length === 0
      ? "Every test block reaches an assertion, directly or through a same-file helper."
      : "Every test block this tool could READ reaches an assertion. The calls listed below it could not read.");
    if (excused > 0) console.log(`(${excused} on the allowlist, each with a recorded reason.)`);
  } else {
    console.log("");
    console.log(`${hits.length} test block(s) reach no assertion, so nothing in them can fail:`);
    console.log("");
    for (const h of hits) console.log(`  ${h.file}:${h.line}  ${h.title}`);
    console.log("");
    console.log("A hit is a question, not a verdict. An assertion inside a helper imported from ANOTHER file");
    console.log("reads as empty here, and that is the one legitimate case -- add it to ALLOWED in this script");
    console.log("with the helper named. Anything else should be fixed: a block that cannot fail is a block");
    console.log("that tells you nothing, and it reads as coverage to everyone who comes after.");
  }
  if (soft.length - unread.length > 0) {
    console.log("");
    console.log(`${soft.length - unread.length} block(s) reach an assertion ONLY through a callback handed to an API this tool cannot`);
    console.log("resolve, so it cannot tell a callback that runs from one that is merely registered. These do");
    console.log("NOT fail the gate -- see 'the callback question' in this script's header. --json lists them.");
  }
  if (unread.length > 0) {
    console.log("");
    console.log(`${unread.length} call(s) to a node:test binding in a shape this tool does not read. Each may be a block`);
    console.log("Node runs that nobody has examined; teach testCall() the shape, or rewrite the call plainly:");
    for (const h of unread) console.log(`  ${h.file}:${h.line}  ${h.title}`);
  }
}

process.exitCode = ci && hits.length > 0 ? 1 : 0;
