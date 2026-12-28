import { sql, type SQLWrapper } from "drizzle-orm";
import { pgTable, text, varchar, integer, bigint, boolean, timestamp, date, bigserial, jsonb, decimal, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { users } from "./users-auth";
import { orders, products } from "./commerce-billing";
import type { StoreLayoutConfigV2 } from "../../store/storeLayout";

type StoreThemeConfig =
  | string
  | {
      preset?: string;
      primaryColor?: string;
      secondaryColor?: string;
      accentColor?: string;
      backgroundColor?: string;
    };


type StoreLayoutConfig = StoreLayoutConfigV2;
/**
 * Non-secret facts only. OAuth tokens live in the typed `encrypted_*` columns, sealed by server/lib/secret-box.ts.
 * `accessToken` / `refreshToken` / `tokenExpiresAt` exist solely to describe PLAINTEXT rows written before Phase 2Q
 * Gate 0; the credential conversion removes them and a CHECK constraint forbids writing them again.
 */
type PaymentMethodAccountDetails = {
  merchantId?: string;
  locationId?: string;
  /** @deprecated legacy plaintext, removed by the credential conversion. */
  accessToken?: string;
  /** @deprecated legacy plaintext, removed by the credential conversion. */
  refreshToken?: string;
  /** @deprecated legacy, superseded by token_expires_at. */
  tokenExpiresAt?: string;
};

/* ===== STORES TABLE ===== */
export const stores = pgTable(
  "stores",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: varchar("user_id")
      .references(() => users.id)
      .notNull()
      .unique(),
    handle: text("handle").notNull().unique(),
    name: text("name").notNull(),
    bio: text("bio"),
    theme: jsonb("theme").$type<StoreThemeConfig>().default(sql`'{}'::jsonb`),
    layout: jsonb("layout").$type<StoreLayoutConfig>(),
    published: boolean("published").default(false),
    viewCount: integer("view_count").default(0),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (t) => ({
    handleIdx: index("stores_handle_idx").on(t.handle),
    userIdIdx: index("stores_user_id_idx").on(t.userId),
    publishedIdx: index("stores_published_idx").on(t.published),
  })
);

/* ===== PAYMENT METHODS ===== */
export const paymentMethods = pgTable(
  "payment_methods",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
    provider: text("provider").notNull(), // square, stripe, paypal
    providerId: text("provider_id").notNull(), // external account ID from provider
    accountStatus: text("account_status").default("pending"), // pending, active, disabled, rejected
    accountType: text("account_type"), // individual, business
    accountEmail: text("account_email"),
    accountDetails: jsonb("account_details").$type<PaymentMethodAccountDetails>(),
    // Square connection hardening (20261007_square_connection_hardening.sql). `accountStatus` is the connection state:
    // 'active' | 'needs_reauthorization' | 'disconnected' (plus the historical 'pending' | 'disabled' | 'rejected').
    // The sealed tokens are SERVER-ONLY and must never be selected into a response.
    encryptedAccessToken: text("encrypted_access_token"),
    encryptedRefreshToken: text("encrypted_refresh_token"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    lastRefreshedAt: timestamp("last_refreshed_at", { withTimezone: true }),
    // text, not varchar(64): widened by 20261012_square_merchant_id_width.sql so a valid longer Square id never fails a verification write.
    locationId: text("location_id"),
    locationName: text("location_name"),
    locationCurrency: varchar("location_currency", { length: 3 }),
    merchantName: text("merchant_name"),
    grantedScopes: text("granted_scopes").array(),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    // Advanced with every change to the row's credentials (20261008_square_credential_generation.sql); not a secret.
    credentialGeneration: bigint("credential_generation", { mode: "number" }).notNull().default(1),
    // Verification write ordering (20261013): a ticket taken before the provider calls, and the newest ticket applied. Not secrets.
    verificationAttempt: bigint("verification_attempt", { mode: "number" }).notNull().default(0),
    verificationApplied: bigint("verification_applied", { mode: "number" }).notNull().default(0),
    isDefault: boolean("is_default").default(false),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (t) => ({
    userIdx: index("payment_methods_user_idx").on(t.userId),
    providerIdx: index("payment_methods_provider_idx").on(t.provider),
    statusIdx: index("payment_methods_status_idx").on(t.accountStatus),
    // 20261007: lookup by Square merchant for the shared-connection check. Declared so a push does not drop it.
    providerMerchantIdx: index("payment_methods_provider_merchant_idx").on(t.provider, t.providerId),
    // The Square credential invariants (20261007/20261008/20261011). They are declared HERE as well as in the migrations because
    // drizzle-kit push treats this schema as authoritative and DROPS any CHECK it does not declare -- which would silently remove
    // the sealed-pair and dead-connection guarantees. Same expressions as the migrations, so a push proposes nothing for them.
    accountStatusValid: check(
      "payment_methods_account_status_check",
      sql`${t.accountStatus} IS NULL OR ${t.accountStatus} IN ('pending', 'active', 'disabled', 'rejected', 'needs_reauthorization', 'disconnected')`,
    ),
    credentialGenerationPositive: check("payment_methods_credential_generation_check", sql`${t.credentialGeneration} >= 1`),
    squareCredentialPair: check(
      "payment_methods_square_credentials_check",
      sql`(${t.encryptedAccessToken} IS NULL AND ${t.encryptedRefreshToken} IS NULL)
        OR (
          ${t.encryptedAccessToken} IS NOT NULL AND ${t.encryptedRefreshToken} IS NOT NULL
          AND ${t.encryptedAccessToken} LIKE 'sqenc:v1:%' AND ${t.encryptedRefreshToken} LIKE 'sqenc:v1:%'
          AND ${t.tokenExpiresAt} IS NOT NULL
          AND ${t.provider} IS NOT NULL AND ${t.provider} = 'square'
        )`,
    ),
    squareDeadHoldsNoSecret: check(
      "payment_methods_square_dead_holds_no_secret_check",
      sql`${t.accountStatus} IS NULL OR ${t.accountStatus} NOT IN ('needs_reauthorization', 'disconnected')
        OR (
          ${t.encryptedAccessToken} IS NULL AND ${t.encryptedRefreshToken} IS NULL
          AND (${t.accountDetails} IS NULL OR NOT (${t.accountDetails} ?| ARRAY['accessToken', 'refreshToken']))
        )`,
    ),
  })
);

/**
 * Merchant-level Square revocation history (20261010_square_merchant_revocations.sql, key widened by 20261012). Keyed by the Square
 * merchant id, NOT by a payment_methods row, so it survives a row moving between merchants. SECURITY-CRITICAL: it is what stops a
 * credential authorized before a merchant-wide revoke from being trusted again. It MUST stay declared here: drizzle-kit push treats
 * this schema as authoritative and would otherwise create nothing on a fresh database and propose DROPPING it on a migrated one.
 * The append-only trigger (enforce_square_merchant_revocation_history) is database-only and is not touched by a push.
 */
export const squareMerchantRevocations = pgTable("square_merchant_revocations", {
  merchantId: text("merchant_id").primaryKey(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }).notNull(),
  revocationEpoch: bigint("revocation_epoch", { mode: "number" }).notNull().default(1),
  source: varchar("source", { length: 24 }).notNull().default("disconnect"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  epochPositive: check("square_merchant_revocations_epoch_check", sql`${t.revocationEpoch} >= 1`),
  sourceValid: check("square_merchant_revocations_source_check", sql`${t.source} IN ('disconnect')`),
  merchantNotBlank: check("square_merchant_revocations_merchant_check", sql`length(btrim(${t.merchantId})) > 0`),
}));

/**
 * Durable, one-way record that an operator FINALIZED Square plaintext-token enforcement
 * (server/scripts/finalize-square-plaintext-enforcement.ts). The enforcing CHECK (payment_methods_no_plaintext_oauth_token_check)
 * is deliberately NOT declared in this schema: installing it from here would enforce it before old servers are drained. This marker IS
 * declared so drizzle-kit push never drops it; server/scripts/enforce-square-plaintext-finalization.ts (run by push-schema.ts after
 * every push) reads it and re-establishes the CHECK on a finalized database. The row is written only by the finalizer, and a trigger
 * forbids UPDATE/DELETE. An empty table means "not finalized".
 */
export const squarePlaintextEnforcementState = pgTable("square_plaintext_enforcement_state", {
  id: boolean("id").primaryKey().default(true),
  finalizedAt: timestamp("finalized_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  singleton: check("square_plaintext_enforcement_state_singleton_check", sql`${t.id} = true`),
}));

/**
 * One-time, browser-bound, server-side binding for a Square seller OAuth
 * authorization. Only SHA-256 digests of the state nonce and the
 * browser-binding secret are retained server-side; the browser holds the raw
 * nonce (via Square's `state`) and the raw binding secret (via a host-only
 * cookie scoped to the callback path). Exactly one row is kept per user, so
 * table growth is bounded by users rather than by OAuth requests.
 */
export const squareOauthTransactions = pgTable(
  "square_oauth_transactions",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }).notNull().unique(),
    nonceHash: varchar("nonce_hash", { length: 64 }).notNull(),
    browserBindingHash: varchar("browser_binding_hash", { length: 64 }).notNull(),
    claimId: varchar("claim_id", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
  },
  (t) => ({
    nonceIdx: index("square_oauth_transactions_nonce_idx").on(t.nonceHash),
    expiryIdx: index("square_oauth_transactions_expiry_idx").on(t.expiresAt),
  })
);

