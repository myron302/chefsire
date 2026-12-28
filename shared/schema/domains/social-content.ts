import { sql } from "drizzle-orm";
import {
  AnyPgColumn,
  foreignKey,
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
  date,
  check,
  bigint,
  uuid,
  primaryKey,
} from "drizzle-orm/pg-core";
import { users } from "./users-auth";
// A cycle (pantry-allergens-community imports `recipes` from here); both sides use the other only inside a lazily-read reference.
import { clubs } from "./pantry-allergens-community";
import { dmMessages, dmThreads } from "../messaging/dm";
import { CATERING_BOOKING_ACTIVITY_EVENT_SQL_LIST } from "../../catering-booking-activity-events";

type RecipeNutrition = Record<string, unknown> & {
  calories?: number;
  protein?: number;
  carbs?: number;
  fat?: number;
  fiber?: number;
};

export const posts = pgTable(
  "posts",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id")
      .references(() => users.id)
      .notNull(),
    caption: text("caption"),
    imageUrl: text("image_url").notNull(),
    additionalImages: jsonb("additional_images")
      .$type<string[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    tags: jsonb("tags")
      .$type<string[]>()
      .default(sql`'[]'::jsonb`),
    likesCount: integer("likes_count").default(0),
    commentsCount: integer("comments_count").default(0),
    isRecipe: boolean("is_recipe").default(false),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => ({
    createdAtIdx: index("posts_created_at_idx").on(t.createdAt),
    userIdIdx: index("posts_user_id_idx").on(t.userId),
  }),
);

export const recipes = pgTable("recipes", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  postId: varchar("post_id")
    .references(() => posts.id)
    .unique(),
  title: text("title").notNull(),
  imageUrl: text("image_url"),
  ingredients: jsonb("ingredients").$type<string[]>().notNull(),
  instructions: jsonb("instructions").$type<string[]>().notNull(),
  cookTime: integer("cook_time"),
  servings: integer("servings"),
  difficulty: text("difficulty"),
  nutrition: jsonb("nutrition").$type<RecipeNutrition>(),
  calories: integer("calories"),
  protein: decimal("protein", { precision: 5, scale: 2 }),
  carbs: decimal("carbs", { precision: 5, scale: 2 }),
  fat: decimal("fat", { precision: 5, scale: 2 }),
  fiber: decimal("fiber", { precision: 5, scale: 2 }),
  averageRating: decimal("average_rating", { precision: 3, scale: 2 }).default(
    "0",
  ),
  reviewCount: integer("review_count").default(0),
  externalSource: text("external_source"),
  externalId: text("external_id"),
  cuisine: text("cuisine"),
  mealType: text("meal_type"),
  sourceUrl: text("source_url"),
  // Club the recipe was created for (POST /clubs/:id/posts with an inline recipe). NULL = an ordinary recipe whose visibility is never
  // restricted. Set, it is private exactly while that club is private (clubs.is_public IS NOT TRUE). It is written once at creation and
  // never by sharing/referencing an existing recipe. The FK to clubs is declared in the migration (clubs live in another schema domain).
  originClubId: varchar("origin_club_id"),
}, (table) => ({
  // Production's key, under production's own name. Without it a Drizzle-built database never had it (see production-fk-fidelity).
  originClubFk: foreignKey({ name: "recipes_origin_club_id_fkey", columns: [table.originClubId], foreignColumns: [clubs.id] }),
}));

