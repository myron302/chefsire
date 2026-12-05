/**
 * A throw-away database shaped the way PRODUCTION is, not merely the way Drizzle declares it.
 *
 * `drizzle-kit push` (schema-template-database.ts) is not the whole production schema. This layers on what production also has, so that
 * a 5xx in a suite built on it is a code defect and not a table this database never got:
 *  1. the historical hand-written SQL, read from the unmanaged-table registry (derived, so a new historical file is picked up);
 *  2. the hand-applied docs/ops SQL, also read from the registry, in date order (the file names start with the date). Every entry there
 *     except the unapplied_draft ones; schema-table-coverage.test.ts checks each "applied" claim against the 2026-11-10 read-only
 *     production catalog (#1581). The closure drafts are excluded: production does not have them, and applying them here would hide a
 *     defect rather than reveal one.
 *
 * Moved out of owner-path-500-sweep.postgres.test.ts unchanged (#1580) so the parameterised sweep builds the same database. The rule it
 * encodes: the database a suite builds is a claim about production. Build the database production has before believing a 500.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { cloneSchemaDatabase } from "./schema-template-database";

export async function cloneProductionShapedDatabase(rawUrl: string, label: string) {
  const scratch = await cloneSchemaDatabase(rawUrl, label);
  const { UNMANAGED_TABLES } = await import("../../shared/schema-unmanaged-tables");
  const historical = [...new Set(Object.values(UNMANAGED_TABLES).filter((t) => t.kind === "historical_sql").map((t) => t.origin))].sort();
  const appliedOpsSql = [...new Set(Object.values(UNMANAGED_TABLES)
    .filter((t) => t.kind !== "unapplied_draft" && t.origin.startsWith("docs/ops/"))
    .map((t) => t.origin.split(" ")[0]))].sort();
  assert.ok(appliedOpsSql.length >= 4, `only ${appliedOpsSql.length} applied ops files found in the registry`);
  const repoRoot = new URL("../../", import.meta.url);
  const client = new pg.Client(scratch.config);
  await client.connect();
  try {
    for (const file of [...historical, ...appliedOpsSql]) {
      await client.query(await readFile(new URL(file, repoRoot), "utf8")).catch((error: Error) => {
        throw new Error(`building the production-shaped database: ${file} failed: ${error.message}`);
      });
    }
  } finally {
    await client.end();
  }
  return scratch;
}
