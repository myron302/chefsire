import express, { type Request, type Response } from "express";
import { db } from "../db/index.js";
import { eq, and, desc, sql, gte, lte, isNull, asc } from "drizzle-orm";
import {
  mealRecommendations,
  mealPrepSchedules,
  leftovers,
  groceryListItems,
  userMealPlanProgress,
  mealPlanAchievements,
  userMealPlanAchievements,
  familyMealProfiles,
  recipes,
  mealPlanBlueprints,
  users,
  nutritionLogs,
  mealPlans,
  pantryItems,
  familyMembers,
  mealStreaks,
  bodyMetrics,
  mealFavorites,
  waterLogs,
} from "../../shared/schema.js";
import { z } from "zod";
import { requireAuth } from "../middleware";
import { recipeVisibleToViewer } from "../lib/recipe-visibility.js";
import {
  familyMealProfilePatchSchema,
  groceryListItemPatchSchema,
  toFamilyMealProfilePatch,
  toGroceryListItemPatch,
} from "../../shared/planner-remix-mutations.js";
import { advancedMealPlanningSchemaInit, ensureAdvancedMealPlanningSchema } from "./meal-planner-advanced/schema.js";
import { initGuard } from "../lib/retryable-init.js";
import {
  calculateBudgetSummary,
  calculateSavingsReport,
  groupItemsByCategoryAndSort,
  leftoverSuggestions,
  mapMealHistory,
  toIsoDateString,
  toSingleOrAnd,
} from "./meal-planner-advanced/utils.js";
import {
  calculateUpdatedStreak,
  filterExpiringLeftovers,
  serializeStreak,
  serializeWaterLog,
} from "./meal-planner-advanced/feature-helpers.js";
import {
  hasDefinedQueryValue,
  parseBodyBoolean,
  parseBodyMetricInput,
  parseClampedNumber,
  parseDate,
  parseDayStartDate,
  parseMinimumNumber,
  parseNumber,
  parseOptionalDate,
  parseQueryBoolean,
  parseString,
  parseTrimmedString,
} from "./meal-planner-advanced/parsers.js";

const router = express.Router();

// Mounted at /meal-planner, so this only guards that prefix. A failed attempt is retried after a bounded backoff (it is not cached
// for the life of the process) and the response never carries driver detail: the previous handler returned `details: e.message`,
// which put database host names, SQL and driver text in the body of a public, unauthenticated-reachable response.
router.use(initGuard(advancedMealPlanningSchemaInit, {
  message: "Meal planner database schema is not ready",
  code: "meal_planner_advanced_unavailable",
}));

// ============================================================
// AI-POWERED MEAL RECOMMENDATIONS
// ============================================================

// Generate AI meal recommendations for user
router.post("/meal-recommendations/generate", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { targetDate, mealType } = req.body;

    // Fetch user's nutrition goals and preferences
    const [user] = await db.select().from(users).where(eq(users.id, userId));

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Get recent nutrition logs to identify gaps
    const recentLogs = await db
      .select()
      .from(nutritionLogs)
      .where(
        and(
          eq(nutritionLogs.userId, userId),
          gte(nutritionLogs.date, sql`NOW() - INTERVAL '7 days'`)
        )
      )
      .orderBy(desc(nutritionLogs.date));

    // Calculate nutritional gaps
    const totalCalories = recentLogs.reduce((sum, log) => sum + (log.calories || 0), 0);
    const avgDailyCalories = totalCalories / 7;
    const calorieGoal = user.dailyCalorieGoal || 2000;
    const calorieDifference = calorieGoal - avgDailyCalories;

    // Get recipes that match user's dietary restrictions
    const dietaryRestrictions = (user.dietaryRestrictions as string[]) || [];

    // Simple recommendation logic - in production, this would use ML
    const recommendedRecipes = await db
      .select()
      .from(recipes)
      .where(
        and(
          sql`
          ${recipes.calories} BETWEEN ${Math.max(0, calorieGoal / 4 - 200)}
          AND ${calorieGoal / 4 + 200}
        `,
          recipeVisibleToViewer(sql`${recipes.id}`, userId),
        )
      )
      .limit(10);

    // Create recommendations
    const recommendations = [];
    for (const recipe of recommendedRecipes) {
      const score = Math.random() * 0.3 + 0.7; // 0.7-1.0
      const reason = calorieDifference > 0
        ? `This meal helps you meet your ${calorieGoal} calorie goal`
        : "This meal provides balanced nutrition";

      const [recommendation] = await db
        .insert(mealRecommendations)
        .values({
          userId,
          recipeId: recipe.id,
          recommendationType: "nutritional_balance",
          targetDate: parseOptionalDate(targetDate),
          mealType,
          score: score.toFixed(2),
          reason,
          metadata: {
            calorieDifference,
            dietaryRestrictions,
          },
        })
        .returning();

      recommendations.push({
        ...recommendation,
        recipe,
      });
    }

    res.json({ recommendations });
  } catch (error) {
    console.error("Error generating meal recommendations:", error);
    res.status(500).json({ message: "Failed to generate recommendations" });
  }
});

