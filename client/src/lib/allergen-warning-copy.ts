/**
 * What ChefSire may say about allergens, in one place.
 *
 * The only allergen check a member can reach is Pantry's badges (`GET /api/allergies/pantry/check`): a plain text match of each
 * listed allergen against the pantry item's own name and notes. It reads no ingredient list and no label, so it misses anything
 * the member did not type. Nothing here may say or imply that an item, recipe or product is safe, and an item with no badge, or a
 * check that failed, must never look like a clean result.
 */

/** Allergy Profiles, under the heading. The page manages family and allergen records; it checks nothing. */
export const ALLERGY_PROFILES_SUBTITLE = "Keep a record of your family's allergens";

/** Allergy Profiles, the info card's title and text. */
export const ALLERGY_PROFILES_INFO_TITLE = "About allergen warnings";
export const ALLERGY_PROFILES_INFO =
  "On your Pantry, an item whose name or notes mention an allergen listed here gets a warning badge. That is a limited text " +
  "match, not a safety check: no badge does not mean a food is safe for anyone. Always read the product label and ingredients.";

/** Pantry, above the inventory: what a badge is and is not. Shown whenever the inventory is shown. */
export const PANTRY_ALLERGEN_MATCH_LIMITS =
  "Allergen badges are a limited text match between your family's listed allergens and each item's name and notes. No badge " +
  "does not mean an item is safe. Always read the product label and ingredients.";

/** Pantry, when the allergen check could not be run. Any badges still shown are from the last check that worked. */
export const PANTRY_ALLERGEN_CHECK_FAILED =
  "Allergen warnings couldn't be checked just now, so an item may be missing its badge. Don't rely on the badges until this " +
  "clears; read the product label and ingredients.";
