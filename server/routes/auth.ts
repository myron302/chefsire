// server/routes/auth.ts - WITH MAILER (won't crash if email fails)
import { Router, type NextFunction, type Request, type Response } from "express";
import { looksLikePhone, normalizePhone } from "../../shared/phone";
import { verificationCheckoutReturn } from "../../shared/verification-checkout-return";
import { withNutritionEntitlement } from "../lib/nutrition-entitlement";
import { signInBlock } from "../lib/account-status";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import passport from "passport";
import multer from "multer";
import { storage, UsernameInvalidError } from "../storage";
import { newUsernameProblem, prepareNewUsername } from "../lib/username-rules";
import { AuthService, MIN_PASSWORD_LENGTH } from "../services/auth.service";
import {
  loginLimiter,
  signupLimiter,
  emailSendLimiter,
  passwordChangeLimiter,
  verifyEmailLimiter,
  verifyEmailPageLimiter,
  passwordResetLimiter,
  oauthInitiationLimiter,
  oauthCallbackLimiter,
} from "../middleware/rate-limit";
import { UnsupportedMediaError, prepareVerifiedImage } from "../services/image-upload";
import { serializeAuthenticatedUser } from "../serializers/authenticated-user";
import { hashPassword } from "../lib/password-hash";
import { isEmailAuthoritativelyVerified } from "../lib/email-verification-provenance";
import { verifyAuthToken } from "../lib/jwt-config";
import { issueAuthToken, checkSession } from "../lib/auth-session";
import { replacePasswordEndingSessions } from "../lib/password-change";
import { looksLikeResetToken, redeemResetToken, resolveResetToken, startPasswordResetRequest } from "../lib/password-reset";
import { escapeHtml, setServerPageHeaders } from "../lib/html-escape";
import { disconnectTokenSockets, disconnectUserSockets } from "../realtime/socket-auth";
import { endSessionsAtVersion, revokeAuthToken } from "../lib/auth-token-revocation";
import { isDatabaseUnavailableError, sendServiceUnavailable } from "../lib/db-availability";
import { logOAuthFailure } from "../lib/logger";
import { SocialSignInRefusal } from "../lib/social-signin-refusal";
import { claimFlow, FlowCapacityError, flowCookieName, flowCookiesToEvict, isFlowId, newFlowId, OAUTH_VERIFY_TIMEOUT_MS, openFlow, sealFlow } from "../lib/oauth-flow";

const router = Router();
function requireOptionalOAuth(provider: "facebook" | "tiktok") {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.app.locals[`${provider}OAuthAvailable`] === true) return next();
    return res.status(404).json({ error: "This sign-in method is unavailable. Use Google or email." });
  };
}
const OAUTH_RETURN_COOKIE = "oauth_return_to";
const oauthReturnCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/api/auth/google/callback",
  maxAge: 10 * 60 * 1000,
};

// The browser-created nonce of a Google sign-in (see client/src/lib/session-controller): carried through the OAuth round trip in this cookie and
// echoed on the success redirect as `oauth_state`, so the page can tell a sign-in IT started from a URL someone merely typed or replayed.
// Opaque to the server and never trusted for anything: strict shape, short-lived, httpOnly, scoped to the callback.
const OAUTH_CLIENT_STATE_COOKIE = "oauth_client_state";
// Flow cookies are scoped to /api/auth/google (not just the callback) so that an initiation can see, and evict, this browser's stale flows.
const oauthFlowCookieOptions = { ...oauthReturnCookieOptions, path: "/api/auth/google" };
const OAUTH_CLIENT_STATE_SHAPE = /^[A-Za-z0-9_-]{16,64}$/;

function safeInternalDestination(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  try {
    const parsed = new URL(value, "https://chefsire.internal");
    if (parsed.origin !== "https://chefsire.internal") return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

/**
 * Avatar uploads.
 *
 * This was the most exposed upload path in ChefSire and the reason it is worth spelling out. `POST /auth/signup`
 * is unauthenticated by necessity, and the disk-storage branch wrote the request body straight into `UPLOADS_DIR`
 * -- the directory `express.static` serves at `/uploads` -- under `avatar-${randomUUID()}${path.extname(
 * file.originalname)}`. An anonymous caller therefore chose the stored extension, and the only gate was a declared
 * MIME copied out of their own request. Posting HTML bytes with `Content-Type: image/png` and the filename
 * `avatar.html` left `avatar-<uuid>.html` on the served origin, and it stayed there even when the signup itself
 * failed, because the file was written by the parser before the handler ever ran.
 *
 * Both of those are gone. Avatars are parsed into memory -- 5MB is well inside a request's budget -- so nothing is
 * on disk until `prepareVerifiedImage` has decoded the bytes and named the object from the DETECTED format. A
 * failed signup now leaves nothing behind for the same reason.
 */
const AVATAR_UPLOAD_LIMIT_BYTES = 5 * 1024 * 1024;

const avatarMemoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: AVATAR_UPLOAD_LIMIT_BYTES,
    files: 1,
  },
  // A cheap pre-filter, not the decision: what the file actually is comes from its bytes, below.
  fileFilter: (_req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'];
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed for avatars'));
    }
  }
});

const avatarUpload = (req: any, res: any, next: any) => avatarMemoryUpload.single('avatar')(req, res, next);

