import { searchTrigramEnabled, searchTerm, literalContains, trigramMatch, trigramOrder } from "./lib/search-trigram";
// server/storage.ts — COMPLETE FILE WITH DRINKS
import "./lib/load-env";
import { drizzle } from "drizzle-orm/neon-serverless";
import { canonicalEmail } from "./lib/email-canonical";
import { newUsernameProblem, prepareNewUsername } from "./lib/username-rules";
import { eq, desc, and, or, sql, asc, ilike, inArray, exists } from "drizzle-orm";
import { pool as sharedPool } from "./db/index";

import {
  users,
  posts,
  recipes,
  recipeRemixes,
  remixLikes,
  remixSaves,
  stories,
  likes,
  comments,
  commentLikes,
  follows,
  followRequests,
  cateringInquiries,
  cateringAvailabilitySettings,
  products,
  mealPlans,
  mealPlanEntries,
  pantryItems,
  pantryHouseholds,
  pantryHouseholdMembers,
  nutritionLogs,
  customDrinks,
  drinkPhotos,
  drinkLikes,
  drinkSaves,
  recipeSaves,
  userDrinkStats,
  emailVerificationTokens,
  type User,
  type InsertUser,
  type Post,
  type InsertPost,
  type Recipe,
  type InsertRecipe,
  type Story,
  type InsertStory,
  type Like,
  type InsertLike,
  type Comment,
  type InsertComment,
  type Follow,
  type InsertFollow,
  type PostWithUser,
  type StoryWithUser,
  type CommentWithUser,
  type CateringInquiry,
  type InsertCateringInquiry,
  type ChefWithCatering,
  type Product,
  type InsertProduct,
  type ProductWithSeller,
  type CustomDrink,
  type InsertCustomDrink,
  type DrinkPhoto,
  type InsertDrinkPhoto,
  type DrinkLike,
  type InsertDrinkLike,
  type DrinkSave,
  type InsertDrinkSave,
  type RecipeSave,
  type InsertRecipeSave,
  type UserDrinkStats,
  type InsertUserDrinkStats,
  type CustomDrinkWithUser,
  type DrinkAuthor,
  type CommentLike,
  type InsertCommentLike,
} from "@shared/schema";
import { isProviderInRange, milesBetween, type Coordinates } from "./services/catering-geo";
import { visiblePostsCondition } from "./lib/post-visibility";
import { accountHidden } from "./lib/account-hidden-sql";
import { recipeVisibleToViewer } from "./lib/recipe-visibility";
import { serializePublicUser } from "./serializers/public-user";
import { CUSTOM_DRINK_OWNER_EDITABLE_FIELDS, type CustomDrinkOwnerPatch } from "../shared/custom-drink-mutations";
import { purgeRemixEngagementForUser } from "./lib/remix-engagement-cleanup";
import { lockMemberForContentWrite } from "./lib/member-content-write-lock";
import { withRealSampleCounts } from "./lib/sample-post-counts";
import { isSamplePost, SAMPLE_POST_IDS } from "../shared/social-sample";
import type { PasswordHash } from "./lib/password-hash";

/**
 * Database-ready user data. `password` can only be a `PasswordHash` (from `hashPassword`) or null/absent for
 * OAuth/passwordless accounts, so a raw registration string cannot be handed to persistence by accident.
 */
export type NewUserRecord = Omit<InsertUser, "password"> & { password?: PasswordHash | null };

// Reuse the shared pool so there's only one connection pool in the process
const _db = sharedPool ? drizzle(sharedPool) : null;

function getDb() {
  if (!_db) {
    const err: any = new Error("Database not configured (set DATABASE_URL).");
    err.status = 503;
    throw err;
  }
  return _db;
}

export interface IStorage {
  // Users
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  createUser(user: NewUserRecord): Promise<User>;
  updateUser(id: string, updates: Partial<User>): Promise<User | undefined>;
  updateUserProfile(id: string, updates: Partial<User>): Promise<User | undefined>;
  getSuggestedUsers(userId: string, limit?: number): Promise<User[]>;
  searchUsers(query: string, limit?: number): Promise<User[]>;
  deleteUser(userId: string): Promise<boolean>;

  // Email Verification
  findByEmail(email: string): Promise<User | undefined>;
  isUsernameTaken(username: string): Promise<boolean>;
  findByLoginUsername(username: string): Promise<User | undefined>;
  findByLoginPhone(phone: string): Promise<User | undefined>;
  findById(id: string): Promise<User | undefined>;
  findVerificationToken(hashedToken: string): Promise<any | undefined>;
  verifyUserEmail(userId: string): Promise<void>;
  deleteVerificationToken(hashedToken: string): Promise<void>;
  deleteVerificationTokensByUserId(userId: string): Promise<void>;

  // Posts
  getPost(id: string): Promise<Post | undefined>;
  getPostWithUser(id: string): Promise<PostWithUser | undefined>;
  createPost(post: InsertPost): Promise<Post>;
  updatePost(id: string, updates: Partial<Post>): Promise<Post | undefined>;
  /** Update scoped to the owner: the WHERE clause carries the authorization, so there is no check/act gap. */
  updatePostAsOwner(id: string, ownerId: string, updates: Partial<Post>): Promise<Post | undefined>;
  /** Deleting scoped to `ownerId` when given; the post row is removed only if it still belongs to that user. */
  deletePost(id: string, ownerId?: string): Promise<boolean>;
  /** Post lists are filtered to what `viewerId` (the authenticated viewer, or undefined for anonymous) may see. */
  getFeedPosts(viewerId?: string, offset?: number, limit?: number): Promise<PostWithUser[]>;
  getUserPosts(userId: string, offset?: number, limit?: number, viewerId?: string): Promise<PostWithUser[]>;
  getExplorePosts(offset?: number, limit?: number, viewerId?: string): Promise<PostWithUser[]>;

  // Recipes
  getRecipe(id: string): Promise<Recipe | undefined>;
  getRecipeByPostId(postId: string): Promise<Recipe | undefined>;
  createRecipe(recipe: InsertRecipe): Promise<Recipe>;
  updateRecipe(id: string, updates: Partial<Recipe>): Promise<Recipe | undefined>;
  getTrendingRecipes(limit?: number, viewerId?: string | null): Promise<(Recipe & { post: PostWithUser })[]>;
  searchLocalRecipes(searchParams: {
    q?: string;
    cuisines?: string[];
    diets?: string[];
    mealTypes?: string[];
    pageSize?: number;
    offset?: number;
    viewerId?: string | null;
  }): Promise<any[]>;

  // Stories/Bites, Likes, Comments, Follows
  getStory(id: string): Promise<Story | undefined>;
  createStory(story: InsertStory): Promise<Story>;
  getActiveStories(userId?: string): Promise<StoryWithUser[]>;
  getUserStories(userId: string): Promise<Story[]>;
  likePost(userId: string, postId: string): Promise<Like>;
  unlikePost(userId: string, postId: string): Promise<boolean>;
  isPostLiked(userId: string, postId: string): Promise<boolean>;
  getPostLikes(postId: string): Promise<Like[]>;
  getComment(id: string): Promise<Comment | undefined>;
  createComment(comment: InsertComment): Promise<Comment>;
  deleteComment(id: string): Promise<boolean>;
  /** Delete scoped to the comment's author, so authorization lives in the DELETE predicate itself. */
  deleteCommentAsAuthor(id: string, authorId: string): Promise<boolean>;
  getPostComments(postId: string): Promise<CommentWithUser[]>;
  /** Like a comment */
  likeComment(userId: string, commentId: string): Promise<CommentLike>;
  /** Unlike a previously liked comment */
  unlikeComment(userId: string, commentId: string): Promise<boolean>;
  /** Check if a given user has liked a particular comment */
  isCommentLiked(userId: string, commentId: string): Promise<boolean>;
  /** Retrieve all likes for a specific comment */
  getCommentLikes(commentId: string): Promise<CommentLike[]>;
  followUser(followerId: string, followingId: string): Promise<Follow>;
  /**
   * Open (or reuse) a pending follow request for a private account. `created` is true only for the call that
   * actually inserted the row, so a caller can act once (notify, log) even when requests race.
   */
  createFollowRequestIfAbsent(
    requesterId: string,
    targetId: string
  ): Promise<{ id: string | null; created: boolean }>;
  /** The pending follow request this requester has open against this target, if any. */
  getPendingFollowRequest(requesterId: string, targetId: string): Promise<{ id: string } | undefined>;
  /** Cancel the requester's OWN pending request. Scoped to the requester, so it cannot cancel anyone else's. */
  cancelFollowRequest(requesterId: string, targetId: string): Promise<boolean>;
  unfollowUser(followerId: string, followingId: string): Promise<boolean>;
  isFollowing(followerId: string, followingId: string): Promise<boolean>;
  getFollowers(userId: string): Promise<User[]>;
  getFollowing(userId: string): Promise<User[]>;

  // Catering
  enableCatering(
    userId: string,
    location: string,
    radius: number,
    bio?: string,
    coordinates?: Coordinates
  ): Promise<User | undefined>;
  disableCatering(userId: string): Promise<User | undefined>;
  updateCateringSettings(userId: string, settings: {
    location?: string;
    radius?: number;
    bio?: string;
    available?: boolean;
    coordinates?: Coordinates;
  }): Promise<User | undefined>;
  findChefsInRadius(visitor: Coordinates, radiusMiles: number, limit?: number): Promise<ChefWithCatering[]>;
  createCateringInquiry(inquiry: InsertCateringInquiry): Promise<CateringInquiry>;
  getCateringInquiries(chefId: string, page: number, limit: number): Promise<{ inquiries: CateringInquiry[]; total: number }>;
  getCateringInquiry(id: string): Promise<CateringInquiry | undefined>;
  updateCateringInquiry(id: string, updates: { status: string }): Promise<CateringInquiry | undefined>;

  // Marketplace
  createProduct(product: InsertProduct): Promise<Product>;
  getProduct(id: string): Promise<Product | undefined>;
  getProductWithSeller(id: string): Promise<ProductWithSeller | undefined>;
  getUserProducts(sellerId: string, offset?: number, limit?: number): Promise<ProductWithSeller[]>;
  searchProducts(query?: string, category?: string, location?: string, offset?: number, limit?: number): Promise<ProductWithSeller[]>;
  updateProduct(id: string, updates: Partial<Product>): Promise<Product | undefined>;
  deleteProduct(id: string): Promise<boolean>;

  // Nutrition
  enableNutritionPremium(userId: string, trialDays: number): Promise<User | undefined>;
  updateNutritionGoals(userId: string, goals: {
    dailyCalorieGoal?: number;
    macroGoals?: { protein: number; carbs: number; fat: number };
    dietaryRestrictions?: string[];
  }): Promise<User | undefined>;
  logNutrition(userId: string, log: {
    date: Date;
    mealType: string;
    recipeId?: string;
    customFoodName?: string;
    servings: number;
    calories: number;
    protein?: number;
    carbs?: number;
    fat?: number;
    fiber?: number;
    sodium?: number;
    sugar?: number;
    imageUrl?: string;
  }): Promise<any>;
  getDailyNutritionSummary(userId: string, date: Date): Promise<any>;
  getNutritionLogs(userId: string, startDate: Date, endDate: Date): Promise<any[]>;

  // Meal Plans
  createMealPlan(userId: string, plan: {
    name: string;
    startDate: Date;
    endDate: Date;
    isTemplate: boolean;
  }): Promise<any>;
  getMealPlan(id: string): Promise<any>;
  getUserMealPlans(userId: string): Promise<any[]>;
  addMealPlanEntry(planId: string, entry: {
    recipeId?: string;
    date: Date;
    mealType: string;
    servings: number;
    customName?: string;
    customCalories?: number;
  }): Promise<any>;

  // Pantry
  addPantryItem(userId: string, item: {
    name: string;
    category?: string;
    quantity?: number;
    unit?: string;
    expirationDate?: Date;
    notes?: string;
  }): Promise<any>;
  getPantryItems(userId: string): Promise<any[]>;
  updatePantryItem(itemId: string, updates: {
    quantity?: number;
    expirationDate?: Date;
    notes?: string;
  }): Promise<any>;
  deletePantryItem(itemId: string): Promise<boolean>;
  getExpiringItems(userId: string, daysAhead: number): Promise<any[]>;

