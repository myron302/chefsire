// server/routes/dm.ts
import { Router } from "express";
import { z } from "zod";
import { parseRequestBody } from "../lib/parse-request-body";
import { dmMessageBodySchema, dmReadBodySchema } from "../lib/dm-message-body";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import {
  lockMemberForContentWrite,
  lockAvailableDmParticipants,
  MemberContentWriteBlockedError,
} from "../lib/member-content-write-lock";
import { lockNotifiableThreadRecipients } from "../lib/dm-notification-recipients";
import { db } from "../db";
import { requireAuth } from "../middleware";
import {
  dmThreads,
  dmParticipants,
  dmMessages,
} from "../../shared/schema.dm.ts";
import { CATERING_BOOKING_THREAD_CODE, CATERING_BOOKING_THREAD_MESSAGE } from "../../shared/catering-booking-communication";
import { bookingLinkedThread, bookingLinkedThreadIds } from "../services/catering-booking-conversation";
import {
  DM_RATE_LIMITED,
  DM_RATE_LIMITED_MESSAGE,
  DM_THREAD_RATE_LIMITED_MESSAGE,
  dmMessageLimiter,
  dmNewRecipientLimiter,
  dmNewThreadLimiter,
} from "../lib/dm-send-limit";

const r = Router();

/**
 * A DM thread that belongs to a catering booking is owned by the booking API and is closed to every generic DM
 * route -- read and write alike.
 *
 * The booking endpoints derive the participants from `catering_bookings.provider_id` and `catering_bookings.customer_id`
 * and refuse a send once the booking is cancelled or completed. A generic route knows none of that: it authorizes on
 * `dm_participants` membership alone, so reaching a booking thread through it would send after cancellation, mutate
 * a booking conversation's read state or membership, and treat a client-supplied thread id as booking authority.
 * Refusing the whole generic surface for these threads is a single rule with no gap to reason about, and it costs
 * nothing: the workspace already uses the booking APIs. Ordinary DMs are untouched.
 *
 * Every caller runs this AFTER its own membership check, so a stranger guessing thread ids still gets the same
 * uniform 403 for a booking thread as for any other thread they are not in, and learns nothing from the refusal.
 */
async function refuseBookingLinkedThread(threadId: string, res: Parameters<Parameters<typeof r.get>[1]>[1]): Promise<boolean> {
  const linked = await bookingLinkedThread(threadId);
  if (!linked) return false;
  res.status(409).json({ ok: false, error: CATERING_BOOKING_THREAD_CODE, code: CATERING_BOOKING_THREAD_CODE, message: CATERING_BOOKING_THREAD_MESSAGE });
  return true;
}

/**
 * GET /api/dm/threads
 * List the current user's DM threads with lastMessage + unread count.
 */
r.get("/threads", requireAuth, async (req, res) => {
  const userId = req.user!.id;

  // All participant rows for this user
  const parts = await db
    .select()
    .from(dmParticipants)
    .where(eq(dmParticipants.userId, userId));

  // Booking conversations are not generic DMs: they never appear in the generic thread list, so a booking thread id
  // can never be picked up here and used as navigation state or as authority anywhere else.
  const participantThreadIds: string[] = parts.map((p: { threadId: string }) => p.threadId);
  const linkedIds = await bookingLinkedThreadIds(participantThreadIds);
  const threadIds = participantThreadIds.filter((id: string) => !linkedIds.has(id));
  if (threadIds.length === 0) return res.json({ ok: true, threads: [] });

  const threads = await db
    .select()
    .from(dmThreads)
    .where(inArray(dmThreads.id, threadIds));

  // Load all participants for these threads
  const allParticipants = await db
    .select()
    .from(dmParticipants)
    .where(inArray(dmParticipants.threadId, threadIds));

  // Get unique user IDs from participants
  const participantUserIds = Array.from(new Set(allParticipants.map(p => p.userId)));

  // Import users table to get user details
  const { users } = await import("../../shared/schema");

  // Load user details for all participants (only if we have any)
  const participantUsers = participantUserIds.length > 0
    ? await db
        .select({
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          avatar: users.avatar,
        })
        .from(users)
        .where(inArray(users.id, participantUserIds))
    : [];

  // Create a map of thread ID to participants with user details
  const participantsByThread = new Map<string, typeof participantUsers>();
  for (const thread of threads) {
    const threadParticipantIds = allParticipants
      .filter(p => p.threadId === thread.id)
      .map(p => p.userId);
    participantsByThread.set(
      thread.id,
      participantUsers.filter(u => threadParticipantIds.includes(u.id))
    );
  }

  // Pull recent messages across all my threads once (avoid N+1)
  const recentMessages = await db
    .select()
    .from(dmMessages)
    .where(inArray(dmMessages.threadId, threadIds))
    .orderBy(desc(dmMessages.createdAt))
    .limit(500);

  const lastByThread = new Map<string, (typeof recentMessages)[number]>();
  for (const m of recentMessages) {
    if (!lastByThread.has(m.threadId)) lastByThread.set(m.threadId, m);
  }

  // Compute an approximate unread count by comparing to lastReadAt
  const unreadByThread: Record<string, number> = {};
  for (const th of threads) {
    const me = parts.find((p) => p.threadId === th.id);
    const base = recentMessages.filter(
      (m) => m.threadId === th.id && m.senderId !== userId
    );
    if (!me?.lastReadAt) {
      unreadByThread[th.id] = base.length;
    } else {
      const t0 = new Date(me.lastReadAt).getTime();
      unreadByThread[th.id] = base.filter(
        (m) => new Date(m.createdAt).getTime() > t0
      ).length;
    }
  }

  res.json({
    ok: true,
    threads: threads.map((t) => ({
      ...t,
      lastMessage: lastByThread.get(t.id) || null,
      unread: unreadByThread[t.id] || 0,
      participants: participantsByThread.get(t.id) || [],
    })),
  });
});

