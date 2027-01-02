// server/lib/member-relations.ts
//
// Blocking and muting: how one member keeps another out of their experience.
//
//   BLOCK (A blocks B) is mutual in effect, as on every major social platform:
//     - neither sees the other's posts, anywhere (feed, explore, profile, search, a direct link), and so neither can
//       like or comment on them: every post-associated write already asks the visibility policy first;
//     - any follow between them, either way, is removed, and any pending follow request is withdrawn;
//     - neither can follow or request to follow the other until A unblocks;
//     - B is never told. A blocked member's request answers exactly what a missing account answers (404).
//   MUTE (A mutes B) is one-way and quiet: B's posts stop appearing in A's feed and Explore. B's profile still opens
//     for A, the follow (if any) stays, and B can still see and interact with A.
//
// Why runtime DDL and not a Drizzle table: deploys do not run `db:push` (it needs the production credentials), so a
// table declared only in Drizzle would never reach production. Both tables are new and empty; nothing that exists is
// altered. Same pattern as duet_likes and meal_plan_week_shares, registered in shared/schema-unmanaged-tables.ts.
//
// Readiness. The post predicate (post-visibility.ts) references member_blocks only once `memberRelationsInit` has
// succeeded in this process; before that it cannot, because a query naming a table that does not exist yet fails as a
// whole. The server starts the initialization at boot (`startMemberRelations`), so the window is the first moments
// after a deploy. If the database is unreachable the block and mute routes answer 503 rather than pretend to save.
//
// Account closure: both tables reference users ON DELETE CASCADE and, like the other runtime tables, are NOT classified
// in lib/closure-fk-inventory.ts, so the closure inventory reports them as unknown (fail-closed). Classifying them is a
// closure-policy decision, and closure is a written stop.

import { sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { createRetryableInit } from "./retryable-init.js";

export const memberRelationsInit = createRetryableInit({
  name: "member-relations-schema",
  run: async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS member_blocks (
        blocker_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        blocked_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (blocker_id, blocked_id),
        CONSTRAINT member_blocks_not_self CHECK (blocker_id <> blocked_id)
      );
    `);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS idx_member_blocks_blocked ON member_blocks(blocked_id);`);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS member_mutes (
        muter_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        muted_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (muter_id, muted_id),
        CONSTRAINT member_mutes_not_self CHECK (muter_id <> muted_id)
      );
    `);
  },
});

/** Kick the initialization off at boot, without holding the server up for it. Failures are logged by the init itself. */
export function startMemberRelations(): void {
  memberRelationsInit.ensure().catch(() => undefined);
}

/** True when the tables are known to exist in this process. Starts (or retries) the initialization if they are not. */
export function memberRelationsReady(): boolean {
  if (memberRelationsInit.isReady()) return true;
  startMemberRelations();
  return false;
}

/**
 * SQL: "no block stands between `viewerId` and `ownerColumn`", in either direction. Always true for an anonymous
 * viewer, and (see Readiness above) before the tables are known to exist.
 */
export function notBlockedBetween(viewerId: string | null | undefined, ownerColumn: unknown) {
  if (!viewerId || !memberRelationsReady()) return sql`TRUE`;
  return sql`NOT EXISTS (
    SELECT 1 FROM member_blocks mb
    WHERE (mb.blocker_id = ${viewerId} AND mb.blocked_id = ${ownerColumn})
       OR (mb.blocker_id = ${ownerColumn} AND mb.blocked_id = ${viewerId})
  )`;
}

/** SQL: "`viewerId` has not muted `ownerColumn`". For the feed and Explore only; a profile still shows a muted member. */
export function notMutedBy(viewerId: string | null | undefined, ownerColumn: unknown) {
  if (!viewerId || !memberRelationsReady()) return sql`TRUE`;
  return sql`NOT EXISTS (
    SELECT 1 FROM member_mutes mm WHERE mm.muter_id = ${viewerId} AND mm.muted_id = ${ownerColumn}
  )`;
}

/** Does a block stand between the two members, either way? Waits for the tables; false if they cannot be reached. */
export async function isBlockedEitherWay(a: string | null | undefined, b: string | null | undefined): Promise<boolean> {
  if (!a || !b || a === b) return false;
  try {
    await memberRelationsInit.ensure();
  } catch {
    return false;
  }
  const result: any = await db.execute(sql`
    SELECT 1 FROM member_blocks
    WHERE (blocker_id = ${a} AND blocked_id = ${b}) OR (blocker_id = ${b} AND blocked_id = ${a})
    LIMIT 1
  `);
  return (result.rows ?? result).length > 0;
}

/**
 * A blocks B. Idempotent. In one transaction: the block row, then every follow and follow request between them, in
 * both directions, and the follower/following counts those follows contributed.
 */
export async function blockMember(blockerId: string, blockedId: string): Promise<void> {
  await memberRelationsInit.ensure();
  await db.transaction(async (tx: any) => {
    await tx.execute(sql`
      INSERT INTO member_blocks (blocker_id, blocked_id) VALUES (${blockerId}, ${blockedId})
      ON CONFLICT (blocker_id, blocked_id) DO NOTHING
    `);
    const removed: any = await tx.execute(sql`
      DELETE FROM follows
      WHERE (follower_id = ${blockerId} AND following_id = ${blockedId})
         OR (follower_id = ${blockedId} AND following_id = ${blockerId})
      RETURNING follower_id, following_id
    `);
    for (const row of (removed.rows ?? removed) as Array<{ follower_id: string; following_id: string }>) {
      await tx.execute(sql`UPDATE users SET following_count = GREATEST(COALESCE(following_count, 0) - 1, 0) WHERE id = ${row.follower_id}`);
      await tx.execute(sql`UPDATE users SET followers_count = GREATEST(COALESCE(followers_count, 0) - 1, 0) WHERE id = ${row.following_id}`);
    }
    await tx.execute(sql`
      DELETE FROM follow_requests
      WHERE status = 'pending'
        AND ((requester_id = ${blockerId} AND target_id = ${blockedId})
          OR (requester_id = ${blockedId} AND target_id = ${blockerId}))
    `);
  });
}

export async function unblockMember(blockerId: string, blockedId: string): Promise<void> {
  await memberRelationsInit.ensure();
  await db.execute(sql`DELETE FROM member_blocks WHERE blocker_id = ${blockerId} AND blocked_id = ${blockedId}`);
}

export async function muteMember(muterId: string, mutedId: string): Promise<void> {
  await memberRelationsInit.ensure();
  await db.execute(sql`
    INSERT INTO member_mutes (muter_id, muted_id) VALUES (${muterId}, ${mutedId})
    ON CONFLICT (muter_id, muted_id) DO NOTHING
  `);
}

export async function unmuteMember(muterId: string, mutedId: string): Promise<void> {
  await memberRelationsInit.ensure();
  await db.execute(sql`DELETE FROM member_mutes WHERE muter_id = ${muterId} AND muted_id = ${mutedId}`);
}

/** What `viewerId` has done to `targetId`. Never reports whether `targetId` has blocked the viewer. */
export async function relationTo(viewerId: string, targetId: string): Promise<{ blocking: boolean; muting: boolean }> {
  await memberRelationsInit.ensure();
  const result: any = await db.execute(sql`
    SELECT
      EXISTS (SELECT 1 FROM member_blocks WHERE blocker_id = ${viewerId} AND blocked_id = ${targetId}) AS blocking,
      EXISTS (SELECT 1 FROM member_mutes WHERE muter_id = ${viewerId} AND muted_id = ${targetId}) AS muting
  `);
  const row = (result.rows ?? result)[0] ?? {};
  return { blocking: Boolean(row.blocking), muting: Boolean(row.muting) };
}

export type RelatedMember = { id: string; username: string | null; displayName: string | null; avatar: string | null; since: string };

/** The members `viewerId` has blocked and muted, newest first, for the Settings lists. */
export async function listRelations(viewerId: string): Promise<{ blocked: RelatedMember[]; muted: RelatedMember[] }> {
  await memberRelationsInit.ensure();
  const shape = (rows: any[]): RelatedMember[] =>
    rows.map((r) => ({
      id: r.id,
      username: r.username ?? null,
      displayName: r.display_name ?? null,
      avatar: r.avatar ?? null,
      since: new Date(r.created_at).toISOString(),
    }));
  const blocked: any = await db.execute(sql`
    SELECT u.id, u.username, u.display_name, u.avatar, mb.created_at
    FROM member_blocks mb JOIN users u ON u.id = mb.blocked_id
    WHERE mb.blocker_id = ${viewerId}
    ORDER BY mb.created_at DESC
  `);
  const muted: any = await db.execute(sql`
    SELECT u.id, u.username, u.display_name, u.avatar, mm.created_at
    FROM member_mutes mm JOIN users u ON u.id = mm.muted_id
    WHERE mm.muter_id = ${viewerId}
    ORDER BY mm.created_at DESC
  `);
  return { blocked: shape(blocked.rows ?? blocked), muted: shape(muted.rows ?? muted) };
}
