// server/routes/payments.ts
import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { parseRequestBody } from "../lib/parse-request-body";
import { db } from "../db";
import { orders, users, products } from "../../shared/schema";
import { and, eq, isNull } from "drizzle-orm";
import { requireAuth } from "../middleware";
import { isSampleProduct, SAMPLE_LISTING_CODE, SAMPLE_LISTING_MESSAGE } from "../../shared/marketplace-sample";
import { buildSquareRefundRequest, canonicalizeMarketplaceRefundReason, getDefinitiveSquareRefundFailure, hasLegacyPaymentIndicators, requireSquareRefundEvidence, toClientOrder } from "../lib/marketplace-payment";
import { readMarketplaceRefund, settleMarketplaceRefund } from "../services/marketplace-refund-reconciliation";
import { ProviderReconciliationRequiredError } from "../lib/provider-reconciliation";
import { getSquareClient } from "../lib/square-client";
import { squareEnvironmentConfigured } from "../lib/square-integration";
import { tryResolveSquareEnvironment } from "../lib/square-environment";
import { isPlaceholderSetting, NEW_COMMERCE_UNAVAILABLE_CODE, NEW_COMMERCE_UNAVAILABLE_MESSAGE, newCommerceAllowed } from "../lib/new-commerce-gate";
import {
  completeMarketplaceCapture,
  productionCheckoutDeps,
  reserveMarketplaceCapture,
  settleMarketplaceCaptureFailure,
  type SquarePaymentsClient,
} from "../services/marketplace-checkout-reconciliation";

import { marketplaceDigitalFilePath } from "../lib/marketplace-digital-file";
import { DeliveryMethod } from "../lib/commissions";

const router = Router();
/**
 * SQUARE PAYMENT PROCESSING
 * -------------------------
 * ChefSire receives ALL payments via Square
 * Commission is automatically deducted
 * Sellers are paid out separately via Square Connect
 *
 * Required Square Setup:
 * 1. Square Application ID & Access Token
 * 2. Square Connect enabled for payouts
 * 3. Environment variables set
 */

// Square SDK would go here - for now showing the architecture
// import { Client, Environment } from "square";

/**
 * POST /api/payments/create-payment
 * Process payment through Square and create order
 */