export const recipeReviews = pgTable("recipe_reviews", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  recipeId: varchar("recipe_id")
    .references(() => recipes.id)
    .notNull(),
  userId: varchar("user_id")
    .references(() => users.id)
    .notNull(),
  rating: integer("rating").notNull(),
  reviewText: text("review_text"),
  helpfulCount: integer("helpful_count").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const recipeReviewPhotos = pgTable("recipe_review_photos", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  reviewId: varchar("review_id")
    .references(() => recipeReviews.id)
    .notNull(),
  photoUrl: text("photo_url").notNull(),
  caption: text("caption"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const reviewHelpful = pgTable("review_helpful", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  reviewId: varchar("review_id")
    .references(() => recipeReviews.id)
    .notNull(),
  userId: varchar("user_id")
    .references(() => users.id)
    .notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const stories = pgTable("stories", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id")
    .references(() => users.id)
    .notNull(),
  imageUrl: text("image_url").notNull(),
  mediaType: text("media_type", { enum: ["image", "video"] })
    .notNull()
    .default("image"),
  caption: text("caption"),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const likes = pgTable(
  "likes",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id")
      .references(() => users.id)
      .notNull(),
    postId: varchar("post_id")
      .references(() => posts.id)
      .notNull(),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => ({
    postIdIdx: index("likes_post_id_idx").on(t.postId),
    userPostIdx: uniqueIndex("likes_user_post_idx").on(t.userId, t.postId),
  }),
);

export const comments = pgTable(
  "comments",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id")
      .references(() => users.id)
      .notNull(),
    postId: varchar("post_id")
      .references(() => posts.id)
      .notNull(),
    parentId: varchar("parent_id").references((): AnyPgColumn => comments.id, {
      onDelete: "cascade",
    }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => ({
    postIdIdx: index("comments_post_id_idx").on(t.postId),
    userIdIdx: index("comments_user_id_idx").on(t.userId),
    parentIdIdx: index("comments_parent_id_idx").on(t.parentId),
  }),
);

export const commentLikes = pgTable(
  "comment_likes",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: varchar("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    commentId: varchar("comment_id")
      .references(() => comments.id, { onDelete: "cascade" })
      .notNull(),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (table) => ({
    userCommentIdx: uniqueIndex("comment_likes_user_comment_idx").on(
      table.userId,
      table.commentId,
    ),
  }),
);

export const follows = pgTable(
  "follows",
  {
    id: varchar("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    followerId: varchar("follower_id")
      .references(() => users.id)
      .notNull(),
    followingId: varchar("following_id")
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (table) => ({
    followerIdx: index("follows_follower_id_idx").on(table.followerId),
    followingIdx: index("follows_following_id_idx").on(table.followingId),
    followerCreatedAtIdx: index("follows_follower_created_at_idx").on(
      table.followerId,
      table.createdAt,
    ),
    followingCreatedAtIdx: index("follows_following_created_at_idx").on(
      table.followingId,
      table.createdAt,
    ),
  }),
);

export const followRequests = pgTable("follow_requests", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  requesterId: varchar("requester_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  targetId: varchar("target_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at").defaultNow(),
  respondedAt: timestamp("responded_at"),
});

export const cateringPackages = pgTable(
  "catering_packages",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`), providerId: varchar("provider_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
    title: varchar("title", { length: 120 }).notNull(), description: text("description").notNull(), category: varchar("category", { length: 40 }).notNull(), coverImage: text("cover_image"), galleryImages: jsonb("gallery_images").$type<string[]>().default(sql`'[]'::jsonb`).notNull(),
    pricingModel: varchar("pricing_model", { length: 30 }).notNull(), startingPrice: decimal("starting_price", { precision: 12, scale: 2 }).notNull(), currency: varchar("currency", { length: 3 }).default("USD").notNull(), minimumGuests: integer("minimum_guests").notNull(), maximumGuests: integer("maximum_guests"),
    preparationStyle: varchar("preparation_style", { length: 100 }), serviceStyle: varchar("service_style", { length: 100 }), cuisines: jsonb("cuisines").$type<string[]>().default(sql`'[]'::jsonb`).notNull(), dietaryAccommodations: jsonb("dietary_accommodations").$type<string[]>().default(sql`'[]'::jsonb`).notNull(), includedServices: jsonb("included_services").$type<string[]>().default(sql`'[]'::jsonb`).notNull(), optionalAddOns: jsonb("optional_add_ons").$type<string[]>().default(sql`'[]'::jsonb`).notNull(), estimatedDuration: integer("estimated_duration"),
    active: boolean("active").default(false).notNull(), featured: boolean("featured").default(false).notNull(), displayOrder: integer("display_order").default(0).notNull(), createdAt: timestamp("created_at").defaultNow().notNull(), updatedAt: timestamp("updated_at").defaultNow().notNull(),
  }, (table) => ({ providerOrderIdx: index("catering_packages_provider_order_idx").on(table.providerId, table.displayOrder, table.createdAt) }),
);

export const cateringAvailabilitySettings = pgTable("catering_availability_settings", {
  providerId: varchar("provider_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  acceptingBookings: boolean("accepting_bookings").default(true).notNull(),
  minimumLeadDays: integer("minimum_lead_days").default(0).notNull(),
  maximumAdvanceDays: integer("maximum_advance_days").default(365).notNull(),
  timezone: varchar("timezone", { length: 100 }).default("UTC").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({ windowCheck: check("catering_availability_window_check", sql`${t.minimumLeadDays} >= 0 AND ${t.maximumAdvanceDays} >= ${t.minimumLeadDays} AND ${t.maximumAdvanceDays} <= 1095`) }));

export const cateringAvailabilityExceptions = pgTable("catering_availability_exceptions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  providerId: varchar("provider_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }).notNull(),
  type: varchar("type", { length: 16 }).notNull(),
  reason: varchar("reason", { length: 300 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({ providerDatesIdx: index("catering_availability_exceptions_provider_dates_idx").on(t.providerId, t.startDate, t.endDate), duplicateUnique: uniqueIndex("catering_availability_exception_no_duplicate").on(t.providerId, t.startDate, t.endDate, t.type), rangeCheck: check("catering_availability_exception_range_check", sql`${t.endDate} >= ${t.startDate}`), typeCheck: check("catering_availability_exception_type_check", sql`${t.type} IN ('available', 'blocked')`) }));

export const cateringAvailabilityWeeklyRules = pgTable("catering_availability_weekly_rules", {
  providerId: varchar("provider_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  dayOfWeek: integer("day_of_week").notNull(),
  available: boolean("available").default(true).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({ providerDayUnique: uniqueIndex("catering_availability_weekly_provider_day_uidx").on(t.providerId, t.dayOfWeek), dayCheck: check("catering_availability_weekly_day_check", sql`${t.dayOfWeek} BETWEEN 0 AND 6`) }));

export const cateringInquiries = pgTable("catering_inquiries", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  customerId: varchar("customer_id")
    .references(() => users.id)
    .notNull(),
  chefId: varchar("chef_id")
    .references(() => users.id)
    .notNull(),
  packageId: varchar("package_id").references(() => cateringPackages.id, { onDelete: "set null" }),
  eventDate: timestamp("event_date").notNull(),
  guestCount: integer("guest_count"),
  eventType: text("event_type"),
  cuisinePreferences: jsonb("cuisine_preferences")
    .$type<string[]>()
    .default(sql`'[]'::jsonb`),
  budget: decimal("budget", { precision: 10, scale: 2 }),
  message: text("message"),
  // Structured contact details the customer chose to share with this provider. Nullable: inquiries created before
  // Phase 2M carried them (if at all) only inside the free-text message, which is never parsed back out.
  customerEmail: varchar("customer_email", { length: 254 }),
  customerPhone: varchar("customer_phone", { length: 32 }),
  status: text("status").default("pending"),
  createdAt: timestamp("created_at").defaultNow(),
});

/** A persisted bilateral catering agreement, distinct from the quote inquiry. */
export const cateringBookings = pgTable("catering_bookings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  inquiryId: varchar("inquiry_id").references(() => cateringInquiries.id, { onDelete: "restrict" }).notNull(),
  providerId: varchar("provider_id").references(() => users.id, { onDelete: "restrict" }).notNull(),
  customerId: varchar("customer_id").references(() => users.id, { onDelete: "restrict" }).notNull(),
  packageId: varchar("package_id").references(() => cateringPackages.id, { onDelete: "set null" }),
  eventDate: date("event_date", { mode: "string" }).notNull(),
  eventType: text("event_type"),
  guestCount: integer("guest_count"),
  agreedPrice: decimal("agreed_price", { precision: 12, scale: 2 }),
  currency: varchar("currency", { length: 3 }).default("USD").notNull(),
  packageTitleSnapshot: varchar("package_title_snapshot", { length: 160 }),
  packagePricingModelSnapshot: varchar("package_pricing_model_snapshot", { length: 30 }),
  packageStartingPriceSnapshot: decimal("package_starting_price_snapshot", { precision: 12, scale: 2 }),
  status: varchar("status", { length: 24 }).default("pending_confirmation").notNull(),
  providerConfirmedAt: timestamp("provider_confirmed_at", { withTimezone: true }),
  customerConfirmedAt: timestamp("customer_confirmed_at", { withTimezone: true }),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: varchar("cancelled_by", { length: 16 }),
  cancellationReason: text("cancellation_reason"),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  inquiryUnique: uniqueIndex("catering_bookings_inquiry_uidx").on(t.inquiryId),
  providerEventIdx: index("catering_bookings_provider_event_idx").on(t.providerId, t.eventDate, t.id),
  customerEventIdx: index("catering_bookings_customer_event_idx").on(t.customerId, t.eventDate, t.id),
  statusCheck: check("catering_bookings_status_check", sql`${t.status} IN ('pending_confirmation', 'confirmed', 'cancelled', 'completed')`),
  cancelledByCheck: check("catering_bookings_cancelled_by_check", sql`${t.cancelledBy} IS NULL OR ${t.cancelledBy} IN ('provider', 'customer')`),
  guestCountCheck: check("catering_bookings_guest_count_check", sql`${t.guestCount} IS NULL OR ${t.guestCount} > 0`),
  agreedPriceCheck: check("catering_bookings_agreed_price_check", sql`${t.agreedPrice} IS NULL OR ${t.agreedPrice} >= 0`),
}));

/**
 * Phase 2N negotiation history around a pending_confirmation booking: provider offer revisions and customer change
 * requests on one shared revision_number sequence. Terms are immutable once written (the migration's trigger enforces
 * it); `acceptedAt` is the only column that is ever stamped later. Money is integer cents.
 */
export const cateringOfferRevisions = pgTable("catering_offer_revisions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  revisionNumber: integer("revision_number").notNull(),
  kind: varchar("kind", { length: 16 }).notNull(),
  proposedByUserId: varchar("proposed_by_user_id").references(() => users.id, { onDelete: "restrict" }).notNull(),
  proposedByRole: varchar("proposed_by_role", { length: 16 }).notNull(),
  clientRequestId: varchar("client_request_id", { length: 36 }).notNull(),
  respondsToRevisionId: varchar("responds_to_revision_id").references((): AnyPgColumn => cateringOfferRevisions.id, { onDelete: "restrict" }),
  priceCents: bigint("price_cents", { mode: "number" }),
  currency: varchar("currency", { length: 3 }).default("USD").notNull(),
  guestCount: integer("guest_count"),
  note: text("note"),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  bookingNumberUnique: uniqueIndex("catering_offer_revisions_booking_number_uidx").on(t.bookingId, t.revisionNumber),
  requestUnique: uniqueIndex("catering_offer_revisions_request_uidx").on(t.bookingId, t.proposedByUserId, t.clientRequestId),
  acceptedUnique: uniqueIndex("catering_offer_revisions_accepted_uidx").on(t.bookingId).where(sql`${t.acceptedAt} IS NOT NULL`),
  numberCheck: check("catering_offer_revisions_number_check", sql`${t.revisionNumber} >= 1 AND ${t.revisionNumber} <= 50`),
  kindCheck: check("catering_offer_revisions_kind_check", sql`${t.kind} IN ('offer', 'change_request')`),
  roleCheck: check("catering_offer_revisions_role_check", sql`(${t.kind} = 'offer' AND ${t.proposedByRole} = 'provider') OR (${t.kind} = 'change_request' AND ${t.proposedByRole} = 'customer')`),
  priceCheck: check("catering_offer_revisions_price_check", sql`${t.priceCents} IS NULL OR (${t.priceCents} >= 0 AND ${t.priceCents} <= 9999999999)`),
  guestCheck: check("catering_offer_revisions_guest_check", sql`${t.guestCount} IS NULL OR (${t.guestCount} > 0 AND ${t.guestCount} <= 100000)`),
  currencyCheck: check("catering_offer_revisions_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  changeRequestCheck: check("catering_offer_revisions_change_request_check", sql`${t.kind} <> 'change_request' OR (${t.priceCents} IS NULL AND ${t.guestCount} IS NULL AND ${t.note} IS NOT NULL AND length(btrim(${t.note})) > 0 AND ${t.acceptedAt} IS NULL)`),
  respondsToCheck: check("catering_offer_revisions_responds_to_check", sql`${t.kind} = 'change_request' OR ${t.respondsToRevisionId} IS NULL`),
}));

/**
 * Phase 2O post-confirmation amendments: one immutable row per proposed change to a CONFIRMED booking. The booking row
 * stays the authoritative current projection; this table is the history of how it changed. `changedFields` says which
 * terms the row changes, and the base_* columns freeze the terms it was proposed against. Money is integer cents. The
 * migration's trigger allows exactly one update per row: closing it while it is still pending.
 */
export const cateringBookingAmendments = pgTable("catering_booking_amendments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  amendmentNumber: integer("amendment_number").notNull(),
  proposedByUserId: varchar("proposed_by_user_id").references(() => users.id, { onDelete: "restrict" }).notNull(),
  proposedByRole: varchar("proposed_by_role", { length: 16 }).notNull(),
  clientRequestId: varchar("client_request_id", { length: 36 }).notNull(),
  status: varchar("status", { length: 16 }).default("pending").notNull(),
  changedFields: text("changed_fields").array().notNull(),
  baseAcceptedAmendmentId: varchar("base_accepted_amendment_id").references((): AnyPgColumn => cateringBookingAmendments.id, { onDelete: "restrict" }),
  baseEventDate: date("base_event_date", { mode: "string" }).notNull(),
  baseGuestCount: integer("base_guest_count"),
  basePriceCents: bigint("base_price_cents", { mode: "number" }),
  baseCurrency: varchar("base_currency", { length: 3 }).notNull(),
  baseTermsNote: text("base_terms_note"),
  eventDate: date("event_date", { mode: "string" }),
  guestCount: integer("guest_count"),
  priceCents: bigint("price_cents", { mode: "number" }),
  currency: varchar("currency", { length: 3 }),
  termsNote: text("terms_note"),
  message: text("message"),
  respondedByUserId: varchar("responded_by_user_id").references(() => users.id, { onDelete: "restrict" }),
  respondedAt: timestamp("responded_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  bookingNumberUnique: uniqueIndex("catering_amendments_booking_number_uidx").on(t.bookingId, t.amendmentNumber),
  requestUnique: uniqueIndex("catering_amendments_request_uidx").on(t.bookingId, t.proposedByUserId, t.clientRequestId),
  pendingUnique: uniqueIndex("catering_amendments_pending_uidx").on(t.bookingId).where(sql`${t.status} = 'pending'`),
  numberCheck: check("catering_amendments_number_check", sql`${t.amendmentNumber} >= 1 AND ${t.amendmentNumber} <= 50`),
  roleCheck: check("catering_amendments_role_check", sql`${t.proposedByRole} IN ('provider', 'customer')`),
  statusCheck: check("catering_amendments_status_check", sql`${t.status} IN ('pending', 'accepted', 'declined', 'withdrawn', 'superseded')`),
  fieldsCheck: check("catering_amendments_fields_check", sql`cardinality(${t.changedFields}) >= 1 AND ${t.changedFields} <@ ARRAY['event_date', 'guest_count', 'price_cents', 'currency', 'terms_note']::text[]`),
  eventDateCheck: check("catering_amendments_event_date_check", sql`('event_date' = ANY(${t.changedFields}) AND ${t.eventDate} IS NOT NULL) OR ('event_date' <> ALL(${t.changedFields}) AND ${t.eventDate} IS NULL)`),
  currencyCheck: check("catering_amendments_currency_check", sql`('currency' = ANY(${t.changedFields}) AND ${t.currency} IS NOT NULL AND ${t.currency} ~ '^[A-Z]{3}$') OR ('currency' <> ALL(${t.changedFields}) AND ${t.currency} IS NULL)`),
  guestUnlistedCheck: check("catering_amendments_guest_unlisted_check", sql`'guest_count' = ANY(${t.changedFields}) OR ${t.guestCount} IS NULL`),
  priceUnlistedCheck: check("catering_amendments_price_unlisted_check", sql`'price_cents' = ANY(${t.changedFields}) OR ${t.priceCents} IS NULL`),
  noteUnlistedCheck: check("catering_amendments_note_unlisted_check", sql`'terms_note' = ANY(${t.changedFields}) OR ${t.termsNote} IS NULL`),
  guestCheck: check("catering_amendments_guest_check", sql`${t.guestCount} IS NULL OR (${t.guestCount} > 0 AND ${t.guestCount} <= 100000)`),
  priceCheck: check("catering_amendments_price_check", sql`${t.priceCents} IS NULL OR (${t.priceCents} >= 0 AND ${t.priceCents} <= 9999999999)`),
  baseGuestCheck: check("catering_amendments_base_guest_check", sql`${t.baseGuestCount} IS NULL OR ${t.baseGuestCount} > 0`),
  basePriceCheck: check("catering_amendments_base_price_check", sql`${t.basePriceCents} IS NULL OR ${t.basePriceCents} >= 0`),
  baseCurrencyCheck: check("catering_amendments_base_currency_check", sql`${t.baseCurrency} ~ '^[A-Z]{3}$'`),
  lengthCheck: check("catering_amendments_note_length_check", sql`(${t.termsNote} IS NULL OR length(${t.termsNote}) <= 2000) AND (${t.message} IS NULL OR length(${t.message}) <= 1000)`),
  responseCheck: check("catering_amendments_response_check", sql`(${t.status} = 'pending' AND ${t.respondedByUserId} IS NULL AND ${t.respondedAt} IS NULL) OR (${t.status} IN ('accepted', 'declined') AND ${t.respondedByUserId} IS NOT NULL AND ${t.respondedByUserId} <> ${t.proposedByUserId} AND ${t.respondedAt} IS NOT NULL) OR (${t.status} = 'withdrawn' AND ${t.respondedByUserId} = ${t.proposedByUserId} AND ${t.respondedAt} IS NOT NULL) OR (${t.status} = 'superseded' AND ${t.respondedByUserId} IS NULL AND ${t.respondedAt} IS NOT NULL)`),
}));

/** Mutable event-planning data layered on the immutable booking agreement. */
export const cateringBookingDetails = pgTable("catering_booking_details", {
  bookingId: varchar("booking_id").primaryKey().references(() => cateringBookings.id, { onDelete: "restrict" }),
  venueName: varchar("venue_name", { length: 160 }),
  venueAddress: varchar("venue_address", { length: 240 }),
  venueCity: varchar("venue_city", { length: 120 }),
  venueState: varchar("venue_state", { length: 80 }),
  venuePostalCode: varchar("venue_postal_code", { length: 24 }),
  venueInstructions: text("venue_instructions"),
  arrivalTime: varchar("arrival_time", { length: 5 }),
  serviceStartTime: varchar("service_start_time", { length: 5 }),
  serviceEndTime: varchar("service_end_time", { length: 5 }),
  setupNotes: text("setup_notes"),
  accessNotes: text("access_notes"),
  kitchenAvailable: boolean("kitchen_available"),
  refrigerationAvailable: boolean("refrigeration_available"),
  powerAvailable: boolean("power_available"),
  waterAvailable: boolean("water_available"),
  indoorOutdoor: varchar("indoor_outdoor", { length: 16 }),
  customerNotes: text("customer_notes"),
  providerNotes: text("provider_notes"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  indoorOutdoorCheck: check("catering_booking_details_indoor_outdoor_check", sql`${t.indoorOutdoor} IS NULL OR ${t.indoorOutdoor} IN ('indoor', 'outdoor', 'both')`),
  arrivalTimeCheck: check("catering_booking_details_arrival_time_check", sql`${t.arrivalTime} IS NULL OR ${t.arrivalTime} ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'`),
  serviceStartTimeCheck: check("catering_booking_details_service_start_time_check", sql`${t.serviceStartTime} IS NULL OR ${t.serviceStartTime} ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'`),
  serviceEndTimeCheck: check("catering_booking_details_service_end_time_check", sql`${t.serviceEndTime} IS NULL OR ${t.serviceEndTime} ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'`),
}));

export const cateringBookingTasks = pgTable("catering_booking_tasks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  title: varchar("title", { length: 160 }).notNull(),
  description: text("description"),
  status: varchar("status", { length: 16 }).default("pending").notNull(),
  visibility: varchar("visibility", { length: 16 }).default("provider").notNull(),
  dueDate: date("due_date", { mode: "string" }),
  dueTime: varchar("due_time", { length: 5 }),
  sortOrder: integer("sort_order").notNull(),
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "restrict" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  bookingSortIdx: index("catering_booking_tasks_booking_sort_idx").on(t.bookingId, t.sortOrder, t.id),
  bookingTaskUnique: uniqueIndex("catering_booking_tasks_booking_id_uidx").on(t.bookingId, t.id),
  statusCheck: check("catering_booking_tasks_status_check", sql`${t.status} IN ('pending', 'completed')`),
  visibilityCheck: check("catering_booking_tasks_visibility_check", sql`${t.visibility} IN ('provider', 'shared')`),
  sortOrderCheck: check("catering_booking_tasks_sort_order_check", sql`${t.sortOrder} >= 0`),
  dueTimeCheck: check("catering_booking_tasks_due_time_check", sql`${t.dueTime} IS NULL OR ${t.dueTime} ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'`),
}));

export const cateringBookingActivity = pgTable("catering_booking_activity", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  actorUserId: varchar("actor_user_id").references(() => users.id, { onDelete: "restrict" }).notNull(),
  eventType: varchar("event_type", { length: 40 }).notNull(),
  visibility: varchar("visibility", { length: 16 }).default("shared").notNull(),
  metadata: jsonb("metadata").$type<Record<string, string>>().default(sql`'{}'::jsonb`).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  bookingPageIdx: index("catering_booking_activity_booking_page_idx").on(t.bookingId, t.createdAt, t.id),
  // Generated from the canonical allowlist rather than restated, so the schema constraint cannot fall behind the
  // shared contract again. Every value is a compile-time constant from that array; nothing here is runtime input.
  eventTypeCheck: check("catering_booking_activity_event_type_check", sql`${t.eventType} IN (${sql.raw(CATERING_BOOKING_ACTIVITY_EVENT_SQL_LIST)})`),
  visibilityCheck: check("catering_booking_activity_visibility_check", sql`${t.visibility} IN ('provider', 'shared')`),
}));

/**
 * Phase 2I: exactly one dedicated DM thread per catering booking. The link is the booking's authority over the
 * thread -- a generic 1:1 DM between the same provider and customer is never reused as a booking conversation, and
 * every generic DM mutation checks this table before touching a thread.
 */
export const cateringBookingConversations = pgTable("catering_booking_conversations", {
  bookingId: varchar("booking_id").primaryKey().references(() => cateringBookings.id, { onDelete: "restrict" }),
  threadId: varchar("thread_id").notNull().unique().references(() => dmThreads.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  threadIdx: index("catering_booking_conversations_thread_idx").on(t.threadId),
}));

/**
 * Phase 2I message idempotency, scoped to (booking, sender, client request). It lives beside the booking rather
 * than as a column on the shared dm_messages table, so generic DMs are completely unaffected by it.
 */
export const cateringBookingMessageRequests = pgTable("catering_booking_message_requests", {
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  senderId: varchar("sender_id").references(() => users.id, { onDelete: "restrict" }).notNull(),
  clientRequestId: uuid("client_request_id").notNull(),
  messageId: varchar("message_id").references(() => dmMessages.id, { onDelete: "restrict" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  pk: primaryKey({ name: "catering_booking_message_requests_pkey", columns: [t.bookingId, t.senderId, t.clientRequestId] }),
  messageIdx: index("catering_booking_message_requests_message_idx").on(t.messageId),
}));

/**
 * Phase 2I authoritative booking file metadata. `storageKey` names an object in private storage and is never
 * serialized to any actor: the only path to the bytes is the authorized download route. Deletion is a tombstone
 * (`deletedAt`/`deletedBy`) so booking history stays truthful, and the cleanup columns record what happened to the
 * stored object afterwards without ever making a deleted file visible again.
 */
export const cateringBookingFiles = pgTable("catering_booking_files", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  uploadedBy: varchar("uploaded_by").references(() => users.id, { onDelete: "restrict" }).notNull(),
  visibility: varchar("visibility", { length: 16 }).notNull(),
  storageProvider: varchar("storage_provider", { length: 16 }).notNull(),
  storageKey: text("storage_key").notNull(),
  originalFilename: varchar("original_filename", { length: 255 }).notNull(),
  contentType: varchar("content_type", { length: 128 }).notNull(),
  byteSize: bigint("byte_size", { mode: "number" }).notNull(),
  sha256: varchar("sha256", { length: 64 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  deletedBy: varchar("deleted_by").references(() => users.id, { onDelete: "restrict" }),
  objectDeletedAt: timestamp("object_deleted_at", { withTimezone: true }),
  cleanupAttempts: integer("cleanup_attempts").default(0).notNull(),
  cleanupError: text("cleanup_error"),
  // Durable cleanup lease. `FOR UPDATE SKIP LOCKED` holds only for the claim transaction, which must commit before
  // storage I/O begins, so the row would otherwise be immediately re-eligible while a worker is still deleting it.
  // The token identifies the worker holding the row and is required to finalize; the expiry is what lets an
  // abandoned claim recover itself with no reaper and no manual intervention. Both are null when unclaimed.
  cleanupClaimToken: varchar("cleanup_claim_token"),
  cleanupClaimedUntil: timestamp("cleanup_claimed_until", { withTimezone: true }),
  // Durable evidence that the CURRENT claim entered `removePrivateObject`. Cleared on every fresh claim and
  // stamped immediately before the delete is attempted, so a lease that expires without settling can be told apart
  // by whoever reclaims it: null means no storage work was ever begun and no attempt may be charged for it.
  cleanupDeleteAttemptedAt: timestamp("cleanup_delete_attempted_at", { withTimezone: true }),
  /** Upload retry token, unique per (booking, uploader) when present, so a retried upload adds no second copy. */
  clientRequestId: uuid("client_request_id"),
}, (t) => ({
  bookingPageIdx: index("catering_booking_files_booking_page_idx").on(t.bookingId, t.createdAt, t.id),
  requestUnique: uniqueIndex("catering_booking_files_request_uidx").on(t.bookingId, t.uploadedBy, t.clientRequestId).where(sql`${t.clientRequestId} IS NOT NULL`),
  storageKeyUnique: uniqueIndex("catering_booking_files_storage_key_uidx").on(t.storageKey),
  bookingFileUnique: uniqueIndex("catering_booking_files_booking_id_uidx").on(t.bookingId, t.id),
  visibilityCheck: check("catering_booking_files_visibility_check", sql`${t.visibility} IN ('provider', 'shared')`),
  storageProviderCheck: check("catering_booking_files_storage_provider_check", sql`${t.storageProvider} IN ('r2', 'local')`),
  byteSizeCheck: check("catering_booking_files_byte_size_check", sql`${t.byteSize} > 0 AND ${t.byteSize} <= 15728640`),
  sha256Check: check("catering_booking_files_sha256_check", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
  cleanupAttemptsCheck: check("catering_booking_files_cleanup_attempts_check", sql`${t.cleanupAttempts} >= 0`),
  deletedByCheck: check("catering_booking_files_deleted_by_check", sql`(${t.deletedAt} IS NULL AND ${t.deletedBy} IS NULL) OR (${t.deletedAt} IS NOT NULL AND ${t.deletedBy} IS NOT NULL)`),
  objectDeletedCheck: check("catering_booking_files_object_deleted_check", sql`${t.objectDeletedAt} IS NULL OR ${t.deletedAt} IS NOT NULL`),
}));

/**
 * An object that reached storage but whose metadata never persisted, and whose compensating delete also failed.
 * The upload still answers the client with a failure -- this row exists so the stranded bytes can be reconciled
 * rather than accumulating silently by design.
 */
export const cateringBookingStorageOrphans = pgTable("catering_booking_storage_orphans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  storageProvider: varchar("storage_provider", { length: 16 }).notNull(),
  storageKey: text("storage_key").notNull(),
  // The id the upload generated for this object, when one was generated. It is deliberately NOT a foreign key: an
  // orphan is by definition an object whose metadata row may not exist, and a reference would forbid recording the
  // very case this table is for. It is what lets reconciliation ask "did that row commit after all?" rather than
  // deleting bytes that may belong to a committed file.
  fileId: varchar("file_id"),
  reason: varchar("reason", { length: 40 }).notNull(),
  cleanupAttempts: integer("cleanup_attempts").default(1).notNull(),
  cleanupError: text("cleanup_error"),
  // Durable cleanup lease. `FOR UPDATE SKIP LOCKED` holds only for the claim transaction, which must commit before
  // storage I/O begins, so the row would otherwise be immediately re-eligible while a worker is still deleting it.
  // The token identifies the worker holding the row and is required to finalize; the expiry is what lets an
  // abandoned claim recover itself with no reaper and no manual intervention. Both are null when unclaimed.
  cleanupClaimToken: varchar("cleanup_claim_token"),
  cleanupClaimedUntil: timestamp("cleanup_claimed_until", { withTimezone: true }),
  // Durable evidence that the CURRENT claim entered `removePrivateObject`. Cleared on every fresh claim and
  // stamped immediately before the delete is attempted, so a lease that expires without settling can be told apart
  // by whoever reclaims it: null means no storage work was ever begun and no attempt may be charged for it.
  cleanupDeleteAttemptedAt: timestamp("cleanup_delete_attempted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
}, (t) => ({
  providerCheck: check("catering_booking_storage_orphans_provider_check", sql`${t.storageProvider} IN ('r2', 'local')`),
  attemptsCheck: check("catering_booking_storage_orphans_attempts_check", sql`${t.cleanupAttempts} >= 0`),
}));

/**
 * Phase 2J: the booking's run-of-show.
 *
 * Ordering is PERSISTED (`sort_order`), never inferred from a client array at read time, and every mutation carries
 * the row's `updated_at` as an optimistic-concurrency precondition -- so two tabs reordering at once refuse rather
 * than silently interleaving. `visibility` is the only thing that decides whether a customer may see an item, and it
 * is applied as a SQL filter, so a provider-private item never reaches a customer's list, count, activity feed or
 * readiness summary.
 */
export const cateringBookingExecutionTimeline = pgTable("catering_booking_execution_timeline", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  title: varchar("title", { length: 160 }).notNull(),
  description: text("description"),
  category: varchar("category", { length: 32 }).default("custom").notNull(),
  /** Event-local wall clock, exactly as Phase 2H stores arrival and service times. Never a device timezone. */
  scheduledTime: varchar("scheduled_time", { length: 5 }),
  endTime: varchar("end_time", { length: 5 }),
  visibility: varchar("visibility", { length: 20 }).default("provider_private").notNull(),
  sortOrder: integer("sort_order").notNull(),
  isBlocker: boolean("is_blocker").default(false).notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  completedBy: varchar("completed_by").references(() => users.id, { onDelete: "restrict" }),
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "restrict" }).notNull(),
  /** Creation retry token, unique per (booking, creator) when present, so a retried create adds no second item. */
  clientRequestId: uuid("client_request_id"),
  /**
   * When the CURRENT customer-visible era began, and null while the record is provider-private.
   *
   * A customer must learn nothing about the time a record spent hidden. Without this, an item created privately at
   * 09:00, completed privately at 09:30 and shared at 11:00 handed the customer a `created_at` of 09:00 and a
   * `completed_at` of 09:30 -- two hours of activity they were never entitled to see, made obvious by the shared
   * activity row arriving at 11:00. The customer projection reads THIS instead of `created_at`, and suppresses a
   * completion that predates it.
   *
   * It is reset on every private -> shared transition rather than latched on the first one, so a record that goes
   * shared, private, then shared again cannot be used to read the hidden interval: any completion or change made
   * during that interval predates the new stamp and is therefore not exposed.
   */
  sharedAt: timestamp("shared_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  bookingSortIdx: index("catering_execution_timeline_booking_sort_idx").on(t.bookingId, t.sortOrder, t.id),
  bookingItemUnique: uniqueIndex("catering_execution_timeline_booking_id_uidx").on(t.bookingId, t.id),
  requestUnique: uniqueIndex("catering_execution_timeline_request_uidx").on(t.bookingId, t.createdBy, t.clientRequestId).where(sql`${t.clientRequestId} IS NOT NULL`),
  categoryCheck: check("catering_execution_timeline_category_check", sql`${t.category} IN ('arrival', 'load_in', 'setup', 'food_prep', 'guest_arrival', 'service', 'cake_or_special_moment', 'cleanup', 'breakdown', 'load_out', 'custom')`),
  visibilityCheck: check("catering_execution_timeline_visibility_check", sql`${t.visibility} IN ('shared', 'provider_private')`),
  sortOrderCheck: check("catering_execution_timeline_sort_order_check", sql`${t.sortOrder} >= 0`),
  scheduledTimeCheck: check("catering_execution_timeline_scheduled_time_check", sql`${t.scheduledTime} IS NULL OR ${t.scheduledTime} ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'`),
  endTimeCheck: check("catering_execution_timeline_end_time_check", sql`${t.endTime} IS NULL OR ${t.endTime} ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'`),
  timeRangeCheck: check("catering_execution_timeline_time_range_check", sql`${t.scheduledTime} IS NULL OR ${t.endTime} IS NULL OR ${t.endTime} >= ${t.scheduledTime}`),
  completedByCheck: check("catering_execution_timeline_completed_by_check", sql`(${t.completedAt} IS NULL AND ${t.completedBy} IS NULL) OR (${t.completedAt} IS NOT NULL AND ${t.completedBy} IS NOT NULL)`),
  sharedEraCheck: check("catering_execution_timeline_shared_era_check", sql`(${t.visibility} = 'shared' AND ${t.sharedAt} IS NOT NULL) OR (${t.visibility} <> 'shared' AND ${t.sharedAt} IS NULL)`),
}));

/**
 * Phase 2J: booking-scoped crew assignments.
 *
 * There is deliberately NO visibility column. These rows are never customer-visible under any value, so a column
 * would imply a setting that could disclose them; the customer serializer has no representation for them at all and
 * the customer's execution payload carries no `staff` key. `worker_name` is a LABEL: it is not a foreign key to
 * `users`, it creates no profile, and it links to no ChefSire account.
 */
export const cateringBookingStaffAssignments = pgTable("catering_booking_staff_assignments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  workerName: varchar("worker_name", { length: 120 }).notNull(),
  role: varchar("role", { length: 24 }).notNull(),
  /** Required exactly when `role` is 'custom', and forbidden otherwise -- so the allowlist cannot be bypassed. */
  customRole: varchar("custom_role", { length: 60 }),
  contactNote: varchar("contact_note", { length: 200 }),
  arrivalTime: varchar("arrival_time", { length: 5 }),
  departureTime: varchar("departure_time", { length: 5 }),
  responsibilityNote: text("responsibility_note"),
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "restrict" }).notNull(),
  clientRequestId: uuid("client_request_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  bookingIdx: index("catering_execution_staff_booking_idx").on(t.bookingId, t.createdAt, t.id),
  bookingStaffUnique: uniqueIndex("catering_execution_staff_booking_id_uidx").on(t.bookingId, t.id),
  requestUnique: uniqueIndex("catering_execution_staff_request_uidx").on(t.bookingId, t.createdBy, t.clientRequestId).where(sql`${t.clientRequestId} IS NOT NULL`),
  roleCheck: check("catering_execution_staff_role_check", sql`${t.role} IN ('lead', 'chef', 'prep', 'server', 'bartender', 'runner', 'setup', 'breakdown', 'driver', 'coordinator', 'custom')`),
  customRoleCheck: check("catering_execution_staff_custom_role_check", sql`(${t.role} = 'custom' AND ${t.customRole} IS NOT NULL) OR (${t.role} <> 'custom' AND ${t.customRole} IS NULL)`),
  arrivalTimeCheck: check("catering_execution_staff_arrival_time_check", sql`${t.arrivalTime} IS NULL OR ${t.arrivalTime} ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'`),
  departureTimeCheck: check("catering_execution_staff_departure_time_check", sql`${t.departureTime} IS NULL OR ${t.departureTime} ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'`),
  timeRangeCheck: check("catering_execution_staff_time_range_check", sql`${t.arrivalTime} IS NULL OR ${t.departureTime} IS NULL OR ${t.departureTime} >= ${t.arrivalTime}`),
}));

