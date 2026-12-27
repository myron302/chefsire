import { Router } from "express";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { requireAuth } from "../middleware";

const router = Router();

const campaignIdSchema = z.object({ campaignId: z.string().min(1).max(160) });

function userIdFrom(req: any): string {
  return req.user?.id;
}

/**
 * Ends the caller's active campaign, if any, and answers its completed row (or undefined).
 *
 * A campaign can be completed more than once, but (user_id, campaign_id, status) is unique, so the old
 * `UPDATE ... SET status = 'completed'` hit the existing completed row of an earlier run and threw. From then on the member could
 * neither end that campaign nor start another (starting one ends the active one first): every attempt answered 500 (2026-12-27,
 * `…KhTBPn`; nutrition-campaign-repeat.postgres.test.ts). Now the active row is removed and its run is written as THE completed row
 * for that campaign, replacing an earlier run's, in one statement.
 */
async function completeActiveCampaign(userId: string) {
  const result = await db.execute(sql`
    WITH ended AS (
      DELETE FROM user_nutrition_campaigns
      WHERE user_id = ${userId} AND status = 'active'
      RETURNING user_id, campaign_id, created_at, started_at
    )
    INSERT INTO user_nutrition_campaigns (user_id, campaign_id, status, created_at, updated_at, started_at)
    SELECT user_id, campaign_id, 'completed', created_at, NOW(), started_at FROM ended
    ON CONFLICT (user_id, campaign_id, status)
    DO UPDATE SET created_at = EXCLUDED.created_at, updated_at = NOW(), started_at = EXCLUDED.started_at
    RETURNING campaign_id AS "campaignId", status, created_at AS "createdAt", updated_at AS "updatedAt", started_at AS "startedAt"
  `);
  return result.rows[0];
}

router.get("/state", requireAuth, async (req, res) => {
  try {
    const userId = userIdFrom(req);
    const saved = await db.execute(sql`
      SELECT campaign_id AS "campaignId", status, created_at AS "createdAt", updated_at AS "updatedAt"
      FROM user_nutrition_campaigns
      WHERE user_id = ${userId} AND status = 'saved'
      ORDER BY updated_at DESC
    `);
    const active = await db.execute(sql`
      SELECT campaign_id AS "campaignId", status, created_at AS "createdAt", updated_at AS "updatedAt", started_at AS "startedAt"
      FROM user_nutrition_campaigns
      WHERE user_id = ${userId} AND status = 'active'
      ORDER BY started_at DESC NULLS LAST, updated_at DESC
      LIMIT 1
    `);
    res.json({ savedCampaigns: saved.rows, activeCampaign: active.rows[0] ?? null });
  } catch (error) {
    console.error("nutrition campaigns state error", error);
    res.status(500).json({ message: "Failed to load campaign state" });
  }
});

router.get("/saved", requireAuth, async (req, res) => {
  try {
    const userId = userIdFrom(req);
    const result = await db.execute(sql`
      SELECT campaign_id AS "campaignId", status, created_at AS "createdAt", updated_at AS "updatedAt"
      FROM user_nutrition_campaigns
      WHERE user_id = ${userId} AND status = 'saved'
      ORDER BY updated_at DESC
    `);
    res.json({ savedCampaigns: result.rows });
  } catch (error) {
    console.error("nutrition campaigns saved error", error);
    res.status(500).json({ message: "Failed to load saved campaigns" });
  }
});

router.get("/active", requireAuth, async (req, res) => {
  try {
    const userId = userIdFrom(req);
    const result = await db.execute(sql`
      SELECT campaign_id AS "campaignId", status, created_at AS "createdAt", updated_at AS "updatedAt", started_at AS "startedAt"
      FROM user_nutrition_campaigns
      WHERE user_id = ${userId} AND status = 'active'
      ORDER BY started_at DESC NULLS LAST, updated_at DESC
      LIMIT 1
    `);
    res.json({ activeCampaign: result.rows[0] ?? null });
  } catch (error) {
    console.error("nutrition campaigns active error", error);
    res.status(500).json({ message: "Failed to load active campaign" });
  }
});

router.post("/saved", requireAuth, async (req, res) => {
  const parsed = campaignIdSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid campaign id" });
  try {
    const userId = userIdFrom(req);
    const { campaignId } = parsed.data;
    const result = await db.execute(sql`
      INSERT INTO user_nutrition_campaigns (user_id, campaign_id, status)
      VALUES (${userId}, ${campaignId}, 'saved')
      ON CONFLICT (user_id, campaign_id, status)
      DO UPDATE SET updated_at = NOW()
      RETURNING campaign_id AS "campaignId", status, created_at AS "createdAt", updated_at AS "updatedAt"
    `);
    res.status(201).json({ savedCampaign: result.rows[0] });
  } catch (error) {
    console.error("nutrition campaigns save error", error);
    res.status(500).json({ message: "Failed to save campaign" });
  }
});

router.delete("/saved/:campaignId", requireAuth, async (req, res) => {
  const parsed = campaignIdSchema.safeParse(req.params);
  if (!parsed.success) return res.status(400).json({ message: "Invalid campaign id" });
  try {
    const userId = userIdFrom(req);
    await db.execute(sql`
      DELETE FROM user_nutrition_campaigns
      WHERE user_id = ${userId} AND campaign_id = ${parsed.data.campaignId} AND status = 'saved'
    `);
    res.json({ ok: true, campaignId: parsed.data.campaignId });
  } catch (error) {
    console.error("nutrition campaigns unsave error", error);
    res.status(500).json({ message: "Failed to unsave campaign" });
  }
});

router.post("/active", requireAuth, async (req, res) => {
  const parsed = campaignIdSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid campaign id" });
  try {
    const userId = userIdFrom(req);
    const { campaignId } = parsed.data;
    await completeActiveCampaign(userId);
    const result = await db.execute(sql`
      INSERT INTO user_nutrition_campaigns (user_id, campaign_id, status, started_at)
      VALUES (${userId}, ${campaignId}, 'active', NOW())
      ON CONFLICT (user_id, campaign_id, status)
      DO UPDATE SET updated_at = NOW(), started_at = COALESCE(user_nutrition_campaigns.started_at, NOW())
      RETURNING campaign_id AS "campaignId", status, created_at AS "createdAt", updated_at AS "updatedAt", started_at AS "startedAt"
    `);
    res.status(201).json({ activeCampaign: result.rows[0] });
  } catch (error) {
    console.error("nutrition campaigns activate error", error);
    res.status(500).json({ message: "Failed to start campaign" });
  }
});

router.post("/active/complete", requireAuth, async (req, res) => {
  try {
    const userId = userIdFrom(req);
    res.json({ completedCampaign: (await completeActiveCampaign(userId)) ?? null });
  } catch (error) {
    console.error("nutrition campaigns complete error", error);
    res.status(500).json({ message: "Failed to end active campaign" });
  }
});

export default router;
