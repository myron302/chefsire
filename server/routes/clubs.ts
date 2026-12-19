// server/routes/clubs.ts
import { z } from "zod";
import { viewerIdFrom } from "../lib/post-visibility";
import express, { type Request, type Response } from "express";
import { db } from "../db/index.js";
import { eq, and, desc, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  clubs,
  clubMemberships,
  clubPosts,
  challenges,
  challengeProgress,
  badges,
  userBadges,
  users,
  recipes,
} from "../../shared/schema.js";
import { requireAuth, optionalAuth } from "../middleware/index";
import { filterVisibleRecipeIds } from "../lib/recipe-visibility";
import { clubReadableToViewer } from "../lib/club-visibility";
import { memberMediaUrlAllowed, memberMediaUrlRefusal } from "../lib/member-media-url";

const router = express.Router();

/**
 * Who may read a club's contents.
 *
 * Public clubs (`is_public = true`) stay readable by everyone, exactly as before. Anything else -- including a
 * NULL flag -- is private and readable only by a row in club_memberships (owner/admin/moderator/member) or the
 * club's creator. A pending join request is not a membership, so an applicant is treated as a non-member.
 */
type ClubReadAccess =
  | { kind: "not_found" }
  | { kind: "private" }
  | { kind: "ok"; isMember: boolean; isAdmin: boolean };

async function resolveClubReadAccess(clubId: string, userId: string | null | undefined): Promise<ClubReadAccess> {
  const [club] = await db
    .select({ creatorId: clubs.creatorId, isPublic: clubs.isPublic })
    .from(clubs)
    .where(eq(clubs.id, clubId))
    .limit(1);
  if (!club) return { kind: "not_found" };

  let isMember = false;
  let isAdmin = false;
  if (userId) {
    const [membership] = await db
      .select({ role: clubMemberships.role })
      .from(clubMemberships)
      .where(and(eq(clubMemberships.clubId, clubId), eq(clubMemberships.userId, userId)))
      .limit(1);
    if (membership) {
      isMember = true;
      const role = (membership.role as any) ?? "member";
      isAdmin = role === "owner" || role === "admin" || role === "moderator";
    }
    // The creator is treated as member/admin even if their membership row is missing.
    if (club.creatorId === userId) {
      isMember = true;
      isAdmin = true;
    }
  }

  if (club.isPublic !== true && !isMember) return { kind: "private" };
  return { kind: "ok", isMember, isAdmin };
}

function sendClubAccessDenied(res: Response, access: ClubReadAccess) {
  if (access.kind === "not_found") return res.status(404).json({ message: "Club not found" });
  return res.status(403).json({ message: "This club is private", code: "CLUB_PRIVATE" });
}

// ============================================================
// CLUBS MANAGEMENT
// ============================================================

// Browse clubs
router.get("/", async (req: Request, res: Response) => {
  try {
    const { category, search, sort } = req.query;

    const allClubs = await db
      .select({
        club: clubs,
        memberCount: sql`count(distinct ${clubMemberships.id})`,
        postCount: sql`count(distinct ${clubPosts.id})`,
      })
      .from(clubs)
      .leftJoin(clubMemberships, eq(clubs.id, clubMemberships.clubId))
      .leftJoin(clubPosts, eq(clubs.id, clubPosts.clubId))
      .where(eq(clubs.isPublic, true))
      .groupBy(clubs.id)
      .$dynamic();

    let filtered = await allClubs;

    if (category && category !== "all") {
      filtered = filtered.filter((c) => c.club.category === category);
    }

    if (search) {
      const searchLower = (search as string).toLowerCase();
      filtered = filtered.filter(
        (c) =>
          c.club.name.toLowerCase().includes(searchLower) ||
          c.club.description?.toLowerCase().includes(searchLower)
      );
    }

    if (sort === "members") {
      // drizzle sql count returns number-like; keep as-is like your current file
      filtered.sort((a: any, b: any) => b.memberCount - a.memberCount);
    } else if (sort === "activity") {
      filtered.sort((a: any, b: any) => b.postCount - a.postCount);
    } else {
      filtered.sort(
        (a: any, b: any) =>
          new Date(b.club.createdAt).getTime() -
          new Date(a.club.createdAt).getTime()
      );
    }

    res.json({ clubs: filtered });
  } catch (error) {
    console.error("Error browsing clubs:", error);
    res.status(500).json({ message: "Failed to browse clubs" });
  }
});