// Map slug values to pretty labels for the space version
const TITLE_LABELS: Record<string, string> = {
  "king": "King",
  "queen": "Queen",
  "prince": "Prince",
  "princess": "Princess",
  "duke": "Duke",
  "duchess": "Duchess",
  "lord": "Lord",
  "lady": "Lady",
  "sir": "Sir",
  "dame": "Dame",
  "baron": "Baron",
  "baroness": "Baroness",
};

const validEmail = (value: unknown): value is string =>
  typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

// Keep SMTP latency and token/delivery failures out of the public response.
async function sendVerification(user: { id: string; email: string }, checkoutReturn: unknown) {
  try {
    const result = await AuthService.createAndSendVerification(user.id, user.email, undefined, checkoutReturn);
    if (!result.success) console.error("Verification request failed", result.cause);
  } catch {
    console.error("Unexpected verification failure");
  }
}

async function verificationResponse(res: Response, started: number) {
  // Cover the lookup and local write on both the eligible and ineligible paths.
  await new Promise(resolve => setTimeout(resolve, Math.max(0, 500 - (performance.now() - started))));
  return res.status(200).json({ message: "Check your email. If verification is needed, look for a link in your inbox or spam folder." });
}

/**
 * POST /auth/signup
 */
router.post("/auth/signup", signupLimiter, avatarUpload, async (req, res) => {
  let started = performance.now();
  const { firstName, lastName, username, email, password, selectedTitle, phone } = req.body ?? {};
  // Avatar file comes from req.file if multer is used, or handle manually from FormData
  const avatarFile = (req as any).file; // Will be set if multer middleware is used

  try {
    // Each check requires a non-empty STRING. A number, object or array used to pass a truthiness check and throw further
    // down (`.toLowerCase()`, `.trim()`), which answered 500 for what is the caller's mistake.
    const filled = (value: unknown): value is string => typeof value === "string" && value.length > 0;
    if (!filled(email)) {
      return res.status(400).json({ error: "Email is required" });
    }
    // The password is chosen on the emailed link (POST /auth/verify-email), which REPLACES whatever is stored here: the
    // address's owner sets it, never whoever filled in this form (P2-1). So the signup page no longer asks for one -- it used
    // to require a password and then throw it away, while telling the member to choose it on the link. An API caller may
    // still send one (it is kept until verification, so signing in with it before verifying is told to verify); blank means
    // none. A present value must be a string: a number or object used to reach bcrypt and answer 500.
    if (password !== undefined && password !== null && typeof password !== "string") {
      return res.status(400).json({ error: "Password must be text" });
    }

    if (!filled(firstName) || !filled(lastName)) {
      return res.status(400).json({ error: "First and last name are required" });
    }

    // Checked after trimming, because the trimmed name is what is stored: "   " used to pass and save an empty username.
    if (!filled(username) || !username.trim()) {
      return res.status(400).json({ error: "Username is required" });
    }
    const usernameProblem = newUsernameProblem(prepareNewUsername(username));
    if (usernameProblem) return res.status(400).json({ error: usernameProblem });

    if (selectedTitle !== undefined && selectedTitle !== null && typeof selectedTitle !== "string") {
      return res.status(400).json({ error: "Title must be text" });
    }

    // Optional phone: stored normalized (E.164) for phone login. Blank means none; anything unparseable is refused.
    const phoneValue = typeof phone === "string" && phone.trim() ? normalizePhone(phone) : null;
    if (phone != null && (typeof phone !== "string" || (phone.trim() && !phoneValue))) {
      return res.status(400).json({ error: "Enter a valid phone number, or leave it blank" });
    }

    if (!validEmail(email)) return res.status(400).json({ error: "Email is not valid" });

    // Use the username EXACTLY as the user typed it!
    const finalUsername = prepareNewUsername(username);
    const displayName = finalUsername; // Display the username they chose

    // Public username conflicts must behave identically even when the email or phone also conflicts.
    if (await storage.isUsernameTaken(finalUsername)) {
      return res.status(400).json({ error: "That username is taken. Try another" });
    }

    // No password until the emailed link sets one: a local account without one cannot be signed in to, exactly like an
    // unverified one, and the link's form is the only way it gets one.
    const hashedPassword = filled(password) ? await hashPassword(password) : null;

    const saveAvatar = avatarFile
      ? await prepareVerifiedImage(avatarFile, { folder: "avatars", prefix: "avatar-", maxBytes: AVATAR_UPLOAD_LIMIT_BYTES })
      : null;

    // Expensive hashing and avatar handling must not consume the privacy delay.
    started = performance.now();
    if (await storage.findByEmail(email.trim())) return verificationResponse(res, started);

    // Create user
    const newUser = await storage.createUser({
      email: email.toLowerCase().trim(),
      password: hashedPassword,
      username: finalUsername,
      displayName: displayName,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      royalTitle: selectedTitle || null,
      phone: phoneValue,
      showFullName: false,
      emailVerifiedAt: null,
      avatar: null,
      provider: 'local',
    });

    // An optional upload failure must not reveal that an account was created.
    if (saveAvatar) {
      void saveAvatar()
        .then(avatar => storage.updateUser(newUser.id, { avatar }))
        .catch(() => console.error("Could not save signup avatar"));
    }
    void sendVerification(newUser, req.body?.checkoutReturn);
    return verificationResponse(res, started);
  } catch (error) {
    // A rejected avatar is the caller's error and answers with the media status, not a 500 that hides why.
    if (error instanceof UnsupportedMediaError) {
      return res.status(error.status).json({ error: error.message });
    }
    // Includes concurrent signups that passed the lookup.
    if ((error as { code?: string })?.code === "23505" && /email|phone/i.test((error as { constraint?: string }).constraint ?? "")) {
      return verificationResponse(res, started);
    }
    if (error instanceof UsernameInvalidError) return res.status(400).json({ error: error.message });
    if ((error as { code?: string })?.code === "23505" && /username/i.test((error as { constraint?: string }).constraint ?? "")) {
      return res.status(400).json({ error: "That username is taken. Try another" });
    }
    // The database could not be reached: nothing was created, and saying "failed to create account" would invite a duplicate attempt blindly.
    if (isDatabaseUnavailableError(error)) {
      console.error("Signup could not reach the database:", (error as Error)?.name);
      return sendServiceUnavailable(res);
    }
    console.error("Error during signup:", error);
    res.status(500).json({ error: "Failed to create account" });
  }
});

