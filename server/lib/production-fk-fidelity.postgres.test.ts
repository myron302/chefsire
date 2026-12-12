/**
 * The production-shaped test database has the foreign keys production has, or the difference is written down with its cause.
 *
 * Why this exists. Suites built on cloneProductionShapedDatabase treat that database as a claim about production: "build the
 * database production has before believing a 500". Its tables and columns are checked (schema-table-coverage, raw-sql-catalog), but
 * its foreign keys never were. #1685 found one wrong: production's pantry_items.household_id references pantry_households, and this
 * database's referenced the older `households`, so moving an item into a household failed here on a key production does not have.
 * Measured the whole catalog on 2026-12-12: 36 production foreign-key edges this database does not have, and 27 it has that
 * production does not. Most are delete actions. That matters most to account closure (done-condition 6): a closure test here sees
 * NO ACTION where production CASCADEs. The pantry_items key is now corrected in the builder (PRODUCTION_CORRECTIONS), and so are wedding_budget_settings and
 * wedding_vendor_listings (created in production's older shapes, with production's keys).
 *
 * Source of truth: docs/ops/part3b-neon-full-fk-catalog.md, section 4, the read-only production catalog of 2026-11-10 (353 foreign
 * keys). It is a dated snapshot, so this suite is exactly as current as that file.
 *
 * Compared as (table, referenced table, delete action), over the tables production's catalog has a foreign key on; constraint names
 * are not compared (Drizzle and hand-written SQL name them differently). Tables with foreign keys here and NONE in production's
 * catalog are listed separately.
 *
 * KNOWN must equal the difference exactly: a new difference fails, and so does an entry that has stopped being true, so the list
 * shrinks as Drizzle or the builder is corrected. Nothing here changes production or the builder; it makes the gap visible.
 *
 * Real SQL (CS_TEST_PG_URL; skipped otherwise).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import pg from "pg";
import { isRuntimeDdl, shippedRawSqlTemplates } from "../test-support/raw-sql-templates";

const PG_URL = process.env.CS_TEST_PG_URL;
const REPO = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");
const CATALOG = "docs/ops/part3b-neon-full-fk-catalog.md";

const DRIZZLE_NO_ON_DELETE =
  "Drizzle declares this reference with no onDelete, so drizzle-kit push makes it NO ACTION; production has the action its hand-written " +
  "CREATE declared. Drizzle drift: a push against production would plan to change its delete behaviour. Ends when Drizzle declares " +
  "production's action";
const ADD_COLUMN_IF_NOT_EXISTS =
  "Drizzle declares the column with no .references(); the historical SQL that adds the key uses ADD COLUMN IF NOT EXISTS, a no-op " +
  "once Drizzle has made the column, so this database never gets the key. Ends when Drizzle declares the reference";
const LEGACY_TABLE = "a production table no shipped code reads or creates (no Drizzle table, no runtime DDL), so this database never has it";
const NOT_IN_PRODUCTION_CATALOG =
  "no foreign key on this table in production's 2026-11-10 catalog: the table did not exist there then, or exists without its keys. " +
  "Same open question as `competitions` in the record (the read-only information_schema query, which needs Myron)";

/** `production only:` is in production and not here; `here only:` is here and not in production. */
const KNOWN: Record<string, string> = {
  // Delete actions: Drizzle says NO ACTION, production says otherwise.
  ...Object.fromEntries([
    "body_metrics -> users CASCADE", "challenge_progress -> users CASCADE", "club_memberships -> users CASCADE", "club_posts -> users CASCADE",
    "clubs -> users CASCADE", "comment_likes -> users CASCADE", "commissions -> orders CASCADE", "commissions -> users CASCADE",
    "drink_collection_events -> users SET NULL", "email_verification_tokens -> users CASCADE", "family_members -> users CASCADE",
    "follow_requests -> users CASCADE x2", "meal_favorites -> users CASCADE", "meal_streaks -> users CASCADE",
    "pantry_household_members -> pantry_households CASCADE", "pantry_household_members -> users CASCADE", "pantry_households -> users CASCADE",
    "payouts -> users CASCADE", "pet_food_events -> users SET NULL", "user_badges -> badges CASCADE", "user_badges -> users CASCADE",
    "user_substitution_preferences -> users CASCADE", "water_logs -> users CASCADE", "wedding_event_details -> users CASCADE",
    "wedding_rsvp_invitations -> users CASCADE",
  ].flatMap((edge) => {
    const [, t, r, a, n] = edge.match(/^(\S+) -> (\S+) (.+?)( x\d+)?$/)!;
    return [[`production only: ${t} -> ${r} ${a}${n ?? ""}`, DRIZZLE_NO_ON_DELETE], [`here only: ${t} -> ${r} NO ACTION${n ?? ""}`, DRIZZLE_NO_ON_DELETE]];
  })),
  // The key exists in production and not here at all.
  "production only: creator_campaigns -> creator_campaign_playbook_profiles SET NULL": `${ADD_COLUMN_IF_NOT_EXISTS} (server/drizzle/20260323_campaign_playbook_outcomes.sql)`,
  "production only: recipes -> clubs NO ACTION": `${ADD_COLUMN_IF_NOT_EXISTS} (recipes.origin_club_id)`,
  "production only: expiry_reminders -> pantry_items_enhanced CASCADE": LEGACY_TABLE,
  "production only: expiry_reminders -> users NO ACTION": LEGACY_TABLE,
  "production only: pantry_items_enhanced -> households NO ACTION": LEGACY_TABLE,
  "production only: pantry_items_enhanced -> users NO ACTION": LEGACY_TABLE,
  "production only: recipe_matches -> recipes NO ACTION": LEGACY_TABLE,
  "production only: recipe_matches -> users NO ACTION": LEGACY_TABLE,
  // A key pointing somewhere else, or acting differently the other way round.
  "production only: wedding_planning_tasks -> users NO ACTION":
    "production's table predates the runtime DDL's ON DELETE CASCADE (routes/wedding-planning-tasks.ts), and CREATE TABLE IF NOT EXISTS " +
    "never changes an existing table",
  "here only: wedding_planning_tasks -> users CASCADE": "the other half of the entry above",
  // Tables with keys here and none in production's catalog.
  ...Object.fromEntries([
    "competitions", "competition_entries", "competition_judges", "competition_votes", "cook_together_participants", "cook_together_sessions",
    "duet_likes", "event_leaderboard", "event_participants", "recipe_duets", "wedding_vendor_claims",
    "wedding_vendor_quotes", "wedding_vendor_reports",
  ].map((t) => [`not in production's catalog: ${t}`, NOT_IN_PRODUCTION_CATALOG])),
};

