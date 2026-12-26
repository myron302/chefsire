/**
 * "View Original Source" on the recipe modal was a Google search.
 *
 * GPT's signed-out QA (#1536, 2026-12-20 11:36 ET) opened a ChefSire recipe and a TheMealDB recipe on live /recipes: both links
 * labelled "View Original Source" pointed to a Google search for the title. `getSourceUrl` fell back to that search whenever the
 * recipe had no source address, and no reader of a recipe returns one (`server/services/recipes-service.ts` maps none), so every
 * such link was the search. A search is not a source: with no real address there is now no link. Whether to carry real source
 * addresses through the readers (TheMealDB's `strSource`, a local recipe's own) is a separate question of source clearance, and is
 * not decided here. The Ingredients half of the same report is Dot's draft #1879 and is not touched.
 *
 *  O1  `getSourceUrl` returns a recipe's own http(s) source address, and null otherwise: no search, no other scheme;
 *  O2  the real modal in Chromium at 320, 390 and 1280 px, with the built stylesheet: a recipe without a source shows no
 *      "View Original Source" and no link to a search engine; one with a real source links to exactly that address, in a new tab,
 *      with noopener and noreferrer; one whose source is `javascript:` shows no link; and the modal fits the screen.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { getSourceUrl } from "./lib/recipeDisplay";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

test("O1: the source address is the recipe's own web link, or nothing", () => {
  assert.equal(getSourceUrl({ id: "1", title: "Roasted Eggplant", source: "chefsire" } as any), null, "no source: no link, and no search");
  assert.equal(getSourceUrl({ id: "2", title: "Goulash", source: "external" } as any), null);
  assert.equal(getSourceUrl({ id: "3", title: "Goulash", sourceUrl: "https://example.org/goulash" } as any), "https://example.org/goulash");
  assert.equal(getSourceUrl({ id: "4", title: "x", sourceUrl: "javascript:alert(1)" } as any), null);
  assert.equal(getSourceUrl({ id: "5", title: "x", source: "https://example.org/a" } as any), "https://example.org/a");
  assert.equal(getSourceUrl({ id: "6", title: "x", url: "data:text/html,hi" } as any), null);
});

const ASSETS = path.join(ROOT, "dist", "public", "assets");
const CSS = fs.existsSync(ASSETS) ? fs.readdirSync(ASSETS).filter((f) => f.endsWith(".css")).map((f) => fs.readFileSync(path.join(ASSETS, f), "utf8")).join("\n") : "";
if (!CSS) console.log("# dist/public/assets has no stylesheet (run `npm run build` first) -- O2 skipped");
const browserTest = CSS ? test : test.skip;
const ORIGIN = "https://chefsire.test";

const RECIPES = {
  local: { id: "local-1", title: "Roasted Eggplant With Tahini, Pine Nuts, and Lentils", source: "chefsire", instructions: "Roast the eggplant.", image: "/uploads/eggplant.png" },
  sourced: { id: "ext-1", title: "Pork & sauerkraut goulash", source: "external", instructions: "Brown the pork.", sourceUrl: "https://example.org/recipes/goulash?from=test" },
  scripted: { id: "ext-2", title: "Scripted", source: "external", instructions: "Stir.", sourceUrl: "javascript:alert(document.cookie)" },
};

browserTest("O2: the real modal links only to a real source, safely, and fits at 320, 390 and 1280 px", async () => {
  const esbuild = await import("esbuild");
  const built = await esbuild.build({
    stdin: {
      contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
        import { UserContext } from "@/contexts/UserContext";
        import { RecipeModal } from "@/pages/recipes/components/RecipeModal";
        const noop = () => {};
        const value = { user: null, loading: false, login: async () => ({ ok: true }), logout: noop, signup: async () => ({ ok: true }),
          updateUser: noop, refreshUser: async () => {}, sessionStatus: "anonymous", retrySession: noop };
        createRoot(document.getElementById("root")).render(
          React.createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
            React.createElement(UserContext.Provider, { value }, React.createElement(RecipeModal, { r: window.__recipe, isOpen: true, onClose: noop }))));
      `,
      resolveDir: path.join(ROOT, "client/src"), loader: "tsx",
    },
    bundle: true, write: false, format: "iife", jsx: "automatic", platform: "browser",
    alias: { "@": path.join(ROOT, "client/src"), "@shared": path.join(ROOT, "shared") },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" }, logLevel: "silent",
    loader: { ".png": "dataurl", ".svg": "dataurl", ".jpg": "dataurl", ".webp": "dataurl" },
  });
  const script = built.outputFiles[0].text;
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    for (const width of [320, 390, 1280]) {
      for (const [kind, recipe] of Object.entries(RECIPES)) {
        const where = `${kind} recipe at ${width}px`;
        const page = await browser.newPage({ viewport: { width, height: 800 } });
        // A string, not a function: tsx's keepNames would add a `__name(...)` call the page does not have.
        await page.addInitScript(`window.__recipe = ${JSON.stringify(recipe)};`);
        await page.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== ORIGIN) return route.fulfill({ status: 404, body: "" });
          if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
          if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: CSS });
          if (url.pathname.startsWith("/uploads/")) return route.fulfill({ contentType: "image/png", body: PNG });
          if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, reviews: [], items: [] }) });
          return route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>` });
        });
        await page.goto(`${ORIGIN}/recipes`);
        await page.getByText(recipe.instructions).waitFor({ timeout: 15_000 });
        const links = await page.evaluate(`[...document.querySelectorAll("a")].map((a) => ({ text: a.textContent.trim(), href: a.getAttribute("href"), target: a.getAttribute("target"), rel: a.getAttribute("rel") }))`) as { text: string; href: string | null; target: string | null; rel: string | null }[];
        assert.deepEqual(links.filter((l) => /google\.|bing\.|duckduckgo\.|\/search\?/i.test(l.href ?? "")), [], `${where}: a link to a search engine`);
        assert.deepEqual(links.filter((l) => /^\s*javascript:/i.test(l.href ?? "")), [], `${where}: a javascript: link`);
        const original = links.filter((l) => /original source/i.test(l.text));
        if (kind === "sourced") {
          assert.equal(original.length, 1, `${where}: the real source is linked`);
          assert.equal(original[0].href, recipe.sourceUrl, `${where}: to exactly that address`);
          assert.equal(original[0].target, "_blank", `${where}: in a new tab`);
          assert.match(original[0].rel ?? "", /\bnoopener\b/, `${where}: noopener`);
          assert.match(original[0].rel ?? "", /\bnoreferrer\b/, `${where}: noreferrer`);
        } else {
          assert.deepEqual(original, [], `${where}: "View Original Source" with no real source`);
        }
        const fit = await page.evaluate(`(() => {
          const modal = document.querySelector(".max-w-4xl");
          const r = modal.getBoundingClientRect();
          const inner = [...modal.querySelectorAll("*")].map((e) => e.getBoundingClientRect().right);
          return { viewport: window.innerWidth, left: r.left, right: r.right, widest: Math.max(...inner), scroll: modal.scrollWidth, client: modal.clientWidth,
            styled: getComputedStyle(modal).borderTopLeftRadius };
        })()`) as { viewport: number; left: number; right: number; widest: number; scroll: number; client: number; styled: string };
        assert.notEqual(fit.styled, "0px", `${where}: the built stylesheet is applied`);
        assert.ok(fit.left >= 0 && fit.right <= fit.viewport, `${where}: the modal runs off screen (${JSON.stringify(fit)})`);
        assert.ok(fit.scroll <= fit.client + 1 && fit.widest <= fit.right + 1, `${where}: the modal's content overflows sideways (${JSON.stringify(fit)})`);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});
