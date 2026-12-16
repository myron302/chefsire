import addressparser from "nodemailer/lib/addressparser/index.js";

/**
 * One mailbox, as a dot-atom: letters, digits and the RFC 5322 `atext` symbols, dots only between characters, and a domain of
 * dotted labels. No quotes, comments `( )`, groups `:`, lists `, ;`, display names `< >`, spaces or address literals `[ ]`.
 */
const MAILBOX = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/**
 * The one address an invitation is stored under, compared under, and mailed to, or null if `raw` is not exactly one mailbox.
 *
 * The stored address is the duplicate-check key, so it must be the address the mail transport delivers to. Nodemailer reads its
 * `to` string with its own address parser, which drops comments and opens groups: `victim(one)@x.test` and `one:victim@x.test`
 * both deliver to `victim@x.test`. So the address must match the strict shape above AND come back from nodemailer's own parser
 * as exactly itself, one plain address, no group.
 */
export function canonicalGuestEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const address = raw.trim().toLowerCase();
  if (address.length === 0 || address.length > 254 || !MAILBOX.test(address)) return null;
  const parsed = addressparser(address) as Array<{ address?: string; group?: unknown[] }>;
  if (parsed.length !== 1 || parsed[0].group || parsed[0].address !== address) return null;
  return address;
}
