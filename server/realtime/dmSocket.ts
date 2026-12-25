// server/realtime/dmSocket.ts
import type { Server as HttpServer } from "http";
import { and, eq, sql } from "drizzle-orm";
import {
  lockMemberForContentWrite,
  MemberContentWriteBlockedError,
} from "../lib/member-content-write-lock";
import { lockNotifiableThreadRecipients } from "../lib/dm-notification-recipients";
import { db } from "../db";
import {
  dmParticipants,
  dmMessages,
} from "../../shared/schema.dm.ts";
import { users, notifications } from "../../shared/schema";
import { CATERING_BOOKING_THREAD_CODE, CATERING_BOOKING_THREAD_MESSAGE } from "../../shared/catering-booking-communication";
import { bookingLinkedThread } from "../services/catering-booking-conversation";
import { authenticateSocket, socketUserId } from "./socket-auth";
import { dmMessageBodySchema, dmReadBodySchema } from "../lib/dm-message-body";
import { DM_RATE_LIMITED, dmMessageLimiter } from "../lib/dm-send-limit";
import { socketIoServerFor } from "./socket-server";

/**
 * A DM thread that belongs to a catering booking is owned by the Phase 2I booking API and is closed to the generic
 * DM socket transport, exactly as it is closed to the generic DM HTTP routes.
 *
 * This transport is otherwise a complete bypass of every booking rule. It authorizes on `dm_participants`
 * membership alone, so through it a booking conversation could be sent to after cancellation or completion, have its
 * read marker set to an arbitrary client-supplied id (non-monotonic, and not even required to be a message of the
 * thread), receive arbitrary attachment URLs the booking file contract forbids, skip the message idempotency ledger
 * entirely, and emit notifications carrying message body text that booking notifications deliberately never include.
 *
 * The booking-link determination is the SAME canonical `bookingLinkedThread` the HTTP guard uses, and the refusal
 * carries the same shared code and message, so the two transports cannot drift into different answers.
 */
async function refuseBookingLinkedThread(socket: any, threadId: string): Promise<boolean> {
  let linked: { bookingId: string } | null;
  try {
    linked = await bookingLinkedThread(threadId);
  } catch {
    // The lookup itself failed -- a transient database outage, say. We cannot tell whether this thread belongs to a
    // booking, so the operation is REFUSED rather than allowed to fall through into generic DM behaviour: proceeding
    // on an unknown answer is exactly how a booking conversation would be reached during an outage. The rejection is
    // consumed here, so it can never escape a listener and reach the process-level `unhandledRejection` handler,
    // which exits the process. The client is told only that the check was unavailable -- no query, driver detail or
    // stack trace is disclosed.
    socket.emit("error", { error: "thread_check_unavailable", code: "thread_check_unavailable", message: "This conversation could not be verified right now. Please try again." });
    return true;
  }
  if (!linked) return false;
  socket.emit("error", { error: CATERING_BOOKING_THREAD_CODE, code: CATERING_BOOKING_THREAD_CODE, message: CATERING_BOOKING_THREAD_MESSAGE });
  return true;
}

/**
 * Registers an async socket listener behind an error boundary.
 *
 * Socket.IO does not consume the promise an async listener returns, so a rejection inside one becomes an unhandled
 * rejection -- and this process exits on those. Nor does it consume a synchronous throw, which exits the process the
 * same way; running the handler inside `.then` turns both into a rejection this boundary catches, including a TypeError
 * from destructuring a missing payload. Every listener in this file that takes a payload is registered through it.
 * No socket event, typing indicator included, must ever be able to restart ChefSire. The
 * boundary answers with the same bounded `error` event shape the other handlers use and never forwards the
 * underlying message, so a database failure cannot become a disclosure either.
 */
function onAsyncSocketEvent<T>(socket: any, event: string, failure: string, handler: (payload: T) => Promise<void>): void {
  socket.on(event, (payload: T) => {
    void Promise.resolve()
      .then(() => handler(payload))
      .catch(() => { socket.emit("error", { error: failure }); });
  });
}