// Get user's meal recommendations
router.get("/meal-recommendations", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { date, mealType, accepted, dismissed } = req.query;

    const whereConditions = [eq(mealRecommendations.userId, userId)];

    if (date) {
      whereConditions.push(eq(mealRecommendations.targetDate, parseDate(date)));
    }
    if (mealType) {
      whereConditions.push(eq(mealRecommendations.mealType, mealType as string));
    }
    if (hasDefinedQueryValue(accepted)) {
      whereConditions.push(eq(mealRecommendations.accepted, parseQueryBoolean(accepted)));
    }
    if (hasDefinedQueryValue(dismissed)) {
      whereConditions.push(eq(mealRecommendations.dismissed, parseQueryBoolean(dismissed)));
    }

    // A stored recommendation never keeps a recipe readable once the user can no longer see it.
    whereConditions.push(sql`(${mealRecommendations.recipeId} IS NULL OR ${recipeVisibleToViewer(sql`${mealRecommendations.recipeId}`, userId)})`);

    const recommendations = await db
      .select({
        recommendation: mealRecommendations,
        recipe: recipes,
      })
      .from(mealRecommendations)
      .leftJoin(recipes, eq(mealRecommendations.recipeId, recipes.id))
      .where(and(...whereConditions))
      .orderBy(desc(mealRecommendations.createdAt))
      .limit(50);

    res.json({ recommendations });
  } catch (error) {
    console.error("Error fetching meal recommendations:", error);
    res.status(500).json({ message: "Failed to fetch recommendations" });
  }
});

// Accept meal recommendation
router.patch("/meal-recommendations/:id/accept", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;

    const [updated] = await db
      .update(mealRecommendations)
      .set({ accepted: true })
      .where(and(eq(mealRecommendations.id, id), eq(mealRecommendations.userId, userId)))
      .returning();
    // Owner-scoped UPDATE: no row means not found, or not this member's. Answered 404 rather than 200 with nothing in it, which the
    // page read as success (write-path sweep M2).
    if (!updated) return res.status(404).json({ message: "Recommendation not found" });

    res.json({ recommendation: updated });
  } catch (error) {
    console.error("Error accepting recommendation:", error);
    res.status(500).json({ message: "Failed to accept recommendation" });
  }
});

// Dismiss meal recommendation
router.patch("/meal-recommendations/:id/dismiss", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;

    const [updated] = await db
      .update(mealRecommendations)
      .set({ dismissed: true })
      .where(and(eq(mealRecommendations.id, id), eq(mealRecommendations.userId, userId)))
      .returning();
    // Owner-scoped UPDATE: no row means not found, or not this member's. Answered 404 rather than 200 with nothing in it, which the
    // page read as success (write-path sweep M2).
    if (!updated) return res.status(404).json({ message: "Recommendation not found" });

    res.json({ recommendation: updated });
  } catch (error) {
    console.error("Error dismissing recommendation:", error);
    res.status(500).json({ message: "Failed to dismiss recommendation" });
  }
});

// ============================================================
// MEAL PREP SCHEDULING
// ============================================================

// Create meal prep schedule
router.post("/prep-schedules", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const {
      mealPlanId,
      prepDay,
      prepTime,
      batchRecipes,
      shoppingDay,
      notes,
      reminderEnabled,
      reminderTime,
    } = req.body;

    if (!prepDay) {
      return res.status(400).json({ message: "Prep day is required" });
    }

    const [schedule] = await db
      .insert(mealPrepSchedules)
      .values({
        userId,
        mealPlanId,
        prepDay,
        prepTime,
        batchRecipes: batchRecipes || [],
        shoppingDay,
        notes,
        reminderEnabled: reminderEnabled !== undefined ? reminderEnabled : true,
        reminderTime,
      })
      .returning();

    res.json({ schedule });
  } catch (error) {
    console.error("Error creating prep schedule:", error);
    res.status(500).json({ message: "Failed to create schedule" });
  }
});

