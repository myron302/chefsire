import { validateTrigramSearch } from "../lib/search-trigram";
// server/routes/users.ts
import { Router } from "express";
import { isFirstPartyUpload, normalizeR2PublicBase } from "@shared/image-source-policy";
import { z } from "zod";
import { storage, UsernameInvalidError } from "../storage";
import { requireAuth, optionalAuth } from "../middleware";
import { resolveSelfUserId } from "../lib/self-scope";
import { serializeAuthenticatedUser } from "../serializers/authenticated-user";
import { normalizePhone } from "../../shared/phone";
import { AccountStatusError, deactivateOwnAccount, isAccountHidden } from "../lib/account-status";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { startNutritionTrialResponse } from "../lib/nutrition-entitlement";
import { serviceLocationCoordinates } from "./google";
import { serializePublicUser } from "../serializers/public-user";
import { decodeInlineImage, inlineAvatarVersion, isInlineImageDataUri, publicAvatarValue } from "../lib/inline-avatar";
import { memberMediaUrlAllowed, memberMediaUrlRefusal } from "../lib/member-media-url";
import { effectiveMarketplaceTier, effectiveSubscriptionPresentation } from "../lib/subscription-security";

const r = Router();

/** Longest display name or specialty a member may set; the catering profile's limit for the same columns. */
const PROFILE_TEXT_MAX = 100;

/**
 * NOTE: This router is mounted at:
 *   app.use("/api/users", usersRouter)
 * So all paths below are RELATIVE (e.g. "/:id", not "/users/:id").
 */

/* ------------------------------------------------------------------ */
/* Users & profile basics                                              */
/* ------------------------------------------------------------------ */

/**
 * GET /api/users/search
 * Search for users by username, displayName, bio, or specialty
 */
r.get("/search", validateTrigramSearch, async (req, res) => {
  try {
    const query = typeof req.query.q === "string" ? req.query.q : "";
    const limit = typeof req.query.limit === "string"
      ? parseInt(req.query.limit, 10)
      : 20;

    if (!query || query.trim().length === 0) {
      return res.json({ users: [] });
    }

    const users = await storage.searchUsers(query.trim(), limit);

    // Remove sensitive fields
    const sanitizedUsers = users.map(serializePublicUser);

    res.json({ users: sanitizedUsers });
  } catch (error) {
    console.error("GET /users/search error", error);
    res.status(500).json({ message: "Failed to search users" });
  }
});

/**
 * GET /api/users/:id/avatar
 * Serves a legacy inline (base64) avatar as a normal image so responses can reference it by URL instead of
 * embedding megabytes of base64. Avatars are already part of the public profile. Stored data is not changed.
 */
r.get("/:id/avatar", async (req, res) => {
  try {
    const user = await storage.getUser(req.params.id);
    const avatar = user?.avatar;
    if (!user || !avatar) return res.status(404).end();
    if (!isInlineImageDataUri(avatar)) {
      // Already a real URL: redirect only to a ChefSire upload. Until 2026-12-20 this followed ANY https avatar, which let an outside
      // address stored before #1807 reach a viewer's browser through a first-party path (shared/image-source-policy.ts).
      if (isFirstPartyUpload(avatar, normalizeR2PublicBase(process.env.R2_PUBLIC_BASE_URL))) return res.redirect(302, avatar);
      return res.status(404).end();
    }
    const decoded = decodeInlineImage(avatar);
    if (!decoded) return res.status(404).end();
    const version = inlineAvatarVersion(avatar);
    const etag = `"${version}"`;
    res.setHeader("ETag", etag);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Cache-Control",
      req.query.v === version ? "public, max-age=31536000, immutable" : "public, max-age=300",
    );
    if (req.headers["if-none-match"] === etag) return res.status(304).end();
    res.type(decoded.contentType).send(decoded.body);
  } catch (error) {
    console.error("Error serving avatar:", error);
    res.status(500).end();
  }
});

