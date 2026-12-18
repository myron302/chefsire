const CHUNK_LOAD_ERROR_PATTERNS = [
  "Failed to fetch dynamically imported module", // Chromium
  "error loading dynamically imported module", // Firefox
  "Importing a module script failed", // Safari
  "Unable to preload CSS for", // Vite's preload helper, any browser: a lazy route's stylesheet is gone
  "Loading chunk",
  "ChunkLoadError",
];

const CHUNK_RELOAD_GUARD_KEY = "chefsire:chunk-reload-attempted";

/**
 * How long a page must run, after `load`, before another chunk failure may reload it again. A tab left open across a
 * deploy fails the next time it loads a lazy route (often minutes later), reloads once onto the new build, and the
 * guard is cleared once the new page has proved itself. A chunk that is genuinely broken (a bad deploy, offline, an
 * extension blocking /assets/) fails again within seconds of the reload, finds the guard still set, and shows the
 * error screen instead of reloading forever.
 */
export const CHUNK_RELOAD_GUARD_CLEAR_MS = 30_000;

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return CHUNK_LOAD_ERROR_PATTERNS.some((pattern) => message.includes(pattern));
}

/**
 * Reload once onto the current build. Returns true when a reload was started, and false when one was already tried
 * in this tab recently (or the guard cannot be stored): the caller then handles the error as an ordinary one.
 */
export function reloadForChunkError(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  try {
    if (window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) === "1") {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, "1");
  } catch {
    // Without somewhere to remember the attempt, a reload could repeat forever. Show the error instead.
    return false;
  }

  const url = new URL(window.location.href);
  url.searchParams.set("v", Date.now().toString());
  window.location.replace(url.toString());
  return true;
}

export function clearChunkReloadGuard(): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.sessionStorage.removeItem(CHUNK_RELOAD_GUARD_KEY);
  } catch {}
}

/** Clear the guard once the page has run for CHUNK_RELOAD_GUARD_CLEAR_MS after `load` (see that constant). */
export function scheduleChunkReloadGuardClear(): void {
  if (typeof window === "undefined") {
    return;
  }
  window.setTimeout(clearChunkReloadGuard, CHUNK_RELOAD_GUARD_CLEAR_MS);
}
