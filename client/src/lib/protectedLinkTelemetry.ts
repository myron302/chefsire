/**
 * Browser link-only routes carry access-bearing IDs in their URLs. The SDK
 * can collect these in request context, navigation breadcrumbs and spans.
 * Reject the complete envelope at the transport boundary, rather than
 * trusting individual SDK event processors or mutating nested payloads.
 * Ordinary error/trace envelopes retain the existing monitoring policy.
 */
const PROTECTED_LINK_ROUTE = /\/(?:cook-together\/[^/?#\s"'\\]+|meal-planner\/(?:week\/)?shared\/[^/?#\s"'\\]+|drinks\/gifts\/[^/?#\s"'\\]+|services\/vendor-claim(?=$|[/?#\s"'\\])|api\/wedding\/vendor-listings\/claims\/verify(?=$|[/?#\s"'\\]))/i;

function containsProtectedRoute(value: string): boolean {
  // Also cover a percent-encoded path nested in a return URL or breadcrumb.
  // Decode byte escapes individually so an unrelated malformed escape
  // elsewhere in the event cannot defeat the URL guard.
  let decoded = value;
  for (let i = 0; i < 4; i++) {
    if (PROTECTED_LINK_ROUTE.test(decoded)) return true;
    const next = decoded.replace(/%([0-9a-f]{2})/gi, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    if (next === decoded) return false;
    decoded = next;
  }
  return PROTECTED_LINK_ROUTE.test(decoded);
}

export function suppressProtectedLinkTelemetry(envelope: unknown, currentUrl: string): boolean {
  if (containsProtectedRoute(currentUrl)) return true;
  try {
    // This SDK setup does not use binary attachments. Fail closed if one is
    // introduced, or an envelope cannot be inspected; do not print it.
    const serialized = JSON.stringify(envelope, (_key, value) => {
      if (value instanceof ArrayBuffer || ArrayBuffer.isView(value) ||
          (typeof Blob !== "undefined" && value instanceof Blob)) {
        throw new Error("Uninspectable telemetry attachment");
      }
      return value;
    });
    return typeof serialized !== "string" || containsProtectedRoute(serialized);
  } catch {
    return true;
  }
}