/**
 * POST /api/clubs set is_public from `isPublic !== false`, so the STRING "false" made a club -- and its posts and
 * recipes -- public, and a non-string name threw inside the handler (500). Types only: no new limit, and an absent
 * isPublic still means public, as it always has.
 */
const createClubBodySchema = z.object({
  name: z.string(),
  description: z.string().nullable().optional(),
  category: z.string().nullable().optional(),
  rules: z.string().nullable().optional(),
  isPublic: z.boolean().optional(),
});

// Create club
router.post("/", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const body = createClubBodySchema.safeParse(req.body ?? {});
    if (!body.success) {
      const nameIssue = body.error.issues.some((issue) => issue.path[0] === "name");
      return res.status(400).json({ message: nameIssue ? "Club name is required" : "Invalid club details" });
    }
    const { name, description, category, rules, isPublic } = body.data;

    if (!name.trim()) {
      return res.status(400).json({ message: "Club name is required" });
    }

    const [club] = await db
      .insert(clubs)
      .values({
        creatorId: userId,
        name: name.trim(),
        description: description || null,
        category: category || "general",
        rules: rules || null,
        isPublic: isPublic !== false,
      })
      .returning();

    await db.insert(clubMemberships).values({
      clubId: club.id,
      userId,
      role: "owner",
    });

    res.json({ club });
  } catch (error) {
    console.error("Error creating club:", error);
    res.status(500).json({ message: "Failed to create club" });
  }
});

// Join club
router.post("/:id/join", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const clubId = req.params.id;

    const [club] = await db
      .select()
      .from(clubs)
      .where(eq(clubs.id, clubId))
      .limit(1);

    if (!club) {
      return res.status(404).json({ message: "Club not found" });
    }

    if (!club.isPublic) {
      return res.status(403).json({ message: "This club is private" });
    }

    const [existingMembership] = await db
      .select()
      .from(clubMemberships)
      .where(
        and(
          eq(clubMemberships.clubId, clubId),
          eq(clubMemberships.userId, userId)
        )
      )
      .limit(1);

    if (existingMembership) {
      return res.status(400).json({ message: "You are already a member" });
    }

    const [membership] = await db
      .insert(clubMemberships)
      .values({
        clubId,
        userId,
        role: "member",
      })
      .returning();

    res.json({ membership });
  } catch (error) {
    console.error("Error joining club:", error);
    res.status(500).json({ message: "Failed to join club" });
  }
});

// Leave club
router.post("/:id/leave", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const clubId = req.params.id;

    const [membership] = await db
      .select()
      .from(clubMemberships)
      .where(
        and(
          eq(clubMemberships.clubId, clubId),
          eq(clubMemberships.userId, userId)
        )
      )
      .limit(1);

    if (!membership) {
      return res
        .status(404)
        .json({ message: "You are not a member of this club" });
    }

    if (membership.role === "owner") {
      return res.status(400).json({
        message:
          "Club owner cannot leave. Transfer ownership or delete the club.",
      });
    }

    await db
      .delete(clubMemberships)
      .where(
        and(
          eq(clubMemberships.clubId, clubId),
          eq(clubMemberships.userId, userId)
        )
      );

    res.json({ message: "Left club successfully" });
  } catch (error) {
    console.error("Error leaving club:", error);
    res.status(500).json({ message: "Failed to leave club" });
  }
});

// Get user's clubs (MUST come before GET /:id)
router.get("/my-clubs", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const allMembers = alias(clubMemberships, "all_members");

    const userClubs = await db
      .select({
        club: clubs,
        membership: clubMemberships,
        memberCount: sql<number>`count(distinct ${allMembers.id})`,
      })
      .from(clubMemberships)
      .innerJoin(clubs, eq(clubMemberships.clubId, clubs.id))
      // A Drizzle table has no `.as()`; `alias()` is how a table joins itself. The old call threw a TypeError before any query ran,
      // so "my clubs" answered 500 to every signed-in member.
      .leftJoin(allMembers, eq(allMembers.clubId, clubs.id))
      .where(eq(clubMemberships.userId, userId))
      .groupBy(clubs.id, clubMemberships.id)
      .orderBy(desc(clubMemberships.joinedAt));

    res.json({ clubs: userClubs });
  } catch (error) {
    console.error("Error fetching user clubs:", error);
    res.status(500).json({ message: "Failed to fetch clubs" });
  }
});

// ============================================================
// CLUB POSTS
// ============================================================

