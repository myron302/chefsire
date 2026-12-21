// server/routes/suggestions.ts
import { filterVisibleRecipeIds, recipeVisibleToViewer } from "../lib/recipe-visibility";
import { Router } from "express";
import { and, eq, desc, gte, lte, sql } from "drizzle-orm";
import { db } from "../db";
import { aiSuggestions, recipes, customDrinks, userDrinkStats, nutritionLogs, users } from "../../shared/schema";
import { requireAuth } from "../middleware";
import { hideServerError } from "../lib/server-error";

const router = Router();

/**
 * A stored suggestion that points at a recipe is only as visible as that recipe is RIGHT NOW. Its title and reason were written from
 * the recipe (they embed its title), so an inaccessible suggestion is dropped whole -- never trimmed, never returned -- and the
 * stored row is left untouched as history. Suggestions with no recipe (drinks, nutrition, etc.) pass through unchanged.
 */
async function onlyCurrentlyVisible<T extends { recipeId?: string | null }>(rows: T[], userId: string): Promise<T[]> {
  const ids = rows.map((row) => row.recipeId).filter(Boolean) as string[];
  if (!ids.length) return rows;
  const visible = await filterVisibleRecipeIds(ids, userId);
  return rows.filter((row) => !row.recipeId || visible.has(row.recipeId));
}

/** Matches a suggestion whose recipe (if any) the user can still see; recipe-less suggestions always match. */
const suggestionRecipeStillVisible = (userId: string) => recipeVisibleToViewer(sql`${aiSuggestions.recipeId}`, userId);

// GET /api/suggestions/today - Get today's AI suggestions
router.get("/today", requireAuth, async (req, res) => {
  try {
    const userId = req.user!.id;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const suggestions = await db
      .select()
      .from(aiSuggestions)
      .where(
        and(
          eq(aiSuggestions.userId, userId),
          gte(aiSuggestions.date, today),
          eq(aiSuggestions.dismissed, false)
        )
      )
      .orderBy(desc(aiSuggestions.createdAt));

    // Generate only when nothing is stored for today. A stored suggestion that merely became inaccessible is hidden, not replaced,
    // so losing access to a recipe does not make this endpoint mint new suggestions on every request.
    if (suggestions.length === 0) {
      const generated = await generateDailySuggestions(userId);
      return res.json({ suggestions: await onlyCurrentlyVisible(generated, userId) });
    }

    return res.json({ suggestions: await onlyCurrentlyVisible(suggestions, userId) });
  } catch (error: any) {
    return res.status(500).json({ error: hideServerError(req, error, "Server error") });
  }
});

// POST /api/suggestions/:id/accept - Mark suggestion as accepted (user made the drink)
router.post("/:id/accept", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user!.id;

    const [updated] = await db
      .update(aiSuggestions)
      .set({
        accepted: true,
        acceptedAt: new Date(),
        viewed: true,
        viewedAt: new Date(),
      })
      // Visibility is part of the UPDATE's own predicate, so access is evaluated at the moment of the write, not before it.
      .where(and(eq(aiSuggestions.id, id), eq(aiSuggestions.userId, userId), suggestionRecipeStillVisible(userId)))
      .returning();

    if (!updated) {
      return res.status(404).json({ error: "Suggestion not found" });
    }

    return res.json({ suggestion: updated });
  } catch (error: any) {
    return res.status(500).json({ error: hideServerError(req, error, "Server error") });
  }
});

// POST /api/suggestions/:id/dismiss - Dismiss a suggestion
router.post("/:id/dismiss", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user!.id;

    const [updated] = await db
      .update(aiSuggestions)
      .set({
        dismissed: true,
        dismissedAt: new Date(),
        viewed: true,
        viewedAt: new Date(),
      })
      // Visibility is part of the UPDATE's own predicate, so access is evaluated at the moment of the write, not before it.
      .where(and(eq(aiSuggestions.id, id), eq(aiSuggestions.userId, userId), suggestionRecipeStillVisible(userId)))
      .returning();

    if (!updated) {
      return res.status(404).json({ error: "Suggestion not found" });
    }

    return res.json({ suggestion: updated });
  } catch (error: any) {
    return res.status(500).json({ error: hideServerError(req, error, "Server error") });
  }
});

