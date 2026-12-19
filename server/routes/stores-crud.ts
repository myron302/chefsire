import { Router } from "express";
import { db } from "../db";
import { stores, users, orders, follows, clubs, clubMemberships } from "../../shared/schema.js";
import { eq, count, sum, sql, and } from "drizzle-orm";
import { SUBSCRIPTION_TIERS } from "./subscriptions";
import { requireAuth, optionalAuth } from "../middleware/auth";
import { normalizeStoreLayout } from "../../shared/store/storeLayout.js";
import { competitions, competitionParticipants } from "../db/competitions.js";
import type { StoreSocialProof } from "../../shared/store/storeSocialProof.js";
import { verifiedMarketplaceEarningWhere } from "../lib/marketplace-payment";
import { hideServerError } from "../lib/server-error";
import { MEMBER_MEDIA_URL_MESSAGE, memberMediaUrlAllowed, memberMediaUrlRefusal } from "../lib/member-media-url";

/** Theme colour fields that reach inline CSS (shared/store/storeLayout: `tokens`, and the legacy `colors` it backfills from). */
const STORE_TOKEN_COLOUR_KEYS = ["primary", "secondary", "accent", "surface", "text"] as const;
const STORE_LEGACY_COLOUR_KEYS = ["primary", "secondary", "accent"] as const;

/**
 * A CSS colour and nothing else: `#rgb` to `#rrggbbaa`, `rgb()/rgba()/hsl()/hsla()` with numeric arguments only, or a bare
 * colour keyword. No quote, semicolon, nested parenthesis or second function can appear, so the value cannot close the
 * declaration it is interpolated into or add a `url()`.
 */
export function isCssColour(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 64) return false;
  return /^#[0-9a-fA-F]{3,8}$/.test(value)
    || /^(?:rgba?|hsla?)\([0-9.%\s,/+\-deg]*\)$/.test(value)
    || /^[a-zA-Z]{1,30}$/.test(value);
}

const router = Router();

async function fetchSocialProof(ownerId: string): Promise<StoreSocialProof> {
  const [followerResult, winsResult, clubResult, ownerResult] = await Promise.all([
    db
      .select({ cnt: count() })
      .from(follows)
      .where(eq(follows.followingId, ownerId))
      .then(([r]) => r?.cnt ?? 0)
      .catch(() => null),
    db
      .select({ cnt: count() })
      .from(competitionParticipants)
      .where(
        and(
          eq(competitionParticipants.userId, ownerId),
          eq(competitionParticipants.placement, 1),
        ),
      )
      .then(([r]) => r?.cnt ?? 0)
      .catch(() => null),
    db
      .select({ id: clubs.id, name: clubs.name })
      .from(clubMemberships)
      .innerJoin(clubs, eq(clubMemberships.clubId, clubs.id))
      .where(and(eq(clubMemberships.userId, ownerId), eq(clubs.isPublic, true)))
      .catch(() => null),
    db
      .select({ createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, ownerId))
      .limit(1)
      .then(([r]) => r ?? null)
      .catch(() => null),
  ]);

  const proof: StoreSocialProof = {};
  if (followerResult !== null) proof.followerCount = Number(followerResult);
  if (winsResult !== null) proof.cookoffWins = Number(winsResult);
  if (clubResult !== null && clubResult.length > 0) {
    proof.chefClubs = [...clubResult]
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""))
      .map((c) => ({ id: c.id, name: c.name ?? "" }));
  }
  if (ownerResult?.createdAt) {
    proof.memberSince = ownerResult.createdAt.toISOString();
  }
  return proof;
}

type StoreInsert = typeof stores.$inferInsert;
type StoreLayout = NonNullable<StoreInsert["layout"]>;

type StoreUpdateRequestBody = {
  name?: StoreInsert["name"];
  bio?: StoreInsert["bio"];
  theme?: StoreInsert["theme"];
  customization?: Partial<StoreLayout>;
  layout?: StoreInsert["layout"];
};

