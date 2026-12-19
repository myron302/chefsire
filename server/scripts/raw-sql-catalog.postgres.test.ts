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
 *  - fragments (a `sql` template that is not a whole statement, e.g. inside a Drizzle `.where()`) on their own; a fragment a statement
 *    uses through a const or a single-return helper IS checked, inlined into that statement;
 *  - a substitution typed `any` that cannot be resolved is bound as a value. Nearly all are values (`req.user.id`), but one could be
 *    a fragment; the number of such statements is held to MAX_ANY_TYPED_STATEMENTS, so it can only go down without a review;
 *  - statements whose text PostgreSQL cannot parse once substitutions are placeholders (a fragment held in a variable, `sql.join`):
 *    counted and printed, not checked; a floor on the checked count stops that number from quietly swallowing everything;
 *  - SQL built outside `sql` templates (`pool.query("...")` strings), and code under server/scripts.
 *
 * Real SQL (CS_TEST_PG_URL; skipped otherwise).
 */
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { isRuntimeDdl, isStatement, rawSqlTemplatesIn, shippedRawSqlTemplates, shippedSqlMutations, shippedUnrecognizedSqlTags, unrecognizedSqlTags, type RawSqlTemplate } from "../test-support/raw-sql-templates";

const PG_URL = process.env.CS_TEST_PG_URL;
const REPO = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");

/** A planted source, type-checked like shipped code. Its free names are declared at the END, so line numbers are the source's own. */
const DECLS = "\ndeclare const id: string, n: string, t: string, x: string, i: string, u: string;\n" +
  "declare const flag: boolean, f: boolean, g: boolean, c0: boolean, c1: boolean, c2: boolean, c3: boolean, c4: boolean, c5: boolean;\n" +
  "declare function wrap(x: unknown): string;\n";
const tpl = (file: string, source: string) => rawSqlTemplatesIn(REPO, file, source + DECLS);

/**
 * Undefined tables or columns that are expected, keyed `file :: PostgreSQL message`, with how many statements (variants) produce it
 * and why. Keyed by message rather than line, so an edit above a known statement does not fail the suite; counted, so a SECOND
 * statement with the same message cannot hide behind the first's entry (Codex on #1686).
 */
const KNOWN: Record<string, { count: number; why: string }> = {
  "server/routes/pantry/household-utils.ts :: column m.created_at does not exist": { count: 2, why:
    "OPEN SCHEMA QUESTION (docs/ops/launch-campaign.md, the pantry_household_members row): Drizzle declares joined_at, so this " +
    "database has joined_at; the runtime DDL (pantry/household-schema.ts) declares created_at, and production almost certainly has " +
    "created_at (its two foreign keys are ON DELETE CASCADE, which only the created_at definitions declare). So the live route most " +
    "likely works and Drizzle has drifted. Ends when the read-only information_schema query in the record is run and Drizzle corrected." },
  "server/lib/closure-media-candidates.ts :: relation \"closure_media_candidates\" does not exist": { count: 1, why:
    "UNAPPLIED closure draft: the table is in docs/ops/2026-11-10-account-closure-preparation.sql, which production does not have " +
    "and which needs Myron's approval (permanent account closure stop). The code is behind the closure hard switch." },
  "server/lib/closure-media-outbox.ts :: relation \"account_closure_media_cleanup\" does not exist": { count: 1, why:
    "UNAPPLIED closure draft, as above." },
};

/**
 * The known blind spot, ratcheted: statements with a substitution typed `any`/`unknown` that cannot be resolved. Each is bound as a
 * value; nearly all are (`req.user.id`), but a fragment typed `any` would hide its SQL. Measured 2026-12-12 at 99; 46 on 2026-12-13 after typing member IDs;
 * 19 on 2026-12-13 after typing staff and ops auth substitutions. 0 on 2026-12-19 (#1800), each typed where its value comes from (a JSON body
 * checked with typeof, a zod parse, a database row); one of the 19 was a real fragment, meal-plans' ORDER BY, now chosen inside the template.
 * Keep it at 0: type a new substitution at its source rather than raising this, and never with `as string`, which a SQL object survives.
 */
