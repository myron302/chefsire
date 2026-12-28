import express, { type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../db/index.js";
import { eq, and, desc, sql, inArray } from "drizzle-orm";
import {
  mealPlanBlueprints,
  blueprintVersions,
  mealPlanPurchases,
  mealPlanReviews,
  creatorAnalytics,
  users,
  recipes
} from "../../shared/schema.js";
import { optionalAuth, requireAuth } from "../middleware";
import {
  filterBrowsePlans,
  normalizeAnalyticsTotals,
  normalizeRatingStats,
  parsePriceDollarsToCents,
  sortBrowsePlans,
  toIsoDateString,
} from "./meal-plans/utils.js";
import { ensureMealSocialSchema, getMealPlanSocialStats } from "./meal-social.js";
import { mealPlanWeekSharesInit } from "./meal-planner-week/schema.js";
import { MEAL_PLANNER_EVENT_TYPES, ensureMealPlannerEventsSchema, recordMealPlannerEvent } from "./meal-planner-events.js";
import {
  FREE_MEAL_PLAN_ACQUISITION_STATUS,
  mealPlanEntitlementPredicate,
  mealPlanReviewEntitlementPredicate,
} from "../lib/meal-plan-entitlement.js";
import { decideMealPlanAccess, viewerHoldsMealPlanEntitlement } from "../lib/meal-plan-access.js";

/** The discovery sections, each one ordering of the same published plans. */
type DiscoveryOrder = "trending" | "saved" | "rated" | "newest" | "updated";

const router = express.Router();


const plannerEventSchema = z.object({
  eventType: z.enum(MEAL_PLANNER_EVENT_TYPES),
  creatorId: z.string().trim().min(1).optional(),
  mealPlanId: z.string().trim().min(1).optional(),
  sharedWeekToken: z.string().trim().min(1).max(160).optional(),
  metadata: z.record(z.unknown()).optional(),
  sessionKey: z.string().trim().max(160).optional(),
});

router.post("/meal-planner/events", optionalAuth, async (req: Request, res: Response) => {
  try {
    const parsed = plannerEventSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ message: "Invalid analytics event" });
    const { eventType, mealPlanId, sharedWeekToken, sessionKey } = parsed.data;
    let creatorId = parsed.data.creatorId || null;

    if (mealPlanId) {
      const planResult = await db.execute(sql`SELECT creator_id, status FROM meal_plan_blueprints WHERE id = ${mealPlanId} LIMIT 1`);
      const plan = (planResult as any).rows?.[0];
      const actorId: string | null = (req.user as any)?.id ?? null;
      // Same decision as the details endpoint: unpublished plans exist only for the creator and entitlement holders.
      const planAccess = plan
        ? decideMealPlanAccess({
            status: plan.status,
            creatorId: plan.creator_id,
            viewerId: actorId,
            hasEntitlement: await viewerHoldsMealPlanEntitlement(actorId, mealPlanId),
          })
        : "none";
      if (planAccess === "none") return res.status(404).json({ message: "Meal plan not found" });
      creatorId = plan.creator_id;
    }

    if (sharedWeekToken) {
      // meal_plan_week_shares is created at runtime. Its own narrow initializer (single-flight, then cached), not meal-social's whole
      // schema: a fresh database answers an unknown token 404 here instead of failing into the 202 below and dropping the event, and an
      // unrelated social DDL failure cannot drop it either (Codex, #1602).
      await mealPlanWeekSharesInit.ensure();
      const shareResult = await db.execute(sql`SELECT user_id, visibility FROM meal_plan_week_shares WHERE public_share_token = ${sharedWeekToken} LIMIT 1`);
      const share = (shareResult as any).rows?.[0];
      if (!share || share.visibility !== "public") return res.status(404).json({ message: "Shared week not found" });
      creatorId = creatorId || share.user_id;
    }

    if ((eventType === "plan_view" || eventType === "marketplace_plan_save") && !mealPlanId) return res.status(400).json({ message: "mealPlanId is required" });
    if ((eventType === "shared_week_view" || eventType === "shared_week_copy" || eventType === "shared_week_save") && !sharedWeekToken) return res.status(400).json({ message: "sharedWeekToken is required" });
    if (eventType === "storefront_view" && !creatorId) return res.status(400).json({ message: "creatorId is required" });

    await recordMealPlannerEvent({
      eventType,
      creatorId,
      actorUserId: (req.user as any)?.id || null,
      mealPlanId: mealPlanId || null,
      sharedWeekToken: sharedWeekToken || null,
      metadata: parsed.data.metadata || {},
      sessionKey: sessionKey || req.get("x-analytics-session") || null,
      dedupeViews: true,
    });
    res.json({ ok: true });
  } catch (error) {
    console.error("Error recording meal planner analytics event:", error);
    res.status(202).json({ ok: false });
  }
});

// ============================================================
// CREATOR - MEAL PLAN MANAGEMENT
// ============================================================

// Create new meal plan blueprint
router.post("/meal-plans", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const {
      title,
      description,
      duration,
      durationUnit,
      priceInCents,
      category,
      dietaryLabels,
      difficulty,
      servings,
      mealStructure,
      tags,
    } = req.body;

    if (!title || !Number.isInteger(priceInCents) || priceInCents < 0 || !mealStructure) {
      return res.status(400).json({ message: "Title, price, and meal structure are required" });
    }

    // Create blueprint
    const [blueprint] = await db
      .insert(mealPlanBlueprints)
      .values({
        creatorId: userId,
        title: title.trim(),
        description: description || null,
        duration: duration || 7,
        durationUnit: durationUnit || "days",
        priceInCents,
        category: category || "general",
        dietaryLabels: dietaryLabels || [],
        difficulty: difficulty || "medium",
        servings: servings || 4,
        tags: tags || [],
        status: "draft",
      })
      .returning();

    // Create initial version
    const [version] = await db
      .insert(blueprintVersions)
      .values({
        blueprintId: blueprint.id,
        version: 1,
        mealStructure,
        changeLog: "Initial version",
      })
      .returning();

    res.json({ blueprint, version });
  } catch (error) {
    console.error("Error creating meal plan:", error);
    res.status(500).json({ message: "Failed to create meal plan" });
  }
});

