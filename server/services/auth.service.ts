// server/services/auth.service.ts
import crypto from "node:crypto";
import { verificationCheckoutReturn } from "../../shared/verification-checkout-return";
import { db } from "../db";
import { emailVerificationTokens, users } from "../../shared/schema";
import { eq, and, isNull, gt, lt, ne, sql } from "drizzle-orm";
import { sendVerificationEmail } from "../utils/mailer";
import { hashPassword } from "../lib/password-hash";
import { disconnectUserSockets } from "../realtime/socket-auth";
import { EMAIL_VERIFIED_VIA_LINK } from "../lib/email-verification-provenance";
import { describeDatabaseError, isDatabaseUnavailableError } from "../lib/db-availability";

/** Minimum length for a password chosen while redeeming a verification link (matches change-password). */
export const MIN_PASSWORD_LENGTH = 6;

/**
 * AuthService - Centralized authentication utilities
 * Handles token generation, hashing, and email verification
 */
export class AuthService {
  /**
   * Generate a new random token
   */
  static createToken(): string {
    return crypto.randomBytes(32).toString("hex");
  }

  /**
   * Hash a token using SHA-256
   */
  static hashToken(token: string): string {
    return crypto.createHash("sha256").update(token, "utf8").digest("hex");
  }

  /**
   * Store a NEW email verification token for a user, alongside any the account already has.
   *
   * It used to delete every existing token first, then insert, with no transaction. So a failed insert, or a send that failed
   * after it, left the member with no working link at all, including the unexpired one already in their inbox (GPT, #1536,
   * 2026-12-21 04:36 ET). Older links are now retired only once the new one has been delivered: see
   * `retireOlderVerificationTokens`, called by `createAndSendVerification`.
   * @returns The raw token (unhashed) to send to user
   */
  static async createVerificationToken(userId: string, email: string): Promise<string> {
    const token = this.createToken();
    const tokenHash = this.hashToken(token);

    // Store hashed token in database
    await db.insert(emailVerificationTokens).values({
      userId,
      tokenHash,
      email: email.toLowerCase().trim(),
    });

    return token;
  }

  /**
   * After a link has been DELIVERED: delete this account's other tokens that are older than it, so only the newest link sent
   * works, as before. Strictly older: two resends racing each keep their own row and retire only the one before it, so one of
   * the two delivered links always survives (with an equal timestamp, both do). If the kept row is already gone, nothing goes.
   */
  static async retireOlderVerificationTokens(userId: string, keptToken: string): Promise<void> {
    const keptHash = this.hashToken(keptToken);
    await db
      .delete(emailVerificationTokens)
      .where(
        and(
          eq(emailVerificationTokens.userId, userId),
          ne(emailVerificationTokens.tokenHash, keptHash),
          lt(
            emailVerificationTokens.createdAt,
            sql`(SELECT k.created_at FROM email_verification_tokens k WHERE k.token_hash = ${keptHash} AND k.user_id = ${userId})`,
          ),
        ),
      );
  }

  /** Remove a token whose email was never delivered, so a failed send leaves the account exactly as it was. Best effort. */
  static async discardUndeliveredVerificationToken(userId: string, token: string): Promise<void> {
    try {
      await db
        .delete(emailVerificationTokens)
        .where(and(eq(emailVerificationTokens.userId, userId), eq(emailVerificationTokens.tokenHash, this.hashToken(token))));
    } catch (error) {
      // An undelivered token is harmless: nobody holds it. It expires like any other.
      console.error("Could not discard an undelivered verification token:", isDatabaseUnavailableError(error) ? "database unavailable" : (error as Error)?.message);
    }
  }

