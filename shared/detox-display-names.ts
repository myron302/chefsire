/**
 * Display names for the detox juice and tea recipes whose stored names state a health claim.
 *
 * GPT's decisions on #1536 (2026-12-26 16:37 and 17:37 UTC): the stored `name` is an identity, not copy. Drink slugs are derived
 * from it (`slugifyDrinkName`), the generated drink index dedups by it, and member rows reference those slugs
 * (`drink_collection_items.drink_slug`, `drink_challenge_submissions.drink_slug`, `drink_challenges.original_drink_slug`). So the
 * stored names stay exactly as they are, and only what a member READS changes: every render site passes the stored name through
 * `detoxDisplayName`, and every identity (id, slug, route, search match, favourites, recently viewed) keeps reading `name`.
 *
 * Exact keys only: a name that is not a key here is shown unchanged, so a member's own recipe called "Liver Flush Tonic" is not
 * renamed by accident unless a caller chooses to project it (the canonical page projects only records from the detox juice and tea
 * pages; see `detoxRecordDisplayName`).
 */
const DETOX_DISPLAY_NAMES: Readonly<Record<string, string>> = Object.freeze({
  // Juices (client/src/data/drinks/detoxes/juice.ts)
  "Green Cleanse Elixir": "Kale Cucumber Apple Juice",
  "Liver Flush Tonic": "Grapefruit Beet Citrus Juice",
  "Digestive Rescue Juice": "Fennel Pear Ginger Juice",
  "Immunity Shield Booster": "Orange Carrot Ginger Juice",
  "Red Radiance Cleanse": "Beet Carrot Strawberry Juice",
  "Kidney Cleanser Elixir": "Cucumber Watermelon Celery Juice",
  "Skin Glow Elixir": "Carrot Papaya Orange Juice",
  "Adrenal Revive Tonic": "Sweet Potato Maca Juice",
  "Heavy Metal Cleanse": "Cilantro Parsley Green Juice",
  "Morning Glory Energizer": "Spinach Apple Ginger Juice",
  "Gut Hero Restorer": "Cabbage Pear Kefir Juice",
  // Teas (client/src/data/drinks/detoxes/tea.ts)
  "Green Tea Metabolism Boost": "Green Tea with Lemon and Honey",
  "Dandelion Root Cleanse": "Dandelion Burdock Tea",
  "Ginger Turmeric Anti-inflammatory": "Ginger Turmeric Tea",
  "Peppermint Digestive Aid": "Peppermint Fennel Tea",
  "White Tea Antioxidant Boost": "White Tea with Rose and Honey",
  "Hibiscus Liver Cleanse": "Hibiscus Orange Mint Tea",
  "Chamomile Sleep Tonic": "Chamomile Lavender Tea",
  "Matcha Energy Elixir": "Matcha Almond Milk Tea",
  "Rooibos Immune Defense": "Rooibos Ginger Lemon Tea",
});

/** The stored names that have a display name, for tests and audits. */
export const DETOX_RENAMED_STORED_NAMES: readonly string[] = Object.freeze(Object.keys(DETOX_DISPLAY_NAMES));

/** What a member reads for a detox juice or tea whose stored name is `name`. Unknown names pass through unchanged. */
export function detoxDisplayName(name: string): string;
export function detoxDisplayName(name: string | null | undefined): string | null | undefined;
export function detoxDisplayName(name: string | null | undefined): string | null | undefined {
  if (typeof name !== "string") return name;
  return Object.prototype.hasOwnProperty.call(DETOX_DISPLAY_NAMES, name) ? DETOX_DISPLAY_NAMES[name] : name;
}

const STORED_BY_DISPLAY: ReadonlyMap<string, string> = new Map(
  Object.entries(DETOX_DISPLAY_NAMES).map(([stored, shown]) => [shown.trim().toLowerCase().replace(/\s+/g, " "), stored]),
);

/** The stored name behind a display name (case and spacing ignored), for search; undefined for anything else. */
export function detoxStoredNameForDisplay(query: string): string | undefined {
  return STORED_BY_DISPLAY.get(String(query ?? "").trim().toLowerCase().replace(/\s+/g, " "));
}

/** The source pages whose records these names belong to. A record from anywhere else is never projected. */
const DETOX_SOURCE_ROUTES: ReadonlySet<string> = new Set(["/drinks/detoxes/juice", "/drinks/detoxes/tea"]);

/** The display name for a canonical drink record: projected only when it comes from the detox juice or tea page. */
export function detoxRecordDisplayName(record: { name: string; sourceRoute?: string | null }): string {
  return record.sourceRoute && DETOX_SOURCE_ROUTES.has(record.sourceRoute) ? detoxDisplayName(record.name) : record.name;
}
