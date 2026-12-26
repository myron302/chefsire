/**
 * The one refusal the new-commerce gate (server/lib/new-commerce-gate.ts) answers when a new purchase may not start: the purchase
 * routes send it as `{ code, error }` with status 503, before that request writes anything or calls Square. For a new Marketplace
 * order that means no order row exists; for a capture, the unpaid order already exists and no new payment is attempted.
 *
 * Kept here so the pages that read it and the server that writes it cannot drift. The message promises only what is true at that
 * moment: nothing was charged. A page that receives the code must not offer the same click again, because the gate answers the same
 * way until the server's settings change.
 */
export const CHECKOUT_UNAVAILABLE_CODE = "CHECKOUT_NOT_AVAILABLE";
export const CHECKOUT_UNAVAILABLE_MESSAGE = "Checkout isn't available right now. Nothing was charged.";

/**
 * Said before the visitor signs in or types an address (under the product page's "Buy Now", and under the `/checkout` heading),
 * because the gate may refuse every new purchase and the page cannot know that until the order is sent. It promises no live payment:
 * only that online checkout may not be available, and that if it is not, nothing is charged, which the gate guarantees by refusing
 * before any order row or Square call.
 */
export const CHECKOUT_AVAILABILITY_NOTICE = "Online checkout may not be available yet. If it isn't, nothing is charged.";

/**
 * Under the details step's button, in place of "Secure checkout powered by Square", which said checkout was there to be had (GPT, #1536,
 * 2026-12-26 04:36 ET). It names the processor only for when checkout is available, and makes no card-security or live-payment promise.
 */
export const CHECKOUT_PROVIDER_NOTE = "When online checkout is available, payments are processed by Square.";

/** True only for the gate's own typed refusal: the status AND the code, never a message match. */
export function isCheckoutUnavailable(status: number, body: unknown): boolean {
  return status === 503 && typeof body === "object" && body !== null && (body as { code?: unknown }).code === CHECKOUT_UNAVAILABLE_CODE;
}
