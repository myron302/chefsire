/**
 * How fast one member may send direct messages, and start new conversations, on EITHER transport.
 *
 * Before 2026-12-18 neither POST /api/dm/threads/:id/messages nor the socket `send` event had any limit, so one member
 * could write messages (and a notification row per recipient per message) as fast as the server would take them, and
 * POST /api/dm/threads could open a conversation with every member in turn. The IP-keyed limiters in
 * middleware/rate-limit.ts would not have helped: the socket never passes through Express middleware, and the socket was
 * already once a second door around the HTTP route's rules (dm-message-body.ts). So the budget is keyed by the
 * AUTHENTICATED member and shared by both transports: one limiter object, imported by both.
 *
 * The numbers are a judgment, taken by a launch-campaign run (#1536) rather than handed down: generous for a person
 * typing, small for a script. Change them here.
 *
 * In memory, per process, like the other limiters in this server (single-process deployment). A restart forgets them.
 */

export type LimitWindow = { ms: number; limit: number };

export type LimitDecision =
  | { ok: true; release: () => void }
  | { ok: false; retryAfterSeconds: number };

export function createSlidingWindowLimiter(windows: readonly LimitWindow[]) {
  const longest = Math.max(...windows.map((w) => w.ms));
  const taken = new Map<string, number[]>();

  return {
    /**
     * Takes one unit of `key`'s budget, or refuses. A caller whose action then does not happen (refused, failed,
     * or did not count) calls `release()`, so only actions that happened spend the budget. Taking before acting,
     * rather than counting after, means concurrent requests cannot all pass one check together.
     */
    take(key: string, now = Date.now()): LimitDecision {
      const stamps = (taken.get(key) ?? []).filter((t) => t > now - longest);
      let waitMs = 0;
      for (const w of windows) {
        const inWindow = stamps.filter((t) => t > now - w.ms);
        if (inWindow.length >= w.limit) waitMs = Math.max(waitMs, inWindow[inWindow.length - w.limit] + w.ms - now);
      }
      if (waitMs > 0) {
        if (stamps.length) taken.set(key, stamps); else taken.delete(key);
        return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)) };
      }
      stamps.push(now);
      taken.set(key, stamps);
      let released = false;
      return {
        ok: true,
        release: () => {
          if (released) return;
          released = true;
          const current = taken.get(key);
          if (!current) return;
          const index = current.lastIndexOf(now);
          if (index >= 0) current.splice(index, 1);
          if (!current.length) taken.delete(key);
        },
      };
    },
  };
}

/** Messages, both transports together: 30 a minute and 300 an hour per sender. */
export const DM_MESSAGE_LIMITS: readonly LimitWindow[] = [
  { ms: 60_000, limit: 30 },
  { ms: 60 * 60_000, limit: 300 },
];

/** NEW conversations (a reused 1:1 thread does not count): 20 an hour and 100 a day per member. */
export const DM_NEW_THREAD_LIMITS: readonly LimitWindow[] = [
  { ms: 60 * 60_000, limit: 20 },
  { ms: 24 * 60 * 60_000, limit: 100 },
];

export const dmMessageLimiter = createSlidingWindowLimiter(DM_MESSAGE_LIMITS);
export const dmNewThreadLimiter = createSlidingWindowLimiter(DM_NEW_THREAD_LIMITS);

export const DM_RATE_LIMITED = "rate_limited";
export const DM_RATE_LIMITED_MESSAGE = "You're sending messages too quickly. Please wait a moment and try again.";
export const DM_THREAD_RATE_LIMITED_MESSAGE = "You've started a lot of new conversations recently. Please try again later.";
