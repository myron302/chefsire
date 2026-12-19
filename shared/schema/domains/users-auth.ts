import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  varchar,
  integer,
  boolean,
  timestamp,
  jsonb,
  decimal,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const users = pgTable(
  "users",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    username: text("username").notNull().unique(),
    email: text("email").notNull().unique(),
    // E.164 ("+18605551234"), unverified, optional; used only to identify the account at password login.
    // Production has CHECK users_phone_e164_check and partial UNIQUE index users_phone_unique (applied 2026-11-09).
    phone: varchar("phone", { length: 16 }),
    password: text("password"),
    displayName: text("display_name").notNull(),
    firstName: text("first_name"),
    lastName: text("last_name"),
    royalTitle: text("royal_title"),
    showFullName: boolean("show_full_name").default(false),
    bio: text("bio"),
    avatar: text("avatar"),
    isPrivate: boolean("is_private").default(false),
    specialty: text("specialty"),
    isChef: boolean("is_chef").default(false),
    followersCount: integer("followers_count").default(0),
    followingCount: integer("following_count").default(0),
    postsCount: integer("posts_count").default(0),
    cateringEnabled: boolean("catering_enabled").default(false),
    cateringLocation: text("catering_location"),
    cateringLatitude: decimal("catering_latitude", { precision: 10, scale: 7 }),
    cateringLongitude: decimal("catering_longitude", { precision: 10, scale: 7 }),
    cateringRadius: integer("catering_radius").default(25),
    cateringBio: text("catering_bio"),
    cateringAvailable: boolean("catering_available").default(true),
    subscriptionTier: text("subscription_tier").default("free"),
    subscriptionStatus: text("subscription_status").default("active"),
    subscriptionEndsAt: timestamp("subscription_ends_at"),
    monthlyRevenue: decimal("monthly_revenue", { precision: 10, scale: 2 }).default("0"),
    nutritionPremium: boolean("nutrition_premium").default(false),
    nutritionTrialEndsAt: timestamp("nutrition_trial_ends_at"),
    weddingTier: text("wedding_tier").default("free"),
    weddingStatus: text("wedding_status").default("inactive"),
    weddingEndsAt: timestamp("wedding_ends_at"),
    vendorTier: text("vendor_tier").default("free"),
    vendorStatus: text("vendor_status").default("inactive"),
    vendorEndsAt: timestamp("vendor_ends_at"),
    dailyCalorieGoal: integer("daily_calorie_goal"),
    macroGoals: jsonb("macro_goals").$type<{ protein: number; carbs: number; fat: number }>(),
    dietaryRestrictions: jsonb("dietary_restrictions").$type<string[]>().default(sql`'[]'::jsonb`),
    googleId: text("google_id"),
    facebookId: text("facebook_id"),
    instagramId: text("instagram_id"),
    tiktokId: text("tiktok_id"),
    provider: text("provider"),
    emailVerifiedAt: timestamp("email_verified_at"),
    // Provenance of emailVerifiedAt (P2-1): "email_link" (redeemed the emailed token) or "google"
    // (Google asserted email_verified). NULL = not authoritatively proven, including legacy rows whose
    // timestamp came from a provider that never vouched for the address. Only these two values may
    // confer admin authority or count as proof of ownership.
    emailVerifiedVia: text("email_verified_via"),
    // Server-side session generation (P2-1). Every access token carries the value current at issuance
    // (`av` claim); a token whose value no longer matches is dead. Bumped atomically whenever credentials
    // or provider identities are reclaimed from an account that had not authoritatively proven its email.
    authVersion: integer("auth_version").notNull().default(1),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (table) => ({
    cateringLocationIdx: index("catering_location_idx").on(table.cateringLocation),
    subscriptionTierIdx: index("subscription_tier_idx").on(table.subscriptionTier),
    googleIdIdx: index("google_id_idx").on(table.googleId),
    facebookIdIdx: index("facebook_id_idx").on(table.facebookId),
    instagramIdIdx: index("instagram_id_idx").on(table.instagramId),
    tiktokIdIdx: index("tiktok_id_idx").on(table.tiktokId),
    // Email identity is case-insensitive (see migrations/20261002_users_email_canonical_unique.sql).
    emailLowerUnique: uniqueIndex("users_email_lower_unique").on(sql`lower(${table.email})`),
  })
);

/**
 * Access tokens ended before their expiry by signing out (`server/lib/auth-token-revocation.ts`). One row per token, by its `jti`; a row is
 * only useful until the token it names would have expired anyway, and is purged after that. No foreign key to `users`: a row names a dead
 * token, not account data, and must never be the reason an account row cannot change.
 *
 * Production gets this table from the runtime `CREATE TABLE IF NOT EXISTS` in that module (deploy does not push the schema), mirrored by
 * `server/migrations/20261218_auth_token_revocations.sql`. Keep the three in the same shape.
 */
export const authTokenRevocations = pgTable(
  "auth_token_revocations",
  {
    jti: varchar("jti", { length: 64 }).primaryKey(),
    userId: varchar("user_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    expiresAtIdx: index("auth_token_revocations_expires_at_idx").on(table.expiresAt),
  })
);
