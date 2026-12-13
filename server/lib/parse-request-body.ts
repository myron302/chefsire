import type { Response } from "express";
import type { z } from "zod";

/**
 * Validates a request body against `schema` and, when it does not fit, answers 400 itself and returns `undefined`.
 *
 * Why not `schema.parse(req.body)`: a ZodError thrown there reaches the global error handler, which answers 500. A member who sends a
 * malformed body then sees "Internal Server Error", and the server's error log fills with what is really a client mistake. The
 * write-path sweep found seven routes doing this (adaptive planner x3, direct messages x2, payments x2).
 *
 * Why not map every ZodError to 400 centrally: a schema can also fail on SERVER data (a stored row, a third-party response), and that
 * is a server fault that must stay a 500. Only the parse of what the caller sent is the caller's fault, so the 400 is decided here.
 */
export function parseRequestBody<T extends z.ZodTypeAny>(schema: T, body: unknown, res: Response, extra: Record<string, unknown> = {}): z.infer<T> | undefined {
  const parsed = schema.safeParse(body ?? {});
  if (parsed.success) return parsed.data;
  res.status(400).json({ ...extra, error: "Invalid request body", issues: parsed.error.issues.map((issue: z.ZodIssue) => ({ path: issue.path, message: issue.message })) });
  return undefined;
}
