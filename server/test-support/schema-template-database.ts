/**
 * A PostgreSQL database built the way production's schema is built: the real `drizzle-kit push` over the real schema sources.
 *
 * The push is slow (it drives drizzle-kit as a child process), so the result is cached as a TEMPLATE database keyed by a hash of the
 * schema sources, built at most once per schema revision and serialized across test processes by an advisory lock. Every caller then
 * clones it with `CREATE DATABASE ... TEMPLATE`, which is fast, and drops its clone afterwards.
 *
 * Moved out of catering-square-harness.ts unchanged (same template name, so both share one cache) so that suites which need the whole
 * schema without the Square machinery can use it too. Only loopback databases whose name contains "test" are accepted.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { parseLocalTestDatabaseUrl, type LocalTestDbConfig } from "./local-test-database";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function walk(directory: string, files: string[] = []): string[] {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) files.push(full);
  }
  return files;
}

function schemaHash(): string {
  const hash = createHash("sha256");
  for (const file of [path.join(root, "shared", "schema.ts"), path.join(root, "shared", "schema.dm.ts"), ...walk(path.join(root, "shared", "schema")), path.join(root, "shared", "catering-booking-activity-events.ts"), path.join(root, "drizzle.config.ts")].sort()) {
    if (fs.existsSync(file)) hash.update(file).update(fs.readFileSync(file));
  }
  return hash.digest("hex").slice(0, 12);
}

export const withDatabase = (config: LocalTestDbConfig, database: string): LocalTestDbConfig => ({ ...config, database });
export const urlOf = (config: LocalTestDbConfig) => `postgres://${encodeURIComponent(config.user ?? "postgres")}${config.password ? `:${encodeURIComponent(config.password)}` : ""}@${config.host}:${config.port}/${config.database}`;

/** Builds (once per schema revision, serialized across test processes) the template database every caller clones. */
export async function ensureSchemaTemplate(config: LocalTestDbConfig): Promise<string> {
  const name = `chefsire_test_c2q_${schemaHash()}`;
  const admin = new pg.Client(config);
  await admin.connect();
  try {
    await admin.query("SELECT pg_advisory_lock(7217001)");
    const exists = await admin.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [name]);
    if (exists.rowCount === 0) {
      const staging = `${name}_build_${process.pid}`;
      await admin.query(`CREATE DATABASE ${staging}`);
      const result = spawnSync("npx", ["drizzle-kit", "push", "--force"], { cwd: root, env: { ...process.env, DATABASE_URL: urlOf(withDatabase(config, staging)) }, encoding: "utf8", timeout: 300_000 });
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`.slice(-2000));
      await admin.query(`ALTER DATABASE ${staging} RENAME TO ${name}`);
    }
    await admin.query("SELECT pg_advisory_unlock(7217001)");
  } finally {
    await admin.end();
  }
  return name;
}

/** A throw-away clone of the schema template. The returned config is loopback-guarded; call `drop()` when done. */
export async function cloneSchemaDatabase(rawUrl: string, label: string): Promise<{ config: LocalTestDbConfig; url: string; drop(): Promise<void> }> {
  const base = parseLocalTestDatabaseUrl(rawUrl);
  const template = await ensureSchemaTemplate(base);
  const database = `chefsire_test_${label}_${process.pid}_${randomBytes(3).toString("hex")}`.toLowerCase().replace(/[^a-z0-9_]/g, "_");
  const admin = new pg.Client(base);
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${database} TEMPLATE ${template}`);
  } finally {
    await admin.end();
  }
  const config = withDatabase(base, database);
  const url = urlOf(config);
  parseLocalTestDatabaseUrl(url); // the derived URL passes the same guard
  return {
    config,
    url,
    async drop() {
      const dropper = new pg.Client(base);
      await dropper.connect();
      try {
        await dropper.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      } finally {
        await dropper.end();
      }
    },
  };
}
