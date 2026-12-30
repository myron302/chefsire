import { createCanonicalIndexResolver } from "./canonical-index";
import { detoxRecordDisplayName } from "../../shared/detox-display-names";

export type CanonicalDrinkIndexEntry = {
  slug: string;
  name: string;
  route: string;
  sourceRoute: string;
  sourceTitle?: string;
  image?: string | null;
};

const drinkIndexResolver = createCanonicalIndexResolver<CanonicalDrinkIndexEntry>({
  generatedFileName: "drink-index.json",
  fallbackCollections: ["recipes"],
});

/**
 * The canonical drink for a slug, with `name` as a member should read it.
 *
 * Every caller renders or returns `name` (collections, trending, recommended, challenges, most remixed, what's new, the remix
 * chain); none keys anything by it. So the detox juices and teas whose stored names state a health claim get their display name
 * here, once (GPT on #1536, 2026-12-26 17:37 UTC). The slug, route and the generated file are unchanged, and a caller that needs the
 * stored name, an identity, reads `getStoredCanonicalDrinkBySlug`.
 */
export function getCanonicalDrinkBySlug(slug: string): CanonicalDrinkIndexEntry | null {
  const entry = getStoredCanonicalDrinkBySlug(slug);
  if (!entry) return null;
  const name = detoxRecordDisplayName(entry);
  return name === entry.name ? entry : { ...entry, name };
}

/** The canonical drink for a slug exactly as the generated index stores it. */
export function getStoredCanonicalDrinkBySlug(slug: string): CanonicalDrinkIndexEntry | null {
  return drinkIndexResolver.getBySlug(slug);
}

/** Exact addresses already present in the public curated drink index, not an origin-wide allowlist. */
let canonicalDrinkImages: Set<string> | undefined;
export function isCanonicalDrinkImage(image: unknown): image is string {
  if (typeof image !== "string" || !image) return false;
  canonicalDrinkImages ??= new Set(drinkIndexResolver.entries().flatMap((entry) =>
    typeof entry?.image === "string" && entry.image ? [entry.image] : [],
  ));
  return canonicalDrinkImages.has(image);
}
