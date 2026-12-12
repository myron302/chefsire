import { z } from "zod";

/**
 * The one definition of a DM message a member may send, used by BOTH transports.
 *
 * POST /api/dm/threads/:id/messages always validated its body with this shape. The socket `send` event validated
 * nothing: no length bound, an empty message, a non-string text, and attachments of any JSON at all were written to
 * `dm_messages` as given. No client emits `send` (client/src/api/dm.ts posts over HTTP), so the socket event was only
 * ever a second door around these rules -- a member could store a message about 125 times the HTTP limit, up to
 * Socket.IO's 1 MB frame. One schema, imported by both, is what keeps the two doors the same.
 */
export const dmMessageBodySchema = z.object({
  text: z.string().min(1).max(8000),
  attachments: z
    .array(z.object({ name: z.string(), url: z.string().url(), type: z.string().optional() }))
    .optional(),
});

export type DmMessageBody = z.infer<typeof dmMessageBodySchema>;

/**
 * A read marker, for POST /api/dm/threads/:id/read and the socket `read` event alike.
 *
 * The socket used to check `String(marker)` against the thread and then store and relay the RAW value. So an array
 * holding this thread's own message id passed the check and was stored as the Postgres array literal `{"<id>"}`, and a
 * falsy marker (`0`, `false`) skipped the check altogether and was stored as "0" or "false" -- each relayed to the
 * other participants as a read receipt. A marker is a string or absent, as the HTTP route always required.
 */
export const dmReadBodySchema = z.object({ lastReadMessageId: z.string().optional() });