/**
 * GET /api/dm/threads/:id
 * Get a single thread with participant details
 */
r.get("/threads/:id", requireAuth, async (req, res) => {
  const userId = req.user!.id;
  const { id } = req.params;

  // Membership check
  const member = await db
    .select()
    .from(dmParticipants)
    .where(and(eq(dmParticipants.threadId, id), eq(dmParticipants.userId, userId)))
    .limit(1);
  if (member.length === 0) return res.status(403).json({ ok: false, error: "forbidden" });

  if (await refuseBookingLinkedThread(id, res)) return;

  // Get thread
  const [thread] = await db
    .select()
    .from(dmThreads)
    .where(eq(dmThreads.id, id))
    .limit(1);
  if (!thread) return res.status(404).json({ ok: false, error: "not found" });

  // Get all participants for this thread
  const participants = await db
    .select()
    .from(dmParticipants)
    .where(eq(dmParticipants.threadId, id));

  const participantUserIds = participants.map(p => p.userId);

  // Import users table to get user details
  const { users } = await import("../../shared/schema");

  // Load user details for all participants
  const participantUsers = participantUserIds.length > 0
    ? await db
        .select({
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          avatar: users.avatar,
        })
        .from(users)
        .where(inArray(users.id, participantUserIds))
    : [];

  res.json({
    ok: true,
    ...thread,
    participants: participantUsers,
  });
});

/**
 * GET /api/dm/threads/:id/messages?take=30&before=ISO_DATE
 * Paged messages (newest→oldest on wire; we reverse for display).
 */
r.get("/threads/:id/messages", requireAuth, async (req, res) => {
  const userId = req.user!.id;

  const { id } = req.params;
  const take = Math.min(Number(req.query.take) || 30, 100);
  const before = req.query.before ? new Date(String(req.query.before)) : undefined;

  // Membership check
  const member = await db
    .select()
    .from(dmParticipants)
    .where(and(eq(dmParticipants.threadId, id), eq(dmParticipants.userId, userId)))
    .limit(1);
  if (member.length === 0) return res.status(403).json({ ok: false, error: "forbidden" });

  if (await refuseBookingLinkedThread(id, res)) return;

  const whereExpr = before
    ? and(eq(dmMessages.threadId, id), lt(dmMessages.createdAt, before))
    : eq(dmMessages.threadId, id);

  const rows = await db
    .select()
    .from(dmMessages)
    .where(whereExpr)
    .orderBy(desc(dmMessages.createdAt))
    .limit(take);

  // Get unique sender IDs from messages
  const senderIds = Array.from(new Set(rows.map(m => m.senderId)));

  // Import users table to get sender details
  const { users } = await import("../../shared/schema");

  // Load user details for all senders
  const senders = senderIds.length > 0
    ? await db
        .select({
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          avatar: users.avatar,
        })
        .from(users)
        .where(inArray(users.id, senderIds))
    : [];

  // Create a map of sender ID to sender details
  const senderMap = new Map(senders.map(s => [s.id, s]));

  // Add sender details to each message
  const messagesWithSenders = rows.map(m => ({
    ...m,
    sender: senderMap.get(m.senderId) || null,
  }));

  res.json({ ok: true, messages: messagesWithSenders.reverse() });
});

/**
 * POST /api/dm/threads
 * Create a thread (reuses 1:1 when possible).
 * body: { participantIds: string[], title?: string, isGroup?: boolean }
 */