// Get creator's own meal plans
router.get("/my-plans", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    await ensureMealSocialSchema();
    const viewerId = userId;

    const plans = await db
      .select({
        blueprint: mealPlanBlueprints,
        // ⬇️ removed generic to avoid esbuild TS-parse error
        avgRating: sql`avg(${mealPlanReviews.rating})`,
        reviewCount: sql`count(distinct ${mealPlanReviews.id})`,
        likeCount: sql`(SELECT COUNT(*)::int FROM meal_plan_likes WHERE blueprint_id = ${mealPlanBlueprints.id})`,
        saveCount: sql`(SELECT COUNT(*)::int FROM meal_plan_saves WHERE blueprint_id = ${mealPlanBlueprints.id})`,
        commentCount: sql`(SELECT COUNT(*)::int FROM meal_plan_comments WHERE blueprint_id = ${mealPlanBlueprints.id} AND deleted_at IS NULL)`,
        viewerHasLiked: sql`${viewerId ? sql`EXISTS(SELECT 1 FROM meal_plan_likes WHERE blueprint_id = ${mealPlanBlueprints.id} AND user_id = ${viewerId})` : sql`FALSE`}`,
        viewerHasSaved: sql`${viewerId ? sql`EXISTS(SELECT 1 FROM meal_plan_saves WHERE blueprint_id = ${mealPlanBlueprints.id} AND user_id = ${viewerId})` : sql`FALSE`}`,
        viewerIsFollowingCreator: sql`${viewerId ? sql`EXISTS(SELECT 1 FROM follows WHERE follower_id = ${viewerId} AND following_id = ${mealPlanBlueprints.creatorId})` : sql`FALSE`}`,
      })
      .from(mealPlanBlueprints)
      .leftJoin(mealPlanReviews, and(
        eq(mealPlanBlueprints.id, mealPlanReviews.blueprintId),
        mealPlanReviewEntitlementPredicate(mealPlanReviews.userId, mealPlanReviews.blueprintId),
      ))
      .where(eq(mealPlanBlueprints.creatorId, userId))
      .groupBy(mealPlanBlueprints.id)
      .orderBy(desc(mealPlanBlueprints.createdAt));

    res.json({ plans });
  } catch (error) {
    console.error("Error fetching creator plans:", error);
    res.status(500).json({ message: "Failed to fetch plans" });
  }
});

// Publish meal plan
router.post("/meal-plans/:id/publish", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const planId = req.params.id;

    const [existing] = await db
      .select()
      .from(mealPlanBlueprints)
      .where(and(eq(mealPlanBlueprints.id, planId), eq(mealPlanBlueprints.creatorId, userId)))
      .limit(1);

    if (!existing) {
      return res.status(404).json({ message: "Meal plan not found" });
    }

    if (existing.status === "published") {
      return res.status(400).json({ message: "Meal plan is already published" });
    }

    const [updated] = await db
      .update(mealPlanBlueprints)
      .set({ status: "published" })
      .where(eq(mealPlanBlueprints.id, planId))
      .returning();

    res.json({ blueprint: updated });
  } catch (error) {
    console.error("Error publishing meal plan:", error);
    res.status(500).json({ message: "Failed to publish meal plan" });
  }
});

// Unpublish meal plan
router.post("/meal-plans/:id/unpublish", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const planId = req.params.id;

    const [existing] = await db
      .select()
      .from(mealPlanBlueprints)
      .where(and(eq(mealPlanBlueprints.id, planId), eq(mealPlanBlueprints.creatorId, userId)))
      .limit(1);

    if (!existing) return res.status(404).json({ message: "Meal plan not found" });
    if (existing.status !== "published") return res.status(400).json({ message: "Only published plans can be unpublished" });

    const [updated] = await db
      .update(mealPlanBlueprints)
      .set({ status: "draft" })
      .where(eq(mealPlanBlueprints.id, planId))
      .returning();

    res.json({ blueprint: updated });
  } catch (error) {
    console.error("Error unpublishing meal plan:", error);
    res.status(500).json({ message: "Failed to unpublish meal plan" });
  }
});