/**
 * Is this user currently a participant of this thread, according to the database?
 *
 * Every handler below asks this before doing anything, and always about the AUTHENTICATED user --
 * never about a user named in the event payload. It is a named dependency so the authorization
 * rule can be exercised directly in tests rather than only through a live database.
 */
type DmSendPayload = {
  threadId: string;
  text: string;
  attachments?: Array<{ name: string; url: string; type?: string }>;
};

export type DmThreadMembershipCheck = (threadId: string, userId: string) => Promise<boolean>;

const isThreadParticipantInDatabase: DmThreadMembershipCheck = async (threadId, userId) => {
  const member = await db
    .select()
    .from(dmParticipants)
    .where(and(eq(dmParticipants.threadId, threadId), eq(dmParticipants.userId, userId)))
    .limit(1);
  return member.length > 0;
};

export type DmRealtimeOptions = {
  /** Overridden only by tests; production always uses the `dm_participants` query above. */
  isThreadParticipant?: DmThreadMembershipCheck;
};

export function attachDmRealtime(httpServer: HttpServer, options: DmRealtimeOptions = {}) {
  const isThreadParticipant = options.isThreadParticipant ?? isThreadParticipantInDatabase;

  // One Socket.IO server per HTTP server, shared with the other realtime module, with the allowlisted-origin policy applied to every
  // handshake (never `origin: true`). See socket-server.ts and lib/cors-policy.ts.
  const io = socketIoServerFor(httpServer);

  // Namespace for DMs
  const ns = io.of("/dm");

  // Identity comes from a verified token, never from anything the client asserts about itself.
  // An unauthenticated connection is refused here, so it never joins a thread room and never
  // receives a message, a typing indicator or a read receipt.
  ns.use(authenticateSocket);

  ns.on("connection", (socket) => {
    // The one identity every handler below acts on. It is read once, from server-side socket
    // state, so no handler can be tricked into taking an actor from a payload or a handshake.
    const userId = socketUserId(socket);

    // Every listener below is registered through onAsyncSocketEvent, not raw `socket.on`. Each handler destructures
    // its payload in its parameter list, which runs BEFORE its own try/catch: a client that emits "join" (or send,
    // read, leave) with no payload or `null` threw a TypeError there, and Socket.IO consumes neither a listener's
    // throw nor its promise, so the process-level handler exited ChefSire. One signed-in member could restart the
    // server for everyone. socket-malformed-payload.test.ts emits every registered event with malformed payloads.

    // Join a thread room (only if member)
    onAsyncSocketEvent<{ threadId: string }>(socket, "join", "join failed", async ({ threadId }) => {
      try {
        if (!(await isThreadParticipant(threadId, userId))) {
          socket.emit("error", { error: "forbidden" });
          return;
        }

        // After the membership check, so a stranger guessing thread ids gets the same uniform "forbidden" for a
        // booking thread as for any other thread they are not in, and learns nothing from the refusal.
        if (await refuseBookingLinkedThread(socket, threadId)) return;

        socket.join(threadId);
        socket.emit("joined", { threadId });
      } catch (e: any) {
        console.error("[dm socket] join failed:", e);
        socket.emit("error", { error: "join failed" });
      }
    });

    // Leave a thread room
    onAsyncSocketEvent<{ threadId: string }>(socket, "leave", "leave failed", async ({ threadId }) => {
      await socket.leave(threadId);
    });

    // Typing indicator
    // Not a mutation, but it emits into a thread room without requiring membership, so it is refused too: the rule
    // is simply that a booking-linked thread is not usable through this transport at all. Registered through the
    // async error boundary because this listener has no try/catch of its own, and an unhandled rejection here would
    // exit the process.
    onAsyncSocketEvent<{ threadId: string; typing: boolean }>(socket, "typing", "typing failed", async ({ threadId, typing }) => {
      // Membership FIRST, exactly as join/send/read do it. Classifying before authorizing made this handler a
      // disclosure oracle: an authenticated non-participant who guessed a thread id got the distinctive
      // catering_booking_thread refusal for a booking thread and silence for an ordinary one, so the difference in
      // response told them which threads belong to catering bookings. Authorizing first collapses both cases to the
      // same uniform "forbidden", and it also stops a non-participant broadcasting a typing indicator into a room
      // they were never in.
      if (!(await isThreadParticipant(threadId, userId))) {
        socket.emit("error", { error: "forbidden" });
        return;
      }

      // Only a proven participant ever learns that this thread belongs to a booking, and they are told so they can
      // open the booking workspace instead.
      if (await refuseBookingLinkedThread(socket, threadId)) return;

      socket.to(threadId).emit("typing", { threadId, userId, typing });
    });

    // Send message over socket (persists + broadcasts)
    onAsyncSocketEvent<DmSendPayload>(
      socket,
      "send",
      "send failed",
      async (payload) => {
        try {
          // The same rules as POST /api/dm/threads/:id/messages, from the same schema, checked first -- before the
          // membership lookup, exactly as the HTTP route parses its body before anything else. This event used to
          // validate nothing (see dm-message-body.ts). The refusal says nothing about the thread, so it is no oracle.
          const threadId = payload?.threadId;
          const body = dmMessageBodySchema.safeParse(payload);
          if (typeof threadId !== "string" || !threadId || !body.success) {
            socket.emit("error", { error: "invalid_message" });
            return;
          }
          const { text, attachments } = body.data;

          // Auth: the AUTHENTICATED user must be a participant. The payload carries the thread
          // and the text; it does not get to say who is sending.
          if (!(await isThreadParticipant(threadId, userId))) {
            socket.emit("error", { error: "forbidden" });
            return;
          }

          // Refused before anything is written, so no message row can exist by the time it answers.
          if (await refuseBookingLinkedThread(socket, threadId)) return;

          // The same per-member budget as POST /api/dm/threads/:id/messages, from the same limiter object, at the same
          // point (after the participant and booking refusals, before the write). Without it this event was a way
          // around the HTTP limit, as it once was around the HTTP body rules.
          const allowance = dmMessageLimiter.take(userId);
          if (!allowance.ok) {
            socket.emit("error", { error: DM_RATE_LIMITED, retryAfterSeconds: allowance.retryAfterSeconds });
            return;
          }

          // A socket authenticated before a suspension stays connected, and this event never goes
          // back through HTTP requireAuth. Take the same users-row lock the HTTP send path takes,
          // in one transaction with the message and the read marker, so nothing lands half-written.
          let msg: typeof dmMessages.$inferSelect;
          try {
            msg = await db.transaction(async (tx: any) => {
              await lockMemberForContentWrite(tx, userId);

              const activeMember = await tx
                .select({ id: dmParticipants.id })
                .from(dmParticipants)
                .where(and(eq(dmParticipants.threadId, threadId), eq(dmParticipants.userId, userId)))
                .limit(1);
              if (!activeMember.length) throw new MemberContentWriteBlockedError();

              const booking = await tx.execute(sql`
                SELECT 1 FROM catering_booking_conversations
                WHERE thread_id = ${threadId} LIMIT 1
              `);
              const bookingRows = (booking as any)?.rows ?? (Array.isArray(booking) ? booking : []);
              if (bookingRows.length) throw new MemberContentWriteBlockedError();

              const [created] = await tx
                .insert(dmMessages)
                .values({
                  threadId,
                  senderId: userId,
                  body: String(text || ""),
                  attachments: attachments ?? [],
                })
                .returning();

              // Mark my read position
              await tx
                .update(dmParticipants)
                .set({ lastReadMessageId: created.id, lastReadAt: new Date() })
                .where(and(eq(dmParticipants.threadId, threadId), eq(dmParticipants.userId, userId)));

              return created;
            });
          } catch (error) {
            allowance.release(); // nothing was written, so nothing is spent
            throw error;
          }

          // Notifications run in their own transaction after the sender's lock is released,
          // deliberately: writing another participant's row inside it can deadlock against that
          // participant sending back at the same moment. Recipients are locked and re-read inside
          // that transaction, the same way the HTTP send path does it, so a suspension landing
          // between choosing recipients and writing their rows cannot slip an alert through.
          // Best effort -- the message itself is already committed.
          try {
            // Get sender info
            const [sender] = await db
              .select()
              .from(users)
              .where(eq(users.id, userId))
              .limit(1);

            await db.transaction(async (tx: any) => {
              const recipients = await lockNotifiableThreadRecipients(tx, threadId, userId);
              if (recipients.length === 0) return;
              await tx.insert(notifications).values(
                recipients.map((recipientId) => ({
                  userId: recipientId,
                  type: "dm",
                  title: `New message from ${sender?.displayName || sender?.username || "Someone"}`,
                  message: text.substring(0, 100) + (text.length > 100 ? "..." : ""),
                  linkUrl: `/dm/${threadId}`,
                  metadata: {
                    threadId,
                    senderId: userId,
                    messageId: msg.id,
                  },
                })),
              );
            });
          } catch {
            // never break message delivery
          }

          // Broadcast to everyone in the room (including sender for confirm)
          ns.to(threadId).emit("message", { threadId, message: msg });
        } catch (e: any) {
          if (e instanceof MemberContentWriteBlockedError) {
            socket.emit("error", { error: e.code });
          } else {
            console.error("[dm socket] send failed:", e);
            socket.emit("error", { error: "send failed" });
          }
        }
      }
    );

    // Mark read via socket
    onAsyncSocketEvent<{ threadId: string; lastReadMessageId?: string }>(
      socket,
      "read",
      "read failed",
      async (payload) => {
        try {
          // The HTTP route's rules, from the same schema, before anything else (see dmReadBodySchema).
          const threadId = payload?.threadId;
          const body = dmReadBodySchema.safeParse(payload);
          if (typeof threadId !== "string" || !threadId || !body.success) {
            socket.emit("error", { error: "invalid_read" });
            return;
          }
          const { lastReadMessageId } = body.data;

          if (!(await isThreadParticipant(threadId, userId))) {
            socket.emit("error", { error: "forbidden" });
            return;
          }

          // Refused before the participant row is touched: this handler would otherwise write an arbitrary
          // client-supplied marker with a wall-clock timestamp, defeating the monotonic booking read semantics.
          if (await refuseBookingLinkedThread(socket, threadId)) return;

          // The same rule as POST /api/dm/threads/:id/read: a marker must be a message of this thread. Refused before the
          // write and before the receipt, which would otherwise relay a foreign id to this thread's other participants.
          if (lastReadMessageId) {
            const [inThread] = await db.select({ id: dmMessages.id }).from(dmMessages)
              .where(and(eq(dmMessages.id, lastReadMessageId), eq(dmMessages.threadId, threadId))).limit(1);
            if (!inThread) {
              socket.emit("error", { error: "message_not_in_thread" });
              return;
            }
          }

          await db
            .update(dmParticipants)
            .set({ lastReadMessageId: lastReadMessageId ?? null, lastReadAt: new Date() })
            .where(and(eq(dmParticipants.threadId, threadId), eq(dmParticipants.userId, userId)));

          // Notify others of read receipt
          socket.to(threadId).emit("read", { threadId, userId, lastReadMessageId: lastReadMessageId ?? null });
        } catch (e: any) {
          console.error("[dm socket] read failed:", e);
          socket.emit("error", { error: "read failed" });
        }
      }
    );

    socket.on("disconnect", () => {
      // no-op; hook available for presence if you add it later
    });
  });

  // Returned so callers (and the security tests) can observe the live namespace -- room
  // membership above all, which is the only trustworthy view of what a connection was allowed to
  // join. Nothing here grants authority; the namespace is already fully guarded.
  return { namespace: ns };
}
