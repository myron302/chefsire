import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Link2, Search, X } from "lucide-react";

type Swap = {
  id: string;
  ingredient: string;
  text: string;
  components: { item: string; amount?: number | string; unit?: string; note?: string }[];
  method: { action?: string; time_min?: number; time_max?: number; temperature?: string } | null;
  ratio: string | null;
  context: string | null;
  dietTags: string[];
  allergenFlags: string[];
  provenance: { source?: string }[] | null;
};

type SwapPage = { nextCursor: string | null; limited: boolean };
type NextRelated = { related: Swap[]; relatedPage: SwapPage };
type NextDirect = { direct: Swap[]; directPage: SwapPage };

type CookResults = {
  ingredient: string | null;
  direct: Swap[];
  directPage?: SwapPage;
  related: Swap[];
  relatedPage?: SwapPage;
  suggestion: string | null;
  supportedDietTags: string[];
};

const STARTERS = ["Buttermilk", "Egg", "Miso", "Mirin", "Milk"];
const DIET_NAMES: Record<string, string> = {
  vegan: "Vegan",
  vegetarian: "Vegetarian",
  "gluten-free": "Gluten-free",
  "dairy-free": "Dairy-free",
  keto: "Keto",
  paleo: "Paleo",
};
const IMPORTED_CONTEXT_LABEL = /\s+\((?:general|dairy|baking|seasoning)\)$/i;

const pill = "rounded-full border border-purple-200 px-3 py-2 text-sm font-medium text-purple-900 hover:bg-purple-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700";
const quiet = "rounded-md px-3 py-2 text-sm font-semibold text-purple-800 hover:bg-purple-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700";

// Exact published Egg cards, not keyword matching or a product-label guarantee.
const EXACT_ALLERGEN_NOTES = new Map([
  ["224c6edb-70ae-4d17-8933-4ac9b682c2c0", {
    text: "0.25 cup silken tofu, pureed (baking)", component: "silken tofu, pureed",
    note: "Silken tofu is usually soy-based. Check the product label for soy.",
  }],
  ["7953b4cb-f40c-4144-b55d-b58b23d67584", {
    text: "0.5 cup almond butter (baking)", component: "almond butter",
    note: "Almond butter contains almonds (tree nuts). Check the product label.",
  }],
]);

