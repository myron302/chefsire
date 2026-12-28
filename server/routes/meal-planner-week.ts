import express, { type Request, type Response } from "express";
import { hasNutritionPremium } from "../lib/nutrition-entitlement";
import { randomUUID } from "crypto";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  groceryListItems,
  mealFavorites,
  mealPlanEntries,
  mealPlans,
  mealStreaks,
  recipes,
  users,
} from "../../shared/schema.js";
import { optionalAuth, requireAuth } from "../middleware";
import { ensureMealPlannerWeekSchema, mealPlannerWeekSchemaInit } from "./meal-planner-week/schema.js";
import { initGuard } from "../lib/retryable-init.js";
import { normalizeR2PublicBase, renderableImageSrc } from "../../shared/image-source-policy.js";
import { normalizeMediaUrl } from "../../shared/media-url.js";
import { ensureMealSocialSchema, getSharedWeekSocialStats } from "./meal-social.js";
import { recordMealPlannerEvent } from "./meal-planner-events.js";
import { classifyLocalRecipeRefs, filterVisibleRecipeIds, recipeVisibleToViewer, redactUnavailableRecipes } from "../lib/recipe-visibility.js";
import {
  addDays,
  endOfDay,
  fmtISODate,
  mapEntriesToWeeklyMeals,
  pickRecipeFromPool,
  startOfDay,
  startOfWeekMonday,
  parseCalendarDate,
  toNonNegativeRoundedInt,
  type MealType,
} from "./meal-planner-week/utils.js";

const router = express.Router();
const MEAL_SHARE_VISIBILITY = ["private", "friends", "public"] as const;
const SHARED_WEEK_TOKEN_PATTERN = /^[a-zA-Z0-9_-]{8,80}$/;
const PUBLIC_SHARED_WEEKS_LIMIT_DEFAULT = 20;
const PUBLIC_SHARED_WEEKS_LIMIT_MAX = 50;
type PublicSharedReadinessFilter = PublicWeekSummary["readinessStatus"] | "all";
type PublicSharedCoverageFilter = "all" | "low" | "medium" | "high";
type PublicSharedSort = "newest" | "readiness" | "coverage" | "trending" | "most-liked" | "most-saved" | "most-commented" | "followed-creators";
type SharedWeekCopyMode = "replace" | "append" | "skip-duplicates";

function parsePublicSharedReadinessFilter(raw: unknown): PublicSharedReadinessFilter {
  const value = String(raw || "all").trim();
  if (value === "not-started" || value === "in-progress" || value === "week-ready") {
    return value;
  }
  return "all";
}

function parsePublicSharedCoverageFilter(raw: unknown): PublicSharedCoverageFilter {
  const value = String(raw || "all").trim();
  if (value === "low" || value === "medium" || value === "high") return value;
  return "all";
}

function parsePublicSharedSort(raw: unknown): PublicSharedSort {
  const value = String(raw || "newest").trim();
  if (["readiness", "coverage", "trending", "most-liked", "most-saved", "most-commented", "followed-creators"].includes(value)) return value as PublicSharedSort;
  return "newest";
}

function isCoverageMatch(coveragePct: number, filter: PublicSharedCoverageFilter): boolean {
  if (filter === "all") return true;
  if (filter === "low") return coveragePct < 40;
  if (filter === "medium") return coveragePct >= 40 && coveragePct < 70;
  return coveragePct >= 70;
}


function sharedWeekRecentnessBoost(sharedAt: string | null): number {
  const sharedMs = new Date(String(sharedAt || 0)).getTime();
  if (!Number.isFinite(sharedMs) || sharedMs <= 0) return 0;
  const ageDays = Math.max(0, (Date.now() - sharedMs) / 86400000);
  return Math.max(0, Math.round(30 - Math.min(ageDays, 30)));
}

function sharedWeekTrendingScore(item: any): number {
  const social = item.social || {};
  return Number(social.likeCount || 0) * 3 + Number(social.saveCount || 0) * 4 + Number(social.commentCount || 0) * 2 + sharedWeekRecentnessBoost(item.sharedAt);
}

async function isViewerFollowingCreator(viewerId: string, creatorId: string): Promise<boolean> {
  if (!viewerId || !creatorId || viewerId === creatorId) return false;
  const result = await db.execute(sql`SELECT 1 FROM follows WHERE follower_id = ${viewerId} AND following_id = ${creatorId} LIMIT 1`);
  return Boolean((result as any).rows?.[0]);
}

function readinessSortScore(status: PublicWeekSummary["readinessStatus"]): number {
  if (status === "week-ready") return 3;
  if (status === "in-progress") return 2;
  return 1;
}

function parseSharedWeekCopyMode(raw: unknown): SharedWeekCopyMode {
  const value = String(raw || "").trim();
  if (value === "append" || value === "skip-duplicates") return value;
  return "replace";
}

function buildCopyEntrySignature(entry: {
  date: Date | string;
  mealType: string;
  recipeId?: string | null;
  customName?: string | null;
  customCalories?: number | null;
  customProtein?: number | null;
  customCarbs?: number | null;
  customFat?: number | null;
}) {
  const dateIso = fmtISODate(startOfDay(parseCalendarDate(entry.date)));
  const recipeSig = entry.recipeId ? `recipe:${entry.recipeId}` : "recipe:none";
  const customName = String(entry.customName || "").trim().toLowerCase();
  const customSig = customName
    ? `custom:${customName}:${Number(entry.customCalories || 0)}:${Number(entry.customProtein || 0)}:${Number(entry.customCarbs || 0)}:${Number(entry.customFat || 0)}`
    : "custom:none";
  return `${dateIso}|${entry.mealType}|${recipeSig}|${customSig}`;
}

type SharedWeekSourceEntry = {
  date: Date | string;
  mealType: string;
  servings: number | null;
  recipeId: string | null;
  customName: string | null;
  customCalories: number | null;
  customProtein: number | null;
  customCarbs: number | null;
  customFat: number | null;
  source: string | null;
};

/**
 * Sharing a week grants no recipe access. Entries whose local recipe the RECEIVING user cannot see are left out of a copy
 * (their private title and nutrition never reach the receiver's plan); everything else, including entries that merely carry
 * external-provider metadata, is kept.
 */
async function splitCopyableEntries<T extends { recipeId?: string | null }>(entries: T[], receiverId: string) {
  const refs = entries.map((entry) => entry.recipeId).filter(Boolean) as string[];
  if (!refs.length) return { allowed: entries, omittedCount: 0 };
  const visible = await filterVisibleRecipeIds(refs, receiverId);
  const allowed = entries.filter((entry) => !entry.recipeId || visible.has(entry.recipeId));
  return { allowed, omittedCount: entries.length - allowed.length };
}

type CopyImpactAffectedSlot = {
  day: string;
  mealType: string;
  label: string;
  addCount: number;
  skipDuplicateCount: number;
  replaceCount: number;
  existingCount: number;
  incomingCount: number;
  summary: string;
};

function createImpactSlotTracker() {
  const slotMap = new Map<string, Omit<CopyImpactAffectedSlot, "summary">>();
  const getOrCreateSlot = (entry: { date: Date | string; mealType: string }) => {
    const dateIso = fmtISODate(startOfDay(parseCalendarDate(entry.date)));
    const mealType = String(entry.mealType || "").trim().toLowerCase();
    const key = `${dateIso}|${mealType}`;
    const existing = slotMap.get(key);
    if (existing) return existing;
    const labelParts = formatImpactSlotLabel(entry.date, entry.mealType);
    const next: Omit<CopyImpactAffectedSlot, "summary"> = {
      day: labelParts.day,
      mealType: labelParts.mealType,
      label: labelParts.label,
      addCount: 0,
      skipDuplicateCount: 0,
      replaceCount: 0,
      existingCount: 0,
      incomingCount: 0,
    };
    slotMap.set(key, next);
    return next;
  };

  return {
    slotMap,
    getOrCreateSlot,
  };
}

function finalizeAffectedSlots(slotMap: Map<string, Omit<CopyImpactAffectedSlot, "summary">>) {
  return Array.from(slotMap.values())
    .filter((slot) => slot.addCount > 0 || slot.skipDuplicateCount > 0 || slot.replaceCount > 0)
    .sort((a, b) => {
      if (b.replaceCount !== a.replaceCount) return b.replaceCount - a.replaceCount;
      if (b.skipDuplicateCount !== a.skipDuplicateCount) return b.skipDuplicateCount - a.skipDuplicateCount;
      return b.addCount - a.addCount;
    })
    .map((slot) => ({
      ...slot,
      summary: buildSlotImpactSummary(slot),
    }));
}

function formatImpactSlotLabel(date: Date | string, mealTypeRaw: string) {
  const dateValue = startOfDay(new Date(date));
  const day = dateValue.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  const mealType = String(mealTypeRaw || "meal").trim().toLowerCase();
  const prettyMealType = mealType ? `${mealType.charAt(0).toUpperCase()}${mealType.slice(1)}` : "Meal";
  return {
    day,
    mealType,
    label: `${day} ${prettyMealType}`,
  };
}

