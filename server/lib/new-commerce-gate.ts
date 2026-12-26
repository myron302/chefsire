import { tryResolveSquareEnvironment, type SquareEnvironmentName } from "./square-environment";
import { CHECKOUT_UNAVAILABLE_CODE, CHECKOUT_UNAVAILABLE_MESSAGE } from "../../shared/checkout-unavailable";

/**
 * THE gate in front of every NEW member purchase: a new drinks checkout session, a new Marketplace order or a Marketplace order's FIRST
 * capture, and a new Catering payment attempt. It answers one question before the first new row, reservation or provider call is made:
 * may this signed-in member start a purchase that Square has never seen?
 *
 * Why it exists (2026-12-20). Production resolves Square to SANDBOX. Before this gate, the only thing standing between any signed-in member
 * and a sandbox checkout was "is Square configured?", which sandbox passes. A Square test card could then unlock paid drinks content or mark
 * a Marketplace order paid, because no grant path distinguishes sandbox from live. GPT's 00:37 answer on #1536 set the rules this follows:
 *
 *  - LIVE (`production`, which already needs Myron's two switches) keeps today's policy: every member may buy. This gate never turns live on.
 *  - SANDBOX: only a member named in an explicit, PER-SURFACE allowlist may start a purchase. Every list is EMPTY by default, so with nothing
 *    configured the answer is no for everyone. It deliberately does NOT reuse `WEDDING_SQUARE_SANDBOX_TEST_USER_ID`, whose scope is wedding.
 *  - Missing, invalid or unsafe environment, or a missing or placeholder credential or id: no, for everyone, in every mode.
 *
 * What it does NOT gate, on purpose: webhooks, status polls, readback, downloads, idempotent replays of an order that already exists, and
 * recovery of a capture Square may already hold (`capture_pending` / `capture_reconciliation`). Those reconcile an existing provider
 * transaction; they never start a fresh one. The call sites are listed in `new-commerce-gate.test.ts`, which fails if one goes missing.
 *
 * Reads only the authenticated server identity passed in, never a request body or header, and never logs the member id or a configured value.
 */

export type NewCommerceSurface = "drinks" | "marketplace" | "catering";

/** One allowlist variable per surface: a comma-separated list of exact member ids, e.g. `id-1,id-2`. Unset or empty means nobody. */
export const NEW_COMMERCE_SANDBOX_ALLOWLIST_ENV: Readonly<Record<NewCommerceSurface, string>> = Object.freeze({
  drinks: "SQUARE_SANDBOX_COMMERCE_ALLOWLIST_DRINKS",
  marketplace: "SQUARE_SANDBOX_COMMERCE_ALLOWLIST_MARKETPLACE",
  catering: "SQUARE_SANDBOX_COMMERCE_ALLOWLIST_CATERING",
});

/**
 * The platform credentials each surface itself sends to Square for a new purchase. Catering pays into the PROVIDER's own connected account,
 * so it sends no platform token or location; its own readiness check (`cateringSquarePaymentsEnabled`) still runs after this gate.
 */
const REQUIRED_PLATFORM_SETTINGS: Readonly<Record<NewCommerceSurface, readonly string[]>> = Object.freeze({
  drinks: ["SQUARE_ACCESS_TOKEN", "SQUARE_LOCATION_ID"],
  marketplace: ["SQUARE_ACCESS_TOKEN", "SQUARE_LOCATION_ID", "SQUARE_APPLICATION_ID"],
  catering: [],
});

// The pages read the same two values (shared/checkout-unavailable.ts), so the refusal they recognise is the one sent here.
export const NEW_COMMERCE_UNAVAILABLE_CODE = CHECKOUT_UNAVAILABLE_CODE;
export const NEW_COMMERCE_UNAVAILABLE_MESSAGE = CHECKOUT_UNAVAILABLE_MESSAGE;

export type NewCommerceRefusal =
  | "environment_unsafe"
  | "credential_missing"
  | "credential_placeholder"
  | "sandbox_allowlist_invalid"
  | "sandbox_caller_not_listed";

export type NewCommerceDecision =
  | { allowed: true; environment: SquareEnvironmentName }
  | { allowed: false; reason: NewCommerceRefusal };

/** A member id as the server issues it: 1-200 of `[A-Za-z0-9_-]`. Anything else (a space, a comma, `*`, a newline) is never an id. */
const MEMBER_ID = /^[A-Za-z0-9_-]{1,200}$/;

/**
 * Values that are a template's stand-in, not a credential. `SANDBOX_APP_ID` and `SANDBOX_LOCATION_ID` are the defaults the old
 * `/api/payments/square-config` handed the browser when an id was missing.
 */
const PLACEHOLDER = /^(sandbox_app_id|sandbox_location_id|placeholder|changeme|change_me|replace(_?me)?|todo|tbd|none|null|undefined|x{3,}|your[_\- ].*|<.*>|\$\{.*\}|\.\.\.)$/i;

export function isPlaceholderSetting(value: string): boolean {
  return PLACEHOLDER.test(value.trim());
}

/**
 * The surface's allowlist, or null when it is malformed. A malformed list allows nobody: one typo must not be read as "everyone" or
 * silently drop to a shorter list than the operator wrote.
 */
function sandboxAllowlist(surface: NewCommerceSurface, env: NodeJS.ProcessEnv): ReadonlySet<string> | null {
  const raw = env[NEW_COMMERCE_SANDBOX_ALLOWLIST_ENV[surface]];
  if (raw === undefined || raw.trim() === "") return new Set();
  const entries = raw.split(",").map((entry) => entry.trim());
  if (entries.some((entry) => !MEMBER_ID.test(entry))) return null;
  return new Set(entries);
}

export function evaluateNewCommerce(userId: unknown, surface: NewCommerceSurface, env: NodeJS.ProcessEnv = process.env): NewCommerceDecision {
  const environment = tryResolveSquareEnvironment(env);
  if (!environment) return { allowed: false, reason: "environment_unsafe" };
  for (const name of REQUIRED_PLATFORM_SETTINGS[surface]) {
    const value = env[name]?.trim();
    if (!value) return { allowed: false, reason: "credential_missing" };
    if (isPlaceholderSetting(value)) return { allowed: false, reason: "credential_placeholder" };
  }
  if (environment === "production") return { allowed: true, environment };
  const listed = sandboxAllowlist(surface, env);
  if (!listed) return { allowed: false, reason: "sandbox_allowlist_invalid" };
  if (typeof userId !== "string" || !MEMBER_ID.test(userId) || !listed.has(userId)) {
    return { allowed: false, reason: "sandbox_caller_not_listed" };
  }
  return { allowed: true, environment };
}

/** {@link evaluateNewCommerce}, logging a refusal by surface and reason only (never the member id or a configured value). */
export function newCommerceAllowed(userId: unknown, surface: NewCommerceSurface, env: NodeJS.ProcessEnv = process.env): boolean {
  const decision = evaluateNewCommerce(userId, surface, env);
  if (!decision.allowed) console.warn(`[commerce] new ${surface} purchase refused: ${decision.reason}`);
  return decision.allowed;
}