r.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    // Try UUID lookup first, then fall back to username lookup
    // This lets /profile/:username work without a separate route
    let user = await storage.getUser(id);
    if (!user) {
      user = await storage.getUserByUsername(id);
    }
    // A suspended account's profile is hidden, answered exactly like a missing one.
    if (!user || (await isAccountHidden(user.id))) return res.status(404).json({ message: "User not found" });
    res.json(serializePublicUser(user));
  } catch (error) {
    console.error("GET /users/:id error", error);
    res.status(500).json({ message: "Failed to fetch user" });
  }
});

r.get("/username/:username", async (req, res) => {
  try {
    const user = await storage.getUserByUsername(req.params.username);
    // A suspended account's profile is hidden, answered exactly like a missing one.
    if (!user || (await isAccountHidden(user.id))) return res.status(404).json({ message: "User not found" });
    res.json(serializePublicUser(user));
  } catch (error) {
    console.error("GET /users/username/:username error", error);
    res.status(500).json({ message: "Failed to fetch user" });
  }
});

/*
 * There is deliberately no `POST /` here. Account creation is `POST /api/auth/signup` (routes/auth.ts) and the OAuth
 * strategies only -- an unauthenticated create on this router stored the caller's password unhashed, returned the whole
 * row, and skipped verification and the signup limiter (CS-CL-04). Do not add one back.
 */

r.put("/:id", requireAuth, async (req, res) => {
  try {
    // Security: users can only update their own profile
    if ((req.user as { id: string }).id !== req.params.id) {
      return res.status(403).json({ message: "You can only update your own profile" });
    }

    const schema = z.object({
      username: z.string().optional(),
      displayName: z.string().optional(),
      bio: z.string().max(500).optional(),
      avatar: z.string().optional(),
      isPrivate: z.boolean().optional(),
      specialty: z.string().optional(),
      isChef: z.boolean().optional(),
      // Blank or null removes the phone; anything else must be a valid number.
      phone: z.string().max(32).nullable().optional(),
    });
    const { phone, username, ...profile } = schema.parse(req.body);
    const body: Record<string, unknown> = { ...profile };
    // Display name and specialty: catering's limit for the same two columns (routes/catering.ts), trimmed. They had none here, so one
    // member's display name could be ~2 MB (the JSON body limit) and ride along on every feed card, comment and DM that shows them. A
    // value equal to the one stored is kept exactly as it is, as the username is, so a member whose existing value is longer can still
    // save their other fields: the settings page always sends the display name back.
    if (profile.displayName !== undefined || profile.specialty !== undefined) {
      const current = await storage.getUser(req.params.id);
      if (!current) return res.status(404).json({ message: "User not found" });
      for (const [field, label] of [["displayName", "Display name"], ["specialty", "Specialty"]] as const) {
        const typed = profile[field];
        if (typed === undefined || typed === current[field]) continue;
        const trimmed = typed.trim();
        if (trimmed.length > PROFILE_TEXT_MAX) {
          return res.status(400).json({ message: `${label} can be at most ${PROFILE_TEXT_MAX} characters` });
        }
        body[field] = trimmed;
      }
    }
    // Avatar: a new one must be a ChefSire upload (lib/member-media-url). The settings page always sends the current
    // avatar back, either as stored (an OAuth or legacy outside address) or in its public form (`/api/users/:id/avatar?v=`
    // for an inline image), so either spelling of the stored value is kept unchanged rather than refused or rewritten.
    if (profile.avatar !== undefined && profile.avatar !== "") {
      const current = await storage.getUser(req.params.id);
      if (!current) return res.status(404).json({ message: "User not found" });
      const stored = current.avatar;
      if (stored && (profile.avatar === stored || profile.avatar === publicAvatarValue(current.id, stored))) {
        delete body.avatar;
      } else if (!memberMediaUrlAllowed(profile.avatar)) {
        return res.status(400).json(memberMediaUrlRefusal("avatar"));
      }
    }
    // Passed as typed: updateUserProfile keeps the member's current name as is, and prepares and checks any other name
    // (lib/username-rules: trimmed, NFC, no invisible characters, unique ignoring letter case) under a lock.
    if (username !== undefined) body.username = username;
    if (phone !== undefined) {
      if (phone === null || !phone.trim()) {
        body.phone = null;
      } else {
        const normalized = normalizePhone(phone);
        if (!normalized) return res.status(400).json({ message: "Enter a valid phone number, or leave it blank" });
        body.phone = normalized;
      }
    }

    // Nothing left to write (for example only the unchanged avatar was sent): answer the profile as it stands rather than
    // asking storage for an empty update, which throws (Codex, #1807).
    if (Object.keys(body).length === 0) {
      const current = await storage.getUser(req.params.id);
      if (!current) return res.status(404).json({ message: "User not found" });
      return res.json({ message: "Profile updated successfully", user: serializeAuthenticatedUser(current) });
    }
    // Explicit profile allowlist above intentionally excludes every subscription/entitlement field.
    const updated = await storage.updateUserProfile(req.params.id, body);
    if (!updated) return res.status(404).json({ message: "User not found" });
    res.json({ message: "Profile updated successfully", user: serializeAuthenticatedUser(updated) });
  } catch (error: any) {
    if (error?.issues) {
      return res
        .status(400)
        .json({ message: "Invalid user data", errors: error.issues });
    }
    if (error?.code === "23505" && /phone/i.test(error?.constraint ?? "")) {
      return res.status(400).json({ message: "That phone number is already on another account" });
    }
    if (error instanceof UsernameInvalidError) return res.status(400).json({ message: error.message });
    if (error?.code === "23505" && /username/i.test(error?.constraint ?? "")) {
      return res.status(400).json({ message: "That username is taken. Try another" });
    }
    console.error("PUT /users/:id error", error);
    res.status(500).json({ message: "Failed to update user" }); // the error itself is logged above, never answered
  }
});