// POST /api/suggestions/generate - Manually trigger suggestion generation
router.post("/generate", requireAuth, async (req, res) => {
  try {
    const userId = req.user!.id;
    const suggestions = await generateDailySuggestions(userId);
    return res.json({ suggestions: await onlyCurrentlyVisible(suggestions, userId) });
  } catch (error: any) {
    return res.status(500).json({ error: hideServerError(req, error, "Server error") });
  }
});

// Helper function to generate AI suggestions
async function generateDailySuggestions(userId: string) {
  const today = new Date();
  const suggestions = [];

  // Get user stats and preferences
  const [userStats] = await db
    .select()
    .from(userDrinkStats)
    .where(eq(userDrinkStats.userId, userId))
    .limit(1);

  const [userData] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  // Get recent nutrition logs to check for gaps
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 7);
  const recentLogs = await db
    .select()
    .from(nutritionLogs)
    .where(
      and(
        eq(nutritionLogs.userId, userId),
        gte(nutritionLogs.date, weekAgo)
      )
    );

  // Calculate hour of day for time-based suggestions
  const hour = today.getHours();

  // 1. Morning drink suggestion (6am - 11am)
  if (hour >= 6 && hour < 11) {
    const [morningRecipe] = await db
      .select()
      .from(recipes)
      .where(and(eq(recipes.difficulty, "Easy"), recipeVisibleToViewer(sql`${recipes.id}`, userId)))
      .limit(1)
      .offset(Math.floor(Math.random() * 10));

    if (morningRecipe) {
      suggestions.push({
        userId,
        date: today,
        suggestionType: "morning_drink",
        recipeId: morningRecipe.id,
        title: `Start your day with ${morningRecipe.title}`,
        reason: "Perfect morning energy boost to kickstart your day",
        confidence: 0.85,
        metadata: {
          timeOfDay: "morning",
        },
      });
    }
  }

  // 2. Nutrition gap suggestion
  if (recentLogs.length > 0) {
    const avgProtein = recentLogs.reduce((sum, log) => sum + (parseFloat(String(log.protein)) || 0), 0) / recentLogs.length;
    const targetProtein = userData?.macroGoals?.protein || 150;

    if (avgProtein < targetProtein * 0.7) {
      // User is low on protein
      const [proteinRecipe] = await db
        .select()
        .from(recipes)
        .where(and(eq(recipes.difficulty, "Easy"), recipeVisibleToViewer(sql`${recipes.id}`, userId)))
        .limit(1)
        .offset(Math.floor(Math.random() * 5));

      if (proteinRecipe) {
        suggestions.push({
          userId,
          date: today,
          suggestionType: "nutrition_gap",
          recipeId: proteinRecipe.id,
          title: `Boost your protein with ${proteinRecipe.title}`,
          reason: `You've been averaging ${avgProtein.toFixed(0)}g protein/day. Let's get you closer to your ${targetProtein}g goal!`,
          confidence: 0.92,
          metadata: {
            nutritionGap: {
              nutrient: "protein",
              current: avgProtein,
              target: targetProtein,
            },
          },
        });
      }
    }
  }

  // 3. Streak motivation (if they have a streak)
  if (userStats && userStats.currentStreak > 2) {
    const [streakRecipe] = await db
      .select()
      .from(recipes)
      .where(recipeVisibleToViewer(sql`${recipes.id}`, userId))
      .limit(1)
      .offset(Math.floor(Math.random() * 20));

    if (streakRecipe) {
      suggestions.push({
        userId,
        date: today,
        suggestionType: "mood_based",
        recipeId: streakRecipe.id,
        title: `Keep your ${userStats.currentStreak}-day streak alive!`,
        reason: `You're on fire! Try ${streakRecipe.title} to maintain your momentum`,
        confidence: 0.88,
        metadata: {
          mood: "motivated",
          recentActivity: "streak",
        },
      });
    }
  }

  // Insert all suggestions
  if (suggestions.length > 0) {
    const inserted = await db.insert(aiSuggestions).values(suggestions).returning();
    return inserted;
  }

  return [];
}

export default router;