// Get meal prep schedules
router.get("/prep-schedules", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { mealPlanId, completed } = req.query;

    const whereConditions = [eq(mealPrepSchedules.userId, userId)];

    if (mealPlanId) {
      whereConditions.push(eq(mealPrepSchedules.mealPlanId, mealPlanId as string));
    }
    if (hasDefinedQueryValue(completed)) {
      whereConditions.push(eq(mealPrepSchedules.completed, parseQueryBoolean(completed)));
    }

    const schedules = await db
      .select()
      .from(mealPrepSchedules)
      .where(and(...whereConditions))
      .orderBy(mealPrepSchedules.prepDay);

    res.json({ schedules });
  } catch (error) {
    console.error("Error fetching prep schedules:", error);
    res.status(500).json({ message: "Failed to fetch schedules" });
  }
});

// Mark prep schedule as completed
router.patch("/prep-schedules/:id/complete", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;

    const [updated] = await db
      .update(mealPrepSchedules)
      .set({
        completed: true,
        completedAt: new Date(),
      })
      .where(and(eq(mealPrepSchedules.id, id), eq(mealPrepSchedules.userId, userId)))
      .returning();
    // Owner-scoped UPDATE: no row means not found, or not this member's. Answered 404 rather than 200 with nothing in it, which the
    // page read as success (write-path sweep M2).
    if (!updated) return res.status(404).json({ message: "Prep schedule not found" });

    res.json({ schedule: updated });
  } catch (error) {
    console.error("Error completing schedule:", error);
    res.status(500).json({ message: "Failed to complete schedule" });
  }
});

// ============================================================
// LEFTOVERS TRACKING
// ============================================================

// Add leftover
router.post("/leftovers", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const {
      recipeId,
      recipeName,
      quantity,
      storedDate,
      expiryDate,
      storageLocation,
      notes,
    } = req.body;

    if (!recipeName || !storedDate) {
      return res.status(400).json({ message: "Recipe name and stored date are required" });
    }

    const [leftover] = await db
      .insert(leftovers)
      .values({
        userId,
        recipeId,
        recipeName,
        quantity,
        storedDate: parseDate(storedDate),
        expiryDate: parseOptionalDate(expiryDate),
        storageLocation,
        notes,
      })
      .returning();

    res.json({ leftover });
  } catch (error) {
    console.error("Error adding leftover:", error);
    res.status(500).json({ message: "Failed to add leftover" });
  }
});

// Get leftovers
router.get("/leftovers", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { expiringSoon, consumed } = req.query;

    const conditions = [eq(leftovers.userId, userId)];
    if (consumed === "false") conditions.push(eq(leftovers.consumed, false));

    const whereClause = toSingleOrAnd(conditions);

    const allLeftovers = await db
      .select()
      .from(leftovers)
      .where(whereClause)
      .orderBy(leftovers.expiryDate);

    const result = filterExpiringLeftovers(allLeftovers, expiringSoon);

    res.json({ leftovers: result });
  } catch (error) {
    console.error("Error fetching leftovers:", error);
    res.status(500).json({ message: "Failed to fetch leftovers" });
  }
});

// Get leftover repurposing suggestions
router.get("/leftovers/:id/suggestions", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;

    const [leftover] = await db
      .select()
      .from(leftovers)
      .where(
        and(
          eq(leftovers.id, id),
          eq(leftovers.userId, userId)
        )
      );

    if (!leftover) {
      return res.status(404).json({ message: "Leftover not found" });
    }

    // Simple suggestion logic - in production, use AI
    const suggestions = leftoverSuggestions;

    res.json({ leftover, suggestions });
  } catch (error) {
    console.error("Error getting leftover suggestions:", error);
    res.status(500).json({ message: "Failed to get suggestions" });
  }
});

// Mark leftover as consumed
router.patch("/leftovers/:id/consume", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;
    const { wasted, repurposedInto } = req.body;

    const [updated] = await db
      .update(leftovers)
      .set({
        consumed: true,
        consumedAt: new Date(),
        wasted: wasted || false,
        repurposedInto,
      })
      .where(
        and(
          eq(leftovers.id, id),
          eq(leftovers.userId, userId)
        )
      )
      .returning();
    // Owner-scoped UPDATE: no row means not found, or not this member's. Answered 404 rather than 200 with nothing in it, which the
    // page read as success (write-path sweep M2).
    if (!updated) return res.status(404).json({ message: "Leftover not found" });

    res.json({ leftover: updated });
  } catch (error) {
    console.error("Error consuming leftover:", error);
    res.status(500).json({ message: "Failed to consume leftover" });
  }
});

