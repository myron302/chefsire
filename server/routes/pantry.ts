// server/routes/pantry.ts
import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { randomUUID } from "crypto";
import { ensureHouseholdSchema } from "./pantry/household-schema";
import { getHouseholdInfoForUser, makeInviteCode } from "./pantry/household-utils";
import { parseDaysWithDefault, parseOptionalDateTime, parseOptionalQuantity } from "./pantry/parsers";
import {
  householdCreateSchema,
  householdInviteSchema,
  householdJoinSchema,
  householdLeaveSchema,
  householdResolveDuplicatesSchema,
  legacyPantryItemSchema,
  pantryItemSchema,
  pantryItemUpdateSchema,
  pantrySuggestionsQuerySchema,
} from "./pantry/schemas";
import { serializeHouseholdInviteRow, serializeHouseholdPayload } from "./pantry/serializers";
import {
  getUserDisplayName,
  isHouseholdManagerRole,
  partitionPersonalItemsForHouseholdSync,
} from "./pantry/feature-helpers";
import { storage } from "../storage";
import { requireAuth } from "../middleware/auth";
import { resolveSelfUserId } from "../lib/self-scope";
import {
  sendHouseholdInviteNotification,
  sendHouseholdInviteAcceptedNotification,
} from "../services/notification-service";
import { hideServerError } from "../lib/server-error";

const r = Router();

/**
 * Pantry endpoints (user-id based; no session dependency).
 */

// Session-based endpoints (get user ID from session)
// Get current user's pantry
r.get("/items", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    const items = await storage.getPantryItems(userId);
    res.json({ items }); // Wrap in object to match frontend expectations
  } catch (error) {
    console.error("pantry/items/list error", error);
    res.status(500).json({ message: "Failed to fetch pantry items" });
  }
});

// Add item to current user's pantry
r.post("/items", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    const body = pantryItemSchema.parse(req.body);
    const quantityNum = parseOptionalQuantity(body.quantity);

    const created = await storage.addPantryItem(userId, {
      name: body.name,
      category: body.category,
      quantity: quantityNum,
      unit: body.unit,
      expirationDate: parseOptionalDateTime(body.expirationDate),
      notes: body.notes,
    });

    res.status(201).json(created);
  } catch (error: any) {
    if (error?.issues) return res.status(400).json({ message: "Invalid item", errors: error.issues });
    console.error("pantry/items/add error", error);
    res.status(500).json({ message: "Failed to add pantry item" });
  }
});

// Get expiring items for current user
r.get("/expiring-soon", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    const days = parseDaysWithDefault(req.query.days, 7);
    const items = await storage.getExpiringItems(userId, days);
    res.json({ items }); // Wrap in object to match frontend expectations
  } catch (error) {
    console.error("pantry/expiring-soon error", error);
    res.status(500).json({ message: "Failed to fetch expiring items" });
  }
});

// Delete pantry item by ID
r.delete("/items/:itemId", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    const ownership = await db.execute(sql`
      SELECT id
      FROM pantry_items
      WHERE id = ${req.params.itemId} AND user_id = ${userId}
      LIMIT 1
    `);
    if (!(ownership as any)?.rows?.[0]?.id) {
      return res.status(404).json({ message: "Pantry item not found" });
    }

    const ok = await storage.deletePantryItem(req.params.itemId);
    if (!ok) return res.status(404).json({ message: "Pantry item not found" });
    res.json({ message: "Pantry item deleted" });
  } catch (error) {
    console.error("pantry/items/delete error", error);
    res.status(500).json({ message: "Failed to delete pantry item" });
  }
});

// User-ID based endpoints (for backwards compatibility)
// Get the signed-in user's pantry. The path id is only the actor (or "me"); see lib/self-scope.
r.get("/users/:id/pantry", requireAuth, async (req, res) => {
  try {
    const userId = resolveSelfUserId(req, res, req.params.id);
    if (!userId) return;
    const items = await storage.getPantryItems(userId);
    res.json({ pantryItems: items, total: items.length });
  } catch (error) {
    console.error("pantry/list error", error);
    res.status(500).json({ message: "Failed to fetch pantry items" });
  }
});