/**
 * Phase 2J: equipment and rentals for one booking.
 *
 * `status` is an OPERATIONAL status and shares no vocabulary with the booking lifecycle: a cancelled rental says
 * nothing about the booking, and neither does a returned chafer. Quantity is bounded in the database rather than
 * trusted from a type, and visibility works exactly as it does on the run-of-show.
 */
export const cateringBookingEquipment = pgTable("catering_booking_equipment", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  quantity: integer("quantity").default(1).notNull(),
  sourceType: varchar("source_type", { length: 24 }).notNull(),
  sourceName: varchar("source_name", { length: 160 }),
  /** A rental can be collected the day before and returned the day after, so a real date accompanies the clock. */
  pickupDate: date("pickup_date", { mode: "string" }),
  pickupTime: varchar("pickup_time", { length: 5 }),
  returnDate: date("return_date", { mode: "string" }),
  returnTime: varchar("return_time", { length: 5 }),
  status: varchar("status", { length: 16 }).default("planned").notNull(),
  isBlocker: boolean("is_blocker").default(false).notNull(),
  notes: text("notes"),
  visibility: varchar("visibility", { length: 20 }).default("provider_private").notNull(),
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "restrict" }).notNull(),
  clientRequestId: uuid("client_request_id"),
  /** The same customer-visible-era stamp the run-of-show carries, for the same reason and with the same rules. */
  sharedAt: timestamp("shared_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  bookingIdx: index("catering_execution_equipment_booking_idx").on(t.bookingId, t.createdAt, t.id),
  bookingEquipmentUnique: uniqueIndex("catering_execution_equipment_booking_id_uidx").on(t.bookingId, t.id),
  requestUnique: uniqueIndex("catering_execution_equipment_request_uidx").on(t.bookingId, t.createdBy, t.clientRequestId).where(sql`${t.clientRequestId} IS NOT NULL`),
  // A customer's list is ordered by when each item entered THEIR view, so this index carries `sharedAt`: ordering a
  // filtered list by `created_at` would let two shared items' relative private ages be read off the order.
  visibleIdx: index("catering_execution_equipment_visible_idx").on(t.bookingId, t.visibility, t.sharedAt, t.id),
  statusCheck: check("catering_execution_equipment_status_check", sql`${t.status} IN ('planned', 'confirmed', 'received', 'in_use', 'returned', 'cancelled')`),
  sourceCheck: check("catering_execution_equipment_source_check", sql`${t.sourceType} IN ('provider_owned', 'rental', 'venue_supplied', 'customer_supplied')`),
  visibilityCheck: check("catering_execution_equipment_visibility_check", sql`${t.visibility} IN ('shared', 'provider_private')`),
  quantityCheck: check("catering_execution_equipment_quantity_check", sql`${t.quantity} >= 1 AND ${t.quantity} <= 9999`),
  pickupTimeCheck: check("catering_execution_equipment_pickup_time_check", sql`${t.pickupTime} IS NULL OR ${t.pickupTime} ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'`),
  returnTimeCheck: check("catering_execution_equipment_return_time_check", sql`${t.returnTime} IS NULL OR ${t.returnTime} ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'`),
  sharedEraCheck: check("catering_execution_equipment_shared_era_check", sql`(${t.visibility} = 'shared' AND ${t.sharedAt} IS NOT NULL) OR (${t.visibility} <> 'shared' AND ${t.sharedAt} IS NULL)`),
  // A rental's two endpoints are a date PLUS a clock, so the chronology spans both columns on each side. The same
  // rule as `cateringEquipmentScheduleIsOrdered`: an incomplete schedule is allowed, equality is allowed, and only
  // a return that genuinely precedes its pickup is refused.
  scheduleCheck: check("catering_execution_equipment_schedule_check", sql`${t.pickupDate} IS NULL OR ${t.returnDate} IS NULL OR ${t.returnDate} > ${t.pickupDate} OR (${t.returnDate} = ${t.pickupDate} AND (${t.pickupTime} IS NULL OR ${t.returnTime} IS NULL OR ${t.returnTime} >= ${t.pickupTime}))`),
}));

