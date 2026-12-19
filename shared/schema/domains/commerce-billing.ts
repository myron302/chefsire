import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  varchar,
  integer,
  timestamp,
  jsonb,
  decimal,
  boolean,
  index,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";
import { users } from "./users-auth";

/** Immutable Square CreatePayment request bound to one capture idempotency key. */
export type CaptureRequestSnapshot = {
  idempotencyKey: string;
  sourceId: string;
  verificationToken: string | null;
  amountCents: number;
  currency: "USD";
  locationId: string;
  note: string;
  referenceId: string;
  buyerEmailAddress: string | null;
};

export const products = pgTable(
  "products",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    sellerId: varchar("seller_id").references(() => users.id).notNull(),
    name: text("name").notNull(),
    description: text("description"),
    price: decimal("price", { precision: 10, scale: 2 }).notNull(),
    category: text("category").notNull(),
    productCategory: text("product_category").default("physical"),
    images: jsonb("images").$type<string[]>().default(sql`'[]'::jsonb`),
    inventory: integer("inventory").default(0),
    shippingEnabled: boolean("shipping_enabled").default(true),
    localPickupEnabled: boolean("local_pickup_enabled").default(false),
    inStoreOnly: boolean("in_store_only").default(false),
    isDigital: boolean("is_digital").default(false),
    digitalFileUrl: text("digital_file_url"),
    digitalFileName: text("digital_file_name"),
    pickupLocation: text("pickup_location"),
    pickupInstructions: text("pickup_instructions"),
    shippingCost: decimal("shipping_cost", { precision: 8, scale: 2 }),
    isExternal: boolean("is_external").default(false),
    externalUrl: text("external_url"),
    salesCount: integer("sales_count").default(0),
    viewsCount: integer("views_count").default(0),
    isActive: boolean("is_active").default(true),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (table) => ({
    categoryIdx: index("products_category_idx").on(table.category),
    productCategoryIdx: index("products_product_category_idx").on(table.productCategory),
    sellerIdx: index("products_seller_idx").on(table.sellerId),
    pickupLocationIdx: index("products_pickup_location_idx").on(table.pickupLocation),
    inventoryNonnegative: check(
      "products_inventory_nonnegative_check",
      sql`${table.inventory} IS NULL OR ${table.inventory} >= 0`,
    ),
  })
);