// Browse published meal plans
router.get("/meal-plans", optionalAuth, async (req: Request, res: Response) => {
  try {
    await ensureMealSocialSchema();
    const viewerId = (req.user as any)?.id || null;
    const { category, difficulty, minPrice, maxPrice, search, sort, duration, dietaryStyle, creator } = req.query;

    let query = db
      .select({
        blueprint: mealPlanBlueprints,
        creator: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          avatar: users.avatar,
        },
        creatorStats: {
          publishedPlans: sql`(SELECT COUNT(*)::int FROM meal_plan_blueprints cb WHERE cb.creator_id = ${mealPlanBlueprints.creatorId} AND cb.status = 'published')`,
          avgRating: sql`(SELECT COALESCE(AVG(cr.rating), 0) FROM meal_plan_reviews cr INNER JOIN meal_plan_blueprints cb ON cb.id = cr.blueprint_id WHERE ${mealPlanReviewEntitlementPredicate(sql.raw("cr.user_id"), sql.raw("cr.blueprint_id"))} AND cb.creator_id = ${mealPlanBlueprints.creatorId} AND cb.status = 'published')`,
          totalSaves: sql`(SELECT COUNT(*)::int FROM meal_plan_saves cs INNER JOIN meal_plan_blueprints cb ON cb.id = cs.blueprint_id WHERE cb.creator_id = ${mealPlanBlueprints.creatorId} AND cb.status = 'published')`,
          totalFollowers: sql`(SELECT COALESCE(followers_count, 0)::int FROM users cu WHERE cu.id = ${mealPlanBlueprints.creatorId})`,
        },
        // ⬇️ removed generic to avoid esbuild TS-parse error
        avgRating: sql`avg(${mealPlanReviews.rating})`,
        reviewCount: sql`count(distinct ${mealPlanReviews.id})`,
        likeCount: sql`(SELECT COUNT(*)::int FROM meal_plan_likes WHERE blueprint_id = ${mealPlanBlueprints.id})`,
        saveCount: sql`(SELECT COUNT(*)::int FROM meal_plan_saves WHERE blueprint_id = ${mealPlanBlueprints.id})`,
        commentCount: sql`(SELECT COUNT(*)::int FROM meal_plan_comments WHERE blueprint_id = ${mealPlanBlueprints.id} AND deleted_at IS NULL)`,
        viewerHasLiked: sql`${viewerId ? sql`EXISTS(SELECT 1 FROM meal_plan_likes WHERE blueprint_id = ${mealPlanBlueprints.id} AND user_id = ${viewerId})` : sql`FALSE`}`,
        viewerHasSaved: sql`${viewerId ? sql`EXISTS(SELECT 1 FROM meal_plan_saves WHERE blueprint_id = ${mealPlanBlueprints.id} AND user_id = ${viewerId})` : sql`FALSE`}`,
        viewerIsFollowingCreator: sql`${viewerId ? sql`EXISTS(SELECT 1 FROM follows WHERE follower_id = ${viewerId} AND following_id = ${mealPlanBlueprints.creatorId})` : sql`FALSE`}`,
      })
      .from(mealPlanBlueprints)
      .innerJoin(users, eq(mealPlanBlueprints.creatorId, users.id))
      .leftJoin(mealPlanReviews, and(
        eq(mealPlanBlueprints.id, mealPlanReviews.blueprintId),
        mealPlanReviewEntitlementPredicate(mealPlanReviews.userId, mealPlanReviews.blueprintId),
      ))
      .where(eq(mealPlanBlueprints.status, "published"))
      .groupBy(mealPlanBlueprints.id, users.id)
      .$dynamic();

    const plans = await query;

    const filtered = filterBrowsePlans(plans, {
      category,
      difficulty,
      minPriceCents: parsePriceDollarsToCents(minPrice),
      maxPriceCents: parsePriceDollarsToCents(maxPrice),
      search,
    });

    let filteredExpanded = filtered;
    if (duration && duration !== "all") filteredExpanded = filteredExpanded.filter((p: any) => Number(p.blueprint.duration) === Number(duration));
    if (dietaryStyle && dietaryStyle !== "all") filteredExpanded = filteredExpanded.filter((p: any) => (p.blueprint.dietaryLabels || []).map((x: any) => String(x).toLowerCase()).includes(String(dietaryStyle).toLowerCase()));
    if (creator && creator !== "all") filteredExpanded = filteredExpanded.filter((p: any) => String(p.blueprint.creatorId) === String(creator) || String(p.creator?.username || "").toLowerCase() === String(creator).toLowerCase());

    const sorted = sortBrowsePlans(filteredExpanded, sort);

    res.json({
      plans: sorted.map((item: any) => ({
        ...item,
        social: {
          likeCount: Number(item.likeCount || 0),
          saveCount: Number(item.saveCount || 0),
          commentCount: Number(item.commentCount || 0),
          viewerHasLiked: Boolean(item.viewerHasLiked),
          viewerHasSaved: Boolean(item.viewerHasSaved),
        },
        viewerIsFollowingCreator: Boolean(item.viewerIsFollowingCreator),
        creatorStats: item.creatorStats ? {
          publishedPlans: Number(item.creatorStats.publishedPlans || 0),
          avgRating: Number(item.creatorStats.avgRating || 0),
          totalSaves: Number(item.creatorStats.totalSaves || 0),
          totalFollowers: Number(item.creatorStats.totalFollowers || 0),
        } : undefined,
        ranking: {
          trendingScore: Number(item.trendingScore || 0),
          recentnessBoost: Number(item.recentnessBoost || 0),
        },
      })),
    });
  } catch (error) {
    console.error("Error browsing meal plans:", error);
    res.status(500).json({ message: "Failed to browse meal plans" });
  }
});


