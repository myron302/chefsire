import { sql } from "drizzle-orm";
import type { RequestHandler } from "express";
import { db } from "../db";
import { readVerifiedWeddingPaid } from "./wedding-square-paid-entitlement";

export type WeddingTier = "free" | "premium" | "elite";
type TrialRow = { tier: "premium" | "elite"; activatedAt: string | Date; expiresAt: string | Date; revokedAt: string | Date | null; active: boolean; remainingDays: number };
const rows = (result: any): TrialRow[] => result?.rows ?? (Array.isArray(result) ? result : []);

// All dates, identity and entitlement evidence originate on the server/database.
export async function readWeddingTrial(userId: string, executor = db) {
  const result = await executor.execute(sql`
    SELECT tier, activated_at AS "activatedAt", expires_at AS "expiresAt", revoked_at AS "revokedAt",
      (revoked_at IS NULL AND activated_at <= statement_timestamp() AND expires_at > statement_timestamp()) AS active,
      CASE WHEN revoked_at IS NULL THEN greatest(0, ceil(extract(epoch FROM (expires_at - statement_timestamp())) / 86400))::int ELSE 0 END AS "remainingDays"
    FROM wedding_intro_trials WHERE user_id = ${userId}
  `);
  return presentWeddingTrial(rows(result)[0]);
}

export function presentWeddingTrial(row?: TrialRow) {
  return {
    eligible: !row,
    status: !row ? "eligible" : row.revokedAt ? "cancelled" : row.active ? "active" : "expired",
    tier: row?.tier ?? null,
    activatedAt: row?.activatedAt ?? null,
    expiresAt: row?.expiresAt ?? null,
    remainingDays: row?.remainingDays ?? 0,
  };
}

export async function activateWeddingTrial(userId: string, tier: "premium" | "elite") {
  // A single insert is the transaction. The primary key arbitrates concurrent
  // requests, including different tiers. Conflicts never extend or replace a row.
  const result = await db.execute(sql`
    INSERT INTO wedding_intro_trials (user_id, tier) VALUES (${userId}, ${tier})
    ON CONFLICT (user_id) DO NOTHING
    RETURNING tier, activated_at AS "activatedAt", expires_at AS "expiresAt", revoked_at AS "revokedAt", true AS active, 14 AS "remainingDays"
  `);
  const row = rows(result)[0];
  return row ? presentWeddingTrial(row) : null;
}

export async function revokeWeddingTrial(userId: string) {
  await db.execute(sql`UPDATE wedding_intro_trials SET revoked_at = statement_timestamp() WHERE user_id = ${userId} AND revoked_at IS NULL`);
}

export async function weddingEntitlement(userId: string, recordedTier?: string | null, executor = db) {
  const { paidTier: _paidTier, ...entitlement } = await weddingEntitlementWithSource(userId, recordedTier, executor);
  return entitlement;
}

/**
 * The same read, plus which source granted it: `paidTier` is the tier verified provider payment grants on its own, or null. A
 * cardless trial never sets it. Kept out of `weddingEntitlement`, whose result routes spread into their JSON answers.
 */
export async function weddingEntitlementWithSource(userId: string, recordedTier?: string | null, executor = db) {
  const trial = await readWeddingTrial(userId, executor);
  // Legacy users.wedding_tier / wedding_status values are NOT payment proof.
  // The independent 336-hour cardless trial is still honored unchanged.
  void recordedTier;
  const trialTier = trial.status === "active" ? trial.tier : null;
  // A cardless trial is independently authoritative for its original 336
  // hours. Outages or ambiguous subscription/payment proof must fail closed
  // for paid access without revoking an already verified active trial.
  let paid: Awaited<ReturnType<typeof readVerifiedWeddingPaid>> = null;
  try {
    paid = await readVerifiedWeddingPaid(userId, executor);
  } catch (error) {
    if (!trialTier) throw error;
    paid = null;
  }
  const currentTier: WeddingTier =
    paid?.tier === "elite" || trialTier === "elite" ? "elite"
    : paid?.tier === "premium" || trialTier === "premium" ? "premium" : "free";
  // End time is the later of the authorized cardless trial and provider-paid
  // coverage; neither source may overwrite or extend the other.
  const authorizedEnds = [
    ...(trialTier && trial.expiresAt ? [new Date(trial.expiresAt).getTime()] : []),
    ...(paid ? [new Date(paid.paidThrough).getTime()] : []),
  ].filter(Number.isFinite);
  const endsAt = authorizedEnds.length
    ? new Date(Math.max(...authorizedEnds)).toISOString() : null;
  return {
    currentTier,
    status: currentTier === "free" ? "inactive" : "active",
    endsAt,
    trial,
    paidTier: paid?.tier ?? null,
  };
}

export const requireWeddingTier = (minimum: "premium" | "elite"): RequestHandler => async (req, res, next) => {
  const userId = (req.user as { id?: string } | undefined)?.id;
  if (!userId) { res.status(401).json({ ok: false, error: "Not authenticated" }); return; }
  try {
    const { currentTier } = await weddingEntitlement(userId);
    if (currentTier === "free" || (minimum === "elite" && currentTier !== "elite")) {
      res.status(403).json({ ok: false, code: "WEDDING_TIER_REQUIRED", error: `${minimum === "elite" ? "Elite" : "Premium or Elite"} Wedding access required. Your saved content is preserved.` });
      return;
    }
    next();
  } catch (error) {
    console.error("Wedding entitlement unavailable:", error);
    res.status(503).json({ ok: false, error: "Unable to verify Wedding access. Please try again." });
  }
};