type PayoutAccountDetailsSnapshot = Pick<PaymentMethodAccountDetails, "merchantId" | "locationId">;

/**
 * Canonical Drizzle-side representation of the staged payout completion invariant.
 * Drizzle 0.39 cannot emit PostgreSQL CHECK constraints as NOT VALID. Attaching
 * this with `check()` would make `db:push` validate preserved legacy rows, unlike
 * the authoritative migration. The supported db:push scripts therefore run the
 * migration immediately after schema sync; keep this predicate aligned with it.
 */
export const payoutCompletedTransferPredicate = (payout: {
  status: SQLWrapper;
  providerPayoutId: SQLWrapper;
  processedAt: SQLWrapper;
  completedAt: SQLWrapper;
}) => sql`
  ${payout.status} <> 'completed' OR (
    ${payout.providerPayoutId} IS NOT NULL
    AND ${payout.providerPayoutId} !~ '^[[:space:]]*$'
    AND left(regexp_replace(${payout.providerPayoutId}, '^[[:space:]]+|[[:space:]]+$', '', 'g'), 10) <> 'sq_payout_'
    AND left(regexp_replace(${payout.providerPayoutId}, '^[[:space:]]+|[[:space:]]+$', '', 'g'), 11) <> 'payout_sim_'
    AND ${payout.processedAt} IS NOT NULL
    AND ${payout.completedAt} IS NOT NULL
  )
`;

