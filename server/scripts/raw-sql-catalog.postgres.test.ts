/**
 * Every raw SQL statement shipped server code writes names tables and columns the production-shaped database has.
 *
 * Why this exists. The pantry expiring-items job (cron, 09:00 and 18:00) read `pantry_items.expiry_date`; the column is
 * `expiration_date`. Drizzle's typed builder cannot make that mistake, but a raw `sql` template can, and this one sat in a cron job
 * that swallowed its own error, so it failed on every run and nothing noticed (#1685). The class is "a raw statement naming
 * something the table does not have", and PostgreSQL can answer it for every statement at once without running any: PREPARE
 * resolves every table and column and executes nothing.
 *
 * How. Each outermost `sql` template in shipped server code (test-support/raw-sql-templates.ts, by the TypeScript compiler API) is
 * rendered with `$n` placeholders. On a fresh production-shaped database:
 *  1. every parameterless runtime DDL template (`CREATE TABLE IF NOT EXISTS ...`, `ALTER ...`) is applied until nothing more
 *     applies, as production's boot and first requests do, so tables the code creates for itself exist;
 *  2. every statement-shaped template (SELECT, WITH, INSERT, UPDATE, DELETE) is PREPAREd.
 * An undefined table (42P01) or column (42703) fails the suite unless KNOWN names it, with why; a KNOWN entry that no longer
 * happens fails it too, so the list cannot go stale.
 *
 * What it does NOT check, said plainly so nobody reads its green as more:
 *  - fragments (a `sql` template that is not a whole statement, e.g. inside a Drizzle `.where()`): about 400, not checked;
 *  - statements whose text PostgreSQL cannot parse once substitutions are placeholders (a fragment held in a variable, `sql.join`):
 *    counted and printed, not checked; a floor on the checked count stops that number from quietly swallowing everything;
 *  - SQL built outside `sql` templates (`pool.query("...")` strings), and code under server/scripts.
 *
 * Real SQL (CS_TEST_PG_URL; skipped otherwise).
 */
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { isRuntimeDdl, isStatement, rawSqlTemplatesIn, shippedRawSqlTemplates, type RawSqlTemplate } from "../test-support/raw-sql-templates";

const PG_URL = process.env.CS_TEST_PG_URL;
const REPO = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");

/**
 * Undefined tables or columns that are expected, keyed `file :: PostgreSQL message`. Each says why and what would end it.
 * Keyed by message rather than line, so an edit above a known statement does not fail the suite, and a NEW undefined name in the
 * same file does.
 */
const KNOWN: Record<string, string> = {
  "server/routes/pantry/household-utils.ts :: column m.created_at does not exist":
    "OPEN SCHEMA QUESTION (docs/ops/launch-campaign.md, the pantry_household_members row): Drizzle declares joined_at, so this " +
    "database has joined_at; the runtime DDL (pantry/household-schema.ts) declares created_at, and production almost certainly has " +
    "created_at (its two foreign keys are ON DELETE CASCADE, which only the created_at definitions declare). So the live route most " +
    "likely works and Drizzle has drifted. Ends when the read-only information_schema query in the record is run and Drizzle corrected.",
  "server/lib/closure-media-candidates.ts :: relation \"closure_media_candidates\" does not exist":
    "UNAPPLIED closure draft: the table is in docs/ops/2026-11-10-account-closure-preparation.sql, which production does not have " +
    "and which needs Myron's approval (permanent account closure stop). The code is behind the closure hard switch.",
  "server/lib/closure-media-outbox.ts :: relation \"account_closure_media_cleanup\" does not exist":
    "UNAPPLIED closure draft, as above.",
};

/** Below this many PREPAREd statements the suite has stopped checking what it claims to; measured 468 on 2026-12-12. */
const MIN_CHECKED = 440;

type Finding = { key: string; at: string };

