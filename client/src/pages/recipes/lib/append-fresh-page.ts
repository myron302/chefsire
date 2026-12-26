/**
 * The recipe list's de-duplication, kept in one place so it can be proved without a browser.
 *
 * `loadMore` runs from an observer built in an earlier render. The list on screen it de-duplicates against must be the list as it is
 * NOW, not as of the last commit: two pages answered before React commits (GPT's review of #1970, 2026-12-26) would otherwise both be
 * "fresh" against the same old list, and the second would be appended again as duplicate cards, and keep the list asking. So the ref is
 * the authority: it is updated here, at once, and the component renders from it.
 */
export type HasId = { id: unknown };

/** One card per id: a page that repeats an id (a random provider page can) must not show the same recipe twice. */
export function uniqueById<T extends HasId>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((item) => {
    const key = String(item.id);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Appends the page's recipes not already shown to `shown.current`, at once, and returns them (empty: the page brought nothing new). */
export function appendFreshPage<T extends HasId>(shown: { current: T[] }, page: T[]): T[] {
  const seen = new Set(shown.current.map((item) => String(item.id)));
  const fresh = uniqueById(page).filter((item) => !seen.has(String(item.id)));
  if (fresh.length) shown.current = [...shown.current, ...fresh];
  return fresh;
}
