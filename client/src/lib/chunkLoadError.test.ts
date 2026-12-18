import test from "node:test";
import assert from "node:assert/strict";
import { CHUNK_RELOAD_GUARD_CLEAR_MS, isChunkLoadError, reloadForChunkError, scheduleChunkReloadGuardClear } from "./chunkLoadError";

// A tab opened before a deploy asks for the old build's chunk names; the import fails and the app reloads once to pick
// up the new build (client/src/main.tsx, ErrorBoundary). Each browser words the failure differently. These are the
// three messages Vite's own documentation and issue tracker give for a failed dynamic import. Firefox's was missing
// until 2026-12-18, so a Firefox tab got the error screen instead of the reload.
const URL = "https://chefsire.com/assets/RecipesPage-OLDHASH.js";

test("a failed dynamic import is recognised in Chromium, Firefox and Safari wording", () => {
  for (const message of [
    `Failed to fetch dynamically imported module: ${URL}`, // Chromium
    `error loading dynamically imported module: ${URL}`, // Firefox
    "Importing a module script failed.", // Safari
  ]) {
    assert.equal(isChunkLoadError(new TypeError(message)), true, message);
    assert.equal(isChunkLoadError(message), true, `${message} (as a string reason)`);
  }
});

test("Vite's own CSS preload failure is recognised (latent: the 2026-12-18 build has one stylesheet, loaded by the shell)", () => {
  // From the preload helper in the built main-*.js: new Error(`Unable to preload CSS for ${href}`).
  assert.equal(isChunkLoadError(new Error("Unable to preload CSS for /assets/RecipesPage-OLDHASH.css")), true);
});

test("webpack-style chunk errors are still recognised", () => {
  assert.equal(isChunkLoadError(new Error("Loading chunk 42 failed.")), true);
  assert.equal(isChunkLoadError(Object.assign(new Error("x"), { message: "ChunkLoadError: x" })), true);
});

test("ordinary errors are not mistaken for a chunk failure (no reload for them)", () => {
  for (const value of [
    new TypeError("Failed to fetch"),
    new Error("Cannot read properties of undefined (reading 'map')"),
    new Error("error loading recipes"),
    null,
    undefined,
    42,
  ]) {
    assert.equal(isChunkLoadError(value), false, String(value));
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// The reload guard. A fake tab: sessionStorage survives a reload (as in a browser), timers are driven by hand, and
// location.replace counts reloads. Each "page" runs main.tsx's contract: at load, schedule the guard clear.
// ---------------------------------------------------------------------------------------------------------------------

function fakeTab({ storageThrows = false } = {}) {
  const store = new Map<string, string>();
  let timers: Array<{ at: number; fn: () => void }> = [];
  let now = 0;
  const tab = {
    reloads: 0,
    sessionStorage: {
      getItem: (k: string) => { if (storageThrows) throw new Error("SecurityError"); return store.get(k) ?? null; },
      setItem: (k: string, v: string) => { if (storageThrows) throw new Error("SecurityError"); store.set(k, v); },
      removeItem: (k: string) => { if (storageThrows) throw new Error("SecurityError"); store.delete(k); },
    },
    location: { href: "https://chefsire.com/recipes", replace: () => { tab.reloads += 1; timers = []; } },
    setTimeout: (fn: () => void, ms: number) => { timers.push({ at: now + ms, fn }); return timers.length; },
    /** A page load: main.tsx's `load` listener. */
    load: () => scheduleChunkReloadGuardClear(),
    advance: (ms: number) => {
      now += ms;
      for (const t of timers.filter((t) => t.at <= now)) { timers = timers.filter((x) => x !== t); t.fn(); }
    },
  };
  (globalThis as any).window = tab;
  return tab;
}

test.afterEach(() => { delete (globalThis as any).window; });

test("a genuinely broken chunk reloads once, then shows the error instead of reloading forever", () => {
  const tab = fakeTab();
  tab.load();
  tab.advance(60_000);
  assert.equal(reloadForChunkError(), true, "the first failure reloads");
  // After the reload the same chunk fails again a moment after `load`, as it does on a broken deploy or offline.
  for (let page = 0; page < 5; page++) {
    tab.load();
    tab.advance(2_000);
    assert.equal(reloadForChunkError(), false, `failure ${page + 2} must not reload`);
  }
  assert.equal(tab.reloads, 1);
});

test("a tab left open across two deploys reloads once for each, once the new page has run a while", () => {
  const tab = fakeTab();
  tab.load();
  tab.advance(10 * 60_000);
  assert.equal(reloadForChunkError(), true);
  tab.load();
  tab.advance(CHUNK_RELOAD_GUARD_CLEAR_MS + 1);
  tab.advance(60 * 60_000);
  assert.equal(reloadForChunkError(), true, "a later deploy is a new stale-build failure");
  assert.equal(tab.reloads, 2);
});

test("without usable session storage it never reloads (it could not remember having tried)", () => {
  const tab = fakeTab({ storageThrows: true });
  tab.load();
  tab.advance(CHUNK_RELOAD_GUARD_CLEAR_MS + 1);
  assert.equal(reloadForChunkError(), false);
  assert.equal(tab.reloads, 0);
});