function SwapCard({ swap, focus }: { swap: Swap; focus?: boolean }) {
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focus) card.current?.focus();
  }, [focus]);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const fromPairs = swap.provenance?.some((entry) => entry?.source === "substitution_pairs.json");
  const text = fromPairs ? swap.text.replace(IMPORTED_CONTEXT_LABEL, "") : swap.text;
  const ratio = swap.ratio?.trim();
  const action = swap.method?.action?.trim();
  const context = !fromPairs && swap.context && swap.context.toLowerCase() !== "general" ? swap.context : null;
  const components = (swap.components ?? []).filter((part) => part?.item);
  const hasMeasuredComponent = components.some((part) =>
    typeof part.amount === "number" && Number.isFinite(part.amount) && part.amount > 0 && !!part.unit?.trim());
  const showComponents = components.length > 1 || components.some((part) => part.amount != null || part.unit || part.note)
    || (components.length === 1 && components[0].item.toLowerCase() !== text.toLowerCase());
  const verified = EXACT_ALLERGEN_NOTES.get(swap.id);
  const ingredientNote = verified && swap.ingredient.toLowerCase() === "egg" &&
    swap.text === verified.text && swap.context === "baking" &&
    components.length === 1 && components[0].item === verified.component ? verified.note : null;
  const copy = async () => {
    if (!ratio) return;
    try {
      await navigator.clipboard.writeText(ratio);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };
  return (
    <article ref={card} tabIndex={-1} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm [overflow-wrap:anywhere]">
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-purple-700">Replacing {swap.ingredient}</p>
      <h3 className="text-lg font-semibold text-slate-900">{text}</h3>
      {ratio ? (
        <div className="my-3 flex flex-wrap items-center justify-between gap-1 rounded-lg bg-purple-50 px-3 py-2">
          <p className="text-sm font-semibold text-slate-900">Ratio: {ratio}</p>
          <button type="button" className={quiet} onClick={() => void copy()} aria-label={`Copy ratio for ${text}`}>
            {copyState === "copied" ? <Check className="mr-1 inline h-4 w-4" aria-hidden /> : <Copy className="mr-1 inline h-4 w-4" aria-hidden />}
            {copyState === "copied" ? "Copied" : "Copy"}
          </button>
          {copyState === "copied" && <span role="status" className="sr-only">Ratio copied.</span>}
          {copyState === "failed" && <p role="status" className="w-full text-sm">Couldn’t copy. You can select the ratio above.</p>}
        </div>
      ) : <p className="mt-2 text-sm text-slate-600">{hasMeasuredComponent ? "No separate ratio is listed. See the measured ingredients below." : "Ratio not available"}</p>}
      {showComponents && (
        <ul aria-label="Swap ingredients" className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-800">
          {components.map((part, index) => <li key={index}>
            {[part.amount, part.unit, part.item].filter((value) => value !== undefined && value !== null && value !== "").join(" ")}
            {part.note && <span className="text-slate-600"> ({part.note})</span>}
          </li>)}
        </ul>
      )}
      {(action || swap.method?.time_min != null || swap.method?.time_max != null || swap.method?.temperature) && (
        <div className="mt-3 space-y-1 text-sm text-slate-800">
          {action && <p><strong>Preparation:</strong> {action}</p>}
          {swap.method?.time_min != null && <p><strong>Time:</strong> {swap.method.time_min}{swap.method.time_max != null && swap.method.time_max !== swap.method.time_min ? `–${swap.method.time_max}` : ""} min</p>}
          {swap.method?.time_min == null && swap.method?.time_max != null && <p><strong>Time:</strong> up to {swap.method.time_max} min</p>}
          {swap.method?.temperature && <p><strong>Temperature:</strong> {swap.method.temperature}</p>}
        </div>
      )}
      {context && <p className="mt-2 text-sm text-slate-700"><strong>Context:</strong> {context}</p>}
      {(swap.dietTags?.length ?? 0) > 0 && <p className="mt-2 text-sm text-slate-700">
        <strong>Listed dietary tags:</strong> {swap.dietTags.map((tag) => DIET_NAMES[tag] ?? tag).join(", ")}
      </p>}
      {ingredientNote && <p className="mt-2 text-sm font-medium text-amber-900">
        <AlertTriangle className="mr-1 inline h-4 w-4" aria-hidden /> Allergen note: {ingredientNote}
      </p>}
      {(swap.allergenFlags?.length ?? 0) > 0 && <p className="mt-2 text-sm font-medium text-amber-900">
        <AlertTriangle className="mr-1 inline h-4 w-4" aria-hidden /> Listed allergen warnings: {swap.allergenFlags.join(", ")}
      </p>}
    </article>
  );
}

function validCookLinkTerm(value: string): boolean {
  const length = value.trim().length;
  return length >= 2 && length <= 80 && !/[\u0000-\u001f\u007f\ufffd]/u.test(value);
}

function CopyCookLink({ term, filtered }: { term: string; filtered: boolean }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const href = "/substitutions?" + new URLSearchParams({ q: term });
  async function copy() {
    try {
      const url = new URL("/substitutions", window.location.origin);
      url.searchParams.set("q", term);
      await navigator.clipboard.writeText(url.href);
      setState("copied");
    } catch {
      setState("failed");
    }
  }
  return <div className="flex flex-wrap items-center gap-2">
    <button type="button" className={quiet + " min-h-11"} onClick={() => void copy()}>
      <Link2 className="mr-1 inline h-4 w-4" aria-hidden /> Copy search link
    </button>
    <span role="status" className="text-sm text-slate-700">
      {state === "copied" ? "Search link copied." : state === "failed" ? "Couldn’t copy the search link." : ""}
      {state !== "idle" && filtered && " Dietary filters aren’t included."}
    </span>
    {state === "failed" && <a className={quiet + " underline"} href={href}>Open ingredient link</a>}
  </div>;
}

