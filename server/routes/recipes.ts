import { validateTrigramSearch } from "../lib/search-trigram";
// server/routes/recipes.ts
import { viewerIdFrom } from "../lib/post-visibility";
import { Router } from "express";
import { z } from "zod";
import { searchRecipes } from "../services/recipes-service";
import { storage } from "../storage";
import { optionalAuth, requireAuth } from "../middleware/auth";
import { canViewRecipe } from "../lib/recipe-visibility";
import { resolveSelfUserId } from "../lib/self-scope";
import { resolveSaveRouteUserId } from "./recipes/auth";
import { normalizeIngredients, normalizeInstructions, withItemsFromResults } from "./recipes/serializers";
import { serializePublicUser } from "../serializers/public-user";
import {
  DEFAULT_RECIPES_PAGE_SIZE,
  DEFAULT_TRENDING_LIMIT,
  parseNumberParam,
  parseRecipeSearchParams,
} from "./recipes/search-params";
import { hideServerError } from "../lib/server-error";
import { memberMediaUrlAllowed, memberMediaUrlRefusal } from "../lib/member-media-url";

const router = Router();

function noStore(res: any) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
}

/**
 * USER-CREATED RECIPES (for social posts / club posts)
 *
 * - Regular social recipes are linked to posts via recipes.postId
 * - Club recipes may have postId = null and are managed via /api/clubs routes
 */


/**
 * POST /api/recipes
 * Create a recipe linked to a post you own (recipes.postId = posts.id)
 */
router.post("/", requireAuth, async (req, res) => {
  try {
    const schema = z.object({
      postId: z.string().min(1),
      title: z.string().min(1),
      imageUrl: z.string().optional().nullable(),
      ingredients: z.any().optional(),
      instructions: z.any().optional(),
      cookTime: z.number().int().positive().optional().nullable(),
      servings: z.number().int().positive().optional().nullable(),
      difficulty: z.string().optional().nullable(),
    });

    const body = schema.parse(req.body);

    const post = await storage.getPost(body.postId);
    if (!post) return res.status(404).json({ message: "Post not found" });

    // Only the post owner can attach a recipe to their post
    if (post.userId !== req.user!.id) {
      return res.status(403).json({ message: "Not allowed" });
    }
    // A recipe's picture is a ChefSire upload, or one of its own post's pictures (lib/member-media-url).
    if (!memberMediaUrlAllowed(body.imageUrl, [post.imageUrl, ...(post.additionalImages ?? [])])) {
      return res.status(400).json(memberMediaUrlRefusal("imageUrl"));
    }

    const ingredients = normalizeIngredients(body.ingredients);
    const instructions = normalizeInstructions(body.instructions);

    if (!ingredients.length) {
      return res.status(400).json({ message: "At least one ingredient is required" });
    }
    if (!instructions.length) {
      return res.status(400).json({ message: "At least one instruction step is required" });
    }

    const recipe = await storage.createRecipe({
      postId: body.postId,
      title: body.title.trim(),
      imageUrl: body.imageUrl ?? null,
      ingredients,
      instructions,
      cookTime: body.cookTime ?? null,
      servings: body.servings ?? null,
      difficulty: body.difficulty ?? null,
    } as any);

    res.status(201).json(recipe);
  } catch (err: any) {
    if (err?.issues) return res.status(400).json({ message: "Invalid payload", issues: err.issues });
    console.error("create recipe error:", err);
    res.status(500).json({ message: "Failed to create recipe" });
  }
});

/**
 * GET /api/recipes/by-post/:postId
 * Fetch the recipe attached to a post you own (used for editing).
 */
router.get("/by-post/:postId", requireAuth, async (req, res) => {
  try {
    const postId = req.params.postId;
    const post = await storage.getPost(postId);
    if (!post) return res.status(404).json({ message: "Post not found" });
    if (post.userId !== req.user!.id) return res.status(403).json({ message: "Not allowed" });

    const recipe = await storage.getRecipeByPostId(postId);
    if (!recipe) return res.status(404).json({ message: "Recipe not found" });

    res.json(recipe);
  } catch (err: any) {
    console.error("get recipe by post error:", err);
    res.status(500).json({ message: "Failed to fetch recipe" });
  }
});

/**
 * PATCH /api/recipes/:id
 * Update a recipe linked to one of your posts.
 */