// ============================================================
// ENHANCED GROCERY LIST
// ============================================================

// Add grocery list item
router.post("/grocery-list", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const {
      mealPlanId,
      listName,
      ingredientName,
      quantity,
      unit,
      category,
      estimatedPrice,
      store,
      aisle,
      priority,
      isPantryItem,
      notes,
    } = req.body;

    if (!ingredientName) {
      return res.status(400).json({ message: "Ingredient name is required" });
    }

    const [item] = await db
      .insert(groceryListItems)
      .values({
        userId,
        mealPlanId,
        listName: listName || "My Grocery List",
        ingredientName,
        quantity,
        unit,
        category,
        estimatedPrice,
        store,
        aisle,
        priority: priority || "normal",
        isPantryItem: isPantryItem || false,
        notes,
      })
      .returning();

    res.json({ item });
  } catch (error) {
    console.error("Error adding grocery item:", error);
    res.status(500).json({ message: "Failed to add grocery item" });
  }
});

// Get grocery list
router.get("/grocery-list", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { mealPlanId, purchased } = req.query;

    const conditions = [eq(groceryListItems.userId, userId)];
    if (purchased === "false") conditions.push(eq(groceryListItems.purchased, false));
    if (mealPlanId) conditions.push(eq(groceryListItems.mealPlanId, mealPlanId as string));

    const whereClause = toSingleOrAnd(conditions);

    const items = await db
      .select()
      .from(groceryListItems)
      .where(whereClause)
      .orderBy(groceryListItems.category, groceryListItems.aisle);

    // Calculate budget summary
    const budget = calculateBudgetSummary(items);

    res.json({
      items,
      budget,
    });
  } catch (error) {
    console.error("Error fetching grocery list:", error);
    res.status(500).json({ message: "Failed to fetch grocery list" });
  }
});

// Get optimized grocery list (by store layout)
router.get("/grocery-list/optimized", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { store } = req.query;

    const items = await db
      .select()
      .from(groceryListItems)
      .where(
        and(
          eq(groceryListItems.userId, userId),
          eq(groceryListItems.purchased, false)
        )
      )
      .orderBy(groceryListItems.aisle, groceryListItems.category);

    const sortedGroups = groupItemsByCategoryAndSort(items);

    res.json({ grouped: sortedGroups });
  } catch (error) {
    console.error("Error optimizing grocery list:", error);
    res.status(500).json({ message: "Failed to optimize grocery list" });
  }
});

// Update grocery item (mark purchased, update price, etc)
//
// The body is parsed as a whole against a `.strict()` contract rather than cherry-picked from, so a
// payload naming a column outside that contract -- `userId`, `id`, `mealPlanId`, `createdAt`,
// `purchasedAt` -- is refused entirely and nothing is written. `purchasedAt` is the server's own
// value, derived from the validated `purchased` flag.
router.patch("/grocery-list/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;
    const parsed = groceryListItemPatchSchema.parse(req.body ?? {});
    const patch = toGroceryListItemPatch(parsed, new Date());

    const [updated] = await db
      .update(groceryListItems)
      .set(patch)
      .where(
        and(
          eq(groceryListItems.id, id),
          eq(groceryListItems.userId, userId)
        )
      )
      .returning();

    if (!updated) {
      return res.status(404).json({ message: "Grocery item not found" });
    }

    res.json({ item: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ message: error.issues[0]?.message, errors: error.issues });
    }
    console.error("Error updating grocery item:", error);
    res.status(500).json({ message: "Failed to update item" });
  }
});

// Delete grocery item
router.delete("/grocery-list/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;

    await db
      .delete(groceryListItems)
      .where(
        and(
          eq(groceryListItems.id, id),
          eq(groceryListItems.userId, userId)
        )
      );

    res.json({ message: "Item deleted" });
  } catch (error) {
    console.error("Error deleting grocery item:", error);
    res.status(500).json({ message: "Failed to delete item" });
  }
});

// ============================================================
// PANTRY INTEGRATION
// ============================================================