/**
 * Phase 2J: operational access instructions for the event location Phase 2H already records.
 *
 * There is no address, city, state, postal code or event date column here on purpose. Those stay authoritative on
 * `catering_bookings` and `catering_booking_details`; this table holds INSTRUCTIONS about reaching and working in
 * that already-recorded place, so there is no second source of truth to drift. One row per booking, keyed by the
 * booking itself, with a single provider-private column the customer serializer never emits.
 */
export const cateringBookingAccessDetails = pgTable("catering_booking_access_details", {
  bookingId: varchar("booking_id").primaryKey().references(() => cateringBookings.id, { onDelete: "restrict" }),
  loadInEntrance: varchar("load_in_entrance", { length: 240 }),
  loadingDockNotes: text("loading_dock_notes"),
  elevatorNotes: text("elevator_notes"),
  kitchenAccessNotes: text("kitchen_access_notes"),
  parkingInstructions: text("parking_instructions"),
  securityCheckInNotes: text("security_check_in_notes"),
  accessWindowStart: varchar("access_window_start", { length: 5 }),
  accessWindowEnd: varchar("access_window_end", { length: 5 }),
  venueContactName: varchar("venue_contact_name", { length: 120 }),
  venueContactPhone: varchar("venue_contact_phone", { length: 40 }),
  /** Provenance of the venue contact, so customer-supplied details are never re-attributed to the provider. */
  venueContactSource: varchar("venue_contact_source", { length: 16 }),
  powerWaterNotes: text("power_water_notes"),
  trashRemovalNotes: text("trash_removal_notes"),
  specialRestrictions: text("special_restrictions"),
  providerPrivateNotes: text("provider_private_notes"),
  accessConfirmed: boolean("access_confirmed").default(false).notNull(),
  updatedBy: varchar("updated_by").references(() => users.id, { onDelete: "restrict" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  contactSourceCheck: check("catering_execution_access_contact_source_check", sql`${t.venueContactSource} IS NULL OR ${t.venueContactSource} IN ('provider', 'customer')`),
  windowStartCheck: check("catering_execution_access_window_start_check", sql`${t.accessWindowStart} IS NULL OR ${t.accessWindowStart} ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'`),
  windowEndCheck: check("catering_execution_access_window_end_check", sql`${t.accessWindowEnd} IS NULL OR ${t.accessWindowEnd} ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'`),
  windowRangeCheck: check("catering_execution_access_window_range_check", sql`${t.accessWindowStart} IS NULL OR ${t.accessWindowEnd} IS NULL OR ${t.accessWindowEnd} >= ${t.accessWindowStart}`),
}));

/**
 * Phase 2J: event-day milestones, provider-only.
 *
 * The primary key is (booking, milestone key), so a milestone is STATE rather than an event stream: asking to
 * complete the same key twice leaves one row in one state, which is what makes a retry from a phone harmless with
 * no idempotency token at all. Completing every one of them still does not complete the BOOKING -- the Phase 2G
 * provider completion action remains the only mechanism for that.
 */
export const cateringBookingExecutionMilestones = pgTable("catering_booking_execution_milestones", {
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  milestoneKey: varchar("milestone_key", { length: 32 }).notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  completedBy: varchar("completed_by").references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  pk: primaryKey({ name: "catering_booking_execution_milestones_pkey", columns: [t.bookingId, t.milestoneKey] }),
  keyCheck: check("catering_execution_milestone_key_check", sql`${t.milestoneKey} IN ('crew_confirmed', 'equipment_loaded', 'departed_for_venue', 'arrived', 'load_in_complete', 'setup_complete', 'food_ready', 'service_started', 'service_complete', 'cleanup_complete', 'load_out_complete')`),
  completedByCheck: check("catering_execution_milestone_completed_by_check", sql`(${t.completedAt} IS NULL AND ${t.completedBy} IS NULL) OR (${t.completedAt} IS NOT NULL AND ${t.completedBy} IS NOT NULL)`),
}));

