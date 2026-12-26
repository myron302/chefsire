// client/src/pages/recipes/RecipesListPage.tsx
import * as React from "react";
import { Link, useLocation, useSearch } from "wouter";
import { Button } from "@/components/ui/button";
import { Loader2, LayoutGrid, List } from "lucide-react";
import type { ContentSourceFilter } from "@shared/content-source";
import type { RecipeItem } from "./lib/recipeList.types";
import { RecipeModal } from "./components/RecipeModal";
import { RecipesResults } from "./components/RecipesResults";
import { RecipesToolbar } from "./components/RecipesToolbar";
import { useInfiniteScrollSentinel } from "./hooks/useInfiniteScrollSentinel";
import { useRecipesFilters } from "./useRecipesFilters";
import {
  DEFAULT_PAGE_SIZE,
  getQueryTermFromUrlSearch,
  fetchRandomRecipes,
  fetchSearchRecipes,
  getSourceFilterFromUrlParam,
  hasRecipeSearchFilters,
  describeRecipeSearchFilters,
  recipesListHref,
  type RecipeSearchFilters,
} from "./lib/recipeSearchApi";

/** One card per recipe id: a page that repeats an id (a random provider page can) must not show the same recipe twice. */
function uniqueById(list: RecipeItem[]): RecipeItem[] {
  const seen = new Set<string>();
  return list.filter((item) => {
    const key = String(item.id);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sameRecipeSearchFilters(a: RecipeSearchFilters, b: RecipeSearchFilters): boolean {
  const keys = ["cuisines", "ethnicities", "dietary", "mealTypes"] as const;
  return keys.every((key) => JSON.stringify(a[key] ?? []) === JSON.stringify(b[key] ?? []));
}

type RecipeLoad =
  | { kind: "random"; source: ContentSourceFilter }
  | { kind: "search"; source: ContentSourceFilter; term: string; filters: RecipeSearchFilters };

export default function RecipesListPage() {
  const [q, setQ] = React.useState("");
  const [sourceFilter, setSourceFilter] = React.useState<ContentSourceFilter>("all");
  const [loading, setLoading] = React.useState(false);
  const [isFetchingNext, setIsFetchingNext] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const [items, setItems] = React.useState<RecipeItem[]>([]);
  // What is on screen, for the next page's de-duplication (loadMore runs from an observer callback, outside the render).
  const itemsRef = React.useRef<RecipeItem[]>([]);
  itemsRef.current = items;
  const [selectedRecipe, setSelectedRecipe] = React.useState<RecipeItem | null>(null);
  const [view, setView] = React.useState<"grid" | "list">("grid");
  // `hasMore` and `offset` are also kept in refs, set at the moment they are decided. `loadMore` runs from an observer built in an
  // earlier render, and a stale copy of either let it ask again after the end (or repeat a page's offset) when the observer fired
  // before the page re-rendered (recipe-browse-chefsire C5; it made C4 fail at random on CI, #1969).
  const [hasMore, setHasMoreState] = React.useState(true);
  const hasMoreRef = React.useRef(true);
  const setHasMore = (value: boolean) => { hasMoreRef.current = value; setHasMoreState(value); };
  const [offset, setOffsetState] = React.useState(0); // used only for the applied search
  const offsetRef = React.useRef(0);
  const setOffset = (value: number) => { offsetRef.current = value; setOffsetState(value); };
  const [loadingLabel, setLoadingLabel] = React.useState("Loading recipes…");
  const firstRequest = React.useRef<AbortController | null>(null);
  const nextRequest = React.useRef<AbortController | null>(null);
  const appliedLoad = React.useRef<RecipeLoad | null>(null);
  const { state: filterState, setState: setFilterState, setQ: setFilterQuery } = useRecipesFilters();
  const [, setLocation] = useLocation();
  const addressSearch = useSearch();
  const filterEffectArmed = React.useRef(false);

  const activeFilters = React.useMemo(
    () => ({
      cuisines: filterState.cuisines,
      ethnicities: filterState.ethnicities,
      dietary: filterState.dietary,
      mealTypes: filterState.mealTypes,
    }),
    [filterState.cuisines, filterState.ethnicities, filterState.dietary, filterState.mealTypes]
  );

  const hasStructuredFilters = hasRecipeSearchFilters(activeFilters);
  // The bar describes the request that produced what is on screen, not the saved choices: "Random" (or any unfiltered load)
  // shows unfiltered recipes, and must not sit under "Filtered by" while the choices are still saved for the filters page.
  const [shownFilters, setShownFilters] = React.useState<RecipeSearchFilters | undefined>(undefined);
  const appliedFilterLabels = describeRecipeSearchFilters(shownFilters);

  // initial load: read ?q=, run search or random
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlQuery = getQueryTermFromUrlSearch(window.location.search);
    const source = getSourceFilterFromUrlParam(params.get("source"));

    setSourceFilter(source);

    if (urlQuery) {
      setQ(urlQuery);
      setFilterQuery(urlQuery);
      startNewSearch(urlQuery, source);
    } else {
      // The address is the search: arriving with none clears the saved one, or the filters page would bring back a search
      // from an earlier visit and Apply would run it again (Greptile, #1893).
      setFilterQuery("");
      if (hasStructuredFilters) startNewSearch("", source);
      else startDefault(source); // initial list
    }
    return () => {
      // Disarm the filter effect with the mount: React's StrictMode (development) unmounts and mounts again, and the second
      // filter-effect run must be skipped like the first, or it starts a random load over the address's search.
      filterEffectArmed.current = false;
      firstRequest.current?.abort();
      nextRequest.current?.abort();
      firstRequest.current = null;
      nextRequest.current = null;
      appliedLoad.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The address is the search, after arrival too. The header's search box (SearchAutocomplete) and Back/Forward change
  // `?q=` and `?source=` while this page stays mounted, because `/recipes?q=a` and `/recipes?q=b` are the same route. Before
  // this, the address said one search and the list showed another. The page's own box and source buttons write the address
  // AND start their load, so an address that already matches the applied load is not loaded twice.
  React.useEffect(() => {
    const applied = appliedLoad.current;
    if (!applied) return; // the mount effect above has not run yet, or was disarmed: it reads the address itself
    const term = getQueryTermFromUrlSearch(addressSearch);
    const source = getSourceFilterFromUrlParam(new URLSearchParams(addressSearch).get("source"));
    const appliedTerm = applied.kind === "search" ? applied.term : "";
    if (term === appliedTerm && source === applied.source) return;
    setQ(term);
    setFilterQuery(term);
    setSourceFilter(source);
    if (term || hasStructuredFilters) startNewSearch(term, source);
    else startDefault(source);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addressSearch]);

  // when advanced filters change on /recipes/filters and user comes back, re-run current mode safely
  React.useEffect(() => {
    // Skip only the mount-time run: the initial effect above already started the first request. Every later change restarts
    // the load, even while a request is in flight, which startFirstPage aborts. Returning early while one was in flight let a
    // "Clear filters" pressed before the filtered answer arrived show that filtered answer under no "Filtered by" bar.
    if (!filterEffectArmed.current) {
      filterEffectArmed.current = true;
      return;
    }

    // Re-run the search that is applied, not the box: when the header opens a recipe it moves the address and clears the
    // filters in one render, and the address effect above has already searched with both. `q` here is still the old term.
    const applied = appliedLoad.current;
    const term = applied ? (applied.kind === "search" ? applied.term : "") : q.trim();
    const source = applied?.source ?? sourceFilter;
    if (applied?.kind === "search" && applied.term === term && sameRecipeSearchFilters(applied.filters, activeFilters)) return;
    if (applied?.kind === "random" && !term && !hasStructuredFilters) return;

    if (term || hasStructuredFilters) {
      startNewSearch(term, source);
    } else {
      // "Clear filters" with no search: the filtered results on screen no longer match, so show the default list again.
      startDefault(source);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasStructuredFilters, filterState.cuisines, filterState.ethnicities, filterState.dietary, filterState.mealTypes]);

  // A new explicit request supersedes any older load, including the default random
  // list and pagination. An aborted or late response cannot replace newer results.
  async function startFirstPage(intent: RecipeLoad) {
    const controller = new AbortController();
    firstRequest.current?.abort();
    nextRequest.current?.abort();
    firstRequest.current = controller;
    nextRequest.current = null;
    appliedLoad.current = intent;
    setShownFilters(intent.kind === "search" ? intent.filters : undefined);
    setLoadingLabel(intent.kind === "search"
      ? (intent.term ? `Searching for “${intent.term}”…` : "Searching recipes…")
      : "Loading recipes…");
    setLoading(true);
    setIsFetchingNext(false);
    setErr(null);
    setItems([]);
    setHasMore(true);
    setOffset(0);
    const isCurrent = () => firstRequest.current === controller && !controller.signal.aborted;
    try {
      const first = intent.kind === "random"
        ? await fetchRandomRecipes({ count: DEFAULT_PAGE_SIZE, source: intent.source, signal: controller.signal })
        : await fetchSearchRecipes({
            term: intent.term,
            pageOffset: 0,
            pageSize: DEFAULT_PAGE_SIZE,
            source: intent.source,
            filters: intent.filters,
            signal: controller.signal,
          });
      if (!isCurrent()) return;
      setItems(uniqueById(first));
      // A random page from the provider has more behind it. ChefSire's own random sample does not: it is at most one page of the
      // visible recipes, so asking again only shuffles the same ones (and appended them again, as duplicates, without end).
      setHasMore(intent.kind === "random" ? intent.source !== "chefsire" : first.length === DEFAULT_PAGE_SIZE);
      if (intent.kind === "search") setOffset(first.length);
    } catch (e: any) {
      if (!isCurrent()) return;
      setErr(e?.message || "Something went wrong");
      setItems([]);
      setHasMore(false);
    } finally {
      if (isCurrent()) {
        firstRequest.current = null;
        setLoading(false);
      }
    }
  }

  function startRandom(source: ContentSourceFilter = sourceFilter) {
    return startFirstPage({ kind: "random", source });
  }

  // The list shown with no search and no filter. With every source, or the provider's, that is the random page it always was. With
  // ChefSire's own recipes only it is the finite list: every recipe the viewer may see, in one order, a page at a time, to its end
  // (GPT, #1536, 2026-12-26 03:38 ET). "Random" still gives a random sample of them.
  function startDefault(source: ContentSourceFilter = sourceFilter) {
    if (source === "chefsire") return startNewSearch("", source);
    return startRandom(source);
  }

  function startNewSearch(term: string, source: ContentSourceFilter = sourceFilter) {
    return startFirstPage({ kind: "search", source, term: term.trim(), filters: activeFilters });
  }

  async function loadMore() {
    const intent = appliedLoad.current;
    if (loading || !hasMoreRef.current || firstRequest.current || nextRequest.current || !intent) return;
    const controller = new AbortController();
    nextRequest.current = controller;
    setIsFetchingNext(true);
    const isCurrent = () => nextRequest.current === controller
      && appliedLoad.current === intent && !controller.signal.aborted;
    try {
      const next = intent.kind === "random"
        ? await fetchRandomRecipes({ count: DEFAULT_PAGE_SIZE, source: intent.source, signal: controller.signal })
        : await fetchSearchRecipes({
            term: intent.term,
            pageOffset: offsetRef.current,
            pageSize: DEFAULT_PAGE_SIZE,
            source: intent.source,
            filters: intent.filters,
            signal: controller.signal,
          });
      if (!isCurrent()) return;
      const shown = new Set(itemsRef.current.map((item) => String(item.id)));
      const fresh = uniqueById(next).filter((item) => !shown.has(String(item.id)));
      setItems((prev) => [...prev, ...fresh]);
      if (intent.kind === "search") {
        setOffset(offsetRef.current + next.length);
        setHasMore(next.length === DEFAULT_PAGE_SIZE);
      } else if (!fresh.length) {
        // A random page that brings nothing new is the end: the provider (or ChefSire's own recipes, with the provider off) has no
        // more to give, and asking again would repeat the same request without end.
        setHasMore(false);
      }
    } catch (e: any) {
      if (isCurrent()) setErr(e?.message || "Something went wrong");
    } finally {
      if (isCurrent()) {
        nextRequest.current = null;
        setIsFetchingNext(false);
      }
    }
  }

  const sentinelRef = useInfiniteScrollSentinel(loadMore, [hasMore, loading, isFetchingNext, offset]);

  // ---- Handlers
  const handleSearchClick = () => {
    setFilterQuery(q);
    // The address holds the applied search, so Back, reload and the filters page's Apply all agree with what is shown.
    setLocation(recipesListHref(q, sourceFilter), { replace: true });
    if (q.trim()) startNewSearch(q);
    else if (hasStructuredFilters) startNewSearch("");
    else startDefault();
  };

  // "Random" shows unfiltered recipes, so the search goes from the box and the address with it. Before, the address kept the
  // old `?q=`: a header search for that same term then changed nothing, and Back did not bring the search back.
  const handleRandom = () => {
    setQ("");
    setFilterQuery("");
    setLocation(recipesListHref("", sourceFilter), { replace: true });
    startRandom();
  };

  const handleSourceChange = (source: ContentSourceFilter) => {
    setSourceFilter(source);
    setLocation(recipesListHref(q, source), { replace: true });
    if (q.trim() || hasStructuredFilters) {
      startNewSearch(q, source);
    } else {
      startDefault(source);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-6">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h1 className="text-2xl font-bold">Recipes</h1>
        <div className="flex gap-2">
          <Button variant={view === "grid" ? "default" : "outline"} onClick={() => setView("grid")} className="gap-2">
            <LayoutGrid className="h-4 w-4" />
            Grid
          </Button>
          <Button variant={view === "list" ? "default" : "outline"} onClick={() => setView("list")} className="gap-2">
            <List className="h-4 w-4" />
            List
          </Button>
          <Link href="/recipes/filters">
            <Button variant="outline">Filters</Button>
          </Link>
        </div>
      </div>

      <RecipesToolbar
        q={q}
        sourceFilter={sourceFilter}
        onQueryChange={(nextQ) => {
          setQ(nextQ);
          setFilterQuery(nextQ);
        }}
        onSearch={handleSearchClick}
        onRandom={handleRandom}
        onSourceChange={handleSourceChange}
      />

      {appliedFilterLabels.length > 0 ? (
        <div
          data-testid="recipes-applied-filters"
          className="mb-4 flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
        >
          <span className="font-medium">Filtered by</span>
          {appliedFilterLabels.map((label) => (
            <span key={label} className="rounded-full border bg-background px-2 py-0.5">
              {label}
            </span>
          ))}
          <button
            type="button"
            className="ml-auto text-xs underline text-muted-foreground"
            onClick={() =>
              setFilterState((s) => ({ ...s, cuisines: [], ethnicities: [], dietary: [], mealTypes: [] }))
            }
          >
            Clear filters
          </button>
        </div>
      ) : null}

      <RecipesResults
        loading={loading}
        loadingLabel={loadingLabel}
        err={err}
        items={items}
        view={view}
        onCardClick={setSelectedRecipe}
      />

      {/* Sentinel for infinite scroll */}
      <div ref={sentinelRef} className="h-10" />

      {/* Loading more indicator */}
      {(loading && items.length > 0) || isFetchingNext ? (
        <div className="flex items-center justify-center py-6 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading more…
        </div>
      ) : null}

      {/* No more results (for search mode) */}
      {appliedLoad.current?.kind === "search" && !hasMore && items.length > 0 ? (
        <div className="text-center py-8 text-muted-foreground">No more recipes to load</div>
      ) : null}

      <RecipeModal r={selectedRecipe} isOpen={!!selectedRecipe} onClose={() => setSelectedRecipe(null)} />
    </div>
  );
}
