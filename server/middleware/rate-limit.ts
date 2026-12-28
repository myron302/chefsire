// server/middleware/rate-limit.ts
// Targeted rate limiters for auth and sensitive endpoints.
// Uses express-rate-limit with the default in-memory store,
// which is fine for a single-process deployment.

import rateLimit from "express-rate-limit";

/**
 * Strict limiter for login attempts.
 * 10 attempts per 15-minute window per IP.
 */
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many login attempts. Please try again later." },
});

/**
 * Strict limiter for signup / account creation.
 * 5 accounts per hour per IP.
 */
export const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many accounts created. Please try again later." },
});

/**
 * Limiter for email-sending endpoints (verification, resend).
 * Prevents email bombing: 5 requests per 15 minutes per IP.
 */
export const emailSendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again later." },
});

/**
 * Limiter for password change.
 * 5 attempts per 15 minutes per IP.
 */
export const passwordChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many password change attempts. Please try again later." },
});

/**
 * Limiter for email verification token checks.
 * 10 attempts per 15 minutes per IP.
 */
export const verifyEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10,
  // Only failed redemptions spend the budget (brute force on token/password); legitimate users behind a
  // shared IP are not throttled by each other's successful verifications.
  skipSuccessfulRequests: true,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many verification attempts. Please try again later." },
});

/**
 * Redeeming a password-reset link. Only failed redemptions spend the budget, as for verification.
 */
export const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many attempts. Please try again later." },
});

/**
 * Rendering the verification form is not a guess at anything: it consumes nothing and reveals nothing,
 * so it has its own, much larger budget and cannot starve POST redemption (link previews, reloads).
 */
export const verifyEmailPageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again later." },
});

/**
 * Limiter for Square OAuth initiation.
 * 20 requests per 15 minutes per IP.
 */
export const squareOauthInitiationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { ok: false, error: "Too many Square connection attempts. Please try again later." },
});

/**
 * Limiter for the signed-in provider's Square connection status, recheck and disconnect.
 * 60 requests per 15 minutes per IP: a status read may call Square, so it is bounded.
 */
export const squareConnectionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { ok: false, error: "Too many Square connection requests. Please try again later." },
});

/**
 * Catering Phase 2Q: starting a Square checkout. Each accepted call may create a checkout at Square, so it is bounded.
 * 30 per 15 minutes per IP.
 */
export const cateringSquarePayLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many payment requests. Please try again shortly." },
});

/** Catering Phase 2Q: a customer's payment-status poll, which may read Square (itself throttled per attempt). 600 per 15 minutes per IP. */
export const cateringSquareStatusLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many status checks. Please try again shortly." },
});

/**
 * Google OAuth initiation and callback. Generous on purpose (keyed per IP, so abuse only ever throttles the abuser's own address, and a person with
 * several tabs is nowhere near it); it bounds resource use by one source rather than gating legitimate sign-ins. The OAuth replay state itself is
 * designed not to depend on this (see lib/oauth-flow).
 */
export const oauthInitiationLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 100,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many sign-in attempts. Please try again later." },
});

export const oauthCallbackLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 100,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many sign-in attempts. Please try again later." },
});

/**
 * Wedding sandbox subscription submission can run token-owned Square GETs
 * and one provider POST after an atomic claim. Even though the attempt is
 * one-shot, bound repeated authenticated requests per source IP.
 */
export const weddingSquareEnrollmentSubmitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { ok: false, code: "WEDDING_SQUARE_RATE_LIMITED" },
});

/**
 * `POST /api/drinks/collections/:id/apply-promo`. 20 attempts per 15 minutes per IP.
 *
 * This route validates a creator's promo code against a collection and answers with the discounted price. It
 * is free, has no side effects, and used to take `optionalAuth`, which made it a promo-code ORACLE: an
 * anonymous caller could enumerate codes against any public premium collection and learn which ones existed
 * and what they were worth. Requiring a session removes the anonymous case; this bounds the authenticated one,
 * because a signed-in attacker is still just a signed-in attacker.
 *
 * 20 rather than the login limiter's 10: a real buyer mistypes a code or tries the two they were sent, and a
 * person with the collection page open in a few tabs should never see this. It is deliberately far below the
 * thousands an enumeration run needs.
 */
export const collectionPromoValidationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many promo code attempts. Please try again shortly." },
});

/*
 * BiteMap's Google proxies (/api/google/search, /:placeId/details, /photo, /staticmap). Each call is a billed Google request on the
 * server key, and they are open to guests on purpose (BiteMap is signed-out discovery), so until 2026-12-27 anyone could spend on that
 * key through them without limit. Per IP, generous enough for a person: the search box searches on every keystroke (each a search plus
 * a geocode), and a results page loads up to 60 photos. GPT's scope (#1536, 2026-12-27 07:38 UTC): a throttle with the existing limiter,
 * guest discovery preserved, no sign-in gate.
 *
 * Keyed on `req.ip`, which under the default TRUST_PROXY (one hop) is the X-Forwarded-For entry the nearest proxy appended, so a client
 * cannot choose it; IPv6 is grouped per /56 (google-proxy-guard P5/P6). Limits: the store is in memory, so each Node process counts on
 * its own and a restart resets it; and a caller spread over many addresses is not bounded in total. These are per-client ceilings, not
 * a spend cap: Google Cloud's own quotas on the key are what bound the total.
 */
export const GOOGLE_SEARCH_LIMIT_PER_15_MIN = 150;
export const GOOGLE_IMAGE_LIMIT_PER_15_MIN = 600;
export const googleSearchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: GOOGLE_SEARCH_LIMIT_PER_15_MIN,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "rate_limited", message: "Too many map searches. Please try again in a few minutes." },
});
export const googleImageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: GOOGLE_IMAGE_LIMIT_PER_15_MIN,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "rate_limited", message: "Too many map images. Please try again in a few minutes." },
});
