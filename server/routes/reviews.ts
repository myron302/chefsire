// server/routes/reviews.ts
import { Router, Request, Response } from "express";
import { db } from "../db";
import { storage } from "../storage";
import {
  recipeReviews,
  recipeReviewPhotos,
  reviewHelpful,
  recipes,
  users,
  type InsertRecipeReview,
  type InsertRecipeReviewPhoto,
  type InsertReviewHelpful
} from "../../shared/schema";
import { eq, desc, and, sql, inArray } from "drizzle-orm";
import multer from "multer";
import { optionalAuth, requireAuth } from "../middleware/auth";
import { classifyLocalRecipeRefs } from "../lib/recipe-visibility";
import { RecipeService } from "../services/recipe.service";
import { sendRecipeReviewNotification } from "../services/notification-service";
import { UnsupportedMediaError, storeVerifiedImage } from "../services/image-upload";

const router = Router();

function safeObjectKeyCount(value: unknown): number {
  if (!value || typeof value !== "object") return 0;
  try {
    return Object.keys(value as Record<string, unknown>).length;
  } catch {
    return 0;
  }
}

function serializeErrorSafely(error: unknown): string {
  const normalized = (error && typeof error === "object")
    ? error
    : { message: typeof error === "string" ? error : "Unknown error", raw: error };

  try {
    return JSON.stringify(normalized, Object.getOwnPropertyNames(normalized), 2);
  } catch {
    try {
      return JSON.stringify({
        name: (normalized as any)?.name,
        message: (normalized as any)?.message,
        code: (normalized as any)?.code,
      });
    } catch {
      return "{\"message\":\"Unserializable error\"}";
    }
  }
}


function safeString(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return fallback;
  try {
    return String(value);
  } catch {
    return fallback;
  }
}

function safeBoolean(value: unknown): boolean {
  return value === true;
}

type ReviewCreateDebug = {
  recipeId: string;
  normalizedRecipeId: string;
  linkedRecipeIds: string[];
  userId: string | null;
  isExternalRecipe: boolean;
  duplicateCheckMode: "single" | "linked";
};

function toStableReviewDebug(debug: Partial<ReviewCreateDebug>): ReviewCreateDebug {
  let linkedRecipeIds: string[] = [];
  try {
    linkedRecipeIds = Array.isArray(debug.linkedRecipeIds)
      ? debug.linkedRecipeIds
          .filter((value): value is string => typeof value === "string")
          .map((value) => safeString(value, ""))
      : [];
  } catch {
    linkedRecipeIds = [];
  }

  const duplicateCheckMode = debug.duplicateCheckMode === "linked" ? "linked" : "single";

  return {
    recipeId: safeString(debug.recipeId, ""),
    normalizedRecipeId: safeString(debug.normalizedRecipeId, ""),
    linkedRecipeIds,
    userId: typeof debug.userId === "string" ? debug.userId : null,
    isExternalRecipe: safeBoolean(debug.isExternalRecipe),
    duplicateCheckMode,
  };
}

function sendCreateReviewError(
  res: Response,
  {
    status,
    error,
    details,
    stage,
    requestId,
    debug,
  }: {
    status: number;
    error: unknown;
    details: unknown;
    stage: unknown;
    requestId: unknown;
    debug: Partial<ReviewCreateDebug>;
  }
) {
  try {
    return res.status(status).json({
      error: safeString(error, "Failed to create review"),
      details: safeString(details, "No additional details"),
      stage: safeString(stage, "unknown"),
      requestId: safeString(requestId, "unknown"),
      debug: toStableReviewDebug(debug),
    });
  } catch (serializationError) {
    try {
      console.error("[reviews.create][error.payload] serialization.failed", serializeErrorSafely(serializationError));
    } catch {
      // no-op
    }
    return res.status(500).json({
      error: "Failed to create review",
      details: "Failed to serialize error response payload",
      stage: "error.serialize",
      requestId: safeString(requestId, "unknown"),
      debug: toStableReviewDebug(debug),
    });
  }
}

