/**
 * A `node --test` reporter that counts, per file, how many tests the runner was asked to queue.
 *
 * Why the runner and not the source: `declares-test.mjs` answers "does this file register a test?" by reading
 * source text, and six versions of it were wrong about some spelling of a registration (a test named after its
 * path, a `./` prefix, an aliased `postgresTest`, a commented-out call, `import { test as check }`, a quoted
 * YAML step). The runner answers the same question exactly, because it is the thing doing the registering.
 *
 * The mechanism, measured on Node 22 with this repository's invocation (`--import tsx --test
 * --test-concurrency=1`): for every file it is given, the parent queues ONE wrapper test whose `file` is that
 * file. Every test the file itself registers produces its own `test:enqueue` with the same `file`. So
 *
 *     a file registered nothing  <=>  exactly one `test:enqueue` event carries its `file`
 *
 * It also sees what the source cannot: a registration behind a condition that is false in this environment
 * (`if (process.env.X) { test(...) }`) queues nothing, so it counts 1, where the static check said "declares".
 *
 * Output: one JSON object `{ "<absolute file>": <count> }`, written when the run ends.
 */
export default async function* countRegistrations(source) {
  const counts = {};
  for await (const event of source) {
    if (event.type !== "test:enqueue") continue;
    const file = event.data?.file;
    if (typeof file !== "string") continue;
    counts[file] = (counts[file] ?? 0) + 1;
  }
  yield `${JSON.stringify(counts)}\n`;
}