/**
 * Phase 2J: the durable record that one create retry token has already been spent.
 *
 * The created ROW cannot be the idempotency record, because these rows are deletable. Create a run-of-show item
 * with token T, lose the response, watch the item arrive by polling, delete it deliberately, and then let the
 * original request retry: a lookup over the live rows finds nothing, T looks unused, and the item the provider
 * just removed is resurrected -- with a second activity row and a second notification behind it. The same path
 * exists for crew and for equipment.
 *
 * So consumption is recorded HERE instead, in a table nothing deletes. `resource_id` names what the first attempt
 * created and is deliberately NOT a foreign key: an FK would either cascade this tombstone away with the row or
 * refuse the delete, and both defeat the purpose. A retry is therefore answered in one of exactly two ways -- with
 * the record, if it still exists, or with "already consumed, and it is gone" -- and never by creating anything.
 *
 * The primary key IS the scope: one booking, one creator, one resource type, one token. Types are namespaced, so a
 * client that reuses a token across two collections gets two independent creates rather than one collision.
 */
export const cateringBookingExecutionCreateRequests = pgTable("catering_booking_execution_create_requests", {
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "restrict" }).notNull(),
  resourceType: varchar("resource_type", { length: 16 }).notNull(),
  clientRequestId: uuid("client_request_id").notNull(),
  /** The record the accepted attempt created. Not an FK on purpose -- it must outlive that record. */
  resourceId: varchar("resource_id").notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  pk: primaryKey({ name: "catering_booking_execution_create_requests_pkey", columns: [t.bookingId, t.createdBy, t.resourceType, t.clientRequestId] }),
  resourceTypeCheck: check("catering_execution_create_request_type_check", sql`${t.resourceType} IN ('timeline', 'staff', 'equipment')`),
}));

