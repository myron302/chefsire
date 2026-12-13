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