/**
 * The account a login identifier names: an email (has "@"), a phone number, or a username. A phone-shaped identifier
 * is tried as a phone first; if no account has that phone it is tried as a username (usernames may be all digits).
 * If it matches one account by phone and a different one by username, it names nobody.
 */
async function findLoginAccount(identifier: string) {
  if (identifier.includes("@")) return storage.findByEmail(identifier);
  const phone = looksLikePhone(identifier) ? normalizePhone(identifier) : null;
  const [byPhone, byUsername] = await Promise.all([
    phone ? storage.findByLoginPhone(phone) : Promise.resolve(undefined),
    storage.findByLoginUsername(identifier),
  ]);
  if (byPhone && byUsername && byPhone.id !== byUsername.id) return undefined;
  return byPhone ?? byUsername;
}

/**
 * POST /auth/login
 */
/**
 * A hash no password matches, made once with the same function (and so the same cost) as every stored password. Sign-in
 * compares against it when the identifier names no account, or an account with no local password, so those answers
 * take as long as a wrong password for a real one.
 */
let loginDecoy: Promise<string> | undefined;
function loginDecoyHash(): Promise<string> {
  loginDecoy ??= hashPassword(randomBytes(32).toString("hex")).catch((error) => {
    loginDecoy = undefined;
    throw error;
  });
  return loginDecoy;
}
// Made at load, so the first unknown identifier after a restart does not also pay for making it (twice a wrong password).
void loginDecoyHash().catch(() => {});

router.post("/auth/login", loginLimiter, async (req, res) => {
  try {
    // The "email" field holds an email address, a username or a phone number (older clients only ever send an email).
    const { email, password } = req.body;
    const identifier = typeof email === "string" ? email.trim() : "";

    // A non-string password used to reach bcrypt, which throws, and the route answered 500 ("CRITICAL ERROR").
    if (!identifier || typeof password !== "string" || !password) {
      return res.status(400).json({ error: "Email, username or phone and password are required" });
    }

    const user = await findLoginAccount(identifier);

    // Signup and resend never say whether an email is registered (#1714); a wrong password here must not either. So
    // every path runs exactly one bcrypt comparison -- against a decoy hash of the production cost when there is no
    // account or no local password (OAuth-only, credential-cleared) -- and "verify your email" is said only to the
    // caller who has just proved the password. Before this, an unverified account answered 403 to ANY password, and
    // an unknown identifier answered 401 without hashing, measurably faster than a real account.
    const storedHash = user?.password || await loginDecoyHash();
    const isValid = await bcrypt.compare(password, storedHash);
    if (!user || !user.password || !isValid) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    // Check if email verified
    if (!user.emailVerifiedAt) {
      return res.status(403).json({ error: "Please verify your email to log in." });
    }

    // Suspended accounts can't sign in by any method.
    const blocked = await signInBlock(user.id);
    if (blocked) return res.status(["ACCOUNT_SUSPENDED", "ACCOUNT_CLOSED"].includes(blocked.code) ? 403 : 503).json({ error: blocked.message, code: blocked.code });

    // Create JWT token
    const token = issueAuthToken(user);

    // Set token as HTTP-only cookie
    res.cookie("auth_token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days in milliseconds
    });

    res.json({
      success: true,
      token, // Also send token in response for optional use
      user: await withNutritionEntitlement(serializeAuthenticatedUser(user)),
    });
  } catch (error) {
    // An unreachable database is not "Login failed" and certainly not "Invalid email or password": retryable, nothing granted, nothing revealed.
    if (isDatabaseUnavailableError(error)) {
      console.error("Login could not reach the database:", (error as Error)?.name);
      return sendServiceUnavailable(res);
    }
    console.error("💥 CRITICAL ERROR during login:", error);
    console.error("Error stack:", error instanceof Error ? error.stack : "No stack trace");
    res.status(500).json({ error: "Login failed" });
  }
});

const VERIFY_TOKEN_SHAPE = /^[a-f0-9]{64}$/;

