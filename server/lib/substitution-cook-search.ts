export const COOK_DIET_TAGS = ["vegan", "vegetarian", "gluten-free", "dairy-free", "keto", "paleo"] as const;
export const COOK_QUERY_MAX = 80;
export const COOK_SUGGESTION_CANDIDATES = 100;

export function parseCookDietTags(value: unknown): string[] | null {
  if (value === undefined || value === "") return [];
  if (typeof value !== "string" || value.length > 100) return null;
  const tags = [...new Set(value.split(","))];
  return tags.every((tag) => (COOK_DIET_TAGS as readonly string[]).includes(tag)) ? tags : null;
}

export function normalizeCookIngredient(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

// These import labels were verified against separate catalog identities.
// Treat no other suffix, qualifier or compound as a synonym.
const LEGACY_COOK_LABELS = new Map([
  ["molass", "Molasses"],
  ["blackstrap molass", "Blackstrap molasses"],
  ["pomegranate molass", "Pomegranate molasses"],
  ["sorghum molass", "Sorghum molasses"],
  ["baking powder double acting", "Double-acting baking powder"],
  ["frisee", "Frisée"],
  ["atsu age", "Atsu-age"],
  ["baker s caramel", "Baker's caramel"],
  ["açai", "Açaí"],
]);

export function reviewedCookDisplayLabel(normalizedCatalogName: string | undefined): string | null {
  return normalizedCatalogName ? LEGACY_COOK_LABELS.get(normalizedCatalogName) ?? null : null;
}

// Reviewed alternate spellings/plurals for catalog identities with direct results.
// Keep this list bounded: do not stem or strip qualifiers across ingredients.
const COOK_INPUT_ALIASES = new Map([
  ["eggs", "egg"],
  ["blueberries", "blueberry"],
  ["blackberries", "blackberry"],
  ["boysenberries", "boysenberry"],
  ["cape gooseberries", "cape gooseberry"],
  ["chives", "chive"],
  ["dried cherries", "dried cherry"],
  ["cloudberries", "cloudberry"],
  ["octopus", "octopu"],
  ["punt e mes", "punt è me"],
  ["maggi seasoning", "maggi s seasoning sauce"],
  ["paneer", "panir"],
  ["pont-l'évêque", "pont l evêque"],
  ["bleu d'auvergne", "bleu d auvergne"],
  ["fourme d'ambert", "fourme d ambert"],
  ["ripe bael fruit", "bael fruit"],
  ["brown-sugar", "brown sugar"],
  ["all-purpose flour", "all purpose flour"],
  ["chicken breasts", "chicken breast"],
  ["tomatoes", "tomato"],
  ["tomatillos", "tomatillo"],
  ["jute leaves", "jute leaf"],
  ["amaranth leaves", "amaranth leaf"],
  ["dried apples", "dried apple"],
  ["tortilla chips", "tortilla chip"],
  ["scallions", "scallion"],
  ["green onions", "green onion"],
  ["bicarbonate of soda", "baking soda"],
  ["confectioner's sugar", "confectioners sugar"],
  ["confectioners' sugar", "confectioners sugar"],
  ["clams", "clam"],
  ["cockles", "cockle"],
  ["corn chips", "corn chip"],
  ["crackers", "cracker"],
  ["cranberries", "cranberry"],
  ["dragees", "dragee"],
  ["dried cranberries", "dried cranberry"],
  ["dublin bay prawns", "dublin bay prawn"],
  ["frankfurters", "frankfurter"],
  ["mahi-mahi", "mahi mahi"],
  ["maroilles", "maroille"],
  ["mussels", "mussel"],
  ["nonpareils", "nonpareil"],
  ["oysters", "oyster"],
  ["peaches", "peach"],
  ["periwinkles", "periwinkle"],
  ["pilchards", "pilchard"],
  ["raisins", "raisin"],
  ["papaw", "pawpaw"],
  // Verified spellings from the same exact recipe-source headings.
  ["pre-gel starch", "pre gel starch"],
  ["fuzzy gourd", "fuzzy melon"],
  ["pitaya", "dragon fruit"],
  ["coulommiers", "coulommier"],
  ["shrimp chips", "shrimp chip"],
  ["acai", "açai"],
  ["sardines", "sardine"],
  // Exact public searches for these names had no direct results, while each
  // distinct catalog label below had a direct group. Do not strip "chopped" or
  // other preparation qualifiers to redirect unverified searches.
  ["double acting baking powder", "baking powder double acting"],
  ["sweet onions", "sweet onion"],
  ["dried currants", "dried currant"],
  ["rice crackers", "rice cracker"],
  ["potato chips", "potato chip"],
  ["sesame seeds", "sesame seed"],
  ["kiwi berries", "baby kiwifruit"],
  ["longans", "longan"],
  ["rambutans", "rambutan"],
  ...Array.from(LEGACY_COOK_LABELS, ([legacy, label]) => [label.toLowerCase(), legacy] as const),
]);

export function cookIngredientFallback(normalizedQuery: string): string {
  // Bound punctuation folding to reviewed aliases; exact catalog lookup uses the original query.
  const spelling = normalizedQuery.replace(/[\u2010\u2011]/g, "-").replace(/\u2019/g, "'");
  return COOK_INPUT_ALIASES.get(spelling) ?? normalizedQuery;
}

export function escapeCookLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function isOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  const i = [...a].findIndex((char, pos) => char !== b[pos]);
  const first = i < 0 ? Math.min(a.length, b.length) : i;
  if (a.length < b.length) return a.slice(first) === b.slice(first + 1);
  if (a.length > b.length) return a.slice(first + 1) === b.slice(first);
  return a.slice(first + 1) === b.slice(first + 1)
    || (a[first] === b[first + 1] && a[first + 1] === b[first] && a.slice(first + 2) === b.slice(first + 2));
}

export function suggestCookIngredient(query: string, candidates: readonly string[]): string | null {
  if (!/^[a-z][a-z ]{4,39}$/.test(query)) return null;
  const matches = new Set(candidates.slice(0, COOK_SUGGESTION_CANDIDATES)
    .map(normalizeCookIngredient)
    .filter((candidate) => candidate.startsWith(query.slice(0, 2)) && isOneEdit(query, candidate)));
  return matches.size === 1 ? [...matches][0] : null;
}

type DisplayCookRow = {
  ingredient: string;
  text: string;
  context: string | null;
  ratio: string | null;
  components: unknown;
  method: unknown;
  dietTags: string[];
  allergenFlags: string[];
};

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, val]) => [key, canonical(val)]));
  return value;
}

// Tags, amounts, component order/notes, methods and contexts are deliberately part of the identity.
export function cookDisplayKey(row: DisplayCookRow): string {
  return JSON.stringify([
    normalizeCookIngredient(row.ingredient), normalizeCookIngredient(row.text),
    normalizeCookIngredient(row.context ?? ""), normalizeCookIngredient(row.ratio ?? ""),
    canonical(row.components), canonical(row.method),
    [...row.dietTags].sort(), [...row.allergenFlags].sort(),
  ]);
}

export function dedupeCookRows<T extends DisplayCookRow>(candidates: readonly T[]): T[] {
  const seen = new Set<string>();
  return candidates.filter((row) => {
    const key = cookDisplayKey(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
