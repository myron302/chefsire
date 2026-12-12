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
 * Compared as (table, referencing column, referenced table, delete action) for keys to users, whose columns the catalog gives
 * (section 1), and for every key on a table production's catalog has no key on; as (table, referenced table, delete action) for the
 * rest. Constraint names are not compared (Drizzle and hand-written SQL name them
 * differently).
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

/** `production only:` is in production and not here; `here only:` is here and not in production. Keys to users carry their column. */
const pair = (prod: string, here: string, why: string): Array<[string, string]> => [[`production only: ${prod}`, why], [`here only: ${here}`, why]];
const KNOWN: Record<string, string> = Object.fromEntries([
  // Delete actions: Drizzle says NO ACTION, production says otherwise. Each pair is one key.
  ...[
    "body_metrics.user_id -> users CASCADE", "challenge_progress.user_id -> users CASCADE", "club_memberships.user_id -> users CASCADE",
    "club_posts.user_id -> users CASCADE", "clubs.creator_id -> users CASCADE", "comment_likes.user_id -> users CASCADE",
    "commissions -> orders CASCADE", "commissions.seller_id -> users CASCADE", "drink_collection_events.user_id -> users SET NULL",
    "email_verification_tokens.user_id -> users CASCADE", "family_members.user_id -> users CASCADE",
    "follow_requests.requester_id -> users CASCADE", "follow_requests.target_id -> users CASCADE", "meal_favorites.user_id -> users CASCADE",
    "meal_streaks.user_id -> users CASCADE", "pantry_household_members -> pantry_households CASCADE",
    "pantry_household_members.user_id -> users CASCADE", "pantry_households.owner_id -> users CASCADE", "payouts.seller_id -> users CASCADE",
    "pet_food_events.user_id -> users SET NULL", "user_badges -> badges CASCADE", "user_badges.user_id -> users CASCADE",
    "user_substitution_preferences.user_id -> users CASCADE", "water_logs.user_id -> users CASCADE",
    "wedding_event_details.user_id -> users CASCADE", "wedding_rsvp_invitations.user_id -> users CASCADE",
  ].flatMap((edge) => pair(edge, edge.replace(/ (CASCADE|SET NULL)$/, " NO ACTION"), DRIZZLE_NO_ON_DELETE)),
  // The key exists in production and not here at all.
  [`production only: creator_campaigns -> creator_campaign_playbook_profiles SET NULL`, `${ADD_COLUMN_IF_NOT_EXISTS} (server/drizzle/20260323_campaign_playbook_outcomes.sql)`],
  [`production only: recipes -> clubs NO ACTION`, `${ADD_COLUMN_IF_NOT_EXISTS} (recipes.origin_club_id)`],
  ...["expiry_reminders -> pantry_items_enhanced CASCADE", "expiry_reminders.user_id -> users NO ACTION", "pantry_items_enhanced -> households NO ACTION",
    "pantry_items_enhanced.user_id -> users NO ACTION", "recipe_matches -> recipes NO ACTION", "recipe_matches.user_id -> users NO ACTION",
  ].map((edge): [string, string] => [`production only: ${edge}`, LEGACY_TABLE]),
  // Acting differently the other way round.
  ...pair("wedding_planning_tasks.user_id -> users NO ACTION", "wedding_planning_tasks.user_id -> users CASCADE",
    "production's table predates the runtime DDL's ON DELETE CASCADE (routes/wedding-planning-tasks.ts), and CREATE TABLE IF NOT EXISTS " +
    "never changes an existing table"),
  // Keys on tables production's catalog has no key on, each one listed (Codex on #1692), so a change to any of them is seen.
  ...[
    "competition_entries.competition_id -> competitions CASCADE", "competition_entries.recipe_id -> recipes NO ACTION",
    "competition_entries.user_id -> users CASCADE", "competition_judges.competition_id -> competitions CASCADE",
    "competition_judges.user_id -> users CASCADE", "competition_votes.competition_id -> competitions CASCADE",
    "competition_votes.entry_id -> competition_entries CASCADE", "competition_votes.user_id -> users CASCADE",
    "competitions.created_by -> users NO ACTION", "cook_together_participants.session_id -> cook_together_sessions CASCADE",
    "cook_together_participants.user_id -> users CASCADE", "cook_together_sessions.host_user_id -> users CASCADE",
    "cook_together_sessions.recipe_id -> recipes CASCADE", "duet_likes.duet_id -> recipe_duets CASCADE", "duet_likes.user_id -> users CASCADE",
    "event_leaderboard.event_id -> seasonal_events CASCADE", "event_leaderboard.user_id -> users CASCADE",
    "event_participants.event_id -> seasonal_events CASCADE", "event_participants.user_id -> users CASCADE",
    "recipe_duets.duet_user_id -> users CASCADE", "recipe_duets.original_recipe_id -> recipes CASCADE",
    "recipe_duets.original_user_id -> users CASCADE", "wedding_vendor_claims.listing_id -> wedding_vendor_listings CASCADE",
    "wedding_vendor_claims.user_id -> users CASCADE", "wedding_vendor_quotes.user_id -> users CASCADE",
    "wedding_vendor_reports.listing_id -> wedding_vendor_listings CASCADE", "wedding_vendor_reports.user_id -> users CASCADE",
  ].map((edge): [string, string] => [`here only: ${edge}`, NOT_IN_PRODUCTION_CATALOG]),
]);

