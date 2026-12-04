import { sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { createRetryableInit } from "../../lib/retryable-init.js";

/**
 * Who liked which duet.
 *
 * Why a table of its own. Until 2026-12 the like route read and wrote `likes(user_id, target_type, target_id)`, a shape the real `likes`
 * table never had (it is `(user_id, post_id)`, for posts), so every like and unlike answered 500 in production. Altering `likes` would
 * change a table that holds members' rows; a new, empty table changes nothing that exists.
 *
 * Why runtime DDL and not a Drizzle table. Deploys do not run `db:push` (that needs the production database credentials), so a table
 * declared only in Drizzle would never reach production and the route would keep failing. This is the same pattern as
 * meal_plan_week_shares; the table is registered in shared/schema-unmanaged-tables.ts. Single-flight and retried with backoff (see
 * lib/retryable-init.ts); every statement is idempotent.
 *
 * Account closure: like meal_plan_week_shares and the other runtime tables that reference users, it is NOT classified in
 * lib/closure-fk-inventory.ts, so the closure inventory reports it as unknown, which is a blocker (fail-closed). Classifying it is a
 * closure-policy decision, left to whoever owns closure.
 */
export const duetLikesSchemaInit = createRetryableInit({
  name: "duet-likes-schema",
  run: async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS duet_likes (
        id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        duet_id VARCHAR NOT NULL REFERENCES recipe_duets(id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT NOW(),
        UNIQUE (user_id, duet_id)
      );
    `);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_duet_likes_duet ON duet_likes(duet_id);`);
    // recipe_duets.likes_count follows the rows, whatever removes them: the like route, a member's deletion cascading through user_id, or
    // anything else (Codex, #1585). The trigger LOCKS the duet row (NO KEY UPDATE: plain FOR UPDATE deadlocks against the KEY SHARE lock
    // each insert's foreign-key check already holds) before counting, and a VOLATILE plpgsql function takes a fresh snapshot
    // per statement, so a concurrent like that commits first is counted: whoever counts last counts everything. Counting the rows,
    // rather than adding one, also corrects any value the column held before.
    await db.execute(sql.raw(`
      CREATE OR REPLACE FUNCTION duet_likes_sync_count() RETURNS trigger LANGUAGE plpgsql VOLATILE AS $fn$
      DECLARE target varchar := CASE WHEN TG_OP = 'DELETE' THEN OLD.duet_id ELSE NEW.duet_id END;
      BEGIN
        PERFORM 1 FROM recipe_duets WHERE id = target FOR NO KEY UPDATE;
        UPDATE recipe_duets SET likes_count = (SELECT COUNT(*)::int FROM duet_likes WHERE duet_id = target) WHERE id = target;
        RETURN NULL;
      END
      $fn$;
    `));
    await db.execute(sql`
      CREATE OR REPLACE TRIGGER duet_likes_sync_count AFTER INSERT OR DELETE ON duet_likes
      FOR EACH ROW EXECUTE FUNCTION duet_likes_sync_count();
    `);
  },
});
