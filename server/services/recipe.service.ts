import { searchTrigramEnabled, searchTerm, literalContains, trigramMatch, trigramOrder } from "../lib/search-trigram";
// server/services/recipe.service.ts
import { eq, desc, and, or, sql, ilike, inArray } from "drizzle-orm";
import { recipes, posts, users, type Recipe, type InsertRecipe, type PostWithUser } from "@shared/schema";
import { recipeVisibleToViewer } from "../lib/recipe-visibility";
import { outboundSignal } from "../lib/outbound-timeout";

/**
 * RecipeService - Handles all recipe-related database operations
 */
export class RecipeService {
  private static parseExternalRecipeRef(externalRecipeId: string): { source: string; externalId: string } | null {
    const normalized = typeof externalRecipeId === "string" ? externalRecipeId.trim() : "";
    const match = normalized.match(/^([a-z0-9-]+)_(.+)$/i);
    if (!match) return null;
    const source = match[1].toLowerCase();
    const externalId = match[2].trim();
    if (!externalId) return null;
    return { source, externalId };
  }

  private static pickCanonicalRecipe<T extends { id: string; createdAt?: Date | string | null }>(
    rows: T[]
  ): T | null {
    if (!Array.isArray(rows) || rows.length === 0) return null;

    return [...rows].sort((a, b) => {
      const aCreatedAt = a.createdAt ? new Date(a.createdAt).getTime() : Number.POSITIVE_INFINITY;
      const bCreatedAt = b.createdAt ? new Date(b.createdAt).getTime() : Number.POSITIVE_INFINITY;
      if (aCreatedAt !== bCreatedAt) return aCreatedAt - bCreatedAt;
      return a.id.localeCompare(b.id);
    })[0];
  }

  /**
   * Get recipe by ID
   */
  static async getRecipe(db: any, id: string): Promise<Recipe | undefined> {
    const result = await db.select().from(recipes).where(eq(recipes.id, id)).limit(1);
    return result[0];
  }

  /**
   * Get recipe by post ID
   */
  static async getRecipeByPostId(db: any, postId: string): Promise<Recipe | undefined> {
    const result = await db.select().from(recipes).where(eq(recipes.postId, postId)).limit(1);
    return result[0];
  }

  /**
   * Create a new recipe
   */
  static async createRecipe(db: any, insertRecipe: InsertRecipe): Promise<Recipe> {
    const result = await db.insert(recipes).values(insertRecipe).returning();
    return result[0];
  }

  /**
   * Update recipe
   */
  static async updateRecipe(db: any, id: string, updates: Partial<Recipe>): Promise<Recipe | undefined> {
    const result = await db.update(recipes).set(updates).where(eq(recipes.id, id)).returning();
    return result[0];
  }

  /**
   * Get trending recipes
   */
  static async getTrendingRecipes(
    db: any,
    limit = 5
  ): Promise<(Recipe & { post: PostWithUser })[]> {
    const result = await db
      .select({ recipe: recipes, post: posts, user: users })
      .from(recipes)
      .innerJoin(posts, eq(recipes.postId, posts.id))
      .innerJoin(users, eq(posts.userId, users.id))
      .orderBy(desc(posts.likesCount))
      .limit(limit);

    return result.map((row) => ({
      ...row.recipe,
      post: { ...row.post, user: row.user },
    }));
  }