function buildSlotImpactSummary(slot: Omit<CopyImpactAffectedSlot, "summary">): string {
  if (slot.replaceCount > 0) return `replace ${slot.replaceCount}`;
  const parts: string[] = [];
  if (slot.addCount > 0) parts.push(`add ${slot.addCount}`);
  if (slot.skipDuplicateCount > 0) parts.push(`skip ${slot.skipDuplicateCount} duplicate${slot.skipDuplicateCount === 1 ? "" : "s"}`);
  return parts.length ? parts.join(", ") : "no change";
}

function mapSharedEntriesToTargetWeek(args: {
  sourceEntries: SharedWeekSourceEntry[];
  sourceWeekStart: Date;
  targetWeekStart: Date;
  targetPlanId?: string | null;
}) {
  const { sourceEntries, sourceWeekStart, targetWeekStart, targetPlanId = null } = args;
  return sourceEntries.map((entry) => {
    // The copy's day offset is a difference between calendar days, so the source date has to be
    // read as one: `new Date(entry.date)` would shift it a day west of UTC and land the copied
    // meal on the wrong weekday.
    const sourceDate = startOfDay(parseCalendarDate(entry.date));
    const dayOffset = Math.max(
      0,
      Math.min(6, Math.round((sourceDate.getTime() - startOfDay(sourceWeekStart).getTime()) / (1000 * 60 * 60 * 24)))
    );
    return {
      mealPlanId: targetPlanId || "",
      recipeId: entry.recipeId || null,
      date: startOfDay(addDays(targetWeekStart, dayOffset)),
      mealType: entry.mealType,
      servings: Number(entry.servings || 1),
      customName: entry.customName || null,
      customCalories: entry.customCalories ?? null,
      customProtein: entry.customProtein ?? null,
      customCarbs: entry.customCarbs ?? null,
      customFat: entry.customFat ?? null,
      source: entry.source || "shared-copy",
    };
  });
}

// Mounted at /meal-planner, so this only guards that prefix. A failed attempt is retried after a bounded backoff (it is not cached
// for the life of the process) and the response never carries driver detail.
router.use(initGuard(mealPlannerWeekSchemaInit, {
  message: "Meal planner schema is not ready",
  code: "meal_planner_week_unavailable",
}));

export async function buildRecipePool(args: {
  mealType: MealType;
  maxCookTime?: number | null;
  targetCalories?: number | null;
  excludeRecipeIds: Set<string>;
  viewerId?: string | null;
}) {
  const { mealType, maxCookTime, targetCalories, excludeRecipeIds, viewerId } = args;

  // Broad query + refine in JS
  const rows = await db
    .select()
    .from(recipes)
    .where(
      and(
        recipeVisibleToViewer(sql`${recipes.id}`, viewerId),
        mealType ? eq(recipes.mealType, mealType) : sql`TRUE`,
        maxCookTime ? lte(recipes.cookTime, maxCookTime) : sql`TRUE`,
        targetCalories
          ? and(
              gte(recipes.calories, Math.max(0, targetCalories - 200)),
              lte(recipes.calories, targetCalories + 200)
            )
          : sql`TRUE`
      )
    )
    .orderBy(desc(recipes.averageRating))
    .limit(150);

  return rows.filter((r) => !excludeRecipeIds.has(r.id));
}

type PublicWeekSummary = {
  weekAnchor: string;
  weekStart: string;
  weekEnd: string;
  plannedSlots: number;
  totalSlots: number;
  plannedCoveragePct: number;
  readinessStatus: "not-started" | "in-progress" | "week-ready";
  groceryTotalItems: number;
  groceryPurchasedItems: number;
  groceryCompletionPct: number;
  plannedMealsCount: number;
  totalCalories: number;
  totalProtein: number;
  avgCaloriesPerPlannedDay: number;
  avgProteinPerPlannedDay: number;
};

async function buildPublicWeekSummary(userId: string, weekAnchorRaw: Date | string, viewerId?: string | null): Promise<PublicWeekSummary> {
  const weekStart = startOfWeekMonday(parseCalendarDate(weekAnchorRaw));
  const weekEnd = endOfDay(addDays(weekStart, 6));

  const [plan] = await db
    .select()
    .from(mealPlans)
    .where(
      and(
        eq(mealPlans.userId, userId),
        lte(mealPlans.startDate, weekEnd),
        gte(mealPlans.endDate, weekStart),
        eq(mealPlans.isTemplate, false)
      )
    )
    .orderBy(desc(mealPlans.createdAt))
    .limit(1);

  let entries: any[] = [];
  let groceryItems: Array<{ purchased: boolean | null }> = [];

  if (plan) {
    entries = await db
      .select({
        id: mealPlanEntries.id,
        recipeId: mealPlanEntries.recipeId,
        date: mealPlanEntries.date,
        mealType: mealPlanEntries.mealType,
        servings: mealPlanEntries.servings,
        customName: mealPlanEntries.customName,
        customCalories: mealPlanEntries.customCalories,
        customProtein: mealPlanEntries.customProtein,
        customCarbs: mealPlanEntries.customCarbs,
        customFat: mealPlanEntries.customFat,
        mealItems: mealPlanEntries.mealItems,
        source: mealPlanEntries.source,
        recipe: recipes,
      })
      .from(mealPlanEntries)
      .leftJoin(recipes, eq(mealPlanEntries.recipeId, recipes.id))
      .where(eq(mealPlanEntries.mealPlanId, plan.id))
      .orderBy(mealPlanEntries.date);
    // Totals must not carry a recipe's nutrition for a reader who cannot see that recipe.
    entries = await redactUnavailableRecipes(entries, viewerId);

    groceryItems = await db
      .select({ purchased: groceryListItems.purchased })
      .from(groceryListItems)
      .where(and(eq(groceryListItems.userId, userId), eq(groceryListItems.mealPlanId, plan.id)));
  }

  const plannedSlots = entries.length;
  const totalSlots = 28; // 7 days x 4 meal types
  const plannedCoveragePct = Math.round((plannedSlots / Math.max(1, totalSlots)) * 100);
  const readinessStatus: PublicWeekSummary["readinessStatus"] =
    plannedSlots > 0 ? (plannedCoveragePct >= 70 ? "week-ready" : "in-progress") : "not-started";

  const groceryTotalItems = groceryItems.length;
  const groceryPurchasedItems = groceryItems.filter((item) => Boolean(item.purchased)).length;
  const groceryCompletionPct = groceryTotalItems > 0
    ? Math.round((groceryPurchasedItems / groceryTotalItems) * 100)
    : 0;

  const totalCalories = entries.reduce(
    (sum, entry) => sum + Number(entry?.recipe?.calories || entry?.customCalories || 0),
    0
  );
  const totalProtein = entries.reduce(
    (sum, entry) => sum + Number(entry?.recipe?.protein || entry?.customProtein || 0),
    0
  );
  const activePlannedDays = new Set(entries.map((entry) => fmtISODate(parseCalendarDate(entry.date)))).size;

  return {
    weekAnchor: fmtISODate(weekStart),
    weekStart: fmtISODate(weekStart),
    weekEnd: fmtISODate(weekEnd),
    plannedSlots,
    totalSlots,
    plannedCoveragePct,
    readinessStatus,
    groceryTotalItems,
    groceryPurchasedItems,
    groceryCompletionPct,
    plannedMealsCount: plannedSlots,
    totalCalories,
    totalProtein,
    avgCaloriesPerPlannedDay: activePlannedDays > 0 ? Math.round(totalCalories / activePlannedDays) : 0,
    avgProteinPerPlannedDay: activePlannedDays > 0 ? Math.round(totalProtein / activePlannedDays) : 0,
  };
}

// ============================================================
// GET /api/meal-planner/settings
// ============================================================
router.get("/settings", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);

    if (!u) return res.status(404).json({ message: "User not found" });

    res.json({
      premium: await hasNutritionPremium(u.id),
      settings: {
        dailyCalorieGoal: u.dailyCalorieGoal || 2000,
        macroGoals: (u.macroGoals as any) || { protein: 150, carbs: 200, fat: 65 },
        dietaryRestrictions: (u.dietaryRestrictions as any) || [],
      },
    });
  } catch (error) {
    console.error("Error fetching meal planner settings:", error);
    res.status(500).json({ message: "Failed to load settings" });
  }
});

router.post("/settings", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const dailyCalorieGoal = Number(req.body?.dailyCalorieGoal || 2000);
    const macroGoals = req.body?.macroGoals || { protein: 150, carbs: 200, fat: 65 };

    const [updated] = await db
      .update(users)
      .set({
        dailyCalorieGoal,
        macroGoals,
      })
      .where(eq(users.id, userId))
      .returning();

    res.json({ settings: { dailyCalorieGoal: updated.dailyCalorieGoal, macroGoals: updated.macroGoals } });
  } catch (error) {
    console.error("Error saving meal planner settings:", error);
    res.status(500).json({ message: "Failed to save settings" });
  }
});