// Discovery sections built only from persisted marketplace/social data.
router.get("/meal-plans/discovery/sections", optionalAuth, async (req: Request, res: Response) => {
  try {
    await ensureMealSocialSchema();
    const viewerId: string = (req.user as any)?.id || "";
    // The ordering is chosen INSIDE the template from SQL literals, not passed in as a fragment, so raw-sql-catalog renders and PREPAREs
    // every variant (a fragment parameter would be bound as `$n` and its SQL never checked).
    const weekStart = sql`date_trunc('week', NOW())`;
    const base = (order: DiscoveryOrder) => db.execute(sql`
      SELECT b.*, u.id AS creator_id, u.username, u.display_name,
        (SELECT AVG(r.rating) FROM meal_plan_reviews r WHERE r.blueprint_id = b.id AND ${mealPlanReviewEntitlementPredicate(sql.raw("r.user_id"), sql.raw("r.blueprint_id"))}) AS avg_rating,
        (SELECT COUNT(*)::int FROM meal_plan_reviews r WHERE r.blueprint_id = b.id AND ${mealPlanReviewEntitlementPredicate(sql.raw("r.user_id"), sql.raw("r.blueprint_id"))}) AS review_count,
        (SELECT COUNT(*)::int FROM meal_plan_likes l WHERE l.blueprint_id = b.id) AS like_count,
        (SELECT COUNT(*)::int FROM meal_plan_saves s WHERE s.blueprint_id = b.id) AS save_count,
        (SELECT COUNT(*)::int FROM meal_plan_comments c WHERE c.blueprint_id = b.id AND c.deleted_at IS NULL) AS comment_count,
        EXISTS(SELECT 1 FROM meal_plan_likes l WHERE l.blueprint_id = b.id AND l.user_id = ${viewerId}) AS viewer_has_liked,
        EXISTS(SELECT 1 FROM meal_plan_saves s WHERE s.blueprint_id = b.id AND s.user_id = ${viewerId}) AS viewer_has_saved
      FROM meal_plan_blueprints b INNER JOIN users u ON u.id = b.creator_id
      WHERE b.status = 'published'
      ORDER BY ${order === "trending" ? sql`((SELECT COUNT(*) FROM meal_plan_saves s WHERE s.blueprint_id = b.id AND s.created_at >= ${weekStart}) * 4 + (SELECT COUNT(*) FROM meal_plan_likes l WHERE l.blueprint_id = b.id AND l.created_at >= ${weekStart}) * 3 + (SELECT COUNT(*) FROM meal_plan_purchases p WHERE p.blueprint_id = b.id AND p.payment_status = 'verified_paid' AND p.created_at >= ${weekStart}) * 6) DESC, b.created_at DESC` : order === "saved" ? sql`(SELECT COUNT(*) FROM meal_plan_saves s WHERE s.blueprint_id = b.id) DESC, b.created_at DESC` : order === "rated" ? sql`(SELECT AVG(r.rating) FROM meal_plan_reviews r WHERE r.blueprint_id = b.id AND ${mealPlanReviewEntitlementPredicate(sql.raw("r.user_id"), sql.raw("r.blueprint_id"))}) DESC NULLS LAST, (SELECT COUNT(*) FROM meal_plan_reviews r WHERE r.blueprint_id = b.id AND ${mealPlanReviewEntitlementPredicate(sql.raw("r.user_id"), sql.raw("r.blueprint_id"))}) DESC, b.created_at DESC` : order === "newest" ? sql`b.created_at DESC` : sql`b.updated_at DESC`}
      LIMIT 8
    `);
    const [trending, saved, rated, newest, updated] = await Promise.all([
      base("trending"), base("saved"), base("rated"), base("newest"), base("updated"),
    ]);
    const map = (result: any) => ((result as any).rows || []).map((row: any) => ({
      blueprint: { id: row.id, creatorId: row.creator_id, title: row.title, description: row.description, duration: Number(row.duration || 0), durationUnit: row.duration_unit, priceInCents: Number(row.price_in_cents || 0), category: row.category, dietaryLabels: row.dietary_labels || [], difficulty: row.difficulty, servings: Number(row.servings || 0), tags: row.tags || [], status: row.status, salesCount: Number(row.sales_count || 0), createdAt: row.created_at, updatedAt: row.updated_at },
      creator: { id: row.creator_id, username: row.username, displayName: row.display_name }, avgRating: Number(row.avg_rating || 0), reviewCount: Number(row.review_count || 0),
      social: { likeCount: Number(row.like_count || 0), saveCount: Number(row.save_count || 0), commentCount: Number(row.comment_count || 0), viewerHasLiked: Boolean(row.viewer_has_liked), viewerHasSaved: Boolean(row.viewer_has_saved) }
    }));
    res.json({ sections: [
      { key: "trending-week", title: "Trending This Week", plans: map(trending) },
      { key: "most-saved", title: "Most Saved", plans: map(saved) },
      { key: "highest-rated", title: "Highest Rated", plans: map(rated) },
      { key: "new-week", title: "New This Week", plans: map(newest).filter((p: any) => Date.now() - new Date(p.blueprint.createdAt).getTime() <= 7 * 86400000) },
      { key: "recently-updated", title: "Recently Updated", plans: map(updated) },
    ].filter(section => section.plans.length > 0) });
  } catch (error) {
    console.error("Error fetching meal plan discovery sections:", error);
    res.status(500).json({ message: "Failed to fetch discovery sections" });
  }
});

