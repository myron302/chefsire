// server/lib/password-reset.ts
/**
 * "Forgot your password?" for members.
 *
 * Until this module a member who forgot their password had no way back in: no route, no link. A member who signed up with
 * Google could still use Google; everyone else was locked out unless someone edited the production database by hand.
 *
 * THE LINK. A reset link carries `<user id>.<expiry, unix seconds>.<mac>`, where the mac is an HMAC over the user id, the
 * expiry, and three facts about the account AS IT WAS when the link was issued: its `auth_version`, its password hash (or none),
 * and its email address. Nothing is stored, so there is no schema change, and the link is single-use by construction:
 *  - redeeming it changes the password hash and bumps `auth_version`, so the same link no longer matches the account;
 *  - so does anything else that ends sessions (another password change, a suspension, email-verification reclamation);
 *  - a change of email address kills it too, so a link mailed to an old address cannot take over the account at its new one.
 * The HMAC key is derived from the JWT secret with a purpose label, so an access token is never a reset link and a reset link
 * is never an access token (different key and a different shape).
 *
 * WHO GETS ONE. Only an account whose address is authoritatively verified (by an emailed link or by Google): the link proves
 * control of that address again. An account that never verified gets the ordinary verification email instead, which already
 * lets the person holding it choose the password. Suspended and closed accounts get nothing.
 *
 * WHAT A STRANGER LEARNS. Nothing. The request route answers the same words, with the same status, before any lookup is made;
 * the lookup and the send happen afterwards, so the response time does not depend on whether the address has an account.
 */
import crypto from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { users } from "../../shared/schema";
import { getJwtSecret } from "./jwt-config";
import { isEmailAuthoritativelyVerified } from "./email-verification-provenance";
import { getAccountStatus } from "./account-status";
import { canonicalEmail } from "./email-canonical";
import type { PasswordHash } from "./password-hash";

/** How long an emailed reset link works. */
export const RESET_LINK_TTL_MS = 60 * 60 * 1000;

/** At most this many reset (or fallback verification) emails per account per hour, whoever asks and from wherever. */
export const RESET_EMAILS_PER_ACCOUNT_PER_HOUR = 3;

const TOKEN_SHAPE = /^([A-Za-z0-9-]{1,64})\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/;

export type ResetSubject = {
  id: string;
  email: string | null;
  password: string | null;
  authVersion: number;
  emailVerifiedAt: Date | string | null;
  emailVerifiedVia: string | null;
};

function resetKey(): Buffer {
  return crypto.createHmac("sha256", getJwtSecret()).update("chefsire:member-password-reset:v1").digest();
}

function macFor(subject: ResetSubject, expiresAtSeconds: number): string {
  // JSON keeps the fields unambiguous whatever characters they contain.
  const material = JSON.stringify([
    "v1",
    subject.id,
    expiresAtSeconds,
    Number(subject.authVersion),
    subject.password ?? null,
    subject.email == null ? null : canonicalEmail(subject.email),
  ]);
  return crypto.createHmac("sha256", resetKey()).update(material).digest("base64url");
}

/** A reset link token for this account as it stands now. */
export function issueResetToken(subject: ResetSubject, now: number = Date.now()): string {
  const expiresAtSeconds = Math.floor((now + RESET_LINK_TTL_MS) / 1000);
  return `${subject.id}.${expiresAtSeconds}.${macFor(subject, expiresAtSeconds)}`;
}

/** Shape only: whether a value could be a reset token at all. Says nothing about validity. */
export function looksLikeResetToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_SHAPE.test(value);
}

async function loadSubject(userId: string): Promise<ResetSubject | null> {
  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      password: users.password,
      authVersion: users.authVersion,
      emailVerifiedAt: users.emailVerifiedAt,
      emailVerifiedVia: users.emailVerifiedVia,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return (row as ResetSubject | undefined) ?? null;
}

/**
 * The account a token is good for right now, or null. Checks, in order: shape, expiry, that the account exists and its address
 * is authoritatively verified, that it is not suspended or closed, and that the mac matches the account's CURRENT version,
 * password and email (so a used, superseded or re-addressed link is refused).
 */
export async function resolveResetToken(token: unknown, now: number = Date.now()): Promise<ResetSubject | null> {
  if (!looksLikeResetToken(token)) return null;
  const [, userId, expiry, mac] = TOKEN_SHAPE.exec(token)!;
  const expiresAtSeconds = Number(expiry);
  if (!Number.isSafeInteger(expiresAtSeconds) || expiresAtSeconds * 1000 <= now) return null;
  const subject = await loadSubject(userId);
  if (!subject || !subject.email || !isEmailAuthoritativelyVerified(subject)) return null;
  const expected = Buffer.from(macFor(subject, expiresAtSeconds));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  const { status } = await getAccountStatus(subject.id);
  if (status === "suspended" || status === "closed") return null;
  return subject;
}

/**
 * Redeems a reset token: sets `newHash` as the password and bumps `auth_version` (every session issued before now ends), in
 * ONE statement that is a compare-and-swap on exactly the facts the token was checked against. Two redemptions of one link,
 * or a redemption racing a password change, a suspension or an email change, cannot both win. Returns the account id, or null
 * if the token is not (or is no longer) good; nothing is written then.
 */