/* ===== COMMISSIONS ===== */
export const commissions = pgTable(
  "commissions",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    orderId: varchar("order_id").references(() => orders.id).notNull(),
    sellerId: varchar("seller_id").references(() => users.id).notNull(),
    subscriptionTier: text("subscription_tier").notNull(),
    commissionRate: decimal("commission_rate", { precision: 5, scale: 2 }).notNull(), // percentage
    orderTotal: decimal("order_total", { precision: 10, scale: 2 }).notNull(),
    commissionAmount: decimal("commission_amount", { precision: 10, scale: 2 }).notNull(),
    sellerAmount: decimal("seller_amount", { precision: 10, scale: 2 }).notNull(),
    payoutId: varchar("payout_id").references(() => payouts.id),
    status: text("status").default("pending"), // pending, paid, refunded
    createdAt: timestamp("created_at").defaultNow(),
    paidAt: timestamp("paid_at"),
  },
  (t) => ({
    orderIdx: index("commissions_order_idx").on(t.orderId),
    orderUniqueIdx: uniqueIndex("commissions_order_uidx").on(t.orderId),
    sellerIdx: index("commissions_seller_idx").on(t.sellerId),
    payoutIdx: index("commissions_payout_idx").on(t.payoutId),
    activePayoutClaimIdx: uniqueIndex("commissions_active_payout_order_uidx")
      .on(t.orderId)
      .where(sql`${t.payoutId} IS NOT NULL AND (${t.status} IS NULL OR ${t.status} IN ('pending', 'processing', 'paid'))`),
    statusIdx: index("commissions_status_idx").on(t.status),
  })
);

