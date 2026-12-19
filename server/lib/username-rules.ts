/**
 * Which characters a NEW username may not hold.
 *
 * Usernames ignore letter case for uniqueness (storage.createUser / updateUserProfile), but that rule compares code points, so
 * a name padded with a character nobody can see -- "alice" plus a zero-width space, a right-to-left override, a variation
 * selector, a Hangul filler -- was a different name that renders exactly like "alice" on a profile, a storefront or a DM
 * thread. These are refused at signup and when a member changes their name:
 *  - control characters (Cc), and line/paragraph separators (Zl, Zp);
 *  - Default_Ignorable_Code_Point: every character Unicode says a renderer shows as nothing (it includes all format
 *    characters, Cf). That includes ZWJ and ZWNJ, which some scripts and emoji sequences use; a username is a handle that
 *    appears in URLs, so that trade is accepted.
 *
 * Existing names are not touched: a member saving the name they already have is never refused (see routes/users.ts).
 * Look-alike letters from other scripts (Cyrillic "а" for Latin "a") are a separate question and are NOT covered here.
 */
const INVISIBLE_OR_CONTROL = /[\p{Cc}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/u;

export const INVISIBLE_USERNAME_MESSAGE = "Usernames can't contain invisible or control characters";

export function hasInvisibleOrControlCharacter(username: string): boolean {
  return INVISIBLE_OR_CONTROL.test(username);
}