/**
 * STORE CRUD ROUTER
 * -----------------
 * Handles create, update, publish, and layout editing for user storefronts.
 * Private (requires authentication).
 * Requires Starter tier or higher for store builder access.
 */

// GET /api/stores/user/:userId - Get a user's store.
// Public for PUBLISHED stores (profile pages). An unpublished store is the owner's draft: it is returned only to the
// authenticated owner and is otherwise indistinguishable from "this user has no store".
// NOTE: This route must come BEFORE /:handle to avoid matching conflicts
router.get("/user/:userId", optionalAuth, async (req, res) => {
  try {
    const { userId } = req.params;
    const found = await db.query.stores.findFirst({
      where: eq(stores.userId, userId),
    });
    const store = found && (found.published === true || (req.user as { id?: string } | undefined)?.id === found.userId) ? found : undefined;

    const socialProof = store ? await fetchSocialProof(userId) : undefined;
    res.json({ ok: true, store: store || null, socialProof });
  } catch (error) {
    console.error("Error fetching user store:", error);
    res.status(500).json({ ok: false, error: "Failed to fetch store" });
  }
});

// GET /api/stores/check-handle/:handle - Check if a handle is available
// Must come BEFORE /:handle to avoid being swallowed by that route
router.get("/check-handle/:handle", async (req, res) => {
  try {
    const { handle } = req.params;
    if (!handle || handle.length < 3 || !/^[a-z0-9-]+$/.test(handle)) {
      return res.json({ available: false, reason: "invalid" });
    }
    const existing = await db.query.stores.findFirst({
      where: eq(stores.handle, handle),
    });
    res.json({ available: !existing });
  } catch (error) {
    console.error("Error checking handle:", error);
    res.status(500).json({ available: false, reason: "error" });
  }
});

// GET /api/stores/:handle - Public view of a store (with optional auth)
router.get("/:handle", optionalAuth, async (req, res) => {
  try {
    const { handle } = req.params;
    const store = await db.query.stores.findFirst({
      where: eq(stores.handle, handle),
    });

    if (!store) {
      return res.status(404).json({ ok: false, error: "Store not found" });
    }

    // Check if the requesting user is the store owner
    const isOwner = req.user && req.user.id === store.userId;

    // Only show unpublished stores to the owner
    if (!store.published && !isOwner) {
      return res.status(404).json({ ok: false, error: "Store not available" });
    }

    // reviewRating intentionally omitted — no store_reviews table exists
    const socialProof = await fetchSocialProof(store.userId as string);

    res.json({ ok: true, store, socialProof });
  } catch (error) {
    console.error("Error fetching store:", error);
    res.status(500).json({ ok: false, error: "Failed to fetch store" });
  }
});

// POST /api/stores - Create a store
router.post("/", requireAuth, async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ ok: false, error: "Not authenticated" });
    }

    // Get user's subscription tier from their user record
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, req.user.id))
      .limit(1);

    if (!user) {
      return res.status(404).json({ ok: false, error: "User not found" });
    }

    // Determine subscription tier (free, starter, pro, enterprise)
    // Check both subscriptionTier and subscription fields for backwards compatibility
    const userTier = (user as any).subscription || user.subscriptionTier || "free";

    const { handle, name, bio } = req.body;
    if (!handle || !name) {
      return res.status(400).json({ ok: false, error: "Handle and name required" });
    }

    // Create store — published by default so it is immediately visible
    const [newStore] = await db
      .insert(stores)
      .values({
        userId: req.user.id,
        handle,
        name,
        bio: bio || null,
        published: true,
      })
      .returning();

    res.json({ ok: true, store: newStore });
  } catch (error: any) {
    console.error("[StoreCreate] Error creating store:", {
      message: error.message,
      code: error.code,
      detail: error.detail,
      table: error.table,
      constraint: error.constraint,
      stack: error.stack?.split('\n').slice(0, 5),
    });
    // The driver's `detail` (`Key (user_id)=(...) already exists.`) and SQLSTATE are logged above, never answered
    // (routes/error-detail-sweep.test.ts). stores has two unique keys, so the constraint says which one was hit.
    if (error.code === "23505") {
      if (/user_id/i.test(String(error.constraint ?? ""))) return res.status(400).json({ ok: false, error: "You already have a store" });
      return res.status(400).json({ ok: false, error: "Handle already taken" });
    }
    res.status(500).json({ ok: false, error: hideServerError(req, error, "Failed to create store") });
  }
});

