/**
 * What to tell a couple after `POST /api/wedding/vendor-quotes`, which answers 200 both when it emailed the vendor (`delivered: true`)
 * and when it only SAVED the request (`delivered: false`: no vendor email, a send failure, or the daily limit). Only the first may say
 * the request was sent (Codex on #1987). The wedding-planning page's own handler makes the same distinction.
 */
export function quoteRequestToast(response: unknown): { title: string; description: string; variant?: "destructive" } {
  const delivered = Boolean(response && typeof response === "object" && (response as { delivered?: unknown }).delivered === true);
  return delivered
    ? { title: "Quote request sent", description: "We sent your request to the vendor." }
    : { title: "Request saved, not delivered", description: "We couldn't reach the vendor by email right now. Please contact them directly.", variant: "destructive" };
}
