import test from "node:test";
import assert from "node:assert/strict";
import { isChunkLoadError } from "./chunkLoadError";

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
