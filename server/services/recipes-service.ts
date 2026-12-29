// server/services/recipes-service.ts
import { RecipeService } from "./recipe.service";
import { db } from "../db";
import { ContentSourceFilter } from "@shared/content-source";

type SearchParams = {
  q?: string;
  cuisines?: string[];
  diets?: string[];
  mealTypes?: string[];
  pageSize?: number;
  offset?: number;
  source?: ContentSourceFilter;
  /** Signed-in viewer (if any); decides whether club-created recipes of private clubs are included. */
  viewerId?: string | null;
  /**
   * `/api/recipes/random`: with no search term and only ChefSire's own recipes in play, a random sample of at most `pageSize`
   * visible recipes instead of the fixed-order page. It has no next page. Ignored once the provider is included.
   */
  random?: boolean;
};

// Fisher-Yates shuffle algorithm for randomizing arrays
function shuffleArray<T>(array: T[]): T[] {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

type MealDBMeal = {
  idMeal: string;
  strMeal: string;
  strMealThumb?: string | null;
  strArea?: string | null;
  strCategory?: string | null;
  strTags?: string | null;
  strInstructions?: string | null;
};

export type RecipeItem = {
  id: string;
  title: string;
  image: string | null;
  imageUrl: string | null;
  cuisine: string | null;
  mealType: string | null;
  dietTags?: string[];
  instructions?: string | null;
  ratingSpoons: number | null;
  cookTime: number | null;
  servings: number | null;
  source: "chefsire" | "external";
  externalProvider?: "mealdb";
  averageRating?: string | number | null;
  ingredients?: any[];
  calories?: number | null;
  protein?: number | string | null;
  carbs?: number | string | null;
  fat?: number | string | null;
  fiber?: number | string | null;
  nutrition?: Record<string, unknown> | null;
};

const EXTERNAL_PROVIDER: "mealdb" = "mealdb";
const EXTERNAL_RECIPES_ENABLED = process.env.DISABLE_EXTERNAL_RECIPE_CONTENT !== "true";

async function fetchJSON<T>(url: string, timeoutMs = 10000): Promise<T> {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`Upstream ${res.status} for ${url}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(to);
  }
}

function mapMealDB(m: MealDBMeal): RecipeItem {
  const tags = (m.strTags || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    id: `mealdb_${m.idMeal}`,
    title: m.strMeal,
    image: m.strMealThumb || null,
    imageUrl: m.strMealThumb || null,
    cuisine: m.strArea || null,
    mealType: m.strCategory || null,
    dietTags: tags.length ? tags : undefined,
    instructions: m.strInstructions || null,
    ratingSpoons: null,
    cookTime: null,
    servings: null,
    source: "external",
    externalProvider: EXTERNAL_PROVIDER,
  };
}

function normalizeList(list?: string[] | null): string[] | undefined {
  if (!list || !list.length) return undefined;
  return list.map((s) => s.trim().toLowerCase()).filter(Boolean);
}

function filterMeals(
  meals: MealDBMeal[],
  { cuisines, diets, mealTypes }: Required<Pick<SearchParams, "cuisines" | "diets" | "mealTypes">>
): MealDBMeal[] {
  const wantCuisines = normalizeList(cuisines);
  const wantMealTypes = normalizeList(mealTypes);
  const wantDiets = normalizeList(diets);

  if (!wantCuisines && !wantMealTypes && !wantDiets) return meals;

  return meals.filter((m) => {
    if (wantCuisines) {
      const area = (m.strArea || "").trim().toLowerCase();
      if (!area || !wantCuisines.includes(area)) return false;
    }
    if (wantMealTypes) {
      const cat = (m.strCategory || "").trim().toLowerCase();
      if (!cat || !wantMealTypes.includes(cat)) return false;
    }
    if (wantDiets) {
      const tags = (m.strTags || "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (!tags.length || !wantDiets.some((d) => tags.includes(d))) return false;
    }
    return true;
  });
}

/**
 * The whole browse page's budget for TheMealDB. Each call already had its own timeout, but nothing bounded the loop: up to
 * `target * 5` sequential calls (120 for a page of 24), each allowed 10 seconds, so a provider that accepted connections and never
 * answered kept the browse page waiting about twenty minutes, and one that refused them was asked 120 times per page view.
 * The page now stops asking once the budget is spent or the provider has failed a few times in a row, and serves what it has.
 */
export const RANDOM_MEALS_BUDGET_MS = 6000;
export const RANDOM_MEALS_MAX_CONSECUTIVE_FAILURES = 3;

// True-random set by calling TheMealDB's random endpoint repeatedly
async function getRandomMeals(target = 24): Promise<MealDBMeal[]> {
  const out: MealDBMeal[] = [];
  const seen = new Set<string>();
  const deadline = Date.now() + RANDOM_MEALS_BUDGET_MS;
  let attempts = 0;
  let consecutiveFailures = 0;

  while (out.length < target && attempts < target * 5) {
    const remaining = deadline - Date.now();
    if (remaining <= 0 || consecutiveFailures >= RANDOM_MEALS_MAX_CONSECUTIVE_FAILURES) break;
    attempts++;
    try {
      const json = await fetchJSON<{ meals: MealDBMeal[] | null }>(
        "https://www.themealdb.com/api/json/v1/1/random.php",
        Math.min(10000, remaining)
      );
      consecutiveFailures = 0;
      const m = json.meals?.[0];
      if (m && !seen.has(m.idMeal)) {
        out.push(m);
        seen.add(m.idMeal);
      }
    } catch {
      // A transient upstream failure is skipped; a provider that keeps failing is given up on for this page.
      consecutiveFailures++;
    }
  }
  return out;
}

/** A ChefSire recipe row (RecipeService's shape) as a list item. */
function localRecipeItem(recipe: any): RecipeItem {
  return {
    id: recipe.id,
    title: recipe.title,
    image: recipe.imageUrl,
    imageUrl: recipe.imageUrl,
    cuisine: recipe.cuisine || null,
    mealType: recipe.mealType || null,
    dietTags: recipe.dietTags,
    instructions: Array.isArray(recipe.instructions) ? recipe.instructions.join("\n") : null,
    ratingSpoons: recipe.averageRating ? Number(recipe.averageRating) : null,
    cookTime: recipe.cookTime,
    servings: recipe.servings,
    ingredients: Array.isArray(recipe.ingredients) ? recipe.ingredients : [],
    calories: recipe.calories ?? null,
    protein: recipe.protein ?? null,
    carbs: recipe.carbs ?? null,
    fat: recipe.fat ?? null,
    fiber: recipe.fiber ?? null,
    nutrition: recipe.nutrition ?? null,
    source: "chefsire",
    averageRating: recipe.averageRating,
  };
}

export async function searchRecipes(params: SearchParams): Promise<{
  total: number;
  source: ContentSourceFilter;
  results: RecipeItem[];
}> {
  const pageSize = Math.min(Math.max(params.pageSize ?? 24, 1), 60);
  const offset = Math.max(params.offset ?? 0, 0);

  const sourceFilter = params.source ?? "all";
  const includeChefsire = sourceFilter === "all" || sourceFilter === "chefsire";
  const includeExternal = EXTERNAL_RECIPES_ENABLED && (sourceFilter === "all" || sourceFilter === "external");

  // Empty query, ChefSire's own recipes only (the source chosen, or the provider switched off): a finite list. Every visible
  // recipe that matches the filters, picture or not, in one fixed order, `pageSize` at a time from `offset`, with the true total, so
  // the list's scroll reaches its end with no repeats. Before this it fell into the provider branch below: three random recipes
  // with pictures, or none, whatever `pageSize`, and nothing past `offset` 0 (GPT, #1536, 2026-12-26 03:38 ET).
  if ((!params.q || params.q.trim() === "") && includeChefsire && !includeExternal) {
    const { total, recipes } = await RecipeService.browseLocalRecipes(db, {
      viewerId: params.viewerId,
      cuisines: params.cuisines,
      diets: params.diets,
      mealTypes: params.mealTypes,
      pageSize,
      offset,
      random: params.random === true,
    });
    return { total, source: sourceFilter, results: recipes.map(localRecipeItem) };
  }

  // Empty query => serve a fresh random page every request (original behavior)
  if (!params.q || params.q.trim() === "") {
    let filtered: MealDBMeal[] = [];
    let results: RecipeItem[] = [];

    if (includeExternal) {
      // Fetch random meals from TheMealDB
      const randomMeals = await getRandomMeals(pageSize + offset);
      filtered = filterMeals(randomMeals, {
        cuisines: params.cuisines ?? [],
        diets: params.diets ?? [],
        mealTypes: params.mealTypes ?? [],
      });

      const page = filtered.slice(offset, offset + pageSize);
      results = page.map(mapMealDB);
    }

    // On FIRST page only, mix in a few local recipes with images
    if (offset === 0 && includeChefsire) {
      try {
        const localRecipes = await RecipeService.searchLocalRecipes(db, {
          viewerId: params.viewerId,
          cuisines: params.cuisines,
          diets: params.diets,
          mealTypes: params.mealTypes,
          pageSize: 10, // Get up to 10 candidates
          offset: 0,
        });

        // Filter: only recipes WITH images
        const localWithImages = localRecipes.filter(r => r.imageUrl && r.imageUrl.trim());

        // Only mix local recipes if we have at least 3 to avoid repetition
        if (localWithImages.length >= 3) {
          // Randomize local recipes to avoid repetition
          const shuffledLocal = shuffleArray(localWithImages);

          // Take up to 3 random local recipes with images
          const localResults: RecipeItem[] = shuffledLocal.slice(0, 3).map((recipe) => ({
            id: recipe.id,
            title: recipe.title,
            image: recipe.imageUrl,
            imageUrl: recipe.imageUrl,
            cuisine: recipe.cuisine || null,
            mealType: recipe.mealType || null,
            dietTags: recipe.dietTags,
            instructions: Array.isArray(recipe.instructions) ? recipe.instructions.join("\n") : null,
            ratingSpoons: recipe.averageRating ? Number(recipe.averageRating) : null,
            cookTime: recipe.cookTime,
            servings: recipe.servings,
            ingredients: Array.isArray(recipe.ingredients) ? recipe.ingredients : [],
            calories: recipe.calories ?? null,
            protein: recipe.protein ?? null,
            carbs: recipe.carbs ?? null,
            fat: recipe.fat ?? null,
            fiber: recipe.fiber ?? null,
            nutrition: recipe.nutrition ?? null,
            source: "chefsire",
            averageRating: recipe.averageRating,
          }));

          // Mix: first ChefSire recipes, then enough external to reach pageSize
          if (includeExternal) {
            const randomNeeded = pageSize - localResults.length;
            results = [...localResults, ...results.slice(0, randomNeeded)];
          } else {
            results = localResults;
          }
        }
      } catch (error) {
        console.error("Error fetching local recipes for mixing:", error);
        // Continue with only external recipes
      }
    }

    // Return total that indicates more recipes available (for infinite scroll)
    const total = includeExternal ? filtered.length + 1000 : results.length;
    return { total, source: sourceFilter, results };
  }

  // Named search - prioritize local results
  const q = params.q.trim();

  // Only query the local catalogue if requested. A failure must not masquerade as no matching ChefSire recipes.
  // The route already reports a failed search, and external-only searches do not depend on this database read.
  const localRecipes = includeChefsire ? await RecipeService.searchLocalRecipes(db, {
    viewerId: params.viewerId,
    q,
    cuisines: params.cuisines,
    diets: params.diets,
    mealTypes: params.mealTypes,
    pageSize: 100, // Get more local results for search
    offset: 0,
  }) : [];

  const localResults: RecipeItem[] = localRecipes.map(localRecipeItem);

  let externalResults: RecipeItem[] = [];

  if (includeExternal) {
    // The provider's results are an addition to ChefSire's own. A provider that is down, slow or answering garbage must not take
    // the member's own catalogue down with it: before this, any failure here turned the whole search into a 500, local results
    // and all.
    const url = `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(q)}`;
    let meals: MealDBMeal[] = [];
    try {
      const json = await fetchJSON<{ meals: MealDBMeal[] | null }>(url, 12000);
      meals = Array.isArray(json?.meals) ? json.meals : [];
    } catch (error) {
      console.warn("recipe search: external provider unavailable, serving ChefSire results only:", (error as Error)?.name ?? "error");
    }

    const filtered = filterMeals(meals, {
      cuisines: params.cuisines ?? [],
      diets: params.diets ?? [],
      mealTypes: params.mealTypes ?? [],
    });

    externalResults = filtered.map(mapMealDB);
  }

  const mergedBase = includeChefsire
    ? [...localResults, ...externalResults]
    : externalResults;

  // Merge: ChefSire recipes first, then external
  const merged = deduplicateRecipes(mergedBase);
  const total = merged.length;
  const page = merged.slice(offset, offset + pageSize);

  return { total, source: sourceFilter, results: page };
}

/**
 * Deduplicate recipes, preferring local versions over external
 */
function deduplicateRecipes(recipes: RecipeItem[]): RecipeItem[] {
  const seen = new Set<string>();
  const result: RecipeItem[] = [];

  for (const recipe of recipes) {
    // Use title as dedup key (normalize for comparison)
    const key = recipe.title.toLowerCase().trim();

    if (!seen.has(key)) {
      seen.add(key);
      result.push(recipe);
    }
  }

  return result;
}