// Get club posts
router.get("/:id/posts", optionalAuth, async (req: Request, res: Response) => {
  try {
    const clubId = req.params.id;
    const { limit = 20, offset = 0 } = req.query;

    const access = await resolveClubReadAccess(clubId, viewerIdFrom(req));
    if (access.kind !== "ok") return sendClubAccessDenied(res, access);

    const rows = await db
      .select({
        post: clubPosts,
        author: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          avatar: users.avatar,
        },
        recipe: recipes,
      })
      .from(clubPosts)
      .innerJoin(users, eq(clubPosts.userId, users.id))
      .leftJoin(recipes, eq(clubPosts.recipeId, recipes.id))
      .where(eq(clubPosts.clubId, clubId))
      .orderBy(desc(clubPosts.createdAt))
      .limit(parseInt(limit as string))
      .offset(parseInt(offset as string));

    // A post may reference a recipe created for a DIFFERENT private club (shared by someone in both); only show what this viewer may see.
    const visibleRecipeIds = await filterVisibleRecipeIds(
      rows.map((row: any) => row.post.recipeId).filter(Boolean),
      viewerIdFrom(req),
    );

    // Flatten into the shape the club page expects
    const posts = rows.map((row: any) => {
      const p = row.post;
      const caption = String(p.content ?? "");

      // The recipe reference is redacted as a whole -- id, nested object and the "recipe" post type derived from it -- when this viewer
      // cannot read that recipe (e.g. a historical post linking a recipe private to another club). The stored link is untouched.
      const recipeRef: string | null = p.recipeId && visibleRecipeIds.has(p.recipeId) ? p.recipeId : null;
      const inferredType: "post" | "recipe" | "review" = recipeRef
        ? "recipe"
        : caption.trim().startsWith("📝 Review:")
        ? "review"
        : "post";

      return {
        id: p.id,
        clubId: p.clubId,
        userId: p.userId,
        caption,
        imageUrl: p.imageUrl ?? null,
        tags: null,
        postType: inferredType,
        recipeId: recipeRef,
        reviewId: null,
        createdAt: p.createdAt,
        user: {
          id: row.author.id,
          username: row.author.username,
          avatarUrl: row.author.avatar ?? null,
        },
        recipe: recipeRef && row.recipe && row.recipe.id === recipeRef ? row.recipe : null,
      };
    });

    res.json({ posts });
  } catch (error) {
    console.error("Error fetching club posts:", error);
    res.status(500).json({ message: "Failed to fetch club posts" });
  }
});