const ACTION: Record<string, string> = { a: "NO ACTION", r: "RESTRICT", c: "CASCADE", n: "SET NULL", d: "SET DEFAULT" };
const ACTION_NAMES = new Set(Object.values(ACTION));
/** A foreign key: table, referencing column (known for every key here, and for production's keys to users), referenced table, action. */
type Edge = { t: string; c: string | null; r: string; a: string };
/**
 * Keys to users carry their column (Codex on #1692: two keys from one table to users with swapped actions would otherwise cancel out).
 * The catalog gives columns only for those (section 1); a key to anything else is compared without its column. Outside users,
 * production has two keys from one table to the same target only twice (leftovers and recipe_remixes, both to recipes), and both of
 * each pair are NO ACTION, so there is no action to swap.
 */
const edgeKey = (e: Edge, withColumn: boolean) => (withColumn ? `${e.t}.${e.c} -> ${e.r} ${e.a}` : `${e.t} -> ${e.r} ${e.a}`);
const over = (a: Map<string, number>, b: Map<string, number>, label: string) =>
  [...a].filter(([k, n]) => (b.get(k) ?? 0) < n).map(([k, n]) => { const d = n - (b.get(k) ?? 0); return `${label}: ${k}${d > 1 ? ` x${d}` : ""}`; });

const section = (markdown: string, from: string, to: string) => {
  const start = markdown.indexOf(from);
  const end = markdown.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${CATALOG}: "${from}" not found`);
  return markdown.slice(start, end);
};

export function productionCatalogEdges(markdown: string): Edge[] {
  const all = [...section(markdown, "## 4. Full PostgreSQL FK catalog", "## Required release checks")
    .matchAll(/^\| `([^`]+)` \| `([^`]+)` \| ([A-Z ]+?) \| `[^`]+` \|$/gm)].map((m) => ({ t: m[1], c: null, r: m[2], a: m[3] }));
  const toUsers = [...section(markdown, "## 1. Every direct FK to users.id", "## 2.")
    .matchAll(/^\| `([^`]+)` \| \*\*([A-Z ]+?)\*\* \| `FOREIGN KEY \((\w+)\) REFERENCES users\(id\)[^`]*` \|$/gm)]
    .map((m) => ({ t: m[1], c: m[3], r: "users", a: m[2] }));
  // Section 1 and section 4 must describe the same keys to users, or one of them was misread.
  const pairs = (edges: Edge[]) => edges.filter((e) => e.r === "users").map((e) => `${e.t} ${e.a}`).sort();
  assert.deepEqual(pairs(toUsers), pairs(all), "section 1 and section 4 disagree about the keys to users");
  return [...all.filter((e) => e.r !== "users"), ...toUsers];
}

export function fkDifference(production: Edge[], here: Edge[]) {
  // A table production's catalog has no key on is compared key by key, with columns (Codex on #1692: one entry per table would accept
  // any later change to its keys).
  const productionTables = new Set(production.map((e) => e.t));
  const key = (e: Edge) => edgeKey(e, e.r === "users" || !productionTables.has(e.t));
  const counts = (edges: Edge[]) => edges.reduce((m, e) => m.set(key(e), (m.get(key(e)) ?? 0) + 1), new Map<string, number>());
  const P = counts(production);
  const H = counts(here);
  return [...over(P, H, "production only"), ...over(H, P, "here only")].sort();
}

test("the comparison names a missing key, a different delete action, a duplicate, and swapped actions on two keys to users", () => {
  const E = (t: string, c: string | null, r: string, a: string): Edge => ({ t, c, r, a });
  const production = [E("a", "user_id", "users", "CASCADE"), E("b", "user_id", "users", "NO ACTION"), E("b", "user_id", "users", "NO ACTION"),
    E("c", null, "x", "SET NULL"), E("s", "user_id", "users", "CASCADE"), E("s", "decided_by", "users", "SET NULL")];
  const here = [E("a", "user_id", "users", "NO ACTION"), E("b", "user_id", "users", "NO ACTION"), E("z", "user_id", "users", "CASCADE"),
    E("s", "user_id", "users", "SET NULL"), E("s", "decided_by", "users", "CASCADE")];
  assert.deepEqual(fkDifference(production, here), [
    "here only: a.user_id -> users NO ACTION", "here only: s.decided_by -> users CASCADE", "here only: s.user_id -> users SET NULL",
    "here only: z.user_id -> users CASCADE",
    "production only: a.user_id -> users CASCADE", "production only: b.user_id -> users NO ACTION", "production only: c -> x SET NULL",
    "production only: s.decided_by -> users SET NULL", "production only: s.user_id -> users CASCADE",
  ].sort());
  assert.deepEqual(fkDifference(production, production), []);
});

test("the production catalog parses to all 353 of its foreign keys", () => {
  const edges = productionCatalogEdges(readFileSync(`${REPO}/${CATALOG}`, "utf8"));
  assert.equal(edges.length, 353, "the file's own header says 353 foreign keys");
  assert.equal(edges.filter((e) => e.r === "users").length, 192, "and 192 of them to users, each with its column from section 1");
  assert.ok(edges.filter((e) => e.r === "users").every((e) => e.c));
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
        `SELECT conrelid::regclass::text AS t, confrelid::regclass::text AS r, confdeltype AS d,
                (SELECT string_agg(attname, ',' ORDER BY attnum) FROM pg_attribute WHERE attrelid = conrelid AND attnum = ANY(conkey)) AS c
           FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`,
      )).rows.map((x) => ({ t: x.t, c: x.c, r: x.r, a: ACTION[x.d] }));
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