// ============================================================
// GET /api/meal-planner/week?date=YYYY-MM-DD
// ============================================================
router.get("/week", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const rawDate = String(req.query.date || "");
    const parsed = rawDate ? new Date(rawDate) : new Date();
    if (isNaN(parsed.getTime())) {
      return res.status(400).json({ message: "Invalid date" });
    }

    const weekStart = startOfWeekMonday(parsed);
    const weekEnd = endOfDay(addDays(weekStart, 6));

    const [plan] = await db
      .select()
      .from(mealPlans)
      .where(
        and(
          eq(mealPlans.userId, userId),
          lte(mealPlans.startDate, weekEnd),
          gte(mealPlans.endDate, weekStart),
          eq(mealPlans.isTemplate, false)
        )
      )
      .orderBy(desc(mealPlans.createdAt))
      .limit(1);

    if (!plan) {
      return res.json({
        weekStart: fmtISODate(weekStart),
        weekEnd: fmtISODate(weekEnd),
        plan: null,
        entries: [],
        weeklyMeals: {},
      });
    }

    const entries = await db
      .select({
        id: mealPlanEntries.id,
        mealPlanId: mealPlanEntries.mealPlanId,
        recipeId: mealPlanEntries.recipeId,
        date: mealPlanEntries.date,
        mealType: mealPlanEntries.mealType,
        servings: mealPlanEntries.servings,
        customName: mealPlanEntries.customName,
        customCalories: mealPlanEntries.customCalories,
        customProtein: mealPlanEntries.customProtein,
        customCarbs: mealPlanEntries.customCarbs,
        customFat: mealPlanEntries.customFat,
        mealItems: mealPlanEntries.mealItems,
        source: mealPlanEntries.source,
        recipe: recipes,
      })
      .from(mealPlanEntries)
      .leftJoin(recipes, eq(mealPlanEntries.recipeId, recipes.id))
      .where(eq(mealPlanEntries.mealPlanId, plan.id))
      .orderBy(mealPlanEntries.date);

    // Recipe access is re-evaluated on every read: a saved entry never keeps a private recipe readable after the owner loses access.
    const readableEntries = await redactUnavailableRecipes(entries, userId);

    res.json({
      weekStart: fmtISODate(weekStart),
      weekEnd: fmtISODate(weekEnd),
      plan,
      entries: readableEntries,
      weeklyMeals: mapEntriesToWeeklyMeals(readableEntries),
    });
  } catch (error) {
    console.error("Error fetching week plan:", error);
    res.status(500).json({ message: "Failed to load week plan" });
  }
});

// ============================================================
// GET /api/meal-planner/week/share-metadata?date=YYYY-MM-DD
// Lightweight persistence layer for weekly sharing foundation.
// ============================================================
router.get("/week/share-metadata", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const rawDate = String(req.query.date || "");
    const parsed = rawDate ? new Date(rawDate) : new Date();
    if (isNaN(parsed.getTime())) {
      return res.status(400).json({ message: "Invalid date" });
    }

    const weekAnchor = fmtISODate(startOfWeekMonday(parsed));
    const result = await db.execute(sql`
      SELECT visibility, summary_fingerprint, public_share_token, updated_at
      FROM meal_plan_week_shares
      WHERE user_id = ${userId} AND week_anchor = ${weekAnchor}::date
      LIMIT 1
    `);
    const row = (result as any).rows?.[0];

    res.json({
      weekAnchor,
      visibility: row?.visibility || "private",
      summaryFingerprint: row?.summary_fingerprint || null,
      publicShareToken: row?.public_share_token || null,
      updatedAt: row?.updated_at || null,
    });
  } catch (error) {
    console.error("Error loading weekly share metadata:", error);
    res.status(500).json({ message: "Failed to load weekly share metadata" });
  }
});

// ============================================================
// POST /api/meal-planner/week/share-metadata
// Persist visibility + summary fingerprint, and generate token for public links.
// ============================================================
router.post("/week/share-metadata", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const rawDate = String(req.body?.date || "");
    const parsed = rawDate ? new Date(rawDate) : new Date();
    if (isNaN(parsed.getTime())) {
      return res.status(400).json({ message: "Invalid date" });
    }

    const visibility = String(req.body?.visibility || "private").toLowerCase();
    if (!MEAL_SHARE_VISIBILITY.includes(visibility as (typeof MEAL_SHARE_VISIBILITY)[number])) {
      return res.status(400).json({ message: "Invalid visibility value" });
    }

    const summaryFingerprintRaw = String(req.body?.summaryFingerprint || "").trim();
    const summaryFingerprint = summaryFingerprintRaw ? summaryFingerprintRaw.slice(0, 200) : null;
    const weekAnchor = fmtISODate(startOfWeekMonday(parsed));

    const existingResult = await db.execute(sql`
      SELECT public_share_token
      FROM meal_plan_week_shares
      WHERE user_id = ${userId} AND week_anchor = ${weekAnchor}::date
      LIMIT 1
    `);
    const existing = (existingResult as any).rows?.[0];
    const token: string | null =
      visibility === "public"
        ? existing?.public_share_token || `mws_${randomUUID().replace(/-/g, "").slice(0, 20)}`
        : existing?.public_share_token || null;

    await db.execute(sql`
      INSERT INTO meal_plan_week_shares (
        user_id,
        week_anchor,
        visibility,
        summary_fingerprint,
        public_share_token,
        created_at,
        updated_at
      ) VALUES (
        ${userId},
        ${weekAnchor}::date,
        ${visibility},
        ${summaryFingerprint},
        ${token},
        NOW(),
        NOW()
      )
      ON CONFLICT (user_id, week_anchor)
      DO UPDATE SET
        visibility = EXCLUDED.visibility,
        summary_fingerprint = EXCLUDED.summary_fingerprint,
        public_share_token = EXCLUDED.public_share_token,
        updated_at = NOW()
    `);

    res.json({
      ok: true,
      weekAnchor,
      visibility,
      summaryFingerprint,
      publicShareToken: token,
    });
  } catch (error) {
    console.error("Error saving weekly share metadata:", error);
    res.status(500).json({ message: "Failed to save weekly share metadata" });
  }
});

// ============================================================
// GET /api/meal-planner/week/shared
// Public browse surface: recent public shared weeks.
// ============================================================
router.get("/week/shared", optionalAuth, async (req: Request, res: Response) => {
  try {
    await ensureMealSocialSchema();
    const viewerId = (req.user as any)?.id || null;
    const parsedLimit = Number(req.query.limit ?? PUBLIC_SHARED_WEEKS_LIMIT_DEFAULT);
    const limit = Math.max(1, Math.min(PUBLIC_SHARED_WEEKS_LIMIT_MAX, Number.isFinite(parsedLimit) ? parsedLimit : PUBLIC_SHARED_WEEKS_LIMIT_DEFAULT));
    const readinessFilter = parsePublicSharedReadinessFilter(req.query.readiness);
    const coverageFilter = parsePublicSharedCoverageFilter(req.query.coverage);
    const sort = parsePublicSharedSort(req.query.sort);

    const shareResult = await db.execute(sql`
      SELECT s.user_id, s.week_anchor, s.public_share_token, s.updated_at, u.display_name, u.username
      FROM meal_plan_week_shares s
      LEFT JOIN users u ON u.id = s.user_id
      WHERE s.visibility = 'public' AND s.public_share_token IS NOT NULL
      ORDER BY s.updated_at DESC
      LIMIT ${Math.min(PUBLIC_SHARED_WEEKS_LIMIT_MAX, Math.max(limit * 3, limit))}
    `);
    const shareRows = ((shareResult as any).rows || []) as Array<{
      user_id: string;
      week_anchor: Date | string;
      public_share_token: string;
      updated_at: string | null;
      display_name: string | null;
      username: string | null;
    }>;

    let items = await Promise.all(
      shareRows.map(async (row) => {
        const summary = await buildPublicWeekSummary(row.user_id, row.week_anchor, viewerId);
        return {
          token: row.public_share_token,
          weekAnchor: summary.weekAnchor,
          weekStart: summary.weekStart,
          weekEnd: summary.weekEnd,
          sharedAt: row.updated_at || null,
          sharer: {
            id: row.user_id,
            displayName: row.display_name || null,
            username: row.username || null,
          },
          social: await getSharedWeekSocialStats(row.public_share_token, viewerId),
          viewerIsFollowingCreator: Boolean(viewerId && (await isViewerFollowingCreator(viewerId, row.user_id))),
          readiness: {
            status: summary.readinessStatus,
            plannedSlots: summary.plannedSlots,
            totalSlots: summary.totalSlots,
            plannedCoveragePct: summary.plannedCoveragePct,
          },
          grocery: {
            totalItems: summary.groceryTotalItems,
            purchasedItems: summary.groceryPurchasedItems,
            completionPct: summary.groceryCompletionPct,
          },
          nutritionHighlights: {
            plannedMealsCount: summary.plannedMealsCount,
            totalCalories: summary.totalCalories,
            totalProtein: summary.totalProtein,
            avgCaloriesPerPlannedDay: summary.avgCaloriesPerPlannedDay,
            avgProteinPerPlannedDay: summary.avgProteinPerPlannedDay,
          },
        };
      })
    );

    items = items.filter((item) => {
      const readinessMatches = readinessFilter === "all" || item.readiness.status === readinessFilter;
      const coverageMatches = isCoverageMatch(item.readiness.plannedCoveragePct, coverageFilter);
      return readinessMatches && coverageMatches;
    });

    if (sort === "coverage") {
      items.sort((a, b) => b.readiness.plannedCoveragePct - a.readiness.plannedCoveragePct || new Date(b.sharedAt || 0).getTime() - new Date(a.sharedAt || 0).getTime());
    } else if (sort === "readiness") {
      items.sort((a, b) => readinessSortScore(b.readiness.status as PublicWeekSummary["readinessStatus"]) - readinessSortScore(a.readiness.status as PublicWeekSummary["readinessStatus"]) || b.readiness.plannedCoveragePct - a.readiness.plannedCoveragePct || new Date(b.sharedAt || 0).getTime() - new Date(a.sharedAt || 0).getTime());
    } else if (sort === "trending") {
      items.sort((a, b) => sharedWeekTrendingScore(b) - sharedWeekTrendingScore(a));
    } else if (sort === "most-liked") {
      items.sort((a, b) => Number(b.social?.likeCount || 0) - Number(a.social?.likeCount || 0) || sharedWeekTrendingScore(b) - sharedWeekTrendingScore(a));
    } else if (sort === "most-saved") {
      items.sort((a, b) => Number(b.social?.saveCount || 0) - Number(a.social?.saveCount || 0) || sharedWeekTrendingScore(b) - sharedWeekTrendingScore(a));
    } else if (sort === "most-commented") {
      items.sort((a, b) => Number(b.social?.commentCount || 0) - Number(a.social?.commentCount || 0) || sharedWeekTrendingScore(b) - sharedWeekTrendingScore(a));
    } else if (sort === "followed-creators") {
      items.sort((a: any, b: any) => Number(b.viewerIsFollowingCreator) - Number(a.viewerIsFollowingCreator) || sharedWeekTrendingScore(b) - sharedWeekTrendingScore(a));
    }

    items = items.map((item: any) => ({ ...item, ranking: { trendingScore: sharedWeekTrendingScore(item), recentnessBoost: sharedWeekRecentnessBoost(item.sharedAt) } }));

    items = items.slice(0, limit);
    const stats = {
      totalVisiblePlans: items.length,
      readyPlans: items.filter((item) => item.readiness.status === "week-ready").length,
      highCoveragePlans: items.filter((item) => item.readiness.plannedCoveragePct >= 70).length,
      avgPlannedMealsPerPlan: items.length > 0
        ? Math.round(items.reduce((sum, item) => sum + item.nutritionHighlights.plannedMealsCount, 0) / items.length)
        : 0,
    };

    res.json({
      items,
      stats,
      filters: {
        readiness: readinessFilter,
        coverage: coverageFilter,
        sort,
      },
    });
  } catch (error) {
    console.error("Error fetching public shared weeks list:", error);
    res.status(500).json({ message: "Failed to load public shared weeks" });
  }
});