const MAX_ANY_TYPED_STATEMENTS = 0;

/** Below this many PREPAREd statements the suite has stopped checking what it claims to; measured 461 on 2026-12-12, after incomplete renderings stopped counting. */
/**
 * Statements this suite cannot check, per file, each with why. Measured 2026-12-12. A new uncheckable statement fails the suite until
 * it is given a disposition here (Codex on #1686: an incomplete rendering must not quietly count as clean).
 */
const UNCHECKABLE: Record<string, number> = {
  "server/lib/closure-cascade-risks.ts": 1, // sql.join over a computed list
  "server/lib/closure-private-content-erasure.ts": 1, // table and predicate are fragments in variables (closure, behind the hard switch)
  "server/lib/closure-private-content-inventory.ts": 1, // the same
  "server/lib/dm-notification-recipients.ts": 2, // IN (${ids}) where ids is sql.join over values
  "server/lib/member-content-write-lock.ts": 2, // sql.join / computed fragments
  "server/lib/recipe-visibility.ts": 2, // computed fragments
  "server/lib/sample-post-counts.ts": 1, // sql.join
  "server/lib/staff-recovery.ts": 1, // computed fragment
  "server/lib/staff-session.ts": 2, // computed fragments
  "server/lib/wedding-vendor-import.ts": 1, // VALUES list built with sql.join
  "server/routes/analytics.ts": 1, // column list is a fragment in a variable
  "server/routes/cook-together.ts": 6, // recipeVisibleToViewer (recipe-visibility.ts) builds its predicate from computed fragments
  "server/routes/drinks.ts": 1, // table name is a fragment in a variable
  "server/routes/duets.ts": 6, // DUET_COLUMNS is sql.raw over a computed string; recipeVisibleToViewer as above
  "server/routes/ops-auth.ts": 1, // parameter type PostgreSQL cannot infer without the value
  "server/routes/ops-staff-users.ts": 2, // one computed fragment; one parameter type PostgreSQL cannot infer
  "server/routes/substitutions.ts": 1, // VALUES list and column are fragments in variables
  "server/services/marketplace-checkout-reconciliation.ts": 1, // WHERE clause pieces are fragments in variables
  "server/storage.ts": 5, // table names are fragments in variables (one helper used for several tables)
};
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
  const uncheckable: Array<{ file: string; at: string; why: string }> = [];
  let checked = 0;
  for (const t of templates.filter((x) => isStatement(x.text))) {
    try {
      await client.query(`PREPARE raw_sql_catalog AS ${t.text}`);
      await client.query(`DEALLOCATE raw_sql_catalog`);
      // A rendering that lost part of the statement (sql.join, a computed sql.raw, too many variants) can PREPARE clean while the
      // part it lost names nothing real, so it is not counted as checked (Codex on #1686).
      if (t.unresolved) uncheckable.push({ file: t.file, at: `${t.file}:${t.line}`, why: "rendered incompletely (unresolved)" });
      else checked++;
    } catch (e: any) {
      if (e.code === "42P01" || e.code === "42703") { checked++; findings.push({ key: `${t.file} :: ${e.message}`, at: `${t.file}:${t.line}` }); }
      else uncheckable.push({ file: t.file, at: `${t.file}:${t.line}`, why: `${e.code} ${e.message}` });
    }
  }
  return { findings, uncheckable, checked };
}

