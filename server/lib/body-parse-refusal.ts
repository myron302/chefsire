// server/lib/body-parse-refusal.ts
//
// A request body the app-wide parsers (express.json / express.urlencoded in app.ts, both body-parser 1.x) refuse is the CALLER's
// mistake: malformed JSON, a body over the 2 MB limit, too many form fields, an unknown charset or content encoding, a gzip body that
// does not inflate, a body cut off mid-way. Until 2026-12-25 every one of them reached the app's last error handler and was answered
// 500 "Internal Server Error", with none of the server-page headers, and was logged with `console.error("[ERROR]", err)`. That last
// part was the worse half: for malformed JSON body-parser's SyntaxError carries `.body`, the WHOLE raw request, so
// `POST /api/auth/reset-password` with one stray comma wrote the member's reset token into the server log, and the staff portal's login
// wrote the password (measured on `main` at 37ebc0df).
//
// So the parsers are wrapped: every error a wrapped parser passes on is MARKED as the parser's. The app's error handler answers a
// marked 4xx as what it is -- a fixed body that never echoes any part of the request -- and logs only its kind, never the body, never the
// parser's message (V8's JSON.parse messages quote the text around the fault) and never the path (some carry a token). A marked 5xx
// (body-parser's own `stream.encoding.set` / `stream.not.readable`, a fault in the server's wiring) stays a 500, logged the same way.
//
// Marked, not recognised by `type`: zlib's errors for a broken gzip body come through body-parser as `createError(400, zlibError)`, with
// a status and no `type`, and a route that throws an error that merely LOOKS like body-parser's must not be turned into a client error.
import type { NextFunction, Request, RequestHandler, Response } from "express";

const FROM_BODY_PARSER = Symbol.for("chefsire.bodyParserError");

export type BodyParseRefusal = { status: number; kind: string; error: string; clientFault: boolean };

const MESSAGES: Record<number, string> = {
  400: "The request body could not be read.",
  403: "The request body was refused.",
  413: "The request body is too large.",
  415: "The request body's encoding is not supported.",
};

/** Wraps a body parser so that every error it passes on is marked as the parser's. */
export function markParserErrors(parser: RequestHandler): RequestHandler {
  const marked = function bodyParserMarked(req: Request, res: Response, next: NextFunction) {
    parser(req, res, (err?: unknown) => {
      if (err && typeof err === "object") {
        try { Object.defineProperty(err, FROM_BODY_PARSER, { value: true }); } catch { /* frozen: cannot be marked, falls through as a 500 */ }
      }
      next(err as any);
    });
  };
  // Named after the parser (`jsonParserMarked`, `urlencodedParserMarked`), so the route walks that classify the app's middleware by
  // name (owner-path-500-sweep's OPAQUE_LAYERS) still tell the two apart.
  Object.defineProperty(marked, "name", { value: `${parser.name || "bodyParser"}Marked` });
  return marked;
}

export function classifyBodyParseRefusal(err: unknown): BodyParseRefusal | null {
  if (!err || typeof err !== "object" || (err as Record<symbol, unknown>)[FROM_BODY_PARSER] !== true) return null;
  const { type, status, statusCode, code } = err as { type?: unknown; status?: unknown; statusCode?: unknown; code?: unknown };
  const raw = typeof status === "number" ? status : typeof statusCode === "number" ? statusCode : 500;
  const kind = typeof type === "string" ? type : typeof code === "string" ? code : "unknown";
  // Only the shape of the kind is logged; keep it to a short identifier so nothing from the request can ride along in it.
  const safeKind = /^[A-Za-z0-9._-]{1,40}$/.test(kind) ? kind : "unknown";
  if (raw >= 400 && raw < 500) {
    const known = MESSAGES[raw] ? raw : 400;
    return { status: known, kind: safeKind, error: MESSAGES[known], clientFault: true };
  }
  return { status: 500, kind: safeKind, error: "Internal Server Error", clientFault: false };
}