export const orders = pgTable(
  "orders",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    buyerId: varchar("buyer_id").references(() => users.id).notNull(),
    sellerId: varchar("seller_id").references(() => users.id).notNull(),
    productId: varchar("product_id").references(() => products.id).notNull(),
    quantity: integer("quantity").notNull(),
    totalAmount: decimal("total_amount", { precision: 10, scale: 2 }).notNull(),
    platformFee: decimal("platform_fee", { precision: 8, scale: 2 }).notNull(),
    sellerAmount: decimal("seller_amount", { precision: 10, scale: 2 }).notNull(),
    checkoutIdempotencyKey: varchar("checkout_idempotency_key", { length: 64 }),
    sellerTierSnapshot: text("seller_tier_snapshot"),
    commissionRateSnapshot: decimal("commission_rate_snapshot", { precision: 5, scale: 2 }),
    // NULL means the original shipping allocation is unknown.
    shippingCredit: decimal("shipping_credit", { precision: 10, scale: 2 }),
    // Inventory is reserved atomically with order creation, becomes sold only
    // with verified capture, and is released atomically on cancellation/decline.
    // Historical rows are deliberately not guessed into this trusted lifecycle.
    inventoryStatus: text("inventory_status").notNull().default("legacy_unverified"),
    deliveryMethod: text("delivery_method").notNull().default("shipped"),
    shippingAddress: jsonb("shipping_address").$type<{
      street: string;
      city: string;
      state: string;
      zipCode: string;
      country: string;
    }>(),
    fulfillmentMethod: text("fulfillment_method").notNull(),
    // Fulfillment and payment are separate trust domains. `status` is retained as
    // the fulfillment status for compatibility; only the provider-facing payment
    // route may establish the fields below.
    status: text("status").default("pending"),
    trackingNumber: text("tracking_number"),
    squarePaymentId: text("square_payment_id"),
    squareRefundId: text("square_refund_id"),
    captureIdempotencyKey: text("capture_idempotency_key"),
    captureAttemptedAt: timestamp("capture_attempted_at"),
    // Immutable snapshot of the Square CreatePayment request bound to
    // captureIdempotencyKey, written atomically with the inventory reservation.
    // Dispatch and every recovery replay it verbatim under the same key, so a
    // crash anywhere around the provider call converges through Square's own
    // idempotency instead of a local guess. Cleared once provider evidence is
    // durable or the reservation is released. NULL on a capture_pending row
    // means a legacy P1-03 attempt that can only be reconciled by search.
    captureRequestSnapshot: jsonb("capture_request_snapshot").$type<CaptureRequestSnapshot>(),
    // Last time the background reconciler claimed this order. Least-recently
    // attempted rows are claimed first, so rows that stay ambiguous rotate to
    // the back of the queue instead of monopolizing every bounded batch.
    reconciliationAttemptedAt: timestamp("reconciliation_attempted_at"),
    refundIdempotencyKey: text("refund_idempotency_key"),
    // Immutable snapshot of the Square RefundPayment request associated with
    // refundIdempotencyKey. Retries never rebuild these fields from HTTP input.
    refundAttemptPaymentId: text("refund_attempt_payment_id"),
    refundAttemptAmountCents: integer("refund_attempt_amount_cents"),
    refundAttemptCurrency: text("refund_attempt_currency"),
    refundAttemptReason: text("refund_attempt_reason"),
    lastPaymentFailureCode: text("last_payment_failure_code"),
    lastFailedRefundId: text("last_failed_refund_id"),
    lastRefundFailureStatus: text("last_refund_failure_status"),
    // Durable exactly-once ledger marker for this order's contribution to the
    // aggregate users.monthlyRevenue value.
    sellerRevenueStatus: text("seller_revenue_status").notNull().default("uncredited"),
    paymentStatus: text("payment_status").notNull().default("unverified"),
    paymentProvider: text("payment_provider"),
    providerPaymentStatus: text("provider_payment_status"),
    paymentCapturedAt: timestamp("payment_captured_at"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
  },
  (table) => ({
    buyerIdx: index("orders_buyer_idx").on(table.buyerId),
    sellerIdx: index("orders_seller_idx").on(table.sellerId),
    statusIdx: index("orders_status_idx").on(table.status),
    paymentStatusIdx: index("orders_payment_status_idx").on(table.paymentStatus),
    checkoutIdempotencyIdx: uniqueIndex("orders_buyer_checkout_idempotency_uidx")
      .on(table.buyerId, table.checkoutIdempotencyKey)
      .where(sql`${table.checkoutIdempotencyKey} IS NOT NULL`),
    inventoryStatusValid: check(
      "orders_inventory_status_check",
      sql`${table.inventoryStatus} IN ('unreserved', 'reserved', 'sold', 'released', 'legacy_unverified')`,
    ),
    trustedCheckoutSnapshot: check(
      "orders_trusted_checkout_snapshot_check",
      sql`${table.inventoryStatus} = 'legacy_unverified' OR (
        ${table.checkoutIdempotencyKey} IS NOT NULL
        AND ${table.sellerTierSnapshot} IS NOT NULL
        AND ${table.commissionRateSnapshot} IS NOT NULL
      )`,
    ),
    inventoryPaymentLifecycle: check(
      "orders_inventory_payment_lifecycle_check",
      sql`${table.inventoryStatus} = 'legacy_unverified'
        OR (${table.inventoryStatus} = 'unreserved' AND ${table.paymentStatus} = 'unverified')
        OR (${table.inventoryStatus} = 'reserved' AND ${table.paymentStatus} IN ('capture_pending', 'capture_reconciliation'))
        OR (${table.inventoryStatus} = 'released' AND ${table.paymentStatus} = 'unverified')
        OR (${table.inventoryStatus} = 'sold' AND ${table.paymentStatus} IN ('captured', 'refund_pending', 'refund_reconciliation', 'refunded'))`,
    ),
    soldInventoryPaymentEvidence: check(
      "orders_sold_inventory_payment_evidence_check",
      sql`${table.inventoryStatus} <> 'sold' OR (
        ${table.paymentStatus} IN ('captured', 'refund_pending', 'refund_reconciliation', 'refunded')
        AND ${table.paymentProvider} = 'square'
        AND ${table.squarePaymentId} IS NOT NULL
        AND ${table.providerPaymentStatus} IS NOT NULL
        AND ${table.paymentCapturedAt} IS NOT NULL
      )`,
    ),
    capturedPaymentEvidence: check(
      "orders_captured_payment_evidence_check",
      sql`${table.paymentStatus} <> 'captured' OR (
        ${table.paymentProvider} = 'square'
        AND ${table.squarePaymentId} IS NOT NULL
        AND ${table.squarePaymentId} !~ '^[[:space:]]*$'
        AND ${table.captureIdempotencyKey} IS NOT NULL
        AND ${table.captureIdempotencyKey} !~ '^[[:space:]]*$'
        AND ${table.providerPaymentStatus} = 'COMPLETED'
        AND ${table.paymentCapturedAt} IS NOT NULL
      )`,
    ),
    sellerRevenueStatusValid: check(
      "orders_seller_revenue_status_check",
      sql`${table.sellerRevenueStatus} IN ('uncredited', 'credited', 'reversed', 'legacy_unverified')`,
    ),
  })
);

export const subscriptionHistory = pgTable("subscription_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id).notNull(),
  tier: text("tier").notNull(),
  amount: decimal("amount", { precision: 8, scale: 2 }).notNull(),
  startDate: timestamp("start_date").notNull(),
  endDate: timestamp("end_date").notNull(),
  status: text("status").notNull(),
  paymentMethod: text("payment_method"),
  subscriptionType: text("subscription_type").default("marketplace"),
  createdAt: timestamp("created_at").defaultNow(),
});
