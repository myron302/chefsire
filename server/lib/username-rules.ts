/**
 * What a NEW username must look like, so that two different names never render the same.
 *
 * Usernames ignore letter case for uniqueness (storage.createUser / updateUserProfile), but that compares code points. A name
 * padded with something nobody can see -- "alice" plus a zero-width space, a right-to-left override, a variation selector, a
 * Hangul filler, a Braille blank, a non-breaking space where "alice bob" has a plain one, a doubled space that HTML collapses,
 * or "é" spelled as "e" plus a combining accent -- was a different name that rendered exactly like an existing one on a profile,
 * a storefront or a DM thread. So a new name is:
 *  - trimmed and put in Unicode NFC (one spelling for each accented letter);
 *  - refused if it is blank, or holds a control character (Cc), a format character (Cf), a line or paragraph separator (Zl, Zp),
 *    any Default_Ignorable_Code_Point (Unicode's list of characters a renderer shows as nothing; Cf is not all of it, nor it all
 *    of Cf), a Braille blank (U+2800), any space other than U+0020, two spaces in a row, or a combining mark with nothing to sit on.
 *
 * The trade, stated: ZWJ, ZWNJ and variation selectors are in those lists, so an emoji built with them (a "woman cook", a
 * red heart with VS16) and some Persian or Indic spellings are refused. A username is a handle that appears in URLs.
 *
 * Existing names are not touched: a member saving the name they already have is never refused (storage.updateUserProfile).
 * Look-alike letters from other scripts (Cyrillic "а" for Latin "a") are a separate question and are NOT covered here.
 */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;
const NON_PLAIN_SPACE = /(?! )\p{White_Space}/u;

export const INVISIBLE_USERNAME_MESSAGE = "Usernames can't contain invisible or control characters";
export const SPACING_USERNAME_MESSAGE = "Usernames can only use single, ordinary spaces";

/** The stored form of a name a member is choosing now. */
export function prepareNewUsername(raw: string): string {
  return raw.trim().normalize("NFC");
}

/** Why a prepared new name is refused, as a message safe to show the member; null if it is fine. */
export function newUsernameProblem(name: string): string | null {
  if (!name) return "Username is required";
  if (INVISIBLE.test(name) || /^\p{M}/u.test(name)) return INVISIBLE_USERNAME_MESSAGE;
  if (NON_PLAIN_SPACE.test(name) || name.includes("  ")) return SPACING_USERNAME_MESSAGE;
  return null;
}