// Add pantry item
r.post("/users/:id/pantry", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });
    if (userId !== req.params.id) return res.status(403).json({ message: "Forbidden" });

    const body = legacyPantryItemSchema.parse(req.body);
    const created = await storage.addPantryItem(req.params.id, {
      name: body.name,
      category: body.category,
      quantity: body.quantity,
      unit: body.unit,
      expirationDate: parseOptionalDateTime(body.expirationDate),
      notes: body.notes,
    });

    res.status(201).json({ message: "Pantry item added", item: created });
  } catch (error: any) {
    if (error?.issues) return res.status(400).json({ message: "Invalid item", errors: error.issues });
    console.error("pantry/add error", error);
    res.status(500).json({ message: "Failed to add pantry item" });
  }
});

// Update pantry item
r.put("/pantry/:itemId", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    const ownership = await db.execute(sql`
      SELECT id
      FROM pantry_items
      WHERE id = ${req.params.itemId} AND user_id = ${userId}
      LIMIT 1
    `);
    if (!(ownership as any)?.rows?.[0]?.id) {
      return res.status(404).json({ message: "Pantry item not found" });
    }

    const body = pantryItemUpdateSchema.parse(req.body);
    const quantityNum = parseOptionalQuantity(body.quantity);

    const updated = await storage.updatePantryItem(req.params.itemId, {
      name: body.name,
      category: body.category,
      quantity: quantityNum,
      unit: body.unit,
      location: body.location,
      expirationDate: parseOptionalDateTime(body.expirationDate),
      notes: body.notes,
      isRunningLow: body.isRunningLow,
    });

    if (!updated) return res.status(404).json({ message: "Pantry item not found" });
    res.json({ message: "Pantry item updated", item: updated });
  } catch (error: any) {
    if (error?.issues) return res.status(400).json({ message: "Invalid update", errors: error.issues });
    console.error("pantry/update error", error);
    res.status(500).json({ message: "Failed to update pantry item" });
  }
});

// Delete pantry item
r.delete("/pantry/:itemId", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    const ownership = await db.execute(sql`
      SELECT id
      FROM pantry_items
      WHERE id = ${req.params.itemId} AND user_id = ${userId}
      LIMIT 1
    `);
    if (!(ownership as any)?.rows?.[0]?.id) {
      return res.status(404).json({ message: "Pantry item not found" });
    }

    const ok = await storage.deletePantryItem(req.params.itemId);
    if (!ok) return res.status(404).json({ message: "Pantry item not found" });
    res.json({ message: "Pantry item deleted" });
  } catch (error) {
    console.error("pantry/delete error", error);
    res.status(500).json({ message: "Failed to delete pantry item" });
  }
});

// Expiring soon
r.get("/users/:id/pantry/expiring", requireAuth, async (req, res) => {
  try {
    const userId = resolveSelfUserId(req, res, req.params.id);
    if (!userId) return;
    const days = Number(req.query.days ?? 7);
    const items = await storage.getExpiringItems(userId, parseDaysWithDefault(req.query.days, 7));
    res.json({ expiringItems: items, daysAhead: days, total: items.length });
  } catch (error) {
    console.error("pantry/expiring error", error);
    res.status(500).json({ message: "Failed to fetch expiring items" });
  }
});

// Pantry-based recipe suggestions
r.get("/users/:id/pantry/recipe-suggestions", requireAuth, async (req, res) => {
  try {
    const userId = resolveSelfUserId(req, res, req.params.id);
    if (!userId) return;
    const opts = pantrySuggestionsQuerySchema.parse(req.query);

    const suggestions = await storage.getRecipesFromPantryItems(userId, opts);
    res.json({
      suggestions,
      options: opts,
      total: suggestions.length,
      message:
        suggestions.length === 0
          ? "No matches yet. Try adding more items to your pantry."
          : undefined,
    });
  } catch (e: any) {
    if (e?.issues) return res.status(400).json({ message: "Invalid parameters", errors: e.issues });
    console.error("pantry/suggestions error", e);
    res.status(500).json({ message: "Failed to get suggestions" });
  }
});

/* =========================
 * Household pantry (shared pantry)
 * Used by /pantry/household page
 * Endpoints:
 *  - GET    /api/pantry/household
 *  - POST   /api/pantry/household          { name }
 *  - POST   /api/pantry/household/join     { inviteCode }
 *  - POST   /api/pantry/household/leave    { householdId? }  (if omitted, leaves all)
 * ========================= */