function verifyEmailPage(token: string, next: string | undefined, error?: string): string {
  // `token` is validated as 64 hex characters before it reaches here; `error` is a fixed server string.
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Verify your email</title></head>
<body style="font-family:system-ui,sans-serif;max-width:26rem;margin:4rem auto;padding:0 1rem">
<h1>Verify your email</h1>
<p>Choose the password for your ChefSire account to finish verifying your email address.</p>
${error ? `<p role="alert" style="color:#b00020">${error}</p>` : ""}
<form method="POST" action="/api/auth/verify-email">
<input type="hidden" name="token" value="${token}">
${next ? `<input type="hidden" name="next" value="${next.replaceAll("&", "&amp;")}">` : ""}
<label>Password<br><input type="password" name="password" minlength="6" autocomplete="new-password" required style="box-sizing:border-box;width:100%;padding:.5rem;margin:.25rem 0 1rem"></label>
<button type="submit" style="padding:.5rem 1rem">Verify email</button>
</form></body></html>`;
}

/**
 * GET /auth/verify-email?token=xxx
 * Shows the password form. Deliberately does NOT consume the token or verify anything: ownership of
 * the address is proven by the emailed token, and the password is established by the same person
 * in the POST below -- never taken from whoever created the account (P2-1).
 */
// Every answer of GET and POST /auth/verify-email, form, error, 503 or a limiter's 429, is a page or reply whose request carries
// the token: the same no-script, no-referrer, no-store headers as password recovery (GPT, #1536, 2026-12-21 15:38 ET). Set ahead
// of the limiter, so every branch of these routes, the limiter's included, carries them. NOT covered: a body the app-wide parsers
// reject (malformed, too large, unknown charset) never reaches this router; app.ts's error handler answers it, without these
// headers, as it does for /auth/reset-password. That answer is a fixed message and does not echo the token.
const serverPageHeaders = (_req: Request, res: Response, next: NextFunction) => {
  setServerPageHeaders(res);
  next();
};

router.get("/auth/verify-email", serverPageHeaders, verifyEmailPageLimiter, async (req, res) => {
  const { token } = req.query;
  if (typeof token !== "string" || !VERIFY_TOKEN_SHAPE.test(token)) {
    return res.status(400).send("Invalid verification link");
  }
  res.type("html").send(verifyEmailPage(token, verificationCheckoutReturn(req.query.next)));
});

/**
 * POST /auth/verify-email  { token, password }
 * Redeems the token and sets the account password atomically.
 */
router.post("/auth/verify-email", serverPageHeaders, verifyEmailLimiter, async (req, res) => {
  try {
    const { token, password } = req.body ?? {};
    const next = verificationCheckoutReturn(req.body?.next);

    if (typeof token !== "string" || !VERIFY_TOKEN_SHAPE.test(token)) {
      return res.status(400).send("Invalid verification link");
    }
    if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
      return res
        .status(400)
        .type("html")
        .send(verifyEmailPage(token, next, `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`));
    }

    const result = await AuthService.verifyEmailToken(token, password);

    if (!result.success) {
      return res.status(400).send(result.error);
    }

    res.redirect(303, next ? `/verify/success?${new URLSearchParams({ next })}` : "/verify/success");
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      // The token is only consumed inside the database transaction, so an unreachable database leaves it unused and the link still works.
      console.error("Email verification could not reach the database:", (error as Error)?.name);
      res.set("Retry-After", "5");
      return res.status(503).send("Verification is temporarily unavailable. Please try the link again in a moment.");
    }
    console.error("Error verifying email:", error);
    res.status(500).send("Verification failed");
  }
});

/**
 * POST /auth/logout
 *
 * Ends the session that signs out, not just this browser's copy of it (auth-token-revocation.ts). Before this, signing out only cleared
 * the cookie, and a copy of the token kept working for up to seven days.
 *  - Every token the request carries (the cookie, and a Bearer header) whose signature verifies is ended: one minted with a `jti` is
 *    recorded as revoked, and its sockets are closed; one minted before `jti` existed ends every session of the account (its version is
 *    bumped, compare-and-swap), as a password change does. The account's OTHER sessions survive a normal sign-out.
 *  - A token that does not verify (expired, forged, malformed) is already worthless, so there is nothing to end. Signing out needs no live
 *    session and stays idempotent: a second sign-out with the same token is a 200 that changes nothing.
 *  - The cookie is cleared once the sign-out is recorded. If the database could not record it, the answer is a retryable 503 that
 *    KEEPS the cookie: the client keeps its sign-out intent (it shows nobody and restores nothing from the cookie) and asks again, and
 *    that retry must still carry the token, or it could only ever be answered "nothing to end" while a copy kept working. Never a 200
 *    that claims a copy was ended when it was not.
 */
router.post("/auth/logout", async (req, res) => {
  const presented = new Set<string>();
  if (typeof req.cookies?.auth_token === "string" && req.cookies.auth_token) presented.add(req.cookies.auth_token);
  const header = req.headers.authorization;
  if (typeof header === "string" && header.startsWith("Bearer ") && header.length > 7) presented.add(header.slice(7));

  try {
    for (const token of presented) {
      let claims: ReturnType<typeof verifyAuthToken>;
      try {
        claims = verifyAuthToken(token);
      } catch {
        continue; // expired, forged or malformed: no session to end
      }
      const userId = typeof claims?.id === "string" ? claims.id.trim() : "";
      if (!userId) continue;
      const jti = (claims as { jti?: unknown }).jti;
      // Every token this server mints has an `exp`. One without would outlive its purged row, so it is ended the legacy way instead.
      if (typeof jti === "string" && jti && typeof claims.exp === "number" && Number.isFinite(claims.exp)) {
        await revokeAuthToken(jti, userId, claims.exp * 1000);
        disconnectTokenSockets(jti, claims.exp * 1000);
      } else if (typeof claims.av === "number" && Number.isInteger(claims.av)) {
        if (await endSessionsAtVersion(userId, claims.av)) disconnectUserSockets(userId);
      }
    }
  } catch (error) {
    console.error("[auth] sign-out could not be recorded; the cookie is kept so the client's retry can end it:", (error as Error)?.message);
    return sendServiceUnavailable(res);
  }

  res.clearCookie("auth_token", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
  });
  res.json({ success: true, message: "Logged out successfully" });
});

/**
 * "Forgot your password?" (see lib/password-reset for the link's rules).
 *
 * Every page here is rendered by the server on ChefSire's own origin, like the verification form, under `setServerPageHeaders`
 * (no script, forms post only to this origin, no referrer -- the reset page carries its token in the URL). Nothing a caller
 * typed is echoed back.
 */
const RESET_REQUEST_ANSWER =
  "If a ChefSire account uses that email address, we've sent it a link to choose a new password. The link expires in 1 hour. Check your spam folder if it doesn't arrive.";

function authPage(res: Response, status: number, title: string, body: string) {
  setServerPageHeaders(res);
  return res.status(status).type("html").send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:26rem;margin:4rem auto;padding:0 1rem">
<h1>${escapeHtml(title)}</h1>
${body}
</body></html>`);
}