  // Pantry households
  getPantryHousehold(userId: string): Promise<{ household: any | null }>;
  createPantryHousehold(userId: string, name: string): Promise<any>;
  joinPantryHousehold(userId: string, inviteCode: string): Promise<any>;
  leavePantryHousehold(userId: string): Promise<{ ok: true }>;

  // Pantry-based suggestions
  getRecipesFromPantryItems(userId: string, options: {
    requireAllIngredients?: boolean;
    maxMissingIngredients?: number;
    includeExpiringSoon?: boolean;
    limit?: number;
  }): Promise<any[]>;
  getSuggestedIngredientsForRecipe(recipeId: string, userId: string): Promise<{
    recipe: any;
    missingIngredients: string[];
    availableInMarketplace: any[];
  }>;

  // Custom Drinks
  getCustomDrink(id: string): Promise<CustomDrink | undefined>;
  /** Visibility-scoped read: returns the drink only if it is public or owned by `viewerId` (null = anonymous). */
  getCustomDrinkWithUserVisibleTo(id: string, viewerId: string | null): Promise<CustomDrinkWithUser | undefined>;
  /** Visibility-scoped list of `ownerId`'s drinks: private rows only when `viewerId === ownerId`. */
  getUserCustomDrinksVisibleTo(ownerId: string, viewerId: string | null, category?: string): Promise<CustomDrink[]>;
  getPublicCustomDrinks(category?: string, limit?: number): Promise<CustomDrinkWithUser[]>;
  createCustomDrink(drink: InsertCustomDrink): Promise<CustomDrink>;
  /** Owner-scoped: the UPDATE is constrained by id AND user_id; returns undefined when no owned row matched. */
  updateOwnedCustomDrink(id: string, ownerId: string, patch: CustomDrinkOwnerPatch): Promise<CustomDrink | undefined>;
  deleteOwnedCustomDrink(id: string, ownerId: string): Promise<boolean>;
  
  // Drink Photos
  createOwnedDrinkPhoto(photo: InsertDrinkPhoto, ownerId: string): Promise<DrinkPhoto | undefined>;
  /** Photos of a custom drink, only if the drink is visible to `viewerId` (null = anonymous). */
  getDrinkPhotosVisibleTo(drinkId: string, viewerId: string | null): Promise<DrinkPhoto[]>;
  /**
   * Atomic owner-scoped delete: the row is removed only if its parent custom drink belongs to `ownerId`
   * (one DELETE ... WHERE id = ? AND EXISTS(parent owned by ownerId)). Returns false for both "no such photo" and
   * "not yours" so callers cannot distinguish them. There is intentionally no unscoped photo delete.
   */
  deleteOwnedDrinkPhoto(photoId: string, ownerId: string): Promise<boolean>;
  
  // Drink Likes
  /**
   * Visibility-gated and atomic: the like row + likes_count bump happen in ONE statement that only fires when the
   * drink is public or owned by `userId`. Returns undefined (no write) when the drink is missing or not visible.
   * `created` is false when the like already existed (idempotent; counter untouched).
   */
  likeDrink(userId: string, drinkId: string): Promise<{ like: DrinkLike; created: boolean } | undefined>;
  /** Visibility-gated: false (no write) when the drink is missing, not visible, or not liked by `userId`. */
  unlikeDrink(userId: string, drinkId: string): Promise<boolean>;
  isDrinkLiked(userId: string, drinkId: string): Promise<boolean>;
  
  // Drink Saves
  /** Same contract as likeDrink, for saves / saves_count. */
  saveDrink(userId: string, drinkId: string): Promise<{ save: DrinkSave; created: boolean } | undefined>;
  /** Same contract as unlikeDrink, for saves / saves_count. */
  unsaveDrink(userId: string, drinkId: string): Promise<boolean>;
  isDrinkSaved(userId: string, drinkId: string): Promise<boolean>;
  getUserSavedDrinks(userId: string, viewerId: string | null, category?: string): Promise<CustomDrinkWithUser[]>;
  
  // Recipe Saves
  saveRecipe(userId: string, recipeId: string): Promise<RecipeSave>;
  unsaveRecipe(userId: string, recipeId: string): Promise<boolean>;
  isRecipeSaved(userId: string, recipeId: string): Promise<boolean>;
  getUserSavedRecipes(userId: string): Promise<Recipe[]>;
  
  // User Drink Stats
  getUserDrinkStats(userId: string): Promise<UserDrinkStats | undefined>;
  createUserDrinkStats(userId: string): Promise<UserDrinkStats>;
  updateUserDrinkStats(userId: string, updates: Partial<UserDrinkStats>): Promise<UserDrinkStats | undefined>;
  incrementDrinkCount(userId: string, category: string): Promise<void>;
  updateStreak(userId: string): Promise<void>;
  addBadge(userId: string, badge: string): Promise<void>;
}

/** Another account already has this username in some letter case. Carries the shape of a unique violation, so callers that map
 * Postgres's 23505 on a username constraint (signup) answer it the same way. */
export class UsernameTakenError extends Error {
  readonly code = "23505";
  readonly constraint = "users_username_lower";
  constructor() {
    super("That username is taken");
    this.name = "UsernameTakenError";
  }
}

/** A changed username breaks a character rule (lib/username-rules). The message is safe to show the member. */
export class UsernameInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsernameInvalidError";
  }
}

export class DrizzleStorage implements IStorage {
  // ---------- Users ----------
  async getUser(id: string): Promise<User | undefined> {
    const db = getDb();
    const result = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return result[0];
  }

  /**
   * The account a typed username names, ignoring letter case, for profile, storefront and "start a conversation" lookups.
   *
   * This used `ILIKE` with the typed name as the PATTERN, so `_` and `%` were wildcards: "john_doe" also matched "john-doe" and
   * "johnxdoe", "%" matched everyone, and whichever row came first was answered -- a DM started with "john_doe" could open with
   * another member. It is now an equality on lower(username). Legacy rows may still hold two case variants of one name (signup refuses
   * a new one, and so does the profile edit since this change): the variant typed exactly wins, and otherwise the name is
   * ambiguous and names nobody, as it already does at sign-in (findByLoginUsername).
   */
  async getUserByUsername(username: string): Promise<User | undefined> {
    const db = getDb();
    const result = await db
      .select()
      .from(users)
      .where(sql`lower(${users.username}) = lower(${username})`)
      .orderBy(sql`(${users.username} = ${username}) DESC`)
      .limit(2);
    if (result.length === 1) return result[0];
    return result[0]?.username === username ? result[0] : undefined;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const db = getDb();
    // Case-insensitive, matching the unique index on lower(email).
    const result = await db.select().from(users).where(sql`lower(${users.email}) = ${canonicalEmail(email)}`).limit(1);
    return result[0];
  }