/**
 * GET /api/pantry/household
 * Returns the household for the current user (or null).
 */
r.get("/household", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    await ensureHouseholdSchema();

    const householdInfo = await getHouseholdInfoForUser(userId);

    if (!householdInfo) {
      return res.json({ household: null, userRole: null, members: [] });
    }

    // Restructure to match frontend expectations
    res.json(serializeHouseholdPayload(householdInfo));
  } catch (e: any) {
    console.error("pantry/household get error", e);
    res.status(500).json({ message: hideServerError(req, e, "Failed to load household") });
  }
});

/**
 * POST /api/pantry/household
 * Create household (current user becomes owner)
 */
r.post("/household", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    await ensureHouseholdSchema();

    const body = householdCreateSchema.parse(req.body);

    // Clean up any stale memberships (household deleted but member row still exists)
    await db.execute(sql`
      DELETE FROM pantry_household_members m
      WHERE m.user_id = ${userId}
        AND NOT EXISTS (SELECT 1 FROM pantry_households h WHERE h.id = m.household_id);
    `);

    // If user already in a household, block creating another
    const existing = await db.execute(sql`
      SELECT household_id FROM pantry_household_members WHERE user_id = ${userId} LIMIT 1;
    `);
    if ((existing as any)?.rows?.[0]?.household_id) {
      return res.status(400).json({
        message: "Create failed, you are already in a household. leave it before creating a new one",
      });
    }

    const hid = randomUUID();
    const inviteCode = makeInviteCode();

    await db.execute(sql`
      INSERT INTO pantry_households (id, name, owner_id, invite_code)
      VALUES (${hid}, ${body.name}, ${userId}, ${inviteCode});
    `);

    await db.execute(sql`
      INSERT INTO pantry_household_members (id, household_id, user_id, role)
      VALUES (${randomUUID()}, ${hid}, ${userId}, 'owner')
      ON CONFLICT (household_id, user_id) DO NOTHING;
    `);

    const householdInfo = await getHouseholdInfoForUser(userId);
    if (!householdInfo) {
      return res.status(500).json({ message: "Failed to retrieve created household" });
    }

    // Return same structure as GET /household
    res.json(serializeHouseholdPayload(householdInfo));
  } catch (e: any) {
    if (e?.issues) return res.status(400).json({ message: "Invalid input", errors: e.issues });
    console.error("pantry/household create error", e);
    res.status(500).json({ message: hideServerError(req, e, "Failed to create household") });
  }
});

/**
 * POST /api/pantry/household/join
 */
r.post("/household/join", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    await ensureHouseholdSchema();

    const body = householdJoinSchema.parse(req.body);

    // Clean stale memberships
    await db.execute(sql`
      DELETE FROM pantry_household_members m
      WHERE m.user_id = ${userId}
        AND NOT EXISTS (SELECT 1 FROM pantry_households h WHERE h.id = m.household_id);
    `);

    // Block if already in a household
    const existing = await db.execute(sql`
      SELECT household_id FROM pantry_household_members WHERE user_id = ${userId} LIMIT 1;
    `);
    if ((existing as any)?.rows?.[0]?.household_id) {
      return res.status(400).json({
        message: "Join failed, you are already in a household. leave it before joining another one",
      });
    }

    const found = await db.execute(sql`
      SELECT id FROM pantry_households WHERE invite_code = ${body.inviteCode} LIMIT 1;
    `);
    const hid = (found as any)?.rows?.[0]?.id;
    if (!hid) return res.status(404).json({ message: "Invalid invite code" });

    await db.execute(sql`
      INSERT INTO pantry_household_members (id, household_id, user_id, role)
      VALUES (${randomUUID()}, ${String(hid)}, ${userId}, 'member')
      ON CONFLICT (household_id, user_id) DO NOTHING;
    `);

    const householdInfo = await getHouseholdInfoForUser(userId);
    if (!householdInfo) {
      return res.status(500).json({ message: "Failed to retrieve household after joining" });
    }

    // Return same structure as GET /household
    res.json(serializeHouseholdPayload(householdInfo));
  } catch (e: any) {
    if (e?.issues) return res.status(400).json({ message: "Invalid input", errors: e.issues });
    console.error("pantry/household join error", e);
    res.status(500).json({ message: hideServerError(req, e, "Failed to join household") });
  }
});