router.post("/create-payment", requireAuth, async (req, res) => {
  let captureContext: typeof orders.$inferSelect | undefined;
  try {
    const schema = z.object({
      orderId: z.string(),
      sourceId: z.string().optional(),
      verificationToken: z.string().optional(),
    }).strict();
    const input = parseRequestBody(schema, req.body, res, { ok: false });
    if (!input) return;
    const { orderId, sourceId, verificationToken } = input;
    const buyerId = req.user!.id;

    let [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) return res.status(404).json({ ok: false, error: "Order not found" });
    if (order.buyerId !== buyerId) return res.status(403).json({ ok: false, error: "Not authorized" });
    if (order.paymentStatus === "unverified" && hasLegacyPaymentIndicators(order)) {
      return res.status(409).json({
        ok: false,
        code: "LEGACY_PAYMENT_RECONCILIATION_REQUIRED",
        error: "Historical payment activity must be reconciled before this order can be charged",
      });
    }
    // A declined card releases the reservation and leaves the order unverified (settleMarketplaceCaptureFailure), so the buyer can pay
    // it with another card: a released order reserves again exactly as a new one does. A CANCELLED order is also released, and is
    // refused below by its status (and again inside the reservation's compare-and-set).
    const expectedInventoryStatuses = order.paymentStatus === "unverified" ? ["unreserved", "released"] : ["reserved"];
    if (!expectedInventoryStatuses.includes(order.inventoryStatus)) {
      return res.status(409).json({
        ok: false,
        code: order.inventoryStatus === "legacy_unverified" ? "LEGACY_INVENTORY_RECONCILIATION_REQUIRED" : "INVENTORY_NOT_RESERVED",
        error: "This order is outside the trusted inventory lifecycle",
      });
    }
    if (["cancelled", "refunded"].includes(order.status ?? "")) {
      return res.status(409).json({ ok: false, code: "ORDER_NOT_PAYABLE", error: "A cancelled order cannot be charged" });
    }
    if (!["unverified", "capture_pending", "capture_reconciliation"].includes(order.paymentStatus)) {
      return res.status(400).json({ ok: false, error: "Order already processed" });
    }
    // A sample listing never starts a capture, even for an order created before sample listings were refused at
    // checkout. Orders already mid-capture still reconcile normally.
    if (order.paymentStatus === "unverified" && isSampleProduct({ id: order.productId, sellerId: order.sellerId })) {
      return res.status(409).json({ ok: false, code: SAMPLE_LISTING_CODE, error: SAMPLE_LISTING_MESSAGE });
    }
    // A FRESH capture (an order Square has never been sent) needs the new-commerce gate (lib/new-commerce-gate), whenever the order was
    // created. `capture_pending` and `capture_reconciliation` replay one persisted request under its one key: recovery, never a new charge.
    if (order.paymentStatus === "unverified" && !newCommerceAllowed(buyerId, "marketplace")) {
      return res.status(503).json({ ok: false, code: NEW_COMMERCE_UNAVAILABLE_CODE, error: NEW_COMMERCE_UNAVAILABLE_MESSAGE });
    }
    if (order.paymentStatus !== "capture_reconciliation" && (!process.env.SQUARE_ACCESS_TOKEN || !process.env.SQUARE_LOCATION_ID || !squareEnvironmentConfigured())) {
      return res.status(503).json({
        ok: false,
        code: "PAYMENT_PROVIDER_UNAVAILABLE",
        error: "Marketplace payment capture cannot be verified",
      });
    }

    // Finish every fallible local prerequisite before persisting a state that
    // means Square may have received a request. A crash after capture_pending
    // is written remains genuinely ambiguous; seller/config/client failures do
    // not poison the order because they happen before that boundary.
    if (order.paymentStatus === "unverified" && order.deliveryMethod === DeliveryMethod.DIGITAL) {
      const [product] = await db.select({ file: products.digitalFileUrl }).from(products).where(and(
        eq(products.id, order.productId),
        eq(products.sellerId, order.sellerId),
      )).limit(1);
      if (!product || !await marketplaceDigitalFilePath(order.sellerId, product.file)) {
        return res.status(409).json({ ok: false, error: "A secure download is unavailable for this order" });
      }
    }
    const [seller] = await db.select().from(users).where(eq(users.id, order.sellerId)).limit(1);
    if (!seller) return res.status(404).json({ ok: false, error: "Seller not found" });
    const amountInCents = Math.round(parseFloat(order.totalAmount) * 100);
    if (!Number.isSafeInteger(amountInCents) || amountInCents <= 0) {
      return res.status(409).json({ ok: false, code: "PAYMENT_AMOUNT_INVALID", error: "Order amount cannot be submitted safely" });
    }
    if (!order.sellerTierSnapshot || !order.commissionRateSnapshot || !order.checkoutIdempotencyKey) {
      return res.status(409).json({ ok: false, code: "CHECKOUT_SNAPSHOT_UNVERIFIED", error: "Order accounting snapshot cannot be verified" });
    }
    const commissionRate = order.commissionRateSnapshot;
    const squareClient = order.paymentStatus === "capture_reconciliation" ? null : getSquareClient() as unknown as SquarePaymentsClient;

    if (order.paymentStatus === "unverified" && order.sellerRevenueStatus !== "uncredited") {
      return res.status(409).json({
        ok: false,
        code: "LEGACY_REVENUE_RECONCILIATION_REQUIRED",
        error: "Historical seller revenue must be reconciled before this order can be charged",
      });
    }

    // Reserve stock and persist the capture identity together with the full,
    // immutable CreatePayment request before anything is sent. From then on
    // the order is always recoverable by replaying that one request under that
    // one key -- whether the process dies before, during, or after the Square
    // call -- and a retry never rebuilds the request from new HTTP input.
    let isNewCaptureAttempt = false;
    if (order.paymentStatus === "unverified") {
      if (!sourceId) return res.status(400).json({ ok: false, error: "A payment source is required" });
      order = await reserveMarketplaceCapture(productionCheckoutDeps, order, {
        sourceId,
        verificationToken: verificationToken ?? null,
        buyerEmailAddress: req.user!.email ?? null,
        locationId: process.env.SQUARE_LOCATION_ID!,
      });
      isNewCaptureAttempt = true;
    }
    if (!order.captureIdempotencyKey) {
      return res.status(409).json({ ok: false, code: "PAYMENT_RECONCILIATION_REQUIRED", error: "Capture is pending without a recoverable provider key" });
    }
    captureContext = order;

    const updatedOrder = await completeMarketplaceCapture(productionCheckoutDeps, order, { isNewCaptureAttempt, squareClient });

    res.json({
      ok: true,
      message: "Payment processed successfully",
      payment: {
        id: updatedOrder.squarePaymentId,
        status: updatedOrder.providerPaymentStatus,
        amount: order.totalAmount,
        platformFee: order.platformFee,
        sellerReceives: order.sellerAmount,
        commissionRate: `${commissionRate}%`,
      },
      order: toClientOrder(updatedOrder),
    });
  } catch (error: any) {
    console.error("Payment processing error:", error);
    if (error?.code === "COMMERCE_ACCOUNT_UNAVAILABLE") {
      return res.status(409).json({ ok: false, code: error.code, error: error.message });
    }
    if (error?.code === "INSUFFICIENT_INVENTORY") {
      return res.status(409).json({ ok: false, code: error.code, error: error.message });
    }
    if (error?.code === "PAYMENT_STATE_CONFLICT" && !captureContext) {
      return res.status(409).json({ ok: false, code: error.code, error: error.message });
    }
    if (captureContext) {
      // Only a definitive provider failure releases the reservation; every
      // other outcome leaves it for replay under the same idempotency key.
      const settled = await settleMarketplaceCaptureFailure(productionCheckoutDeps, captureContext, error);
      if (settled.kind === "declined") {
        if (!settled.released) {
          return res.status(503).json({ ok: false, code: "PAYMENT_RECONCILIATION_REQUIRED", error: "Payment decline could not be safely released" });
        }
        return res.status(400).json({ ok: false, code: "PAYMENT_DECLINED", error: "Payment was declined", providerCode: settled.providerCode });
      }
      if (settled.kind === "reconciliation_required") {
        return res.status(503).json({
          ok: false,
          code: settled.code,
          error: "Square returned provider evidence; local reconciliation is still required. Retry this order safely.",
        });
      }
      if (settled.kind === "unverified") {
        return res.status(502).json({ ok: false, code: "PAYMENT_CAPTURE_UNVERIFIED", error: settled.message });
      }
      if (settled.kind === "ambiguous") {
        return res.status(503).json({
          ok: false,
          code: "PAYMENT_RECONCILIATION_REQUIRED",
          error: "The original Square capture outcome is ambiguous; a new charge is blocked pending reconciliation",
        });
      }
    }
    res.status(500).json({ ok: false, error: "Failed to process payment" });
  }
});