// Get single meal plan details
router.get("/meal-plans/:id", optionalAuth, async (req: Request, res: Response) => {
  try {
    await ensureMealSocialSchema();
    const planId = req.params.id;

    const [plan] = await db
      .select({
        blueprint: mealPlanBlueprints,
        creator: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
        },
      })
      .from(mealPlanBlueprints)
      .innerJoin(users, eq(mealPlanBlueprints.creatorId, users.id))
      .where(eq(mealPlanBlueprints.id, planId))
      .limit(1);

    if (!plan) {
      return res.status(404).json({ message: "Meal plan not found" });
    }

    // Drafts/unpublished plans exist only for their creator (and holders of an entitlement); everyone else gets the
    // same 404 as a missing id. Published plans give non-entitled viewers the storefront preview without contents.
    const viewerId: string | null = (req.user as any)?.id ?? null;
    const access = decideMealPlanAccess({
      status: plan.blueprint.status,
      creatorId: plan.blueprint.creatorId,
      viewerId,
      hasEntitlement: await viewerHoldsMealPlanEntitlement(viewerId, planId),
    });
    if (access === "none") {
      return res.status(404).json({ message: "Meal plan not found" });
    }

    const [version] = access === "full"
      ? await db
          .select()
          .from(blueprintVersions)
          .where(eq(blueprintVersions.blueprintId, planId))
          .orderBy(desc(blueprintVersions.version))
          .limit(1)
      : [];

    const reviews = await db
      .select({
        review: mealPlanReviews,
        user: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
        },
      })
      .from(mealPlanReviews)
      .innerJoin(users, eq(mealPlanReviews.userId, users.id))
      .where(and(
        eq(mealPlanReviews.blueprintId, planId),
        mealPlanReviewEntitlementPredicate(mealPlanReviews.userId, mealPlanReviews.blueprintId),
      ))
      .orderBy(desc(mealPlanReviews.createdAt))
      .limit(20);

    const [ratingStats] = await db
      .select({
        // ⬇️ removed generic to avoid esbuild TS-parse error
        avgRating: sql`avg(${mealPlanReviews.rating})`,
        totalReviews: sql`count(*)`,
      })
      .from(mealPlanReviews)
      .where(and(
        eq(mealPlanReviews.blueprintId, planId),
        mealPlanReviewEntitlementPredicate(mealPlanReviews.userId, mealPlanReviews.blueprintId),
      ));

    const recommendationResult = await db.execute(sql`
      WITH current_plan AS (SELECT creator_id, category, dietary_labels, difficulty FROM meal_plan_blueprints WHERE id = ${planId})
      SELECT 'more_from_creator' AS rail, b.*, u.id AS creator_id, u.username, u.display_name,
        (SELECT AVG(r.rating) FROM meal_plan_reviews r WHERE r.blueprint_id = b.id AND ${mealPlanReviewEntitlementPredicate(sql.raw("r.user_id"), sql.raw("r.blueprint_id"))}) AS avg_rating,
        (SELECT COUNT(*)::int FROM meal_plan_reviews r WHERE r.blueprint_id = b.id AND ${mealPlanReviewEntitlementPredicate(sql.raw("r.user_id"), sql.raw("r.blueprint_id"))}) AS review_count,
        (SELECT COUNT(*)::int FROM meal_plan_saves s WHERE s.blueprint_id = b.id) AS save_count
      FROM meal_plan_blueprints b INNER JOIN current_plan cp ON cp.creator_id = b.creator_id INNER JOIN users u ON u.id = b.creator_id
      WHERE b.status = 'published' AND b.id <> ${planId}
      ORDER BY b.updated_at DESC LIMIT 8
    `);
    const similarResult = await db.execute(sql`
      WITH current_plan AS (SELECT creator_id, category, dietary_labels, difficulty FROM meal_plan_blueprints WHERE id = ${planId})
      SELECT b.*, u.id AS creator_id, u.username, u.display_name,
        (SELECT AVG(r.rating) FROM meal_plan_reviews r WHERE r.blueprint_id = b.id AND ${mealPlanReviewEntitlementPredicate(sql.raw("r.user_id"), sql.raw("r.blueprint_id"))}) AS avg_rating,
        (SELECT COUNT(*)::int FROM meal_plan_reviews r WHERE r.blueprint_id = b.id AND ${mealPlanReviewEntitlementPredicate(sql.raw("r.user_id"), sql.raw("r.blueprint_id"))}) AS review_count,
        (SELECT COUNT(*)::int FROM meal_plan_saves s WHERE s.blueprint_id = b.id) AS save_count
      FROM meal_plan_blueprints b INNER JOIN current_plan cp ON true INNER JOIN users u ON u.id = b.creator_id
      WHERE b.status = 'published' AND b.id <> ${planId} AND (b.category = cp.category OR b.difficulty = cp.difficulty OR b.dietary_labels && cp.dietary_labels)
      ORDER BY (CASE WHEN b.category = cp.category THEN 2 ELSE 0 END + CASE WHEN b.difficulty = cp.difficulty THEN 1 ELSE 0 END) DESC, b.updated_at DESC LIMIT 8
    `);
    const alsoSavedResult = await db.execute(sql`
      SELECT b.*, u.id AS creator_id, u.username, u.display_name,
        (SELECT AVG(r.rating) FROM meal_plan_reviews r WHERE r.blueprint_id = b.id AND ${mealPlanReviewEntitlementPredicate(sql.raw("r.user_id"), sql.raw("r.blueprint_id"))}) AS avg_rating,
        (SELECT COUNT(*)::int FROM meal_plan_reviews r WHERE r.blueprint_id = b.id AND ${mealPlanReviewEntitlementPredicate(sql.raw("r.user_id"), sql.raw("r.blueprint_id"))}) AS review_count,
        COUNT(DISTINCT s2.user_id)::int AS save_count
      FROM meal_plan_saves s1 INNER JOIN meal_plan_saves s2 ON s2.user_id = s1.user_id AND s2.blueprint_id <> ${planId}
      INNER JOIN meal_plan_blueprints b ON b.id = s2.blueprint_id INNER JOIN users u ON u.id = b.creator_id
      WHERE s1.blueprint_id = ${planId} AND b.status = 'published'
      GROUP BY b.id, u.id ORDER BY save_count DESC, b.updated_at DESC LIMIT 8
    `);
    const mapRec = (rows: any[]) => rows.map((row: any) => ({ blueprint: { id: row.id, creatorId: row.creator_id, title: row.title, description: row.description, duration: Number(row.duration || 0), durationUnit: row.duration_unit, priceInCents: Number(row.price_in_cents || 0), category: row.category, dietaryLabels: row.dietary_labels || [], difficulty: row.difficulty, salesCount: Number(row.sales_count || 0), createdAt: row.created_at, updatedAt: row.updated_at }, creator: { id: row.creator_id, username: row.username, displayName: row.display_name }, avgRating: Number(row.avg_rating || 0), reviewCount: Number(row.review_count || 0), saveCount: Number(row.save_count || 0) }));

    res.json({
      plan,
      version: version ?? null,
      access: { level: access, contentLocked: access !== "full" },
      reviews,
      ratingStats: normalizeRatingStats(ratingStats),
      social: await getMealPlanSocialStats(planId, (req.user as any)?.id),
      recommendations: {
        moreFromCreator: mapRec((recommendationResult as any).rows || []),
        similarMealPlans: mapRec((similarResult as any).rows || []),
        usersAlsoSaved: mapRec((alsoSavedResult as any).rows || []),
      },
    });
  } catch (error) {
    console.error("Error fetching meal plan details:", error);
    res.status(500).json({ message: "Failed to fetch meal plan details" });
  }
});

// Purchase meal plan
router.post("/meal-plans/:id/purchase", requireAuth, async (req: Request, res: Response) => {
  try {
    const planId = req.params.id;

    const [plan] = await db
      .select()
      .from(mealPlanBlueprints)
      .where(eq(mealPlanBlueprints.id, planId))
      .limit(1);

    if (!plan) {
      return res.status(404).json({ message: "Meal plan not found" });
    }

    if (plan.status !== "published") {
      // A plan the caller may not see at all (lib/meal-plan-access.ts "none") answers exactly as a missing id does; only its creator and
      // holders of an entitlement learn that it exists and is not for sale.
      const access = decideMealPlanAccess({ status: plan.status, creatorId: plan.creatorId, viewerId: req.user!.id,
        hasEntitlement: await viewerHoldsMealPlanEntitlement(req.user!.id, plan.id) });
      if (access === "none") return res.status(404).json({ message: "Meal plan not found" });
      return res.status(400).json({ message: "Meal plan is not available for purchase" });
    }

    if (plan.priceInCents === 0) {
      // INSERT .. SELECT rechecks the authoritative plan state and price in the
      // same statement that creates the entitlement. The partial unique index
      // makes simultaneous/replayed acquisitions converge on one row.
      await db.execute(sql`
        INSERT INTO meal_plan_purchases (
          user_id, blueprint_id, price_paid_cents, payment_status,
          acquisition_type, payment_method, transaction_id,
          payment_provider, provider_payment_id, provider_payment_status,
          payment_verified_at
        )
        SELECT ${req.user!.id}, b.id, 0, ${FREE_MEAL_PLAN_ACQUISITION_STATUS},
          'free', NULL, NULL, NULL, NULL, NULL, NULL
        FROM meal_plan_blueprints b
        WHERE b.id = ${planId} AND b.status = 'published' AND b.price_in_cents = 0
        ON CONFLICT DO NOTHING
      `);

      const [purchase] = await db
        .select()
        .from(mealPlanPurchases)
        .where(and(
          eq(mealPlanPurchases.userId, req.user!.id),
          eq(mealPlanPurchases.blueprintId, planId),
          eq(mealPlanPurchases.paymentStatus, FREE_MEAL_PLAN_ACQUISITION_STATUS),
          mealPlanEntitlementPredicate,
        ))
        .limit(1);

      if (!purchase) {
        return res.status(409).json({ ok: false, code: "FREE_ACQUISITION_CONFLICT", message: "The plan is no longer available for free acquisition." });
      }
      return res.json({ ok: true, purchase, acquired: true });
    }

    // This product has no provider-backed checkout or reconciliation flow. A
    // client-selected payment method is not payment evidence, so fail closed
    // before creating entitlement or financial/accounting state. Historical
    // rows are retained as legacy_unverified by the P2-01 migration.
    return res.status(503).json({
      ok: false,
      code: "MEAL_PLAN_CHECKOUT_UNAVAILABLE",
      message: "Meal plan checkout is unavailable until payment can be verified with the provider.",
    });
  } catch (error) {
    console.error("Error purchasing meal plan:", error);
    res.status(500).json({ message: "Failed to purchase meal plan" });
  }
});