// Public: chef suggestions. The path id is NOT the viewer (anyone can type any id); the only identity that
// shapes the list is the verified session, which merely excludes the caller from their own suggestions.
r.get("/:id/suggested", optionalAuth, async (req, res) => {
  try {
    const limit = Number(req.query.limit ?? 5);
    const list = await storage.getSuggestedUsers(
      (req.user as { id?: string } | undefined)?.id ?? "",
      isNaN(limit) ? 5 : Math.max(1, Math.min(limit, 50))
    );
    res.json(list.map(serializePublicUser));
  } catch (error) {
    console.error("GET /users/:id/suggested error", error);
    res.status(500).json({ message: "Failed to fetch suggested users" });
  }
});

/* ------------------------------------------------------------------ */
/* Catering settings (per-user)                                        */
/* ------------------------------------------------------------------ */
r.post("/:id/catering/enable", requireAuth, async (req, res) => {
  try {
    if ((req.user as { id: string }).id !== req.params.id) return res.status(403).json({ message: "You can only update your own catering profile" });
    const schema = z.object({
      location: z.string().min(3, "Postal/area required"),
      radius: z.number().min(5).max(100),
      bio: z.string().optional(),
    });
    const body = schema.parse(req.body);
    const coordinates = await serviceLocationCoordinates(body.location);
    if (!coordinates) return res.status(422).json({ message: "We couldn't find that service location." });
    const updated = await storage.enableCatering(
      req.params.id,
      body.location,
      body.radius,
      body.bio,
      coordinates,
    );
    if (!updated) return res.status(404).json({ message: "User not found" });
    res.json({ message: "Catering enabled", user: serializeAuthenticatedUser(updated) });
  } catch (error: any) {
    if (error?.issues)
      return res.status(400).json({ message: "Invalid data", errors: error.issues });
    console.error("POST /users/:id/catering/enable error", error);
    res.status(500).json({ message: "Failed to enable catering" });
  }
});

r.post("/:id/catering/disable", requireAuth, async (req, res) => {
  try {
    if ((req.user as { id: string }).id !== req.params.id) return res.status(403).json({ message: "You can only update your own catering profile" });
    const updated = await storage.disableCatering(req.params.id);
    if (!updated) return res.status(404).json({ message: "User not found" });
    res.json({ message: "Catering disabled", user: serializeAuthenticatedUser(updated) });
  } catch (error) {
    console.error("POST /users/:id/catering/disable error", error);
    res.status(500).json({ message: "Failed to disable catering" });
  }
});

