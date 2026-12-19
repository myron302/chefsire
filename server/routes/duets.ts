// server/routes/duets.ts
import { viewerIdFrom } from "../lib/post-visibility";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db";
import { shapeJoinedRows } from "../lib/shape-joined-row";
import { eq, desc, and, sql } from "drizzle-orm";
import { optionalAuth, requireAuth } from "../middleware";
import { canViewRecipe, recipeVisibleToViewer } from "../lib/recipe-visibility";
import { sendDuetNotification } from "../services/notification-service";
import { initGuard } from "../lib/retryable-init";
import { duetLikesSchemaInit } from "./duets/schema";
import { MEMBER_MEDIA_URL_MESSAGE, memberMediaUrlAllowed } from "../lib/member-media-url";

const router = Router();

// The number of likes is COUNTED from duet_likes when a duet is read, never stored. A stored counter needs maintaining on every write and
// every cascade, and maintaining it safely needs locks on recipe_duets taken in a consistent order across likes, unlikes, duet deletions
// and member deletions (Codex found the deadlocks on #1585). Counting needs none: it is right by construction, including after a member's
// deletion cascades their likes away. So recipe_duets.likes_count is never read: the duet's columns are listed without it (not rd.*,
// which would put two columns named likes_count in one row and leave the winner to the driver). Indexed by idx_duet_likes_duet.
const LIKES_COUNT = sql`(SELECT COUNT(*)::int FROM duet_likes dl WHERE dl.duet_id = rd.id)`;
const DUET_COLUMNS = sql.raw(["id", "original_recipe_id", "original_user_id", "duet_user_id", "duet_video_url", "duet_image_url", "caption",
  "views_count", "is_public", "created_at"].map((c) => `rd.${c}`).join(", "));

// Every duet route reads or writes duet_likes, which production creates on first use (./duets/schema.ts). The router is mounted at
// /duets, so this runs only for /duets requests. If the table cannot be created, duet routes answer 503 and say so.
router.use(initGuard(duetLikesSchemaInit, { message: "Duets are not ready", code: "duets_unavailable" }));

// ============================================================================
// RECIPE DUETS: Side-by-side video responses to recipes
// ============================================================================

/**
 * GET /api/duets/recipe/:recipeId
 * Get all duets for a specific recipe
 */
router.get("/recipe/:recipeId", optionalAuth, async (req, res) => {
  try {
    const { recipeId } = req.params;

    // Duets are conversations about a recipe: a recipe the viewer cannot read has none to show (same as a recipe with no duets).
    if (!(await canViewRecipe(recipeId, viewerIdFrom(req)))) return res.json({ duets: [] });
    const limit = parseInt(req.query.limit as string) || 20;
    const offset = parseInt(req.query.offset as string) || 0;

    const duets = await db.execute(sql`
      SELECT
        ${DUET_COLUMNS},
        ${LIKES_COUNT} AS likes_count,
        u.id as "duet_user.id",
        u.display_name as "duet_user.displayName",
        u.avatar as "duet_user.avatar",
        ou.id as "original_user.id",
        ou.display_name as "original_user.displayName",
        ou.avatar as "original_user.avatar"
      FROM recipe_duets rd
      JOIN users u ON rd.duet_user_id = u.id
      JOIN users ou ON rd.original_user_id = ou.id
      WHERE rd.original_recipe_id = ${recipeId}
        AND rd.is_public = true
      ORDER BY rd.created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `);

    res.json({ duets: shapeJoinedRows(duets.rows as Record<string, unknown>[]) });
  } catch (error: any) {
    console.error("Error fetching duets:", error);
    res.status(500).json({ error: "Failed to fetch duets" });
  }
});

/**
 * GET /api/duets/user/:userId
 * Get all duets created by a specific user
 */
router.get("/user/:userId", optionalAuth, async (req, res) => {
  try {
    const { userId } = req.params;
    const limit = parseInt(req.query.limit as string) || 20;
    const offset = parseInt(req.query.offset as string) || 0;

    const duets = await db.execute(sql`
      SELECT
        ${DUET_COLUMNS},
        ${LIKES_COUNT} AS likes_count,
        r.title as "recipe.title",
        r.image_url as "recipe.imageUrl",
        u.id as "duet_user.id",
        u.display_name as "duet_user.displayName",
        u.avatar as "duet_user.avatar"
      FROM recipe_duets rd
      JOIN recipes r ON rd.original_recipe_id = r.id
      JOIN users u ON rd.duet_user_id = u.id
      WHERE rd.duet_user_id = ${userId}
        AND rd.is_public = true
        AND ${recipeVisibleToViewer(sql`rd.original_recipe_id`, viewerIdFrom(req))}
      ORDER BY rd.created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `);

    res.json({ duets: shapeJoinedRows(duets.rows as Record<string, unknown>[]) });
  } catch (error: any) {
    console.error("Error fetching user duets:", error);
    res.status(500).json({ error: "Failed to fetch user duets" });
  }
});

/**
 * GET /api/duets/feed
 * Get recent duets from followed users (personalized feed)
 */
