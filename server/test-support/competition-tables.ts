/**
 * The two competition tables, in the shape the routes' Drizzle declaration (server/db/competitions.ts) selects and writes, built
 * into a suite's own scratch database, and checked against that declaration before anything uses them.
 *
 * WHY A SCRATCH-DATABASE FIXTURE IS NEEDED. server/db/competitions.ts is not in the drizzle push (drizzle.config.ts pushes only
 * shared/schema.ts and shared/schema.dm.ts), so the production-shaped clone (production-shaped-database.ts) has server/drizzle/0002's
 * older `competitions` (created_by, start_date NOT NULL, no `creator_id`) and no `competition_participants` at all. Every competition
 * handler therefore fails on that clone, and `POST /api/competitions` answers 409 "tables are not initialized".
 *
 * WHAT PRODUCTION IS KNOWN TO HAVE (claims with dates, from GPT's read-only catalogue reads on #1536, not from this repository):
 *  - 2026-12-19 16:36 UTC: `competitions.creator_id` varchar NOT NULL; `competition_participants.final_dish_photo_url` text nullable.
 *  - 2026-12-26 04:37 UTC (`information_schema.columns`, public.competitions): 17 columns, `creator_id` character varying NOT NULL.
 *    server/db/competitions.ts declares exactly 17; 0002's table has 8. So production's `competitions` is the declared one, not 0002's.
 *  - 2026-12-27 03:39 UTC (GPT's read-only `information_schema.columns` read of the competition tables, on #1536): every column of
 *    `competitions` (17), `competition_participants` (11) and `competition_votes` (8), with type, nullability and default, exactly as
 *    server/db/competitions.ts declares them; no `competition_entries` columns. That read is column-level only: it says nothing about
 *    production's indexes or constraints, so the unique indexes below are the declaration's, which the upserts need.
 * So since 2026-12-27 (`…KhTBgx`) the shared production-shaped builder runs this for every suite, not only the two that opted in.
 *
 * Replacing 0002's `competitions` drops the foreign key 0002's competition_entries holds on it, in that scratch database only, and 0002's
 * `competition_votes` (entry_id, user_id, vote_type) is replaced by production's (voter_id, participant_id and three scores).
 *  - 2026-12-27 04:39 UTC (GPT's read-only catalogue read of the competition tables, on #1536): only `competitions`,
 *    `competition_participants` and `competition_votes` exist; `competition_entries` and `competition_judges` do NOT exist live.
 * So 0002's competition_entries and competition_judges are dropped here too (scratch database only; GPT, same comment), and the build
 * refuses if either is still there. Nothing reads them. 0002 still creates them in the repository, so shared/schema-unmanaged-tables.ts
 * keeps naming them.
 *
 * Moved out of member-media-url.postgres.test.ts (#1848, Codex's declaration check included) so create-answer-canary builds the same
 * tables with the same check.
 */
import assert from "node:assert/strict";
import type pg from "pg";

export async function buildDeclaredCompetitionTables(local: Pick<pg.Pool, "query">): Promise<void> {
  await local.query(`
    DROP TABLE IF EXISTS competitions CASCADE;
    CREATE TABLE competitions (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      creator_id varchar NOT NULL,
      title text,
      theme_name text,
      recipe_id varchar,
      status text NOT NULL DEFAULT 'upcoming',
      is_private boolean NOT NULL DEFAULT false,
      time_limit_minutes integer NOT NULL DEFAULT 60,
      min_official_voters integer NOT NULL DEFAULT 3,
      start_time timestamp,
      end_time timestamp,
      judging_closes_at timestamp,
      video_recording_url text,
      winner_participant_id varchar,
      is_official boolean NOT NULL DEFAULT false,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS competition_participants (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      competition_id varchar NOT NULL,
      user_id varchar NOT NULL,
      role text NOT NULL DEFAULT 'competitor',
      dish_title text,
      dish_description text,
      final_dish_photo_url text,
      total_score integer,
      placement integer,
      created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_competition_user ON competition_participants (competition_id, user_id);
    DROP TABLE IF EXISTS competition_votes CASCADE;
    CREATE TABLE competition_votes (
      id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
      competition_id varchar NOT NULL,
      voter_id varchar NOT NULL,
      participant_id varchar NOT NULL,
      presentation integer NOT NULL,
      creativity integer NOT NULL,
      technique integer NOT NULL,
      created_at timestamp NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_vote_per_voter_participant ON competition_votes (competition_id, voter_id, participant_id);
    DROP TABLE IF EXISTS competition_entries CASCADE;
    DROP TABLE IF EXISTS competition_judges CASCADE;
  `);
  const absent = (await local.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('competition_entries', 'competition_judges')`,
  )).rows.map((r) => r.table_name);
  assert.deepEqual(absent, [], "0002's competition_entries / competition_judges are still in the scratch database; production has neither");
  // The hand-written DDL above must be exactly the declaration, or this fixture has drifted from what the routes read and write, and
  // a 200 on it would be about a different table. Compared: each column's SQL type, nullability and default (the inserts omit `id`,
  // `created_at` and `updated_at`), the primary key, and every unique index (the upserts' ON CONFLICT target needs one). Non-unique
  // indexes change no answer, so they are not compared. Codex on #1848: the first version compared names and nullability only, and
  // dropping `uniqCompUser` from the declaration left the suite green.
  const { getTableConfig, PgDialect } = await import("drizzle-orm/pg-core");
  const { is, SQL } = await import("drizzle-orm");
  const dialect = new PgDialect();
  const { competitions, competitionParticipants, competitionVotes } = await import("../db/competitions");
  const udt: Record<string, string> = { varchar: "varchar", text: "text", integer: "int4", boolean: "bool", timestamp: "timestamp" };
  const bareDefault = (value: string | null) => (value == null ? "none" : value.replace(/::[a-z ]+$/i, "").replace(/^'(.*)'$/, "$1"));
  for (const table of [competitions, competitionParticipants, competitionVotes]) {
    const config = getTableConfig(table);
    const declared = config.columns.map((c) => {
      const def = c.default === undefined ? "none" : is(c.default, SQL) ? dialect.sqlToQuery(c.default).sql : String(c.default);
      return `${c.name}:${udt[c.getSQLType()] ?? c.getSQLType()}:${c.notNull ? "NO" : "YES"}:${def}${c.primary ? ":pk" : ""}`;
    }).sort();
    const built = (await local.query(
      `SELECT c.column_name, c.udt_name, c.is_nullable, c.column_default,
              EXISTS (SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
                       WHERE i.indrelid = $2::regclass AND i.indisprimary AND a.attname = c.column_name) AS pk
         FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name = $1`, [config.name, `public.${config.name}`],
    )).rows.map((r) => `${r.column_name}:${r.udt_name}:${r.is_nullable}:${bareDefault(r.column_default)}${r.pk ? ":pk" : ""}`).sort();
    assert.deepEqual(built, declared, `${config.name}: the fixture's columns differ from server/db/competitions.ts`);
    const declaredUnique = config.indexes.filter((i) => i.config.unique)
      .map((i) => i.config.columns.map((col: any) => col.name).join(",")).sort();
    const builtUnique = (await local.query(
      `SELECT string_agg(a.attname, ',' ORDER BY k.ord) AS cols
         FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
         JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
        WHERE i.indrelid = $1::regclass AND i.indisunique AND NOT i.indisprimary GROUP BY i.indexrelid`, [`public.${config.name}`],
    )).rows.map((r) => r.cols).sort();
    assert.deepEqual(builtUnique, declaredUnique, `${config.name}: the fixture's unique indexes differ from server/db/competitions.ts`);
  }
}