// Create club post (supports post / recipe / review templates)
router.post("/:id/posts", requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const clubId = req.params.id;

    const body: any = req.body || {};

    // Accept both {content} and {caption} from client
    const postType = (body.postType || "post") as "post" | "recipe" | "review";
    const contentRaw = body.caption ?? body.content ?? "";
    const content = String(contentRaw ?? "").trim();
    const imageUrl = (body.imageUrl ?? null) as string | null;

    const recipeId = (body.recipeId ?? null) as string | null;
    const recipe = body.recipe as
      | {
          title: string;
          imageUrl?: string | null;
          ingredients: string[];
          instructions: string[];
          cookTime?: number | null;
          servings?: number | null;
          difficulty?: string | null;
        }
      | undefined;

    // A club post's picture, and its recipe's, must be ChefSire uploads (lib/member-media-url).
    if (!memberMediaUrlAllowed(body.imageUrl)) return res.status(400).json(memberMediaUrlRefusal("imageUrl"));
    if (recipe !== undefined && recipe !== null && typeof recipe === "object" && !memberMediaUrlAllowed(recipe.imageUrl)) {
      return res.status(400).json(memberMediaUrlRefusal("recipe.imageUrl"));
    }

    // Allow image-only posts, but still require *something* meaningful.
    if (!content && !imageUrl && !recipe && !recipeId) {
      return res
        .status(400)
        .json({ message: "Post content or media is required" });
    }

    const [membership] = await db
      .select()
      .from(clubMemberships)
      .where(
        and(
          eq(clubMemberships.clubId, clubId),
          eq(clubMemberships.userId, userId)
        )
      )
      .limit(1);

    if (!membership) {
      return res.status(403).json({ message: "You must be a member to post" });
    }

    // Referencing an existing recipe only LINKS it: the recipe's own visibility never changes, and it is not copied. The poster must be
    // able to see it, and a recipe that is private to another club cannot be pushed into this one.
    let linkedRecipeId: string | null = recipeId || null;
    if (linkedRecipeId) {
      const [referenced] = await db
        .select({ id: recipes.id, originClubId: recipes.originClubId })
        .from(recipes)
        .where(eq(recipes.id, String(linkedRecipeId)))
        .limit(1);
      const readable = referenced ? (await filterVisibleRecipeIds([referenced.id], userId)).has(referenced.id) : false;
      if (!referenced || !readable) return res.status(404).json({ message: "Recipe not found" });
      if (referenced.originClubId && referenced.originClubId !== clubId) {
        const [origin] = await db.select({ isPublic: clubs.isPublic }).from(clubs).where(eq(clubs.id, referenced.originClubId)).limit(1);
        if (origin?.isPublic !== true) {
          return res.status(403).json({ message: "This recipe is private to another club" });
        }
      }
    }

    const isRecipeTemplate =
      postType === "recipe" ||
      (!!recipe &&
        typeof recipe.title === "string" &&
        Array.isArray(recipe.ingredients) &&
        Array.isArray(recipe.instructions));

    // ✅ PATCH: validate + trim + fallback imageUrl
    if (!linkedRecipeId && isRecipeTemplate && recipe) {
      const title = String(recipe.title ?? "").trim();

      const cleanIngredients = Array.isArray(recipe.ingredients)
        ? recipe.ingredients.map((s) => String(s ?? "").trim()).filter(Boolean)
        : [];

      const cleanInstructions = Array.isArray(recipe.instructions)
        ? recipe.instructions.map((s) => String(s ?? "").trim()).filter(Boolean)
        : [];

      if (!title) {
        return res.status(400).json({ message: "Recipe title is required" });
      }
      if (!cleanIngredients.length) {
        return res
          .status(400)
          .json({ message: "At least one ingredient is required" });
      }
      if (!cleanInstructions.length) {
        return res
          .status(400)
          .json({ message: "At least one instruction step is required" });
      }

      const [createdRecipe] = await db
        .insert(recipes)
        .values({
          postId: null, // club recipes are not linked to a social post row
          originClubId: clubId, // created for this club: private exactly while the club is private
          title,
          imageUrl: (recipe.imageUrl ?? imageUrl) ?? null,
          ingredients: cleanIngredients,
          instructions: cleanInstructions,
          cookTime: recipe.cookTime ?? null,
          servings: recipe.servings ?? null,
          difficulty: recipe.difficulty ?? null,
        } as any)
        .returning();

      linkedRecipeId = createdRecipe?.id ?? null;
    }

    const [post] = await db
      .insert(clubPosts)
      .values({
        clubId,
        userId,
        content: content || "", // club_posts.content is NOT NULL
        imageUrl: imageUrl ?? null,
        recipeId: linkedRecipeId,
      })
      .returning();

    const inferredType: "post" | "recipe" | "review" = post.recipeId
      ? "recipe"
      : content.trim().startsWith("📝 Review:")
      ? "review"
      : "post";

    res.json({
      post: {
        id: post.id,
        clubId: post.clubId,
        userId: post.userId,
        caption: post.content ?? "",
        imageUrl: post.imageUrl ?? null,
        tags: null,
        postType: inferredType,
        recipeId: post.recipeId ?? null,
        reviewId: null,
        createdAt: post.createdAt,
      },
    });
  } catch (error) {
    console.error("Error creating club post:", error);
    res.status(500).json({ message: "Failed to create post" });
  }
});

// Update club post
router.patch(
  "/:id/posts/:postId",
  requireAuth,
  async (req: Request, res: Response) => {
    try {
      const userId = req.user!.id;
      const clubId = req.params.id;
      const postId = req.params.postId;
      const { content, caption } = req.body;

      const nextContent = String((caption ?? content) ?? "").trim();

      if (!nextContent) {
        return res.status(400).json({ message: "Post content is required" });
      }

      // Editing is a club action: a user who has left (or never joined) a private club cannot reach its posts.
      const access = await resolveClubReadAccess(clubId, userId);
      if (access.kind !== "ok") return sendClubAccessDenied(res, access);

      const [existingPost] = await db
        .select()
        .from(clubPosts)
        .where(and(eq(clubPosts.id, postId), eq(clubPosts.clubId, clubId)))
        .limit(1);

      if (!existingPost) {
        return res.status(404).json({ message: "Post not found" });
      }

      if (existingPost.userId !== userId) {
        return res
          .status(403)
          .json({ message: "You can only edit your own posts" });
      }

      const [post] = await db
        .update(clubPosts)
        .set({ content: nextContent })
        .where(and(eq(clubPosts.id, postId), eq(clubPosts.clubId, clubId)))
        .returning();

      // Same redaction as the list: the raw row would otherwise carry a recipe id the author may no longer be able to read.
      const readable = post.recipeId ? await filterVisibleRecipeIds([post.recipeId], userId) : new Set<string>();
      return res.json({ post: { ...post, recipeId: post.recipeId && readable.has(post.recipeId) ? post.recipeId : null } });
    } catch (error) {
      console.error("Error updating post:", error);
      return res.status(500).json({ message: "Failed to update post" });
    }
  }
);