router.get("/feed", requireAuth, async (req, res) => {
  try {
    const userId = req.user!.id;
    const limit = parseInt(req.query.limit as string) || 20;
    const offset = parseInt(req.query.offset as string) || 0;

    const duets = await db.execute(sql`
      SELECT
        ${DUET_COLUMNS},
        ${LIKES_COUNT} AS likes_count,
        r.title as "recipe.title",
        r.image_url as "recipe.imageUrl",
        u.id as "duet_user.id",
        u.display_name as "duet_user.displayName",
        u.avatar as "duet_user.avatar",
        ou.id as "original_user.id",
        ou.display_name as "original_user.displayName",
        ou.avatar as "original_user.avatar"
      FROM recipe_duets rd
      JOIN recipes r ON rd.original_recipe_id = r.id
      JOIN users u ON rd.duet_user_id = u.id
      JOIN users ou ON rd.original_user_id = ou.id
      JOIN follows f ON rd.duet_user_id = f.following_id -- was f.followed_id, a column follows has never had: every call answered 500
      WHERE f.follower_id = ${userId}
        AND rd.is_public = true
        AND ${recipeVisibleToViewer(sql`rd.original_recipe_id`, userId)}
      ORDER BY rd.created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `);

    res.json({ duets: shapeJoinedRows(duets.rows as Record<string, unknown>[]) });
  } catch (error: any) {
    console.error("Error fetching duet feed:", error);
    res.status(500).json({ error: "Failed to fetch duet feed" });
  }
});

/**
 * POST /api/duets/create
 * Create a new recipe duet
 */
router.post("/create", requireAuth, async (req, res) => {
  try {
    const userId = req.user!.id;
    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const schema = z.object({
      originalRecipeId: z.string(),
      originalUserId: z.string(),
      // A duet's picture and video must be ChefSire uploads (lib/member-media-url). `.url()` accepted any outside address
      // and refused the relative `/uploads/...` the upload route returns without R2.
      duetVideoUrl: z.string().max(2048).refine((value) => memberMediaUrlAllowed(value), { message: MEMBER_MEDIA_URL_MESSAGE }).optional(),
      duetImageUrl: z.string().max(2048).refine((value) => memberMediaUrlAllowed(value), { message: MEMBER_MEDIA_URL_MESSAGE }).optional(),
      caption: z.string().max(500).optional(),
      isPublic: z.boolean().default(true),
    });

    const data = schema.parse(req.body);

    // Check if recipe exists
    const recipe = await db.execute(sql`
      SELECT id FROM recipes WHERE id = ${data.originalRecipeId} AND ${recipeVisibleToViewer(sql`recipes.id`, viewerIdFrom(req))}
    `);

    if (recipe.rows.length === 0) {
      return res.status(404).json({ error: "Recipe not found" });
    }

    // Create duet
    const result = await db.execute<{ id: string }>(sql`
      INSERT INTO recipe_duets (
        original_recipe_id,
        original_user_id,
        duet_user_id,
        duet_video_url,
        duet_image_url,
        caption,
        is_public
      ) VALUES (
        ${data.originalRecipeId},
        ${data.originalUserId},
        ${userId},
        ${data.duetVideoUrl || null},
        ${data.duetImageUrl || null},
        ${data.caption || null},
        ${data.isPublic}
      )
      RETURNING *
    `);

    const duet = result.rows[0];

    // Send notification to original recipe creator
    if (data.originalUserId !== userId) {
      const dueter = await db.execute<{ username: string | null; avatar: string | null }>(sql`
        SELECT username, avatar FROM users WHERE id = ${userId} LIMIT 1
      `);
      const dueterUser = dueter.rows?.[0];

      if (dueterUser) {
        sendDuetNotification(
          data.originalUserId,
          userId,
          dueterUser.username || (req as any).user?.displayName || 'Someone',
          dueterUser.avatar,
          duet.id
        );
      }
    }

    res.json({ duet });
  } catch (error: any) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: "Invalid request data", details: error.errors });
    }
    console.error("Error creating duet:", error);
    res.status(500).json({ error: "Failed to create duet" });
  }
});

/**
 * POST /api/duets/:duetId/like
 * Like/unlike a duet
 */
