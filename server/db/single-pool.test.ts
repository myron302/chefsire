/**
 * The running server opens database connections through ONE pool: server/db/index.ts.
 *
 * That pool carries the protections a pool needs here: an "error" listener (without one, an idle connection dropped by
 * Neon or the network is an uncaught exception, and server/index.ts exits on those), a connection timeout, `max: 5`
 * against Neon's connection limit, and sslmode. A second pool built anywhere else carries none of them unless someone
 * remembers to copy each one. server/routes/substitutions.ts did build one, and every substitution search followed by
 * a Neon suspend could restart the site (substitutions-pool-idle-drop.postgres.test.ts).
 *
 * So this reads every server module that ships and refuses any other pool or client constructor. The seed CLIs are
 * one-shot processes that end their own pool, and are the only exceptions. Tests, test support and scripts are out of
 * scope: they never run inside the server.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(serverDir, "..");

const OWNER = "server/db/index.ts";
/** Standalone CLIs (`tsx server/seed*.ts`), not imported by the server. */
const CLI_EXCEPTIONS = new Set(["server/seed.ts", "server/seed-substitutions.ts"]);
/** Directories of operator CLIs, run by hand and never imported by the server. */
const CLI_DIRECTORIES = ["node_modules", "test-support", "scripts", "operator", "__tests__", "test"];

/**
 * `new Pool(` and `new pg.Pool(`, `new pg.Client(`, and Neon's HTTP `neon(` connector. A bare `new Client(` is not
 * matched: that is Square's SDK client in server/lib/square-client.ts, which is not a database connection.
 */
const CONSTRUCTS_CONNECTION = /\bnew\s+(?:[A-Za-z_$][\w$]*\.)?Pool\s*\(|\bnew\s+pg\.Client\s*\(|\bneon\s*\(\s*[A-Za-z_$"'`]/;

function shippedModules(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (CLI_DIRECTORIES.includes(entry.name)) continue;
      out.push(...shippedModules(full));
    } else if (/\.(ts|mts|js|mjs)$/.test(entry.name) && !/\.test\.(ts|tsx|mts|js|mjs)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

test("only server/db/index.ts constructs a database pool or client in server code", () => {
  const constructors = shippedModules(serverDir)
    .map((file) => path.relative(repo, file).split(path.sep).join("/"))
    .filter((rel) => !CLI_EXCEPTIONS.has(rel))
    .filter((rel) => CONSTRUCTS_CONNECTION.test(fs.readFileSync(path.join(repo, rel), "utf8")));
  assert.deepEqual(constructors, [OWNER]);
});

test("the one pool listens for idle connection errors", () => {
  // The owner is found by the scan above, so this is not checking a file that might no longer be the one in use.
  const source = fs.readFileSync(path.join(repo, OWNER), "utf8");
  assert.match(source, /pool\.on\(\s*"error"/);
});

test("the pattern recognises the shapes it is meant to refuse", () => {
  // Guards the guard: a pattern that matched nothing would pass the first test trivially.
  for (const shape of [
    `const pool = new Pool({ connectionString: DATABASE_URL });`,
    `const p = new pg.Pool({ max: 2 });`,
    `const c = new pg.Client(url);`,
    `const sql = neon(process.env.DATABASE_URL!);`,
  ]) assert.equal(CONSTRUCTS_CONNECTION.test(shape), true, shape);
  for (const shape of [`import type { PoolClient } from "pg";`, `const square = new Client({ accessToken });`, `// a new Pool would be wrong here`, `const client = await pool.connect();`]) {
    assert.equal(CONSTRUCTS_CONNECTION.test(shape), false, shape);
  }
});