function initialCookQuery(): string {
  if (typeof window === "undefined") return "";
  // Decode only the ingredient parameter strictly. Unrelated URL parameters
  // must not invalidate a valid ingredient or enable a dietary filter.
  const decodeFormValue = (part: string) => decodeURIComponent(part.replace(/\+/g, " "));
  const entries = window.location.search.slice(1).split("&").filter((part) => {
    const name = part.split("=", 1)[0];
    try {
      return decodeFormValue(name) === "q";
    } catch {
      return false;
    }
  });
  if (entries.length !== 1) return "";
  const delimiter = entries[0].indexOf("=");
  if (delimiter < 0) return "";
  try {
    const decoded = decodeFormValue(entries[0].slice(delimiter + 1));
    // Do not truncate a deep link to a different ingredient.
    return validCookLinkTerm(decoded) ? decoded.trim() : "";
  } catch {
    return "";
  }
}

export default function SubstitutionsPage() {
  const [query, setQuery] = useState(initialCookQuery);
  const [diet, setDiet] = useState<string[]>([]);
  const [results, setResults] = useState<CookResults | null>(null);
  const [availableDietTags, setAvailableDietTags] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const pageRequest = useRef<AbortController | null>(null);
  const relatedRequest = useRef<AbortController | null>(null);
  const [loadingRelated, setLoadingRelated] = useState(false);
  const [relatedError, setRelatedError] = useState<"changed" | "retry" | null>(null);
  const [focusRelatedId, setFocusRelatedId] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageError, setPageError] = useState<"changed" | "retry" | null>(null);
  const [focusSwapId, setFocusSwapId] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const dietFilters = useRef<HTMLFieldSetElement>(null);
  const term = query.trim();

  useEffect(() => {
    setLoadingMore(false);
    setLoadingRelated(false);
    setRelatedError(null);
    setFocusRelatedId(null);
    setPageError(null);
    setFocusSwapId(null);
    if (term.length < 2) {
      setResults(null);
      setLoading(false);
      setError(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    setResults(null);
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: term, view: "cook", directPages: "1", relatedPages: "1" });
        if (diet.length) params.set("diet", diet.join(","));
        const response = await fetch(`/api/substitutions?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Substitution search failed");
        const data: CookResults = await response.json();
        if (!controller.signal.aborted) {
          setResults(data);
          setAvailableDietTags(data.supportedDietTags);
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      pageRequest.current?.abort();
      pageRequest.current = null;
      relatedRequest.current?.abort();
      relatedRequest.current = null;
    };
  }, [term, diet, retry]);

  const directRecovery = useRef<HTMLButtonElement>(null);
  const relatedRecovery = useRef<HTMLButtonElement>(null);
  const recoveryFocus = useRef<{ lane: "direct" | "related"; trigger: HTMLButtonElement } | null>(null);

  useLayoutEffect(() => {
    const pending = recoveryFocus.current;
    if (!pending) return;
    const target = pending.lane === "direct" ? directRecovery.current : relatedRecovery.current;
    if (!target) return;
    recoveryFocus.current = null;
    // The stale button may have been removed by this render. Don't override
    // a choice the user made while waiting for the request.
    if ((document.activeElement === document.body || document.activeElement === pending.trigger)
      && target.closest("details")?.open) target.focus();
  }, [pageError, relatedError]);

  function refreshSwaps(keyboardActivated: boolean) {
    if (keyboardActivated) search.current?.focus();
    setRetry((count) => count + 1);
  }

  async function loadMoreDirect(trigger: HTMLButtonElement) {
    const cursor = results?.directPage?.nextCursor;
    if (!cursor || pageRequest.current) return;
    const controller = new AbortController();
    pageRequest.current = controller;
    setLoadingMore(true);
    setPageError(null);
    setFocusSwapId(null);
    try {
      const params = new URLSearchParams({ q: term, view: "cook", directPages: "1", directCursor: cursor });
      if (diet.length) params.set("diet", diet.join(","));
      const response = await fetch(`/api/substitutions?${params}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status === 409) {
        if (document.activeElement === trigger) recoveryFocus.current = { lane: "direct", trigger };
        setPageError("changed");
        return;
      }
      if (!response.ok) throw new Error("Could not load more direct swaps");
      const data: NextDirect = await response.json();
      if (controller.signal.aborted) return;
      setResults((previous) => previous?.directPage?.nextCursor === cursor
        ? { ...previous, direct: [...previous.direct, ...data.direct], directPage: data.directPage }
        : previous);
      // Keep a focus choice made while pagination was loading.
      if (document.activeElement === trigger && trigger.closest("details")?.open) {
        setFocusSwapId(data.direct[0]?.id ?? null);
      }
    } catch {
      if (!controller.signal.aborted) setPageError("retry");
    } finally {
      if (pageRequest.current === controller) {
        pageRequest.current = null;
        setLoadingMore(false);
      }
    }
  }

  async function loadMoreRelated(trigger: HTMLButtonElement) {
    const cursor = results?.relatedPage?.nextCursor;
    if (!cursor || relatedRequest.current) return;
    const controller = new AbortController();
    relatedRequest.current = controller;
    setLoadingRelated(true);
    setRelatedError(null);
    setFocusRelatedId(null);
    try {
      const params = new URLSearchParams({ q: term, view: "cook", relatedPages: "1", relatedCursor: cursor });
      if (diet.length) params.set("diet", diet.join(","));
      const response = await fetch(`/api/substitutions?${params}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status === 409) {
        if (document.activeElement === trigger) recoveryFocus.current = { lane: "related", trigger };
        setRelatedError("changed");
        return;
      }
      if (!response.ok) throw new Error("Could not load more related matches");
      const data: NextRelated = await response.json();
      if (controller.signal.aborted) return;
      setResults((previous) => previous?.relatedPage?.nextCursor === cursor
        ? { ...previous, related: [...previous.related, ...data.related], relatedPage: data.relatedPage }
        : previous);
      // Keep a focus choice made while pagination was loading.
      if (document.activeElement === trigger && trigger.closest("details")?.open) {
        setFocusRelatedId(data.related[0]?.id ?? null);
      }
    } catch {
      if (!controller.signal.aborted) setRelatedError("retry");
    } finally {
      if (relatedRequest.current === controller) {
        relatedRequest.current = null;
        setLoadingRelated(false);
      }
    }
  }

  function run(value: string) {
    setQuery(value);
    search.current?.focus();
  }

  const firstDirect = results?.direct.slice(0, 5) ?? [];
  const moreDirect = results?.direct.slice(5) ?? [];
  const noResults = results && !results.direct.length && !results.related.length;
  const normalizedTerm = term.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  const preservingSaltSearch = normalizedTerm === "pickling salt" || normalizedTerm === "canning salt";
  const clearJelSearch = /^(?:(?:regular|instant|cook[- ]type) )?clear ?jel(?: for canning)?$/.test(normalizedTerm);
  const grid = "mt-3 grid min-w-0 gap-3 sm:grid-cols-2";
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-purple-50">
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
        <header>
          <h1 className="text-3xl font-bold tracking-tight text-purple-950 sm:text-4xl">Ingredient substitutions</h1>
          <p className="mt-2 text-slate-700">What are you out of? Search for that ingredient to find a swap.</p>
        </header>
        <section aria-label="Find a swap" className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <label htmlFor="swap-search" className="block font-semibold text-slate-900">Ingredient to replace</label>
          <div className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-400 px-3 focus-within:outline focus-within:outline-2 focus-within:outline-purple-700">
            <Search className="h-5 w-5 shrink-0 text-slate-500" aria-hidden />
            <input id="swap-search" ref={search} type="search" enterKeyHint="search" autoComplete="off" maxLength={80} value={query}
              placeholder="e.g. buttermilk" className="min-w-0 flex-1 bg-transparent py-3 text-base text-slate-900 outline-none"
              onChange={(e) => setQuery(e.target.value)} />
            {query && <button type="button" aria-label="Clear search" className={quiet} onClick={() => run("")}>
              <X className="h-5 w-5" aria-hidden />
            </button>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-slate-700">Try:</span>
            {STARTERS.map((item) => <button type="button" key={item} className={pill} onClick={() => run(item)}>{item}</button>)}
          </div>
          {validCookLinkTerm(term) && <CopyCookLink key={term} term={term} filtered={diet.length > 0} />}
          {availableDietTags.length > 0 && (
            <fieldset ref={dietFilters} className="space-y-2 rounded-lg border border-slate-200 p-3">
              <legend className="px-1 text-sm font-semibold">Filter by dietary tags</legend>
              <div className="flex flex-wrap gap-3">
                {availableDietTags.map((tag) => <label key={tag} className="flex min-h-10 items-center gap-2 text-sm">
                  <input type="checkbox" checked={diet.includes(tag)} onChange={(event) => setDiet((prev) =>
                    event.target.checked ? [...prev, tag] : prev.filter((item) => item !== tag))} />
                  {DIET_NAMES[tag] ?? tag}
                </label>)}
              </div>
              {diet.length > 0 && <button type="button" className={quiet} onClick={(event) => {
              // Clearing removes this button, so keep keyboard focus in the filter group.
              if (event.detail === 0) dietFilters.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
              setDiet([]);
            }}>Clear dietary filters</button>}
              <p className="text-sm text-slate-600">Dietary tags cover only a small part of the catalog. They aren’t allergy screening. Check product labels; an unlisted warning does not mean allergen-free.</p>
            </fieldset>
          )}
        </section>
        <div aria-live="polite" role="status" className="text-sm text-slate-700">
          {loading ? "Looking for swaps…" : results ?
            `${results.direct.length} direct ${results.direct.length === 1 ? "swap" : "swaps"}${results.directPage?.nextCursor || results.directPage?.limited ? " loaded" : ""}, ${results.related.length} related${results.relatedPage?.nextCursor || results.relatedPage?.limited ? " loaded" : ""}` :
            term.length === 1 ? "Enter at least two characters." : ""}
        </div>
        {error && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-slate-900">
          Couldn’t load swaps. <button type="button" className={quiet} onClick={(event) => {
            // Retry removes this button. Keep keyboard focus in the search flow.
            if (event.detail === 0) search.current?.focus();
            setRetry((count) => count + 1);
          }}>Try again</button>
        </div>}
        {results?.suggestion && <p>Did you mean <button type="button" className={pill} onClick={() => run(results.suggestion!)}>{results.suggestion}</button>?</p>}
        {preservingSaltSearch && (
          <aside role="note" aria-labelledby="preserving-salt-note" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-slate-900">
            <h2 id="preserving-salt-note" className="font-semibold">Preserving food?</h2>
            <p>For canning, fermenting or curing, use the type and amount of salt in a tested recipe. General swaps below aren’t preservation instructions.</p>
          </aside>
        )}
        {clearJelSearch && (
          <aside role="note" aria-labelledby="clearjel-note" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-slate-900">
            <h2 id="clearjel-note" className="font-semibold">Check the ClearJel type</h2>
            <p>Regular and instant ClearJel are not interchangeable. For home canning, use only the starch and amount specified in a tested canning recipe.</p>
          </aside>
        )}
        {noResults && <p className="rounded-lg border border-slate-200 p-4">
          {diet.length ? "No results carry all the selected tags. Untagged swaps may still exist." : "No swaps found. Try a different ingredient or spelling."}
        </p>}
        {results && !results.direct.length && results.related.length > 0 && (
          <p className="text-slate-700">{diet.length ? "No direct swaps match these tags. See related tagged results below." : "No exact swap is listed for this ingredient. See related results below."}</p>
        )}
        {firstDirect.length > 0 && <section aria-labelledby="direct-swaps">
          <h2 id="direct-swaps" className="text-xl font-semibold text-slate-900">Swaps for {results?.ingredient ?? term}</h2>
          <div className={grid}>{firstDirect.map((swap) => <SwapCard key={swap.id} swap={swap} />)}</div>
          {moreDirect.length > 0 && <details className="mt-3">
            <summary className="cursor-pointer py-2 text-sm font-semibold text-purple-800">Show {moreDirect.length} more direct swaps</summary>
            <div className={grid}>{moreDirect.map((swap) => <SwapCard key={swap.id} swap={swap} focus={focusSwapId === swap.id} />)}</div>
            {pageError === "changed" ? <p role="alert" className="mt-3 text-sm text-slate-700">
              These swaps changed while you were browsing. <button type="button" ref={directRecovery} className={quiet} onClick={(event) => refreshSwaps(event.detail === 0)}>Refresh swaps</button>
            </p> : results?.directPage?.nextCursor && <div className="mt-3">
              {pageError === "retry" && <p role="alert" className="text-sm text-slate-700">Couldn’t load more swaps. The ones already shown are still available.</p>}
              <button type="button" className={pill} aria-disabled={loadingMore} onClick={(event) => void loadMoreDirect(event.currentTarget)}>
                {loadingMore ? "Loading more swaps…" : pageError === "retry" ? "Try loading more again" : "Load more direct swaps"}
              </button>
            </div>}
          </details>}
        </section>}
        {results?.directPage?.limited && <p className="mt-3 text-sm text-slate-700">There are more catalog entries than this search can show. Try a more specific ingredient or dietary filters.</p>}
        {results && results.related.length > 0 && <details className="rounded-xl border border-slate-200 bg-white p-4">
          <summary className="cursor-pointer font-semibold text-slate-900">Related and reverse matches ({results.related.length})</summary>
          <p className="mt-2 text-sm text-slate-700">These replace a different ingredient. They aren’t recommendations for replacing {term}.</p>
          <div className={grid}>{results.related.map((swap) => <SwapCard key={swap.id} swap={swap} focus={focusRelatedId === swap.id} />)}</div>
          {relatedError === "changed" ? <p role="alert" className="mt-3 text-sm text-slate-700">
            Related matches changed while you were browsing. <button type="button" ref={relatedRecovery} className={quiet} onClick={(event) => refreshSwaps(event.detail === 0)}>Refresh related matches</button>
          </p> : results.relatedPage?.nextCursor && <div className="mt-3">
            {relatedError === "retry" && <p role="alert" className="text-sm text-slate-700">Couldn’t load more related matches. The ones already shown are still available.</p>}
            <button type="button" className={pill + " min-h-11"} aria-disabled={loadingRelated} onClick={(event) => void loadMoreRelated(event.currentTarget)}>
              {loadingRelated ? "Loading related matches…" : relatedError === "retry" ? "Try loading related matches again" : "Load more related matches"}
            </button>
          </div>}
          {results.relatedPage?.limited && <p className="mt-3 text-sm text-slate-700">More related matches exist. Try a more specific ingredient to narrow this list.</p>}
        </details>}
      </div>
    </div>
  );
}