r.put("/:id/catering/settings", requireAuth, async (req, res) => {
  try {
    if ((req.user as { id: string }).id !== req.params.id) return res.status(403).json({ message: "You can only update your own catering profile" });
    const schema = z.object({
      location: z.string().min(3).optional(),
      radius: z.number().min(5).max(100).optional(),
      bio: z.string().optional(),
      available: z.boolean().optional(),
    });
    const settings = schema.parse(req.body);
    if (settings.location !== undefined) {
      const coordinates = await serviceLocationCoordinates(settings.location);
      if (!coordinates) return res.status(422).json({ message: "We couldn't find that service location." });
      (settings as typeof settings & { coordinates?: { latitude: number; longitude: number } }).coordinates = coordinates;
    }
    const updated = await storage.updateCateringSettings(
      req.params.id,
      settings
    );
    if (!updated) return res.status(404).json({ message: "User not found" });
    res.json({ message: "Catering settings updated", user: serializeAuthenticatedUser(updated) });
  } catch (error: any) {
    if (error?.issues)
      return res.status(400).json({ message: "Invalid data", errors: error.issues });
    console.error("PUT /users/:id/catering/settings error", error);
    res.status(500).json({ message: "Failed to update catering settings" });
  }
});

r.get("/:id/catering/status", requireAuth, async (req, res) => {
  try {
    if ((req.user as { id: string }).id !== req.params.id) return res.status(403).json({ message: "You can only view your own catering status" });
    const user = await storage.getUser(req.params.id);
    if (!user) return res.status(404).json({ message: "User not found" });
    res.json({
      cateringEnabled: user.cateringEnabled ?? false,
      cateringAvailable: user.cateringAvailable ?? false,
      cateringLocation: user.cateringLocation,
      cateringRadius: user.cateringRadius,
      cateringBio: user.cateringBio,
      isChef: user.isChef,
    });
  } catch (error) {
    console.error("GET /users/:id/catering/status error", error);
    res.status(500).json({ message: "Failed to fetch status" });
  }
});

/* ------------------------------------------------------------------ */
/* Subscription (simple example)                                      */
/* ------------------------------------------------------------------ */
r.put("/:id/subscription", requireAuth, async (req, res) => {
  const principal = req.user as { id: string };
  if (principal.id !== req.params.id) {
    return res.status(403).json({ message: "You can only update your own subscription" });
  }

  const schema = z.object({ tier: z.literal("free") }).strict();
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(503).json({
      ok: false,
      code: "SUBSCRIPTION_BILLING_NOT_CONFIGURED",
      message: "Paid subscription changes require verified billing evidence and are not available yet.",
    });
  }

  const updated = await storage.updateUser(principal.id, {
    subscriptionTier: "free",
    subscriptionStatus: "active",
    subscriptionEndsAt: null,
  } as any);
  if (!updated) return res.status(404).json({ message: "User not found" });
  return res.json({ message: "Subscription changed to Free", user: serializeAuthenticatedUser(updated) });
});

r.get("/:id/subscription/info", requireAuth, async (req, res) => {
  try {
    const userId = resolveSelfUserId(req, res, req.params.id, { message: "You can only view your own subscription" });
    if (!userId) return;
    const user = await storage.getUser(userId);
    if (!user) return res.status(404).json({ message: "User not found" });

    const getCommissionRate = (tier: string, monthlyRevenue: number) => {
      const tiers = {
        free: { base: 10, thresholds: [] as { amount: number; rate: number }[] },
        starter: {
          base: 8,
          thresholds: [
            { amount: 1000, rate: 7 },
            { amount: 2500, rate: 6 },
          ],
        },
        professional: {
          base: 5,
          thresholds: [
            { amount: 2500, rate: 4 },
            { amount: 5000, rate: 3 },
          ],
        },
        enterprise: {
          base: 3,
          thresholds: [
            { amount: 5000, rate: 2.5 },
            { amount: 10000, rate: 2 },
          ],
        },
        premium_plus: { base: 1, thresholds: [{ amount: 10000, rate: 0.5 }] },
      } as const;

      const t = (tiers as any)[tier] || tiers.free;
      for (const th of [...t.thresholds].reverse()) {
        if (monthlyRevenue >= th.amount) return th.rate;
      }
      return t.base;
    };

    const mrNum =
      typeof (user as any).monthlyRevenue === "number"
        ? (user as any).monthlyRevenue
        : parseFloat(String((user as any).monthlyRevenue || "0"));
    const rate = getCommissionRate(
      effectiveMarketplaceTier(user as any),
      isNaN(mrNum) ? 0 : mrNum
    );

    const effectiveTier = effectiveMarketplaceTier(user as any);
    const effectiveState = effectiveSubscriptionPresentation(effectiveTier, (user as any).subscriptionStatus, (user as any).subscriptionEndsAt);
    res.json({
      subscriptionTier: effectiveTier,
      subscriptionStatus: effectiveState.status,
      subscriptionEndsAt: effectiveState.endsAt,
      monthlyRevenue: (user as any).monthlyRevenue,
      currentCommissionRate: rate,
      tierPricing: {
        starter: { price: 15, baseRate: 8 },
        professional: { price: 35, baseRate: 5 },
        enterprise: { price: 75, baseRate: 3 },
        premium_plus: { price: 150, baseRate: 1 },
      },
    });
  } catch (error) {
    console.error("GET /users/:id/subscription/info error", error);
    res.status(500).json({ message: "Failed to fetch subscription info" });
  }
});

