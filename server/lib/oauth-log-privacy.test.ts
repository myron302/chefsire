/**
 * The social sign-in callbacks must not write a member's email (or provider id, or a driver error that can repeat
 * either) to disk or to the server log.
 *
 * Before 2026-12-19 every Google, Facebook and TikTok sign-in appended `{ email }` to `logs/oauth-debug.log` in the
 * app's working directory, a file never rotated or cleared, and a failure appended the whole driver error, whose
 * `detail` can name the failing value. This drives all three real verify callbacks with a distinctive profile and a
 * database that fails the way PostgreSQL does on a duplicate email, and watches every file write and console line.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { inspect } from "node:util";

process.env.DATABASE_URL ||= "postgres://u:p@oauth-log-privacy.invalid/none";
process.env.TIKTOK_CLIENT_KEY ||= "test-tiktok-key";
process.env.TIKTOK_CLIENT_SECRET ||= "test-tiktok-secret";

const EMAIL = "canary.member+oauthlog@example-canary.test";
const LOCAL_PART = "canary.member";
const PROFILE_ID = "provider-id-7731908846";
const DISPLAY_NAME = "Canary Q. Member";

/** Fails like a unique violation on users.email: the message and detail both repeat the value. */
function duplicateEmailError() {
  const error = new Error(`duplicate key value violates unique constraint "users_email_unique": ${EMAIL}`) as Error & Record<string, unknown>;
  error.code = "23505";
  error.detail = `Key (email)=(${EMAIL}) already exists.`;
  error.constraint = "users_email_unique";
  return error;
}

function profile() {
  return {
    id: PROFILE_ID,
    displayName: DISPLAY_NAME,
    name: { givenName: "Canary", familyName: "Member" },
    emails: [{ value: EMAIL, verified: true }],
    photos: [{ value: "https://lh3.googleusercontent.com/a/canary-photo" }],
    _json: { email_verified: true },
  };
}