// ============================================================
// GET /api/meal-planner/week/shared/:token
// Public, read-only weekly summary for token-based sharing.
// ============================================================
router.get("/week/shared/:token", optionalAuth, async (req: Request, res: Response) => {
  try {
    await ensureMealSocialSchema();
    const token = String(req.params?.token || "").trim();
    if (!SHARED_WEEK_TOKEN_PATTERN.test(token)) {
      return res.status(400).json({ message: "Invalid share token" });
    }

    const shareResult = await db.execute(sql`
      SELECT user_id, week_anchor, visibility, updated_at, u.display_name, u.username
      FROM meal_plan_week_shares s
      LEFT JOIN users u ON u.id = s.user_id
      WHERE s.public_share_token = ${token}
      LIMIT 1
    `);
    const shareRow = (shareResult as any).rows?.[0];

    if (!shareRow || shareRow.visibility !== "public") {
      return res.status(404).json({ message: "Shared week not found" });
    }

    const summary = await buildPublicWeekSummary(shareRow.user_id, shareRow.week_anchor, (req.user as any)?.id);

    const weekStart = startOfWeekMonday(parseCalendarDate(shareRow.week_anchor));
    const weekEnd = endOfDay(addDays(weekStart, 6));
    const weekAnchor = summary.weekAnchor;
    const [plan] = await db
      .select()
      .from(mealPlans)
      .where(
        and(
          eq(mealPlans.userId, shareRow.user_id),
          lte(mealPlans.startDate, weekEnd),
          gte(mealPlans.endDate, weekStart),
          eq(mealPlans.isTemplate, false)
        )
      )
      .orderBy(desc(mealPlans.createdAt))
      .limit(1);
    const rawEntries = plan
      ? await db
          .select({
            id: mealPlanEntries.id,
            recipeId: mealPlanEntries.recipeId,
            date: mealPlanEntries.date,
            mealType: mealPlanEntries.mealType,
            servings: mealPlanEntries.servings,
            customName: mealPlanEntries.customName,
            customCalories: mealPlanEntries.customCalories,
            customProtein: mealPlanEntries.customProtein,
            customCarbs: mealPlanEntries.customCarbs,
            customFat: mealPlanEntries.customFat,
        mealItems: mealPlanEntries.mealItems,
            source: mealPlanEntries.source,
            recipe: recipes,
          })
          .from(mealPlanEntries)
          .leftJoin(recipes, eq(mealPlanEntries.recipeId, recipes.id))
          .where(eq(mealPlanEntries.mealPlanId, plan.id))
          .orderBy(mealPlanEntries.date)
      : [];
    // A public share grants no recipe permissions: private recipes are redacted for any viewer who is not entitled to them.
    const entries = await redactUnavailableRecipes(rawEntries, (req.user as any)?.id);

    const weeklyMeals = mapEntriesToWeeklyMeals(entries);

    const publicWeeklyMeals = Object.fromEntries(
      Object.entries(weeklyMeals).map(([day, mealsByType]) => [
        day,
        Object.fromEntries(
          Object.entries(mealsByType as Record<string, any>).map(([mealType, meals]) => [
            mealType,
            (Array.isArray(meals) ? meals : [meals]).map((meal) => ({
              name: meal.name,
              calories: Number(meal.calories || 0),
              protein: Number(meal.protein || 0),
              carbs: Number(meal.carbs || 0),
              fat: Number(meal.fat || 0),
              servings: 1,
            })),
          ])
        ),
      ])
    );

    res.json({
      token,
      weekAnchor,
      weekStart: fmtISODate(weekStart),
      weekEnd: fmtISODate(weekEnd),
      sharedAt: shareRow.updated_at || null,
      visibility: "public",
      sharer: {
        id: shareRow.user_id,
        displayName: shareRow.display_name || null,
        username: shareRow.username || null,
      },
      social: await getSharedWeekSocialStats(token, (req.user as any)?.id),
      plannedMeals: publicWeeklyMeals,
      readiness: {
        status: summary.readinessStatus,
        plannedSlots: summary.plannedSlots,
        totalSlots: summary.totalSlots,
        plannedCoveragePct: summary.plannedCoveragePct,
      },
      grocery: {
        totalItems: summary.groceryTotalItems,
        purchasedItems: summary.groceryPurchasedItems,
        completionPct: summary.groceryCompletionPct,
      },
      prep: {
        status: "not-shared",
        note: "Prep details are not included in public shares yet.",
      },
      nutritionHighlights: {
        plannedMealsCount: summary.plannedMealsCount,
        totalCalories: summary.totalCalories,
        totalProtein: summary.totalProtein,
        avgCaloriesPerPlannedDay: summary.avgCaloriesPerPlannedDay,
        avgProteinPerPlannedDay: summary.avgProteinPerPlannedDay,
      },
    });
  } catch (error) {
    console.error("Error fetching public shared week:", error);
    res.status(500).json({ message: "Failed to load shared week" });
  }
});