// Add pantry items to grocery list (items running low)
router.post("/grocery-list/from-pantry", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { threshold = 1 } = req.body;

    // The caller's own pantry items that are running low or below threshold. The OR is parenthesised on purpose: drizzle's `and()`
    // does not wrap its parts, so without them this read `(user_id = caller AND quantity <= threshold) OR is_running_low`, which
    // copied EVERY member's running-low items into the caller's list and answered them (2026-12-27, `…KhTBPn`;
    // grocery-from-pantry-privacy.postgres.test.ts).
    const lowPantryItems = await db
      .select()
      .from(pantryItems)
      .where(
        and(
          eq(pantryItems.userId, userId),
          sql`(${pantryItems.quantity} <= ${threshold} OR ${pantryItems.isRunningLow} = true)`
        )
      );

    const addedItems = [];

    for (const pantryItem of lowPantryItems) {
      // Check if already in grocery list and not purchased
      const [existing] = await db
        .select()
        .from(groceryListItems)
        .where(
          and(
            eq(groceryListItems.userId, userId),
            eq(groceryListItems.ingredientName, pantryItem.name),
            eq(groceryListItems.purchased, false)
          )
        );

      if (!existing) {
        const [newItem] = await db
          .insert(groceryListItems)
          .values({
            userId,
            ingredientName: pantryItem.name,
            quantity: String(Math.max(1, (pantryItem.quantity || 0) * 2)),
            unit: pantryItem.unit,
            category: pantryItem.category,
            isPantryItem: true,
            notes: "Auto-added from pantry (running low)",
          })
          .returning();

        addedItems.push(newItem);
      }
    }

    res.json({ added: addedItems, count: addedItems.length });
  } catch (error) {
    console.error("Error adding pantry items to grocery list:", error);
    res.status(500).json({ message: "Failed to add pantry items" });
  }
});

// ============================================================
// FAMILY MEAL PROFILES
// ============================================================

// Create family meal profile
/**
 * Paused (GPT, #1967, 2026-12-26 21:38 UTC). The create took any `familyMemberId` without checking whose it was, and the list below joined
 * `family_members` on that id, so a member could have read another member's family member (name, date of birth, notes). It also cannot
 * succeed as written: it sends four properties `family_meal_profiles` does not have (GPT's read-only read of production confirms they are
 * not columns) and never sets its NOT NULL `name`, so every call was a 500. No client calls it. GPT's aggregate read found 0 profiles and
 * 0 cross-owner links in production. It answers 503 and writes nothing; the handler below is kept, with an owner check, so that resuming
 * is a deliberate change.
 */
export const FAMILY_MEAL_PROFILE_CREATE_PAUSED = "FAMILY_MEAL_PROFILE_CREATE_PAUSED";
const familyMealProfileCreatePaused = true;

router.post("/family-profiles", requireAuth, async (req: Request, res: Response) => {
  if (familyMealProfileCreatePaused) {
    return res.status(503).json({
      code: FAMILY_MEAL_PROFILE_CREATE_PAUSED,
      message: "Creating family meal profiles is paused. Nothing was saved.",
    });
  }
  try {
    const userId = req.user!.id;
    const {
      familyMemberId,
      dietaryRestrictions,
      allergies,
      preferences,
      dislikedFoods,
      goals,
    } = req.body;

    if (!familyMemberId) {
      return res.status(400).json({ message: "Family member ID is required" });
    }
    // Only the caller's own family member; a missing one and another member's answer the same.
    const [ownMember] = await db.select({ id: familyMembers.id }).from(familyMembers)
      .where(and(eq(familyMembers.id, String(familyMemberId)), eq(familyMembers.userId, userId))).limit(1);
    if (!ownMember) {
      return res.status(404).json({ message: "Family member not found" });
    }

    const [profile] = await db
      .insert(familyMealProfiles)
      .values({
        userId,
        familyMemberId,
        dietaryRestrictions: dietaryRestrictions || [],
        allergies: allergies || [],
        preferences: preferences || [],
        dislikedFoods: dislikedFoods || [],
        goals: goals || {},
        isActive: true,
      })
      .returning();

    res.json({ profile });
  } catch (error) {
    console.error("Error creating family profile:", error);
    res.status(500).json({ message: "Failed to create profile" });
  }
});

// Get family meal profiles
router.get("/family-profiles", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;

    const profiles = await db
      .select({
        profile: familyMealProfiles,
        familyMember: familyMembers,
      })
      .from(familyMealProfiles)
      // Only ever the caller's own family member: a profile that points at anyone else's (none can be made now, but a row may predate
      // the pause) lists with `familyMember: null` and `familyMemberId: null`, and discloses nothing, not even the other id.
      .leftJoin(
        familyMembers,
        and(eq(familyMealProfiles.familyMemberId, familyMembers.id), eq(familyMembers.userId, userId))
      )
      .where(
        and(
          eq(familyMealProfiles.userId, userId),
          eq(familyMealProfiles.isActive, true)
        )
      );

    // A link that did not pass the owner-bound join is not answered (GPT on #1969): the stored row is unchanged.
    res.json({
      profiles: profiles.map((row) => (row.familyMember ? row : { ...row, profile: { ...row.profile, familyMemberId: null } })),
    });
  } catch (error) {
    console.error("Error fetching family profiles:", error);
    res.status(500).json({ message: "Failed to fetch family profiles" });
  }
});