async function applyRuntimeDdl(client: pg.Client, templates: RawSqlTemplate[]) {
  let pending = templates.filter((t) => isRuntimeDdl(t.text) && !/\$\d/.test(t.text));
  for (let pass = 0; pass < 8 && pending.length; pass++) {
    const next: RawSqlTemplate[] = [];
    for (const t of pending) { try { await client.query(t.text); } catch { next.push(t); } }
    if (next.length === pending.length) break;
    pending = next;
  }
  return pending;
}

async function prepareAll(client: pg.Client, templates: RawSqlTemplate[]) {
  const findings: Finding[] = [];
  const uncheckable: string[] = [];
  let checked = 0;
  for (const t of templates.filter((x) => isStatement(x.text))) {
    try {
      await client.query(`PREPARE raw_sql_catalog AS ${t.text}`);
      await client.query(`DEALLOCATE raw_sql_catalog`);
      checked++;
    } catch (e: any) {
      if (e.code === "42P01" || e.code === "42703") { checked++; findings.push({ key: `${t.file} :: ${e.message}`, at: `${t.file}:${t.line}` }); }
      else uncheckable.push(`${t.file}:${t.line} ${e.code} ${e.message}`);
    }
  }
  return { findings, uncheckable, checked };
}

test("the extractor renders nested, conditional and raw templates, and flags what it cannot render", () => {
  const src = [
    "const a = sql`SELECT id FROM users WHERE id = ${id} ${flag ? sql`AND name = ${n}` : sql``} LIMIT ${sql.raw('5')}`;",
    "const b = sql`SELECT * FROM ${sql.identifier(t)}`;",
    "const c = sql`SELECT 1 FROM users WHERE ${sql`id = ${x}`}`;",
  ].join("\n");
  const got = rawSqlTemplatesIn("x.ts", src);
  assert.deepEqual(got.map((g) => [g.line, g.text, g.unresolved]), [
    [1, "SELECT id FROM users WHERE id = $1 AND name = $2 LIMIT 5", false],
    [2, "SELECT * FROM $1", true],
    [3, "SELECT 1 FROM users WHERE id = $1", false],
  ]);
});

if (!PG_URL) {
  test("raw SQL against the production-shaped catalog (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "rawsqlcatalog");
  const client = new pg.Client(scratch.config);
  await client.connect();
  const templates = shippedRawSqlTemplates(REPO);

  test.after(async () => {
    await client.end();
    await scratch.drop();
  });

  test("every parameterless runtime DDL template applies on the production-shaped database", async () => {
    assert.ok(templates.length > 1000, `only ${templates.length} sql templates found: the extractor has stopped finding them`);
    const never = await applyRuntimeDdl(client, templates);
    assert.deepEqual(never.map((t) => `${t.file}:${t.line}`), []);
  });

  test("the check catches a statement naming a column its table does not have (the #1685 defect, planted)", async () => {
    const planted = rawSqlTemplatesIn("planted.ts", "const q = sql`SELECT pi.id FROM pantry_items pi WHERE pi.expiry_date >= CURRENT_DATE AND pi.user_id = ${u}`;");
    const { findings, checked } = await prepareAll(client, planted);
    assert.equal(checked, 1);
    assert.deepEqual(findings.map((f) => f.key), ["planted.ts :: column pi.expiry_date does not exist"]);
  });

  test("every raw SQL statement in shipped server code names only tables and columns that exist, or is KNOWN", async () => {
    const { findings, uncheckable, checked } = await prepareAll(client, templates);
    console.log(`raw-sql-catalog: ${checked} statements PREPAREd; ${uncheckable.length} not checkable:\n  ${uncheckable.join("\n  ")}`);
    assert.ok(checked >= MIN_CHECKED, `only ${checked} statements were checked (floor ${MIN_CHECKED}); the rest were not checkable`);
    const unexpected = findings.filter((f) => !(f.key in KNOWN)).map((f) => `${f.at}  ${f.key}`);
    assert.deepEqual(unexpected, [], "a raw statement names a table or column the production-shaped database does not have");
    const stale = Object.keys(KNOWN).filter((k) => !findings.some((f) => f.key === k));
    assert.deepEqual(stale, [], "a KNOWN entry no longer happens: delete it");
  });
}