// ============================================================
// POST /api/meal-planner/week/shared/:token/copy
// Copy a public shared week into the signed-in user's planner week.
// ============================================================
router.post("/week/shared/:token/copy", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const token = String(req.params?.token || "").trim();
    if (!SHARED_WEEK_TOKEN_PATTERN.test(token)) {
      return res.status(400).json({ message: "Invalid share token" });
    }

    const targetDateRaw = String(req.body?.targetDate || req.body?.targetWeekStart || "").trim();
    const copyMode = parseSharedWeekCopyMode(req.body?.mergeMode);
    const replaceExisting = copyMode === "replace"
      ? req.body?.replaceExisting !== false
      : false;
    const parsedTargetDate = targetDateRaw ? new Date(targetDateRaw) : new Date();
    if (isNaN(parsedTargetDate.getTime())) {
      return res.status(400).json({ message: "Invalid target date" });
    }

    const shareResult = await db.execute(sql`
      SELECT user_id, week_anchor, visibility
      FROM meal_plan_week_shares
      WHERE public_share_token = ${token}
      LIMIT 1
    `);
    const shareRow = (shareResult as any).rows?.[0];
    if (!shareRow || shareRow.visibility !== "public") {
      return res.status(404).json({ message: "Shared week not found" });
    }
    if (shareRow.user_id === userId) {
      return res.status(400).json({ message: "This is already your week plan." });
    }

    const sourceWeekStart = startOfWeekMonday(parseCalendarDate(shareRow.week_anchor));
    const sourceWeekEnd = endOfDay(addDays(sourceWeekStart, 6));
    const [sourcePlan] = await db
      .select()
      .from(mealPlans)
      .where(
        and(
          eq(mealPlans.userId, shareRow.user_id),
          lte(mealPlans.startDate, sourceWeekEnd),
          gte(mealPlans.endDate, sourceWeekStart),
          eq(mealPlans.isTemplate, false)
        )
      )
      .orderBy(desc(mealPlans.createdAt))
      .limit(1);

    if (!sourcePlan) {
      return res.status(404).json({ message: "Shared plan data is no longer available." });
    }

    const allSourceEntries: SharedWeekSourceEntry[] = await db
      .select({
        date: mealPlanEntries.date,
        mealType: mealPlanEntries.mealType,
        servings: mealPlanEntries.servings,
        recipeId: mealPlanEntries.recipeId,
        customName: mealPlanEntries.customName,
        customCalories: mealPlanEntries.customCalories,
        customProtein: mealPlanEntries.customProtein,
        customCarbs: mealPlanEntries.customCarbs,
        customFat: mealPlanEntries.customFat,
        mealItems: mealPlanEntries.mealItems,
        source: mealPlanEntries.source,
      })
      .from(mealPlanEntries)
      .where(eq(mealPlanEntries.mealPlanId, sourcePlan.id))
      .orderBy(mealPlanEntries.date);

    if (!allSourceEntries.length) {
      return res.status(400).json({ message: "This shared week has no meals to copy yet." });
    }
    const { allowed: sourceEntries, omittedCount: skippedUnavailableRecipesCount } = await splitCopyableEntries(allSourceEntries, userId);
    if (!sourceEntries.length) {
      return res.status(400).json({ code: "SHARED_WEEK_NOTHING_COPYABLE", message: "None of the meals in this shared week can be copied: their recipes are not available to you." });
    }

    const targetWeekStart = startOfWeekMonday(parsedTargetDate);
    const targetWeekEnd = endOfDay(addDays(targetWeekStart, 6));

    const existingTargetPlans = await db
      .select({ id: mealPlans.id })
      .from(mealPlans)
      .where(
        and(
          eq(mealPlans.userId, userId),
          lte(mealPlans.startDate, targetWeekEnd),
          gte(mealPlans.endDate, targetWeekStart),
          eq(mealPlans.isTemplate, false)
        )
      );
    const existingTargetPlanIds = existingTargetPlans.map((plan) => plan.id);
    const existingTargetEntriesForWeek = existingTargetPlanIds.length
      ? await db
          .select({
            date: mealPlanEntries.date,
            mealType: mealPlanEntries.mealType,
            recipeId: mealPlanEntries.recipeId,
            customName: mealPlanEntries.customName,
            customCalories: mealPlanEntries.customCalories,
            customProtein: mealPlanEntries.customProtein,
            customCarbs: mealPlanEntries.customCarbs,
            customFat: mealPlanEntries.customFat,
        mealItems: mealPlanEntries.mealItems,
          })
          .from(mealPlanEntries)
          .where(inArray(mealPlanEntries.mealPlanId, existingTargetPlanIds))
      : [];
    const targetWeekMealsBeforeCount = existingTargetEntriesForWeek.length;

    if (replaceExisting && existingTargetPlans.length) {
      await db.delete(mealPlanEntries).where(inArray(mealPlanEntries.mealPlanId, existingTargetPlanIds));
      await db.delete(mealPlans).where(inArray(mealPlans.id, existingTargetPlanIds));
    }

    let targetPlanId: string | null = null;
    if (!replaceExisting && existingTargetPlans.length) {
      targetPlanId = existingTargetPlans[0].id;
    } else {
      const [createdPlan] = await db
        .insert(mealPlans)
        .values({
          userId,
          name: `Week of ${fmtISODate(targetWeekStart)} (Copied)`,
          startDate: startOfDay(targetWeekStart),
          endDate: targetWeekEnd,
          isTemplate: false,
        })
        .returning({ id: mealPlans.id });
      targetPlanId = createdPlan.id;
    }

    const mappedEntries = mapSharedEntriesToTargetWeek({
      sourceEntries,
      sourceWeekStart,
      targetWeekStart,
      targetPlanId,
    });

    const existingTargetEntries = replaceExisting || !targetPlanId
      ? []
      : await db
          .select({
            date: mealPlanEntries.date,
            mealType: mealPlanEntries.mealType,
            recipeId: mealPlanEntries.recipeId,
            customName: mealPlanEntries.customName,
            customCalories: mealPlanEntries.customCalories,
            customProtein: mealPlanEntries.customProtein,
            customCarbs: mealPlanEntries.customCarbs,
            customFat: mealPlanEntries.customFat,
        mealItems: mealPlanEntries.mealItems,
          })
          .from(mealPlanEntries)
          .where(eq(mealPlanEntries.mealPlanId, targetPlanId));

    const slotTracker = createImpactSlotTracker();
    const slotBaselineEntries = replaceExisting ? existingTargetEntriesForWeek : existingTargetEntries;
    for (const entry of slotBaselineEntries) {
      const slot = slotTracker.getOrCreateSlot(entry);
      slot.existingCount += 1;
    }
    for (const entry of mappedEntries) {
      const slot = slotTracker.getOrCreateSlot(entry);
      slot.incomingCount += 1;
    }

    const existingSignatures = new Set(existingTargetEntries.map((entry) => buildCopyEntrySignature(entry)));
    const entriesToInsert = copyMode === "skip-duplicates"
      ? mappedEntries.filter((entry) => {
          const signature = buildCopyEntrySignature(entry);
          const slot = slotTracker.getOrCreateSlot(entry);
          if (existingSignatures.has(signature)) {
            slot.skipDuplicateCount += 1;
            return false;
          }
          existingSignatures.add(signature);
          slot.addCount += 1;
          return true;
        })
      : mappedEntries;
    if (copyMode === "append") {
      for (const entry of mappedEntries) {
        const slot = slotTracker.getOrCreateSlot(entry);
        slot.addCount += 1;
      }
    } else if (copyMode === "replace") {
      for (const entry of mappedEntries) {
        const slot = slotTracker.getOrCreateSlot(entry);
        if (slot.existingCount > 0) {
          slot.replaceCount += 1;
        } else {
          slot.addCount += 1;
        }
      }
    }

    if (entriesToInsert.length > 0) {
      await db.insert(mealPlanEntries).values(entriesToInsert);
    }

    const copiedEntries = await db
      .select({
        id: mealPlanEntries.id,
        mealPlanId: mealPlanEntries.mealPlanId,
        recipeId: mealPlanEntries.recipeId,
        date: mealPlanEntries.date,
        mealType: mealPlanEntries.mealType,
        servings: mealPlanEntries.servings,
        customName: mealPlanEntries.customName,
        customCalories: mealPlanEntries.customCalories,
        customProtein: mealPlanEntries.customProtein,
        customCarbs: mealPlanEntries.customCarbs,
        customFat: mealPlanEntries.customFat,
        mealItems: mealPlanEntries.mealItems,
        source: mealPlanEntries.source,
        recipe: recipes,
      })
      .from(mealPlanEntries)
      .leftJoin(recipes, eq(mealPlanEntries.recipeId, recipes.id))
      .where(eq(mealPlanEntries.mealPlanId, targetPlanId))
      .orderBy(mealPlanEntries.date);
    const targetWeekMealsAfterCount = copiedEntries.length;
    const skippedDuplicatesCount = Math.max(0, mappedEntries.length - entriesToInsert.length);
    const appliedAffectedSlots = finalizeAffectedSlots(slotTracker.slotMap);
    const appliedSummary = copyMode === "replace"
      ? `Replaced ${targetWeekMealsBeforeCount} existing meals with ${entriesToInsert.length} imported meals.`
      : copyMode === "append"
        ? `Added ${entriesToInsert.length} meals to ${targetWeekMealsBeforeCount} existing meals.`
        : `Added ${entriesToInsert.length} meals and skipped ${skippedDuplicatesCount} duplicates.`;

    try {
      await recordMealPlannerEvent({
        eventType: "shared_week_copy",
        creatorId: shareRow.user_id,
        actorUserId: userId,
        sharedWeekToken: token,
        metadata: { mergeMode: copyMode, copiedEntriesCount: entriesToInsert.length, sourceEntriesCount: sourceEntries.length, targetWeekStart: fmtISODate(targetWeekStart) },
      });
    } catch (analyticsError) {
      console.error("Error recording shared week copy analytics:", analyticsError);
    }

    res.json({
      ok: true,
      copiedEntriesCount: entriesToInsert.length,
      sourceEntriesCount: sourceEntries.length,
      skippedDuplicatesCount,
      skippedUnavailableRecipesCount,
      mergeMode: copyMode,
      targetWeekStart: fmtISODate(targetWeekStart),
      targetWeekEnd: fmtISODate(targetWeekEnd),
      targetWeekMealsBeforeCount,
      targetWeekMealsAfterCount,
      appliedSummary,
      appliedAffectedSlots,
      appliedAffectedSlotsPreviewCount: Math.min(12, appliedAffectedSlots.length),
      weeklyMeals: mapEntriesToWeeklyMeals(await redactUnavailableRecipes(copiedEntries, userId)),
    });
  } catch (error) {
    console.error("Error copying shared meal planner week:", error);
    res.status(500).json({ message: "Failed to copy shared week" });
  }
});