/**
 * Phase 2K: the post-event closeout record for one booking.
 *
 * One row per booking, keyed by the booking itself, holding the operational wrap-up that happens AFTER the Phase 2G
 * completion action. Nothing here is a booking status and nothing here can move one: `closed_out_at` records that
 * the provider finished the operational work, while the booking stays `completed` exactly as it was.
 *
 * `provider_notes` is the provider's private post-event record, and is deliberately NOT an overload of the Phase 2J
 * access record's `provider_private_notes`. That column is about getting into and working in a venue before an
 * event; this one is about what happened at an event that is over. Sharing one column would give two unrelated
 * pieces of writing one concurrency version and one audit trail.
 *
 * Reopening is audited rather than merely toggled: the count, the instant and the actor are all persisted, so a
 * booking that was closed out, reopened and closed out again says so.
 */
export const cateringBookingCloseout = pgTable("catering_booking_closeout", {
  bookingId: varchar("booking_id").primaryKey().references(() => cateringBookings.id, { onDelete: "restrict" }),
  providerNotes: text("provider_notes"),
  closedOutAt: timestamp("closed_out_at", { withTimezone: true }),
  /** Persisted for audit and never serialized to any actor: internal attribution stays internal. */
  closedOutBy: varchar("closed_out_by").references(() => users.id, { onDelete: "restrict" }),
  reopenCount: integer("reopen_count").default(0).notNull(),
  lastReopenedAt: timestamp("last_reopened_at", { withTimezone: true }),
  lastReopenedBy: varchar("last_reopened_by").references(() => users.id, { onDelete: "restrict" }),
  updatedBy: varchar("updated_by").references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  // A closed-out booking always records who closed it, and an open one never carries a closer.
  closedByCheck: check("catering_closeout_closed_by_check", sql`(${t.closedOutAt} IS NULL AND ${t.closedOutBy} IS NULL) OR (${t.closedOutAt} IS NOT NULL AND ${t.closedOutBy} IS NOT NULL)`),
  reopenCountCheck: check("catering_closeout_reopen_count_check", sql`${t.reopenCount} >= 0`),
  // The reopen audit is all-or-nothing, and a non-zero count must carry it: a booking cannot claim to have been
  // reopened without recording when and by whom.
  reopenAuditCheck: check("catering_closeout_reopen_audit_check", sql`(${t.reopenCount} = 0 AND ${t.lastReopenedAt} IS NULL AND ${t.lastReopenedBy} IS NULL) OR (${t.reopenCount} > 0 AND ${t.lastReopenedAt} IS NOT NULL AND ${t.lastReopenedBy} IS NOT NULL)`),
}));