  /**
   * Search local recipes
   */
  static async searchLocalRecipes(
    db: any,
    searchParams: {
      q?: string;
      cuisines?: string[];
      diets?: string[];
      mealTypes?: string[];
      pageSize?: number;
      offset?: number;
      viewerId?: string | null;
    }
  ): Promise<any[]> {
    try {
      const enabled = searchTrigramEnabled();
      const q = enabled && searchParams.q ? searchTerm(searchParams.q) : searchParams.q;
      let query = db.select().from(recipes);
      // Club-created recipes are visible per the club's privacy; merely being shared into a club changes nothing.
      const conditions: any[] = [recipeVisibleToViewer(sql`${recipes.id}`, searchParams.viewerId)];

      // The structured filters, applied to ChefSire recipes as to TheMealDB's. Before this they were accepted and ignored, so a
      // ChefSire recipe appeared under any "Filtered by" choice (Greptile, #1893). `recipes` holds a cuisine and a meal type, matched
      // case-insensitively like TheMealDB's area and category. It holds no diet at all, so a diet choice matches no ChefSire recipe
      // rather than all of them.
      const wanted = (list?: string[]) => (list || []).map((v) => String(v).trim().toLowerCase()).filter(Boolean);
      const cuisines = wanted(searchParams.cuisines);
      const mealTypes = wanted(searchParams.mealTypes);
      if (wanted(searchParams.diets).length) return [];
      if (cuisines.length) conditions.push(inArray(sql<string>`lower(trim(${recipes.cuisine}))`, cuisines));
      if (mealTypes.length) conditions.push(inArray(sql<string>`lower(trim(${recipes.mealType}))`, mealTypes));

      if (searchParams.q) {
        const pattern = enabled ? literalContains(q!) : `%${searchParams.q}%`;
        conditions.push(
          or(
            enabled ? trigramMatch(recipes.title, q!) : ilike(recipes.title, pattern),
            sql`${recipes.ingredients}::text ILIKE ${pattern}`,
            sql`${recipes.instructions}::text ILIKE ${pattern}`
          )!
        );
      }

      if (conditions.length > 0) {
        // @ts-expect-error drizzle typing
        query = query.where(and(...conditions));
      }

      if (enabled && q) query = query.orderBy(...trigramOrder([recipes.title], q), recipes.id);
      const results = await query
        .limit(searchParams.pageSize || 24)
        .offset(searchParams.offset || 0);

      return results.map(RecipeService.localRecipeRow);
    } catch (error) {
      console.error("Local recipe search error:", error);
      return [];
    }
  }

  /**
   * ChefSire's own recipes with no search term, as a finite list: the visible rows that match the structured filters, in one fixed
   * order (title, then id), one page at a time, with the true number of matching rows.
   *
   * This is what the Recipes list shows when the source is ChefSire only (or the provider is switched off). Before it, that list was
   * served by the provider-mixing branch of `searchRecipes`: up to three recipes picked at random from an arbitrary ten, only those
   * with a picture, nothing at all unless three such existed, `pageSize` ignored and every later page empty (GPT, #1536, 2026-12-26
   * 03:38 ET). With `random`, the same visible rows come in random order instead: the "Random" button's sample, at most `pageSize`.
   *
   * Unlike `searchLocalRecipes`, a database failure is thrown, not answered as "no recipes": an empty list with a total of 0 would
   * be a made-up answer.
   */
  static async browseLocalRecipes(
    db: any,
    params: {
      cuisines?: string[];
      diets?: string[];
      mealTypes?: string[];
      pageSize: number;
      offset: number;
      viewerId?: string | null;
      random?: boolean;
    }
  ): Promise<{ total: number; recipes: any[] }> {
    const wanted = (list?: string[]) => (list || []).map((v) => String(v).trim().toLowerCase()).filter(Boolean);
    // As in searchLocalRecipes: `recipes` records no diet, so a diet choice matches no ChefSire recipe.
    if (wanted(params.diets).length) return { total: 0, recipes: [] };
    const conditions: any[] = [recipeVisibleToViewer(sql`${recipes.id}`, params.viewerId)];
    const cuisines = wanted(params.cuisines);
    const mealTypes = wanted(params.mealTypes);
    if (cuisines.length) conditions.push(inArray(sql<string>`lower(trim(${recipes.cuisine}))`, cuisines));
    if (mealTypes.length) conditions.push(inArray(sql<string>`lower(trim(${recipes.mealType}))`, mealTypes));
    const where = and(...conditions);

    const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(recipes).where(where);
    const rows = await db
      .select()
      .from(recipes)
      .where(where)
      .orderBy(...(params.random ? [sql`random()`] : [recipes.title, recipes.id]))
      .limit(params.pageSize)
      .offset(params.random ? 0 : params.offset);
    return { total: Number(total), recipes: rows.map(RecipeService.localRecipeRow) };
  }

  private static localRecipeRow(recipe: any) {
    return {
      id: recipe.id,
      title: recipe.title,
      ingredients: recipe.ingredients,
      instructions: recipe.instructions,
      cookTime: recipe.cookTime,
      servings: recipe.servings,
      difficulty: recipe.difficulty,
      nutrition: recipe.nutrition,
      calories: recipe.calories,
      protein: recipe.protein,
      carbs: recipe.carbs,
      fat: recipe.fat,
      fiber: recipe.fiber,
      source: "local",
      imageUrl: recipe.imageUrl,
      cuisine: recipe.cuisine,
      mealType: recipe.mealType,
      averageRating: recipe.averageRating,
      reviewCount: recipe.reviewCount,
    };
  }