// ============================================================
// GET /api/meal-planner/week/shared/:token/copy-impact
// Lightweight pre-copy summary for selected target week + merge mode.
// ============================================================
router.get("/week/shared/:token/copy-impact", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const token = String(req.params?.token || "").trim();
    if (!SHARED_WEEK_TOKEN_PATTERN.test(token)) {
      return res.status(400).json({ message: "Invalid share token" });
    }

    const targetDateRaw = String(req.query?.targetDate || req.query?.targetWeekStart || "").trim();
    const copyMode = parseSharedWeekCopyMode(req.query?.mergeMode);
    const parsedTargetDate = targetDateRaw ? new Date(targetDateRaw) : new Date();
    if (isNaN(parsedTargetDate.getTime())) {
      return res.status(400).json({ message: "Invalid target date" });
    }

    const shareResult = await db.execute(sql`
      SELECT user_id, week_anchor, visibility
      FROM meal_plan_week_shares
      WHERE public_share_token = ${token}
      LIMIT 1
    `);
    const shareRow = (shareResult as any).rows?.[0];
    if (!shareRow || shareRow.visibility !== "public") {
      return res.status(404).json({ message: "Shared week not found" });
    }
    if (shareRow.user_id === userId) {
      return res.status(400).json({ message: "This is already your week plan." });
    }

    const sourceWeekStart = startOfWeekMonday(parseCalendarDate(shareRow.week_anchor));
    const sourceWeekEnd = endOfDay(addDays(sourceWeekStart, 6));
    const [sourcePlan] = await db
      .select()
      .from(mealPlans)
      .where(
        and(
          eq(mealPlans.userId, shareRow.user_id),
          lte(mealPlans.startDate, sourceWeekEnd),
          gte(mealPlans.endDate, sourceWeekStart),
          eq(mealPlans.isTemplate, false)
        )
      )
      .orderBy(desc(mealPlans.createdAt))
      .limit(1);

    if (!sourcePlan) {
      return res.status(404).json({ message: "Shared plan data is no longer available." });
    }

    const allSourceEntries: SharedWeekSourceEntry[] = await db
      .select({
        date: mealPlanEntries.date,
        mealType: mealPlanEntries.mealType,
        servings: mealPlanEntries.servings,
        recipeId: mealPlanEntries.recipeId,
        customName: mealPlanEntries.customName,
        customCalories: mealPlanEntries.customCalories,
        customProtein: mealPlanEntries.customProtein,
        customCarbs: mealPlanEntries.customCarbs,
        customFat: mealPlanEntries.customFat,
        mealItems: mealPlanEntries.mealItems,
        source: mealPlanEntries.source,
      })
      .from(mealPlanEntries)
      .where(eq(mealPlanEntries.mealPlanId, sourcePlan.id))
      .orderBy(mealPlanEntries.date);

    if (!allSourceEntries.length) {
      return res.status(400).json({ message: "This shared week has no meals to copy yet." });
    }
    const { allowed: sourceEntries, omittedCount: skippedUnavailableRecipesCount } = await splitCopyableEntries(allSourceEntries, userId);
    if (!sourceEntries.length) {
      return res.status(400).json({ code: "SHARED_WEEK_NOTHING_COPYABLE", message: "None of the meals in this shared week can be copied: their recipes are not available to you." });
    }

    const targetWeekStart = startOfWeekMonday(parsedTargetDate);
    const targetWeekEnd = endOfDay(addDays(targetWeekStart, 6));
    const targetPlans = await db
      .select({ id: mealPlans.id })
      .from(mealPlans)
      .where(
        and(
          eq(mealPlans.userId, userId),
          lte(mealPlans.startDate, targetWeekEnd),
          gte(mealPlans.endDate, targetWeekStart),
          eq(mealPlans.isTemplate, false)
        )
      );
    const targetPlanIds = targetPlans.map((plan) => plan.id);

    const existingTargetEntries = targetPlanIds.length
      ? await db
          .select({
            date: mealPlanEntries.date,
            mealType: mealPlanEntries.mealType,
            recipeId: mealPlanEntries.recipeId,
            customName: mealPlanEntries.customName,
            customCalories: mealPlanEntries.customCalories,
            customProtein: mealPlanEntries.customProtein,
            customCarbs: mealPlanEntries.customCarbs,
            customFat: mealPlanEntries.customFat,
        mealItems: mealPlanEntries.mealItems,
          })
          .from(mealPlanEntries)
          .where(inArray(mealPlanEntries.mealPlanId, targetPlanIds))
      : [];

    const mappedEntries = mapSharedEntriesToTargetWeek({
      sourceEntries,
      sourceWeekStart,
      targetWeekStart,
    });
    const sourceEntriesCount = mappedEntries.length;
    const targetWeekMealsCount = existingTargetEntries.length;
    const willReplaceExisting = copyMode === "replace";

    const slotTracker = createImpactSlotTracker();

    for (const entry of existingTargetEntries) {
      const slot = slotTracker.getOrCreateSlot(entry);
      slot.existingCount += 1;
    }
    for (const entry of mappedEntries) {
      const slot = slotTracker.getOrCreateSlot(entry);
      slot.incomingCount += 1;
    }

    let estimatedAddedCount = sourceEntriesCount;
    let estimatedSkippedDuplicatesCount = 0;
    if (copyMode === "skip-duplicates") {
      const existingSignatures = new Set(existingTargetEntries.map((entry) => buildCopyEntrySignature(entry)));
      let additions = 0;
      for (const entry of mappedEntries) {
        const slot = slotTracker.getOrCreateSlot(entry);
        const signature = buildCopyEntrySignature(entry);
        if (existingSignatures.has(signature)) {
          slot.skipDuplicateCount += 1;
          continue;
        }
        existingSignatures.add(signature);
        slot.addCount += 1;
        additions += 1;
      }
      estimatedAddedCount = additions;
      estimatedSkippedDuplicatesCount = Math.max(0, sourceEntriesCount - additions);
    } else if (copyMode === "append") {
      for (const entry of mappedEntries) {
        const slot = slotTracker.getOrCreateSlot(entry);
        slot.addCount += 1;
      }
    } else {
      for (const entry of mappedEntries) {
        const slot = slotTracker.getOrCreateSlot(entry);
        if (slot.existingCount > 0) {
          slot.replaceCount += 1;
        } else {
          slot.addCount += 1;
        }
      }
    }

    const affectedSlots = finalizeAffectedSlots(slotTracker.slotMap);

    const impactSummary = copyMode === "replace"
      ? `Target week has ${targetWeekMealsCount} meals. Copy will replace that week with ${sourceEntriesCount} meals from this shared plan.`
      : copyMode === "append"
        ? `Target week has ${targetWeekMealsCount} meals. Copy will add ${sourceEntriesCount} meals.`
        : `Target week has ${targetWeekMealsCount} meals. Copy will add about ${estimatedAddedCount} meals and skip about ${estimatedSkippedDuplicatesCount} duplicates.`;

    res.json({
      ok: true,
      mergeMode: copyMode,
      targetWeekStart: fmtISODate(targetWeekStart),
      targetWeekEnd: fmtISODate(targetWeekEnd),
      targetWeekMealsCount,
      sourceEntriesCount,
      skippedUnavailableRecipesCount,
      estimatedAddedCount,
      estimatedSkippedDuplicatesCount,
      willReplaceExisting,
      impactSummary,
      affectedSlots,
      affectedSlotsPreviewCount: Math.min(12, affectedSlots.length),
    });
  } catch (error) {
    console.error("Error building shared week copy impact:", error);
    res.status(500).json({ message: "Failed to build copy impact summary" });
  }
});