const ACTION: Record<string, string> = { a: "NO ACTION", r: "RESTRICT", c: "CASCADE", n: "SET NULL", d: "SET DEFAULT" };
const ACTION_NAMES = new Set(Object.values(ACTION));
type Edge = { t: string; r: string; a: string };
const edgeKey = (e: Edge) => `${e.t} -> ${e.r} ${e.a}`;
const counts = (edges: Edge[]) => edges.reduce((m, e) => m.set(edgeKey(e), (m.get(edgeKey(e)) ?? 0) + 1), new Map<string, number>());
const over = (a: Map<string, number>, b: Map<string, number>, label: string) =>
  [...a].filter(([k, n]) => (b.get(k) ?? 0) < n).map(([k, n]) => { const d = n - (b.get(k) ?? 0); return `${label}: ${k}${d > 1 ? ` x${d}` : ""}`; });

export function productionCatalogEdges(markdown: string): Edge[] {
  const start = markdown.indexOf("## 4. Full PostgreSQL FK catalog");
  const end = markdown.indexOf("## Required release checks");
  assert.ok(start > 0 && end > start, `${CATALOG}: section 4 not found`);
  return [...markdown.slice(start, end).matchAll(/^\| `([^`]+)` \| `([^`]+)` \| ([A-Z ]+?) \| `[^`]+` \|$/gm)].map((m) => ({ t: m[1], r: m[2], a: m[3] }));
}

export function fkDifference(production: Edge[], here: Edge[]) {
  const productionTables = new Set(production.map((e) => e.t));
  const P = counts(production);
  const H = counts(here.filter((e) => productionTables.has(e.t)));
  const extraTables = [...new Set(here.filter((e) => !productionTables.has(e.t)).map((e) => e.t))].map((t) => `not in production's catalog: ${t}`);
  return [...over(P, H, "production only"), ...over(H, P, "here only"), ...extraTables].sort();
}

test("the comparison names a missing key, a different delete action, a duplicate, and a table production has no key on", () => {
  const production = [{ t: "a", r: "users", a: "CASCADE" }, { t: "b", r: "users", a: "NO ACTION" }, { t: "b", r: "users", a: "NO ACTION" }, { t: "c", r: "x", a: "SET NULL" }];
  const here = [{ t: "a", r: "users", a: "NO ACTION" }, { t: "b", r: "users", a: "NO ACTION" }, { t: "z", r: "users", a: "CASCADE" }];
  assert.deepEqual(fkDifference(production, here), [
    "here only: a -> users NO ACTION", "not in production's catalog: z",
    "production only: a -> users CASCADE", "production only: b -> users NO ACTION", "production only: c -> x SET NULL",
  ].sort());
  assert.deepEqual(fkDifference(production, production), []);
});

test("the production catalog parses to all 353 of its foreign keys", () => {
  const edges = productionCatalogEdges(readFileSync(`${REPO}/${CATALOG}`, "utf8"));
  assert.equal(edges.length, 353, "the file's own header says 353 foreign keys");
  assert.ok(edges.every((e) => ACTION_NAMES.has(e.a)), "every delete action is one PostgreSQL has");
});

if (!PG_URL) {
  test("foreign keys against production's catalog (skipped: CS_TEST_PG_URL not set)", { skip: true }, () => {});
} else {
  test("the production-shaped database's foreign keys differ from production's exactly as KNOWN says, and no more", async () => {
    const { cloneProductionShapedDatabase } = await import("../test-support/production-shaped-database");
    const scratch = await cloneProductionShapedDatabase(PG_URL, "fkfidelity");
    const client = new pg.Client(scratch.config);
    await client.connect();
    try {
      // Tables the code creates for itself on first use exist in production, so create them here too (as raw-sql-catalog does).
      let pending = shippedRawSqlTemplates(REPO).filter((t) => isRuntimeDdl(t.text) && !/\$\d/.test(t.text));
      for (let pass = 0; pass < 8 && pending.length; pass++) {
        const next = [];
        for (const t of pending) { try { await client.query(t.text); } catch { next.push(t); } }
        if (next.length === pending.length) break;
        pending = next;
      }
      const here: Edge[] = (await client.query(
        `SELECT conrelid::regclass::text AS t, confrelid::regclass::text AS r, confdeltype AS d FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`,
      )).rows.map((x) => ({ t: x.t, r: x.r, a: ACTION[x.d] }));
      assert.ok(here.length > 300, `only ${here.length} foreign keys here: the database was not built`);
      const difference = fkDifference(productionCatalogEdges(readFileSync(`${REPO}/${CATALOG}`, "utf8")), here);
      assert.deepEqual(difference.filter((d) => !(d in KNOWN)), [], "a foreign-key difference from production that KNOWN does not explain");
      assert.deepEqual(Object.keys(KNOWN).filter((k) => !difference.includes(k)).sort(), [], "a KNOWN difference that no longer exists: delete it");
    } finally {
      await client.end();
      await scratch.drop();
    }
  });
}