/**
 * POST /api/payments/refund
 * Process refund through Square (admin or seller)
 */
router.post("/refund", requireAuth, async (req, res) => {
  let refundInProgress = false;
  let refundContext: { orderId: string; idempotencyKey: string } | undefined;
  try {
    const schema = z.object({
      orderId: z.string(),
      amount: z.number().optional(),
      reason: z.string().max(192).optional(),
    }).strict();
    const input = parseRequestBody(schema, req.body, res, { ok: false });
    if (!input) return;
    const { orderId, amount, reason } = input;
    const userId = req.user!.id;

    let [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) return res.status(404).json({ ok: false, error: "Order not found" });
    if (order.sellerId !== userId) return res.status(403).json({ ok: false, error: "Not authorized" });

    const fullRefundAmountCents = Math.round(parseFloat(order.totalAmount) * 100);
    if (!["captured", "refund_pending", "refund_reconciliation"].includes(order.paymentStatus) || !order.squarePaymentId) {
      return res.status(409).json({ ok: false, code: "PAYMENT_CAPTURE_UNVERIFIED", error: "Order has no verified captured payment" });
    }
    if (order.paymentStatus !== "refund_reconciliation" && (!process.env.SQUARE_ACCESS_TOKEN || !squareEnvironmentConfigured())) {
      return res.status(503).json({ ok: false, code: "PAYMENT_PROVIDER_UNAVAILABLE", error: "Refund provider unavailable" });
    }

    // Enter a conservative non-earning state and persist one stable logical
    // refund identity before asking Square to refund the customer.
    if (order.paymentStatus === "captured") {
      const requestedRefundAmountCents = Math.round((amount ?? parseFloat(order.totalAmount)) * 100);
      if (requestedRefundAmountCents !== fullRefundAmountCents) {
        return res.status(400).json({ ok: false, code: "PARTIAL_REFUND_UNSUPPORTED", error: "Marketplace partial refunds are not safely supported" });
      }
      const refundIdempotencyKey = randomUUID();
      const refundAttemptReason = canonicalizeMarketplaceRefundReason(reason);
      const [prepared] = await db.update(orders).set({
        paymentStatus: "refund_pending",
        refundIdempotencyKey,
        refundAttemptPaymentId: order.squarePaymentId,
        refundAttemptAmountCents: fullRefundAmountCents,
        refundAttemptCurrency: "USD",
        refundAttemptReason,
        updatedAt: new Date(),
      }).where(and(
        eq(orders.id, orderId),
        eq(orders.paymentStatus, "captured"),
      )).returning();
      if (!prepared) {
        return res.status(409).json({ ok: false, code: "PAYMENT_STATE_CONFLICT", error: "Payment state changed; reload and retry" });
      }
      order = prepared;
    }
    const refundRequest = buildSquareRefundRequest(order);
    refundInProgress = true;
    if (!order.squareRefundId) refundContext = { orderId, idempotencyKey: refundRequest.idempotencyKey };

    const refundEvidence = order.paymentStatus === "refund_reconciliation"
      ? requireSquareRefundEvidence({
          id: order.squareRefundId,
          status: "COMPLETED",
          amountMoney: refundRequest.amountMoney,
        }, refundRequest.amountMoney.amount, refundRequest.amountMoney.currency)
      : order.squareRefundId
        ? await readMarketplaceRefund(order)
        : requireSquareRefundEvidence(
          (await getSquareClient().refundsApi.refundPayment(refundRequest)).result.refund,
          refundRequest.amountMoney.amount,
          refundRequest.amountMoney.currency,
        );

    const updatedOrder = await settleMarketplaceRefund(order, refundEvidence);
    if (!updatedOrder) {
      return res.status(503).json({ ok: false, code: "PAYMENT_RECONCILIATION_REQUIRED", error: "Refund state changed before settlement" });
    }
    if (refundEvidence.providerRefundStatus === "PENDING") {
      return res.status(202).json({
        ok: false,
        code: "REFUND_PENDING",
        error: "Square accepted the refund; provider completion is pending",
        refund: { id: refundEvidence.squareRefundId, status: "pending" },
      });
    }

    if (["FAILED", "REJECTED"].includes(refundEvidence.providerRefundStatus)) {
      return res.status(409).json({
        ok: false,
        code: "REFUND_FAILED",
        error: "Square definitively rejected the refund; a new refund attempt may be started",
        refund: { id: refundEvidence.squareRefundId, status: refundEvidence.providerRefundStatus.toLowerCase() },
      });
    }

    res.json({
      ok: true,
      message: "Refund processed successfully",
      refund: { amount: Number(refundRequest.amountMoney.amount) / 100, id: refundEvidence.squareRefundId, status: "completed" },
      order: toClientOrder(updatedOrder),
    });
  } catch (error: any) {
    console.error("Refund error:", error);
    const definitiveFailure = getDefinitiveSquareRefundFailure(error);
    if (definitiveFailure && refundContext) {
      const [restored] = await db.update(orders).set({
        paymentStatus: "captured",
        providerPaymentStatus: "COMPLETED",
        squareRefundId: null,
        refundIdempotencyKey: null,
        refundAttemptPaymentId: null,
        refundAttemptAmountCents: null,
        refundAttemptCurrency: null,
        refundAttemptReason: null,
        lastFailedRefundId: null,
        lastRefundFailureStatus: definitiveFailure,
        updatedAt: new Date(),
      }).where(and(
        eq(orders.id, refundContext.orderId),
        isNull(orders.squareRefundId),
        eq(orders.paymentStatus, "refund_pending"),
        eq(orders.refundIdempotencyKey, refundContext.idempotencyKey),
      )).returning();
      if (!restored) {
        return res.status(503).json({ ok: false, code: "PAYMENT_RECONCILIATION_REQUIRED", error: "Rejected Square refund could not be reconciled locally" });
      }
      return res.status(400).json({
        ok: false,
        code: "REFUND_REJECTED",
        error: "Square rejected the refund before creating it; a new refund attempt may be started",
        providerCode: definitiveFailure,
      });
    }
    if (error instanceof ProviderReconciliationRequiredError) {
      return res.status(503).json({
        ok: false,
        code: error.code,
        error: "Square returned refund evidence; local reconciliation is still required. Retry this refund safely.",
      });
    }
    if (error?.code === "REFUND_UNVERIFIED") {
      return res.status(502).json({ ok: false, code: error.code, error: error.message });
    }
    if (refundInProgress && (error?.code === "REFUND_OUTCOME_AMBIGUOUS" || error?.errors)) {
      return res.status(503).json({
        ok: false,
        code: "PAYMENT_RECONCILIATION_REQUIRED",
        error: "The Square refund outcome is ambiguous; a new refund is blocked pending reconciliation",
      });
    }
    res.status(500).json({ ok: false, error: "Failed to process refund" });
  }
});

/**
 * GET /api/payments/square-config
 * Get Square configuration for frontend (public key only)
 */
router.get("/square-config", (_req, res) => {
  // Same authoritative policy as every server-side Square call: never advertise an environment the server would refuse to use.
  const environment = tryResolveSquareEnvironment();
  // Never hand the card form a stand-in id: before 2026-12-20 a missing id was answered as `SANDBOX_APP_ID` / `SANDBOX_LOCATION_ID`,
  // which Square's script then rejected with an unexplained "Failed to load payment form".
  const applicationId = process.env.SQUARE_APPLICATION_ID?.trim();
  const locationId = process.env.SQUARE_LOCATION_ID?.trim();
  if (!environment || !applicationId || !locationId || isPlaceholderSetting(applicationId) || isPlaceholderSetting(locationId)) {
    return res.status(503).json({ ok: false, error: "Square is not configured" });
  }
  res.json({ ok: true, config: { applicationId, locationId, environment } });
});

export default router;