// ============================================================
// POST /api/meal-planner/week/generate   (Premium)
// ============================================================
router.post("/week/generate", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const {
      date,
      days,
      mealTypes,
      servings,
      maxCookTime,
      replaceExisting,
      alsoCreateGroceryList,
    } = req.body || {};

    const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!u) return res.status(404).json({ message: "User not found" });

    if (!(await hasNutritionPremium(u.id))) {
      return res.status(403).json({
        message: "Nutrition premium required",
        code: "NUTRITION_PREMIUM_REQUIRED",
      });
    }

    const parsed = date ? new Date(date) : new Date();
    if (isNaN(parsed.getTime())) {
      return res.status(400).json({ message: "Invalid date" });
    }

    const weekStart = startOfWeekMonday(parsed);
    const numDays = Math.max(1, Math.min(14, Number(days || 7)));
    const weekEnd = endOfDay(addDays(weekStart, numDays - 1));

    const chosenMealTypes: MealType[] =
      Array.isArray(mealTypes) && mealTypes.length ? mealTypes : ["breakfast", "lunch", "dinner"];

    const servingsInt = Math.max(1, Math.min(20, Number(servings || 2)));
    const maxCook = maxCookTime ? Math.max(5, Math.min(360, Number(maxCookTime))) : null;

    // Replace any existing plan overlapping the range.
    if (replaceExisting) {
      const existingPlans = await db
        .select({ id: mealPlans.id })
        .from(mealPlans)
        .where(
          and(
            eq(mealPlans.userId, userId),
            lte(mealPlans.startDate, weekEnd),
            gte(mealPlans.endDate, weekStart),
            eq(mealPlans.isTemplate, false)
          )
        );

      if (existingPlans.length) {
        const ids = existingPlans.map((p) => p.id);
        await db.delete(mealPlanEntries).where(inArray(mealPlanEntries.mealPlanId, ids));
        await db.delete(mealPlans).where(inArray(mealPlans.id, ids));
      }
    }

    const planName = `Week of ${fmtISODate(weekStart)}`;
    const [plan] = await db
      .insert(mealPlans)
      .values({
        userId,
        name: planName,
        startDate: startOfDay(weekStart),
        endDate: endOfDay(weekEnd),
        isTemplate: false,
      })
      .returning();

    const calorieGoal = Number(u.dailyCalorieGoal || 2000);
    const mealsPerDay = chosenMealTypes.length;
    const perMealTarget = mealsPerDay ? Math.round(calorieGoal / mealsPerDay) : null;

    const usedRecipeIds = new Set<string>();
    const entriesToInsert: any[] = [];

    for (let dayOffset = 0; dayOffset < numDays; dayOffset++) {
      const dayDate = startOfDay(addDays(weekStart, dayOffset));

      for (const mt of chosenMealTypes) {
        const pool = await buildRecipePool({
          viewerId: userId,
          mealType: mt,
          maxCookTime: maxCook,
          targetCalories: perMealTarget,
          excludeRecipeIds: usedRecipeIds,
        });

        const picked = pickRecipeFromPool(pool);

        if (picked) {
          usedRecipeIds.add(picked.id);
          entriesToInsert.push({
            mealPlanId: plan.id,
            recipeId: picked.id,
            date: dayDate,
            mealType: mt,
            servings: servingsInt,
            customName: null,
            customCalories: null,
            customProtein: null,
            customCarbs: null,
            customFat: null,
          });
        } else {
          entriesToInsert.push({
            mealPlanId: plan.id,
            recipeId: null,
            date: dayDate,
            mealType: mt,
            servings: servingsInt,
            customName: `Meal (${mt})`,
            customCalories: perMealTarget || 0,
            customProtein: null,
            customCarbs: null,
            customFat: null,
          });
        }
      }
    }

    const insertedEntries = await db.insert(mealPlanEntries).values(entriesToInsert).returning();

    // Optionally create grocery list items from recipes.
    let groceryCreated = 0;
    if (alsoCreateGroceryList !== false) {
      const recipeIds = insertedEntries.map((e) => e.recipeId).filter(Boolean) as string[];

      if (recipeIds.length) {
        const recipeRows = await db
          .select({ id: recipes.id, title: recipes.title, ingredients: recipes.ingredients })
          .from(recipes)
          .where(inArray(recipes.id, recipeIds));

        const ingredientSet = new Set<string>();
        const toCreate: any[] = [];

        for (const r of recipeRows) {
          const ingredients = (r.ingredients as any) || [];
          for (const raw of ingredients) {
            const name = String(raw || "").trim();
            if (!name) continue;
            const key = name.toLowerCase();
            if (ingredientSet.has(key)) continue;
            ingredientSet.add(key);

            toCreate.push({
              userId,
              mealPlanId: plan.id,
              listName: "My Grocery List",
              ingredientName: name,
              quantity: null,
              unit: null,
              category: "From Plan",
              priority: "normal",
              isPantryItem: false,
              purchased: false,
              notes: `From plan: ${planName}`,
            });

            if (toCreate.length >= 200) break;
          }
          if (toCreate.length >= 200) break;
        }

        if (toCreate.length) {
          await db.insert(groceryListItems).values(toCreate);
          groceryCreated = toCreate.length;
        }
      }
    }

    const fullEntries = await db
      .select({
        id: mealPlanEntries.id,
        mealPlanId: mealPlanEntries.mealPlanId,
        recipeId: mealPlanEntries.recipeId,
        date: mealPlanEntries.date,
        mealType: mealPlanEntries.mealType,
        servings: mealPlanEntries.servings,
        customName: mealPlanEntries.customName,
        customCalories: mealPlanEntries.customCalories,
        customProtein: mealPlanEntries.customProtein,
        customCarbs: mealPlanEntries.customCarbs,
        customFat: mealPlanEntries.customFat,
        mealItems: mealPlanEntries.mealItems,
        source: mealPlanEntries.source,
        recipe: recipes,
      })
      .from(mealPlanEntries)
      .leftJoin(recipes, eq(mealPlanEntries.recipeId, recipes.id))
      .where(eq(mealPlanEntries.mealPlanId, plan.id))
      .orderBy(mealPlanEntries.date);
    const readableFullEntries = await redactUnavailableRecipes(fullEntries, userId);

    res.json({
      message: "Week plan generated",
      weekStart: fmtISODate(weekStart),
      weekEnd: fmtISODate(weekEnd),
      plan,
      entries: readableFullEntries,
      weeklyMeals: mapEntriesToWeeklyMeals(readableFullEntries),
      groceryList: { created: groceryCreated },
    });
  } catch (error) {
    console.error("Error generating week plan:", error);
    res.status(500).json({ message: "Failed to generate week plan" });
  }
});


/**
 * The planner's copy of a recipe picture (`meal_plan_entries.source_recipe_image_url`), as it may be stored: the address the client
 * would render under the `recipe` rule (shared/image-source-policy.ts), or null. The client sends the picked recipe's own picture, so
 * every legitimate value already fits that rule; anything else (an outside host, a script URL, a non-string) is stored as null and
 * the meal is still saved. A shared week shows this picture to other viewers, anonymous ones included, so storing an outside address
 * would let one member make every viewer's browser contact their server. A linked local recipe still shows its own picture: the
 * week read falls back to `recipes.image_url` when the copy is null.
 */
function plannerSnapshotImage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return renderableImageSrc(normalizeMediaUrl(value), "recipe", normalizeR2PublicBase(process.env.R2_PUBLIC_BASE_URL));
}

// ============================================================
// POST /api/meal-planner/week/entry
// Adds a custom meal entry for a specific day/meal type in the active week plan.
// ============================================================
router.post("/week/entry", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { date, mealType, name, calories, protein, carbs, fat, fiber, mealItems, source, recipeId, sourceRecipeId, sourceRecipeTitle, sourceRecipeImageUrl, sourceRecipeServings, sourceRecipeUrl } = req.body || {};

    const parsed = date ? new Date(date) : null;
    if (!parsed || isNaN(parsed.getTime())) {
      return res.status(400).json({ message: "Invalid date" });
    }

    const mealTypeStr = String(mealType || "").toLowerCase();
    if (!["breakfast", "lunch", "dinner", "snack"].includes(mealTypeStr)) {
      return res.status(400).json({ message: "Invalid meal type" });
    }

    const mealName = String(name || "").trim();
    if (!mealName) {
      return res.status(400).json({ message: "Meal name is required" });
    }

    // `recipeId` is the local recipe link (a foreign key); `sourceRecipeId` is free-form provenance text that may name an external
    // provider recipe such as `mealdb_123`. Whether a value is a LOCAL recipe is decided by the recipes table, not by its spelling.
    const refs = await classifyLocalRecipeRefs([recipeId, sourceRecipeId].filter(Boolean).map(String), userId);
    if (recipeId && refs.get(String(recipeId)) !== "visible") return res.status(404).json({ message: "Recipe not found" });
    if (sourceRecipeId && refs.get(String(sourceRecipeId)) === "hidden") return res.status(404).json({ message: "Recipe not found" });

    const weekStart = startOfWeekMonday(parsed);
    const weekEnd = endOfDay(addDays(weekStart, 6));

    let [plan] = await db
      .select()
      .from(mealPlans)
      .where(
        and(
          eq(mealPlans.userId, userId),
          lte(mealPlans.startDate, weekEnd),
          gte(mealPlans.endDate, weekStart),
          eq(mealPlans.isTemplate, false)
        )
      )
      .orderBy(desc(mealPlans.createdAt))
      .limit(1);

    if (!plan) {
      const [createdPlan] = await db
        .insert(mealPlans)
        .values({
          userId,
          name: `Week of ${fmtISODate(weekStart)}`,
          startDate: startOfDay(weekStart),
          endDate: weekEnd,
          isTemplate: false,
        })
        .returning();
      plan = createdPlan;
    }

    const loggedDate = startOfDay(parsed);

    const [entry] = await db
      .insert(mealPlanEntries)
      .values({
        mealPlanId: plan.id,
        recipeId: recipeId || null,
        date: loggedDate,
        mealType: mealTypeStr,
        servings: 1,
        customName: mealName,
        customCalories: toNonNegativeRoundedInt(calories),
        customProtein: toNonNegativeRoundedInt(protein),
        customCarbs: toNonNegativeRoundedInt(carbs),
        customFat: toNonNegativeRoundedInt(fat),
        mealItems: Array.isArray(mealItems) ? mealItems : null,
        source: source || null,
        sourceRecipeId: sourceRecipeId ? String(sourceRecipeId) : null,
        sourceRecipeTitle: sourceRecipeTitle ? String(sourceRecipeTitle) : null,
        sourceRecipeImageUrl: plannerSnapshotImage(sourceRecipeImageUrl),
        sourceRecipeServings: sourceRecipeServings ? toNonNegativeRoundedInt(sourceRecipeServings) : null,
        sourceRecipeUrl: sourceRecipeUrl ? String(sourceRecipeUrl) : null,
      })
      .returning();

    const [existingFavorite] = await db
      .select()
      .from(mealFavorites)
      .where(and(eq(mealFavorites.userId, userId), eq(mealFavorites.mealName, mealName)))
      .limit(1);

    if (existingFavorite) {
      await db
        .update(mealFavorites)
        .set({
          calories: toNonNegativeRoundedInt(calories),
          protein: toNonNegativeRoundedInt(protein),
          carbs: toNonNegativeRoundedInt(carbs),
          fat: toNonNegativeRoundedInt(fat),
          fiber: toNonNegativeRoundedInt(fiber),
          timesLogged: (existingFavorite.timesLogged || 0) + 1,
          lastUsed: new Date(),
        })
        .where(eq(mealFavorites.id, existingFavorite.id));
    } else {
      await db.insert(mealFavorites).values({
        userId,
        mealName,
        calories: toNonNegativeRoundedInt(calories),
        protein: toNonNegativeRoundedInt(protein),
        carbs: toNonNegativeRoundedInt(carbs),
        fat: toNonNegativeRoundedInt(fat),
        fiber: toNonNegativeRoundedInt(fiber),
        isFavorite: false,
        timesLogged: 1,
        lastUsed: new Date(),
      });
    }

    const [streak] = await db
      .select()
      .from(mealStreaks)
      .where(eq(mealStreaks.userId, userId))
      .limit(1);

    const today = new Date(loggedDate);
    today.setHours(0, 0, 0, 0);
    let currentStreak = 1;
    let longestStreak = 1;

    if (streak) {
      const last = streak.lastLoggedDate ? new Date(streak.lastLoggedDate) : null;
      if (last) {
        last.setHours(0, 0, 0, 0);
        const dayDiff = Math.round((today.getTime() - last.getTime()) / (1000 * 60 * 60 * 24));

        if (dayDiff === 0) {
          currentStreak = streak.currentStreak || 0;
        } else if (dayDiff === 1) {
          currentStreak = (streak.currentStreak || 0) + 1;
        } else {
          currentStreak = 1;
        }
      } else {
        currentStreak = 1;
      }

      longestStreak = Math.max(streak.longestStreak || 0, currentStreak);

      await db
        .update(mealStreaks)
        .set({
          currentStreak,
          longestStreak,
          lastLoggedDate: today.toISOString().split("T")[0],
          updatedAt: new Date(),
        })
        .where(eq(mealStreaks.id, streak.id));
    } else {
      await db.insert(mealStreaks).values({
        userId,
        currentStreak: 1,
        longestStreak: 1,
        lastLoggedDate: today.toISOString().split("T")[0],
        updatedAt: new Date(),
      });
    }

    res.status(201).json({
      entry: {
        id: entry.id,
        date: entry.date,
        mealType: entry.mealType,
        name: mealName,
        calories: toNonNegativeRoundedInt(calories),
        protein: toNonNegativeRoundedInt(protein),
        carbs: toNonNegativeRoundedInt(carbs),
        fat: toNonNegativeRoundedInt(fat),
        fiber: toNonNegativeRoundedInt(fiber),
        mealItems: Array.isArray(mealItems) ? mealItems : null,
        source: source || null,
        sourceRecipeId: sourceRecipeId ? String(sourceRecipeId) : null,
        sourceRecipeTitle: sourceRecipeTitle ? String(sourceRecipeTitle) : null,
        sourceRecipeImageUrl: entry.sourceRecipeImageUrl ?? null,
        sourceRecipeServings: sourceRecipeServings ? toNonNegativeRoundedInt(sourceRecipeServings) : null,
        sourceRecipeUrl: sourceRecipeUrl ? String(sourceRecipeUrl) : null,
      },
    });
  } catch (error) {
    console.error("Error saving custom meal entry:", error);
    res.status(500).json({ message: "Failed to save meal entry" });
  }
});

