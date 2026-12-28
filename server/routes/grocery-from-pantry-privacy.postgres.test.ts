/**
 * "Add low pantry items to my grocery list" only ever reads the caller's own pantry (2026-12-27, `…KhTBPn`).
 *
 * Why this exists. `POST /api/meal-planner/grocery-list/from-pantry` filtered with
 *   and(eq(pantryItems.userId, caller), sql`quantity <= ${threshold} OR is_running_low = true`)
 * and drizzle's `and()` does not parenthesise its parts, so the WHERE read `(user_id = caller AND quantity <= threshold) OR
 * is_running_low = true`. Every member's running-low pantry item was copied into the caller's grocery list and returned in the answer's
 * `added`: another member's item name, unit and category, written as the caller's row. Found while adding the route to the create
 * answer canary; proved on a production-shaped scratch database before the fix.
 *
 *   G1 another member's running-low item, and their item below the threshold, are neither written to the caller's list nor answered;
 *      that member's own pantry and list are unchanged;
 *   G2 the control: the caller's own running-low item and own item below the threshold ARE added and answered (so a fix that adds
 *      nothing cannot pass G1), and the caller's own item above the threshold, not running low, is not;
 *   G3 a caller who is not signed in gets 401 and nothing is written;
 *   G4 no `sql` template anywhere in server/ code has a top-level OR outside a full statement, so the same mistake cannot sit inside
 *      another `and()` (a source scan; the one it found was this route).
 *
 * Real HTTP, the real app, real SQL on a production-shaped scratch database (CS_TEST_PG_URL; skipped otherwise).
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import ts from "typescript";
import { testAuthHeader } from "../test-support/auth-test-env";

const PG_URL = process.env.CS_TEST_PG_URL;
const SERVER_DIR = fileURLToPath(new URL("..", import.meta.url));

/**
 * Each drizzle `sql` tagged template's own text, with every `${...}` replaced by X, found by the TypeScript parser: so comments and
 * strings inside a substitution, typed tags (`sql<boolean>`), `d.sql` and templates nested inside another template's substitution are
 * all seen, each on its own (Greptile and Codex on #1973: a hand-written walker missed all three, and one stray apostrophe made it skip
 * the rest of a file).
 */
function sqlTemplates(source: string, fileName = "probe.ts"): { line: number; text: string }[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: { line: number; text: string }[] = [];
  const isSqlTag = (tag: ts.Expression) =>
    (ts.isIdentifier(tag) && tag.text === "sql") || (ts.isPropertyAccessExpression(tag) && tag.name.text === "sql");
  const visit = (node: ts.Node) => {
    if (ts.isTaggedTemplateExpression(node) && isSqlTag(node.tag)) {
      const t = node.template;
      const text = ts.isNoSubstitutionTemplateLiteral(t)
        ? t.text
        : t.head.text + t.templateSpans.map((span) => "X" + span.literal.text).join("");
      out.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text: text.replace(/\s+/g, " ").trim() });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** True when the text has an OR at parenthesis depth 0 and is a fragment, not a whole statement. */
function hasTopLevelOr(text: string): boolean {
  if (/^(select|update|delete|insert|with|create|alter|drop)\b/i.test(text)) return false;
  // A bare ` OR ` is a sql.join separator; both of today's joins are wrapped where they are used (`WHERE (${predicate})`).
  if (/^or$/i.test(text)) return false;
  // Quoted SQL strings can hold the word "or" (a label, a message); they are not operators.
  const bare = text.replace(/'(?:[^']|'')*'/g, "''");
  let depth = 0;
  for (const t of bare.matchAll(/\(|\)|\bor\b/gi)) {
    if (t[0] === "(") depth++;
    else if (t[0] === ")") depth--;
    else if (depth === 0) return true;
  }
  return false;
}

function serverSources(dir: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === "test-support") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files.push(...serverSources(p));
    else if (name.endsWith(".ts") && !/\.test\.tsx?$/.test(name)) files.push(p);
  }
  return files;
}