  /**
   * Usernames are one per member ignoring letter case (signup's isUsernameTaken, the profile edit's updateUserProfile), but the
   * database's unique index is on the name as stored. So every write that sets a username takes this lock on the lowercased name
   * and re-checks under it; two members claiming "Bob" and "bob" at once are serialized instead of both passing the check.
   */
  private async lockUsername(tx: any, username: string): Promise<void> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"chefsire:username:"} || lower(${username})))`);
  }

  private async usernameHeldByAnother(tx: any, username: string, selfId: string | null): Promise<boolean> {
    const rows = await tx.select({ id: users.id }).from(users)
      .where(selfId === null
        ? sql`lower(${users.username}) = lower(${username})`
        : sql`lower(${users.username}) = lower(${username}) AND ${users.id} <> ${selfId}`)
      .limit(1);
    return rows.length > 0;
  }

  async createUser(insertUser: NewUserRecord): Promise<User> {
    const db = getDb();
    const values = { ...insertUser, email: canonicalEmail(insertUser.email) };
    // Every account creator gets the character rules, not only signup (the OAuth generators already emit [a-z0-9-] only).
    const problem = newUsernameProblem(values.username);
    if (problem) throw new UsernameInvalidError(problem);
    return db.transaction(async (tx) => {
      await this.lockUsername(tx, values.username);
      if (await this.usernameHeldByAnother(tx, values.username, null)) throw new UsernameTakenError();
      const result = await tx.insert(users).values(values).returning();
      return result[0];
    });
  }

  async updateUser(id: string, updates: Partial<User>): Promise<User | undefined> {
    const db = getDb();
    const next = typeof updates.email === "string" ? { ...updates, email: canonicalEmail(updates.email) } : updates;
    const result = await db.update(users).set(next).where(eq(users.id, id)).returning();
    return result[0];
  }

  /**
   * The member's own profile edit. A changed username must not be another account's in any letter case; that is signup's rule, and
   * without it a member could rename themselves "ALICE" while "alice" exists, which stopped alice signing in by username (two
   * matches name nobody) and let the username lookups answer either account. Saving the name the member already has is never
   * refused, so a legacy pair of case variants can still edit their other fields. Throws UsernameTakenError or UsernameInvalidError.
   */
  async updateUserProfile(id: string, updates: Partial<User>): Promise<User | undefined> {
    if (typeof updates.username !== "string") return this.updateUser(id, updates);
    const typed = updates.username;
    const db = getDb();
    return db.transaction(async (tx) => {
      // The lock is on the prepared form, the one any competing writer would store.
      const username = prepareNewUsername(typed);
      await this.lockUsername(tx, username);
      const current = await tx.select({ username: users.username }).from(users).where(eq(users.id, id)).limit(1);
      if (!current[0]) return undefined;
      // The name the member already has, exactly as stored, is kept whatever it holds (compared before trimming, so a legacy
      // name with a trailing U+FEFF is not mistaken for a rename). Anything else is a new name and meets every rule.
      if (typed === current[0].username) {
        const result = await tx.update(users).set(updates).where(eq(users.id, id)).returning();
        return result[0];
      }
      const problem = newUsernameProblem(username);
      if (problem) throw new UsernameInvalidError(problem);
      if (await this.usernameHeldByAnother(tx, username, id)) throw new UsernameTakenError();
      const result = await tx.update(users).set({ ...updates, username }).where(eq(users.id, id)).returning();
      return result[0];
    });
  }


  async getSuggestedUsers(userId: string, limit = 5): Promise<User[]> {
    const db = getDb();
    return db
      .select()
      .from(users)
      .where(and(sql`${users.id} != ${userId}`, eq(users.isChef, true)))
      .orderBy(desc(users.followersCount))
      .limit(limit);
  }

  async searchUsers(query: string, limit = 20): Promise<User[]> {
    const db = getDb();
    const enabled = searchTrigramEnabled();
    if (enabled) query = searchTerm(query);
    const pattern = enabled ? literalContains(query) : `%${query}%`;
    return db
      .select()
      .from(users)
      .where(
        enabled ? and(sql`NOT ${accountHidden(users.id)}`, or(
          trigramMatch(users.username, query), trigramMatch(users.displayName, query),
          ilike(users.bio, pattern), ilike(users.specialty, pattern)
        )) : or(
          ilike(users.username, pattern),
          ilike(users.displayName, pattern),
          ilike(users.bio, pattern),
          ilike(users.specialty, pattern)
        )!
      )
      .orderBy(...(enabled ? trigramOrder([users.username, users.displayName], query) : []), desc(users.followersCount), ...(enabled ? [users.id] : []))
      .limit(limit);
  }

  /**
   * Delete an account, taking its remix engagement with it.
   *
   * The cleanup itself lives in `purgeRemixEngagementForUser`, which documents why the foreign keys
   * are NO ACTION and why counters are recomputed rather than decremented. This method's job is the
   * transaction boundary and the ordering: engagement rows and their counters are repaired, and only
   * then is the account removed, all or nothing. There is no state in which the rows are gone but the
   * account survives, or the counters moved but the rows remain.
   *
   * CONCURRENCY. No application lock is used, because PostgreSQL's foreign-key locking already gives
   * the guarantee. Inserting a like takes FOR KEY SHARE on the liker's `users` row while the DELETE
   * below needs FOR UPDATE on it, so the two serialise:
   *
   *   - if a concurrent like commits first, this DELETE then finds a referencing row and raises
   *     23503, so the whole transaction rolls back. The deletion fails cleanly and is retryable, and
   *     no counter is ever left disagreeing with its rows.
   *   - if this transaction commits first, that like's INSERT fails with 23503 because the account no
   *     longer exists, so new engagement can never be committed for a deleted user.
   *
   * A concurrent unlike or unsave only deletes rows this transaction would have deleted; row locks
   * serialise them and the recomputation runs afterwards inside this transaction, so the committed
   * counter matches the committed rows either way.
   */
  async deleteUser(userId: string): Promise<boolean> {
    const db = getDb();

    return await db.transaction(async (tx) => {
      await purgeRemixEngagementForUser(tx as any, userId);

      // Remixes this account authored cascade from here, and their own engagement rows cascade with
      // them, so nothing is orphaned and no counter outlives the row it described.
      // Only the id is needed to report success, and asking for it alone avoids hauling every
      // column of a wide table back for a row that is being destroyed.
      const result = await tx.delete(users).where(eq(users.id, userId)).returning({ id: users.id });
      return result.length > 0;
    });
  }

  // ---------- Email Verification ----------
  async findByEmail(email: string): Promise<User | undefined> {
    return this.getUserByEmail(email);
  }

  /**
   * Password login by username: an exact, case-insensitive match (no LIKE wildcards, so "chef_a" never matches
   * "chefxa"). If two accounts differ only by case the name is ambiguous and nobody is returned.
   */
  /** Password login by an E.164 phone (already normalized). Unique in the database; two rows would refuse both. */
  async findByLoginPhone(phone: string): Promise<User | undefined> {
    const db = getDb();
    const result = await db.select().from(users).where(eq(users.phone, phone)).limit(2);
    return result.length === 1 ? result[0] : undefined;
  }

  // Signup needs only existence, even when legacy case variants make login ambiguous.
  async isUsernameTaken(username: string): Promise<boolean> {
    const matches = await getDb().select({ id: users.id }).from(users)
      .where(sql`lower(${users.username}) = lower(${username.trim()})`).limit(1);
    return matches.length > 0;
  }

  async findByLoginUsername(username: string): Promise<User | undefined> {
    const db = getDb();
    const name = username.trim().toLowerCase();
    if (!name) return undefined;
    const result = await db.select().from(users).where(sql`lower(${users.username}) = ${name}`).limit(2);
    return result.length === 1 ? result[0] : undefined;
  }

  async findById(id: string): Promise<User | undefined> {
    return this.getUser(id);
  }

  async findVerificationToken(hashedToken: string): Promise<any | undefined> {
    const db = getDb();
    const result = await db
      .select()
      .from(emailVerificationTokens)
      .where(eq(emailVerificationTokens.tokenHash, hashedToken))
      .limit(1);
    return result[0];
  }

  async verifyUserEmail(userId: string): Promise<void> {
    const db = getDb();
    await db
      .update(users)
      .set({ emailVerifiedAt: new Date() })
      .where(eq(users.id, userId));
  }

  async deleteVerificationToken(hashedToken: string): Promise<void> {
    const db = getDb();
    await db
      .delete(emailVerificationTokens)
      .where(eq(emailVerificationTokens.tokenHash, hashedToken));
  }

  async deleteVerificationTokensByUserId(userId: string): Promise<void> {
    const db = getDb();
    await db
      .delete(emailVerificationTokens)
      .where(eq(emailVerificationTokens.userId, userId));
  }

  // ---------- Posts ----------
  async getPost(id: string): Promise<Post | undefined> {
    const db = getDb();
    const result = await db.select().from(posts).where(eq(posts.id, id)).limit(1);
    return result[0];
  }

  async getPostWithUser(id: string): Promise<PostWithUser | undefined> {
    const db = getDb();
    const result = await db
      .select({ post: posts, user: users, recipe: recipes })
      .from(posts)
      .innerJoin(users, eq(posts.userId, users.id))
      .leftJoin(recipes, eq(recipes.postId, posts.id))
      .where(eq(posts.id, id))
      .limit(1);

    if (!result[0]) return undefined;
    const [corrected] = await withRealSampleCounts(db, [
      { ...result[0].post, user: result[0].user, recipe: result[0].recipe || undefined },
    ]);
    return corrected;
  }

  async createPost(insertPost: InsertPost): Promise<Post> {
    const db = getDb();
    // The status gate runs in middleware, before this call. Serialize the post and its counter
    // with the author's own users row so a suspension (or, later, a closure) committing mid-request
    // cannot still land the write. See server/lib/member-content-write-lock.ts.
    return db.transaction(async (tx: any) => {
      await lockMemberForContentWrite(tx, insertPost.userId);
      const [created] = await tx.insert(posts).values(insertPost).returning();
      await tx
        .update(users)
        .set({ postsCount: sql`${users.postsCount} + 1` })
        .where(eq(users.id, insertPost.userId));
      return created;
    });
  }

  async updatePost(id: string, updates: Partial<Post>): Promise<Post | undefined> {
    const db = getDb();
    const result = await db.update(posts).set(updates).where(eq(posts.id, id)).returning();
    return result[0];
  }

  /**
   * Owner-scoped update. Ownership is part of the UPDATE predicate rather than an earlier read, so a post
   * that is not the actor's simply matches no row -- there is no window between the check and the write.
   */
  async updatePostAsOwner(id: string, ownerId: string, updates: Partial<Post>): Promise<Post | undefined> {
    const db = getDb();
    const result = await db
      .update(posts)
      .set(updates)
      .where(and(eq(posts.id, id), eq(posts.userId, ownerId)))
      .returning();
    return result[0];
  }

  /**
   * Delete a post. When `ownerId` is supplied the delete is scoped to that owner: both the initial lookup and
   * the DELETE that actually removes the row carry `user_id = ownerId`, so the authorization is enforced by
   * the mutation itself and cannot be raced against a stale ownership read.
   */
  async deletePost(id: string, ownerId?: string): Promise<boolean> {
    const db = getDb();
    const scope = ownerId ? and(eq(posts.id, id), eq(posts.userId, ownerId)) : eq(posts.id, id);

    try {
      // First, get the post to know the userId (scoped to the owner when one was given)
      const [post] = await db.select().from(posts).where(scope).limit(1);
      if (!post) {
        return false;
      }

      // Delete all related records first (to avoid foreign key constraint violations)
      // Delete comments
      const deletedComments = await db.delete(comments).where(eq(comments.postId, id));

      // Delete likes
      const deletedLikes = await db.delete(likes).where(eq(likes.postId, id));

      // Delete any recipe saves associated with this post's recipe.  Posts
      // themselves do not have a standalone saves table, but recipes can be
      // saved by users in the recipeSaves table.  We first find the recipe
      // attached to this post (if any) and remove all corresponding saves.  This
      // avoids dangling references when the recipe is deleted below.
      const [postRecipe] = await db.select().from(recipes).where(eq(recipes.postId, id)).limit(1);
      if (postRecipe) {
        await db.delete(recipeSaves).where(eq(recipeSaves.recipeId, postRecipe.id));
      }

      // Delete recipe if this is a recipe post
      const deletedRecipes = await db.delete(recipes).where(eq(recipes.postId, id));

      // Now delete the post itself -- still scoped to the owner, so the write is the authorization
      const result = await db.delete(posts).where(scope).returning();

      if (result[0]) {
        // Decrement user's post count
        await db
          .update(users)
          .set({ postsCount: sql`${users.postsCount} - 1` })
          .where(eq(users.id, result[0].userId));

        return true;
      }

      return false;
    } catch (err: any) {
      console.error("deletePost: ❌ Error:", err);
      console.error("deletePost: Error message:", err.message);
      console.error("deletePost: Error stack:", err.stack);
      throw err; // Re-throw so the API can return proper error
    }
  }

  /**
   * `viewerId` is the AUTHENTICATED viewer (undefined for an anonymous caller). It drives both the per-row
   * `isLiked` flag and, through `visiblePostsCondition`, which posts may appear at all: a private account's
   * posts reach only the account itself and its approved followers.
   */
  async getFeedPosts(viewerId?: string, offset = 0, limit = 10): Promise<PostWithUser[]> {
    const db = getDb();
    const base = db
      .select({
        post: posts,
        user: users,
        recipe: recipes,
        isLiked: viewerId
          ? sql<boolean>`CASE WHEN ${likes.userId} IS NOT NULL THEN true ELSE false END`.as('isLiked')
          : sql<boolean>`false`.as('isLiked'),
      })
      .from(posts)
      .innerJoin(users, eq(posts.userId, users.id))
      .leftJoin(recipes, eq(recipes.postId, posts.id));

    const result = await (viewerId
      ? base.leftJoin(likes, and(eq(likes.postId, posts.id), eq(likes.userId, viewerId)))
      : base
    )
      .where(visiblePostsCondition(viewerId))
      .orderBy(desc(posts.createdAt))
      .offset(offset)
      .limit(limit);

    // Sample posts carry invented popularity from the seed; report what the rows actually say.
    return withRealSampleCounts(db, result.map((row) => ({
      ...row.post,
      user: row.user,
      recipe: row.recipe || undefined,
      isLiked: row.isLiked,
    })));
  }

  /** `viewerId` is the authenticated viewer; the privacy predicate is applied here too, not only at the route. */
  async getUserPosts(userId: string, offset = 0, limit = 10, viewerId?: string): Promise<PostWithUser[]> {
    const db = getDb();
    const result = await db
      .select({
        post: posts,
        user: users,
        recipe: recipes,
        isLiked: viewerId
          ? sql<boolean>`CASE WHEN ${likes.userId} IS NOT NULL THEN true ELSE false END`.as('isLiked')
          : sql<boolean>`false`.as('isLiked')
      })
      .from(posts)
      .innerJoin(users, eq(posts.userId, users.id))
      .leftJoin(recipes, eq(recipes.postId, posts.id))
      // Signed out: join nothing (an absent join condition rendered "LEFT JOIN likes WHERE ...", a SQL syntax
      // error, so signed-out visitors got a 500 on every profile's posts).
      .leftJoin(likes, viewerId ? and(
        eq(likes.postId, posts.id),
        eq(likes.userId, viewerId)
      ) : sql`false`)
      .where(and(eq(posts.userId, userId), visiblePostsCondition(viewerId)))
      .orderBy(desc(posts.createdAt))
      .offset(offset)
      .limit(limit);

    // A demo account's own profile gets the same correction as the feed.
    return withRealSampleCounts(db, result.map((row) => ({
      ...row.post,
      user: row.user,
      recipe: row.recipe || undefined,
      isLiked: row.isLiked
    })));
  }

  /** `viewerId` is the authenticated viewer; Explore never surfaces a private account's posts to outsiders. */
  async getExplorePosts(offset = 0, limit = 10, viewerId?: string): Promise<PostWithUser[]> {
    const db = getDb();
    const base = db
      .select({
        post: posts,
        user: users,
        recipe: recipes,
        isLiked: viewerId
          ? sql<boolean>`CASE WHEN ${likes.userId} IS NOT NULL THEN true ELSE false END`.as('isLiked')
          : sql<boolean>`false`.as('isLiked'),
      })
      .from(posts)
      .innerJoin(users, eq(posts.userId, users.id))
      .leftJoin(recipes, eq(recipes.postId, posts.id));

    const result = await (viewerId
      ? base.leftJoin(likes, and(eq(likes.postId, posts.id), eq(likes.userId, viewerId)))
      : base
    )
      .where(visiblePostsCondition(viewerId))
      .orderBy(desc(posts.createdAt))
      .offset(offset)
      .limit(limit);

    return result.map((row) => ({
      ...row.post,
      user: row.user,
      recipe: row.recipe || undefined,
      isLiked: row.isLiked,
    }));
  }

  // ---------- Recipes ----------
  async getRecipe(id: string): Promise<Recipe | undefined> {
    const db = getDb();
    const result = await db.select().from(recipes).where(eq(recipes.id, id)).limit(1);
    return result[0];
  }

  async getRecipeByPostId(postId: string): Promise<Recipe | undefined> {
    const db = getDb();
    const result = await db.select().from(recipes).where(eq(recipes.postId, postId)).limit(1);
    return result[0];
  }

  async createRecipe(insertRecipe: InsertRecipe): Promise<Recipe> {
    const db = getDb();
    // A recipe attached to a post is authored content, and the create-a-post request inserts the
    // post first: a status change can commit between the two inserts. Lock the post's author.
    if (insertRecipe.postId) {
      const postId = insertRecipe.postId;
      return db.transaction(async (tx: any) => {
        const [owner] = await tx
          .select({ userId: posts.userId })
          .from(posts)
          .where(eq(posts.id, postId))
          .limit(1);
        if (!owner) throw new Error("Recipe post no longer exists");
        await lockMemberForContentWrite(tx, owner.userId);
        // Re-read under the lock: the post could have been removed while we waited for it.
        const [stillPresent] = await tx
          .select({ id: posts.id })
          .from(posts)
          .where(and(eq(posts.id, postId), eq(posts.userId, owner.userId)))
          .limit(1);
        if (!stillPresent) throw new Error("Recipe post no longer exists");
        const [created] = await tx.insert(recipes).values(insertRecipe).returning();
        return created;
      });
    }
    // Imported recipes with no user-owned post have no author row to lock. Leave the import path
    // alone rather than inferring an account identity for it.
    const result = await db.insert(recipes).values(insertRecipe).returning();
    return result[0];
  }

  async updateRecipe(id: string, updates: Partial<Recipe>): Promise<Recipe | undefined> {
    const db = getDb();
    const result = await db.update(recipes).set(updates).where(eq(recipes.id, id)).returning();
    return result[0];
  }

  /**
   * `viewerId` is the AUTHENTICATED viewer (null for an anonymous caller). Which posts may appear is decided in the query, before the
   * rank and the limit: a private account's posts reach only the account and its approved followers, a suspended account's reach
   * nobody, and a recipe from a private club reaches only that club. Filtering after the limit would also let restricted posts take
   * the places visible ones should have had.
   */
  async getTrendingRecipes(limit = 10, viewerId: string | null = null): Promise<(Recipe & { post: PostWithUser })[]> {
    const db = getDb();

    // Get recipes from posts in the last 7 days
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const result = await db
      .select({ recipe: recipes, post: posts, user: users })
      .from(recipes)
      .innerJoin(posts, eq(recipes.postId, posts.id))
      .innerJoin(users, eq(posts.userId, users.id))
      .where(
        and(
          sql`${posts.createdAt} >= ${sevenDaysAgo.toISOString()}`,
          visiblePostsCondition(viewerId),
          recipeVisibleToViewer(sql`${recipes.id}`, viewerId),
        )
      )
      .orderBy(
        desc(sql`(${posts.likesCount} * 2 + ${posts.commentsCount})`)
      )
      // Fetch a wider slice than asked for, because sample posts are dropped below and a demo post
      // claiming 234 likes would otherwise have displaced a real one from the page entirely.
      .limit(limit + SAMPLE_POST_IDS.size);

    // Ranked by likesCount * 2 + commentsCount, which is exactly the number the seed invented, so a
    // sample post would top the list on popularity it never earned. They are excluded outright
    // rather than re-ranked: a demonstration post has no business in a popularity chart at all.
    return result
      .filter((row) => !isSamplePost(row.post))
      .slice(0, limit)
      .map((row) => ({
        ...row.recipe,
        post: { ...row.post, user: row.user },
      }));
  }

  async searchLocalRecipes(searchParams: {
    q?: string;
    cuisines?: string[];
    diets?: string[];
    mealTypes?: string[];
    pageSize?: number;
    offset?: number;
    viewerId?: string | null;
  }): Promise<any[]> {
    const db = getDb();
    try {
      let query = db.select().from(recipes);
      const conditions: any[] = [recipeVisibleToViewer(sql`${recipes.id}`, searchParams.viewerId)];

      if (searchParams.q) {
        const searchTerm = `%${searchParams.q}%`;
        conditions.push(
          or(
            ilike(recipes.title, searchTerm),
            sql`${recipes.ingredients}::text ILIKE ${searchTerm}`,
            sql`${recipes.instructions}::text ILIKE ${searchTerm}`
          )!
        );
      }

      if (conditions.length > 0) {
        // @ts-expect-error drizzle typing
        query = query.where(and(...conditions));
      }

      const results = await query
        .limit(searchParams.pageSize || 24)
        .offset(searchParams.offset || 0);

      return results.map((recipe) => ({
        id: recipe.id,
        title: recipe.title,
        ingredients: recipe.ingredients,
        instructions: recipe.instructions,
        cookTime: recipe.cookTime,
        servings: recipe.servings,
        difficulty: recipe.difficulty,
        calories: recipe.calories,
        protein: recipe.protein,
        carbs: recipe.carbs,
        fat: recipe.fat,
        fiber: recipe.fiber,
        source: "local",
      }));
    } catch (error) {
      console.error("Local recipe search error:", error);
      return [];
    }
  }

  // ---------- Stories / Bites ----------
  async getStory(id: string): Promise<Story | undefined> {
    const db = getDb();
    const result = await db.select().from(stories).where(eq(stories.id, id)).limit(1);
    return result[0];
  }

  async createStory(insertStory: InsertStory): Promise<Story> {
    const db = getDb();
    return db.transaction(async (tx: any) => {
      await lockMemberForContentWrite(tx, insertStory.userId);
      const [created] = await tx.insert(stories).values(insertStory).returning();
      return created;
    });
  }

  async getActiveStories(_userId?: string): Promise<StoryWithUser[]> {
    const db = getDb();
    const result = await db
      .select({ story: stories, user: users })
      .from(stories)
      .leftJoin(users, eq(stories.userId, users.id))
      .where(sql`${stories.expiresAt} > NOW()`)
      .orderBy(desc(stories.createdAt));

    return result.map((row) => ({ ...row.story, user: row.user ?? null }));
  }

  async getUserStories(userId: string): Promise<Story[]> {
    const db = getDb();
    return db
      .select()
      .from(stories)
      .where(eq(stories.userId, userId))
      .orderBy(desc(stories.createdAt));
  }

  // ---------- Likes ----------
  /**
   * Like a post. The (user_id, post_id) unique index makes this idempotent: a repeat like inserts nothing,
   * leaves `likesCount` alone and returns the existing row, instead of failing on the constraint.
   */
  async likePost(userId: string, postId: string): Promise<Like> {
    const db = getDb();
    return db.transaction(async (tx: any) => {
      await lockMemberForContentWrite(tx, userId);
      const [inserted] = await tx
        .insert(likes)
        .values({ userId, postId })
        .onConflictDoNothing()
        .returning();

      if (!inserted) {
        const [existing] = await tx
          .select()
          .from(likes)
          .where(and(eq(likes.userId, userId), eq(likes.postId, postId)))
          .limit(1);
        return existing;
      }

      await tx
        .update(posts)
        .set({ likesCount: sql`${posts.likesCount} + 1` })
        .where(eq(posts.id, postId));
      return inserted;
    });
  }

  async unlikePost(userId: string, postId: string): Promise<boolean> {
    const db = getDb();
    const result = await db
      .delete(likes)
      .where(and(eq(likes.userId, userId), eq(likes.postId, postId)))
      .returning();
    if (result[0]) {
      await db
        .update(posts)
        .set({ likesCount: sql`${posts.likesCount} - 1` })
        .where(eq(posts.id, postId));
      return true;
    }
    return false;
  }

  async isPostLiked(userId: string, postId: string): Promise<boolean> {
    const db = getDb();
    const result = await db
      .select()
      .from(likes)
      .where(and(eq(likes.userId, userId), eq(likes.postId, postId)))
      .limit(1);
    return result.length > 0;
  }

  async getPostLikes(postId: string): Promise<Like[]> {
    const db = getDb();
    return db.select().from(likes).where(eq(likes.postId, postId));
  }

  // ---------- Comment Likes ----------
  /**
   * Record a like on a comment.  Returns the newly created CommentLike row.  If the
   * like already exists (user already liked the comment) the database's unique
   * index on (userId, commentId) will prevent duplicates and nothing will be
   * inserted.  When a new like is created we also increment the comment's
   * likesCount column.
   */
  async likeComment(userId: string, commentId: string): Promise<CommentLike> {
    const db = getDb();
    return db.transaction(async (tx: any) => {
      await lockMemberForContentWrite(tx, userId);
      // Ensure the comment exists before attempting to like
      const existingComment = await tx
        .select()
        .from(comments)
        .where(eq(comments.id, commentId))
        .limit(1);
      if (!existingComment[0]) {
        throw new Error("Comment not found");
      }
      // Insert like if it doesn't already exist
      const [like] = await tx
        .insert(commentLikes)
        .values({ userId, commentId })
        .onConflictDoNothing()
        .returning();
      // If a new like was inserted, return it.  If the like already existed the
      // database will not insert a duplicate, and we simply return the existing
      // record.  We do not maintain a separate likes count on the comments table
      // because the underlying schema does not include such a column.
      if (like) {
        return like;
      }
      // Return a synthetic result when the like already exists
      return { id: '', userId, commentId, createdAt: new Date().toISOString() } as any;
    });
  }

  /**
   * Remove a user's like from a comment.  Returns true if a like was removed,
   * otherwise false.  When a like is removed we decrement the comment's likes
   * count.
   */
  async unlikeComment(userId: string, commentId: string): Promise<boolean> {
    const db = getDb();
    const [like] = await db
      .delete(commentLikes)
      .where(and(eq(commentLikes.userId, userId), eq(commentLikes.commentId, commentId)))
      .returning();
    if (like) {
      return true;
    }
    return false;
  }

  /**
   * Check whether a user has liked a particular comment.
   */
  async isCommentLiked(userId: string, commentId: string): Promise<boolean> {
    const db = getDb();
    const result = await db
      .select()
      .from(commentLikes)
      .where(and(eq(commentLikes.userId, userId), eq(commentLikes.commentId, commentId)))
      .limit(1);
    return result.length > 0;
  }

  /**
   * Return all likes for a given comment.  You can join this with the users
   * table externally to get display names or avatars.
   */
  async getCommentLikes(commentId: string): Promise<CommentLike[]> {
    const db = getDb();
    return db.select().from(commentLikes).where(eq(commentLikes.commentId, commentId));
  }

  // ---------- Comments ----------
  async getComment(id: string): Promise<Comment | undefined> {
    const db = getDb();
    const result = await db.select().from(comments).where(eq(comments.id, id)).limit(1);
    return result[0];
  }

  async createComment(insertComment: InsertComment): Promise<Comment> {
    const db = getDb();
    return db.transaction(async (tx: any) => {
      await lockMemberForContentWrite(tx, insertComment.userId);
      const [created] = await tx.insert(comments).values(insertComment).returning();
      await tx
        .update(posts)
        .set({ commentsCount: sql`${posts.commentsCount} + 1` })
        .where(eq(posts.id, insertComment.postId));
      return created;
    });
  }

  /**
   * Author-scoped delete: the comment is removed only if it still belongs to `authorId`, so the authorization
   * is the DELETE predicate rather than a separate read that could go stale.
   */
  async deleteCommentAsAuthor(id: string, authorId: string): Promise<boolean> {
    return this.deleteCommentWhere(and(eq(comments.id, id), eq(comments.userId, authorId)));
  }

  async deleteComment(id: string): Promise<boolean> {
    return this.deleteCommentWhere(eq(comments.id, id));
  }

  private async deleteCommentWhere(scope: any): Promise<boolean> {
    const db = getDb();
    const result = await db.delete(comments).where(scope).returning();
    if (result[0]) {
      await db
        .update(posts)
        .set({ commentsCount: sql`${posts.commentsCount} - 1` })
        .where(eq(posts.id, result[0].postId));
      return true;
    }
    return false;
  }

  async getPostComments(postId: string): Promise<CommentWithUser[]> {
    const db = getDb();
    const result = await db
      .select({ comment: comments, user: users })
      .from(comments)
      .innerJoin(users, eq(comments.userId, users.id))
      .where(eq(comments.postId, postId))
      .orderBy(asc(comments.createdAt));

    return result.map((row) => ({ ...row.comment, user: row.user }));
  }

  // ---------- Follows ----------
  /**
   * Follow a user. The insert only fires when the relationship does not already exist, so a duplicate follow
   * is a no-op instead of a second row that would double-count followers/following.
   */
  async followUser(followerId: string, followingId: string): Promise<Follow> {
    const db = getDb();
    const existing = await db
      .select()
      .from(follows)
      .where(and(eq(follows.followerId, followerId), eq(follows.followingId, followingId)))
      .limit(1);
    if (existing[0]) return existing[0];

    const result = await db
      .insert(follows)
      .values({ followerId, followingId })
      .returning();

    await db
      .update(users)
      .set({ followingCount: sql`${users.followingCount} + 1` })
      .where(eq(users.id, followerId));
    await db
      .update(users)
      .set({ followersCount: sql`${users.followersCount} + 1` })
      .where(eq(users.id, followingId));

    return result[0];
  }

  /**
   * A private account is never followed directly -- a pending request is opened instead, and only accepting it
   * creates the follow.
   *
   * The partial unique index `follow_requests_pending_unique_idx` (requester, target) WHERE status = 'pending'
   * is the concurrency authority, not a preceding SELECT: two simultaneous requests both insert, the loser is
   * absorbed by ON CONFLICT DO NOTHING rather than surfacing as a 500, and then reads back the winning row.
   * `created` tells the caller which of the two it was, so side effects like notifications fire once.
   */
  async createFollowRequestIfAbsent(
    requesterId: string,
    targetId: string
  ): Promise<{ id: string | null; created: boolean }> {
    const db = getDb();

    const inserted = await db
      .insert(followRequests)
      .values({ requesterId, targetId, status: "pending" })
      .onConflictDoNothing()
      .returning({ id: followRequests.id });

    if (inserted[0]) return { id: inserted[0].id, created: true };

    // Conflict: someone already holds the pending request for this pair -- reuse it.
    const existing = await this.getPendingFollowRequest(requesterId, targetId);
    return { id: existing?.id ?? null, created: false };
  }

  async getPendingFollowRequest(requesterId: string, targetId: string): Promise<{ id: string } | undefined> {
    const db = getDb();
    const rows = await db
      .select({ id: followRequests.id })
      .from(followRequests)
      .where(this.pendingRequestScope(requesterId, targetId))
      .limit(1);
    return rows[0];
  }

  /**
   * Cancel a pending request. The UPDATE carries the requester, so the authorization is the mutation itself
   * and one user can never cancel another user's request.
   */
  async cancelFollowRequest(requesterId: string, targetId: string): Promise<boolean> {
    const db = getDb();
    const canceled = await db
      .update(followRequests)
      .set({ status: "canceled", respondedAt: new Date() })
      .where(this.pendingRequestScope(requesterId, targetId))
      .returning({ id: followRequests.id });
    return canceled.length > 0;
  }

  private pendingRequestScope(requesterId: string, targetId: string) {
    return and(
      eq(followRequests.requesterId, requesterId),
      eq(followRequests.targetId, targetId),
      eq(followRequests.status, "pending")
    );
  }

  async unfollowUser(followerId: string, followingId: string): Promise<boolean> {
    const db = getDb();
    const result = await db
      .delete(follows)
      .where(and(eq(follows.followerId, followerId), eq(follows.followingId, followingId)))
      .returning();

    if (result[0]) {
      await db
        .update(users)
        .set({ followingCount: sql`${users.followingCount} - 1` })
        .where(eq(users.id, followerId));
      await db
        .update(users)
        .set({ followersCount: sql`${users.followersCount} - 1` })
        .where(eq(users.id, followingId));
      return true;
    }
    return false;
  }

  async isFollowing(followerId: string, followingId: string): Promise<boolean> {
    const db = getDb();
    const result = await db
      .select()
      .from(follows)
      .where(and(eq(follows.followerId, followerId), eq(follows.followingId, followingId)))
      .limit(1);
    return result.length > 0;
  }

  async getFollowers(userId: string): Promise<User[]> {
    const db = getDb();
    const result = await db
      .select({ user: users })
      .from(follows)
      .innerJoin(users, eq(follows.followerId, users.id))
      .where(eq(follows.followingId, userId));
    return result.map((row) => row.user);
  }

  async getFollowing(userId: string): Promise<User[]> {
    const db = getDb();
    const result = await db
      .select({ user: users })
      .from(follows)
      .innerJoin(users, eq(follows.followingId, users.id))
      .where(eq(follows.followerId, userId));
    return result.map((row) => row.user);
  }

  // ---------- Catering ----------
  async enableCatering(
    userId: string,
    location: string,
    radius: number,
    bio?: string,
    coordinates?: Coordinates
  ): Promise<User | undefined> {
    const db = getDb();
    const result = await db
      .update(users)
      .set({
        cateringEnabled: true,
        cateringLocation: location,
        cateringRadius: radius,
        cateringBio: bio,
        cateringLatitude: coordinates?.latitude?.toString(),
        cateringLongitude: coordinates?.longitude?.toString(),
        cateringAvailable: true,
      })
      .where(eq(users.id, userId))
      .returning();

    return result[0];
  }

  async disableCatering(userId: string): Promise<User | undefined> {
    const db = getDb();
    const result = await db
      .update(users)
      .set({ cateringEnabled: false, cateringAvailable: false })
      .where(eq(users.id, userId))
      .returning();

    return result[0];
  }

  async updateCateringSettings(userId: string, settings: {
    location?: string;
    radius?: number;
    bio?: string;
    available?: boolean;
    coordinates?: Coordinates;
  }): Promise<User | undefined> {
    const db = getDb();
    const result = await db
      .update(users)
      .set({
        ...(settings.location && { cateringLocation: settings.location }),
        ...(settings.radius && { cateringRadius: settings.radius }),
        ...(settings.bio !== undefined && { cateringBio: settings.bio }),
        ...(settings.available !== undefined && { cateringAvailable: settings.available }),
        ...(settings.coordinates && { cateringLatitude: settings.coordinates.latitude.toString(), cateringLongitude: settings.coordinates.longitude.toString() }),
      })
      .where(eq(users.id, userId))
      .returning();

    return result[0];
  }

  async findChefsInRadius(visitor: Coordinates, radiusMiles: number, limit = 20): Promise<ChefWithCatering[]> {
    const db = getDb();
    const result = await db
      .select({ user: users, acceptingBookings: cateringAvailabilitySettings.acceptingBookings })
      .from(users)
      .leftJoin(cateringAvailabilitySettings, eq(cateringAvailabilitySettings.providerId, users.id))
      .where(
        and(
          eq(users.cateringEnabled, true),
          sql`COALESCE(${cateringAvailabilitySettings.acceptingBookings}, ${users.cateringAvailable}, false) = true`
        )
      )
      .limit(200);

    return result
      .map(({ user: u, acceptingBookings }) => {
        const latitude = Number(u.cateringLatitude);
        const longitude = Number(u.cateringLongitude);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
        const distance = milesBetween(visitor, { latitude, longitude });
        // A provider must be within the visitor's search radius and willing to travel that far.
        if (!isProviderInRange(distance, radiusMiles, u.cateringRadius)) return null;
        return { ...u, cateringAvailable: acceptingBookings ?? Boolean(u.cateringAvailable), availableForCatering: true, distance };
      })
      .filter((chef): chef is ChefWithCatering => chef !== null)
      .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity))
      .slice(0, limit);
  }

  async createCateringInquiry(inquiry: InsertCateringInquiry): Promise<CateringInquiry> {
    const db = getDb();
    const result = await db.insert(cateringInquiries).values(inquiry).returning();
    return result[0];
  }

  async getCateringInquiries(chefId: string, page: number, limit: number): Promise<{ inquiries: CateringInquiry[]; total: number }> {
    const db = getDb();
    const [inquiries, totals] = await Promise.all([db
      .select()
      .from(cateringInquiries)
      .where(eq(cateringInquiries.chefId, chefId))
      .orderBy(desc(cateringInquiries.createdAt), desc(cateringInquiries.id))
      .limit(limit)
      .offset((page - 1) * limit),
    db.select({ value: sql<number>`count(*)` }).from(cateringInquiries).where(eq(cateringInquiries.chefId, chefId))]);
    return { inquiries, total: Number(totals[0]?.value ?? 0) };
  }

  async getCateringInquiry(id: string): Promise<CateringInquiry | undefined> {
    const db = getDb();
    const result = await db.select().from(cateringInquiries).where(eq(cateringInquiries.id, id)).limit(1);
    return result[0];
  }

  async updateCateringInquiry(
    id: string,
    updates: { status: string }
  ): Promise<CateringInquiry | undefined> {
    const db = getDb();
    const result = await db
      .update(cateringInquiries)
      .set(updates)
      .where(and(eq(cateringInquiries.id, id), eq(cateringInquiries.status, "pending")))
      .returning();

    return result[0];
  }

  // ---------- Marketplace ----------
  async createProduct(insertProduct: InsertProduct): Promise<Product> {
    const db = getDb();
    const result = await db.insert(products).values(insertProduct).returning();
    return result[0];
  }

  async getProduct(id: string): Promise<Product | undefined> {
    const db = getDb();
    const result = await db.select().from(products).where(eq(products.id, id)).limit(1);
    return result[0];
  }

  async getProductWithSeller(id: string): Promise<ProductWithSeller | undefined> {
    const db = getDb();
    const result = await db
      .select({ product: products, seller: users })
      .from(products)
      .innerJoin(users, eq(products.sellerId, users.id))
      // A suspended seller's products are hidden (back office account status); nothing is deleted.
      .where(and(eq(products.id, id), sql`NOT ${accountHidden(products.sellerId)}`))
      .limit(1);

    if (!result[0]) return undefined;
    return { ...result[0].product, seller: result[0].seller };
  }

  async getUserProducts(sellerId: string, offset = 0, limit = 10): Promise<ProductWithSeller[]> {
    const db = getDb();
    const result = await db
      .select({ product: products, seller: users })
      .from(products)
      .innerJoin(users, eq(products.sellerId, users.id))
      .where(and(eq(products.sellerId, sellerId), eq(products.isActive, true), sql`NOT ${accountHidden(products.sellerId)}`))
      .orderBy(desc(products.createdAt))
      .offset(offset)
      .limit(limit);

    return result.map((row) => ({ ...row.product, seller: row.seller }));
  }

  async searchProducts(
    query?: string,
    category?: string,
    location?: string,
    offset = 0,
    limit = 20
  ): Promise<ProductWithSeller[]> {
    const db = getDb();
    const enabled = searchTrigramEnabled();
    if (enabled && query) query = searchTerm(query);
    const isActive = eq(products.isActive, true);
    const structuredFilters = [];
    if (category) structuredFilters.push(eq(products.category, category));
    if (location) structuredFilters.push(eq(products.pickupLocation, location));
    const productScope = [isActive, ...structuredFilters];
    const conditions: any[] = [isActive, sql`NOT ${accountHidden(products.sellerId)}`, ...structuredFilters];

    if (query) {
      if (enabled) {
        // Candidate IDs can be discovered independently before the full seller
        // projection and ranking. Product title and description get independent
        // branches; seller matches reach products via the required seller join.
        // IN is a semijoin: a listing matching several branches appears once.
        const titleIds = db.select({ id: products.id }).from(products)
          .where(and(...productScope, trigramMatch(products.name, query)));
        const descriptionIds = db.select({ id: products.id }).from(products)
          .where(and(...productScope, ilike(products.description, literalContains(query))));
        const sellerIds = db.select({ id: products.id }).from(users)
          .innerJoin(products, eq(products.sellerId, users.id))
          .where(and(...productScope, or(trigramMatch(users.username, query), trigramMatch(users.displayName, query))));
        const candidates = titleIds.unionAll(descriptionIds).unionAll(sellerIds);
        conditions.push(inArray(products.id, candidates));
      } else {
        conditions.push(or(
          sql`${products.name} ILIKE ${"%" + query + "%"}`,
          sql`${products.description} ILIKE ${"%" + query + "%"}`
        )!);
      }
    }

    const rank = enabled && query ? (() => {
      // A listing can be an exact match by seller even if its title is unrelated.
      // Within a match tier, prefer a matching listing title over the seller name alone.
      const [bestNameRank, ...nameScores] = trigramOrder([products.name, users.username, users.displayName], query);
      const [titleRank, ...titleScores] = trigramOrder([products.name], query);
      return [bestNameRank, titleRank, ...nameScores, ...titleScores];
    })() : [];

    const result = await db
      .select({ product: products, seller: users })
      .from(products)
      .innerJoin(users, eq(products.sellerId, users.id))
      // @ts-expect-error drizzle typing
      .where(and(...conditions))
      .orderBy(...rank, desc(products.createdAt), ...(enabled ? [products.id] : []))
      .offset(offset)
      .limit(limit);

    return result.map((row) => ({ ...row.product, seller: row.seller }));
  }

  async updateProduct(id: string, updates: Partial<Product>): Promise<Product | undefined> {
    const db = getDb();
    const result = await db.update(products).set(updates).where(eq(products.id, id)).returning();
    return result[0];
  }

  async deleteProduct(id: string): Promise<boolean> {
    const db = getDb();
    const result = await db
      .update(products)
      .set({ isActive: false })
      .where(eq(products.id, id))
      .returning();

    return result.length > 0;
  }

  // ---------- Nutrition ----------
  async enableNutritionPremium(userId: string, trialDays: number): Promise<User | undefined> {
    const db = getDb();
    const trialEndDate = new Date();
    trialEndDate.setDate(trialEndDate.getDate() + trialDays);

    const result = await db
      .update(users)
      .set({ nutritionPremium: true, nutritionTrialEndsAt: trialEndDate })
      .where(eq(users.id, userId))
      .returning();

    return result[0];
  }

  async updateNutritionGoals(
    userId: string,
    goals: {
      dailyCalorieGoal?: number;
      macroGoals?: { protein: number; carbs: number; fat: number };
      dietaryRestrictions?: string[];
    }
  ): Promise<User | undefined> {
    const db = getDb();
    const result = await db
      .update(users)
      .set({
        dailyCalorieGoal: goals.dailyCalorieGoal,
        macroGoals: goals.macroGoals,
        dietaryRestrictions: goals.dietaryRestrictions,
      })
      .where(eq(users.id, userId))
      .returning();

    return result[0];
  }

  async logNutrition(
    userId: string,
    log: {
      date: Date;
      mealType: string;
      recipeId?: string;
      customFoodName?: string;
      servings: number;
      calories: number;
      protein?: number;
      carbs?: number;
      fat?: number;
      fiber?: number;
      sodium?: number;
      sugar?: number;
      imageUrl?: string;
    }
  ): Promise<any> {
    const db = getDb();
    const result = await db.insert(nutritionLogs).values({ userId, ...log }).returning();
    return result[0];
  }

  async getDailyNutritionSummary(userId: string, date: Date): Promise<any> {
    const db = getDb();
    const startOfDay = new Date(date);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(date);
    endOfDay.setHours(23, 59, 59, 999);

    const result = await db
      .select({
        totalCalories: sql`SUM(${nutritionLogs.calories} * ${nutritionLogs.servings})`.as("totalCalories"),
        totalProtein: sql`SUM(${nutritionLogs.protein} * ${nutritionLogs.servings})`.as("totalProtein"),
        totalCarbs: sql`SUM(${nutritionLogs.carbs} * ${nutritionLogs.servings})`.as("totalCarbs"),
        totalFat: sql`SUM(${nutritionLogs.fat} * ${nutritionLogs.servings})`.as("totalFat"),
        totalFiber: sql`SUM(${nutritionLogs.fiber} * ${nutritionLogs.servings})`.as("totalFiber"),
      })
      .from(nutritionLogs)
      .where(
        and(
          eq(nutritionLogs.userId, userId),
          sql`${nutritionLogs.date} >= ${startOfDay}`,
          sql`${nutritionLogs.date} <= ${endOfDay}`
        )
      );

    return (
      result[0] ?? {
        totalCalories: 0,
        totalProtein: 0,
        totalCarbs: 0,
        totalFat: 0,
        totalFiber: 0,
      }
    );
  }

  async getNutritionLogs(userId: string, startDate: Date, endDate: Date): Promise<any[]> {
    const db = getDb();
    return db
      .select()
      .from(nutritionLogs)
      .where(
        and(
          eq(nutritionLogs.userId, userId),
          sql`${nutritionLogs.date} >= ${startDate}`,
          sql`${nutritionLogs.date} <= ${endDate}`
        )
      )
      .orderBy(asc(nutritionLogs.date));
  }

  // ---------- Meal Plans ----------
  async createMealPlan(
    userId: string,
    plan: { name: string; startDate: Date; endDate: Date; isTemplate: boolean }
  ): Promise<any> {
    const db = getDb();
    const result = await db.insert(mealPlans).values({ userId, ...plan }).returning();
    return result[0];
  }

  async getMealPlan(id: string): Promise<any> {
    const db = getDb();
    const result = await db.select().from(mealPlans).where(eq(mealPlans.id, id)).limit(1);
    return result[0];
  }

  async getUserMealPlans(userId: string): Promise<any[]> {
    const db = getDb();
    return db
      .select()
      .from(mealPlans)
      .where(eq(mealPlans.userId, userId))
      .orderBy(desc(mealPlans.createdAt));
  }

  async addMealPlanEntry(
    planId: string,
    entry: {
      recipeId?: string;
      date: Date;
      mealType: string;
      servings: number;
      customName?: string;
      customCalories?: number;
    }
  ): Promise<any> {
    const db = getDb();
    const result = await db
      .insert(mealPlanEntries)
      .values({ mealPlanId: planId, ...entry })
      .returning();
    return result[0];
  }

  // ---------- Pantry ----------
  async addPantryItem(
    userId: string,
    item: {
      name: string;
      category?: string;
      quantity?: number;
      unit?: string;
      expirationDate?: Date;
      notes?: string;
      location?: string;
      isRunningLow?: boolean;
      householdId?: string | null;
    }
  ): Promise<any> {
    const db = getDb();
    const result = await db.insert(pantryItems).values({ userId, ...item }).returning();
    return result[0];
  }

  async getPantryItems(userId: string): Promise<any[]> {
    const db = getDb();
    return db
      .select()
      .from(pantryItems)
      .where(eq(pantryItems.userId, userId))
      .orderBy(asc(pantryItems.name));
  }

  async updatePantryItem(
    itemId: string,
    updates: { name?: string; category?: string; quantity?: number; unit?: string; location?: string; expirationDate?: Date; notes?: string; isRunningLow?: boolean; householdId?: string | null }
  ): Promise<any> {
    const db = getDb();
    const result = await db.update(pantryItems).set(updates).where(eq(pantryItems.id, itemId)).returning();
    return result[0];
  }

  async deletePantryItem(itemId: string): Promise<boolean> {
    const db = getDb();
    const result = await db.delete(pantryItems).where(eq(pantryItems.id, itemId)).returning();
    return result.length > 0;
  }

  async getExpiringItems(userId: string, daysAhead: number): Promise<any[]> {
    const db = getDb();
    const now = new Date();
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + daysAhead);

    return db
      .select()
      .from(pantryItems)
      .where(
        and(
          eq(pantryItems.userId, userId),
          sql`${pantryItems.expirationDate} > ${now}`,
          sql`${pantryItems.expirationDate} <= ${futureDate}`
        )
      )
      .orderBy(asc(pantryItems.expirationDate));
  }

  // ---------- Pantry-based recipe suggestions ----------

  // ---------- Pantry households ----------
  private _makeInviteCode(len = 8): string {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let out = "";
    for (let i = 0; i < len; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
    return out;
  }

  async getPantryHousehold(userId: string): Promise<{ household: any | null }> {
    const db = getDb();

    const membership = await db
      .select()
      .from(pantryHouseholdMembers)
      .where(eq(pantryHouseholdMembers.userId, userId))
      .limit(1);

    if (!membership[0]) return { household: null };

    const householdId = membership[0].householdId;

    const hh = await db
      .select()
      .from(pantryHouseholds)
      .where(eq(pantryHouseholds.id, householdId))
      .limit(1);

    if (!hh[0]) return { household: null };

    const members = await db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        role: pantryHouseholdMembers.role,
        joinedAt: pantryHouseholdMembers.createdAt,
      })
      .from(pantryHouseholdMembers)
      .leftJoin(users, eq(pantryHouseholdMembers.userId, users.id))
      .where(eq(pantryHouseholdMembers.householdId, householdId))
      .orderBy(asc(pantryHouseholdMembers.createdAt));

    const cnt = await db
      .select({ c: sql<number>`count(*)` })
      .from(pantryItems)
      .where(eq(pantryItems.householdId, householdId));

    return {
      household: {
        id: hh[0].id,
        name: hh[0].name,
        inviteCode: hh[0].inviteCode,
        ownerId: hh[0].ownerId,
        userRole: membership[0].role,
        members: members.map((m) => ({
          id: m.id!,
          username: m.username!,
          displayName: m.displayName ?? null,
          role: (m.role as any) ?? "member",
          joinedAt: (m.joinedAt ? new Date(m.joinedAt).toISOString() : new Date().toISOString()),
        })),
        itemCount: Number((cnt[0]?.c ?? 0) as any),
      },
    };
  }

  async createPantryHousehold(userId: string, name: string): Promise<any> {
    const db = getDb();

    // If already in a household, return it
    const existing = await this.getPantryHousehold(userId);
    if (existing.household) return existing;

    // Generate unique invite code (retry on conflict)
    let inviteCode = this._makeInviteCode();
    for (let i = 0; i < 5; i++) {
      try {
        const created = await db
          .insert(pantryHouseholds)
          .values({ name, ownerId: userId, inviteCode })
          .returning();

        const householdId = created[0].id;

        await db.insert(pantryHouseholdMembers).values({
          householdId,
          userId,
          role: "owner",
        });

        return await this.getPantryHousehold(userId);
      } catch (e: any) {
        inviteCode = this._makeInviteCode();
        if (i === 4) throw e;
      }
    }
    return await this.getPantryHousehold(userId);
  }

  async joinPantryHousehold(userId: string, inviteCode: string): Promise<any> {
    const db = getDb();

    // Already in a household?
    const existing = await this.getPantryHousehold(userId);
    if (existing.household) return existing;

    const hh = await db
      .select()
      .from(pantryHouseholds)
      .where(eq(pantryHouseholds.inviteCode, inviteCode))
      .limit(1);

    if (!hh[0]) {
      throw new Error("Invalid invite code");
    }

    await db.insert(pantryHouseholdMembers).values({
      householdId: hh[0].id,
      userId,
      role: "member",
    });

    return await this.getPantryHousehold(userId);
  }

  async leavePantryHousehold(userId: string): Promise<{ ok: true }> {
    const db = getDb();

    const membership = await db
      .select()
      .from(pantryHouseholdMembers)
      .where(eq(pantryHouseholdMembers.userId, userId))
      .limit(1);

    if (!membership[0]) return { ok: true };

    const householdId = membership[0].householdId;
    const wasOwner = membership[0].role === "owner";

    await db.delete(pantryHouseholdMembers).where(eq(pantryHouseholdMembers.id, membership[0].id));

    // Check remaining members
    const remaining = await db
      .select()
      .from(pantryHouseholdMembers)
      .where(eq(pantryHouseholdMembers.householdId, householdId))
      .orderBy(asc(pantryHouseholdMembers.createdAt));

    if (remaining.length === 0) {
      // Delete household if empty
      await db.delete(pantryHouseholds).where(eq(pantryHouseholds.id, householdId));
      return { ok: true };
    }

    if (wasOwner) {
      // Promote oldest member to owner
      const newOwner = remaining[0];
      await db
        .update(pantryHouseholds)
        .set({ ownerId: newOwner.userId })
        .where(eq(pantryHouseholds.id, householdId));
      await db
        .update(pantryHouseholdMembers)
        .set({ role: "owner" })
        .where(eq(pantryHouseholdMembers.id, newOwner.id));
    }

    return { ok: true };
  }

  async getRecipesFromPantryItems(
    userId: string,
    options: {
      requireAllIngredients?: boolean;
      maxMissingIngredients?: number;
      includeExpiringSoon?: boolean;
      limit?: number;
    } = {}
  ): Promise<any[]> {
    const {
      requireAllIngredients = false,
      maxMissingIngredients = 3,
      includeExpiringSoon = true,
      limit = 20,
    } = options;

    const pantry = await this.getPantryItems(userId);
    if (pantry.length === 0) return [];

    const db = getDb();
    // `userId` is the authenticated member (the route resolves it with resolveSelfUserId), so it is also the viewer. The visibility
    // rules run in the query, before the 200-row cap: a restricted row must neither be shown nor take a place a visible one needed.
    const allRecipes = await db
      .select({ recipe: recipes, post: posts, user: users })
      .from(recipes)
      .innerJoin(posts, eq(recipes.postId, posts.id))
      .innerJoin(users, eq(posts.userId, users.id))
      .where(and(visiblePostsCondition(userId), recipeVisibleToViewer(sql`${recipes.id}`, userId)))
      .limit(200);

    const pantrySet = new Set(pantry.map((i) => (i.name || "").toLowerCase().trim()));

    const scored = allRecipes.map((row) => {
      const r = row.recipe as any;
      const list: string[] = (r.ingredients as any) || [];
      let matches = 0;
      const missing: string[] = [];

      list.forEach((ing) => {
        const norm = (ing || "").toLowerCase().trim();
        const has = Array.from(pantrySet).some((p) => p.includes(norm) || norm.includes(p));
        if (has) matches++;
        else missing.push(ing);
      });

      const total = list.length;
      const matchScore = total > 0 ? (matches / total) * 100 : 0;

      return {
        ...r,
        post: { ...row.post, user: serializePublicUser(row.user) },
        matchScore,
        ingredientMatches: matches,
        totalIngredients: total,
        missingIngredients: missing,
        missingCount: missing.length,
        canMake: missing.length === 0,
      };
    });

    let filtered = scored;
    if (requireAllIngredients) {
      filtered = scored.filter((r) => r.canMake);
    } else {
      filtered = scored.filter((r) => r.missingCount <= maxMissingIngredients);
    }

    filtered.sort((a, b) => {
      if (a.matchScore !== b.matchScore) return b.matchScore - a.matchScore;
      return a.missingCount - b.missingCount;
    });

    return filtered.slice(0, limit);
  }

  async getSuggestedIngredientsForRecipe(
    recipeId: string,
    userId: string
  ): Promise<{
    recipe: any;
    missingIngredients: string[];
    availableInMarketplace: any[];
  }> {
    const recipe = await this.getRecipe(recipeId);
    if (!recipe) throw new Error("Recipe not found");

    const pantry = await this.getPantryItems(userId);
    const pantrySet = new Set(pantry.map((i) => (i.name || "").toLowerCase().trim()));

    const missing: string[] = [];
    const list: string[] = ((recipe as any).ingredients as any) || [];

    list.forEach((ing) => {
      const norm = (ing || "").toLowerCase().trim();
      const has = Array.from(pantrySet).some((p) => p.includes(norm) || norm.includes(p));
      if (!has) missing.push(ing);
    });

    const availableInMarketplace: any[] = [];
    for (const ing of missing) {
      const items = await this.searchProducts(ing, "ingredients", undefined, 0, 5);
      if (items.length > 0) {
        availableInMarketplace.push({ ingredient: ing, products: items });
      }
    }

    return {
      recipe,
      missingIngredients: missing,
      availableInMarketplace,
    };
  }

  // ---------- Custom Drinks ----------
  async getCustomDrink(id: string): Promise<CustomDrink | undefined> {
    const db = getDb();
    const result = await db.select().from(customDrinks).where(eq(customDrinks.id, id)).limit(1);
    return result[0];
  }

  private toDrinkAuthor(u: User): DrinkAuthor {
    return { id: u.id, username: u.username, displayName: u.displayName, avatar: u.avatar, royalTitle: u.royalTitle };
  }

  /**
   * Visibility predicate applied inside the SQL. Only an explicit `is_public = true` grants public
   * access (NULL/legacy rows evaluate to NULL and are excluded); the owner may always see their own.
   */
  private customDrinkVisibleTo(viewerId: string | null) {
    return viewerId
      ? or(eq(customDrinks.isPublic, true), eq(customDrinks.userId, viewerId))!
      : eq(customDrinks.isPublic, true);
  }

  async getCustomDrinkWithUserVisibleTo(id: string, viewerId: string | null): Promise<CustomDrinkWithUser | undefined> {
    const db = getDb();
    const result = await db
      .select({ drink: customDrinks, user: users })
      .from(customDrinks)
      .innerJoin(users, eq(customDrinks.userId, users.id))
      .where(and(eq(customDrinks.id, id), this.customDrinkVisibleTo(viewerId)))
      .limit(1);

    if (!result[0]) return undefined;

    const photos = await this.getDrinkPhotosVisibleTo(id, viewerId);
    return { 
      ...result[0].drink, 
      user: this.toDrinkAuthor(result[0].user),
      photos 
    };
  }

  async getUserCustomDrinksVisibleTo(ownerId: string, viewerId: string | null, category?: string): Promise<CustomDrink[]> {
    const db = getDb();
    const conditions = [eq(customDrinks.userId, ownerId), this.customDrinkVisibleTo(viewerId)];
    if (category) {
      conditions.push(eq(customDrinks.category, category));
    }

    return db
      .select()
      .from(customDrinks)
      // @ts-expect-error drizzle typing
      .where(and(...conditions))
      .orderBy(desc(customDrinks.createdAt));
  }

  async getPublicCustomDrinks(category?: string, limit = 20): Promise<CustomDrinkWithUser[]> {
    const db = getDb();
    const conditions = [eq(customDrinks.isPublic, true)];
    if (category) {
      conditions.push(eq(customDrinks.category, category));
    }

    const result = await db
      .select({ drink: customDrinks, user: users })
      .from(customDrinks)
      .innerJoin(users, eq(customDrinks.userId, users.id))
      // @ts-expect-error drizzle typing
      .where(and(...conditions))
      .orderBy(desc(customDrinks.likesCount), desc(customDrinks.createdAt))
      .limit(limit);

    return result.map((row) => ({ ...row.drink, user: this.toDrinkAuthor(row.user) }));
  }

  async createCustomDrink(drink: InsertCustomDrink): Promise<CustomDrink> {
    const db = getDb();
    const result = await db.insert(customDrinks).values(drink).returning();
    
    await this.incrementDrinkCount(drink.userId, drink.category);
    await this.updateStreak(drink.userId);
    
    return result[0];
  }

  async updateOwnedCustomDrink(id: string, ownerId: string, patch: CustomDrinkOwnerPatch): Promise<CustomDrink | undefined> {
    const db = getDb();
    // Positive selection: only allowlisted columns can reach .set(), whatever the caller passed.
    const set: Record<string, unknown> = {};
    for (const key of CUSTOM_DRINK_OWNER_EDITABLE_FIELDS) {
      if (patch[key] !== undefined) set[key] = patch[key];
    }
    if (Object.keys(set).length === 0) return undefined;
    const result = await db
      .update(customDrinks)
      .set({ ...set, updatedAt: new Date() })
      .where(and(eq(customDrinks.id, id), eq(customDrinks.userId, ownerId)))
      .returning();
    return result[0];
  }

  async deleteOwnedCustomDrink(id: string, ownerId: string): Promise<boolean> {
    const db = getDb();
    // Single owner-scoped DELETE: non-owner and nonexistent are indistinguishable (both false).
    const result = await db
      .delete(customDrinks)
      .where(and(eq(customDrinks.id, id), eq(customDrinks.userId, ownerId)))
      .returning({ id: customDrinks.id });
    return result.length > 0;
  }

  // ---------- Drink Photos ----------
  /**
   * Inserts a photo only if `ownerId` owns the parent drink. The ownership check takes a row lock
   * (FOR UPDATE) in the same transaction as the insert, so ownership cannot change or the drink be
   * deleted between check and insert. Returns undefined for non-owner and nonexistent alike.
   * The photo's user_id is always the verified owner, never caller-supplied.
   */
  async createOwnedDrinkPhoto(photo: InsertDrinkPhoto, ownerId: string): Promise<DrinkPhoto | undefined> {
    const db = getDb();
    return db.transaction(async (tx) => {
      const locked = await tx
        .select({ id: customDrinks.id, imageUrl: customDrinks.imageUrl })
        .from(customDrinks)
        .where(and(eq(customDrinks.id, photo.drinkId), eq(customDrinks.userId, ownerId)))
        .for("update");
      if (locked.length === 0) return undefined;
      const [row] = await tx
        .insert(drinkPhotos)
        .values({ ...photo, userId: ownerId })
        .returning();
      if (!locked[0].imageUrl) {
        await tx
          .update(customDrinks)
          .set({ imageUrl: row.imageUrl, updatedAt: new Date() })
          .where(and(eq(customDrinks.id, photo.drinkId), eq(customDrinks.userId, ownerId)));
      }
      return row;
    });
  }

  async getDrinkPhotosVisibleTo(drinkId: string, viewerId: string | null): Promise<DrinkPhoto[]> {
    const db = getDb();
    const rows = await db
      .select({ photo: drinkPhotos })
      .from(drinkPhotos)
      .innerJoin(customDrinks, eq(drinkPhotos.drinkId, customDrinks.id))
      .where(and(eq(drinkPhotos.drinkId, drinkId), this.customDrinkVisibleTo(viewerId)))
      .orderBy(desc(drinkPhotos.createdAt));
    return rows.map((r) => r.photo);
  }

  async deleteOwnedDrinkPhoto(photoId: string, ownerId: string): Promise<boolean> {
    const db = getDb();
    const result = await db
      .delete(drinkPhotos)
      .where(
        and(
          eq(drinkPhotos.id, photoId),
          exists(
            db
              .select({ one: sql`1` })
              .from(customDrinks)
              .where(and(eq(customDrinks.id, drinkPhotos.drinkId), eq(customDrinks.userId, ownerId))),
          ),
        ),
      )
      .returning({ id: drinkPhotos.id });
    return result.length > 0;
  }

  // ---------- Drink Likes ----------
  /**
   * Engagement writes (like/save/unlike/unsave) each run as ONE short transaction with a single serialization point:
   *
   *   1. `SELECT id FROM custom_drinks WHERE id = $drink AND (is_public = true OR user_id = $actor) FOR UPDATE`
   *      The visibility predicate (NULL is_public is not public) and an EXCLUSIVE lock on the drink row in one
   *      statement. No row => nothing else runs (missing and not-visible drinks are indistinguishable).
   *   2. Everything after that (insert/delete of the engagement row, the duplicate lookup, the counter UPDATE)
   *      runs while that lock is held, each statement under a fresh READ COMMITTED snapshot taken AFTER the lock was
   *      acquired. Every writer of engagement rows takes the drink lock first, so nobody can insert or delete this
   *      user's engagement row between the conflict and the lookup that returns it, and nobody can flip is_public
   *      (an UPDATE of the same row) until we commit.
   *
   * Why FOR UPDATE and not FOR SHARE: the counter UPDATE needs the exclusive lock anyway; taking it first means there
   * is no shared->exclusive upgrade (two FOR SHARE holders both waiting to UPDATE deadlock) and one lock order
   * (drink row, then engagement row) for all four operations. A statement that waited on a concurrent is_public
   * change re-evaluates the predicate on the committed row, so a revoked viewer gets 404.
   *
   * Duplicate add: ON CONFLICT DO NOTHING inserts nothing, the existing row is read under the held lock (it cannot
   * have been removed since: removal needs the same lock), no counter change, created=false (HTTP 200). The response
   * therefore always describes the engagement as it was at this operation's serialization point.
   */
  private static readonly ENGAGEMENT = {
    like: { table: "drink_likes", counter: "likes_count" },
    save: { table: "drink_saves", counter: "saves_count" },
  } as const;

  /** Statement 1 of every engagement transaction: visibility check + exclusive row lock. */
  private async lockVisibleDrink(tx: { execute: (q: any) => Promise<any> }, userId: string, drinkId: string): Promise<boolean> {
    const res: any = await tx.execute(sql`
      SELECT id FROM custom_drinks
      WHERE id = ${drinkId} AND (is_public = true OR user_id = ${userId})
      FOR UPDATE
    `);
    return ((res.rows ?? res) as any[]).length > 0;
  }

  private async addEngagement(kind: "like" | "save", userId: string, drinkId: string) {
    const db = getDb();
    const { table, counter } = DrizzleStorage.ENGAGEMENT[kind];
    const t = sql.raw(`"${table}"`);
    const c = sql.raw(`"${counter}"`);
    return db.transaction(async (tx) => {
      if (!(await this.lockVisibleDrink(tx, userId, drinkId))) return undefined;
      const ins: any = await tx.execute(sql`
        INSERT INTO ${t} (user_id, drink_id) VALUES (${userId}, ${drinkId})
        ON CONFLICT (user_id, drink_id) DO NOTHING
        RETURNING id, user_id, drink_id, created_at
      `);
      const inserted = (ins.rows ?? ins)[0];
      if (inserted) {
        await tx.execute(sql`UPDATE custom_drinks SET ${c} = COALESCE(${c}, 0) + 1 WHERE id = ${drinkId}`);
        return { row: inserted, created: true };
      }
      // Duplicate: read the existing row under the lock we still hold (no counter change).
      const existing: any = await tx.execute(
        sql`SELECT id, user_id, drink_id, created_at FROM ${t} WHERE user_id = ${userId} AND drink_id = ${drinkId} LIMIT 1`
      );
      const ex = (existing.rows ?? existing)[0];
      if (!ex) throw new Error("engagement conflict without a visible existing row"); // impossible under the drink lock
      return { row: ex, created: false };
    });
  }

  private async removeEngagement(kind: "like" | "save", userId: string, drinkId: string): Promise<boolean> {
    const db = getDb();
    const { table, counter } = DrizzleStorage.ENGAGEMENT[kind];
    const t = sql.raw(`"${table}"`);
    const c = sql.raw(`"${counter}"`);
    return db.transaction(async (tx) => {
      if (!(await this.lockVisibleDrink(tx, userId, drinkId))) return false;
      const del: any = await tx.execute(
        sql`DELETE FROM ${t} WHERE user_id = ${userId} AND drink_id = ${drinkId} RETURNING id`
      );
      if (!((del.rows ?? del) as any[]).length) return false;
      await tx.execute(sql`UPDATE custom_drinks SET ${c} = GREATEST(COALESCE(${c}, 0) - 1, 0) WHERE id = ${drinkId}`);
      return true;
    });
  }

  private toEngagement(row: any) {
    return { id: row.id, userId: row.user_id, drinkId: row.drink_id, createdAt: new Date(row.created_at) };
  }

  async likeDrink(userId: string, drinkId: string): Promise<{ like: DrinkLike; created: boolean } | undefined> {
    const r = await this.addEngagement("like", userId, drinkId);
    return r && { like: this.toEngagement(r.row) as DrinkLike, created: r.created };
  }

  async unlikeDrink(userId: string, drinkId: string): Promise<boolean> {
    return this.removeEngagement("like", userId, drinkId);
  }

  async isDrinkLiked(userId: string, drinkId: string): Promise<boolean> {
    const db = getDb();
    const result = await db
      .select()
      .from(drinkLikes)
      .where(and(eq(drinkLikes.userId, userId), eq(drinkLikes.drinkId, drinkId)))
      .limit(1);
    return result.length > 0;
  }

  // ---------- Drink Saves ----------
  async saveDrink(userId: string, drinkId: string): Promise<{ save: DrinkSave; created: boolean } | undefined> {
    const r = await this.addEngagement("save", userId, drinkId);
    return r && { save: this.toEngagement(r.row) as DrinkSave, created: r.created };
  }

  async unsaveDrink(userId: string, drinkId: string): Promise<boolean> {
    return this.removeEngagement("save", userId, drinkId);
  }

  async isDrinkSaved(userId: string, drinkId: string): Promise<boolean> {
    const db = getDb();
    const result = await db
      .select()
      .from(drinkSaves)
      .where(and(eq(drinkSaves.userId, userId), eq(drinkSaves.drinkId, drinkId)))
      .limit(1);
    return result.length > 0;
  }

  async getUserSavedDrinks(userId: string, viewerId: string | null, category?: string): Promise<CustomDrinkWithUser[]> {
    const db = getDb();
    const conditions = [eq(drinkSaves.userId, userId), this.customDrinkVisibleTo(viewerId)];
    
    if (category) {
      conditions.push(eq(customDrinks.category, category));
    }

    const result = await db
      .select({ drink: customDrinks, user: users })
      .from(drinkSaves)
      .innerJoin(customDrinks, eq(drinkSaves.drinkId, customDrinks.id))
      .innerJoin(users, eq(customDrinks.userId, users.id))
      // @ts-expect-error drizzle typing
      .where(and(...conditions))
      .orderBy(desc(drinkSaves.createdAt));

    return result.map((row) => ({ 
      ...row.drink, 
      user: this.toDrinkAuthor(row.user),
      isSaved: true 
    }));
  }

  // ---------- Recipe Saves ----------
  async saveRecipe(userId: string, recipeId: string): Promise<RecipeSave> {
    const db = getDb();
    // Saving what is already saved is a no-op, not a 500. The unique (user_id, recipe_id) index turned a second save -- a second
    // tab, a double tap, or a card that had not loaded its saved state -- into "duplicate key", which the card answered by showing
    // the recipe as NOT saved while it was. The existing save is returned, so both answers describe the same row. No conflict
    // target is named, deliberately: naming one makes Postgres refuse EVERY save (42P10) on a database where that index is missing.
    // An unsave landing between the skipped insert and the read would leave neither, so that case tries once more.
    for (let attempt = 0; ; attempt++) {
      const [created] = await db.insert(recipeSaves).values({ userId, recipeId }).onConflictDoNothing().returning();
      if (created) return created;
      const [existing] = await db
        .select()
        .from(recipeSaves)
        .where(and(eq(recipeSaves.userId, userId), eq(recipeSaves.recipeId, recipeId)))
        .limit(1);
      if (existing || attempt >= 1) return existing;
    }
  }

  async unsaveRecipe(userId: string, recipeId: string): Promise<boolean> {
    const db = getDb();
    const result = await db
      .delete(recipeSaves)
      .where(and(eq(recipeSaves.userId, userId), eq(recipeSaves.recipeId, recipeId)))
      .returning();
    return result.length > 0;
  }

  async isRecipeSaved(userId: string, recipeId: string): Promise<boolean> {
    const db = getDb();
    const result = await db
      .select()
      .from(recipeSaves)
      .where(and(eq(recipeSaves.userId, userId), eq(recipeSaves.recipeId, recipeId)))
      .limit(1);
    return result.length > 0;
  }

  async getUserSavedRecipes(userId: string): Promise<Recipe[]> {
    const db = getDb();
    const result = await db
      .select({ recipe: recipes })
      .from(recipeSaves)
      .innerJoin(recipes, eq(recipeSaves.recipeId, recipes.id))
      // A recipe saved while the user was a member of a private club is no longer readable once they leave it.
      .where(and(eq(recipeSaves.userId, userId), recipeVisibleToViewer(sql`${recipes.id}`, userId)))
      .orderBy(desc(recipeSaves.createdAt));
    
    return result.map(row => row.recipe);
  }

  // ---------- User Drink Stats ----------
  async getUserDrinkStats(userId: string): Promise<UserDrinkStats | undefined> {
    const db = getDb();
    const result = await db
      .select()
      .from(userDrinkStats)
      .where(eq(userDrinkStats.userId, userId))
      .limit(1);
    
    if (!result[0]) {
      return this.createUserDrinkStats(userId);
    }
    
    return result[0];
  }

  async createUserDrinkStats(userId: string): Promise<UserDrinkStats> {
    const db = getDb();
    const result = await db
      .insert(userDrinkStats)
      .values({ userId })
      .returning();
    return result[0];
  }

  async updateUserDrinkStats(
    userId: string, 
    updates: Partial<UserDrinkStats>
  ): Promise<UserDrinkStats | undefined> {
    const db = getDb();
    const result = await db
      .update(userDrinkStats)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(userDrinkStats.userId, userId))
      .returning();
    return result[0];
  }

  async incrementDrinkCount(userId: string, category: string): Promise<void> {
    const db = getDb();
    
    await this.getUserDrinkStats(userId);
    
    const updates: any = {
      totalDrinksMade: sql`${userDrinkStats.totalDrinksMade} + 1`,
      totalPoints: sql`${userDrinkStats.totalPoints} + 100`,
    };

    if (category === 'smoothies') {
      updates.smoothiesMade = sql`${userDrinkStats.smoothiesMade} + 1`;
    } else if (category === 'protein-shakes') {
      updates.proteinShakesMade = sql`${userDrinkStats.proteinShakesMade} + 1`;
    } else if (category === 'detoxes') {
      updates.detoxesMade = sql`${userDrinkStats.detoxesMade} + 1`;
    } else if (category === 'potent-potables') {
      updates.cocktailsMade = sql`${userDrinkStats.cocktailsMade} + 1`;
    }

    await db
      .update(userDrinkStats)
      .set(updates)
      .where(eq(userDrinkStats.userId, userId));

    const stats = await this.getUserDrinkStats(userId);
    if (stats) {
      const newLevel = Math.floor(stats.totalPoints / 1000) + 1;
      if (newLevel > stats.level) {
        await this.updateUserDrinkStats(userId, { level: newLevel });
      }
    }
  }

  async updateStreak(userId: string): Promise<void> {
    const db = getDb();
    const stats = await this.getUserDrinkStats(userId);
    if (!stats) return;

    const now = new Date();
    const lastDrink = stats.lastDrinkDate;

    if (!lastDrink) {
      await this.updateUserDrinkStats(userId, {
        currentStreak: 1,
        longestStreak: 1,
        lastDrinkDate: now,
      });
      return;
    }

    const hoursSinceLastDrink = (now.getTime() - new Date(lastDrink).getTime()) / (1000 * 60 * 60);

    if (hoursSinceLastDrink < 24) {
      await this.updateUserDrinkStats(userId, { lastDrinkDate: now });
    } else if (hoursSinceLastDrink < 48) {
      const newStreak = stats.currentStreak + 1;
      await this.updateUserDrinkStats(userId, {
        currentStreak: newStreak,
        longestStreak: Math.max(newStreak, stats.longestStreak),
        lastDrinkDate: now,
      });
      
      if (newStreak % 7 === 0) {
        await db
          .update(userDrinkStats)
          .set({ totalPoints: sql`${userDrinkStats.totalPoints} + 500` })
          .where(eq(userDrinkStats.userId, userId));
      }
    } else {
      await this.updateUserDrinkStats(userId, {
        currentStreak: 1,
        lastDrinkDate: now,
      });
    }
  }

  async addBadge(userId: string, badge: string): Promise<void> {
    const db = getDb();
    const stats = await this.getUserDrinkStats(userId);
    if (!stats) return;

    const currentBadges = (stats.badges as string[]) || [];
    if (!currentBadges.includes(badge)) {
      await db
        .update(userDrinkStats)
        .set({ 
          badges: sql`${userDrinkStats.badges} || ${JSON.stringify([badge])}::jsonb`
        })
        .where(eq(userDrinkStats.userId, userId));
    }
  }
}

export const storage = new DrizzleStorage();