/**
 * POST /api/pantry/household/leave
 * If householdId is omitted, leaves ALL households the user belongs to.
 * (This fixes cases where multiple membership rows exist.)
 */
r.post("/household/leave", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    await ensureHouseholdSchema();

    const body = householdLeaveSchema?.parse(req.body ?? {}) as any;
    const targetHouseholdId = body?.householdId ? String(body.householdId) : null;

    const mems = await db.execute(sql`
      SELECT m.household_id, m.role
      FROM pantry_household_members m
      WHERE m.user_id = ${userId}
      ${targetHouseholdId ? sql`AND m.household_id = ${targetHouseholdId}` : sql``}
    `);

    const rows = ((mems as any)?.rows || []) as any[];
    if (rows.length === 0) return res.json({ ok: true });

    // If user is owner in any household that still has other members, block leaving that household.
    for (const r0 of rows) {
      const hid = String(r0.household_id);
      const role = String(r0.role || "member");
      if (role === "owner") {
        const others = await db.execute(sql`
          SELECT COUNT(*)::int AS c
          FROM pantry_household_members
          WHERE household_id = ${hid} AND user_id <> ${userId};
        `);
        const c = Number((others as any)?.rows?.[0]?.c || 0);
        if (c > 0) {
          return res.status(400).json({
            message: "Owners can't leave while other members are in the household. Remove members first.",
          });
        }
      }
    }

    // For owner households with no others, delete the household (will cascade members)
    for (const r0 of rows) {
      const hid = String(r0.household_id);
      const role = String(r0.role || "member");
      if (role === "owner") {
        await db.execute(sql`DELETE FROM pantry_households WHERE id = ${hid};`);
      }
    }

    // Delete membership rows for user (for the target household or all)
    await db.execute(sql`
      DELETE FROM pantry_household_members
      WHERE user_id = ${userId}
      ${targetHouseholdId ? sql`AND household_id = ${targetHouseholdId}` : sql``}
    `);

    res.json({ ok: true });
  } catch (e: any) {
    if (e?.issues) return res.status(400).json({ message: "Invalid input", errors: e.issues });
    console.error("pantry/household leave error", e);
    res.status(500).json({ message: hideServerError(req, e, "Failed to leave household") });
  }
});

/**
 * POST /api/pantry/household/invite
 * Invite a user by email or userId
 * Body: { emailOrUserId: string }
 */
r.post("/household/invite", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    await ensureHouseholdSchema();

    const body = householdInviteSchema.parse(req.body);
    const emailOrUserId = body.emailOrUserId.trim();

    // Get inviter's household
    const myHousehold = await getHouseholdInfoForUser(userId);
    if (!myHousehold) {
      return res.status(400).json({ message: "You are not in a household" });
    }

    // Check if inviter is owner or admin
    if (!isHouseholdManagerRole(myHousehold.myRole)) {
      return res.status(403).json({ message: "Only owners and admins can invite members" });
    }

    // Find the target user by email, userId, or username
    const userSearch = await db.execute(sql`
      SELECT id, username
      FROM users
      WHERE id = ${emailOrUserId} OR email = ${emailOrUserId} OR username = ${emailOrUserId}
      LIMIT 1
    `);
    const targetUser = (userSearch as any)?.rows?.[0];
    if (!targetUser?.id) {
      return res.status(404).json({
        message: "User not found with that email, username, or ID",
        details: `Searched for: "${emailOrUserId}"`,
      });
    }

    const targetUserId = String(targetUser.id);

    // Check if target user is already in a household
    const targetHousehold = await getHouseholdInfoForUser(targetUserId);
    if (targetHousehold) {
      return res.status(400).json({
        message: `${getUserDisplayName(targetUser)} is already in a household`,
      });
    }

    // Check if there's already a pending invite
    const existingInvite = await db.execute(sql`
      SELECT id, status FROM pantry_household_invites
      WHERE household_id = ${myHousehold.id} AND invited_user_id = ${targetUserId}
      LIMIT 1
    `);
    const existing = (existingInvite as any)?.rows?.[0];
    if (existing && existing.status === 'pending') {
      return res.status(400).json({
        message: `${getUserDisplayName(targetUser)} already has a pending invite`,
      });
    }

    // Create pending invite instead of auto-adding
    await db.execute(sql`
      INSERT INTO pantry_household_invites (id, household_id, invited_user_id, invited_by_user_id, status)
      VALUES (${randomUUID()}, ${myHousehold.id}, ${targetUserId}, ${userId}, 'pending')
      ON CONFLICT (household_id, invited_user_id)
      DO UPDATE SET status = 'pending', invited_by_user_id = ${userId}, created_at = now()
    `);

    // Send notification to invited user
    const inviter = await db.execute(sql`
      SELECT username, avatar FROM users WHERE id = ${userId} LIMIT 1
    `);
    const inviterUser = (inviter as any)?.rows?.[0];

    if (inviterUser) {
      sendHouseholdInviteNotification(
        targetUserId,
        userId,
        inviterUser.username,
        inviterUser.avatar,
        myHousehold.name
      );
    }

    res.json({
      ok: true,
      message: `Invite sent to ${getUserDisplayName(targetUser)}`,
      // Never the email: any member can create a household and become its owner, so returning it turned any username or id into
      // that member's email address (2026-12-25, `…KhTCM4`).
      user: {
        id: targetUser.id,
        username: targetUser.username,
      },
    });
  } catch (e: any) {
    if (e?.issues) return res.status(400).json({ message: "Invalid input", errors: e.issues });
    console.error("pantry/household invite error", e);
    res.status(500).json({ message: hideServerError(req, e, "Failed to invite user") });
  }
});

