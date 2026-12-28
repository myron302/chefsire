/**
 * The bound on every call the server makes to another site while a member waits: Google Places and Maps, Foursquare, TheCocktailDB,
 * TheMealDB, Spoonacular, OpenFoodFacts.
 *
 * None of these had one. An upstream that accepts the connection and never answers held the member's request open until their client gave
 * up, and tied up a socket on our side for as long. One of them (the barcode lookup) made a CI suite fail at random (#1588, #1590).
 *
 * A timeout aborts the request with an error, which every caller already handles as it handles any other upstream failure. The guard
 * `outbound-fetch-timeout.test.ts` fails CI on any server `fetch(...)` that is not given a signal.
 */
import { pipeline } from "node:stream";

export const OUTBOUND_TIMEOUT_MS = 8_000;

/** A fresh abort signal for one outbound request. Fresh per call: a signal times out once. */
export function outboundSignal(timeoutMs: number = OUTBOUND_TIMEOUT_MS): AbortSignal {
  return AbortSignal.timeout(timeoutMs);
}

/**
 * Streams an upstream body to the member's response, and ENDS that response if the upstream fails part-way -- including when the
 * signal above fires after the headers arrived but before the body finished. `body.pipe(res)` does neither: an error on the source is
 * not forwarded, so the member is left holding a half-sent image forever (Codex, #1591). `pipeline` destroys the response on error, which
 * the member's client sees as a closed connection rather than a hang.
 */
export function pipeUpstreamBody(body: NodeJS.ReadableStream | null | undefined, res: NodeJS.WritableStream & { end: () => unknown }): void {
  if (!body) { res.end(); return; }
  pipeline(body, res, () => undefined);
}