  /**
   * Get recipes based on pantry items
   * This includes intelligent matching and scoring
   */
  static async getRecipesFromPantryItems(
    db: any,
    pantryItems: any[],
    options: {
      requireAllIngredients?: boolean;
      maxMissingIngredients?: number;
      limit?: number;
    } = {}
  ): Promise<any[]> {
    const {
      requireAllIngredients = false,
      maxMissingIngredients = 3,
      limit = 20,
    } = options;

    if (pantryItems.length === 0) return [];

    const allRecipes = await db
      .select({ recipe: recipes, post: posts, user: users })
      .from(recipes)
      .innerJoin(posts, eq(recipes.postId, posts.id))
      .innerJoin(users, eq(posts.userId, users.id))
      .limit(200);

    const pantrySet = new Set(
      pantryItems.map((i) => (i.name || "").toLowerCase().trim())
    );

    const scored = this.scoreRecipesByPantry(allRecipes, pantrySet);

    // Filter based on options
    let filtered = scored;
    if (requireAllIngredients) {
      filtered = scored.filter((r) => r.canMake);
    } else {
      filtered = scored.filter((r) => r.missingCount <= maxMissingIngredients);
    }

    // Sort by match score, then by missing count
    filtered.sort((a, b) => {
      if (a.matchScore !== b.matchScore) return b.matchScore - a.matchScore;
      return a.missingCount - b.missingCount;
    });

    return filtered.slice(0, limit);
  }

  /**
   * Score recipes based on pantry items
   * Extracted for better testability and reusability
   */
  private static scoreRecipesByPantry(
    recipes: any[],
    pantrySet: Set<string>
  ): any[] {
    return recipes.map((row) => {
      const r = row.recipe as any;
      const list: string[] = (r.ingredients as any) || [];
      let matches = 0;
      const missing: string[] = [];

      list.forEach((ing) => {
        const norm = (ing || "").toLowerCase().trim();
        const has = Array.from(pantrySet).some(
          (p) => p.includes(norm) || norm.includes(p)
        );
        if (has) matches++;
        else missing.push(ing);
      });

      const total = list.length;
      const matchScore = total > 0 ? (matches / total) * 100 : 0;

      return {
        ...r,
        post: { ...row.post, user: row.user },
        matchScore,
        ingredientMatches: matches,
        totalIngredients: total,
        missingIngredients: missing,
        missingCount: missing.length,
        canMake: missing.length === 0,
      };
    });
  }

  /**
   * Get missing ingredients for a recipe based on user's pantry
   */
  static getMissingIngredients(
    recipe: Recipe,
    pantryItems: any[]
  ): string[] {
    const pantrySet = new Set(
      pantryItems.map((i) => (i.name || "").toLowerCase().trim())
    );

    const missing: string[] = [];
    const list: string[] = ((recipe as any).ingredients as any) || [];

    list.forEach((ing) => {
      const norm = (ing || "").toLowerCase().trim();
      const has = Array.from(pantrySet).some(
        (p) => p.includes(norm) || norm.includes(p)
      );
      if (!has) missing.push(ing);
    });

    return missing;
  }

  /**
   * Find or create a recipe from external source (TheMealDB)
   * This allows users to review external recipes by saving them locally
   */
  static async findOrCreateExternalRecipe(
    db: any,
    externalRecipeId: string
  ): Promise<Recipe | null> {
    const parsedRef = this.parseExternalRecipeRef(externalRecipeId);
    if (!parsedRef) {
      console.error("Invalid external recipe ID format:", externalRecipeId);
      return null;
    }

    const { source, externalId } = parsedRef;

    const identity = await this.resolveExternalRecipeIdentity(db, externalRecipeId, { createIfMissing: false });
    if (identity?.recipe) {
      return identity.recipe;
    }

    // Fetch full recipe details from external source
    if (source === "mealdb") {
      const created = await this.fetchAndSaveMealDBRecipe(db, externalId);
      if (!created) return null;

      const hydratedIdentity = await this.resolveExternalRecipeIdentity(db, externalRecipeId, { createIfMissing: false });
      return hydratedIdentity?.recipe ?? created;
    }

    console.error("Unsupported external source:", source);
    return null;
  }

