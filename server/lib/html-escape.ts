import { randomBytes } from "node:crypto";
import type { Response } from "express";

/**
 * Text for an HTML text node or a double- or single-quoted attribute value. Escapes the five characters that can end either.
 * Not for a URL's scheme (a `javascript:` URL survives escaping), a `<script>` or `<style>` body, or an unquoted attribute.
 */
export function escapeHtml(input: unknown): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * Headers for a page the server renders itself on ChefSire's own origin, where the `auth_token` cookie lives.
 *
 * The CSP allows nothing by default: inline styles (these pages use them), forms posting back to this origin, and, only if the
 * page needs it, inline script carrying the nonce returned here. So text that escaping missed still cannot run, load a resource,
 * post a form elsewhere, or frame the page. `no-referrer` because these pages carry a token in their URL.
 */
export function setServerPageHeaders(res: Response, options: { script?: boolean } = {}): string | null {
  const nonce = options.script ? randomBytes(16).toString("base64") : null;
  res.set({
    "Content-Security-Policy": [
      "default-src 'none'",
      "style-src 'unsafe-inline'",
      nonce ? `script-src 'nonce-${nonce}'` : "script-src 'none'",
      "form-action 'self'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
    ].join("; "),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  });
  return nonce;
}