// Get user's purchased meal plans
router.get("/my-purchases", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;

    const purchases = await db
      .select({
        purchase: mealPlanPurchases,
        blueprint: mealPlanBlueprints,
        creator: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
        },
      })
      .from(mealPlanPurchases)
      .innerJoin(mealPlanBlueprints, eq(mealPlanPurchases.blueprintId, mealPlanBlueprints.id))
      .innerJoin(users, eq(mealPlanBlueprints.creatorId, users.id))
      .where(and(eq(mealPlanPurchases.userId, userId), mealPlanEntitlementPredicate))
      .orderBy(desc(mealPlanPurchases.createdAt));

    res.json({ purchases });
  } catch (error) {
    console.error("Error fetching purchases:", error);
    res.status(500).json({ message: "Failed to fetch purchases" });
  }
});

// Add review
router.post("/meal-plans/:id/review", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const planId = req.params.id;
    const { rating, comment } = req.body;

    if (!rating || rating < 1 || rating > 5) {
      return res.status(400).json({ message: "Rating must be between 1 and 5" });
    }

    const [purchase] = await db
      .select()
      .from(mealPlanPurchases)
      .where(and(
        eq(mealPlanPurchases.userId, userId),
        eq(mealPlanPurchases.blueprintId, planId),
        mealPlanEntitlementPredicate,
      ))
      .limit(1);

    if (!purchase) {
      return res.status(403).json({ message: "You must purchase this meal plan before reviewing it" });
    }

    const [existingReview] = await db
      .select()
      .from(mealPlanReviews)
      .where(and(eq(mealPlanReviews.userId, userId), eq(mealPlanReviews.blueprintId, planId)))
      .limit(1);

    if (existingReview) {
      const [updated] = await db
        .update(mealPlanReviews)
        .set({ rating, comment: comment || null })
        .where(eq(mealPlanReviews.id, existingReview.id))
        .returning();

      return res.json({ review: updated });
    }

    const [review] = await db
      .insert(mealPlanReviews)
      .values({
        userId,
        blueprintId: planId,
        rating,
        comment: comment || null,
      })
      .returning();

    res.json({ review });
  } catch (error) {
    console.error("Error adding review:", error);
    res.status(500).json({ message: "Failed to add review" });
  }
});

// Update meal plan blueprint (draft only)
router.patch("/meal-plans/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const planId = req.params.id;

    const [existing] = await db
      .select()
      .from(mealPlanBlueprints)
      .where(and(eq(mealPlanBlueprints.id, planId), eq(mealPlanBlueprints.creatorId, userId)))
      .limit(1);

    if (!existing) return res.status(404).json({ message: "Meal plan not found" });
    if (existing.status === "published") {
      return res.status(400).json({ message: "Published plans cannot be edited. Unpublish first." });
    }

    const {
      title, description, priceInCents, duration, durationUnit,
      category, difficulty, servings, dietaryLabels, tags,
    } = req.body;

    const [updated] = await db
      .update(mealPlanBlueprints)
      .set({
        ...(title !== undefined && { title: title.trim() }),
        ...(description !== undefined && { description: description || null }),
        ...(priceInCents !== undefined && { priceInCents }),
        ...(duration !== undefined && { duration }),
        ...(durationUnit !== undefined && { durationUnit }),
        ...(category !== undefined && { category }),
        ...(difficulty !== undefined && { difficulty }),
        ...(servings !== undefined && { servings }),
        ...(dietaryLabels !== undefined && { dietaryLabels }),
        ...(tags !== undefined && { tags }),
      })
      .where(eq(mealPlanBlueprints.id, planId))
      .returning();

    res.json({ blueprint: updated });
  } catch (error) {
    console.error("Error updating meal plan:", error);
    res.status(500).json({ message: "Failed to update meal plan" });
  }
});

// Delete meal plan blueprint (draft only, no purchases)
router.delete("/meal-plans/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const planId = req.params.id;

    const [existing] = await db
      .select()
      .from(mealPlanBlueprints)
      .where(and(eq(mealPlanBlueprints.id, planId), eq(mealPlanBlueprints.creatorId, userId)))
      .limit(1);

    if (!existing) return res.status(404).json({ message: "Meal plan not found" });
    if (existing.status === "published") {
      return res.status(400).json({ message: "Published plans cannot be deleted." });
    }

    const [hasPurchase] = await db
      .select()
      .from(mealPlanPurchases)
      .where(eq(mealPlanPurchases.blueprintId, planId))
      .limit(1);

    if (hasPurchase) {
      return res.status(400).json({ message: "Plans with purchases cannot be deleted." });
    }

    await db.delete(blueprintVersions).where(eq(blueprintVersions.blueprintId, planId));
    await db.delete(mealPlanBlueprints).where(eq(mealPlanBlueprints.id, planId));

    res.json({ ok: true });
  } catch (error) {
    console.error("Error deleting meal plan:", error);
    res.status(500).json({ message: "Failed to delete meal plan" });
  }
});

