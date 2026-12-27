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
import { readFile, readdir } from "node:fs/promises";
import pg from "pg";
import { cloneSchemaDatabase } from "./schema-template-database";

/**
 * The docs/ops SQL files the per-table registry cannot name, because they add no table of their own. Each has a reason; every file in
 * docs/ops/*.sql must be named by the registry or here, so a new hand-applied file cannot be silently left out of the database tests build
 * (#1600: deactivation was left out, and every POST /users/:id/deactivate answered 500 on the old account_status check here only).
 */
export const OPS_SQL_WITHOUT_A_TABLE: Record<string, { apply: boolean; why: string }> = {
  "docs/ops/2026-11-10-account-deactivation.sql": { apply: true, why: "applied: widens account_status_status_check to allow 'deactivated'; part3b-neon-live-schema-verification.md confirms production allows exactly restricted, suspended, deactivated" },
  "docs/ops/2026-11-09-users-phone.sql": { apply: true, why: "applied 2026-11-09 (its own header): the users.phone column is in Drizzle, but its E.164 check and partial unique index are not (users-auth.ts says so)" },
  "docs/ops/2026-11-09-prod-schema-catchup.sql": { apply: false, why: "generated FROM shared/schema.ts: every table and column it adds is already in the Drizzle push this database starts from" },
  "docs/ops/2026-11-10-account-closure-preparation.sql": { apply: false, why: "UNAPPLIED closure draft (owner approval required); applying it would allow 'closed', which production refuses" },
  "docs/ops/part3b-readonly-fk-audit.sql": { apply: false, why: "a read-only catalog query, not DDL" },
};

/**
 * Where production has something in a shape no file above builds, and the evidence for production's shape is written down. A table
 * here is created in production's shape BEFORE any runtime CREATE TABLE IF NOT EXISTS can create the newer one, which in production
 * leaves the older table as it is.
 */
export const PRODUCTION_CORRECTIONS: Array<[why: string, statement: string]> = [
  [
    "pantry_items.household_id references pantry_households in production (docs/ops/part3b-neon-full-fk-catalog.md, 2026-11-10); " +
      "server/drizzle/20260106_household_pantry.sql points it at the older households table. Checked by production-fk-fidelity",
    `ALTER TABLE pantry_items DROP CONSTRAINT IF EXISTS pantry_items_household_id_fkey;
     ALTER TABLE pantry_items ADD CONSTRAINT pantry_items_household_id_fkey
       FOREIGN KEY (household_id) REFERENCES pantry_households(id) ON DELETE SET NULL`,
  ],
  [
    "wedding_budget_settings in production (2026-11-09) has user_id text, no created_at and no foreign key, as " +
      "wedding-budget-settings.postgres.test.ts reproduces; routes/wedding-budget-settings.ts's runtime DDL would create a newer shape " +
      "(Codex on #1686: a SELECT of created_at would pass here and fail there)",
    `CREATE TABLE IF NOT EXISTS wedding_budget_settings (
       user_id text PRIMARY KEY,
       budget_min integer NOT NULL DEFAULT 5000,
       budget_max integer NOT NULL DEFAULT 50000,
       guest_count integer NOT NULL DEFAULT 100,
       allocations jsonb,
       updated_at timestamptz NOT NULL DEFAULT now()
     )`,
  ],
  [
    "wedding_vendor_listings in production predates routes/wedding-vendor-listings.ts's CREATE TABLE (agreed_to_terms, integer id, " +
      "email/category/city NOT NULL, an older status/plan vocabulary), as wedding-vendor-legacy-table.postgres.test.ts reproduces; its " +
      "user_id and reviewed_by both reference users ON DELETE SET NULL (docs/ops/part3b-neon-full-fk-catalog.md, 2026-11-10). The " +
      "route's own ALTERs then bring it up to what the code writes, as they do in production (Codex on #1686)",
    `CREATE TABLE IF NOT EXISTS wedding_vendor_listings (
       id SERIAL PRIMARY KEY,
       user_id VARCHAR REFERENCES users(id) ON DELETE SET NULL,
       business_name VARCHAR NOT NULL,
       contact_name VARCHAR,
       email VARCHAR NOT NULL,
       phone VARCHAR,
       website VARCHAR,
       instagram_handle VARCHAR,
       category VARCHAR NOT NULL,
       city VARCHAR NOT NULL,
       state VARCHAR,
       description TEXT,
       min_price INTEGER,
       max_price INTEGER,
       years_in_business VARCHAR,
       plan VARCHAR NOT NULL DEFAULT 'basic' CONSTRAINT wedding_vendor_listings_plan_check CHECK (plan IN ('basic', 'featured', 'premium')),
       status VARCHAR NOT NULL DEFAULT 'pending' CONSTRAINT wedding_vendor_listings_status_check CHECK (status IN ('pending', 'approved', 'rejected', 'active', 'suspended')),
       reviewed_at TIMESTAMP,
       reviewed_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
       admin_notes TEXT,
       agreed_to_terms BOOLEAN NOT NULL DEFAULT false,
       ip_address VARCHAR,
       created_at TIMESTAMP NOT NULL DEFAULT now(),
       updated_at TIMESTAMP NOT NULL DEFAULT now()
     )`,
  ],
];