r.post("/threads", requireAuth, async (req, res) => {
  const userId = req.user!.id;

  const body = parseRequestBody(z.object({
    participantIds: z.array(z.string()).min(1).max(99),
    title: z.string().max(120).optional(),
    isGroup: z.boolean().optional().default(false),
  }), req.body, res);
  if (!body) return;

  // A thread needs someone else in it. Said plainly here, so the participant lock below never has
  // to answer this case with "this account is no longer available".
  if (body.participantIds.every((id) => id === userId)) {
    return res.status(400).json({ ok: false, error: "Pick someone to message." });
  }

  // Only a NEW conversation spends the member's budgets (dm-send-limit.ts): one conversation, and one unit per other person
  // put into it. They are taken at the point of creation, after the reuse lookup, so a member out of budget can still open a
  // conversation they already have, and a reopen in flight never holds a unit.
  let spent: { release: () => void } | null = null;
  const refuseNewThread = (retryAfterSeconds: number) => {
    res.setHeader("Retry-After", String(retryAfterSeconds));
    return res.status(429).json({ ok: false, code: DM_RATE_LIMITED, error: DM_THREAD_RATE_LIMITED_MESSAGE, retryAfterSeconds });
  };

  try {
    const result = await db.transaction(async (tx: any) => {
      // Lock every participant, in id order, for the whole reuse-or-create decision: a status
      // change committing between the recipient check and the insert would otherwise leave a
      // thread nobody can write to, or admit a recipient who can no longer receive.
      await lockAvailableDmParticipants(tx, userId, body.participantIds);

      // Reuse 1:1 threads
      if (!body.isGroup && body.participantIds.length === 1) {
        const other = body.participantIds[0];

        const mine = await tx
          .select()
          .from(dmParticipants)
          .where(eq(dmParticipants.userId, userId));
        const theirs = await tx
          .select()
          .from(dmParticipants)
          .where(eq(dmParticipants.userId, other));

        const mySet = new Set(mine.map((p: { threadId: string }) => p.threadId));
        const candidates: string[] = theirs.map((p: { threadId: string }) => p.threadId).filter((id: string) => mySet.has(id));
        // A booking conversation is never adopted as the pair's generic 1:1 thread. Without this the reuse below would
        // hand a booking thread id back to a generic caller, and the same two people's ordinary DMs would land inside a
        // booking's history. The pair keeps a generic thread and one distinct conversation per booking.
        const linked = await bookingLinkedThreadIds(candidates);
        const shared = candidates.find((id: string) => !linked.has(id));
        if (shared) return { threadId: shared, reused: true };
      }

      const uniqueIds = Array.from(new Set([userId, ...body.participantIds]));
      const conversation = dmNewThreadLimiter.take(userId);
      if (!conversation.ok) return { limited: conversation.retryAfterSeconds } as const;
      const people = dmNewRecipientLimiter.take(userId, undefined, uniqueIds.length - 1);
      if (!people.ok) {
        conversation.release();
        return { limited: people.retryAfterSeconds } as const;
      }
      spent = { release: () => { conversation.release(); people.release(); } };

      // Create new thread + participants
      const [thread] = await tx
        .insert(dmThreads)
        .values({ isGroup: body.isGroup, title: body.title })
        .returning();

      await tx.insert(dmParticipants).values(
        uniqueIds.map((uid, i) => ({
          threadId: thread.id,
          userId: uid,
          role: i === 0 ? "owner" : "member",
        }))
      );

      return { threadId: thread.id, reused: false };
    });
    if ("limited" in result && result.limited !== undefined) return refuseNewThread(result.limited);
    res.json({ ok: true, ...result });
  } catch (error) {
    (spent as { release: () => void } | null)?.release(); // nothing was created, so nothing is spent

    if (error instanceof MemberContentWriteBlockedError) {
      return res.status(409).json({ ok: false, code: error.code, error: error.message });
    }
    throw error;
  }
});

/**
 * POST /api/dm/threads/:id/messages
 * Send a message in a thread (must be a member).
 * body: { text: string, attachments?: {name,url,type?}[] }
 */
