import { sql } from "drizzle-orm";
import { db } from "../db";
import { weddingRsvpInvitations } from "../../shared/schema";
import { weddingEntitlementWithSource } from "./wedding-entitlement";

/** Paid Premium's guest cap. Never trims guests already saved on a downgrade. */
export const PREMIUM_INVITATION_CAP = 150;

/**
 * The invitation cap while Elite comes only from the free 14-day trial (no card on file).
 *
 * Each invitation is an email ChefSire sends from its own address to an address the member typed. Before this cap, a member
 * could start the cardless trial at Elite (the trial lets them choose), and Elite had no cap, so one verified mailbox could make
 * ChefSire mail any number of strangers. That spends the sender reputation every ChefSire email depends on, password resets
 * included. Double Premium's cap, so a real wedding is not stopped by it; paid Elite stays uncapped. Decided 2026-12-13 by a
 * scheduled run, with nobody having answered the question in the launch record: one constant to change if Myron prefers.
 */
export const TRIAL_ELITE_INVITATION_CAP = 300;

/** The most invitations this account may hold, or null for no cap. */
export function invitationCapFor(entitlement: { currentTier: string; paidTier: string | null }): number | null {
  if (entitlement.currentTier === "premium") return PREMIUM_INVITATION_CAP;
  if (entitlement.currentTier === "elite" && entitlement.paidTier !== "elite") return TRIAL_ELITE_INVITATION_CAP;
  return null;
}

/**
 * What the couple is told when one guest's invitation could not be sent. Four fixed categories, decided by GPT on #1536 (2026-12-19
 * 07:36 UTC): never the mail server's own text, which names its host and port ("connect ECONNREFUSED 10.0.0.5:587") and carries
 * provider diagnostics. The full error stays in the server log.
 */
export type InvitationFailureReason = "temporary" | "rejected_recipient" | "service_unavailable" | "delivery_uncertain";

export const INVITATION_FAILURE_MESSAGES: Record<InvitationFailureReason, string> = {
  temporary: "The mail service asked us to try again later. Nothing was sent; you can send this guest's invitation again in a few minutes.",
  rejected_recipient: "The guest's mail server refused this address. Nothing was sent; check the address and try again.",
  service_unavailable: "Invitations can't be sent right now. Nothing was sent; please try again later.",
  // Unchanged wording: wedding-invitation-volume V6 and V8 pin it, and the RSVP link it promises is kept by the route.
  delivery_uncertain: "Delivery is uncertain. The RSVP link remains valid. We won’t send a duplicate. Please check with your guest.",
};

/**
 * The category of a mail failure the mailer reported as definitive (it threw; an uncertain send returns "uncertain" instead).
 *  - any 4xx reply is the server asking to retry (a 421 throttle, a greylisting 450);
 *  - a 5xx reply to RCPT TO or DATA, or Nodemailer refusing the recipient's address, is a refusal of this recipient or message;
 *  - everything else -- refused connection, DNS, greeting timeout, our own authentication, a transport that is not configured --
 *    is ChefSire's mail service being unavailable.
 */
export function invitationFailureReason(error: unknown): Exclude<InvitationFailureReason, "delivery_uncertain"> {
  const { code, command, responseCode, message } = (error ?? {}) as { code?: unknown; command?: unknown; responseCode?: unknown; message?: unknown };
  if (typeof responseCode === "number" && responseCode >= 400 && responseCode < 500) return "temporary";
  // Nodemailer's command names (smtp-connection). A refusal of MAIL FROM, AUTH or EHLO is a refusal of ChefSire's sender, not of the
  // guest, so it is not "check the address" -- even though Nodemailer files a MAIL FROM refusal under EENVELOPE too.
  if (command === "RCPT TO" || command === "DATA") {
    if (typeof responseCode === "number" && responseCode >= 500 && responseCode < 600) return "rejected_recipient";
    if (code === "EENVELOPE") return "rejected_recipient";
  }
  // Nodemailer's own check of the address before any SMTP is spoken.
  if (code === "EENVELOPE" && command === "API" && typeof message === "string" && message.startsWith("Invalid recipient")) {
    return "rejected_recipient";
  }
  return "service_unavailable";
}

export class WeddingInvitationRefused extends Error {
  constructor(message: string, readonly code: "WEDDING_TIER_REQUIRED" | "INVITATION_CAP" | "ALREADY_INVITED") {
    super(message);
    this.name = "WeddingInvitationRefused";
  }
}

/** Serialize new invitations per account; never trim guests on a downgrade. One invitation per guest address per account. */
export async function createWeddingInvitation(userId: string, values: typeof weddingRsvpInvitations.$inferInsert) {
  return db.transaction(async (tx: any) => {
    await tx.execute(sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`);
    const entitlement = await weddingEntitlementWithSource(userId, undefined, tx);
    if (entitlement.currentTier === "free") {
      throw new WeddingInvitationRefused("Premium or Elite Wedding access required. Your saved guests are preserved.", "WEDDING_TIER_REQUIRED");
    }
    // Under the account lock, so two requests for one address cannot both pass. Each invitation is one email; inviting the same
    // address again would mail them again, without limit.
    const existing = await tx.execute(sql`
      SELECT 1 FROM wedding_rsvp_invitations WHERE user_id = ${userId} AND lower(guest_email) = lower(${values.guestEmail}) LIMIT 1`);
    if ((existing.rows ?? []).length > 0) {
      throw new WeddingInvitationRefused("This guest has already been invited.", "ALREADY_INVITED");
    }
    const cap = invitationCapFor(entitlement);
    if (cap !== null) {
      const result = await tx.execute(sql`SELECT count(*)::int AS count FROM wedding_rsvp_invitations WHERE user_id = ${userId}`);
      if (Number(result.rows[0].count) >= cap) {
        throw new WeddingInvitationRefused(
          cap === PREMIUM_INVITATION_CAP
            ? `Premium supports ${PREMIUM_INVITATION_CAP} guests. Upgrade to Elite to add more. Your saved guests are preserved.`
            : `The free trial supports ${TRIAL_ELITE_INVITATION_CAP} guests. Your saved guests are preserved.`,
          "INVITATION_CAP",
        );
      }
    }
    const [invitation] = await tx.insert(weddingRsvpInvitations).values({ ...values, userId }).returning();
    return invitation;
  });
}