/* ------------------------------------------------------------------ */
/* Nutrition (trial only)                                             */
/* ------------------------------------------------------------------ */
r.post("/:id/nutrition/trial", requireAuth, async (req, res) => {
  if ((req.user as { id: string }).id !== req.params.id) {
    return res.status(403).json({ message: "You can only change your own nutrition subscription" });
  }
  // A cardless, one-time 30-day trial recorded server-side (server/lib/nutrition-entitlement.ts).
  const { status, body } = await startNutritionTrialResponse(req.params.id);
  return res.status(status).json(body);
});

// Goals, daily summaries, and logs are served only by the authenticated
// /api/nutrition router (CS-CL-01). No duplicate aliases are kept here.

/* ------------------------------------------------------------------ */
/* Account deletion                                                    */
/* ------------------------------------------------------------------ */
/**
 * DELETE /users/:id
 * Delete user account (requires authentication)
 * GDPR compliance - allows users to delete their own accounts
 */
/**
 * POST /users/:id/deactivate
 * The member deactivates their own account: hidden from everyone and signed out everywhere. Nothing is deleted:
 * signing in again (any method) reactivates it with all their data (wedding planner, meal plans, pantry, store...).
 */
r.post("/:id/deactivate", requireAuth, async (req, res) => {
  if ((req.user as { id: string }).id !== req.params.id) {
    return res.status(403).json({ message: "You can only deactivate your own account" });
  }
  try {
    await deactivateOwnAccount(req.params.id);
    res.clearCookie("auth_token", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" });
    res.json({ ok: true, deactivated: true });
  } catch (error) {
    if (error instanceof AccountStatusError) return res.status(error.status).json({ message: error.message });
    console.error("POST /users/:id/deactivate error", error);
    res.status(500).json({ message: "We couldn't deactivate your account right now. Please try again." });
  }
});

/**
 * DELETE /users/:id
 * The legacy hard delete is gone. It removed the users row, and the references that reach it cascade into shared
 * content and records ChefSire has to keep. Permanent closure replaces it (back office part 3b): a tombstone that
 * erases personal data, keeps every ledger, and cleans up media afterwards. Until that ships this endpoint refuses
 * unconditionally, before reading anything, so no member can be deleted by any path and a ledger that is slow or
 * missing cannot turn the refusal into a 409 or a 500.
 */
export const PERMANENT_CLOSURE_DISABLED_MESSAGE =
  "Permanently closing an account isn't available yet. You can deactivate your account instead (everything is hidden " +
  "and you're signed out, and signing in again brings it all back), or email support@chefsire.com about closing it.";

r.delete("/:id", requireAuth, async (req, res) => {
  // Still only ever about your own account, so the answer can't be used to probe other accounts.
  if ((req.user as { id: string }).id !== req.params.id) {
    return res.status(403).json({ message: "You can only delete your own account" });
  }
  res.status(503).json({ code: "PERMANENT_CLOSURE_DISABLED", message: PERMANENT_CLOSURE_DISABLED_MESSAGE });
});


export default r;