function forgotPasswordForm(error?: string) {
  return `<p>Enter the email address of your ChefSire account and we'll email you a link to choose a new password.</p>
${error ? `<p role="alert" style="color:#b00020">${escapeHtml(error)}</p>` : ""}
<form method="POST" action="/api/auth/forgot-password">
<label>Email address<br><input type="email" name="email" autocomplete="email" required maxlength="255" style="box-sizing:border-box;width:100%;padding:.5rem;margin:.25rem 0 1rem"></label>
<button type="submit" style="padding:.5rem 1rem">Email me a link</button>
</form>
<p><a href="/login">Back to sign in</a></p>`;
}

function resetPasswordForm(token: string, error?: string) {
  return `<p>Choose a new password for your ChefSire account. Saving it signs your account out on every device.</p>
${error ? `<p role="alert" style="color:#b00020">${escapeHtml(error)}</p>` : ""}
<form method="POST" action="/api/auth/reset-password">
<input type="hidden" name="token" value="${escapeHtml(token)}">
<label>New password<br><input type="password" name="password" minlength="${MIN_PASSWORD_LENGTH}" autocomplete="new-password" required style="box-sizing:border-box;width:100%;padding:.5rem;margin:.25rem 0 1rem"></label>
<button type="submit" style="padding:.5rem 1rem">Save new password</button>
</form>`;
}

const RESET_LINK_DEAD = `<p>This link has already been used, has expired, or is no longer valid.</p>
<p><a href="/api/auth/forgot-password">Request a new link</a> · <a href="/login">Sign in</a></p>`;

router.get("/auth/forgot-password", verifyEmailPageLimiter, (_req, res) => {
  authPage(res, 200, "Forgot your password?", forgotPasswordForm());
});

/**
 * POST /auth/forgot-password  { email }  (a form post, or JSON)
 * The answer is the same for every well-formed address and is sent before the address is even looked up.
 */
router.post("/auth/forgot-password", emailSendLimiter, (req, res) => {
  const wantsJson = Boolean(req.is("application/json"));
  const email = req.body?.email;
  if (typeof email !== "string" || !email.trim() || email.length > 255 || !/^[^\s@]+@[^\s@]+$/.test(email.trim())) {
    if (wantsJson) return res.status(400).json({ error: "Enter the email address of your account." });
    return authPage(res, 400, "Forgot your password?", forgotPasswordForm("Enter the email address of your account."));
  }
  startPasswordResetRequest(email.trim());
  if (wantsJson) return res.json({ message: RESET_REQUEST_ANSWER });
  return authPage(res, 200, "Check your email", `<p>${escapeHtml(RESET_REQUEST_ANSWER)}</p><p><a href="/login">Back to sign in</a></p>`);
});

/**
 * GET /auth/reset-password?token=...
 * Shows the new-password form for a link that is good right now. Consumes nothing.
 */
router.get("/auth/reset-password", verifyEmailPageLimiter, async (req, res) => {
  try {
    const token = req.query.token;
    if (!(await resolveResetToken(token))) return authPage(res, 400, "Reset link not valid", RESET_LINK_DEAD);
    return authPage(res, 200, "Choose a new password", resetPasswordForm(token as string));
  } catch (error) {
    if (isDatabaseUnavailableError(error)) return authPage(res.set("Retry-After", "5"), 503, "Try again in a moment", "<p>We couldn't check this link just now. Please open it again in a moment; it still works.</p>");
    console.error("Error showing reset form:", (error as Error)?.message);
    return authPage(res, 500, "Something went wrong", "<p>Please open the link again.</p>");
  }
});

/**
 * POST /auth/reset-password  { token, password }
 * Sets the password and ends every session, in one compare-and-swap (lib/password-reset). Then the member signs in.
 */