/* ===== PAYOUTS ===== */
export const payouts = pgTable(
  "payouts",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    sellerId: varchar("seller_id").references(() => users.id).notNull(),
    paymentMethodId: varchar("payment_method_id").references(() => paymentMethods.id),
    amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
    currency: text("currency").default("USD"),
    provider: text("provider").notNull(), // square, stripe, paypal
    providerPayoutId: text("provider_payout_id"), // external payout ID from provider
    status: text("status").default("pending"), // pending, processing, completed, failed, cancelled
    failureReason: text("failure_reason"),
    scheduledFor: timestamp("scheduled_for"),
    processedAt: timestamp("processed_at"),
    completedAt: timestamp("completed_at"),
    metadata: jsonb("metadata").$type<{
      ordersCount?: number;
      dateRange?: { from: string; to: string };
      accountDetails?: PayoutAccountDetailsSnapshot;
    }>(),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => ({
    sellerIdx: index("payouts_seller_idx").on(t.sellerId),
    statusIdx: index("payouts_status_idx").on(t.status),
    scheduledIdx: index("payouts_scheduled_idx").on(t.scheduledFor),
    providerPayoutIdx: index("payouts_provider_payout_idx").on(t.providerPayoutId),
  })
);

/* ===== PAYOUT SCHEDULES ===== */
export const payoutSchedules = pgTable(
  "payout_schedules",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    sellerId: varchar("seller_id").references(() => users.id, { onDelete: "cascade" }).notNull().unique(),
    frequency: text("frequency").default("weekly"), // daily, weekly, biweekly, monthly
    dayOfWeek: integer("day_of_week"), // 0-6 for weekly (Sunday = 0)
    dayOfMonth: integer("day_of_month"), // 1-31 for monthly
    minimumAmount: decimal("minimum_amount", { precision: 10, scale: 2 }).default("25.00"), // minimum payout threshold
    isActive: boolean("is_active").default(true),
    lastPayoutAt: timestamp("last_payout_at"),
    nextPayoutAt: timestamp("next_payout_at"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (t) => ({
    sellerIdx: index("payout_schedules_seller_idx").on(t.sellerId),
    activeIdx: index("payout_schedules_active_idx").on(t.isActive),
    nextPayoutIdx: index("payout_schedules_next_payout_idx").on(t.nextPayoutAt),
  })
);

/* ===== ✅ NEW: EMAIL VERIFICATION TOKENS ===== */
export const emailVerificationTokens = pgTable(
  "email_verification_tokens",
  {
    // keep consistent with your string UUID style
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),

    // references users.id (varchar UUID)
    userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),

    // SHA-256 hex string (64 chars)
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),

    // email being verified
    email: varchar("email", { length: 255 }).notNull(),

    // Production's default is `now() + '00:30:00'::interval` (GPT's read-only catalog read, #1536, 2026-12-25 17:36 ET: all six
    // existing rows live ~30 minutes, none ~24 hours). AuthService inserts without an expiry, so this default IS the link's life.
    // Declared to match, so drizzle-kit push never proposes lengthening it and every fixture built from this schema behaves like production.
    expiresAt: timestamp("expires_at").notNull().default(sql`now() + interval '30 minutes'`),

    // set once used
    consumedAt: timestamp("consumed_at"),

    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => ({
    userIdx: index("evt_user_idx").on(t.userId),
    tokenIdx: index("evt_token_hash_idx").on(t.tokenHash),
  })
);

// Wedding RSVP Invitations Table
export const weddingRsvpInvitations = pgTable(
  "wedding_rsvp_invitations",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),

    // The user who created the wedding event (couple)
    userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),

    // Guest information
    guestName: varchar("guest_name", { length: 255 }).notNull(),
    guestEmail: varchar("guest_email", { length: 255 }).notNull(),

    // RSVP token (hashed)
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),

    // RSVP status
    rsvpStatus: varchar("rsvp_status", { length: 20 }).notNull().default("pending"), // 'pending', 'accepted', 'declined'

    // Plus one allowed
    plusOne: boolean("plus_one").default(false),

    // Name of the guest's plus-one (if provided). When a guest RSVP's with a
    // companion, this field stores the companion's name so the couple can
    // accurately track attendance. Nullable because many invitations will
    // either not allow a plus-one or the guest may decline to provide the
    // name. The frontend should only display this field if the invitation
    // explicitly allows a plus-one.
    plusOneName: varchar("plus_one_name", { length: 255 }),

    // Optional: Wedding event details
    eventDate: timestamp("event_date"),
    eventLocation: text("event_location"),
    eventMessage: text("event_message"),

    // Token expiry (30 days by default)
    expiresAt: timestamp("expires_at").notNull().default(sql`now() + interval '30 days'`),

    // When the guest responded
    respondedAt: timestamp("responded_at"),

    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => ({
    userIdx: index("wri_user_idx").on(t.userId),
    tokenIdx: index("wri_token_hash_idx").on(t.tokenHash),
    emailIdx: index("wri_email_idx").on(t.guestEmail),
  })
);


