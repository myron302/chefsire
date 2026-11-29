/**
 * Does this source declare at least one test?
 *
 * Extracted so it can be tested against the REAL corpus rather than against fixtures, which is the whole
 * lesson of how it got here. Three earlier versions of this predicate lived inside `run-ci-batch.mjs`, each
 * declared immune to a class of input and each wrong about a different spelling of the same idea:
 *
 *   1. a top-level TAP result named by the file path  -> a real test NAMED after its own file matched too
 *   2. the same, matched verbatim                     -> `./path` strips the prefix and bypassed it
 *   3. a literal `test(` / `it(` / `describe(`        -> `postgresTest(...)`, the dominant postgres pattern
 *                                                        here, matches none of them; ten real suites were
 *                                                        rejected and two CI jobs went red
 *
 * Fixtures could not have caught any of those, because the same assumptions that produced the predicate
 * produced the fixtures. Only the corpus could, so the corpus is now a test: see declares-test.test.ts, which
 * runs this over every file the workflow names.
 */

/** `test(`, `it(`, `describe(`, and their `.skip` / `.only` forms, as a call and not as part of a longer name. */
const DIRECT = /(^|[^\w.])(test|it|describe)\s*(\.\s*\w+\s*)?\(/m;

/**
 * Identifiers bound to something that mentions a runner function, which is how this repository gates postgres
 * suites: `const postgresTest = adminUrl ? test : test.skip;`.
 */
export function registrationAliases(source) {
  const names = new Set();
  for (const match of source.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*([^;\n]*)/g)) {
    if (/\b(test|it|describe)\b/.test(match[2])) names.add(match[1]);
  }
  return names;
}

export function declaresTest(source) {
  if (DIRECT.test(source)) return true;
  for (const name of registrationAliases(source)) {
    if (new RegExp(`(^|[^\\w.])${name}\\s*\\(`, "m").test(source)) return true;
  }
  return false;
}

/** Every test file the workflow names, as the paths appear in its `run:` lines. */
export function filesNamedByWorkflow(workflowSource) {
  const named = new Set();
  for (const line of workflowSource.split("\n")) {
    if (!/^\s*run:\s*node/.test(line) && !/\.test\.tsx?/.test(line)) continue;
    for (const file of line.match(/\S+?\.test\.tsx?(?=\s|$)/g) ?? []) named.add(file);
  }
  return [...named].sort();
}