/**
 * Phase 2K: the post-event closeout checklist, provider-private in its entirety.
 *
 * The primary key is (booking, item key), so an item is STATE rather than an event stream: asking for the same
 * state twice leaves one row in one state, which is what makes a retry from a phone on a venue car park harmless
 * with no idempotency token at all -- exactly as the Phase 2J milestone table works, and for the same reason.
 *
 * There is deliberately NO visibility column. These rows are never customer-visible under any value, so a column
 * would imply a setting that could disclose them; a customer's closeout payload carries no `checklist` key at all.
 *
 * `incident_follow_up_resolved` is one of these keys rather than a model of its own: `not_applicable` means nothing
 * happened, `pending` means something did and is unresolved, `completed` means it was dealt with. It is operational
 * tracking only -- no liability determination, insurance claim, customer debt, damage charge, fee or refund, none
 * of which ChefSire has an authoritative system for.
 */
export const cateringBookingCloseoutItems = pgTable("catering_booking_closeout_items", {
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  itemKey: varchar("item_key", { length: 40 }).notNull(),
  state: varchar("state", { length: 16 }).default("pending").notNull(),
  /** Provider-private in every channel: never serialized to a customer, never in activity or a notification. */
  providerNote: text("provider_note"),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  /** Persisted for audit and never serialized: internal attribution is not exposed, to either participant. */
  resolvedBy: varchar("resolved_by").references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  pk: primaryKey({ name: "catering_booking_closeout_items_pkey", columns: [t.bookingId, t.itemKey] }),
  keyCheck: check("catering_closeout_item_key_check", sql`${t.itemKey} IN ('equipment_return_confirmed', 'final_documents_delivered', 'customer_follow_up_completed', 'internal_event_notes_completed', 'review_request_handled', 'incident_follow_up_resolved', 'final_admin_review_completed')`),
  stateCheck: check("catering_closeout_item_state_check", sql`${t.state} IN ('pending', 'completed', 'not_applicable')`),
  // A resolved item always records when and by whom; a pending one never carries either. This is the invariant the
  // serializer's `resolvedAt` depends on, so no write path can leave a row it would misreport.
  resolvedCheck: check("catering_closeout_item_resolved_check", sql`(${t.state} = 'pending' AND ${t.resolvedAt} IS NULL AND ${t.resolvedBy} IS NULL) OR (${t.state} <> 'pending' AND ${t.resolvedAt} IS NOT NULL AND ${t.resolvedBy} IS NOT NULL)`),
}));

/* ------------------------------------------------------------------------------------------------------------- *
 * Phase 2L -- billing, deposits and payments
 * ------------------------------------------------------------------------------------------------------------- */

/**
 * The provider's deposit terms for one booking. One row, created lazily when they first configure any.
 *
 * Terms are PLANNING, not an ask: nothing here is customer-visible and nothing here writes activity. What the
 * customer sees is the invoice that gets issued from them, at an amount this row and the booking's own agreed
 * price decide between them on the server.
 */
export const cateringBookingBilling = pgTable("catering_booking_billing", {
  bookingId: varchar("booking_id").primaryKey().references(() => cateringBookings.id, { onDelete: "restrict" }),
  depositMode: varchar("deposit_mode", { length: 16 }).default("none").notNull(),
  /** Cents. Integer minor units everywhere in Phase 2L -- see `shared/catering-booking-billing.ts`. */
  depositAmountCents: bigint("deposit_amount_cents", { mode: "number" }),
  /** Basis points, so half a percent is exact and no fraction is ever persisted. */
  depositPercentBp: integer("deposit_percent_bp"),
  /** Date-only, in the booking's own calendar, exactly as `event_date` is. A due date is a day, not an instant. */
  depositDueOn: date("deposit_due_on", { mode: "string" }),
  /** Persisted for audit and never serialized to either actor. */
  termsUpdatedBy: varchar("terms_updated_by").references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  /** The optimistic-concurrency version a terms write states its precondition against. */
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  modeCheck: check("catering_billing_mode_check", sql`${t.depositMode} IN ('none', 'fixed', 'percentage')`),
  // A mode and its figure travel together, so no combination of columns can express a contradictory deposit.
  pairingCheck: check("catering_billing_terms_pairing_check", sql`(${t.depositMode} = 'none' AND ${t.depositAmountCents} IS NULL AND ${t.depositPercentBp} IS NULL) OR (${t.depositMode} = 'fixed' AND ${t.depositAmountCents} IS NOT NULL AND ${t.depositPercentBp} IS NULL) OR (${t.depositMode} = 'percentage' AND ${t.depositPercentBp} IS NOT NULL AND ${t.depositAmountCents} IS NULL)`),
  amountCheck: check("catering_billing_amount_check", sql`${t.depositAmountCents} IS NULL OR (${t.depositAmountCents} >= 0 AND ${t.depositAmountCents} <= 9999999999)`),
  percentCheck: check("catering_billing_percent_check", sql`${t.depositPercentBp} IS NULL OR (${t.depositPercentBp} > 0 AND ${t.depositPercentBp} <= 10000)`),
}));

/**
 * What the customer has actually been asked for.
 *
 * `status` is PERSISTED state only -- draft, issued, void. Paid, part-paid and overdue are deliberately absent:
 * each is a function of the payment ledger and the current date, and a stored copy of any of them could end up
 * disagreeing with the payments themselves. They are derived in `shared/catering-booking-billing.ts`.
 */
export const cateringBookingInvoices = pgTable("catering_booking_invoices", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  /** A per-booking sequence allocated under the booking's advisory lock. Stable reference, deterministic order. */
  invoiceNumber: integer("invoice_number").notNull(),
  invoiceKind: varchar("invoice_kind", { length: 16 }).notNull(),
  amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  status: varchar("status", { length: 16 }).default("draft").notNull(),
  dueOn: date("due_on", { mode: "string" }),
  issuedAt: timestamp("issued_at", { withTimezone: true }),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  voidReason: varchar("void_reason", { length: 200 }),
  /** Persisted for audit and never serialized to either actor. */
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "restrict" }),
  voidedBy: varchar("voided_by").references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  numberUnique: uniqueIndex("catering_invoices_number_uidx").on(t.bookingId, t.invoiceNumber),
  // At most ONE live invoice of each kind per booking. This is what makes a double-issue impossible under a
  // double-click, a retry or two tabs: the second insert violates the index inside the transaction.
  liveKindUnique: uniqueIndex("catering_invoices_live_kind_uidx").on(t.bookingId, t.invoiceKind).where(sql`${t.status} <> 'void' AND ${t.invoiceKind} <> 'adjustment'`),
  dueIdx: index("catering_invoices_due_idx").on(t.bookingId, t.status, t.dueOn),
  kindCheck: check("catering_invoice_kind_check", sql`${t.invoiceKind} IN ('deposit', 'balance', 'adjustment')`),
  statusCheck: check("catering_invoice_status_check", sql`${t.status} IN ('draft', 'issued', 'void')`),
  amountCheck: check("catering_invoice_amount_check", sql`${t.amountCents} > 0 AND ${t.amountCents} <= 9999999999`),
  currencyCheck: check("catering_invoice_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  numberCheck: check("catering_invoice_number_check", sql`${t.invoiceNumber} > 0`),
  issuedCheck: check("catering_invoice_issued_check", sql`(${t.status} = 'draft' AND ${t.issuedAt} IS NULL) OR (${t.status} <> 'draft' AND ${t.issuedAt} IS NOT NULL)`),
  voidCheck: check("catering_invoice_void_check", sql`(${t.status} = 'void' AND ${t.voidedAt} IS NOT NULL AND ${t.voidedBy} IS NOT NULL) OR (${t.status} <> 'void' AND ${t.voidedAt} IS NULL AND ${t.voidedBy} IS NULL)`),
}));

/**
 * The payment ledger: every credit against every invoice, including the ones that were taken back.
 *
 * A row here is a caterer's RECORD of money they received directly -- ChefSire processes no catering payment and
 * this phase moves none. `processor` and `processorPaymentId` are the seam for a later phase and are null in every
 * row this one writes; the unique index on them is what will stop a verified webhook crediting a charge twice.
 */
