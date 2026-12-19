/**
 * The text a caller gets when a route fails for a reason that is the server's, not theirs.
 *
 * A caught error's own message is for the log, never for the answer. A Postgres error's message names tables, columns and constraints,
 * and some (`invalid input syntax for type uuid: "..."`) repeat the value typed; a library's can carry a path or a host. The app's
 * errorHandler (middleware/error-handler.ts) already keeps it out of every answer outside development, but a route that catches and
 * answers itself never reaches errorHandler, and about seventy did that with `error.message` until 2026-12-19.
 * routes/error-detail-sweep.test.ts makes every database call fail with a canary message and requires it in no answer.
 *
 * Usage, in a catch block: `res.status(500).json({ error: hideServerError(req, error, "Failed to load notifications") })`. The error is
 * logged with the route it came from (the route's pattern, not the URL, so ids and tokens in the path are not written to the log) and
 * the fixed message is returned for the answer.
 */
type RouteLike = { method?: string; baseUrl?: string; route?: { path?: unknown } };

export function hideServerError(req: RouteLike, error: unknown, publicMessage: string): string {
  const route = `${req.method ?? "?"} ${req.baseUrl ?? ""}${typeof req.route?.path === "string" ? req.route.path : ""}`;
  console.error(`[${route}] ${publicMessage}:`, error);
  return publicMessage;
}