router.post("/:duetId/like", requireAuth, async (req, res) => {
  try {
    const userId = req.user!.id;
    const { duetId } = req.params;

    // The duet must exist and its recipe must be readable by this user NOW, for liking and unliking alike. A duet that does not
    // exist or whose recipe is restricted is one plain 404: no like row, no counter change, no notification. So is an unlisted duet
    // (is_public = false) to anyone but its author: no read route shows one to anybody else, so nobody else may act on it.
    const target = await db.execute(sql`
      SELECT rd.id FROM recipe_duets rd
      WHERE rd.id = ${duetId}
        AND (rd.is_public = true OR rd.duet_user_id = ${userId})
        AND ${recipeVisibleToViewer(sql`rd.original_recipe_id`, userId)}
    `);
    if (target.rows.length === 0) {
      return res.status(404).json({ error: "Duet not found" });
    }

    // A like is a row in duet_likes (see ./duets/schema.ts). Unlike first: if this member's row was there, deleting it is the unlike;
    // otherwise insert. A concurrent duplicate that loses the race inserts nothing (ON CONFLICT): the duet is still liked, but nobody is
    // notified twice. No lock is taken on recipe_duets, so nothing here can deadlock against a duet's or a member's deletion.
    const removed = await db.execute(sql`
      DELETE FROM duet_likes WHERE user_id = ${userId} AND duet_id = ${duetId} RETURNING id
    `);
    const liked = removed.rows.length === 0;
    let inserted = false;
    if (liked) {
      try {
        inserted = (await db.execute(sql`
          INSERT INTO duet_likes (user_id, duet_id) VALUES (${userId}, ${duetId})
          ON CONFLICT (user_id, duet_id) DO NOTHING RETURNING id
        `)).rows.length > 0;
      } catch (error: any) {
        // The duet was deleted between the check above and this insert (its deletion also cascaded this member's like away, which is
        // why the DELETE found nothing). It no longer exists: the same 404 as a duet that never did, not a 500.
        if (error?.code === "23503") return res.status(404).json({ error: "Duet not found" });
        throw error;
      }
    }
    const counted = await db.execute(sql`SELECT COUNT(*)::int AS n FROM duet_likes WHERE duet_id = ${duetId}`);
    const likesCount = Number(counted.rows[0]?.n ?? 0);

    if (!liked) {
      return res.json({ liked: false, likesCount });
    } else if (!inserted) {
      return res.json({ liked: true, likesCount });
    } else {
      // Notify duet creator
      const duet = await db.execute(sql`
        SELECT duet_user_id FROM recipe_duets WHERE id = ${duetId}
      `);

      const duetUserId: string | undefined = duet.rows[0]?.duet_user_id; // a row's value, never SQL (raw-sql-catalog)
      if (duet.rows[0] && duetUserId !== userId) {
        // The like is already saved. If the creator's account was deleted since the SELECT above (which also deletes the duet and this
        // like), there is nobody to notify: the foreign key refuses the row, and that must not turn a completed like into a 500.
        await db.execute(sql`
          INSERT INTO notifications (
            user_id,
            type,
            title,
            message,
            link_url,
            metadata
          ) VALUES (
            ${duetUserId},
            'like',
            'New like on your duet',
            ${`${(req as any).user?.displayName || 'Someone'} liked your duet`},
            ${`/duets/${duetId}`},
            ${JSON.stringify({ duetId, userId })}
          )
        `).catch((error: any) => { if (error?.code !== "23503") throw error; });
      }

      return res.json({ liked: true, likesCount });
    }
  } catch (error: any) {
    console.error("Error toggling duet like:", error);
    res.status(500).json({ error: "Failed to toggle like" });
  }
});

/**
 * DELETE /api/duets/:duetId
 * Delete a duet (only creator can delete)
 */
router.delete("/:duetId", requireAuth, async (req, res) => {
  try {
    const userId = req.user!.id;
    const { duetId } = req.params;

    // Check ownership
    const duet = await db.execute(sql`
      SELECT duet_user_id FROM recipe_duets WHERE id = ${duetId}
    `);

    if (duet.rows.length === 0) {
      return res.status(404).json({ error: "Duet not found" });
    }

    if (duet.rows[0].duet_user_id !== userId) {
      return res.status(403).json({ error: "Not authorized to delete this duet" });
    }

    await db.execute(sql`
      DELETE FROM recipe_duets WHERE id = ${duetId}
    `);

    res.json({ success: true });
  } catch (error: any) {
    console.error("Error deleting duet:", error);
    res.status(500).json({ error: "Failed to delete duet" });
  }
});

/**
 * GET /api/duets/trending
 * Get trending duets (most liked in last 7 days)
 */
router.get("/trending", optionalAuth, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit as string) || 20;

    const duets = await db.execute(sql`
      SELECT
        ${DUET_COLUMNS},
        ${LIKES_COUNT} AS likes_count,
        r.title as "recipe.title",
        r.image_url as "recipe.imageUrl",
        u.id as "duet_user.id",
        u.display_name as "duet_user.displayName",
        u.avatar as "duet_user.avatar"
      FROM recipe_duets rd
      JOIN recipes r ON rd.original_recipe_id = r.id
      JOIN users u ON rd.duet_user_id = u.id
      WHERE rd.is_public = true
        AND ${recipeVisibleToViewer(sql`rd.original_recipe_id`, viewerIdFrom(req))}
        AND rd.created_at > NOW() - INTERVAL '7 days'
      ORDER BY ${LIKES_COUNT} DESC, rd.views_count DESC
      LIMIT ${limit}
    `);

    res.json({ duets: shapeJoinedRows(duets.rows as Record<string, unknown>[]) });
  } catch (error: any) {
    console.error("Error fetching trending duets:", error);
    res.status(500).json({ error: "Failed to fetch trending duets" });
  }
});

export default router;
