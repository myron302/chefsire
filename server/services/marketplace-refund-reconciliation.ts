import { and, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { commissions, orders, users } from "../../shared/schema";
import { db } from "../db";
import { requireSquareRefundEvidence } from "../lib/marketplace-payment";
import { executeRecoverableProviderOperation } from "../lib/provider-reconciliation";
import { getSquareClient } from "../lib/square-client";

type Order = typeof orders.$inferSelect;
type Evidence = ReturnType<typeof requireSquareRefundEvidence>;

export async function readMarketplaceRefund(order: Order) {
  const { refundAttemptAmountCents: cents, refundAttemptCurrency: currency } = order;
  if (!order.squareRefundId?.trim() || !order.refundIdempotencyKey?.trim() ||
      !order.squarePaymentId?.trim() || order.squarePaymentId !== order.refundAttemptPaymentId ||
      !cents || !Number.isSafeInteger(cents) || cents <= 0 || !currency?.trim()) {
    throw new Error("Incomplete refund attempt");
  }
  const { result } = await getSquareClient().refundsApi.getPaymentRefund(order.squareRefundId);
  if (result.refund?.id !== order.squareRefundId || result.refund.paymentId !== order.squarePaymentId) {
    throw Object.assign(new Error("Square refund identity mismatch"), { code: "REFUND_UNVERIFIED" });
  }
  return requireSquareRefundEvidence(result.refund, BigInt(cents), currency);
}

export async function settleMarketplaceRefund(order: Order, refundEvidence: Evidence) {
  const orderId = order.id;
  const attempt = and(
    eq(orders.id, orderId),
    eq(orders.refundIdempotencyKey, order.refundIdempotencyKey!),
    eq(orders.squarePaymentId, order.refundAttemptPaymentId!),
    eq(orders.refundAttemptPaymentId, order.refundAttemptPaymentId!),
    eq(orders.refundAttemptAmountCents, order.refundAttemptAmountCents!),
    eq(orders.refundAttemptCurrency, order.refundAttemptCurrency!),
  );
  const pending = and(
    attempt,
    eq(orders.paymentStatus, "refund_pending"),
    order.squareRefundId === null ? isNull(orders.squareRefundId) : eq(orders.squareRefundId, order.squareRefundId),
  );

  if (refundEvidence.providerRefundStatus === "PENDING") {
    const [pendingOrder] = await db.update(orders).set({
      squareRefundId: refundEvidence.squareRefundId,
      providerPaymentStatus: "REFUND_PENDING",
      updatedAt: new Date(),
    }).where(pending).returning();
    return pendingOrder;
  }

  if (["FAILED", "REJECTED"].includes(refundEvidence.providerRefundStatus)) {
    const [restored] = await db.update(orders).set({
      paymentStatus: "captured",
      providerPaymentStatus: "COMPLETED",
      squareRefundId: null,
      refundIdempotencyKey: null,
      refundAttemptPaymentId: null,
      refundAttemptAmountCents: null,
      refundAttemptCurrency: null,
      refundAttemptReason: null,
      lastFailedRefundId: refundEvidence.squareRefundId,
      lastRefundFailureStatus: refundEvidence.providerRefundStatus,
      updatedAt: new Date(),
    }).where(pending).returning();
    return restored;
  }

  if (refundEvidence.providerRefundStatus !== "COMPLETED") throw new Error("Unexpected refund status");
  return executeRecoverableProviderOperation({
    operation: "refund",
    idempotencyKey: order.refundIdempotencyKey!,
    // Square was already called/retrieved above; this wrapper makes local
    // failure explicit while retaining the durable pending state and key.
    invokeProvider: async () => refundEvidence,
    persistProviderEvidence: async (evidence) => {
      if (order.paymentStatus === "refund_reconciliation") return evidence;
      const [evidenceOrder] = await db.update(orders).set({
        paymentStatus: "refund_reconciliation",
        providerPaymentStatus: "REFUND_COMPLETED",
        squareRefundId: evidence.squareRefundId,
        updatedAt: new Date(),
      }).where(pending).returning();
      if (!evidenceOrder) throw new Error("refund evidence could not be recorded for reconciliation");
      return evidence;
    },
    applyLocally: async (evidence) => db.transaction(async (tx) => {
      const [refundedOrder] = await tx.update(orders).set({
        paymentStatus: "refunded",
        providerPaymentStatus: "REFUNDED",
        squareRefundId: evidence.squareRefundId,
        sellerRevenueStatus: "reversed",
        updatedAt: new Date(),
      }).where(and(
        attempt,
        eq(orders.paymentStatus, "refund_reconciliation"),
        eq(orders.squareRefundId, evidence.squareRefundId),
        eq(orders.sellerRevenueStatus, "credited"),
      )).returning();
      if (!refundedOrder) throw new Error("refund state changed before reconciliation");
      await tx.update(commissions).set({ status: "refunded" }).where(eq(commissions.orderId, orderId));
      await tx.update(users).set({
        monthlyRevenue: sql`greatest(coalesce(${users.monthlyRevenue}, 0) - ${refundedOrder.sellerAmount}, 0)`,
      }).where(eq(users.id, refundedOrder.sellerId));
      return refundedOrder;
    }),
  });
}

export const refundReconciliationConfig = {
  enabled: () => process.env.MARKETPLACE_REFUND_RECONCILIATION_ENABLED === "true",
};

// One manual page only. Obtain Myron's approval before opting in for existing orders.
export async function reconcilePendingMarketplaceRefunds(afterId?: string) {
  if (!refundReconciliationConfig.enabled()) {
    return { disabled: true, outcomes: [], nextCursor: null };
  }
  // A cursor lets operators move past unresolved rows without changing them.
  const limit = 25;
  // refund_reconciliation rows recorded COMPLETED evidence but their local
  // settlement was interrupted; the guarded settlement resumes them.
  const page = await db.select().from(orders).where(and(
    inArray(orders.paymentStatus, ["refund_pending", "refund_reconciliation"]),
    isNotNull(orders.squareRefundId),
    afterId ? gt(orders.id, afterId) : undefined,
  )).orderBy(orders.id).limit(limit);
  const outcomes: { orderId: string; status: Evidence["providerRefundStatus"] | "review" }[] = [];
  for (const order of page) {
    try {
      const evidence = await readMarketplaceRefund(order);
      const applied = await settleMarketplaceRefund(order, evidence);
      outcomes.push({ orderId: order.id, status: applied ? evidence.providerRefundStatus : "review" });
    } catch {
      outcomes.push({ orderId: order.id, status: "review" });
    }
  }
  return { disabled: false, outcomes, nextCursor: page.length === limit ? page[limit - 1].id : null };
}
