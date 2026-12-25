import type { ContentSourceFilter } from "@shared/content-source";
import type { SearchResponse } from "./recipeList.types";

export const DEFAULT_PAGE_SIZE = 24;

export type RecipeSearchFilters = {
  cuisines?: string[];
  ethnicities?: string[];
  dietary?: string[];
  mealTypes?: string[];
};

function parseSearchResponse(res: Response, json: SearchResponse) {
  if (!res.ok || !("ok" in json) || json.ok === false) {
    const msg = (json as any)?.error || `Request failed (${res.status})`;
    throw new Error(msg);
  }

  return json.items || [];
}

export function getSourceFilterFromUrlParam(sourceFromUrl: string | null): ContentSourceFilter {
  if (sourceFromUrl === "chefsire" || sourceFromUrl === "external" || sourceFromUrl === "all") {
    return sourceFromUrl;
  }
  return "all";
}

export function getQueryTermFromUrlSearch(urlSearch: string): string {
  const params = new URLSearchParams(urlSearch);
  const q = params.get("q")?.trim();
  if (q) return q;

  // compatibility fallback for older links/client state that used `search`
  const search = params.get("search")?.trim();
  return search || "";
}

/** The Recipes list address for a search: the list page reads `?q=` on arrival, so a search typed on the filters page survives Apply. */
export function recipesListHref(term: string, source: ContentSourceFilter = "all"): string {
  const params = new URLSearchParams();
  const q = term.trim();
  if (q) params.set("q", q);
  if (source !== "all") params.set("source", source); // the list reads ?source= on arrival too
  const query = params.toString();
  return query ? `/recipes?${query}` : "/recipes";
}

/** What the applied structured filters are, in words, for the list page to show. Empty when none apply. */
export function describeRecipeSearchFilters(filters?: RecipeSearchFilters): string[] {
  if (!filters) return [];
  const out: string[] = [];
  const add = (label: string, list?: string[]) => {
    const values = (list || []).map((x) => x.trim()).filter(Boolean);
    if (values.length) out.push(`${label}: ${values.join(", ")}`);
  };
  add("Cuisines", filters.cuisines);
  add("Ethnicities", filters.ethnicities);
  add("Dietary", filters.dietary);
  add("Meal types", filters.mealTypes);
  return out;
}

export function hasRecipeSearchFilters(filters?: RecipeSearchFilters): boolean {
  if (!filters) return false;
  return !!(
    filters.cuisines?.length ||
    filters.ethnicities?.length ||
    filters.dietary?.length ||
    filters.mealTypes?.length
  );
}

export function applyRecipeSearchFilters(params: URLSearchParams, filters?: RecipeSearchFilters) {
  if (!filters) return;

  const cuisines = Array.from(
    new Set([...(filters.cuisines || []), ...(filters.ethnicities || [])].map((x) => x.trim()).filter(Boolean))
  );
  if (cuisines.length) params.set("cuisines", cuisines.join(","));

  const diets = (filters.dietary || []).map((x) => x.trim()).filter(Boolean);
  if (diets.length) params.set("diets", diets.join(","));

  const mealTypes = (filters.mealTypes || []).map((x) => x.trim()).filter(Boolean);
  if (mealTypes.length) params.set("mealTypes", mealTypes.join(","));
}

export async function fetchRandomRecipes({
  count = DEFAULT_PAGE_SIZE,
  source = "all",
  signal,
}: {
  count?: number;
  source?: ContentSourceFilter;
  signal?: AbortSignal;
}) {
  const params = new URLSearchParams();
  params.set("count", String(count));
  params.set("source", source);

  const res = await fetch(`/api/recipes/random?${params.toString()}`, { signal });
  const json = (await res.json()) as SearchResponse;
  return parseSearchResponse(res, json);
}

export async function fetchSearchRecipes({
  term,
  pageOffset,
  pageSize = DEFAULT_PAGE_SIZE,
  source = "all",
  filters,
  signal,
}: {
  term: string;
  pageOffset: number;
  pageSize?: number;
  source?: ContentSourceFilter;
  filters?: RecipeSearchFilters;
  signal?: AbortSignal;
}) {
  const params = new URLSearchParams();
  if (term.trim()) params.set("q", term.trim());
  params.set("pageSize", String(pageSize));
  params.set("offset", String(pageOffset));
  params.set("source", source);
  applyRecipeSearchFilters(params, filters);

  const res = await fetch(`/api/recipes/search?${params.toString()}`, { signal });
  const json = (await res.json()) as SearchResponse;
  return parseSearchResponse(res, json);
}