export async function redeemResetToken(token: unknown, newHash: PasswordHash, now: number = Date.now()): Promise<{ id: string } | null> {
  const subject = await resolveResetToken(token, now);
  if (!subject) return null;
  return swapPasswordForResetSubject(subject, newHash);
}

/** The write half of a redemption, exported so each compare-and-swap condition can be tested on its own. */
export async function swapPasswordForResetSubject(subject: ResetSubject, newHash: PasswordHash): Promise<{ id: string } | null> {
  const [row] = await db
    .update(users)
    .set({ password: newHash, authVersion: sql`${users.authVersion} + 1` })
    .where(
      and(
        eq(users.id, subject.id),
        eq(users.authVersion, subject.authVersion),
        sql`${users.password} IS NOT DISTINCT FROM ${subject.password}`,
        sql`lower(${users.email}) = ${canonicalEmail(subject.email!)}`,
        sql`${users.emailVerifiedVia} IS NOT DISTINCT FROM ${subject.emailVerifiedVia}`,
      ),
    )
    .returning({ id: users.id });
  return row ?? null;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Requesting a link
// ---------------------------------------------------------------------------------------------------------------------------

const sentAt = new Map<string, number[]>();

/** Records one email for this account if it is under the hourly cap; false (and nothing recorded) if it is not. */
function takeSendSlot(userId: string, now: number): boolean {
  const recent = (sentAt.get(userId) ?? []).filter((t) => now - t < 60 * 60 * 1000);
  if (recent.length >= RESET_EMAILS_PER_ACCOUNT_PER_HOUR) {
    sentAt.set(userId, recent);
    return false;
  }
  recent.push(now);
  sentAt.set(userId, recent);
  if (sentAt.size > 10_000) {
    for (const [key, times] of sentAt) if (!times.some((t) => now - t < 60 * 60 * 1000)) sentAt.delete(key);
  }
  return true;
}

export type ResetRequestOutcome = "no_account" | "blocked" | "throttled" | "reset_link_sent" | "verification_sent" | "send_failed";

/**
 * The mail side, replaceable by tests. `sendResetLink` gets the address and the full link; `sendVerification` is the existing
 * verification path (which stores its own token), used for an account that never verified its address.
 */
export const passwordResetMail = {
  async sendResetLink(to: string, link: string): Promise<void> {
    const { sendPasswordResetEmail } = await import("../utils/mailer");
    await sendPasswordResetEmail(to, link);
  },
  async sendVerification(userId: string, email: string): Promise<boolean> {
    const { AuthService } = await import("../services/auth.service");
    const result = await AuthService.createAndSendVerification(userId, email);
    return result.success;
  },
};

/** Does the work behind "Forgot your password?". Never throws for a missing account; the caller never shows the outcome. */
export async function requestPasswordReset(
  email: string,
  appUrl: string = process.env.APP_URL || "https://chefsire.com",
  now: number = Date.now(),
): Promise<ResetRequestOutcome> {
  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      password: users.password,
      authVersion: users.authVersion,
      emailVerifiedAt: users.emailVerifiedAt,
      emailVerifiedVia: users.emailVerifiedVia,
    })
    .from(users)
    .where(sql`lower(${users.email}) = ${canonicalEmail(email)}`)
    .limit(1);
  const subject = (row as ResetSubject | undefined) ?? null;
  if (!subject || !subject.email) return "no_account";
  const { status } = await getAccountStatus(subject.id);
  if (status === "suspended" || status === "closed") return "blocked";
  if (!takeSendSlot(subject.id, now)) return "throttled";
  try {
    if (!isEmailAuthoritativelyVerified(subject)) {
      return (await passwordResetMail.sendVerification(subject.id, subject.email)) ? "verification_sent" : "send_failed";
    }
    const link = `${appUrl}/api/auth/reset-password?${new URLSearchParams({ token: issueResetToken(subject, now) })}`;
    await passwordResetMail.sendResetLink(subject.email, link);
    return "reset_link_sent";
  } catch (error) {
    console.error("[password-reset] could not send:", (error as Error)?.message);
    return "send_failed";
  }
}

/** Background requests still running; tests await them. The route never does, so its answer cannot depend on them. */
const inFlight = new Set<Promise<unknown>>();

/** Starts a reset request without waiting for it. Any failure is logged, never thrown: a rejection here must not exit the server. */
export function startPasswordResetRequest(email: string): void {
  const work = requestPasswordReset(email)
    .catch((error) => {
      console.error("[password-reset] request failed:", (error as Error)?.name, (error as Error)?.message);
      return "send_failed" as const;
    })
    .finally(() => inFlight.delete(work));
  inFlight.add(work);
}

/** Test support: resolves once every background request started so far has finished. */
export async function settlePasswordResetRequestsForTests(): Promise<void> {
  while (inFlight.size) await Promise.all([...inFlight]);
}

/** Test support: forgets the per-account send counts. */
export function resetPasswordResetThrottleForTests(): void {
  sentAt.clear();
}