test("G4 no sql template in server/ code has a top-level OR outside a full statement", () => {
  const files = serverSources(SERVER_DIR);
  assert.ok(files.length > 200, `only ${files.length} server files scanned -- the walk is broken`);
  // Not vacuous: the parser must find (nearly) every place the text spells a sql tag. Measured 2026-12-27 on `main`: 1,412 parsed
  // against 1,416 spelled; the few spelled ones the parser rightly skips sit in comments and strings.
  const parsed = files.reduce((n, f) => n + sqlTemplates(readFileSync(f, "utf8"), f).length, 0);
  const spelled = files.reduce((n, f) => n + (readFileSync(f, "utf8").match(/\bsql(<[^>]*>)?`/g)?.length ?? 0), 0);
  assert.ok(parsed > 1000 && parsed >= spelled - 20, `parsed ${parsed} sql templates but the text spells ${spelled} -- the scan is not seeing the code`);
  const found = files.flatMap((f) => sqlTemplates(readFileSync(f, "utf8"), f)
    .filter((t) => hasTopLevelOr(t.text))
    .map((t) => `${relative(SERVER_DIR, f)}:${t.line}: ${t.text.slice(0, 120)}`));
  assert.deepEqual(found, [], "parenthesise the OR: drizzle's and() does not, so it binds looser than the conditions beside it");
  // The scanner itself sees the shape it exists for, and leaves the safe ones alone.
  assert.equal(hasTopLevelOr(sqlTemplates("sql`${a} <= ${b} OR ${c} = true`")[0].text), true);
  assert.equal(hasTopLevelOr(sqlTemplates("sql`(${a} <= ${b} OR ${c} = true)`")[0].text), false);
  assert.equal(hasTopLevelOr(sqlTemplates("sql`SELECT 1 WHERE a OR b`")[0].text), false);
  assert.equal(hasTopLevelOr(sqlTemplates("sql` OR `")[0].text), false);
  assert.equal(hasTopLevelOr(sqlTemplates("sql`${a} = ${b} or ${c}`")[0].text), true);
  // The three shapes the first, hand-written walker missed (#1973): a nested fragment, a typed tag, and a comment with an apostrophe
  // inside a substitution before a bad template. Each must be found.
  const bad = (src: string) => sqlTemplates(src).filter((t) => hasTopLevelOr(t.text)).length;
  assert.equal(bad("sql`(${a}) AND ${sql`b OR c`}`"), 1, "a nested fragment");
  assert.equal(bad("sql<boolean>`a OR b`"), 1, "a typed tag");
  assert.equal(bad("sql`${ /* owner's column */ a}`; sql`b OR c`"), 1, "a comment with an apostrophe");
  assert.equal(bad("d.sql`a OR b`"), 1, "a namespace import");
  assert.equal(hasTopLevelOr(sqlTemplates("sql`CASE WHEN ${x} THEN 'milk or lemon' ELSE ${y} END`")[0].text), false);
});

if (!PG_URL) {
  test("grocery list from pantry privacy (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
  const scratch = await cloneProductionShapedDatabase(PG_URL, "grocery_from_pantry");
  const local = new pg.Pool({ ...scratch.config, max: 4 });
  local.on("error", () => undefined);
  process.env.DATABASE_URL ||= "postgres://u:p@grocery-from-pantry.invalid/none";
  const { pool } = await import("../db/index");
  (pool as any).connect = () => local.connect();
  (pool as any).query = (q: any, params?: any[]) => (typeof q === "string" ? local.query(q, params) : local.query(params ? { ...q, values: params } : q));
  const { default: app } = await import("../app");
  let server: Server;
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const tag = randomUUID().slice(0, 8);
  const alice = `gfp-alice-${tag}`;
  const bob = `gfp-bob-${tag}`;
  const BOB_LOW = `Bob low ${tag}`;
  const BOB_FEW = `Bob few ${tag}`;
  const ALICE_LOW = `Alice low ${tag}`;
  const ALICE_FEW = `Alice few ${tag}`;
  const ALICE_PLENTY = `Alice plenty ${tag}`;

  const listOf = async (userId: string) =>
    (await local.query("SELECT ingredient_name FROM grocery_list_items WHERE user_id = $1 ORDER BY ingredient_name", [userId])).rows
      .map((r) => r.ingredient_name as string);
  const pantryOf = async (userId: string) =>
    (await local.query("SELECT name, quantity::text, is_running_low FROM pantry_items WHERE user_id = $1 ORDER BY name", [userId])).rows;
  const call = async (as: string | null) => {
    const r = await fetch(base() + "/api/meal-planner/grocery-list/from-pantry", {
      method: "POST", headers: { ...(as ? testAuthHeader(as) : {}), "content-type": "application/json" }, body: "{}",
      signal: AbortSignal.timeout(15_000),
    });
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, text, json };
  };

  let bobPantryBefore: unknown[] = [];
  let answer: { status: number; text: string; json: any };

  test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    for (const id of [alice, bob]) {
      await local.query("INSERT INTO users (id, username, email, display_name) VALUES ($1::varchar, $1::text, $1::text || '@test.invalid', $1::text)", [id]);
    }
    const item = (userId: string, name: string, quantity: number, low: boolean) =>
      local.query("INSERT INTO pantry_items (user_id, name, quantity, is_running_low) VALUES ($1, $2, $3, $4)", [userId, name, quantity, low]);
    // Bob's running-low item has plenty left, so only the OR's second half could ever pick it up.
    await item(bob, BOB_LOW, 9, true);
    await item(bob, BOB_FEW, 0.5, false);
    await item(alice, ALICE_LOW, 9, true);
    await item(alice, ALICE_FEW, 0.5, false);
    await item(alice, ALICE_PLENTY, 9, false);
    bobPantryBefore = await pantryOf(bob);
    answer = await call(alice);
  });

  test.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await local.end();
    await scratch.drop();
  });

  test("G1 another member's running-low and below-threshold items are neither added to the caller's list nor answered", async () => {
    assert.equal(answer.status, 200, answer.text);
    assert.ok(!answer.text.includes(BOB_LOW) && !answer.text.includes(BOB_FEW) && !answer.text.includes(bob), answer.text);
    const mine = await listOf(alice);
    assert.ok(!mine.includes(BOB_LOW) && !mine.includes(BOB_FEW), `the caller's list holds Bob's items: ${mine.join(", ")}`);
    assert.deepEqual(await listOf(bob), [], "Bob's own list changed");
    assert.deepEqual(await pantryOf(bob), bobPantryBefore, "Bob's pantry changed");
  });

  test("G2 the caller's own running-low and below-threshold items are added and answered; one with plenty left is not", async () => {
    assert.deepEqual(await listOf(alice), [ALICE_FEW, ALICE_LOW].sort());
    const answered = (answer.json?.added ?? []).map((i: any) => i.ingredientName).sort();
    assert.deepEqual(answered, [ALICE_FEW, ALICE_LOW].sort());
    assert.equal(answer.json?.count, 2);
    assert.ok((answer.json?.added ?? []).every((i: any) => i.userId === alice));
  });

  test("G3 a caller who is not signed in gets 401 and nothing is written", async () => {
    const before = Number((await local.query("SELECT count(*) FROM grocery_list_items")).rows[0].count);
    const r = await call(null);
    assert.equal(r.status, 401, r.text);
    assert.equal(Number((await local.query("SELECT count(*) FROM grocery_list_items")).rows[0].count), before);
  });
}
