// server/services/tiktok-oauth.service.ts
import passport from "passport";
import { TikTokSignInStrategy } from "../lib/tiktok-signin-strategy";
import { storage } from "../storage";
import { randomBytes } from "crypto";
import { db } from "../db";
import { and, eq, isNull } from "drizzle-orm";
import { users } from "@shared/schema";
import { logOAuthEvent, logOAuthFailure, OAuthCallbackError } from "../lib/logger";
import { isDatabaseUnavailableError } from "../lib/db-availability";
import { SocialSignInRefusal } from "../lib/social-signin-refusal";

const TIKTOK_CLIENT_KEY = process.env.TIKTOK_CLIENT_KEY || "";
const TIKTOK_CLIENT_SECRET = process.env.TIKTOK_CLIENT_SECRET || "";
const APP_URL = process.env.APP_URL || "http://localhost:3000";
const TIKTOK_CALLBACK_URL = process.env.TIKTOK_REDIRECT_URI || `${APP_URL}/api/auth/tiktok/callback`;

// Generate a random username from display name
function generateUsername(displayName: string, id: string): string {
  const base = displayName || `tiktok${id}`;
  const baseUsername = base.toLowerCase().replace(/[^a-z0-9]/g, '');
  const randomSuffix = randomBytes(3).toString('hex');
  return `${baseUsername}-${randomSuffix}`;
}

/** TikTok serves profile pictures from its own CDN hosts (p16-sign-va.tiktokcdn.com, ...tiktokcdn-us.com). */
function isTikTokPicture(url: string): boolean {
  try {
    return /(^|\.)tiktokcdn(-[a-z]+)?\.com$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function setupTikTokOAuth() {
  if (!TIKTOK_CLIENT_KEY || !TIKTOK_CLIENT_SECRET) {
    console.warn("⚠️  TikTok OAuth not configured. Set TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET in .env");
    console.warn("⚠️  TikTok login will not be available.");
    return false;
  }

  try {
    passport.use(
      new TikTokSignInStrategy(
        {
          clientID: TIKTOK_CLIENT_KEY,
          clientSecret: TIKTOK_CLIENT_SECRET,
          callbackURL: TIKTOK_CALLBACK_URL,
          scope: ['user.info.basic'],
        },
        async (accessToken: string, refreshToken: string, profile: any, done: any) => {
          try {
            logOAuthEvent("callback started", { provider: "tiktok" });

            // Extract user info from TikTok profile
            const tiktokId = profile.id;
            const displayName = profile.displayName || profile.username || `tiktok_user_${tiktokId}`;
            const avatar = profile.photos?.[0]?.value || profile.profileImage || "";

            // TikTok doesn't always provide email, so we'll create a synthetic one
            // Users can add their real email later
            const email = profile.emails?.[0]?.value || `tiktok_${tiktokId}@chefsire.placeholder`;
            const isPlaceholderEmail = !profile.emails?.[0]?.value;

            logOAuthEvent("profile read", { provider: "tiktok", isPlaceholder: isPlaceholderEmail });

            // Check if user exists with this TikTok ID
            const existingUser = await db.query.users.findFirst({
              where: (users, { eq }) => eq(users.tiktokId, tiktokId),
            });

            if (existingUser) {
              // Refresh a picture that came from TikTok (its links expire). One the member chose here is theirs to keep.
              if (avatar && avatar !== existingUser.avatar && (!existingUser.avatar || isTikTokPicture(existingUser.avatar))) {
                await db
                  .update(users)
                  .set({ avatar })
                  // Only over the picture we just looked at: one the member saves meanwhile wins (Greptile on #2057).
                  .where(and(
                    eq(users.id, existingUser.id),
                    existingUser.avatar === null ? isNull(users.avatar) : eq(users.avatar, existingUser.avatar),
                  ));
              }
              return done(null, existingUser);
            }

            // TikTok does not vouch for the email it returns, so it can neither link to an existing
            // account by email nor be treated as proof of ownership (P2-1).
            if (!isPlaceholderEmail) {
              const emailUser = await storage.findByEmail(email.toLowerCase().trim());

              if (emailUser) {
                return done(new SocialSignInRefusal("account-exists", "TikTok cannot link to an existing account by email"), undefined);
              }
            }

            // Create new user
            const username = generateUsername(displayName, tiktokId);

            const newUser = await storage.createUser({
              email: email.toLowerCase().trim(),
              password: null, // No password for OAuth users
              username,
              displayName,
              firstName: displayName.split(' ')[0] || displayName,
              lastName: displayName.split(' ').slice(1).join(' ') || null,
              tiktokId,
              provider: "tiktok",
              avatar,
              // TikTok does not vouch for the email: never born verified.
              emailVerifiedAt: null,
              royalTitle: null,
              showFullName: false,
            });

            return done(null, newUser);
          } catch (error) {
            logOAuthFailure("tiktok", error);
            return done(new OAuthCallbackError("tiktok", error, isDatabaseUnavailableError(error)), undefined);
          }
        }
      )
    );

    return true;
  } catch (error) {
    console.error("❌ Failed to setup TikTok OAuth:", error);
    return false;
  }
}