type ReviewCreateStage =
  | "request.normalization"
  | "recipe.resolve"
  | "duplicate.check"
  | "insert"
  | "media.optional"
  | "stats.update"
  | "readback"
  | "notification"
  | "response.serialize"
  | "error.serialize";

function createReviewDiagnostics(req: Request) {
  const requestId = `review-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let stage: ReviewCreateStage = "request.normalization";

  const log = (level: "info" | "warn" | "error", message: string, data?: unknown) => {
    const prefix = `[reviews.create][${requestId}][${stage}]`;
    try {
      if (level === "error") console.error(prefix, message, data ?? "");
      else if (level === "warn") console.warn(prefix, message, data ?? "");
    } catch {
      // Diagnostics must never throw.
    }
  };

  return {
    requestId,
    getStage: () => stage,
    setStage: (next: ReviewCreateStage) => {
      stage = next;
      log("info", "stage.enter");
    },
    info: (message: string, data?: unknown) => log("info", message, data),
    warn: (message: string, data?: unknown) => log("warn", message, data),
    error: (message: string, data?: unknown) => log("error", message, data),
  };
}

function isExternalRecipeRef(recipeId: string): boolean {
  // Only treat known external provider IDs as external refs.
  // This avoids misclassifying local IDs that happen to contain underscores.
  return /^mealdb_[^_]+$/i.test(recipeId);
}

type ResolvedReviewRecipeIdentity = {
  canonicalRecipeId: string;
  linkedRecipeIds: string[];
};

async function resolveRecipeIdentityForReview(recipeId: string): Promise<ResolvedReviewRecipeIdentity> {
  if (typeof recipeId !== "string" || !recipeId.trim()) {
    throw new Error("Recipe id is required");
  }

  const normalizedRecipeId = recipeId.trim();

  if (!isExternalRecipeRef(normalizedRecipeId)) {
    return {
      canonicalRecipeId: normalizedRecipeId,
      linkedRecipeIds: [normalizedRecipeId],
    };
  }

  const identity = await RecipeService.resolveExternalRecipeIdentity(db, normalizedRecipeId);
  if (!identity?.recipe?.id) {
    throw new Error("Failed to resolve external recipe id");
  }

  return {
    canonicalRecipeId: identity.recipe.id,
    linkedRecipeIds: identity.linkedRecipeIds.length > 0
      ? Array.from(new Set(identity.linkedRecipeIds))
      : [identity.recipe.id],
  };
}

/**
 * Reviews (and their photos, ratings and helpful counts) belong to the recipe they review, so they are exactly as visible as that
 * recipe. Called AFTER identity resolution with every linked id, so an alternate or external reference cannot be used to dodge it.
 * A recipe that is not stored locally is not restricted (nothing to protect); one that exists and is hidden from this viewer is.
 */
async function recipeReviewsReadable(recipeIds: string[], viewerId?: string | null): Promise<boolean> {
  const refs = await classifyLocalRecipeRefs(recipeIds, viewerId);
  return !Array.from(refs.values()).includes("hidden");
}

/** Review-level actions (edit, photo, helpful vote): the review's recipe must still be readable by the actor; else a plain 404. */
async function reviewRecipeReadable(reviewId: string, viewerId: string): Promise<boolean> {
  const [row] = await db.select({ recipeId: recipeReviews.recipeId }).from(recipeReviews).where(eq(recipeReviews.id, reviewId)).limit(1);
  return Boolean(row) && (await recipeReviewsReadable([row.recipeId], viewerId));
}

/**
 * Review photos.
 *
 * The previous filter tested an unanchored `/jpeg|jpg|png|webp/` against the original filename's extension and
 * against the declared MIME, and the disk branch then persisted `review-<timestamp>${path.extname(
 * file.originalname)}` directly into the directory served at `/uploads/reviews`. Both inputs come from the
 * request, so neither established that the bytes were an image at all -- a substring match on a name the uploader
 * chose is not a format check. The photo is now parsed into memory (5MB), decoded, and stored under a name
 * generated from the format its bytes turned out to be.
 */
const REVIEW_PHOTO_LIMIT_BYTES = 5 * 1024 * 1024;

const reviewPhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: REVIEW_PHOTO_LIMIT_BYTES, files: 1 },
  // A cheap pre-filter on the declared type, and explicitly not the decision.
  fileFilter: (_req, file, cb) => {
    if (["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif"].includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Only images are allowed (jpeg, png, webp, gif)"));
    }
  },
});

const upload = (req: Request, res: Response, next: (err?: any) => void) => reviewPhotoUpload.single("photo")(req, res, next);

// Get all reviews for a recipe
router.get("/recipe/:recipeId", optionalAuth, async (req: Request, res: Response) => {
  try {
    const { recipeId } = req.params;
    const userId = (req as any).user?.id;
    const identity = await resolveRecipeIdentityForReview(recipeId);
    if (!(await recipeReviewsReadable([identity.canonicalRecipeId, ...identity.linkedRecipeIds], userId))) {
      return res.status(404).json({ error: "Recipe not found" });
    }
    const reviewRecipeFilter = identity.linkedRecipeIds.length > 1
      ? inArray(recipeReviews.recipeId, identity.linkedRecipeIds)
      : eq(recipeReviews.recipeId, identity.canonicalRecipeId);

    const reviews = await db
      .select({
        id: recipeReviews.id,
        recipeId: recipeReviews.recipeId,
        userId: recipeReviews.userId,
        rating: recipeReviews.rating,
        reviewText: recipeReviews.reviewText,
        helpfulCount: recipeReviews.helpfulCount,
        createdAt: recipeReviews.createdAt,
        updatedAt: recipeReviews.updatedAt,
        user: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          avatar: users.avatar,
          royalTitle: users.royalTitle,
        },
        isHelpful: userId ? sql<boolean>`EXISTS (
          SELECT 1 FROM ${reviewHelpful}
          WHERE ${reviewHelpful.reviewId} = ${recipeReviews.id}
          AND ${reviewHelpful.userId} = ${userId}
        )` : sql<boolean>`false`,
      })
      .from(recipeReviews)
      .leftJoin(users, eq(recipeReviews.userId, users.id))
      .where(reviewRecipeFilter)
      .orderBy(desc(recipeReviews.createdAt));

    // Get photos for each review
    const reviewIds = reviews.map((r) => r.id);
    let photos: any[] = [];
    if (reviewIds.length > 0) {
      photos = await db
        .select()
        .from(recipeReviewPhotos)
        .where(inArray(recipeReviewPhotos.reviewId, reviewIds));
    }

    // Group photos by review
    const photosMap = photos.reduce((acc: any, photo: any) => {
      if (!acc[photo.reviewId]) acc[photo.reviewId] = [];
      acc[photo.reviewId].push(photo);
      return acc;
    }, {});

    const reviewsWithPhotos = reviews.map((review) => ({
      ...review,
      photos: photosMap[review.id] || [],
    }));

    res.json(reviewsWithPhotos);
  } catch (error: any) {
    console.error("Error fetching reviews:", error);
    res.status(500).json({ error: "Failed to fetch reviews" });
  }
});

// Create a review
router.post("/", requireAuth, async (req: Request, res: Response) => {
  const diagnostics = createReviewDiagnostics(req);
  let debugContext: Partial<ReviewCreateDebug> = {
    recipeId: "",
    normalizedRecipeId: "",
    linkedRecipeIds: [],
    userId: safeString((req as any)?.user?.id, "") || null,
    isExternalRecipe: false,
    duplicateCheckMode: "single",
  };
  try {
    diagnostics.setStage("request.normalization");
    diagnostics.info("create.review.start", {
      userId: (req as any).user?.id || null,
      bodyKeys: safeObjectKeyCount(req.body),
    });

    const userId = safeString((req as any)?.user?.id, "");
    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const incomingRecipeId = typeof body.recipeId === "string" ? body.recipeId : "";
    let recipeId = incomingRecipeId.trim();
    let normalizedRecipeId = recipeId;
    let linkedRecipeIdsForIdentity: string[] = [];
    debugContext = {
      recipeId: incomingRecipeId,
      normalizedRecipeId,
      linkedRecipeIds: linkedRecipeIdsForIdentity,
      userId: userId || null,
      isExternalRecipe: isExternalRecipeRef(normalizedRecipeId),
      duplicateCheckMode: "single",
    };
    const rating = typeof body.rating === "number" ? body.rating : Number(body.rating);
    const reviewText = typeof body.reviewText === "string" ? body.reviewText : null;

    // Defensive normalization for optional client payload fields used by some review clients.
    const media = Array.isArray(body.media) ? body.media : [];
    const photos = Array.isArray(body.photos) ? body.photos : [];
    const metadata = body.metadata && typeof body.metadata === "object" ? body.metadata : {};
    const details = body.details && typeof body.details === "object" ? body.details : {};

    diagnostics.setStage("media.optional");
    diagnostics.info("optional.payload.normalized", {
      mediaCount: media.length,
      photosCount: photos.length,
      metadataKeys: safeObjectKeyCount(metadata),
      detailsKeys: safeObjectKeyCount(details),
    });
    diagnostics.setStage("request.normalization");
    diagnostics.info("request.parsed", { userId, recipeId, rating, recipeIdType: typeof recipeId });

    // Validate rating
    if (!rating || rating < 1 || rating > 5) {
      diagnostics.warn("invalid.rating", { rating });
      return sendCreateReviewError(res, {
        status: 400,
        error: "Rating must be between 1 and 5 spoons",
        details: `Received rating=${safeString(rating, "unknown")}`,
        stage: diagnostics.getStage(),
        requestId: diagnostics.requestId,
        debug: debugContext,
      });
    }

    // Normalize external recipe IDs to local DB IDs so submit + read use the same key.
    try {
      diagnostics.setStage("recipe.resolve");
      const identity = await resolveRecipeIdentityForReview(recipeId);
      recipeId = identity.canonicalRecipeId;
      linkedRecipeIdsForIdentity = identity.linkedRecipeIds;
      normalizedRecipeId = recipeId;
      debugContext.normalizedRecipeId = normalizedRecipeId;
      debugContext.linkedRecipeIds = linkedRecipeIdsForIdentity;
      debugContext.isExternalRecipe = isExternalRecipeRef(incomingRecipeId.trim());
      diagnostics.info("recipe.resolved", {
        recipeId,
        linkedRecipeIdsCount: linkedRecipeIdsForIdentity.length,
      });
    } catch (saveError: any) {
      diagnostics.error("recipe.resolve.failed", {
        error: serializeErrorSafely(saveError),
      });
      return sendCreateReviewError(res, {
        status: 500,
        error: "Failed to save recipe from external source",
        details: "Unable to resolve recipe id", // the error itself is in the diagnostics log above, under this requestId
        stage: diagnostics.getStage(),
        requestId: diagnostics.requestId,
        debug: debugContext,
      });
    }

    // A recipe the author cannot currently read cannot be rated or reviewed; same non-disclosing answer as a missing recipe.
    if (!(await recipeReviewsReadable([recipeId, ...linkedRecipeIdsForIdentity], userId))) {
      return res.status(404).json({ error: "Recipe not found" });
    }

    // Check if user already reviewed this recipe
    diagnostics.setStage("duplicate.check");
    diagnostics.info("duplicate.check.start");
    debugContext.linkedRecipeIds = linkedRecipeIdsForIdentity;
    debugContext.duplicateCheckMode = linkedRecipeIdsForIdentity.length > 1 ? "linked" : "single";
    const duplicateRecipeFilter = linkedRecipeIdsForIdentity.length > 1
      ? inArray(recipeReviews.recipeId, linkedRecipeIdsForIdentity)
      : eq(recipeReviews.recipeId, recipeId);
    const existingReview = await db
      .select()
      .from(recipeReviews)
      .where(and(duplicateRecipeFilter, eq(recipeReviews.userId, userId)))
      .limit(1);

    if (existingReview.length > 0) {
      diagnostics.warn("duplicate.check.blocked", { existingReviewId: existingReview[0].id });
      return sendCreateReviewError(res, {
        status: 400,
        error: "You already reviewed this recipe. Use update instead.",
        details: `Existing review id=${safeString(existingReview[0]?.id, "unknown")}`,
        stage: diagnostics.getStage(),
        requestId: diagnostics.requestId,
        debug: debugContext,
      });
    }
    diagnostics.info("duplicate.check.clear");

    // Create review
    const newReview: InsertRecipeReview = {
      recipeId,
      userId,
      rating,
      reviewText: reviewText || null,
    };

    diagnostics.setStage("insert");
    diagnostics.info("insert.start", { recipeId, userId, rating, hasReviewText: !!reviewText });
    const [review] = await db.insert(recipeReviews).values(newReview).returning();
    diagnostics.info("insert.success", { reviewId: review?.id || null });

    // Update recipe average rating and count (non-fatal)
    diagnostics.setStage("stats.update");
    diagnostics.info("stats.update.start");
    try {
      await updateRecipeRating(recipeId);
      diagnostics.info("stats.update.success");
    } catch (ratingError) {
      // Do not fail create-review after successful insert.
      diagnostics.warn("stats.update.failed.nonfatal", {
        error: serializeErrorSafely(ratingError),
      });
    }

    // Fetch the complete review with user data
    diagnostics.setStage("readback");
    diagnostics.info("readback.start");
    let completeReview: any = null;
    try {
      [completeReview] = await db
        .select({
          id: recipeReviews.id,
          recipeId: recipeReviews.recipeId,
          userId: recipeReviews.userId,
          rating: recipeReviews.rating,
          reviewText: recipeReviews.reviewText,
          helpfulCount: recipeReviews.helpfulCount,
          createdAt: recipeReviews.createdAt,
          updatedAt: recipeReviews.updatedAt,
          user: {
            id: users.id,
            username: users.username,
            displayName: users.displayName,
            avatar: users.avatar,
            royalTitle: users.royalTitle,
          },
        })
        .from(recipeReviews)
        .leftJoin(users, eq(recipeReviews.userId, users.id))
        .where(eq(recipeReviews.id, review.id));
      diagnostics.info("readback.success", { found: !!completeReview });
    } catch (fetchReviewError) {
      // Do not fail create-review after successful insert.
      diagnostics.warn("readback.failed.nonfatal", {
        error: serializeErrorSafely(fetchReviewError),
      });
    }

    const safeReviewBase = (review && typeof review === "object") ? review : {
      id: "",
      recipeId,
      userId,
      rating,
      reviewText: reviewText || null,
      helpfulCount: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const safeCompleteReview = (completeReview && typeof completeReview === "object")
      ? completeReview
      : {
          ...safeReviewBase,
          user: {
            id: userId,
            username: "unknown",
            displayName: null,
            avatar: null,
            royalTitle: null,
          },
        };

    diagnostics.info("response.review.normalized", { reviewId: safeCompleteReview.id || null });

    // Send notification to recipe author (non-fatal — must never break a successful insert)
    diagnostics.setStage("notification");
    try {
      // NOTE: The recipes table does not have a userId column, so we can only notify
      // if the recipe was created from a local post (postId is set). We look up the
      // post author instead.
      const [recipeRow] = await db
        .select({ title: recipes.title, postId: recipes.postId })
        .from(recipes)
        .where(eq(recipes.id, recipeId))
        .limit(1);

      if (recipeRow?.postId) {
        const { posts: postsTable } = await import("../../shared/schema");
        const [postRow] = await db
          .select({ userId: postsTable.userId })
          .from(postsTable)
          .where(eq(postsTable.id, recipeRow.postId))
          .limit(1);

        if (postRow?.userId && postRow.userId !== userId && safeCompleteReview.user) {
          await sendRecipeReviewNotification(
            postRow.userId,
            userId,
            safeCompleteReview.user.username || safeCompleteReview.user.displayName || "Someone",
            safeCompleteReview.user.avatar,
            recipeId,
            recipeRow.title || "your recipe",
            rating
          );
        }
      }
      diagnostics.info("notification.success");
    } catch (notificationError) {
      // Notification delivery must never fail a successful create-review call.
      diagnostics.warn("notification.failed.nonfatal", {
        error: serializeErrorSafely(notificationError),
      });
    }

    diagnostics.setStage("response.serialize");
    diagnostics.info("response.success");
    res.status(201).json({ ...safeCompleteReview, photos: [] });
  } catch (error: any) {
    diagnostics.setStage("error.serialize");
    const errorObj = (error && typeof error === "object")
      ? error
      : { message: typeof error === "string" ? error : "Unknown error", raw: error };

    diagnostics.error("create.review.failed", {
      name: (errorObj as any).name,
      message: (errorObj as any).message,
      code: (errorObj as any).code,
      detail: (errorObj as any).detail,
      constraint: (errorObj as any).constraint,
      table: (errorObj as any).table,
      column: (errorObj as any).column,
      stack: (errorObj as any).stack?.split('\n').slice(0, 5).join('\n')
    });
    diagnostics.error("create.review.failed.full", serializeErrorSafely(errorObj));

    return sendCreateReviewError(res, {
      status: 500,
      error: "Failed to create review",
      details: "See the server log for this requestId", // the error itself is logged above (create.review.failed); never answered
      stage: diagnostics.getStage(),
      requestId: diagnostics.requestId,
      debug: debugContext,
    });
  }
});

// Update a review
router.put("/:reviewId", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id;
    const { reviewId } = req.params;
    const { rating, reviewText } = req.body;

    // Validate rating
    if (rating && (rating < 1 || rating > 5)) {
      return res.status(400).json({ error: "Rating must be between 1 and 5 spoons" });
    }

    // Check if review exists and belongs to user
    const [existingReview] = await db
      .select()
      .from(recipeReviews)
      .where(eq(recipeReviews.id, reviewId))
      .limit(1);

    if (!existingReview) {
      return res.status(404).json({ error: "Review not found" });
    }

    if (existingReview.userId !== userId) {
      return res.status(403).json({ error: "You can only edit your own reviews" });
    }

    // Editing changes the recipe's ratings: it needs current access to the recipe (deleting your own review does not).
    if (!(await recipeReviewsReadable([existingReview.recipeId], userId))) {
      return res.status(404).json({ error: "Review not found" });
    }

    // Update review
    const updateData: any = { updatedAt: new Date() };
    if (rating !== undefined) updateData.rating = rating;
    if (reviewText !== undefined) updateData.reviewText = reviewText;

    const [updatedReview] = await db
      .update(recipeReviews)
      .set(updateData)
      .where(eq(recipeReviews.id, reviewId))
      .returning();

    // Update recipe average rating if rating changed
    if (rating !== undefined) {
      await updateRecipeRating(existingReview.recipeId);
    }

    res.json(updatedReview);
  } catch (error: any) {
    console.error("Error updating review:", error);
    res.status(500).json({ error: "Failed to update review" });
  }
});

// Delete a review
router.delete("/:reviewId", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id;
    const { reviewId } = req.params;

    // Check if review exists and belongs to user
    const [existingReview] = await db
      .select()
      .from(recipeReviews)
      .where(eq(recipeReviews.id, reviewId))
      .limit(1);

    if (!existingReview) {
      return res.status(404).json({ error: "Review not found" });
    }

    if (existingReview.userId !== userId) {
      return res.status(403).json({ error: "You can only delete your own reviews" });
    }

    const recipeId = existingReview.recipeId;

    // Delete review (cascade will delete photos and helpful votes)
    await db.delete(recipeReviews).where(eq(recipeReviews.id, reviewId));

    // Update recipe average rating
    await updateRecipeRating(recipeId);

    res.json({ success: true });
  } catch (error: any) {
    console.error("Error deleting review:", error);
    res.status(500).json({ error: "Failed to delete review" });
  }
});

// Upload photo to a review
router.post(
  "/:reviewId/photos",
  requireAuth,
  upload,
  async (req: Request, res: Response) => {
    try {
      const userId = (req as any).user.id;
      const { reviewId } = req.params;
      const { caption } = req.body;

      if (!req.file) {
        return res.status(400).json({ error: "No photo uploaded" });
      }

      // Check if review exists and belongs to user
      const [existingReview] = await db
        .select()
        .from(recipeReviews)
        .where(eq(recipeReviews.id, reviewId))
        .limit(1);

      if (!existingReview) {
        return res.status(404).json({ error: "Review not found" });
      }

      if (existingReview.userId !== userId) {
        return res.status(403).json({ error: "You can only add photos to your own reviews" });
      }

      if (!(await recipeReviewsReadable([existingReview.recipeId], userId))) {
        return res.status(404).json({ error: "Review not found" });
      }

      // Ownership has been established above; only now are any bytes verified and stored. Both destinations get
      // the same generated name and the same server-decided content type.
      const photoUrl = await storeVerifiedImage(req.file, {
        folder: "reviews",
        prefix: "review-",
        localSubdirectory: "reviews",
        maxBytes: REVIEW_PHOTO_LIMIT_BYTES,
      });

      // Create photo record
      const photoData: InsertRecipeReviewPhoto = {
        reviewId,
        photoUrl,
        caption: caption || null,
      };

      const [photo] = await db.insert(recipeReviewPhotos).values(photoData).returning();

      res.status(201).json(photo);
    } catch (error: any) {
      if (error instanceof UnsupportedMediaError) {
        return res.status(error.status).json({ error: error.message });
      }
      console.error("Error uploading review photo:", error);
      res.status(500).json({ error: "Failed to upload photo" });
    }
  }
);

// Mark review as helpful
router.post("/:reviewId/helpful", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id;
    const { reviewId } = req.params;

    // Check if already marked as helpful
    if (!(await reviewRecipeReadable(reviewId, userId))) {
      return res.status(404).json({ error: "Review not found" });
    }

    const existing = await db
      .select()
      .from(reviewHelpful)
      .where(and(eq(reviewHelpful.reviewId, reviewId), eq(reviewHelpful.userId, userId)))
      .limit(1);

    if (existing.length > 0) {
      return res.status(400).json({ error: "You already marked this review as helpful" });
    }

    // Add helpful vote
    const helpfulData: InsertReviewHelpful = {
      reviewId,
      userId,
    };

    await db.insert(reviewHelpful).values(helpfulData);

    // Increment helpful count
    await db
      .update(recipeReviews)
      .set({ helpfulCount: sql`${recipeReviews.helpfulCount} + 1` })
      .where(eq(recipeReviews.id, reviewId));

    res.json({ success: true });
  } catch (error: any) {
    console.error("Error marking review as helpful:", error);
    res.status(500).json({ error: "Failed to mark review as helpful" });
  }
});

// Remove helpful mark
router.delete("/:reviewId/helpful", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id;
    const { reviewId } = req.params;

    // Delete helpful vote
    const result = await db
      .delete(reviewHelpful)
      .where(and(eq(reviewHelpful.reviewId, reviewId), eq(reviewHelpful.userId, userId)))
      .returning();

    if (result.length === 0) {
      return res.status(404).json({ error: "Helpful vote not found" });
    }

    // Decrement helpful count
    await db
      .update(recipeReviews)
      .set({ helpfulCount: sql`${recipeReviews.helpfulCount} - 1` })
      .where(eq(recipeReviews.id, reviewId));

    res.json({ success: true });
  } catch (error: any) {
    console.error("Error removing helpful mark:", error);
    res.status(500).json({ error: "Failed to remove helpful mark" });
  }
});

// Helper function to update recipe's average rating
async function updateRecipeRating(recipeId: string) {
  try {
    const stats = await db
      .select({
        avgRating: sql<number>`AVG(${recipeReviews.rating})::numeric(3,2)`,
        count: sql<number>`COUNT(*)::integer`,
      })
      .from(recipeReviews)
      .where(eq(recipeReviews.recipeId, recipeId));

    const { avgRating, count } = stats[0];

    // Try to update, but don't fail if columns don't exist yet
    try {
      await db
        .update(recipes)
        .set({
          averageRating: avgRating || "0",
          reviewCount: count || 0,
        })
        .where(eq(recipes.id, recipeId));
    } catch (updateError) {
      // Columns might not exist in database yet - that's ok, review still created
    }
  } catch (error) {
    console.error("Error in updateRecipeRating:", error);
    // Don't throw - allow review creation to succeed even if rating update fails
  }
}

export default router;