test("the extractor renders nested, conditional and raw templates, and flags what it cannot render", () => {
  const src = [
    'import { sql } from "drizzle-orm";',
    "const a = sql`SELECT id FROM users WHERE id = ${id} ${flag ? sql`AND name = ${n}` : sql``} LIMIT ${sql.raw('5')}`;",
    "const b = sql`SELECT * FROM ${sql.identifier(t)}`;",
    "const c = sql`SELECT 1 FROM users WHERE ${sql`id = ${x}`}`;",
  ].join("\n");
  const got = tpl("x.ts", src);
  assert.deepEqual(got.map((g) => [g.line, g.text, g.unresolved]), [
    [2, "SELECT id FROM users WHERE id = $1 AND name = $2 LIMIT 5", false],
    [2, "SELECT id FROM users WHERE id = $1  LIMIT 5", false],
    [3, "SELECT * FROM $1", true],
    [4, "SELECT 1 FROM users WHERE id = $1", false],
  ]);
});

test("the extractor finds a renamed or namespaced sql import, and every branch of a conditional (Codex on #1686)", () => {
  const renamed = tpl("r.ts", 'import { sql as q } from "drizzle-orm";\nconst a = q`SELECT expiry_date FROM pantry_items WHERE id = ${q.raw("1")}`;');
  assert.deepEqual(renamed.map((g) => g.text), ["SELECT expiry_date FROM pantry_items WHERE id = 1"]);
  const spaced = tpl("n.ts", 'import * as d from "drizzle-orm";\nconst a = d.sql`SELECT 1 FROM users`;');
  assert.deepEqual(spaced.map((g) => g.text), ["SELECT 1 FROM users"]);
  const branches = tpl("b.ts", 'import { sql } from "drizzle-orm";\nconst a = sql`SELECT id FROM pantry_items WHERE ${f ? sql`id = ${i}` : sql`expiry_date > NOW()`} AND ${g ? sql`a = ${x}` : sql`b`}`;');
  assert.deepEqual(branches.map((g) => g.text), [
    "SELECT id FROM pantry_items WHERE id = $1 AND a = $2", "SELECT id FROM pantry_items WHERE id = $1 AND b",
    "SELECT id FROM pantry_items WHERE expiry_date > NOW() AND a = $1", "SELECT id FROM pantry_items WHERE expiry_date > NOW() AND b",
  ]);
  assert.ok(branches.every((g) => !g.unresolved));
  assert.deepEqual(unrecognizedSqlTags("u.ts", 'import { sql } from "drizzle-orm";\nconst a = other`SELECT 1`; const b = sql`SELECT 2`; const c = html`<p>`;'), ["u.ts:2 other"]);
});

