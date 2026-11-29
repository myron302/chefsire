/**
 * Does this source declare at least one test?
 *
 * Asked of the PARSE TREE, not of the text, and the history of this file is the argument for that. Four
 * versions matched text and each was wrong about a different spelling of the same idea:
 *
 *   1. a top-level TAP result named by the file path  -> a real test NAMED after its own file matched too
 *   2. the same, matched verbatim                     -> `./path` strips the prefix and bypassed it
 *   3. a literal `test(` / `it(` / `describe(`        -> `postgresTest(...)`, the dominant postgres gate
 *                                                        here, matched none; ten real suites were rejected
 *                                                        and two CI jobs went red
 *   4. the same plus alias resolution                 -> `// test('disabled', ...)` in a COMMENT satisfied
 *                                                        it, so a file registering nothing was accepted
 *
 * Numbers 1-3 were false positives, which break valid suites; number 4 was a miss, which is the cheap
 * direction but still a hole in the thing meant to catch holes. Comments, string literals and names that
 * merely contain "test" are all free with a parser, and `typescript` is already a dependency of
 * `audit-ci-skips.mjs` -- where the same lesson was learned, in the same words: every regex missed a case the
 * AST did not.
 */
import ts from "typescript";

const RUNNERS = new Set(["test", "it", "describe"]);

/** The name a call expression is reached by: `foo()` -> foo, `foo.bar()` -> foo, `t.test()` -> t. */
function calleeRoot(expression) {
  let current = expression;
  while (ts.isPropertyAccessExpression(current)) current = current.expression;
  return ts.isIdentifier(current) ? current.text : null;
}

function parse(source, fileName = "file.ts") {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true,
    fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/** Identifiers bound to an initialiser that references a runner: `const pgTest = url ? test : test.skip`. */
export function registrationAliases(source, fileName) {
  const names = new Set();
  const sf = typeof source === "string" ? parse(source, fileName) : source;
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      let references = false;
      const look = (inner) => {
        if (references) return;
        if (ts.isIdentifier(inner) && RUNNERS.has(inner.text)) { references = true; return; }
        ts.forEachChild(inner, look);
      };
      look(node.initializer);
      if (references) names.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return names;
}

export function declaresTest(source, fileName = "file.ts") {
  const sf = parse(source, fileName);
  const called = new Set();
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const root = calleeRoot(node.expression);
      if (root) called.add(root);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  for (const name of called) if (RUNNERS.has(name)) return true;
  const aliases = registrationAliases(sf);
  for (const name of called) if (aliases.has(name)) return true;
  return false;
}

/** Every test file the workflow names, as the paths appear in its `run:` lines. */
export function filesNamedByWorkflow(workflowSource) {
  const named = new Set();
  for (const line of workflowSource.split("\n")) {
    if (!/\.test\.tsx?/.test(line)) continue;
    for (const file of line.match(/\S+?\.test\.tsx?(?=\s|$)/g) ?? []) named.add(file);
  }
  return [...named].sort();
}