export const cateringBookingPayments = pgTable("catering_booking_payments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  invoiceId: varchar("invoice_id").references(() => cateringBookingInvoices.id, { onDelete: "restrict" }).notNull(),
  amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  paymentMethod: varchar("payment_method", { length: 24 }).notNull(),
  paymentSource: varchar("payment_source", { length: 24 }).default("provider_recorded").notNull(),
  status: varchar("status", { length: 16 }).default("recorded").notNull(),
  receivedOn: date("received_on", { mode: "string" }).notNull(),
  /** The caterer's own bookkeeping note. PROVIDER ONLY -- never serialized to a customer. */
  reference: varchar("reference", { length: 64 }),
  recordedBy: varchar("recorded_by").references(() => users.id, { onDelete: "restrict" }),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  voidedBy: varchar("voided_by").references(() => users.id, { onDelete: "restrict" }),
  voidReason: varchar("void_reason", { length: 200 }),
  /** The client's key for ONE attempt, unique per booking: a replay resolves to the first attempt's payment. */
  idempotencyKey: varchar("idempotency_key", { length: 64 }),
  processor: varchar("processor", { length: 24 }),
  // 255, not 128: Square payment ids run to 192 characters (see CATERING_LEDGER_PROCESSOR_PAYMENT_ID_COLUMN_LENGTH). Kept in step with the SQL migration.
  processorPaymentId: varchar("processor_payment_id", { length: 255 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  idempotencyUnique: uniqueIndex("catering_payments_idempotency_uidx").on(t.bookingId, t.idempotencyKey).where(sql`${t.idempotencyKey} IS NOT NULL`),
  // One processor charge is credited exactly once, however many times its webhook is delivered.
  processorUnique: uniqueIndex("catering_payments_processor_uidx").on(t.processor, t.processorPaymentId).where(sql`${t.processorPaymentId} IS NOT NULL`),
  invoiceIdx: index("catering_payments_invoice_idx").on(t.invoiceId, t.status),
  bookingIdx: index("catering_payments_booking_idx").on(t.bookingId, t.receivedOn, t.id),
  methodCheck: check("catering_payment_method_check", sql`${t.paymentMethod} IN ('cash', 'bank_transfer', 'card_in_person', 'cheque', 'other', 'card_online')`),
  // Phase 2Q: a Square-confirmed payment is the only 'card_online' payment, and a processor id can only be Square's.
  onlineMethodCheck: check("catering_payment_online_method_check", sql`(${t.paymentMethod} = 'card_online') = (${t.paymentSource} = 'processor')`),
  processorCheck: check("catering_payment_processor_check", sql`${t.processor} IS NULL OR ${t.processor} = 'square'`),
  sourceCheck: check("catering_payment_source_check", sql`${t.paymentSource} IN ('provider_recorded', 'processor')`),
  statusCheck: check("catering_payment_status_check", sql`${t.status} IN ('recorded', 'voided')`),
  amountCheck: check("catering_payment_amount_check", sql`${t.amountCents} > 0 AND ${t.amountCents} <= 9999999999`),
  currencyCheck: check("catering_payment_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  voidCheck: check("catering_payment_void_check", sql`(${t.status} = 'voided' AND ${t.voidedAt} IS NOT NULL AND ${t.voidedBy} IS NOT NULL) OR (${t.status} <> 'voided' AND ${t.voidedAt} IS NULL AND ${t.voidedBy} IS NULL)`),
  // A provider-recorded payment always names who recorded it and carries no processor identity; a processor
  // payment is the exact opposite. Neither can be forged into the other's shape.
  provenanceCheck: check("catering_payment_provenance_check", sql`(${t.paymentSource} = 'provider_recorded' AND ${t.recordedBy} IS NOT NULL AND ${t.processor} IS NULL AND ${t.processorPaymentId} IS NULL) OR (${t.paymentSource} = 'processor' AND ${t.processor} IS NOT NULL AND ${t.processorPaymentId} IS NOT NULL)`),
}));

/**
 * Phase 2P: the post-confirmation adjustment ledger -- additional charges, credits and external refund RECORDS.
 *
 * Append-only: the migration's trigger forbids deleting a row and allows exactly one update, reversing a POSTED
 * provider entry. No processor column exists, because nothing here moves or verifies money. `agreed_price` stays the
 * current agreed price; an `amendment`-sourced row explains a movement it already contains, and the unique amendment
 * index is what stops one amendment ever producing two. Money is integer cents.
 */
export const cateringBookingAdjustments = pgTable("catering_booking_adjustments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bookingId: varchar("booking_id").references(() => cateringBookings.id, { onDelete: "restrict" }).notNull(),
  entryKind: varchar("entry_kind", { length: 16 }).notNull(),
  source: varchar("source", { length: 24 }).default("provider_recorded").notNull(),
  status: varchar("status", { length: 16 }).default("posted").notNull(),
  amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  /** Customer-visible by definition. */
  reason: varchar("reason", { length: 500 }).notNull(),
  /** Refunds only. PROVIDER ONLY and not verified by ChefSire. */
  reference: varchar("reference", { length: 64 }),
  paymentId: varchar("payment_id").references(() => cateringBookingPayments.id, { onDelete: "restrict" }),
  amendmentId: varchar("amendment_id").references(() => cateringBookingAmendments.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 64 }),
  /** Internal attribution, never serialized to either participant. */
  recordedBy: varchar("recorded_by").references(() => users.id, { onDelete: "restrict" }).notNull(),
  reversedAt: timestamp("reversed_at", { withTimezone: true }),
  reversedBy: varchar("reversed_by").references(() => users.id, { onDelete: "restrict" }),
  reversalReason: varchar("reversal_reason", { length: 500 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  idempotencyUnique: uniqueIndex("catering_adjustments_idempotency_uidx").on(t.bookingId, t.idempotencyKey).where(sql`${t.idempotencyKey} IS NOT NULL`),
  amendmentUnique: uniqueIndex("catering_adjustments_amendment_uidx").on(t.amendmentId).where(sql`${t.amendmentId} IS NOT NULL`),
  bookingIdx: index("catering_adjustments_booking_idx").on(t.bookingId, t.createdAt, t.id),
  paymentIdx: index("catering_adjustments_payment_idx").on(t.paymentId).where(sql`${t.paymentId} IS NOT NULL`),
  kindCheck: check("catering_adjustment_kind_check", sql`${t.entryKind} IN ('charge', 'credit', 'refund')`),
  sourceCheck: check("catering_adjustment_source_check", sql`${t.source} IN ('provider_recorded', 'amendment')`),
  statusCheck: check("catering_adjustment_status_check", sql`${t.status} IN ('posted', 'reversed')`),
  amountCheck: check("catering_adjustment_amount_check", sql`${t.amountCents} > 0 AND ${t.amountCents} <= 9999999999`),
  currencyCheck: check("catering_adjustment_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  reasonCheck: check("catering_adjustment_reason_check", sql`length(btrim(${t.reason})) > 0`),
  provenanceCheck: check("catering_adjustment_provenance_check", sql`(${t.source} = 'provider_recorded' AND ${t.amendmentId} IS NULL AND ${t.idempotencyKey} IS NOT NULL) OR (${t.source} = 'amendment' AND ${t.amendmentId} IS NOT NULL AND ${t.idempotencyKey} IS NULL AND ${t.entryKind} IN ('charge', 'credit') AND ${t.paymentId} IS NULL AND ${t.reference} IS NULL)`),
  refundColumnsCheck: check("catering_adjustment_refund_columns_check", sql`(${t.paymentId} IS NULL AND ${t.reference} IS NULL) OR ${t.entryKind} = 'refund'`),
  reversalCheck: check("catering_adjustment_reversal_check", sql`(${t.status} = 'posted' AND ${t.reversedAt} IS NULL AND ${t.reversedBy} IS NULL AND ${t.reversalReason} IS NULL) OR (${t.status} = 'reversed' AND ${t.source} = 'provider_recorded' AND ${t.reversedAt} IS NOT NULL AND ${t.reversedBy} IS NOT NULL AND ${t.reversalReason} IS NOT NULL AND length(btrim(${t.reversalReason})) > 0)`),
}));

export const cateringReviews = pgTable("catering_reviews", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  providerId: varchar("provider_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  reviewerId: varchar("reviewer_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  inquiryId: varchar("inquiry_id").references(() => cateringInquiries.id, { onDelete: "set null" }),
  rating: integer("rating").notNull(),
  title: varchar("title", { length: 120 }),
  body: text("body").notNull(),
  verifiedEvent: boolean("verified_event").default(false).notNull(),
  providerResponse: text("provider_response"),
  respondedAt: timestamp("responded_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  ratingCheck: check("catering_reviews_rating_check", sql`${t.rating} BETWEEN 1 AND 5`),
  providerDateIdx: index("catering_reviews_provider_date_idx").on(t.providerId, t.createdAt),
  providerRatingIdx: index("catering_reviews_provider_rating_idx").on(t.providerId, t.rating),
  reviewerProviderUnique: uniqueIndex("catering_reviews_reviewer_provider_uidx").on(t.reviewerId, t.providerId),
  inquiryUnique: uniqueIndex("catering_reviews_inquiry_uidx").on(t.inquiryId),
}));

export const cateringPortfolioItems = pgTable(
  "catering_portfolio_items",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    providerId: varchar("provider_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
    image: text("image").notNull(),
    title: varchar("title", { length: 120 }).notNull(),
    description: text("description"),
    category: varchar("category", { length: 40 }).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
  },
  (table) => ({
    providerOrderIdx: index("catering_portfolio_provider_order_idx").on(table.providerId, table.sortOrder, table.createdAt),
  }),
);
