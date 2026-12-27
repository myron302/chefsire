import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { build } from "esbuild";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/*
 * The three Google Maps loaders when /api/google/maps-script refuses (#1991, GPT's fail-closed decision, 2026-12-27 07:38 UTC).
 *
 * maps-script serves only a separate browser key and answers 503 maps_unavailable without one. Each loader must then:
 *   - add no Google Maps script (no request to Google with any key);
 *   - show, where it shows anything, the plain sentence "The map is not available right now." and nothing naming a key or a setting;
 *   - not crash the page.
 * And the wedding map must take its key from maps-script only: until 2026-12-27 it preferred `window.GMAPS_KEY` and a build-time
 * VITE_GOOGLE_MAPS_API_KEY, and .env.example told builders to put the SERVER key in the latter.
 *
 *   M1 BiteMap's map, refused: the sentence, no script;
 *   M2 the wedding map, refused, with window.GMAPS_KEY set: the sentence, no script, and the window key never used;
 *   M3 the shared hook (create post, clubs, wedding planning), refused: nothing rendered breaks, no script;
 *   M4 the control: with a browser key served, BiteMap adds exactly one script carrying that key.
 */
const UNAVAILABLE = "The map is not available right now.";
const BROWSER_KEY = "AIzaBrwM4cN8qR2tV6yX0zA3dG7jK1mP5sU9wC";
const WINDOW_KEY = "AIzaWinQ7xZ9pLm3vT8wK2rB5nY4hJ6dF1sA0gE";

async function withPage(
  maps: { status: number; body: string },
  run: (ctx: { mod: any; dom: JSDOM; root: ReturnType<typeof createRoot>; requests: string[] }) => Promise<void>,
) {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const cache = join(repo, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const temp = mkdtempSync(join(cache, "maps-unavailable-"));
  const dom = new JSDOM('<div id="root"></div>', { url: "https://chefsire.test/bitemap" });
  const requests: string[] = [];
  const globals: Record<string, unknown> = {
    window: dom.window, document: dom.window.document, location: dom.window.location, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (url: string) => {
      requests.push(String(url));
      if (String(url) === "/api/google/maps-script") {
        return new Response(maps.body, { status: maps.status, headers: { "content-type": maps.status === 200 ? "text/plain" : "application/json" } });
      }
      return Response.json({ error: "not found" }, { status: 404 });
    },
  };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const root = createRoot(dom.window.document.querySelector("#root")!);
  try {
    // Bundled fresh for each case: each loader keeps a module-level load promise.
    await build({
      stdin: {
        contents: `export { default as BiteMapView } from "./client/src/pages/bitemap/components/MapView";
                   export { default as WeddingMapView } from "./client/src/pages/services/wedding-map/MapView";
                   export { useGoogleMaps } from "./client/src/hooks/useGoogleMaps";`,
        resolveDir: repo, loader: "ts",
      },
      outfile: join(temp, "maps.mjs"), absWorkingDir: repo, bundle: true, platform: "node", format: "esm", packages: "external", jsx: "automatic",
      // The wedding map reads import.meta.env; give it the value a build with VITE_GOOGLE_MAPS_API_KEY set would bake in.
      define: { "import.meta.env": JSON.stringify({ VITE_GOOGLE_MAPS_API_KEY: WINDOW_KEY }) },
      logLevel: "silent",
    });
    const mod = await import(pathToFileURL(join(temp, "maps.mjs")).href + `?case=${Math.random()}`);
    await run({ mod, dom, root, requests });
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as any)[key];
    }
    rmSync(temp, { recursive: true, force: true });
    dom.window.close();
  }
}

const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const mapsScripts = (dom: JSDOM) => [...dom.window.document.querySelectorAll("script")].map((s) => s.src).filter((src) => src.includes("maps.googleapis.com"));
const REFUSED = { status: 503, body: JSON.stringify({ error: "maps_unavailable", message: UNAVAILABLE }) };

function assertPlain(text: string, label: string) {
  assert.ok(text.includes(UNAVAILABLE), `${label}: the page does not say the map is unavailable: ${JSON.stringify(text)}`);
  assert.doesNotMatch(text, /GMAPS_KEY|VITE_|GOOGLE_MAPS|maps-script|API key|\.env/i, `${label}: the page names a key or a setting: ${JSON.stringify(text)}`);
}

test("M1 BiteMap's map, refused: says it is unavailable and asks Google for nothing", { timeout: 60_000 }, async () => {
  await withPage(REFUSED, async ({ mod, dom, root, requests }) => {
    await act(async () => root.render(React.createElement(mod.BiteMapView, { center: { lat: 41.7, lng: -72.7 }, markers: [] })));
    await settle();
    assert.ok(requests.includes("/api/google/maps-script"), `maps-script was not asked: ${requests}`);
    assert.deepEqual(mapsScripts(dom), []);
    assertPlain(dom.window.document.body.textContent ?? "", "BiteMap");
  });
});

test("M2 the wedding map, refused, ignores window.GMAPS_KEY and a build-time key, and says it is unavailable", { timeout: 60_000 }, async () => {
  await withPage(REFUSED, async ({ mod, dom, root, requests }) => {
    (dom.window as any).GMAPS_KEY = WINDOW_KEY;
    await act(async () => root.render(React.createElement(mod.WeddingMapView, { center: { lat: 41.7, lng: -72.7 }, markers: [] })));
    await settle();
    assert.ok(requests.includes("/api/google/maps-script"), `maps-script was not asked: ${requests}`);
    assert.deepEqual(mapsScripts(dom), [], "a Maps script was added, so some other key was used");
    assertPlain(dom.window.document.body.textContent ?? "", "wedding map");
    assert.ok(!dom.window.document.documentElement.outerHTML.includes(WINDOW_KEY), "the window/build-time key reached the page");
  });
});

test("M3 the shared hook, refused: the page that uses it still renders, and no script is added", { timeout: 60_000 }, async () => {
  await withPage(REFUSED, async ({ mod, dom, root }) => {
    function Probe() {
      const loaded = mod.useGoogleMaps();
      return React.createElement("p", null, loaded ? "loaded" : "plain address field");
    }
    await act(async () => root.render(React.createElement(Probe)));
    await settle();
    assert.equal(dom.window.document.body.textContent, "plain address field");
    assert.deepEqual(mapsScripts(dom), []);
  });
});

test("M4 control: with a browser key served, BiteMap adds one Maps script carrying exactly that key", { timeout: 60_000 }, async () => {
  await withPage({ status: 200, body: BROWSER_KEY }, async ({ mod, dom, root }) => {
    await act(async () => root.render(React.createElement(mod.BiteMapView, { center: { lat: 41.7, lng: -72.7 }, markers: [] })));
    await settle();
    const scripts = mapsScripts(dom);
    assert.equal(scripts.length, 1, `scripts: ${scripts}`);
    assert.equal(new URL(scripts[0]).searchParams.get("key"), BROWSER_KEY);
  });
});