router.patch("/:id", requireAuth, async (req, res) => {
  try {
    const recipeId = req.params.id;

    const schema = z.object({
      title: z.string().min(1).optional(),
      imageUrl: z.string().optional().nullable(),
      ingredients: z.any().optional(),
      instructions: z.any().optional(),
      cookTime: z.number().int().positive().optional().nullable(),
      servings: z.number().int().positive().optional().nullable(),
      difficulty: z.string().optional().nullable(),
    });

    const body = schema.parse(req.body);

    const existing = await storage.getRecipe(recipeId);
    if (!existing) return res.status(404).json({ message: "Recipe not found" });

    // This endpoint is only for post-linked recipes (club recipes are managed by /api/clubs)
    if (!existing.postId) {
      return res.status(403).json({ message: "This recipe can only be updated from its club post" });
    }

    const post = await storage.getPost(existing.postId);
    if (!post) return res.status(404).json({ message: "Post not found" });
    if (post.userId !== req.user!.id) return res.status(403).json({ message: "Not allowed" });

    const updates: any = {};

    if (typeof body.title === "string") updates.title = body.title.trim();
    if (body.imageUrl !== undefined) {
      if (!memberMediaUrlAllowed(body.imageUrl, [existing.imageUrl, post.imageUrl, ...(post.additionalImages ?? [])])) {
        return res.status(400).json(memberMediaUrlRefusal("imageUrl"));
      }
      updates.imageUrl = body.imageUrl;
    }
    if (body.cookTime !== undefined) updates.cookTime = body.cookTime;
    if (body.servings !== undefined) updates.servings = body.servings;
    if (body.difficulty !== undefined) updates.difficulty = body.difficulty;

    if (body.ingredients !== undefined) {
      const ingredients = normalizeIngredients(body.ingredients);
      if (!ingredients.length) return res.status(400).json({ message: "At least one ingredient is required" });
      updates.ingredients = ingredients;
    }

    if (body.instructions !== undefined) {
      const instructions = normalizeInstructions(body.instructions);
      if (!instructions.length) return res.status(400).json({ message: "At least one instruction step is required" });
      updates.instructions = instructions;
    }

    const updatedRecipe = await storage.updateRecipe(recipeId, updates);
    if (!updatedRecipe) return res.status(404).json({ message: "Recipe not found" });

    res.json(updatedRecipe);
  } catch (err: any) {
    if (err?.issues) return res.status(400).json({ message: "Invalid payload", issues: err.issues });
    console.error("update recipe error:", err);
    res.status(500).json({ message: "Failed to update recipe" });
  }
});

/**
 * GET /api/recipes/search
 * If q is missing/empty => returns a random page (fresh each request)
 */
router.get("/search", validateTrigramSearch, optionalAuth, async (req, res) => {
  noStore(res);
  try {
    const { q, cuisines, diets, mealTypes, source, pageSize, offset } = parseRecipeSearchParams(
      req.query as Record<string, unknown>,
    );

    const result = await searchRecipes({
      q,
      cuisines,
      diets,
      mealTypes,
      source,
      pageSize,
      offset,
      viewerId: viewerIdFrom(req),
    });

    // Return `items` (what the client expects) aliased from `results`.
    res.json({ ok: true, ...withItemsFromResults(result) });
  } catch (err: any) {
    console.error("recipes search error:", err);
    res.status(500).json({ ok: false, error: hideServerError(req, err, "Search failed") });
  }
});

/**
 * GET /api/recipes/random
 * Returns a random page of recipes (fresh each request)
 */
router.get("/random", optionalAuth, async (req, res) => {
  noStore(res);
  try {
    const { source } = parseRecipeSearchParams(req.query as Record<string, unknown>);
    const requestedCount = parseNumberParam(
      typeof req.query.count === "string" || typeof req.query.count === "number"
        ? req.query.count
        : req.query.pageSize,
      DEFAULT_RECIPES_PAGE_SIZE,
    );
    const pageSize =
      Number.isFinite(requestedCount) && requestedCount > 0 ? requestedCount : DEFAULT_RECIPES_PAGE_SIZE;
    // `random`: with ChefSire's own recipes only, a random sample of at most `count` visible recipes (it used to be three, whatever
    // `count` said). With the provider included, unchanged.
    const result = await searchRecipes({ pageSize, source, viewerId: viewerIdFrom(req), random: true });
    res.json({ ok: true, ...withItemsFromResults(result) });
  } catch (err: any) {
    console.error("recipes random error:", err);
    res.status(500).json({ ok: false, error: hideServerError(req, err, "Random failed") });
  }
});