// PATCH /api/stores/:id - Update store details
router.patch("/:id", requireAuth, async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ ok: false, error: "Not authenticated" });
    }

    const { id } = req.params;
    const { name, bio, theme, customization, layout } = req.body as StoreUpdateRequestBody;

    const existing = await db.query.stores.findFirst({
      where: eq(stores.id, id),
    });

    if (!existing || existing.userId !== req.user.id) {
      return res.status(403).json({ ok: false, error: "Not authorized" });
    }

    // Build update object - only include fields that are provided
    const updateData: Partial<Pick<StoreInsert, "name" | "bio" | "theme" | "layout" | "updatedAt">> = {
      updatedAt: new Date(),
    };

    if (name !== undefined) updateData.name = name;
    if (bio !== undefined) updateData.bio = bio;
    if (theme !== undefined) updateData.theme = theme;

    // Support both customization and layout fields
    if (customization !== undefined) {
      const v2 = normalizeStoreLayout(existing.layout);
      const patch =
        customization && typeof customization === "object" && !Array.isArray(customization)
          ? (customization as Record<string, unknown>)
          : {};
      updateData.layout = {
        ...v2,
        customization: { ...v2.customization, ...patch },
      } as StoreInsert["layout"];
    } else if (layout !== undefined) {
      updateData.layout = normalizeStoreLayout(layout) as StoreInsert["layout"];
    }

    // The logo and banner a storefront shows must be ChefSire uploads (lib/member-media-url). Checked on the layout
    // about to be stored, so `customization` and a whole `layout` are held to the same rule; the store's current logo
    // and banner are kept as they are.
    if (updateData.layout !== undefined) {
      const before = normalizeStoreLayout(existing.layout).customization;
      const after = normalizeStoreLayout(updateData.layout).customization;
      const kept = [before.logo, before.bannerImage];
      for (const field of ["logo", "bannerImage"] as const) {
        if (!memberMediaUrlAllowed(after[field], kept)) {
          return res.status(400).json({ ok: false, error: MEMBER_MEDIA_URL_MESSAGE, ...memberMediaUrlRefusal(`customization.${field}`) });
        }
      }
      // The theme colours are interpolated into inline CSS (StoreHeader's `background` gradient, among others), so a
      // "colour" of `transparent), url(https://tracker.example/p.png), linear-gradient(transparent` loaded an outside
      // image on every visit without touching the logo or banner (Codex, #1807). New colours must be a colour; the
      // store's current values, at the same key, are kept as they are.
      const colourKeys = [
        ...STORE_TOKEN_COLOUR_KEYS.map((key) => ["tokens", key] as const),
        ...STORE_LEGACY_COLOUR_KEYS.map((key) => ["colors", key] as const),
      ];
      for (const [group, key] of colourKeys) {
        const value = (after[group] as Record<string, unknown> | undefined)?.[key];
        const stored = (before[group] as Record<string, unknown> | undefined)?.[key];
        if (value === undefined || value === null || value === "" || value === stored) continue;
        if (!isCssColour(value)) {
          return res.status(400).json({ ok: false, error: "Store colours must be a colour, such as #FF6B35.", code: "STORE_COLOUR_INVALID", field: `customization.${group}.${key}` });
        }
      }
    }

    const [updated] = await db
      .update(stores)
      .set(updateData)
      .where(eq(stores.id, id))
      .returning();

    res.json({ ok: true, store: updated });
  } catch (error) {
    console.error("Error updating store:", error);
    res.status(500).json({ ok: false, error: "Failed to update store" });
  }
});