test("a statement is classified by its first keyword after leading comments (Codex on #1686)", () => {
  const t = tpl("c.ts", 'import { sql } from "drizzle-orm";\nconst a = sql`\n  -- why\n  /* more */ UPDATE pantry_items SET expiry_date = NOW()`;');
  assert.equal(t.length, 1);
  assert.equal(isStatement(t[0].text), true);
  assert.equal(isRuntimeDdl("-- note\nCREATE TABLE x (id int)"), true);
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
    // Tables production has in an older shape keep it, as CREATE TABLE IF NOT EXISTS leaves them there (PRODUCTION_CORRECTIONS).
    const columns = async (table: string) =>
      (await client.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`, [table])).rows.map((r) => r.column_name);
    assert.ok(!(await columns("wedding_budget_settings")).includes("created_at"), "wedding_budget_settings is in production's shape");
    assert.ok((await columns("wedding_vendor_listings")).includes("agreed_to_terms"), "wedding_vendor_listings is in production's older shape");
  });

  test("the check catches a statement naming a column its table does not have (the #1685 defect, planted)", async () => {
    const planted = tpl("planted.ts", 'import { sql } from "drizzle-orm";\n' + "const q = sql`SELECT pi.id FROM pantry_items pi WHERE pi.expiry_date >= CURRENT_DATE AND pi.user_id = ${u}`;");
    const { findings, checked } = await prepareAll(client, planted);
    assert.equal(checked, 1);
    assert.deepEqual(findings.map((f) => f.key), ["planted.ts :: column pi.expiry_date does not exist"]);
  });

  test("a comment-led statement, a false branch, and a column only the newer runtime shape has are all caught (Codex on #1686)", async () => {
    const planted = [
      ...tpl("comment.ts", 'import { sql } from "drizzle-orm";\nconst q = sql`-- note\nUPDATE pantry_items SET expiry_date = NOW()`;'),
      ...tpl("branch.ts", 'import { sql } from "drizzle-orm";\nconst q = sql`SELECT id FROM pantry_items WHERE ${f ? sql`id = ${i}` : sql`expiry_date > NOW()`}`;'),
      ...tpl("legacy.ts", 'import { sql } from "drizzle-orm";\nconst q = sql`SELECT created_at FROM wedding_budget_settings WHERE user_id = ${u}`;'),
    ];
    const { findings } = await prepareAll(client, planted);
    assert.deepEqual(findings.map((f) => f.key).sort(), [
      "branch.ts :: column \"expiry_date\" does not exist",
      "comment.ts :: column \"expiry_date\" of relation \"pantry_items\" does not exist",
      "legacy.ts :: column \"created_at\" does not exist",
    ]);
  });

  test("a parenthesised or call-wrapped nested template is still checked, and an incomplete rendering is not counted clean (Codex on #1686)", async () => {
    const head = 'import { sql } from "drizzle-orm";\n';
    const paren = tpl("paren.ts", head + "const q = sql`SELECT ${(sql`expiry_date` as any)} FROM pantry_items`;");
    assert.deepEqual(paren.map((t) => [t.text, t.unresolved]), [["SELECT expiry_date FROM pantry_items", false]]);
    const wrapped = tpl("wrapped.ts", head + "const q = sql`SELECT ${wrap(sql`SELECT expiry_date FROM pantry_items`)} FROM users`;");
    assert.deepEqual(wrapped.map((t) => t.text), ["SELECT $1 FROM users", "SELECT expiry_date FROM pantry_items"]);
    const joined = tpl("join.ts", head + "const q = sql`SELECT ${sql.join([sql`expiry_date`], sql`, `)} FROM pantry_items`;");
    const many = tpl("many.ts", head + "const q = sql`SELECT id FROM pantry_items WHERE " +
      Array.from({ length: 6 }, (_, i) => `\${c${i} ? sql\`a${i} = 1\` : sql\`b${i} = 1\`}`).join(" AND ") + "`;");
    assert.equal(many.length, 32);
    assert.ok(many.every((t) => t.unresolved), "more variants than the cap marks the template unresolved");
    const { findings, uncheckable, checked } = await prepareAll(client, [...paren, ...wrapped, ...joined]);
    assert.deepEqual(findings.map((f) => f.key).sort(), ["paren.ts :: column \"expiry_date\" does not exist", "wrapped.ts :: column \"expiry_date\" does not exist"]);
    assert.deepEqual(uncheckable.map((u) => u.at), ["join.ts:2"]);
    assert.equal(checked, 3, "paren, the wrapped inner statement, and the wrapped outer one (whose substitution is a plain value)");
  });

  test("a conditional between SQL literals renders every branch, however deeply nested (#1800)", () => {
    const st = tpl("nested.ts", 'import { sql } from "drizzle-orm";\n' +
      'declare const order: "a" | "b" | "c"; declare const id: string;\n' +
      "const q = sql`SELECT id FROM users WHERE id = ${id} ORDER BY ${order === 'a' ? sql`id` : order === 'b' ? sql`username DESC` : sql`nonexistent_col`}`;")
      .filter((t) => isStatement(t.text));
    assert.deepEqual(st.map((t) => [t.text, t.unresolved, t.anyTyped]), [
      ["SELECT id FROM users WHERE id = $1 ORDER BY id", false, 0],
      ["SELECT id FROM users WHERE id = $1 ORDER BY username DESC", false, 0],
      // The innermost branch is rendered too, so a column that does not exist there is found by the PREPARE check.
      ["SELECT id FROM users WHERE id = $1 ORDER BY nonexistent_col", false, 0],
    ]);
  });

  test("a SQL-valued helper is inlined with its arguments, and an untyped substitution is counted (Codex on #1686)", async () => {
    const helper = tpl("helper.ts", 'import { sql, type SQLWrapper } from "drizzle-orm";\n' +
      "function pred(owner: SQLWrapper) { return sql`EXISTS (SELECT 1 FROM nonexistent_purchases p WHERE p.user_id = ${owner})`; }\n" +
      "const q = sql`SELECT id FROM users r WHERE ${pred(sql.raw('r.id'))}`;\n" +
      "const loose: any = 1; const q2 = sql`SELECT id FROM users WHERE id = ${loose}`;\n" +
      "declare const frag: ReturnType<typeof sql>; const q3 = sql`SELECT id FROM users WHERE ${frag}`;");
    const statements = helper.filter((t) => isStatement(t.text));
    assert.deepEqual(statements.map((t) => [t.text, t.unresolved, t.anyTyped]), [
      ["SELECT id FROM users r WHERE EXISTS (SELECT 1 FROM nonexistent_purchases p WHERE p.user_id = r.id)", false, 0],
      ["SELECT id FROM users WHERE id = $1", false, 1],
      ["SELECT id FROM users WHERE $1", true, 0],
    ]);
    const { findings, checked } = await prepareAll(client, statements);
    assert.deepEqual(findings.map((f) => f.key), ["helper.ts :: relation \"nonexistent_purchases\" does not exist"]);
    assert.equal(checked, 2, "the typed fragment that cannot be resolved is not counted as checked");
  });

  test("an array of SQL chunks, and a SQL object changed after it was made, are not counted clean (Codex on #1686)", async () => {
    const head = 'import { sql } from "drizzle-orm";\n';
    const arr = tpl("array.ts", head + "const q = sql`SELECT ${[sql`expiry_date`]} FROM pantry_items`;");
    const mutated = tpl("append.ts", head + "const cols = sql`id`; cols.append(sql`, expiry_date`);\nconst q = sql`SELECT ${cols} FROM pantry_items`;");
    const kept = tpl("kept.ts", head + "const cols = sql`expiry_date`;\nconst q = sql`SELECT ${cols} FROM pantry_items`;");
    const statements = [...arr, ...mutated, ...kept].filter((t) => isStatement(t.text));
    assert.deepEqual(statements.map((t) => [t.file, t.text, t.unresolved]), [
      ["array.ts", "SELECT $1 FROM pantry_items", true],
      ["append.ts", "SELECT $1 FROM pantry_items", true],
      ["kept.ts", "SELECT expiry_date FROM pantry_items", false],
    ]);
    const { findings, checked } = await prepareAll(client, statements);
    assert.deepEqual(findings.map((f) => f.key), ["kept.ts :: column \"expiry_date\" does not exist"]);
    assert.equal(checked, 1);
  });

  test("rest and default parameters are not bound, and a generic or object-typed substitution is not a proven value (Codex on #1686)", async () => {
    const head = 'import { sql, type SQL } from "drizzle-orm";\n';
    const rest = tpl("rest.ts", head + "function cols(...xs: SQL[]) { return sql`${xs}`; }\nconst q = sql`SELECT ${cols(sql`id`, sql`expiry_date`)} FROM pantry_items`;");
    const dflt = tpl("default.ts", head + "function col(x: SQL = sql`expiry_date`) { return sql`${x}`; }\nconst q = sql`SELECT ${col(undefined)} FROM pantry_items`;");
    const generic = tpl("generic.ts", head + "function query<T>(c: T) { return sql`SELECT ${c} FROM pantry_items`; }");
    const obj = tpl("object.ts", head + "declare const o: object; const q = sql`SELECT ${o} FROM pantry_items`;");
    const value = tpl("value.ts", head + "declare const s: string, d: Date, ns: number[]; const q = sql`SELECT id FROM users WHERE id = ${s} AND ${d} < now() AND 1 = ANY(${ns})`;");
    const st = [...rest, ...dflt, ...generic, ...obj, ...value].filter((t) => isStatement(t.text));
    assert.deepEqual(st.map((t) => [t.file, t.unresolved, t.anyTyped]), [
      ["rest.ts", true, 0], ["default.ts", true, 0], ["generic.ts", false, 1], ["object.ts", false, 1], ["value.ts", false, 0],
    ]);
  });

  test("a helper that reassigns its parameter, or is itself replaced, is not inlined; a recursive type is counted, not a crash (Codex on #1686)", () => {
    const head = 'import { sql, type SQL } from "drizzle-orm";\n';
    const reassigned = tpl("reassign.ts", head + "function col(x: SQL) { x = sql`expiry_date`; return sql`${x}`; }\nconst q = sql`SELECT ${col(sql`id`)} FROM pantry_items`;");
    const json = tpl("json.ts", head + "type Json = string | number | boolean | null | Json[] | { [key: string]: Json };\ndeclare const data: Json;\nconst q = sql`SELECT ${data}::jsonb`;");
    const parenAssign = tpl("paren-assign.ts", head + "function col(x: SQL) { (x) = sql`expiry_date`; return sql`${x}`; }\nconst q = sql`SELECT ${col(sql`id`)} FROM pantry_items`;");
    const destructAssign = tpl("destruct-assign.ts", head + "function col(x: SQL) { [x] = [sql`expiry_date`]; return sql`${x}`; }\nconst q = sql`SELECT ${col(sql`id`)} FROM pantry_items`;");
    const objAssign = tpl("obj-assign.ts", head + "function col(x: SQL) { ({ x } = { x: sql`expiry_date` }); return sql`${x}`; }\nconst q = sql`SELECT ${col(sql`id`)} FROM pantry_items`;");
    const replaced = tpl("replaced.ts", head + "let col = () => sql`id`; col = () => sql`expiry_date`;\nconst q = sql`SELECT ${col()} FROM pantry_items`;");
    const stable = tpl("stable.ts", head + "const col = () => sql`expiry_date`;\nconst q = sql`SELECT ${col()} FROM pantry_items`;");
    const st = [...reassigned, ...parenAssign, ...destructAssign, ...objAssign, ...json, ...replaced, ...stable].filter((t) => isStatement(t.text));
    assert.deepEqual(st.map((t) => [t.file, t.text, t.unresolved, t.anyTyped]), [
      ["reassign.ts", "SELECT $1 FROM pantry_items", true, 0],
      ["paren-assign.ts", "SELECT $1 FROM pantry_items", true, 0], ["destruct-assign.ts", "SELECT $1 FROM pantry_items", true, 0],
      ["obj-assign.ts", "SELECT $1 FROM pantry_items", true, 0], ["json.ts", "SELECT $1::jsonb", false, 1],
      ["replaced.ts", "SELECT $1 FROM pantry_items", true, 0], ["stable.ts", "SELECT expiry_date FROM pantry_items", false, 0],
    ]);
  });

  test("a SQL object changed after it is made, by any route, leaves nothing counted clean; shipped code changes none (Codex on #1686)", () => {
    const head = 'import { sql } from "drizzle-orm";\n';
    const cases = {
      "alias.ts": "const cols = sql`id`; const alias = cols; alias.append(sql`, expiry_date`);\nconst q = sql`SELECT ${cols} FROM pantry_items`;",
      "passed.ts": "function addCol(s: ReturnType<typeof sql>) { s.append(sql`, expiry_date`); }\nconst cols = sql`id`; addCol(cols);\nconst q = sql`SELECT ${cols} FROM pantry_items`;",
      "root.ts": "const q = sql`SELECT id FROM pantry_items`; q.append(sql` WHERE expiry_date > NOW()`);",
      "decl.ts": "function col() { return sql`id`; }\n// @ts-ignore\ncol = () => sql`expiry_date`;\nconst q = sql`SELECT ${col()} FROM pantry_items`;",
      "bracket.ts": "const q = sql`SELECT id FROM pantry_items`; q[\"append\"](sql` WHERE expiry_date > NOW()`);",
      "computed.ts": "declare const k: string; const q = sql`SELECT id FROM pantry_items`; (q as any)[k](sql` WHERE expiry_date > NOW()`);",
      "destructure.ts": "const q = sql`SELECT id FROM pantry_items`; const { queryChunks } = q; queryChunks.push(sql` WHERE expiry_date > NOW()`);",
      "destructure-append.ts": "const q = sql`SELECT id FROM pantry_items`; const { append } = q; append.call(q, sql` WHERE expiry_date > NOW()`);",
      "reflect.ts": "const q = sql`SELECT id FROM pantry_items`; Reflect.apply(Reflect.get(q, 'app' + 'end'), q, [sql` WHERE expiry_date > NOW()`]);",
      "method.ts": "const helper = { col() { return sql`id`; } }; helper.col = () => sql`expiry_date`;\nconst q = sql`SELECT ${helper.col()} FROM pantry_items`;",
    };
    for (const [file, body] of Object.entries(cases)) {
      const statements = tpl(file, head + body).filter((t) => isStatement(t.text));
      assert.ok(statements.length > 0 && statements.every((t) => t.unresolved), `${file}: ${JSON.stringify(statements)}`);
    }
    assert.deepEqual(shippedSqlMutations(REPO), []);
  });

  test("no shipped code writes SQL in a tagged template this suite does not recognise", () => {
    assert.deepEqual(shippedUnrecognizedSqlTags(REPO), []);
  });

  test("every raw SQL statement in shipped server code names only tables and columns that exist, or is KNOWN", async () => {
    const { findings, uncheckable, checked } = await prepareAll(client, templates);
    console.log(`raw-sql-catalog: ${checked} statements PREPAREd; ${uncheckable.length} not checkable:\n  ${uncheckable.map((u) => `${u.at} ${u.why}`).join("\n  ")}`);
    const perFile = new Map<string, number>();
    for (const u of uncheckable) perFile.set(u.file, (perFile.get(u.file) ?? 0) + 1);
    assert.deepEqual(Object.fromEntries([...perFile].sort()), UNCHECKABLE, "statements this suite cannot check, per file: a new one needs a disposition in UNCHECKABLE");
    assert.ok(checked >= MIN_CHECKED, `only ${checked} statements were checked (floor ${MIN_CHECKED}); the rest were not checkable`);
    const anyTyped = new Set(templates.filter((t) => isStatement(t.text) && t.anyTyped > 0).map((t) => `${t.file}:${t.line}`)).size;
    console.log(`raw-sql-catalog: ${anyTyped} statements bind an untyped (any) substitution as a value`);
    assert.ok(anyTyped <= MAX_ANY_TYPED_STATEMENTS, `${anyTyped} statements bind an untyped substitution as a value (ceiling ` +
      `${MAX_ANY_TYPED_STATEMENTS}). One of them could be a SQL fragment this suite cannot see: type the new one, or raise the ceiling in review`);
    const counted = new Map<string, string[]>();
    for (const f of findings) counted.set(f.key, [...(counted.get(f.key) ?? []), f.at]);
    const unexpected = [...counted].filter(([k, at]) => KNOWN[k]?.count !== at.length).map(([k, at]) => `${k}  x${at.length} at ${at.join(", ")}`);
    assert.deepEqual(unexpected, [], "a raw statement names a table or column the production-shaped database does not have");
    const stale = Object.keys(KNOWN).filter((k) => !counted.has(k));
    assert.deepEqual(stale, [], "a KNOWN entry no longer happens: delete it");
  });
}