export async function cloneProductionShapedDatabase(rawUrl: string, label: string) {
  const scratch = await cloneSchemaDatabase(rawUrl, label);
  const { UNMANAGED_TABLES } = await import("../../shared/schema-unmanaged-tables");
  const historical = [...new Set(Object.values(UNMANAGED_TABLES).filter((t) => t.kind === "historical_sql").map((t) => t.origin))].sort();
  const appliedOpsSql = [...new Set(Object.values(UNMANAGED_TABLES)
    .filter((t) => t.kind !== "unapplied_draft" && t.origin.startsWith("docs/ops/"))
    .map((t) => t.origin.split(" ")[0]))].sort();
  assert.ok(appliedOpsSql.length >= 4, `only ${appliedOpsSql.length} applied ops files found in the registry`);
  const repoRoot = new URL("../../", import.meta.url);
  const registryNamed = new Set(Object.values(UNMANAGED_TABLES).map((t) => t.origin.split(" ")[0]).filter((o) => o.startsWith("docs/ops/")));
  const onDisk = (await readdir(new URL("docs/ops/", repoRoot))).filter((f) => f.endsWith(".sql")).map((f) => `docs/ops/${f}`).sort();
  const unclassified = onDisk.filter((f) => !registryNamed.has(f) && !OPS_SQL_WITHOUT_A_TABLE[f]);
  assert.deepEqual(unclassified, [], "a docs/ops SQL file neither the unmanaged-table registry nor OPS_SQL_WITHOUT_A_TABLE names: say whether production has it");
  const stale = Object.keys(OPS_SQL_WITHOUT_A_TABLE).filter((f) => !onDisk.includes(f) || registryNamed.has(f));
  assert.deepEqual(stale, [], "OPS_SQL_WITHOUT_A_TABLE names a file that is gone or that the registry already names");
  // After the registry's files, not sorted in among them: these only alter what those create (deactivation widens account-status's check,
  // and "account-deactivation" sorts before "account-status").
  appliedOpsSql.push(...Object.entries(OPS_SQL_WITHOUT_A_TABLE).filter(([, v]) => v.apply).map(([f]) => f));
  const client = new pg.Client(scratch.config);
  await client.connect();
  try {
    for (const file of [...historical, ...appliedOpsSql]) {
      await client.query(await readFile(new URL(file, repoRoot), "utf8")).catch((error: Error) => {
        throw new Error(`building the production-shaped database: ${file} failed: ${error.message}`);
      });
    }
    for (const [why, statement] of PRODUCTION_CORRECTIONS) {
      await client.query(statement).catch((error: Error) => {
        throw new Error(`building the production-shaped database: correction "${why}" failed: ${error.message}`);
      });
    }
    // The competition tables in production's shape (GPT's read-only column read, 2026-12-27 03:39 UTC), checked against
    // server/db/competitions.ts before any suite uses them. See competition-tables.ts for the evidence and what it does not cover.
    const { buildDeclaredCompetitionTables } = await import("./competition-tables");
    await buildDeclaredCompetitionTables(client).catch((error: Error) => {
      throw new Error(`building the production-shaped database: the competition tables failed: ${error.message}`);
    });
  } finally {
    await client.end();
  }
  return scratch;
}