router.post("/auth/reset-password", passwordResetLimiter, async (req, res) => {
  try {
    const { token, password } = req.body ?? {};
    if (!looksLikeResetToken(token)) return authPage(res, 400, "Reset link not valid", RESET_LINK_DEAD);
    if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
      if (!(await resolveResetToken(token))) return authPage(res, 400, "Reset link not valid", RESET_LINK_DEAD);
      return authPage(res, 400, "Choose a new password", resetPasswordForm(token, `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`));
    }
    const redeemed = await redeemResetToken(token, await hashPassword(password));
    if (!redeemed) return authPage(res, 400, "Reset link not valid", RESET_LINK_DEAD);
    // Sockets authenticated with a now-revoked token must not outlive it.
    disconnectUserSockets(redeemed.id);
    return res.redirect(303, "/login?reset=done");
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      // The password write is one statement: if it did not run, the link still works; if it did, the link is used and the new password works.
      return authPage(res.set("Retry-After", "5"), 503, "Try again in a moment", "<p>We couldn't save your new password just now. Please try the link again in a moment.</p>");
    }
    console.error("Error resetting password:", (error as Error)?.message);
    return authPage(res, 500, "Something went wrong", "<p>Your password was not changed. Please try the link again.</p>");
  }
});

/**
 * POST /auth/resend-verification
 */
router.post("/auth/resend-verification", emailSendLimiter, async (req, res) => {
  const started = performance.now();
  const { email } = req.body ?? {};
  if (!email) return res.status(400).json({ error: "Email is required" });
  if (!validEmail(email)) return res.status(400).json({ error: "Email is not valid" });

  try {
    const user = await storage.findByEmail(email.trim());
    if (user && !isEmailAuthoritativelyVerified(user)) {
      void sendVerification(user, req.body?.checkoutReturn);
    }
    return verificationResponse(res, started);
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      console.error("Resend verification could not reach the database:", (error as Error)?.name);
      return sendServiceUnavailable(res);
    }
    console.error("Error resending verification:", error);
    res.status(500).json({ error: "Failed to resend verification email" });
  }
});

/**
 * POST /auth/change-password
 * Change user password (requires authentication)
 */