// Update family meal profile
//
// Same shape as the grocery patch above: a `.strict()` contract covering the profile's own editable
// fields, so ownership (`userId`), identity (`id`), the `familyMemberId` this profile describes, and
// `createdAt` cannot be written by a caller.
router.patch("/family-profiles/:id", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;
    const parsed = familyMealProfilePatchSchema.parse(req.body ?? {});
    const patch = toFamilyMealProfilePatch(parsed);

    const [updated] = await db
      .update(familyMealProfiles)
      .set(patch)
      .where(
        and(
          eq(familyMealProfiles.id, id),
          eq(familyMealProfiles.userId, userId)
        )
      )
      .returning();

    if (!updated) {
      return res.status(404).json({ message: "Family profile not found" });
    }

    res.json({ profile: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ message: error.issues[0]?.message, errors: error.issues });
    }
    console.error("Error updating family profile:", error);
    res.status(500).json({ message: "Failed to update family profile" });
  }
});

// ============================================================
// GROCERY LIST SAVINGS REPORT
// ============================================================

// Get grocery list savings report
router.get("/grocery-list/savings-report", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { startDate, endDate } = req.query;

    // Get all grocery list items within date range
    const conditions = [eq(groceryListItems.userId, userId)];
    if (startDate) conditions.push(gte(groceryListItems.createdAt, parseDate(startDate)));
    if (endDate) conditions.push(lte(groceryListItems.createdAt, parseDate(endDate)));

    const whereClause = toSingleOrAnd(conditions);

    const items = await db
      .select()
      .from(groceryListItems)
      .where(whereClause);

    const report = calculateSavingsReport(items);
    res.json(report);
  } catch (error) {
    console.error("Error generating savings report:", error);
    res.status(500).json({ message: "Failed to generate report" });
  }
});

// ============================================================
// ACHIEVEMENTS SYSTEM
// ============================================================

// Check and award meal planning achievements (called periodically or on actions)
async function checkAchievements(userId: string) {
  try {
    // Get user progress
    const completedPlans = await db
      .select()
      .from(userMealPlanProgress)
      .where(
        and(
          eq(userMealPlanProgress.userId, userId),
          eq(userMealPlanProgress.completed, true)
        )
      );

    // Get all achievements
    const allAchievements = await db.select().from(mealPlanAchievements);

    // Check each achievement
    for (const achievement of allAchievements) {
      const req = achievement.requirement as { type: string; threshold: number };

      let progress = 0;
      if (req.type === "plans_completed") {
        progress = completedPlans.length;
      }

      // Check if user already has this achievement
      const [existing] = await db
        .select()
        .from(userMealPlanAchievements)
        .where(
          and(
            eq(userMealPlanAchievements.userId, userId),
            eq(userMealPlanAchievements.achievementId, achievement.id)
          )
        );

      if (!existing) {
        // Create new achievement tracking
        await db.insert(userMealPlanAchievements).values({
          userId,
          achievementId: achievement.id,
          progress,
          completed: progress >= req.threshold,
          completedAt: progress >= req.threshold ? new Date() : null,
        });
      } else if (!existing.completed && progress >= req.threshold) {
        // Update to completed
        await db
          .update(userMealPlanAchievements)
          .set({
            progress,
            completed: true,
            completedAt: new Date(),
          })
          .where(eq(userMealPlanAchievements.id, existing.id));
      }
    }
  } catch (error) {
    console.error("Error checking achievements:", error);
  }
}

// ============================================================
// MISSING GROCERY LIST ROUTES (needed by NutritionMealPlanner)
// ============================================================

