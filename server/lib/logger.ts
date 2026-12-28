// server/lib/logger.ts
//
// Diagnostic lines for the social sign-in callbacks (Google, Facebook, TikTok).
//
// This used to append to `logs/oauth-debug.log` in the app's working directory: a file that was never rotated,
// never cleared, and on every sign-in recorded the member's email address (and on a failure, the whole driver
// error, whose `detail` can repeat the value that failed, such as an email). That is a store of members' personal
// data that no privacy notice, retention rule or closure path knows about.
//
// So it now writes NO file, and it passes on only a fixed set of non-identifying fields. Anything else handed to it
// is dropped, not redacted, so a future caller cannot log an email by adding a key.
const ALLOWED_FIELDS = new Set(["provider", "type", "code", "missingColumn", "isPlaceholder"]);

export type OAuthLogFields = Record<string, unknown>;

/** Keeps only allowlisted fields whose value is a short primitive; everything else is dropped. */
export function safeOAuthLogFields(fields?: OAuthLogFields): Record<string, string | number | boolean> {
  const safe: Record<string, string | number | boolean> = {};
  if (!fields) return safe;
  for (const [key, value] of Object.entries(fields)) {
    if (!ALLOWED_FIELDS.has(key)) continue;
    if (typeof value === "boolean" || typeof value === "number") safe[key] = value;
    // Error class names, SQLSTATE codes and column names are short identifiers; anything with an @ or a space is not.
    else if (typeof value === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(value)) safe[key] = value;
  }
  return safe;
}

export function logOAuthEvent(message: string, fields?: OAuthLogFields): void {
  const safe = safeOAuthLogFields(fields);
  console.info(`[oauth] ${message}${Object.keys(safe).length ? ` ${JSON.stringify(safe)}` : ""}`);
}

/** Logs a sign-in callback failure without its message, detail or the error object: those can carry the email. */
export function logOAuthFailure(provider: string, error: unknown, extra?: OAuthLogFields): void {
  const code = (error as { code?: unknown } | null)?.code;
  logOAuthEvent("callback failed", {
    provider,
    type: (error as { constructor?: { name?: unknown } } | null)?.constructor?.name,
    code,
    ...extra,
  });
  const frames = safeStackFrames(error);
  if (frames) console.error(`[oauth] ${provider} callback failure frames:\n${frames}`);
}

/**
 * Stack frames only, never the message. A stack starts with "Name: message", and a message can span lines, including
 * lines that look like frames ("failed\n    at member@example.test"). So the exact header is cut off first, and a
 * stack whose header is not exactly that is not logged at all. What remains must look like a frame and carry no "@".
 */
export function safeStackFrames(error: unknown): string {
  if (!(error instanceof Error) || typeof error.stack !== "string") return "";
  const header = error.message ? `${error.name}: ${error.message}` : error.name;
  if (!error.stack.startsWith(header)) return "";
  return error.stack
    .slice(header.length)
    .split("\n")
    .filter((line) => /^\s+at [^\s@]+( \([^\s@()]+\))?$|^\s+at [^\s@()]+$/.test(line))
    .slice(0, 8)
    .join("\n");
}

/**
 * What a sign-in callback hands to passport instead of the original failure. Passport passes a verify error on to the
 * route (Google) or to Express's error handler (Facebook, TikTok), and both log what they are given, so the original,
 * whose message and `detail` can repeat the member's email, must not travel. It keeps only what the route needs to
 * choose a redirect: a short SQLSTATE-like code, and whether the database was unreachable.
 */
export class OAuthCallbackError extends Error {
  readonly code?: string;
  readonly status?: number;
  constructor(provider: string, original: unknown, databaseUnavailable: boolean) {
    // The 503-plus-"database" shape is one isDatabaseUnavailableError already recognises.
    super(databaseUnavailable ? `${provider} sign-in failed: database unavailable` : `${provider} sign-in failed`);
    this.name = "OAuthCallbackError";
    const code = (original as { code?: unknown } | null)?.code;
    if (typeof code === "string" && /^[A-Za-z0-9_]{1,32}$/.test(code)) this.code = code;
    if (databaseUnavailable) this.status = 503;
  }
}