test("Google, Facebook and TikTok callbacks write no file and log no email, id, name or driver detail", async (t) => {
  const { db } = await import("../db/index");
  const { default: passport } = await import("passport");
  const { verifyGoogleProfile } = await import("../services/google-oauth.service");
  const { verifyFacebookProfile } = await import("../services/facebook-oauth.service");
  const { setupTikTokOAuth } = await import("../services/tiktok-oauth.service");

  // Every file write, by any path, while the callbacks run.
  const writes: string[] = [];
  for (const method of ["appendFileSync", "writeFileSync", "appendFile", "writeFile", "mkdirSync", "createWriteStream"] as const) {
    t.mock.method(fs, method, (...args: unknown[]) => { writes.push(`${method}(${String(args[0])})`); return undefined as never; });
  }
  // Every console line.
  const logged: string[] = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    t.mock.method(console, method, (...args: unknown[]) => {
      logged.push(args.map((arg) => (arg instanceof Error ? `${arg.message}\n${arg.stack}\n${JSON.stringify(arg)}` : typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
    });
  }
  // The first database read of each callback fails as a duplicate-email violation would.
  let dbCalls = 0;
  t.mock.method(db.query.users, "findFirst", async () => { dbCalls += 1; throw duplicateEmailError(); });

  const outcomes: Record<string, unknown> = {};
  const run = (name: string, verify: (...args: any[]) => unknown) => new Promise<void>((resolve) => {
    void verify("access", "refresh", profile(), (error: unknown) => { outcomes[name] = error; resolve(); });
  });

  await run("google", verifyGoogleProfile);
  await run("facebook", verifyFacebookProfile);
  assert.equal(setupTikTokOAuth(), true, "TikTok strategy should register with test credentials");
  const tiktok = (passport as unknown as { _strategy(name: string): { _verify: (...args: any[]) => unknown } })._strategy("tiktok");
  assert.ok(tiktok?._verify, "TikTok strategy has no verify callback to drive");
  await run("tiktok", tiktok._verify);

  // The failure path really ran, for all three: otherwise the assertions below pass vacuously.
  assert.equal(dbCalls, 3, "each callback should have reached the failing database read");
  for (const name of ["google", "facebook", "tiktok"]) {
    assert.ok(outcomes[name] instanceof Error, `${name} should have reported the database failure to passport`);
  }
  assert.ok(logged.some((line) => /callback started/.test(line)), "the callbacks should still log that they ran");
  assert.ok(logged.some((line) => /callback failed/.test(line) && /23505/.test(line)), "a failure should still log its SQLSTATE");

  // What passport receives travels on: Google's route logs it, and Facebook's and TikTok's go through passport's
  // strategy.error to next(error), where Express's global handler logs the whole object (server/app.ts). So the error
  // handed over must itself carry nothing -- not in its message, stack, own properties or anything inspect prints.
  for (const name of ["google", "facebook", "tiktok"]) {
    const handedOver = inspect(outcomes[name], { depth: 6, showHidden: true });
    for (const secret of [EMAIL, LOCAL_PART, PROFILE_ID, "example-canary", "already exists"]) {
      assert.ok(!handedOver.includes(secret), `${name} hands passport an error repeating ${JSON.stringify(secret)}:\n${handedOver}`);
    }
    assert.equal((outcomes[name] as { code?: string }).code, "23505", `${name}: the SQLSTATE should survive for the route's diagnosis`);
  }

  assert.deepEqual(writes, [], "a sign-in callback must not write any file");
  const everything = logged.join("\n");
  for (const secret of [EMAIL, LOCAL_PART, PROFILE_ID, DISPLAY_NAME, "Canary", "example-canary", "canary-photo"]) {
    assert.ok(!everything.includes(secret), `the server log repeats ${JSON.stringify(secret)}:\n${everything}`);
  }
});

test("logOAuthEvent drops any field not on its allowlist, and any value that is not a short identifier", async () => {
  const { safeOAuthLogFields } = await import("./logger");
  assert.deepEqual(
    safeOAuthLogFields({ provider: "google", email: EMAIL, profileId: PROFILE_ID, type: "Error", code: "23505", isPlaceholder: true }),
    { provider: "google", type: "Error", code: "23505", isPlaceholder: true },
  );
  // An allowlisted key cannot smuggle an address or a sentence.
  assert.deepEqual(safeOAuthLogFields({ provider: EMAIL, type: "duplicate key value violates", missingColumn: { email: EMAIL } }), {});
});

test("a message that spans lines, including lines shaped like stack frames, is never logged as frames", async () => {
  const { safeStackFrames, OAuthCallbackError } = await import("./logger");
  const error = new Error(`failed\n    at ${EMAIL}\n    at fn (${EMAIL}:1:1)`);
  const frames = safeStackFrames(error);
  assert.ok(!frames.includes(EMAIL) && !frames.includes("example-canary"), `frames repeat the message:\n${frames}`);
  assert.match(frames, /^\s+at /, "real frames should still be logged");
  // Each layer on its own: a frame-shaped message line with no "@" is removed by cutting the header...
  const noAt = new Error("failed\n    at CanaryMemberSecretName");
  assert.ok(!safeStackFrames(noAt).includes("CanaryMemberSecretName"), "a frame-shaped message line was logged");
  // ...and a frame line carrying an address after a genuine header is removed by the frame filter.
  const withAt = new Error("x");
  withAt.stack = `Error: x\n    at fn (/srv/app.js:1:1)\n    at ${EMAIL}`;
  assert.equal(safeStackFrames(withAt), "    at fn (/srv/app.js:1:1)");
  // A stack that does not start with exactly "Name: message" is not trusted at all.
  const forged = new Error("x");
  forged.stack = `Error: y\n    at ${EMAIL}`;
  assert.equal(safeStackFrames(forged), "");

  // A database that could not be reached still reads as one after sanitising, so Google's route keeps its redirect.
  const { isDatabaseUnavailableError } = await import("./db-availability");
  const unreachable = Object.assign(new Error(`connect ECONNREFUSED for ${EMAIL}`), { code: "ECONNREFUSED" });
  const sanitized = new OAuthCallbackError("google", unreachable, isDatabaseUnavailableError(unreachable));
  assert.equal(isDatabaseUnavailableError(sanitized), true);
  assert.ok(!inspect(sanitized, { showHidden: true }).includes(EMAIL));
  assert.equal(isDatabaseUnavailableError(new OAuthCallbackError("google", new Error("other"), false)), false);
});
