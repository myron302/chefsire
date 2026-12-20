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
  // Stack frames only: the first line of a stack is the error's message.
  if (error instanceof Error && error.stack) {
    const frames = error.stack.split("\n").filter((line) => /^\s+at /.test(line)).slice(0, 8).join("\n");
    if (frames) console.error(`[oauth] ${provider} callback failure frames:\n${frames}`);
  }
}