r.post("/threads/:id/messages", requireAuth, async (req, res) => {
  const userId = req.user!.id;

  const { id } = req.params;
  const body = parseRequestBody(dmMessageBodySchema, req.body, res);
  if (!body) return;

  const member = await db
    .select()
    .from(dmParticipants)
    .where(and(eq(dmParticipants.threadId, id), eq(dmParticipants.userId, userId)))
    .limit(1);
  if (member.length === 0) return res.status(403).json({ ok: false, error: "forbidden" });

  if (await refuseBookingLinkedThread(id, res)) return;

  // After the participant and booking refusals, so a non-participant is told "forbidden" and learns nothing about the
  // limit; before the write, and shared with the socket's `send` (dm-send-limit.ts).
  const allowance = dmMessageLimiter.take(userId);
  if (!allowance.ok) {
    res.setHeader("Retry-After", String(allowance.retryAfterSeconds));
    return res.status(429).json({ ok: false, code: DM_RATE_LIMITED, error: DM_RATE_LIMITED_MESSAGE, retryAfterSeconds: allowance.retryAfterSeconds });
  }

  // The membership and status checks above happened before this handler took any lock, so they can
  // go stale mid-request. Re-take them under the sender's users row, in the same transaction as the
  // message and the read marker, so a suspension cannot be outrun by an in-flight send.
  let msg: typeof dmMessages.$inferSelect;
  try {
    msg = await db.transaction(async (tx: any) => {
      await lockMemberForContentWrite(tx, userId);

      const currentMembership = await tx
        .select({ id: dmParticipants.id })
        .from(dmParticipants)
        .where(and(eq(dmParticipants.threadId, id), eq(dmParticipants.userId, userId)))
        .limit(1);
      if (!currentMembership.length) throw new MemberContentWriteBlockedError();

      // Re-check the booking link inside the transaction too: the service above reads on its own
      // connection, so a conversation linked to a booking meanwhile would slip past it.
      const linked = await tx.execute(sql`
        SELECT 1 FROM catering_booking_conversations WHERE thread_id = ${id} LIMIT 1
      `);
      const linkedRows = (linked as any)?.rows ?? (Array.isArray(linked) ? linked : []);
      if (linkedRows.length) throw new MemberContentWriteBlockedError();

      const [created] = await tx
        .insert(dmMessages)
        .values({
          threadId: id,
          senderId: userId,
          body: body.text,
          attachments: body.attachments ?? [],
        })
        .returning();

      // Mark my read
      await tx
        .update(dmParticipants)
        .set({ lastReadMessageId: created.id, lastReadAt: new Date() })
        .where(and(eq(dmParticipants.threadId, id), eq(dmParticipants.userId, userId)));

      return created;
    });
  } catch (error) {
    allowance.release();
    if (error instanceof MemberContentWriteBlockedError) {
      return res.status(409).json({ ok: false, code: error.code, error: error.message });
    }
    throw error;
  }

  // Notify other participants. Deliberately in its own transaction, not the sender's: holding the
  // sender's row while taking a recipient's row deadlocks against that recipient sending back at
  // the same moment. Recipients are locked and re-read inside this transaction, so a suspension
  // landing between choosing recipients and writing their rows cannot slip an alert through.
  try {
    const { users } = await import("../../shared/schema");
    const { notifications } = await import("../../shared/schema");
    const [sender] = await db
      .select({ displayName: users.displayName, username: users.username })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const senderName = sender?.displayName || sender?.username || "Someone";

    await db.transaction(async (tx: any) => {
      const recipients = await lockNotifiableThreadRecipients(tx, id, userId);
      if (recipients.length === 0) return;
      await tx.insert(notifications).values(
        recipients.map((recipientId) => ({
          userId: recipientId,
          type: "message",
          title: `New message from ${senderName}`,
          message: body.text.length > 80 ? body.text.slice(0, 80) + "…" : body.text,
          linkUrl: `/messages`,
          priority: "normal",
        }))
      );
    });
  } catch {
    // never break message delivery
  }

  res.json({ ok: true, message: msg });
});

/** Is `messageId` a message of `threadId`? The read marker's only admissible values. */
async function isMessageInThread(threadId: string, messageId: string): Promise<boolean> {
  const [row] = await db.select({ id: dmMessages.id }).from(dmMessages)
    .where(and(eq(dmMessages.id, messageId), eq(dmMessages.threadId, threadId))).limit(1);
  return Boolean(row);
}

/**
 * POST /api/dm/threads/:id/read
 * body: { lastReadMessageId?: string }
 */
r.post("/threads/:id/read", requireAuth, async (req, res) => {
  const userId = req.user!.id;

  const { id } = req.params;
  const body = parseRequestBody(dmReadBodySchema, req.body, res);
  if (!body) return;

  const member = await db
    .select()
    .from(dmParticipants)
    .where(and(eq(dmParticipants.threadId, id), eq(dmParticipants.userId, userId)))
    .limit(1);
  if (member.length === 0) return res.status(403).json({ ok: false, error: "forbidden" });

  if (await refuseBookingLinkedThread(id, res)) return;

  // A read marker must be a message in THIS thread. Before, any id was stored, including a message of another thread
  // the caller had seen elsewhere; the catering read route already refuses that (catering-booking-communication.ts).
  if (body.lastReadMessageId && !(await isMessageInThread(id, body.lastReadMessageId))) {
    return res.status(400).json({ ok: false, error: "message_not_in_thread" });
  }

  await db
    .update(dmParticipants)
    .set({ lastReadMessageId: body.lastReadMessageId ?? null, lastReadAt: new Date() })
    .where(and(eq(dmParticipants.threadId, id), eq(dmParticipants.userId, userId)));

  res.json({ ok: true });
});

export default r;
