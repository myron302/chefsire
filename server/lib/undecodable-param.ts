// server/lib/undecodable-param.ts
//
// A path parameter whose percent-escapes do not decode (`/api/meal-planner/week/shared/<token>%E0/comments`, a share or gift link an
// email client mangled) makes Express 4's router throw from `decode_param` (express/lib/router/layer.js): a URIError whose message it
// rewrites to `Failed to decode param '<the raw value>'`, with status 400. Until 2026-12-25 the app's last error handler answered that
// 500 and logged it with `console.error("[ERROR]", err)`, so the raw parameter, a share token included, went into the server log
// (found by the independent review on #1908; measured on `main` at 37ebc0df).
//
// Recognised narrowly: a URIError, status 400, and Express's own message shape. Anything else is left to the generic handler.
export function isUndecodablePathParam(err: unknown): boolean {
  if (!(err instanceof URIError)) return false;
  const { status, statusCode } = err as URIError & { status?: unknown; statusCode?: unknown };
  return (status === 400 || statusCode === 400) && err.message.startsWith("Failed to decode param '");
}

export const UNDECODABLE_PARAM_ERROR = "The address could not be read.";