// Toggle purchased status on a grocery item
// PATCH /api/meal-planner/grocery-list/:id/purchase
// Body: { toggle?: boolean, actualPrice?: number }
router.patch("/grocery-list/:id/purchase", requireAuth, async (req: Request, res: Response) => {
  try {
    await ensureAdvancedMealPlanningSchema();

    const userId = req.user!.id;
    const { id } = req.params;
    const { actualPrice, toggle } = req.body;

    // Fetch current state so we can toggle
    let purchased = true;
    if (toggle) {
      const [current] = await db
        .select()
        .from(groceryListItems)
        .where(and(eq(groceryListItems.id, id), eq(groceryListItems.userId, userId)))
        .limit(1);

      if (!current) {
        return res.status(404).json({ message: "Grocery item not found" });
      }
      purchased = !current.purchased;
    }

    const [updated] = await db
      .update(groceryListItems)
      .set({
        purchased,
        purchasedAt: purchased ? new Date() : null,
        ...(actualPrice != null ? { actualPrice } : {}),
      })
      .where(and(eq(groceryListItems.id, id), eq(groceryListItems.userId, userId)))
      .returning();

    if (!updated) {
      return res.status(404).json({ message: "Grocery item not found" });
    }

    res.json({ item: updated });
  } catch (error) {
    console.error("Error toggling grocery item purchase:", error);
    res.status(500).json({ message: "Failed to update item" });
  }
});

// Cross-check grocery list against pantry and mark items already owned
// POST /api/meal-planner/grocery-list/check-pantry
router.post("/grocery-list/check-pantry", requireAuth, async (req: Request, res: Response) => {
  try {
    await ensureAdvancedMealPlanningSchema();

    const userId = req.user!.id;

    const groceryItems = await db
      .select()
      .from(groceryListItems)
      .where(and(eq(groceryListItems.userId, userId), eq(groceryListItems.purchased, false)));

    const pantry = await db
      .select()
      .from(pantryItems)
      .where(eq(pantryItems.userId, userId));

    let matched = 0;

    for (const grocery of groceryItems) {
      const gName = (grocery.ingredientName || "").toLowerCase().trim();
      if (!gName) continue;

      const inPantry = pantry.some((p) => {
        const pName = (p.name || "").toLowerCase().trim();
        return pName && (pName.includes(gName) || gName.includes(pName));
      });

      if (inPantry && !grocery.isPantryItem) {
        await db
          .update(groceryListItems)
          .set({ isPantryItem: true })
          .where(and(eq(groceryListItems.id, grocery.id), eq(groceryListItems.userId, userId)));
        matched++;
      }
    }

    res.json({ message: "Pantry check complete", matched });
  } catch (error) {
    console.error("Error checking pantry against grocery list:", error);
    res.status(500).json({ message: "Failed to check pantry" });
  }
});

// ============================================================
// PREMIUM TRACKING ROUTES
// ============================================================

router.get("/streak", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const [streak] = await db.select().from(mealStreaks).where(eq(mealStreaks.userId, userId)).limit(1);

    res.json(serializeStreak(streak));
  } catch (error) {
    console.error("Error fetching streak:", error);
    res.status(500).json({ message: "Failed to fetch streak" });
  }
});

router.post("/streak/log", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const date = parseDayStartDate(req.body?.date);
    if (!date) {
      return res.status(400).json({ message: "Invalid date" });
    }

    const [existing] = await db.select().from(mealStreaks).where(eq(mealStreaks.userId, userId)).limit(1);

    const { currentStreak, longestStreak } = calculateUpdatedStreak(existing, date);

    if (existing) {
      await db.update(mealStreaks).set({
        currentStreak,
        longestStreak,
        lastLoggedDate: toIsoDateString(date),
        updatedAt: new Date(),
      }).where(eq(mealStreaks.id, existing.id));
    } else {
      await db.insert(mealStreaks).values({
        userId,
        currentStreak: 1,
        longestStreak: 1,
        lastLoggedDate: toIsoDateString(date),
        updatedAt: new Date(),
      });
    }

    res.json({ currentStreak, longestStreak });
  } catch (error) {
    console.error("Error logging streak:", error);
    res.status(500).json({ message: "Failed to log streak" });
  }
});

router.get("/body-metrics", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const limit = parseClampedNumber(req.query.limit, 30, 1, 100);

    const metrics = await db
      .select()
      .from(bodyMetrics)
      .where(eq(bodyMetrics.userId, userId))
      .orderBy(desc(bodyMetrics.date))
      .limit(limit);

    res.json({ metrics });
  } catch (error) {
    console.error("Error fetching body metrics:", error);
    res.status(500).json({ message: "Failed to fetch body metrics" });
  }
});