/**
 * GET /api/pantry/household/invites
 * Get pending invites for the current user
 */
r.get("/household/invites", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    await ensureHouseholdSchema();

    const invites = await db.execute(sql`
      SELECT
        i.id,
        i.household_id,
        i.status,
        i.created_at,
        h.name AS household_name,
        u.username AS invited_by_username
      FROM pantry_household_invites i
      JOIN pantry_households h ON h.id = i.household_id
      JOIN users u ON u.id = i.invited_by_user_id
      WHERE i.invited_user_id = ${userId} AND i.status = 'pending'
      ORDER BY i.created_at DESC
    `);

    const rows = (invites as any)?.rows || [];
    res.json({
      invites: rows.map(serializeHouseholdInviteRow),
    });
  } catch (e: any) {
    console.error("pantry/household/invites get error", e);
    res.status(500).json({ message: hideServerError(req, e, "Failed to fetch invites") });
  }
});

/**
 * POST /api/pantry/household/invites/:inviteId/accept
 * Accept a household invite
 */
r.post("/household/invites/:inviteId/accept", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    await ensureHouseholdSchema();

    const inviteId = req.params.inviteId;

    // Get the invite
    const inviteResult = await db.execute(sql`
      SELECT id, household_id, invited_user_id, status
      FROM pantry_household_invites
      WHERE id = ${inviteId} AND invited_user_id = ${userId}
      LIMIT 1
    `);
    const invite = (inviteResult as any)?.rows?.[0];

    if (!invite) {
      return res.status(404).json({ message: "Invite not found" });
    }

    if (invite.status !== 'pending') {
      return res.status(400).json({ message: "Invite is no longer pending" });
    }

    // Check if user is already in a household
    const existingHousehold = await getHouseholdInfoForUser(userId);
    if (existingHousehold) {
      return res.status(400).json({ message: "You are already in a household. Leave it first." });
    }

    const householdId = String(invite.household_id);

    // Add user to household
    await db.execute(sql`
      INSERT INTO pantry_household_members (id, household_id, user_id, role)
      VALUES (${randomUUID()}, ${householdId}, ${userId}, 'member')
      ON CONFLICT (household_id, user_id) DO NOTHING
    `);

    // Mark invite as accepted
    await db.execute(sql`
      UPDATE pantry_household_invites
      SET status = 'accepted'
      WHERE id = ${inviteId}
    `);

    // Get invite details to send notification to inviter
    const inviteDetails = await db.execute(sql`
      SELECT i.invited_by_user_id, h.name as household_name
      FROM pantry_household_invites i
      JOIN pantry_households h ON h.id = i.household_id
      WHERE i.id = ${inviteId}
      LIMIT 1
    `);
    const details = (inviteDetails as any)?.rows?.[0];

    // Get accepter user info
    const accepter = await db.execute(sql`
      SELECT username, avatar FROM users WHERE id = ${userId} LIMIT 1
    `);
    const accepterUser = (accepter as any)?.rows?.[0];

    if (details && accepterUser) {
      sendHouseholdInviteAcceptedNotification(
        details.invited_by_user_id,
        userId,
        accepterUser.username,
        accepterUser.avatar,
        details.household_name
      );
    }

    res.json({ ok: true, message: "Invite accepted" });
  } catch (e: any) {
    console.error("pantry/household/invites/accept error", e);
    res.status(500).json({ message: hideServerError(req, e, "Failed to accept invite") });
  }
});