// ============================================================
// POST /api/meal-planner/week/assistant-apply
// Applies a reviewed assistant proposal atomically. The assistant is only a
// planner client; this endpoint remains the integrity boundary for meal IDs.
// ============================================================
router.post("/week/assistant-apply", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { operations } = req.body || {};
    if (!Array.isArray(operations) || operations.length === 0 || operations.length > 21) {
      return res.status(400).json({ message: "Provide between 1 and 21 reviewed planner operations" });
    }
    const normalized = operations.map((operation: any) => ({
      date: new Date(operation?.date), mealType: String(operation?.mealType || "").toLowerCase(),
      meal: operation?.meal || {}, currentMealId: operation?.currentMealId ? String(operation.currentMealId) : null,
    }));
    if (normalized.some((operation: any) => isNaN(operation.date.getTime()) || !["breakfast", "lunch", "dinner", "snack"].includes(operation.mealType) || !String(operation.meal?.name || "").trim())) {
      return res.status(400).json({ message: "One or more planner operations are invalid" });
    }
    // Same classification as POST /week/entry: `recipeId` must be a local recipe this user can see; `sourceRecipeId` is provenance
    // text unless it names a local recipe, in which case that recipe must be visible too. External references stay metadata only.
    const refIds = normalized.flatMap((operation: any) => [operation.meal.recipeId, operation.meal.sourceRecipeId]).filter(Boolean).map(String);
    const refs = await classifyLocalRecipeRefs(refIds, userId);
    const unusable = normalized.some((operation: any) => {
      const { recipeId, sourceRecipeId } = operation.meal;
      return (recipeId && refs.get(String(recipeId)) !== "visible") || (sourceRecipeId && refs.get(String(sourceRecipeId)) === "hidden");
    });
    if (unusable) return res.status(400).json({ message: "A proposed recipe no longer exists and was not applied" });
    const localRecipeIdFor = (meal: any): string | null => {
      if (meal.recipeId) return String(meal.recipeId);
      return meal.sourceRecipeId && refs.get(String(meal.sourceRecipeId)) === "visible" ? String(meal.sourceRecipeId) : null;
    };
    const weekStart = startOfWeekMonday(normalized[0].date);
    const weekEnd = endOfDay(addDays(weekStart, 6));
    const result = await db.transaction(async (tx) => {
      let [plan] = await tx.select().from(mealPlans).where(and(eq(mealPlans.userId, userId), lte(mealPlans.startDate, weekEnd), gte(mealPlans.endDate, weekStart), eq(mealPlans.isTemplate, false))).orderBy(desc(mealPlans.createdAt)).limit(1);
      if (!plan) [plan] = await tx.insert(mealPlans).values({ userId, name: `Week of ${fmtISODate(weekStart)}`, startDate: startOfDay(weekStart), endDate: weekEnd, isTemplate: false }).returning();
      for (const operation of normalized) {
        if (operation.currentMealId) {
          const owned = await tx.select({ id: mealPlanEntries.id }).from(mealPlanEntries).where(and(eq(mealPlanEntries.id, operation.currentMealId), eq(mealPlanEntries.mealPlanId, plan.id))).limit(1);
          if (!owned.length) throw new Error("A meal changed before this proposal was applied");
          await tx.delete(mealPlanEntries).where(eq(mealPlanEntries.id, operation.currentMealId));
        }
        const meal = operation.meal;
        await tx.insert(mealPlanEntries).values({ mealPlanId: plan.id, recipeId: localRecipeIdFor(meal), date: startOfDay(operation.date), mealType: operation.mealType, servings: 1, customName: String(meal.name).trim(), customCalories: toNonNegativeRoundedInt(meal.calories), customProtein: toNonNegativeRoundedInt(meal.protein), customCarbs: toNonNegativeRoundedInt(meal.carbs), customFat: toNonNegativeRoundedInt(meal.fat), mealItems: Array.isArray(meal.mealItems) ? meal.mealItems : null, source: "ai-plan-assistant", sourceRecipeId: meal.sourceRecipeId ? String(meal.sourceRecipeId) : null, sourceRecipeTitle: meal.sourceRecipeTitle ? String(meal.sourceRecipeTitle) : null, sourceRecipeImageUrl: plannerSnapshotImage(meal.sourceRecipeImageUrl), sourceRecipeServings: meal.sourceRecipeServings ? toNonNegativeRoundedInt(meal.sourceRecipeServings) : null, sourceRecipeUrl: meal.sourceRecipeUrl ? String(meal.sourceRecipeUrl) : null });
      }
      return plan;
    });
    res.json({ message: "Assistant changes saved", planId: result.id, applied: normalized.length });
  } catch (error) {
    console.error("Error applying assistant plan:", error);
    res.status(409).json({ message: "Could not apply the reviewed changes. Your previous plan was preserved." });
  }
});

// ============================================================
// DELETE /api/meal-planner/week/entry/:id
// ============================================================
router.delete("/week/entry/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const entryId = String(req.params.id || "");

    const [entry] = await db
      .select({
        id: mealPlanEntries.id,
        mealPlanId: mealPlanEntries.mealPlanId,
      })
      .from(mealPlanEntries)
      .innerJoin(mealPlans, eq(mealPlanEntries.mealPlanId, mealPlans.id))
      .where(and(eq(mealPlanEntries.id, entryId), eq(mealPlans.userId, userId)))
      .limit(1);

    if (!entry) {
      return res.status(404).json({ message: "Meal entry not found" });
    }

    await db.delete(mealPlanEntries).where(eq(mealPlanEntries.id, entryId));

    res.json({ ok: true });
  } catch (error) {
    console.error("Error deleting custom meal entry:", error);
    res.status(500).json({ message: "Failed to delete meal entry" });
  }
});

export default router;