router.post("/body-metrics", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { date, weight, bodyFatPct, waistIn, hipIn } = parseBodyMetricInput(req.body);

    if (!date || Number.isNaN(parseDate(date).getTime())) {
      return res.status(400).json({ message: "Invalid date" });
    }
    if (!Number.isFinite(weight) || weight <= 0) {
      return res.status(400).json({ message: "weightLbs is required" });
    }

    const [metric] = await db.insert(bodyMetrics).values({
      userId,
      date: String(date),
      weightLbs: String(weight),
      bodyFatPct,
      waistIn,
      hipIn,
      createdAt: new Date(),
    }).returning();

    res.status(201).json({ metric });
  } catch (error) {
    console.error("Error creating body metric:", error);
    res.status(500).json({ message: "Failed to create body metric" });
  }
});

router.get("/history", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const meals = await db
      .select()
      .from(mealFavorites)
      .where(eq(mealFavorites.userId, userId))
      .orderBy(desc(mealFavorites.isFavorite), desc(mealFavorites.lastUsed))
      .limit(20);

    res.json({
      meals: mapMealHistory(meals),
    });
  } catch (error) {
    console.error("Error fetching meal history:", error);
    res.status(500).json({ message: "Failed to fetch meal history" });
  }
});

router.post("/history/favorite", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const mealName = parseTrimmedString(req.body?.mealName);
    const isFavorite = parseBodyBoolean(req.body?.isFavorite);
    if (!mealName) return res.status(400).json({ message: "mealName is required" });

    const [existing] = await db.select().from(mealFavorites).where(and(eq(mealFavorites.userId, userId), eq(mealFavorites.mealName, mealName))).limit(1);

    if (existing) {
      await db.update(mealFavorites).set({ isFavorite }).where(eq(mealFavorites.id, existing.id));
    } else {
      await db.insert(mealFavorites).values({ userId, mealName, isFavorite, timesLogged: 0, lastUsed: new Date() });
    }

    res.json({ success: true });
  } catch (error) {
    console.error("Error updating favorite status:", error);
    res.status(500).json({ message: "Failed to update favorite status" });
  }
});

router.get("/water", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const date = parseString(req.query.date, toIsoDateString(new Date()));

    let [log] = await db.select().from(waterLogs).where(and(eq(waterLogs.userId, userId), eq(waterLogs.date, date))).limit(1);

    if (!log) {
      const latest = await db.select().from(waterLogs).where(eq(waterLogs.userId, userId)).orderBy(desc(waterLogs.updatedAt)).limit(1);
      const target = latest[0]?.dailyTarget || 8;
      [log] = await db.insert(waterLogs).values({ userId, date, glassesLogged: 0, dailyTarget: target, updatedAt: new Date() }).returning();
    }

    res.json(serializeWaterLog(log));
  } catch (error) {
    console.error("Error fetching water log:", error);
    res.status(500).json({ message: "Failed to fetch water log" });
  }
});

router.post("/water", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const date = parseString(req.body?.date);
    const glassesLogged = parseNumber(req.body?.glassesLogged);
    if (!date) return res.status(400).json({ message: "date is required" });

    const [existing] = await db.select().from(waterLogs).where(and(eq(waterLogs.userId, userId), eq(waterLogs.date, date))).limit(1);

    let log;
    if (existing) {
      [log] = await db.update(waterLogs).set({ glassesLogged, updatedAt: new Date() }).where(eq(waterLogs.id, existing.id)).returning();
    } else {
      const latest = await db.select().from(waterLogs).where(eq(waterLogs.userId, userId)).orderBy(desc(waterLogs.updatedAt)).limit(1);
      [log] = await db.insert(waterLogs).values({ userId, date, glassesLogged, dailyTarget: latest[0]?.dailyTarget || 8, updatedAt: new Date() }).returning();
    }

    res.json(serializeWaterLog(log));
  } catch (error) {
    console.error("Error saving water log:", error);
    res.status(500).json({ message: "Failed to save water log" });
  }
});

router.patch("/water/target", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const dailyTarget = parseMinimumNumber(req.body?.dailyTarget, 8, 1);

    await db.update(waterLogs).set({ dailyTarget, updatedAt: new Date() }).where(eq(waterLogs.userId, userId));

    const today = toIsoDateString(new Date());
    const [existingToday] = await db.select().from(waterLogs).where(and(eq(waterLogs.userId, userId), eq(waterLogs.date, today))).limit(1);
    if (!existingToday) {
      await db.insert(waterLogs).values({ userId, date: today, glassesLogged: 0, dailyTarget, updatedAt: new Date() });
    }

    res.json({ dailyTarget });
  } catch (error) {
    console.error("Error updating water target:", error);
    res.status(500).json({ message: "Failed to update water target" });
  }
});

export default router;
