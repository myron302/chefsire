/**
 * A CSS colour and nothing else: `#rgb` to `#rrggbbaa`, `rgb()/rgba()/hsl()/hsla()` with numeric arguments only, or a bare
 * colour keyword. No quote, semicolon, nested parenthesis or second function can appear, so the value cannot close the
 * declaration it is interpolated into or add a `url()`. The server refuses a new store colour that fails this
 * (stores-crud.ts); the storefront applies it again when rendering, because a store saved before that rule can still hold one.
 */
export function isCssColour(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 64) return false;
  return /^#[0-9a-fA-F]{3,8}$/.test(value)
    || /^(?:rgba?|hsla?)\([0-9.%\s,/+\-deg]*\)$/.test(value)
    || /^[a-zA-Z]{1,30}$/.test(value);
}