  /**
   * Resolve external identity to a canonical local recipe id and all linked local rows.
   * This is resilient to duplicate local shadow rows for the same external recipe.
   */
  static async resolveExternalRecipeIdentity(
    db: any,
    externalRecipeId: string,
    options: { createIfMissing?: boolean } = {}
  ): Promise<{ recipe: Recipe; linkedRecipeIds: string[] } | null> {
    const parsedRef = this.parseExternalRecipeRef(externalRecipeId);
    if (!parsedRef) return null;

    const { source, externalId } = parsedRef;

    const linkedRecipes = await db
      .select()
      .from(recipes)
      .where(
        and(
          eq(recipes.externalSource, source),
          eq(recipes.externalId, externalId)
        )
      );

    let canonical = this.pickCanonicalRecipe(linkedRecipes);
    let linkedRecipeIds = linkedRecipes
      .map((row: Recipe) => row.id)
      .filter((id: string) => typeof id === "string" && id.length > 0)
      .sort((a: string, b: string) => a.localeCompare(b));

    if (!canonical && options.createIfMissing !== false) {
      if (source !== "mealdb") {
        console.error("Unsupported external source:", source);
        return null;
      }

      const created = await this.fetchAndSaveMealDBRecipe(db, externalId);
      if (!created) return null;

      const refreshed = await db
        .select()
        .from(recipes)
        .where(
          and(
            eq(recipes.externalSource, source),
            eq(recipes.externalId, externalId)
          )
        );

      canonical = this.pickCanonicalRecipe(refreshed) ?? created;
      linkedRecipeIds = refreshed
        .map((row: Recipe) => row.id)
        .filter((id: string) => typeof id === "string" && id.length > 0)
        .sort((a: string, b: string) => a.localeCompare(b));
    }

    if (!canonical) return null;

    if (!linkedRecipeIds.length) {
      linkedRecipeIds = [canonical.id];
    }

    return {
      recipe: canonical,
      linkedRecipeIds,
    };
  }

  /**
   * Fetch full recipe details from TheMealDB and save to database
   */
  private static async fetchAndSaveMealDBRecipe(
    db: any,
    mealId: string
  ): Promise<Recipe | null> {
    try {
      const url = `https://www.themealdb.com/api/json/v1/1/lookup.php?i=${mealId}`;
      const response = await fetch(url, { signal: outboundSignal() });

      if (!response.ok) {
        console.error("MealDB API error:", response.status);
        return null;
      }

      const data = await response.json();
      const meal = data.meals?.[0];

      if (!meal) {
        console.error("Recipe not found in MealDB:", mealId);
        return null;
      }

      // Parse ingredients from MealDB format (strIngredient1-20, strMeasure1-20)
      const ingredients: string[] = [];
      for (let i = 1; i <= 20; i++) {
        const ingredient = meal[`strIngredient${i}`];
        const measure = meal[`strMeasure${i}`];

        if (ingredient && ingredient.trim()) {
          const measurePart = measure && measure.trim() ? `${measure.trim()} ` : "";
          ingredients.push(`${measurePart}${ingredient.trim()}`);
        }
      }

      // Parse instructions - split by periods or newlines for better formatting
      let instructionsText = meal.strInstructions || "";
      const instructionSteps = instructionsText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);

      // If no newlines, try splitting by numbered steps
      if (instructionSteps.length <= 1) {
        const numbered = instructionsText.match(/(?:STEP \d+|^\d+\.?)\s*[^\n]+/gi);
        if (numbered && numbered.length > 1) {
          instructionSteps.length = 0;
          instructionSteps.push(...numbered.map((s) => s.trim()));
        } else {
          // Fall back to original text as single step
          instructionSteps.length = 0;
          instructionSteps.push(instructionsText.trim());
        }
      }

      // Create recipe record
      const recipeData: InsertRecipe = {
        title: meal.strMeal,
        imageUrl: meal.strMealThumb || null,
        ingredients,
        instructions: instructionSteps,
        cuisine: meal.strArea || null,
        mealType: meal.strCategory || null,
        externalSource: "mealdb",
        externalId: mealId,
        sourceUrl: meal.strSource || `https://www.themealdb.com/meal/${mealId}`,
        postId: null, // Not linked to a post
        cookTime: null, // MealDB doesn't provide this
        servings: null, // MealDB doesn't provide this
        difficulty: null,
        nutrition: null,
        calories: null,
        protein: null,
        carbs: null,
        fat: null,
        fiber: null,
      };

      const savedRecipe = await this.createRecipe(db, recipeData);

      return savedRecipe;
    } catch (error) {
      console.error("Error fetching/saving MealDB recipe:", error);
      return null;
    }
  }
}