// PATCH /api/stores/:id/layout - Update store builder layout
router.patch("/:id/layout", requireAuth, async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ ok: false, error: "Not authenticated" });
    }

    const { id } = req.params;
    // Accepts { builder: <craft node map or serialized string> }
    const { builder } = req.body as { builder: unknown };

    const existing = await db.query.stores.findFirst({
      where: eq(stores.id, id),
    });

    if (!existing || existing.userId !== req.user.id) {
      return res.status(403).json({ ok: false, error: "Not authorized" });
    }

    const v2 = normalizeStoreLayout(existing.layout);
    const updatedLayout = { ...v2, builder: builder ?? v2.builder };

    const [updated] = await db
      .update(stores)
      .set({
        layout: updatedLayout as StoreInsert["layout"],
        updatedAt: new Date(),
      })
      .where(eq(stores.id, id))
      .returning();

    res.json({ ok: true, store: updated });
  } catch (error) {
    console.error("Error updating layout:", error);
    res.status(500).json({ ok: false, error: "Failed to update layout" });
  }
});

// PATCH /api/stores/:id/publish - Toggle published status
router.patch("/:id/publish", requireAuth, async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ ok: false, error: "Not authenticated" });
    }

    const { id } = req.params;
    const { published } = req.body;

    const existing = await db.query.stores.findFirst({
      where: eq(stores.id, id),
    });

    if (!existing || existing.userId !== req.user.id) {
      return res.status(403).json({ ok: false, error: "Not authorized" });
    }

    const [updated] = await db
      .update(stores)
      .set({
        published: published ?? !existing.published,
        updatedAt: new Date(),
      })
      .where(eq(stores.id, id))
      .returning();

    res.json({ ok: true, store: updated });
  } catch (error) {
    console.error("Error publishing store:", error);
    res.status(500).json({ ok: false, error: "Failed to update publish status" });
  }
});

// GET /api/stores/:id/stats - Get store statistics (views, sales, revenue)
router.get("/:id/stats", requireAuth, async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ ok: false, error: "Not authenticated" });
    }

    const { id } = req.params;

    // Verify ownership
    const store = await db.query.stores.findFirst({
      where: eq(stores.id, id),
    });

    if (!store || store.userId !== req.user.id) {
      return res.status(403).json({ ok: false, error: "Not authorized" });
    }

    // Get sales count and revenue from orders
    const salesData = await db
      .select({
        totalSales: count(orders.id),
        totalRevenue: sum(orders.sellerAmount),
      })
      .from(orders)
      .where(and(
        eq(orders.sellerId, store.userId),
        verifiedMarketplaceEarningWhere(orders),
      ));

    const stats = {
      totalViews: store.viewCount || 0,
      totalSales: salesData[0]?.totalSales || 0,
      totalRevenue: parseFloat(salesData[0]?.totalRevenue || "0"),
    };

    res.json({ ok: true, stats });
  } catch (error) {
    console.error("Error fetching store stats:", error);
    res.status(500).json({ ok: false, error: "Failed to fetch stats" });
  }
});

// PATCH /api/stores/:id/increment-view - Increment view count
router.patch("/:id/increment-view", async (req, res) => {
  try {
    const { id } = req.params;

    await db
      .update(stores)
      .set({
        viewCount: sql`${stores.viewCount} + 1`,
      })
      .where(eq(stores.id, id));

    res.json({ ok: true });
  } catch (error) {
    console.error("Error incrementing view count:", error);
    res.status(500).json({ ok: false, error: "Failed to increment view count" });
  }
});

export default router;