/**
 * POST /api/pantry/household/invites/:inviteId/decline
 * Decline a household invite
 */
r.post("/household/invites/:inviteId/decline", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    await ensureHouseholdSchema();

    const inviteId = req.params.inviteId;

    // Verify the invite exists and belongs to this user
    const inviteResult = await db.execute(sql`
      SELECT id, invited_user_id, status
      FROM pantry_household_invites
      WHERE id = ${inviteId} AND invited_user_id = ${userId}
      LIMIT 1
    `);
    const invite = (inviteResult as any)?.rows?.[0];

    if (!invite) {
      return res.status(404).json({ message: "Invite not found" });
    }

    if (invite.status !== 'pending') {
      return res.status(400).json({ message: "Invite is no longer pending" });
    }

    // Mark invite as declined
    await db.execute(sql`
      UPDATE pantry_household_invites
      SET status = 'declined'
      WHERE id = ${inviteId}
    `);

    res.json({ ok: true, message: "Invite declined" });
  } catch (e: any) {
    console.error("pantry/household/invites/decline error", e);
    res.status(500).json({ message: hideServerError(req, e, "Failed to decline invite") });
  }
});

/**
 * DELETE /api/pantry/household/members/:userId
 * Remove a member from the household (owner/admin only)
 */
r.delete("/household/members/:userId", requireAuth, async (req, res) => {
  try {
    const currentUserId = req.user?.id;
    if (!currentUserId) return res.status(401).json({ message: "Not authenticated" });

    await ensureHouseholdSchema();

    const targetUserId = req.params.userId;

    // Get current user's household and role
    const myHousehold = await getHouseholdInfoForUser(currentUserId);
    if (!myHousehold) {
      return res.status(400).json({ message: "You are not in a household" });
    }

    // Check if current user is owner or admin
    if (!isHouseholdManagerRole(myHousehold.myRole)) {
      return res.status(403).json({ message: "Only owners and admins can remove members" });
    }

    // Check if target user is in the same household
    const targetMember = myHousehold.members.find(m => m.userId === targetUserId);
    if (!targetMember) {
      return res.status(404).json({ message: "User is not a member of this household" });
    }

    // Prevent removing the owner
    if (targetMember.role === "owner") {
      return res.status(400).json({ message: "Cannot remove the household owner" });
    }

    // Remove the member
    await db.execute(sql`
      DELETE FROM pantry_household_members
      WHERE household_id = ${myHousehold.id} AND user_id = ${targetUserId}
    `);

    res.json({ ok: true, message: "Member removed from household" });
  } catch (e: any) {
    console.error("pantry/household/members/remove error", e);
    res.status(500).json({ message: hideServerError(req, e, "Failed to remove member") });
  }
});

/**
 * POST /api/pantry/household/sync
 * Move user's personal pantry items into the household pantry
 */
r.post("/household/sync", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    await ensureHouseholdSchema();

    // Get user's household
    const myHousehold = await getHouseholdInfoForUser(userId);
    if (!myHousehold) {
      return res.status(400).json({ message: "You are not in a household" });
    }

    // Get user's personal pantry items (not already in a household)
    const personalItems = await db.execute(sql`
      SELECT id, name, category, quantity, unit
      FROM pantry_items
      WHERE user_id = ${userId} AND household_id IS NULL
    `);

    const items = (personalItems as any)?.rows || [];

    if (items.length === 0) {
      return res.json({ ok: true, moved: 0, duplicates: [] });
    }

    // Check for duplicates (items with same name already in household)
    const householdItems = await db.execute(sql`
      SELECT id, name, category, quantity, unit
      FROM pantry_items
      WHERE household_id = ${myHousehold.id}
    `);

    const existingItems = (householdItems as any)?.rows || [];
    const { duplicates, itemsToMove } = partitionPersonalItemsForHouseholdSync(items, existingItems);

    // Move non-duplicate items to household
    if (itemsToMove.length > 0) {
      for (const movedId of itemsToMove) {
        const itemId = String(movedId); // an id read from pantry_items above, never SQL (raw-sql-catalog)
        await db.execute(sql`
          UPDATE pantry_items
          SET household_id = ${myHousehold.id}
          WHERE id = ${itemId}
            AND user_id = ${userId}
            AND household_id IS NULL
        `);
      }
    }

    res.json({
      ok: true,
      moved: itemsToMove.length,
      duplicates,
    });
  } catch (e: any) {
    console.error("pantry/household/sync error", e);
    res.status(500).json({ message: hideServerError(req, e, "Failed to sync pantry") });
  }
});

