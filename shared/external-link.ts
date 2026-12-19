/**
 * A link a member (or an outside data source) supplied, for an `<a href>` on ChefSire's origin.
 *
 * Only absolute `http:` and `https:` URLs pass. Everything else, `javascript:` and `data:` above all, is refused, because
 * React 18 renders a `javascript:` href as given (it only warns), and a link that runs script on chefsire.com runs it
 * with the viewer's session. Returns the URL as the parser normalised it, so what is checked is what is rendered.
 */
export function externalHttpLink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (!parsed.hostname) return null;
  return parsed.href;
}

/**
 * The same, for a link a person typed into a form: `zola.com/registry/ab` is what people type, so a value with no scheme at all
 * is read as https when it names a dotted host. A value that names any other scheme is still refused, never "upgraded".
 */
export function typedExternalHttpLink(value: unknown): string | null {
  const direct = externalHttpLink(value);
  if (direct || typeof value !== "string") return direct;
  const trimmed = value.trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || /^[\\/]/.test(trimmed) || /[\u0000- ]/.test(trimmed)) return null;
  const upgraded = externalHttpLink(`https://${trimmed}`);
  return upgraded && new URL(upgraded).hostname.includes(".") ? upgraded : null;
}
