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

/** True only for the gate's own typed refusal: the status AND the code, never a message match. */
export function isCheckoutUnavailable(status: number, body: unknown): boolean {
  return status === 503 && typeof body === "object" && body !== null && (body as { code?: unknown }).code === CHECKOUT_UNAVAILABLE_CODE;
}