// Get creator analytics
router.get("/analytics", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const weekStart = sql`date_trunc('week', NOW())`;

    await ensureMealPlannerEventsSchema();
    // The totals below read meal_plan_week_shares and shared_week_saves, both created at runtime by meal-social's initializer. Best
    // effort: on a fresh database it creates them; if it fails while the tables already exist, the reads below still work, so its
    // failure must not become this route's (Codex, #1602). If the tables are missing AND it failed, the reads fail as they always did.
    await ensureMealSocialSchema().catch(() => undefined);

    const [totalsResult, trendsResult, topPlansResult, topSharedWeeksResult, daily, salesTopPlans, eventTotalsResult, mostViewedPlanResult, mostCopiedWeekResult, highestConvertingPlanResult] = await Promise.all([
      db.execute(sql`
        SELECT
          COALESCE(u.followers_count, 0)::int AS total_followers,
          (SELECT COUNT(*)::int FROM meal_plan_saves s INNER JOIN meal_plan_blueprints b ON b.id = s.blueprint_id WHERE b.creator_id = ${userId}) AS total_plan_saves,
          (SELECT COUNT(*)::int FROM shared_week_saves s INNER JOIN meal_plan_week_shares sh ON sh.public_share_token = s.public_share_token WHERE sh.user_id = ${userId} AND sh.visibility = 'public') AS total_shared_week_saves,
          (SELECT COUNT(*)::int FROM meal_plan_purchases p INNER JOIN meal_plan_blueprints b ON b.id = p.blueprint_id WHERE b.creator_id = ${userId} AND p.payment_status = 'verified_paid') AS total_marketplace_purchases,
          (SELECT COALESCE(SUM(price_paid_cents), 0)::int FROM meal_plan_purchases p INNER JOIN meal_plan_blueprints b ON b.id = p.blueprint_id WHERE b.creator_id = ${userId} AND p.payment_status = 'verified_paid') AS total_revenue_cents,
          (SELECT COUNT(*)::int FROM meal_plan_blueprints b WHERE b.creator_id = ${userId} AND b.status = 'published') AS plans_published,
          (SELECT COUNT(*)::int FROM meal_plan_week_shares sh WHERE sh.user_id = ${userId} AND sh.visibility = 'public' AND sh.public_share_token IS NOT NULL) AS shared_weeks_published
        FROM users u
        WHERE u.id = ${userId}
        LIMIT 1
      `),
      db.execute(sql`
        SELECT
          (SELECT COUNT(*)::int FROM follows f WHERE f.following_id = ${userId} AND f.created_at >= ${weekStart}) AS followers_this_week,
          (SELECT COUNT(*)::int FROM meal_plan_saves s INNER JOIN meal_plan_blueprints b ON b.id = s.blueprint_id WHERE b.creator_id = ${userId} AND s.created_at >= ${weekStart}) AS plan_saves_this_week,
          (SELECT COUNT(*)::int FROM shared_week_saves s INNER JOIN meal_plan_week_shares sh ON sh.public_share_token = s.public_share_token WHERE sh.user_id = ${userId} AND sh.visibility = 'public' AND s.created_at >= ${weekStart}) AS shared_week_saves_this_week,
          (SELECT COUNT(*)::int FROM meal_plan_purchases p INNER JOIN meal_plan_blueprints b ON b.id = p.blueprint_id WHERE b.creator_id = ${userId} AND p.payment_status = 'verified_paid' AND p.created_at >= ${weekStart}) AS purchases_this_week
      `),
      db.execute(sql`
        SELECT b.id, b.title, b.sales_count,
          COUNT(DISTINCT s.id)::int AS save_count,
          COUNT(DISTINCT l.id)::int AS like_count,
          COUNT(DISTINCT r.id)::int AS review_count,
          COUNT(DISTINCT p.id)::int AS purchase_count
        FROM meal_plan_blueprints b
        LEFT JOIN meal_plan_saves s ON s.blueprint_id = b.id
        LEFT JOIN meal_plan_likes l ON l.blueprint_id = b.id
        LEFT JOIN meal_plan_reviews r ON r.blueprint_id = b.id
          AND ${mealPlanReviewEntitlementPredicate(sql.raw("r.user_id"), sql.raw("r.blueprint_id"))}
        LEFT JOIN meal_plan_purchases p ON p.blueprint_id = b.id AND p.payment_status = 'verified_paid'
        WHERE b.creator_id = ${userId} AND b.status = 'published'
        GROUP BY b.id, b.title, b.sales_count
        ORDER BY save_count DESC, purchase_count DESC, b.created_at DESC
        LIMIT 5
      `),
      db.execute(sql`
        SELECT sh.public_share_token, sh.week_anchor, sh.updated_at,
          COUNT(DISTINCT s.id)::int AS save_count,
          COUNT(DISTINCT l.id)::int AS like_count,
          COUNT(DISTINCT c.id)::int AS comment_count,
          COUNT(DISTINCT e.id)::int AS copy_count
        FROM meal_plan_week_shares sh
        LEFT JOIN shared_week_saves s ON s.public_share_token = sh.public_share_token
        LEFT JOIN shared_week_likes l ON l.public_share_token = sh.public_share_token
        LEFT JOIN shared_week_comments c ON c.public_share_token = sh.public_share_token AND c.deleted_at IS NULL
        LEFT JOIN meal_planner_analytics_events e ON e.shared_week_token = sh.public_share_token AND e.event_type = 'shared_week_copy'
        WHERE sh.user_id = ${userId} AND sh.visibility = 'public' AND sh.public_share_token IS NOT NULL
        GROUP BY sh.public_share_token, sh.week_anchor, sh.updated_at
        ORDER BY copy_count DESC, save_count DESC, like_count DESC, sh.updated_at DESC
        LIMIT 5
      `),
      db.select().from(creatorAnalytics).where(eq(creatorAnalytics.creatorId, userId)).orderBy(desc(creatorAnalytics.date)).limit(30),
      db.select({ blueprint: mealPlanBlueprints, totalRevenue: sql`${mealPlanBlueprints.salesCount} * ${mealPlanBlueprints.priceInCents}` }).from(mealPlanBlueprints).where(eq(mealPlanBlueprints.creatorId, userId)).orderBy(desc(mealPlanBlueprints.salesCount)).limit(10),
      db.execute(sql`SELECT
        COUNT(*) FILTER (WHERE event_type = 'storefront_view')::int AS storefront_views,
        COUNT(*) FILTER (WHERE event_type = 'plan_view')::int AS plan_views,
        COUNT(*) FILTER (WHERE event_type = 'shared_week_copy')::int AS week_copies,
        COUNT(*) FILTER (WHERE event_type = 'shared_week_copy' AND created_at >= ${weekStart})::int AS week_copies_this_week
        FROM meal_planner_analytics_events WHERE creator_id = ${userId}`),
      db.execute(sql`SELECT e.meal_plan_id AS id, b.title, COUNT(*)::int AS view_count FROM meal_planner_analytics_events e INNER JOIN meal_plan_blueprints b ON b.id = e.meal_plan_id WHERE e.creator_id = ${userId} AND e.event_type = 'plan_view' GROUP BY e.meal_plan_id, b.title ORDER BY view_count DESC LIMIT 1`),
      db.execute(sql`SELECT e.shared_week_token AS token, sh.week_anchor, COUNT(*)::int AS copy_count FROM meal_planner_analytics_events e LEFT JOIN meal_plan_week_shares sh ON sh.public_share_token = e.shared_week_token WHERE e.creator_id = ${userId} AND e.event_type = 'shared_week_copy' GROUP BY e.shared_week_token, sh.week_anchor ORDER BY copy_count DESC LIMIT 1`),
      db.execute(sql`SELECT b.id, b.title, COUNT(e.id)::int AS view_count, COUNT(DISTINCT p.id)::int AS purchase_count FROM meal_plan_blueprints b LEFT JOIN meal_planner_analytics_events e ON e.meal_plan_id = b.id AND e.event_type = 'plan_view' LEFT JOIN meal_plan_purchases p ON p.blueprint_id = b.id AND p.payment_status = 'verified_paid' WHERE b.creator_id = ${userId} GROUP BY b.id, b.title HAVING COUNT(e.id) > 0 ORDER BY (COUNT(DISTINCT p.id)::float / NULLIF(COUNT(e.id), 0)) DESC, purchase_count DESC LIMIT 1`),
    ]);

    const totalsRow = (totalsResult as any).rows?.[0] || {};
    const trendRow = (trendsResult as any).rows?.[0] || {};
    const totalFollowers = Number(totalsRow.total_followers || 0);
    const totalPlanSaves = Number(totalsRow.total_plan_saves || 0);
    const totalSharedWeekSaves = Number(totalsRow.total_shared_week_saves || 0);
    const totalMarketplacePurchases = Number(totalsRow.total_marketplace_purchases || 0);
    const sharedWeekSavesThisWeek = Number(trendRow.shared_week_saves_this_week || 0);
    const eventTotals = (eventTotalsResult as any).rows?.[0] || {};
    const storefrontViews = Number(eventTotals.storefront_views || 0);
    const planViews = Number(eventTotals.plan_views || 0);
    const totalWeekCopies = Number(eventTotals.week_copies || 0);
    const badges = [
      totalFollowers >= 10 && { label: "Community Favorite", description: "10+ followers" },
      totalPlanSaves >= 10 && { label: "Top Saved Creator", description: "10+ marketplace plan saves" },
      Number(trendRow.followers_this_week || 0) >= 3 && { label: "Fast Growing Creator", description: "3+ new followers this week" },
      (Number(trendRow.followers_this_week || 0) + Number(trendRow.plan_saves_this_week || 0) + sharedWeekSavesThisWeek) >= 5 && { label: "Rising Creator", description: "5+ audience actions this week" },
    ].filter(Boolean);

    res.json({
      totals: {
        totalSales: totalMarketplacePurchases,
        totalRevenue: String(Number(totalsRow.total_revenue_cents || 0) / 100),
        totalFollowers,
        totalPlanSaves,
        totalSharedWeekSaves,
        totalWeekCopies,
        totalMarketplacePurchases,
        totalProfileViews: storefrontViews,
        totalPlanViews: planViews,
        plansPublished: Number(totalsRow.plans_published || 0),
        sharedWeeksPublished: Number(totalsRow.shared_weeks_published || 0),
      },
      weekly: {
        followersThisWeek: Number(trendRow.followers_this_week || 0),
        planSavesThisWeek: Number(trendRow.plan_saves_this_week || 0),
        sharedWeekSavesThisWeek,
        copiesThisWeek: Number(eventTotals.week_copies_this_week || 0),
        purchasesThisWeek: Number(trendRow.purchases_this_week || 0),
      },
      unavailableMetrics: {},
      topContent: {
        mostSavedPlans: ((topPlansResult as any).rows || []).map((row: any) => ({ id: row.id, title: row.title, saveCount: Number(row.save_count || 0), purchaseCount: Number(row.purchase_count || 0), likeCount: Number(row.like_count || 0), reviewCount: Number(row.review_count || 0) })),
        mostSavedSharedWeeks: ((topSharedWeeksResult as any).rows || []).map((row: any) => ({ token: row.public_share_token, weekAnchor: row.week_anchor, updatedAt: row.updated_at, saveCount: Number(row.save_count || 0), likeCount: Number(row.like_count || 0), commentCount: Number(row.comment_count || 0), copyCount: Number(row.copy_count || 0) })),
        mostViewedPlan: (mostViewedPlanResult as any).rows?.[0] || null,
        mostCopiedSharedWeek: (mostCopiedWeekResult as any).rows?.[0] || null,
        highestConvertingPlan: (highestConvertingPlanResult as any).rows?.[0] || null,
      },
      badges,
      daily,
      topPlans: salesTopPlans,
    });
  } catch (error) {
    console.error("Error fetching analytics:", error);
    res.status(500).json({ message: "Failed to fetch analytics" });
  }
});

export default router;