/**
 * POST /api/pantry/household/resolve-duplicates
 * Resolve duplicate items after sync
 * Body: { decisions: [{ incomingId, existingId, action: "merge" | "keepBoth" | "discardIncoming" }] }
 */
r.post("/household/resolve-duplicates", requireAuth, async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });

    await ensureHouseholdSchema();

    const myHousehold = await getHouseholdInfoForUser(userId);
    if (!myHousehold) {
      return res.status(400).json({ message: "You are not in a household" });
    }

    const body = householdResolveDuplicatesSchema.parse(req.body);

    let merged = 0;
    let discarded = 0;
    let kept = 0;

    for (const decision of body.decisions) {
      const existingResult = await db.execute(sql`
        SELECT id
        FROM pantry_items
        WHERE id = ${decision.existingId} AND household_id = ${myHousehold.id}
        LIMIT 1
      `);
      if (!(existingResult as any)?.rows?.[0]?.id) {
        return res.status(404).json({ message: "Pantry item not found" });
      }

      const incomingResult = await db.execute(sql`
        SELECT id
        FROM pantry_items
        WHERE id = ${decision.incomingId}
          AND (
            household_id = ${myHousehold.id}
            OR (household_id IS NULL AND user_id = ${userId})
          )
        LIMIT 1
      `);
      if (!(incomingResult as any)?.rows?.[0]?.id) {
        return res.status(404).json({ message: "Pantry item not found" });
      }

      if (decision.action === "merge") {
        // Merge quantities if both have them
        const existing = await db.execute(sql`
          SELECT quantity, unit FROM pantry_items WHERE id = ${decision.existingId} LIMIT 1
        `);
        const incoming = await db.execute(sql`
          SELECT quantity, unit FROM pantry_items WHERE id = ${decision.incomingId} LIMIT 1
        `);

        const existingRow = (existing as any)?.rows?.[0];
        const incomingRow = (incoming as any)?.rows?.[0];

        if (existingRow && incomingRow && existingRow.quantity && incomingRow.quantity) {
          const newQuantity = Number(existingRow.quantity) + Number(incomingRow.quantity);
          await db.execute(sql`
            UPDATE pantry_items
            SET quantity = ${newQuantity}
            WHERE id = ${decision.existingId}
          `);
        }

        // Delete the incoming item
        await db.execute(sql`
          DELETE FROM pantry_items
          WHERE id = ${decision.incomingId}
            AND (
              household_id = ${myHousehold.id}
              OR (household_id IS NULL AND user_id = ${userId})
            )
        `);
        merged++;
      } else if (decision.action === "keepBoth") {
        // Move incoming item to household
        await db.execute(sql`
          UPDATE pantry_items
          SET household_id = ${myHousehold.id}
          WHERE id = ${decision.incomingId}
            AND household_id IS NULL
            AND user_id = ${userId}
        `);
        kept++;
      } else if (decision.action === "discardIncoming") {
        // Delete the incoming item
        await db.execute(sql`
          DELETE FROM pantry_items
          WHERE id = ${decision.incomingId}
            AND (
              household_id = ${myHousehold.id}
              OR (household_id IS NULL AND user_id = ${userId})
            )
        `);
        discarded++;
      }
    }

    res.json({ ok: true, merged, discarded, kept });
  } catch (e: any) {
    if (e?.issues) return res.status(400).json({ message: "Invalid input", errors: e.issues });
    console.error("pantry/household/resolve-duplicates error", e);
    res.status(500).json({ message: hideServerError(req, e, "Failed to resolve duplicates") });
  }
});


export default r;
