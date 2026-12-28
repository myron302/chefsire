/**
 * The message to show a member when a direct-message request fails.
 *
 * Since #1776 the server refuses a member who sends too fast, or starts too many new conversations, with 429 and a plain
 * reason in `error`. Every caller used to throw a fixed string or a status code ("Failed to send message (429)"), so
 * the member was never told to wait. Other failures keep each caller's own wording: their bodies are not written
 * for members.
 */
export async function dmErrorMessage(response: Response, fallback: string): Promise<string> {
  if (response.status !== 429) return fallback;
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body?.error === "string" && body.error.trim() ? body.error : fallback;
  } catch {
    return fallback;
  }
}