router.post("/auth/change-password", passwordChangeLimiter, async (req, res) => {
  try {
    // Extract token from cookie or authorization header
    const token = req.cookies?.auth_token || req.headers.authorization?.replace('Bearer ', '');

    if (!token) {
      return res.status(401).json({ error: "Authentication required" });
    }

    // Verify token
    const decoded = verifyAuthToken(token) as { id: string; av?: number };
    // A signed token is not enough: it must still match the account's current auth version.
    const session = await checkSession(decoded);
    if (session.status === "unavailable") return sendServiceUnavailable(res);
    if (session.status !== "valid") {
      return res.status(401).json({ error: "Invalid token" });
    }
    const userId = decoded.id;

    const { currentPassword, newPassword } = req.body ?? {};

    // Strings only: a number or an object here used to reach bcrypt and come back as a 500.
    if (typeof currentPassword !== "string" || typeof newPassword !== "string" || !currentPassword || !newPassword) {
      return res.status(400).json({ error: "Current password and new password are required" });
    }

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters` });
    }

    // Get user from database
    const user = await storage.findById(userId);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    // Check if user has a password (OAuth users might not)
    if (!user.password) {
      return res.status(400).json({ error: "Cannot change password for OAuth accounts" });
    }

    // Verify current password
    const isValid = await bcrypt.compare(currentPassword, user.password);
    if (!isValid) {
      return res.status(401).json({ error: "Current password is incorrect" });
    }

    // The new password and the end of every session issued against the old one are one statement (see lib/password-change).
    // A token copied from this account before now -- another device, or whoever the member is changing their password to
    // shut out -- stops working here, not when it expires.
    const replaced = await replacePasswordEndingSessions(userId, user.password, decoded.av as number, await hashPassword(newPassword));
    if (!replaced) {
      // The stored password, or the session's auth version, changed between the checks above and this write: another change won
      // the race, or this session was ended (suspension, reclamation). Nothing was written, and no new token is issued.
      return res.status(409).json({ error: "Your account changed while this was being saved. Sign in again and retry." });
    }
    // Live sockets authenticated with a now-revoked token must not outlive it either.
    disconnectUserSockets(userId);

    // The member who changed it stays signed in on THIS device: their cookie is replaced with one at the new version.
    res.cookie("auth_token", issueAuthToken(replaced), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days in milliseconds, as at sign-in
    });

    res.json({ message: "Password changed successfully. Every other device has been signed out." });
  } catch (error) {
    console.error("Error changing password:", error);
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({ error: "Invalid token" });
    }
    // The password write is a single UPDATE; if the connection fails the outcome is the caller's to re-check, not to be reported as a clean failure.
    if (isDatabaseUnavailableError(error)) return sendServiceUnavailable(res);
    res.status(500).json({ error: "Failed to change password" });
  }
});

/**
 * GET /auth/me
 * Get current user from JWT cookie
 */
router.get("/auth/me", async (req, res) => {
  try {
    const token = req.cookies?.auth_token;

    if (!token) {
      return res.status(401).json({ error: "Not authenticated" });
    }

    const decoded = verifyAuthToken(token) as { id: string; av?: number };
    const session = await checkSession(decoded);

    // Case C: the database could not answer. 503, not 401 -- the client keeps the user signed in and retries (it clears local state on 401 only).
    if (session.status === "unavailable") return sendServiceUnavailable(res);
    if (session.status !== "valid") {
      // Unknown account and revoked session are indistinguishable to the caller.
      return res.status(401).json({ error: "Not authenticated" });
    }
    const user = session.user;

    res.json({
      success: true,
      user: await withNutritionEntitlement(serializeAuthenticatedUser(user)),
    });
  } catch (error) {
    console.error("Error fetching current user:", error);
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({ error: "Invalid token" });
    }
    if (isDatabaseUnavailableError(error)) return sendServiceUnavailable(res);
    res.status(500).json({ error: "Failed to fetch user" });
  }
});

/**
 * GET /auth/google
 * Initiates Google OAuth flow for LOGIN (silent if already authenticated)
 */
function startGoogleFlow(extra: { prompt?: string }) {
  return (req: Request, res: Response, next: NextFunction) => {
    // One independent flow per initiation (see lib/oauth-flow): its own id as the OAuth `state`, its own cookie. Nothing here touches another flow's
    // cookie except evicting expired/invalid ones and the oldest beyond the cap. Login and signup share this so neither is a weaker entry point.
    const destination = safeInternalDestination(req.query.next);
    const clientState = typeof req.query.client_state === "string" && OAUTH_CLIENT_STATE_SHAPE.test(req.query.client_state) ? req.query.client_state : null;
    for (const name of flowCookiesToEvict(req.cookies)) res.clearCookie(name, { path: oauthFlowCookieOptions.path });
    let flowId: string;
    try {
      flowId = newFlowId();
    } catch (error) {
      if (error instanceof FlowCapacityError) return res.redirect("/login?error=service-unavailable");
      throw error;
    }
    res.cookie(flowCookieName(flowId), sealFlow(flowId, { destination, clientState }), oauthFlowCookieOptions);
    passport.authenticate("google", { scope: ["profile", "email"], state: flowId, ...extra } as never)(req, res, next);
  };
}

router.get("/auth/google", oauthInitiationLimiter, startGoogleFlow({}));

/**
 * GET /auth/google/signup
 * Initiates Google OAuth flow for SIGNUP (forces account selection); same browser-bound flow as login.
 */
router.get("/auth/google/signup", oauthInitiationLimiter, startGoogleFlow({ prompt: "select_account" }));

/**
 * GET /auth/google/callback
 * Google OAuth callback
 */
router.get("/auth/google/callback", oauthCallbackLimiter, (req, res, next) => {
  // Login CSRF defence: a callback is honoured ONLY for a flow this browser started. The `state` names the flow; the sealed, unexpired, unspent cookie of
  // that name proves this browser initiated it. Anything else is refused BEFORE passport can exchange the code or we can issue a session, so an attacker's
  // authorization code delivered to a victim's browser can never sign the victim into the attacker's account. Pre-upgrade shared cookies are ignored.
  const flowId = typeof req.query.state === "string" ? req.query.state : null;
  const flow = isFlowId(flowId) ? openFlow(flowId, req.cookies?.[flowCookieName(flowId)]) : null;
  if (isFlowId(flowId)) res.clearCookie(flowCookieName(flowId), { path: oauthFlowCookieOptions.path });
  res.clearCookie(OAUTH_RETURN_COOKIE, { path: oauthReturnCookieOptions.path });
  res.clearCookie(OAUTH_CLIENT_STATE_COOKIE, { path: oauthReturnCookieOptions.path });
  if (!flow || !isFlowId(flowId)) return res.redirect("/login?error=google-auth-failed");
  // Consume the flow. This is the single-use point: an atomic test-and-set that is NEVER undone -- not on failure, not on timeout, not when the client
  // disconnects -- so ownership cannot pass to a second callback and no table's capacity decides whether a flow is replayable (see lib/oauth-flow).
  if (claimFlow(flowId) !== "claimed") return res.redirect("/login?error=google-auth-failed");
  const destination = safeInternalDestination(flow.destination);
  const clientState = flow.clientState;
  // This handler is the flow's sole owner. Verification with Google is bounded, and whichever of {completion, timeout} settles first wins; a late
  // completion (after a timeout, or after the response was already sent) must not issue a session.
  let settled = false;
  const settle = () => { if (settled) return false; settled = true; clearTimeout(deadline); return true; };
  const deadline = setTimeout(() => {
    if (!settle()) return;
    if (!res.headersSent) res.redirect("/login?error=service-unavailable");
  }, OAUTH_VERIFY_TIMEOUT_MS);
  deadline.unref?.();
  passport.authenticate("google", { session: false }, async (error, user) => {
    if (!settle()) return;
    if (error) {
      // Class and SQLSTATE only: a verify error's message can repeat the member's email (the verify callback has
      // already logged its own diagnosis, including any missing column). The browser gets a generic redirect below.
      logOAuthFailure("google", error);
      // A database that could not be reached is not a failed Google sign-in; no session is issued either way.
      return res.redirect(isDatabaseUnavailableError(error) ? "/login?error=service-unavailable" : "/login?error=google-auth-failed");
    }

    try {
      if (!user) {
        return res.redirect("/login?error=no-user");
      }

      // Create JWT token for the user
      const blocked = await signInBlock(user.id);
      if (blocked) return res.redirect(blocked.code === "ACCOUNT_SUSPENDED" ? "/login?error=account-suspended" : blocked.code === "ACCOUNT_CLOSED" ? "/login?error=account-closed" : "/login?error=service-unavailable");
      const token = issueAuthToken(user);

      // Set token as HTTP-only cookie
      res.cookie("auth_token", token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      });

      // Keep the established success marker while returning to a validated internal page.
      const successUrl = new URL(destination ?? "/", "https://chefsire.internal");
      successUrl.searchParams.set("google-login", "success");
      if (clientState) successUrl.searchParams.set("oauth_state", clientState);
      res.redirect(`${successUrl.pathname}${successUrl.search}${successUrl.hash}`);
    } catch (error) {
      console.error("💥 Error in Google OAuth callback:", error);
      res.redirect("/login?error=oauth-error");
    }
  })(req, res, next);
});

/**
 * Facebook and TikTok sign-in, with the same browser binding as Google above: a callback is honoured only for a flow this
 * browser started, once. Without it, a link carrying someone else's authorization code signs the person who opens it
 * into that someone's account.
 */
type SocialProvider = "facebook" | "tiktok";
const SOCIAL_SCOPES: Record<SocialProvider, string[]> = {
  facebook: ["email", "public_profile"],
  tiktok: ["user.info.basic"],
};

function startSocialFlow(provider: SocialProvider) {
  const cookieOptions = { ...oauthReturnCookieOptions, path: `/api/auth/${provider}` };
  return (req: Request, res: Response, next: NextFunction) => {
    const destination = safeInternalDestination(req.query.next);
    const clientState = typeof req.query.client_state === "string" && OAUTH_CLIENT_STATE_SHAPE.test(req.query.client_state) ? req.query.client_state : null;
    for (const name of flowCookiesToEvict(req.cookies)) res.clearCookie(name, { path: cookieOptions.path });
    let flowId: string;
    try {
      flowId = newFlowId();
    } catch (error) {
      if (error instanceof FlowCapacityError) return res.redirect("/login?error=service-unavailable");
      throw error;
    }
    res.cookie(flowCookieName(flowId), sealFlow(flowId, { destination, clientState }), cookieOptions);
    passport.authenticate(provider, { scope: SOCIAL_SCOPES[provider], state: flowId } as never)(req, res, next);
  };
}

function finishSocialFlow(provider: SocialProvider) {
  const cookiePath = `/api/auth/${provider}`;
  const failed = `/login?error=${provider}-auth-failed`;
  return (req: Request, res: Response, next: NextFunction) => {
    const flowId = typeof req.query.state === "string" ? req.query.state : null;
    const flow = isFlowId(flowId) ? openFlow(flowId, req.cookies?.[flowCookieName(flowId)]) : null;
    if (isFlowId(flowId)) res.clearCookie(flowCookieName(flowId), { path: cookiePath });
    if (!flow || !isFlowId(flowId) || claimFlow(flowId) !== "claimed") return res.redirect(failed);

    // Whichever of {completion, timeout} settles first wins; a late completion must not issue a session.
    let settled = false;
    const settle = () => { if (settled) return false; settled = true; clearTimeout(deadline); return true; };
    const deadline = setTimeout(() => {
      if (!settle()) return;
      if (!res.headersSent) res.redirect("/login?error=service-unavailable");
    }, OAUTH_VERIFY_TIMEOUT_MS);
    deadline.unref?.();

    passport.authenticate(provider, { session: false }, async (error: unknown, user: any) => {
      if (!settle()) return;
      if (error instanceof SocialSignInRefusal) return res.redirect(`/login?error=${provider}-${error.refusal}`);
      if (error) {
        logOAuthFailure(provider, error);
        return res.redirect(isDatabaseUnavailableError(error) ? "/login?error=service-unavailable" : failed);
      }
      // No error and no user: the member pressed Cancel at the provider.
      if (!user) return res.redirect(failed);

      try {
        const blocked = await signInBlock(user.id);
        if (blocked) return res.redirect(blocked.code === "ACCOUNT_SUSPENDED" ? "/login?error=account-suspended" : blocked.code === "ACCOUNT_CLOSED" ? "/login?error=account-closed" : "/login?error=service-unavailable");
        res.cookie("auth_token", issueAuthToken(user), {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          path: "/",
          maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
        });
        const successUrl = new URL(safeInternalDestination(flow.destination) ?? "/", "https://chefsire.internal");
        // The page's one "a social sign-in just finished" marker. The name is historical; it covers every provider
        // (client/src/lib/session-controller.ts), and `oauth_state` is what proves this browser began it.
        successUrl.searchParams.set("google-login", "success");
        if (flow.clientState) successUrl.searchParams.set("oauth_state", flow.clientState);
        res.redirect(`${successUrl.pathname}${successUrl.search}${successUrl.hash}`);
      } catch (caught) {
        logOAuthFailure(provider, caught);
        res.redirect("/login?error=oauth-error");
      }
    })(req, res, next);
  };
}

for (const provider of ["facebook", "tiktok"] as const) {
  router.get(`/auth/${provider}`, requireOptionalOAuth(provider), oauthInitiationLimiter, startSocialFlow(provider));
  router.get(`/auth/${provider}/callback`, requireOptionalOAuth(provider), oauthCallbackLimiter, finishSocialFlow(provider));
}

/**
 * GET /auth/providers
 * Which optional sign-in buttons to show. Booleans only.
 */
router.get("/auth/providers", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({
    facebook: req.app.locals.facebookOAuthAvailable === true,
    tiktok: req.app.locals.tiktokOAuthAvailable === true,
  });
});

/**
 * GET /auth/instagram
 * Note: Instagram OAuth is handled through Facebook
 * Redirect users to use Facebook login for Instagram integration
 */
router.get("/auth/instagram", requireOptionalOAuth("facebook"), (_req, res) => {
  // Instagram Basic Display API requires Facebook OAuth
  res.redirect("/api/auth/facebook");
});

export default router;