/**
 * GET /api/recipes/trending
 * Returns top recipes by likes/reviews (DB-based)
 */
// optionalAuth: which posts may trend depends on who is looking (a private account's approved followers, a private club's members).
router.get("/trending", optionalAuth, async (req, res) => {
  noStore(res);
  try {
    const limit = parseNumberParam(req.query.limit, DEFAULT_TRENDING_LIMIT);
    const viewerId = viewerIdFrom(req);
    const recipes = await storage.getTrendingRecipes(limit, viewerId);
    // Each recipe's post carries its author as the whole joined `users` row -- password hash, email, phone. This list is public.
    // `viewerId` says whom this answer is for (the caller's own id, or null), so the client can refuse to cache it under another
    // member: its idea of who is signed in can lag the cookie (client/src/lib/trending-recipes.ts).
    res.json({ ok: true, viewerId, recipes: recipes.map((recipe) => ({ ...recipe, post: { ...recipe.post, user: serializePublicUser(recipe.post.user) } })) });
  } catch (err: any) {
    console.error("recipes trending error:", err);
    res.status(500).json({ ok: false, error: hideServerError(req, err, "Trending failed") });
  }
});

/**
 * POST /api/recipes/:id/save
 * Save a recipe for the authenticated user
 */
router.post("/:id/save", requireAuth, async (req, res) => {
  try {
    const recipeId = req.params.id;
    const userId = resolveSaveRouteUserId(req, res);
    if (!userId) return;

    // Saving is a read of the recipe: a recipe the user cannot see is indistinguishable from a missing one.
    if (!(await canViewRecipe(recipeId, userId))) return res.status(404).json({ ok: false, error: "Recipe not found" });

    const save = await storage.saveRecipe(userId, recipeId);
    // Only when unsaves elsewhere keep removing the row as fast as this saves it: say so rather than report a save with no row.
    if (!save) return res.status(409).json({ ok: false, error: "This recipe's saved state changed while saving. Try again." });
    res.status(201).json({ ok: true, save });
  } catch (err: any) {
    console.error("recipe save error:", err);
    res.status(500).json({ ok: false, error: hideServerError(req, err, "Save failed") });
  }
});

/**
 * DELETE /api/recipes/:id/save
 * Unsave a recipe for the authenticated user
 */
router.delete("/:id/save", requireAuth, async (req, res) => {
  try {
    const recipeId = req.params.id;
    const userId = resolveSaveRouteUserId(req, res);
    if (!userId) return;

    const ok = await storage.unsaveRecipe(userId, recipeId);
    res.json({ ok });
  } catch (err: any) {
    console.error("recipe unsave error:", err);
    res.status(500).json({ ok: false, error: hideServerError(req, err, "Unsave failed") });
  }
});

/**
 * GET /api/recipes/:id/save-status?userId=...
 */
router.get("/:id/save-status", requireAuth, async (req, res) => {
  try {
    const recipeId = req.params.id;
    const userId = resolveSaveRouteUserId(req, res);
    if (!userId) return;

    const isSaved = await storage.isRecipeSaved(userId, recipeId);
    res.json({ ok: true, isSaved });
  } catch (err: any) {
    console.error("recipe save-status error:", err);
    res.status(500).json({ ok: false, error: hideServerError(req, err, "Save-status failed") });
  }
});

/**
 * GET /api/recipes/users/:id/saved-recipes -- private to the signed-in user (`:id` must be the actor or "me").
 */
router.get("/users/:id/saved-recipes", requireAuth, async (req, res) => {
  try {
    const userId = resolveSelfUserId(req, res, req.params.id, { ok: false, error: "Not allowed" });
    if (!userId) return;
    const recipes = await storage.getUserSavedRecipes(userId);
    res.json({ ok: true, recipes });
  } catch (err: any) {
    console.error("get saved recipes error:", err);
    res.status(500).json({ ok: false, error: hideServerError(req, err, "Fetch failed") });
  }
});

export default router;
