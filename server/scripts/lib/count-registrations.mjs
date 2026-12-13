/**
 * A `node --test` reporter that says, per file, whether the file registered any test at all.
 *
 * Why the runner and not the source: `declares-test.mjs` answers "does this file register a test?" by reading
 * source text, and six versions of it were wrong about some spelling of a registration (a test named after its
 * path, a `./` prefix, an aliased `postgresTest`, a commented-out call, `import { test as check }`, a quoted
 * YAML step). The runner answers the same question exactly, because it is the thing doing the registering.
 *
 * THE MECHANISM, and why it is not a count. Measured on Node 22.23.5 with this repository's invocation
 * (`--import tsx --test --test-concurrency=1`). For every file it is given, the parent queues ONE wrapper test:
 * `file` is that file, `line` 1, `column` 1, `name` the path as given. Then:
 *
 *   - if the file registers tests, those tests are reported IN PLACE OF the wrapper, and the wrapper itself is
 *     never reported as a result;
 *   - if it registers nothing, the wrapper itself is reported as a passing test. That is the hole (#1563): Node
 *     counts the loaded file as one passing test, so `passed === 0` never trips.
 *
 * So:   a file registered nothing  <=>  its own wrapper is reported as a test result
 *
 * The first version of this reporter counted `test:enqueue` events carrying the file instead, and Codex broke it
 * on #1565: a test registered through an imported helper (`registerSharedTests as test`) carries the HELPER's
 * path in `file`, because `file` is the call site of `test()`, not the suite being run. The suite's count stayed
 * at 1 and a valid suite read as empty -- a false positive, the expensive direction for this gate. Whether the
 * wrapper ran as a leaf does not depend on where the registrations were written, only on whether there were any.
 *
 * It still sees what the source cannot: a registration behind a condition that is false here
 * (`if (process.env.X) { test(...) }`) registers nothing, so the wrapper is reported.
 *
 * The one shape it would misread, stated rather than glossed: a real top-level test whose call starts at line 1
 * column 1 of its file AND is named exactly the path the batch was given. A registration cannot sit at 1:1
 * behind an `import` on the same line, so this needs a file that opens with a bare `test(` call carrying its
 * own path as its name. A test merely named after its path, anywhere else, is fine and is in the suite.
 *
 * Output: one JSON object `{ "<absolute file>": "registered" | "nothing" }`, written when the run ends. A file
 * the runner never queued does not appear, and the caller treats that as "nothing", not as safe.
 */
export default async function* countRegistrations(source) {
  const wrappers = new Map(); // file -> wrapper name, from the first 1:1 enqueue at nesting 0 carrying the file
  const verdict = {};
  for await (const event of source) {
    const data = event.data;
    if (!data || typeof data.file !== "string") continue;
    const isWrapperShape = data.nesting === 0 && data.line === 1 && data.column === 1;
    if (event.type === "test:enqueue" && isWrapperShape && !wrappers.has(data.file)) {
      wrappers.set(data.file, data.name);
      verdict[data.file] ??= "registered";
      continue;
    }
    if ((event.type === "test:pass" || event.type === "test:fail") && isWrapperShape && wrappers.get(data.file) === data.name) {
      verdict[data.file] = "nothing";
    }
  }
  yield `${JSON.stringify(verdict)}\n`;
}