  /**
   * Redeem an email verification token, establishing the account's password in the same step.
   *
   * SECURITY (P2-1): an unverified account's password hash was chosen by whoever called
   * `POST /auth/signup`, who has not proven they own the address. Activating the account while
   * keeping that hash would hand the signup caller a working credential for an account the real
   * owner has just verified. So the stored hash is never activated: the person redeeming the
   * emailed link (the only party who has proven ownership) supplies the password, and it replaces
   * whatever was stored. A legitimate signup user simply re-enters the password they chose.
   *
   * Token consumption and activation happen in one transaction, and both are conditional
   * (`consumed_at IS NULL`, `email_verified_at IS NULL`), so a replayed or concurrent redemption,
   * or an OAuth link that verified the account first, cannot overwrite a trusted state.
   *
   * @param token - Raw token from verification link
   * @param password - Plaintext password chosen by the person redeeming the link
   */
  static async verifyEmailToken(token: string, password: string): Promise<{
    success: boolean;
    error?: string;
    userId?: string;
  }> {
    if (!token) {
      return { success: false, error: "Missing token" };
    }
    if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
      return { success: false, error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` };
    }

    const tokenHash = this.hashToken(token);
    const now = new Date();
    const passwordHash = await hashPassword(password);

    return db.transaction(async (tx: any) => {
      // Claim the token atomically: exactly one redemption can win.
      const [claimed] = await tx
        .update(emailVerificationTokens)
        .set({ consumedAt: now })
        .where(
          and(
            eq(emailVerificationTokens.tokenHash, tokenHash),
            isNull(emailVerificationTokens.consumedAt),
            gt(emailVerificationTokens.expiresAt, now)
          )
        )
        .returning();

      if (!claimed) {
        return { success: false, error: "Invalid or expired verification link" };
      }

      // Activate only a still-unverified account whose current address is the one the token proves.
      const [activated] = await tx
        .update(users)
        .set({
          emailVerifiedAt: sql`COALESCE(${users.emailVerifiedAt}, ${now})`,
          emailVerifiedVia: EMAIL_VERIFIED_VIA_LINK,
          password: passwordHash,
          // Every provider identity on a not-yet-authoritative account was attached without proof of
          // the address (Facebook/TikTok never vouch; legacy rows are unprovable). None survives.
          googleId: null,
          facebookId: null,
          tiktokId: null,
          instagramId: null,
          provider: "local",
          // Reclamation: every access token issued before this moment dies with this same statement.
          authVersion: sql`${users.authVersion} + 1`,
        })
        .where(
          and(
            eq(users.id, claimed.userId),
            isNull(users.emailVerifiedVia),
            sql`lower(${users.email}) = ${claimed.email.toLowerCase()}`
          )
        )
        .returning({ id: users.id });

      if (!activated) {
        return { success: false, error: "Invalid or expired verification link" };
      }

      return { success: true, userId: activated.id };
    }).then((result: { success: boolean; error?: string; userId?: string }) => {
      // Sockets authenticated with a now-revoked token must not outlive it.
      if (result.success && result.userId) disconnectUserSockets(result.userId);
      return result;
    });
  }

  /**
   * Send a verification email to a user
   * @param email - Email address to send to
   * @param token - Raw verification token
   * @param appUrl - Base URL of application
   */
  static async sendVerificationEmail(
    email: string,
    token: string,
    appUrl: string = process.env.APP_URL || "https://chefsire.com",
    checkoutReturn?: unknown
  ): Promise<void> {
    const params = new URLSearchParams({ token });
    const destination = verificationCheckoutReturn(checkoutReturn);
    if (destination) params.set("next", destination);
    const verificationLink = `${appUrl}/api/auth/verify-email?${params}`;
    await sendVerificationEmail(email, verificationLink);
  }

  /**
   * Create verification token and send email in one operation
   * @param userId - User ID
   * @param email - Email address
   * @param appUrl - Base URL of application
   * @returns `{ success }`, and on failure a structured `cause` so callers can answer correctly:
   *   - "database_unavailable": the token could not be stored because the database could not be reached (retryable; nothing was sent).
   *     `error` is a fixed, detail-free message -- the driver text stays in the server log.
   *   - "email_delivery": the token is stored but the mail could not be sent (`error` keeps the mailer's message, as before).
   *   - "unknown": anything else.
   *   The classification is by PHASE: only a failure of the token write can be "database_unavailable", so a mail server that refuses
   *   connections is never mistaken for a database outage. The method still never throws.
   */
  static async createAndSendVerification(
    userId: string,
    email: string,
    appUrl: string = process.env.APP_URL || "https://chefsire.com",
    checkoutReturn?: unknown
  ): Promise<{ success: boolean; error?: string; cause?: "database_unavailable" | "email_delivery" | "unknown" }> {
    let token: string;
    try {
      token = await this.createVerificationToken(userId, email);
    } catch (error) {
      if (isDatabaseUnavailableError(error)) {
        console.error(`Verification token could not be stored; database unavailable. ${describeDatabaseError(error)}`);
        return { success: false, cause: "database_unavailable", error: "Service temporarily unavailable" };
      }
      console.error("Failed to create verification token:", error);
      return { success: false, cause: "unknown", error: error instanceof Error ? error.message : "Unknown error" };
    }
    try {
      await this.sendVerificationEmail(email, token, appUrl, checkoutReturn);
    } catch (error) {
      console.error("Failed to send verification email:", error);
      // The link in the member's inbox, if any, is untouched: only this undelivered one goes.
      await this.discardUndeliveredVerificationToken(userId, token);
      return { success: false, cause: "email_delivery", error: error instanceof Error ? error.message : "Unknown error" };
    }
    try {
      await this.retireOlderVerificationTokens(userId, token);
    } catch (error) {
      // The new link was delivered and works. An older one surviving until it expires is the lesser harm; say so and go on.
      console.error("Could not retire older verification tokens:", isDatabaseUnavailableError(error) ? "database unavailable" : (error as Error)?.message);
    }
    return { success: true };
  }
}

export default AuthService;
