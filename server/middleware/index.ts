// server/middleware/index.ts
export { requireAuth, optionalAuth, requireAdmin } from "./auth";
export { errorHandler } from "./error-handler";
export { validateRequest } from "./validation";

// Re-export both names so either import works in routes
export { requireAgeVerified } from "./ageGate";
export { requireAgeVerified as requireAgeGate } from "./ageGate";

// Rate limiters for auth / sensitive endpoints
export {
  loginLimiter,
  signupLimiter,
  emailSendLimiter,
  passwordChangeLimiter,
  verifyEmailLimiter,
  collectionPromoValidationLimiter,
} from "./rate-limit";