// ============================================================
// CHALLENGES
// ============================================================

// Browse challenges (MUST come before GET /:id)
router.get("/challenges", optionalAuth, async (req: Request, res: Response) => {
  try {
    const { status } = req.query;

    const allChallenges = await db
      .select({
        challenge: challenges,
        participantCount: sql`count(distinct ${challengeProgress.userId})`,
      })
      .from(challenges)
      .leftJoin(
        challengeProgress,
        eq(challenges.id, challengeProgress.challengeId)
      )
      // Challenges that belong to a private club exist only for that club's creator and members (shared club rule).
      .where(clubReadableToViewer(sql`${challenges.clubId}`, viewerIdFrom(req)))
      .groupBy(challenges.id)
      .orderBy(desc(challenges.startDate))
      .$dynamic();

    let filtered = await allChallenges;

    if (status) {
      const now = new Date();
      filtered = filtered.filter((c: any) => {
        const start = new Date(c.challenge.startDate);
        const end = new Date(c.challenge.endDate);
        if (status === "active") return start <= now && end >= now;
        if (status === "upcoming") return start > now;
        if (status === "completed") return end < now;
        return true;
      });
    }

    res.json({ challenges: filtered });
  } catch (error) {
    console.error("Error browsing challenges:", error);
    res.status(500).json({ message: "Failed to browse challenges" });
  }
});

// Get challenge details
router.get("/challenges/:id", optionalAuth, async (req: Request, res: Response) => {
  try {
    const challengeId = req.params.id;

    // A private-club challenge the viewer cannot read is indistinguishable from a missing one.
    const [challenge] = await db
      .select()
      .from(challenges)
      .where(and(eq(challenges.id, challengeId), clubReadableToViewer(sql`${challenges.clubId}`, viewerIdFrom(req))))
      .limit(1);

    if (!challenge) {
      return res.status(404).json({ message: "Challenge not found" });
    }

    const [stats] = await db
      .select({
        participantCount: sql`count(distinct ${challengeProgress.userId})`,
        // `is_completed` is canonical, but count either flag to tolerate legacy drift.
        completedCount: sql`count(*) filter (where ${challengeProgress.isCompleted} = true or ${challengeProgress.completed} = true)`,
      })
      .from(challengeProgress)
      .where(eq(challengeProgress.challengeId, challengeId));

    res.json({ challenge, stats });
  } catch (error) {
    console.error("Error fetching challenge details:", error);
    res.status(500).json({ message: "Failed to fetch challenge details" });
  }
});

// Join challenge
router.post(
  "/challenges/:id/join",
  requireAuth,
  async (req: Request, res: Response) => {
    try {
      const userId = req.user!.id;
      const challengeId = req.params.id;

      // Membership is re-verified on every mutation, whatever the caller could see before.
      const [challenge] = await db
        .select()
        .from(challenges)
        .where(and(eq(challenges.id, challengeId), clubReadableToViewer(sql`${challenges.clubId}`, userId)))
        .limit(1);

      if (!challenge) {
        return res.status(404).json({ message: "Challenge not found" });
      }

      const [existingProgress] = await db
        .select()
        .from(challengeProgress)
        .where(
          and(
            eq(challengeProgress.challengeId, challengeId),
            eq(challengeProgress.userId, userId)
          )
        )
        .limit(1);

      if (existingProgress) {
        return res.status(400).json({
          message: "You are already participating in this challenge",
        });
      }

      const [progress] = await db
        .insert(challengeProgress)
        .values({
          challengeId,
          userId,
          currentProgress: 0,
          currentStreak: 0,
          completedSteps: [],
          completed: false,
          isCompleted: false,
        })
        .returning();

      res.json({ progress });
    } catch (error) {
      console.error("Error joining challenge:", error);
      res.status(500).json({ message: "Failed to join challenge" });
    }
  }
);