// Wedding Event Details (saved per user/couple)
// Stores partner names, ceremony/reception details, and the chosen email template.
// One row per user; we use user_id as the primary key so upserts are easy.
export const weddingEventDetails = pgTable(
  "wedding_event_details",
  {
    userId: varchar("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }).notNull(),

    partner1Name: varchar("partner1_name", { length: 255 }),
    partner2Name: varchar("partner2_name", { length: 255 }),

    ceremonyDate: timestamp("ceremony_date"),
    ceremonyTime: varchar("ceremony_time", { length: 20 }),
    ceremonyLocation: text("ceremony_location"),

    receptionDate: timestamp("reception_date"),
    receptionTime: varchar("reception_time", { length: 20 }),
    receptionLocation: text("reception_location"),

    useSameLocation: boolean("use_same_location").default(false),

    customMessage: text("custom_message"),
    selectedTemplate: varchar("selected_template", { length: 32 }).default("elegant"),

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => ({
    userIdx: index("wedding_event_details_user_idx").on(t.userId),
  })
);

// Wedding Planning Calendar Events (saved per user/couple)
export const weddingCalendarEvents = pgTable(
  "wedding_calendar_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: varchar("user_id").references(() => users.id).notNull(),
    eventDate: date("event_date").notNull(),
    eventTime: varchar("event_time", { length: 10 }), // optional HH:MM
    title: text("title").notNull(),
    type: varchar("type", { length: 32 }).notNull(),
    notes: text("notes"),
    reminder: boolean("reminder").default(false).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => ({
    userIdx: index("wedding_calendar_events_user_idx").on(t.userId),
    dateIdx: index("wedding_calendar_events_date_idx").on(t.eventDate),
  })
);

/* ===== STORE DROPS ===== */
export const storeDrops = pgTable(
  "store_drops",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    storeId: varchar("store_id").references(() => stores.id).notNull(),
    ownerId: varchar("owner_id").references(() => users.id).notNull(),
    productId: varchar("product_id").references(() => products.id),
    message: text("message"),
    recipientCount: integer("recipient_count").notNull().default(0),
    clickCount: integer("click_count").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => ({
    ownerCreatedAtIdx: index("store_drops_owner_created_at_idx").on(t.ownerId, t.createdAt),
    storeIdIdx: index("store_drops_store_id_idx").on(t.storeId),
  })
);

/** Introductory Wedding entitlement; never copy legacy paid state into this table. */
export const weddingIntroTrials = pgTable("wedding_intro_trials", {
  userId: varchar("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  tier: text("tier").$type<"premium" | "elite">().notNull(),
  activatedAt: timestamp("activated_at", { withTimezone: true }).notNull().default(sql`statement_timestamp()`),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull().default(sql`statement_timestamp() + interval '336 hours'`),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (t) => [
  check("wedding_intro_trials_tier_check", sql`${t.tier} IN ('premium', 'elite')`),
  check("wedding_intro_trials_check", sql`${t.expiresAt} = ${t.activatedAt} + interval '336 hours'`),
]);

// Nutrition Premium cardless 30-day introductory trial: one per account, server-dated (docs/ops/2026-11-09-nutrition-intro-trials.sql).
export const nutritionIntroTrials = pgTable("nutrition_intro_trials", {
  userId: varchar("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  activatedAt: timestamp("activated_at", { withTimezone: true }).notNull().default(sql`statement_timestamp()`),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull().default(sql`statement_timestamp() + interval '720 hours'`),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (t) => [
  check("nutrition_intro_trials_check", sql`${t.expiresAt} = ${t.activatedAt} + interval '720 hours'`),
]);