// Update challenge progress
router.post(
  "/challenges/:id/progress",
  requireAuth,
  async (req: Request, res: Response) => {
    try {
      const userId = req.user!.id;
      const challengeId = req.params.id;
      const { step, recipeId } = req.body;

      // Current access to the challenge's club is required to record progress; a removed member gets the same 404 as a missing challenge.
      const [accessible] = await db
        .select({ id: challenges.id })
        .from(challenges)
        .where(and(eq(challenges.id, challengeId), clubReadableToViewer(sql`${challenges.clubId}`, userId)))
        .limit(1);
      if (!accessible) {
        return res.status(404).json({ message: "Challenge not found" });
      }

      const [progress] = await db
        .select()
        .from(challengeProgress)
        .where(
          and(
            eq(challengeProgress.challengeId, challengeId),
            eq(challengeProgress.userId, userId)
          )
        )
        .limit(1);

      if (!progress) {
        return res
          .status(404)
          .json({ message: "You are not participating in this challenge" });
      }

      const completedSteps = progress.completedSteps || [];
      completedSteps.push({
        step,
        completedAt: new Date().toISOString(),
        recipeId: recipeId || null,
      });

      const newProgress = progress.currentProgress + 1;

      const [challenge] = await db
        .select()
        .from(challenges)
        .where(eq(challenges.id, challengeId))
        .limit(1);

      const requirements = (challenge as any)?.requirements || [];
      const totalRequired = requirements.reduce(
        (sum: number, req: any) => sum + (req.target || 1),
        0
      );
      // `is_completed` is canonical in application logic, but we preserve backward
      // compatibility with legacy rows where only `completed` may have been set.
      const persistedCompletion = Boolean(progress.isCompleted || progress.completed);
      const isCompleted = persistedCompletion || newProgress >= totalRequired;

      const [updated] = await db
        .update(challengeProgress)
        .set({
          currentProgress: newProgress,
          completedSteps,
          completed: isCompleted,
          isCompleted,
          completedAt: isCompleted ? new Date().toISOString() : null,
        })
        .where(eq(challengeProgress.id, (progress as any).id))
        .returning();

      if (isCompleted && (challenge as any)?.rewards) {
        for (const reward of (challenge as any).rewards as any[]) {
          if (reward.type === "badge") {
            await db
              .insert(userBadges)
              .values({
                userId,
                badgeId: reward.value,
              })
              .onConflictDoNothing();
          }
        }
      }

      res.json({ progress: updated, isCompleted });
    } catch (error) {
      console.error("Error updating challenge progress:", error);
      res.status(500).json({ message: "Failed to update progress" });
    }
  }
);

// ============================================================
// CLUB DETAILS
// ============================================================

// Get club details (MUST be after /my-clubs and /challenges)
router.get("/:id", optionalAuth, async (req: Request, res: Response) => {
  try {
    const clubId = req.params.id;

    const access = await resolveClubReadAccess(clubId, viewerIdFrom(req));
    if (access.kind !== "ok") return sendClubAccessDenied(res, access);
    const { isMember, isAdmin } = access;

    const [row] = await db
      .select({
        club: clubs,
        creator: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          avatar: users.avatar,
        },
      })
      .from(clubs)
      .innerJoin(users, eq(clubs.creatorId, users.id))
      .where(eq(clubs.id, clubId))
      .limit(1);

    if (!row) {
      return res.status(404).json({ message: "Club not found" });
    }

    const [counts] = await db
      .select({
        memberCount: sql`count(distinct ${clubMemberships.id})`,
        postCount: sql`count(distinct ${clubPosts.id})`,
      })
      .from(clubs)
      .leftJoin(clubMemberships, eq(clubs.id, clubMemberships.clubId))
      .leftJoin(clubPosts, eq(clubs.id, clubPosts.clubId))
      .where(eq(clubs.id, clubId))
      .groupBy(clubs.id);

    const memberCount = Number((counts as any)?.memberCount ?? 0);
    const postCount = Number((counts as any)?.postCount ?? 0);

    res.json({
      // Flatten `club` for the client (client expects club fields directly)
      club: row.club,
      creator: row.creator,
      stats: {
        memberCount,
        postCount,
        isMember,
        isAdmin,
      },
    });
  } catch (error) {
    console.error("Error fetching club details:", error);
    res.status(500).json({ message: "Failed to fetch club details" });
  }
});

export default router;
