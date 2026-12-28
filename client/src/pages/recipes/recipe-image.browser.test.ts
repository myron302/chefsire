/**
 * Render privacy for stored recipe pictures, in real Chromium: the real Recipes list `RecipeCard`, the pantry `RecipeMatchCard`, and
 * `PolicyImg` with the `recipe` field (search autocomplete, Cook Together, Duets, Add Meal, the planner thumbnail), bundled with
 * esbuild and rendered by React, with every request recorded. A refused address must make NO request and show the placeholder;
 * uploads, R2, TheMealDB's thumbnail shape and the seed Unsplash shape must still load.
 */
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const ORIGIN = "https://chefsire.test";
const R2 = "https://media.chefsire.example";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const MEALDB = "https://www.themealdb.com/images/media/meals/llcbn01574260722.jpg";
const SEED = "https://images.unsplash.com/photo-1551782450-a2132b4ba21d?w=400&h=600&fit=crop&auto=format";

test("recipe pictures with a refused address make no request and show the placeholder; first-party, TheMealDB and seed shapes load", async () => {
  const esbuild = await import("esbuild");
  const match = (id: string, imageUrl: string) => ({ id, title: id, imageUrl, matchPercent: 50, matchingCount: 1, totalIngredients: 2, matchingIngredients: ["a"], missingIngredients: ["b"] });
  const entry = `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { RecipeCard } from "@/pages/recipes/components/RecipeCard";
    import { RecipeMatchCard } from "@/pages/pantry/RecipeMatchCard";
    import { PolicyImg } from "@/components/ui/policy-img";
    const h = React.createElement;
    const box = (id, child) => h("div", { key: id, "data-case": id }, child);
    const card = (id, image) => h(RecipeCard, { r: { id, title: id, imageUrl: image }, onCardClick: () => {} });
    createRoot(document.getElementById("root")).render(h("div", null, [
      box("card-outside", card("card-outside", "https://card-tracker.evil.example/r.jpg")),
      box("card-mealdb-other-path", card("card-mealdb-other-path", "https://www.themealdb.com/images/ingredients/Lime.png")),
      box("card-mealdb", card("card-mealdb", ${JSON.stringify(MEALDB)})),
      box("card-r2", card("card-r2", "${R2}/recipes/a.png")),
      box("match-outside", h(RecipeMatchCard, { recipe: ${JSON.stringify(match("match-outside", "https://match-tracker.evil.example/m.jpg"))} })),
      box("match-seed", h(RecipeMatchCard, { recipe: ${JSON.stringify(match("match-seed", SEED))} })),
      box("planner-outside", h(PolicyImg, { field: "recipe", src: "https://planner-tracker.evil.example/p.jpg", fallbackSrc: "/placeholder.svg" })),
      box("planner-upload", h(PolicyImg, { field: "recipe", src: "/uploads/recipes/p.png" })),
    ]));
  `;
  const built = await esbuild.build({
    stdin: { contents: entry, resolveDir: path.join(ROOT, "client/src"), loader: "tsx" },
    bundle: true, write: false, format: "iife", jsx: "automatic", platform: "browser",
    alias: { "@": path.join(ROOT, "client/src"), "@shared": path.join(ROOT, "shared") },
    loader: { ".png": "empty", ".jpg": "empty", ".svg": "empty", ".webp": "empty", ".css": "empty" },
    define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent",
  });
  const script = built.outputFiles[0].text;

  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const requested: string[] = [];
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      requested.push(url);
      if (url === `${ORIGIN}/`) return route.fulfill({ contentType: "text/html", body: `<!doctype html><div id="root"></div><script src="/app.js"></script>` });
      if (url === `${ORIGIN}/app.js`) return route.fulfill({ contentType: "text/javascript", body: script });
      if (url === `${ORIGIN}/api/media/sources`) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, r2PublicBaseUrl: R2 }) });
      if (url.startsWith(`${ORIGIN}/api/`)) return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
      return route.fulfill({ contentType: "image/png", body: PNG });
    });
    await page.goto(`${ORIGIN}/`);
    await page.waitForSelector(`[data-case="card-r2"] img[src="${R2}/recipes/a.png"]`, { timeout: 10_000 });
    await page.waitForTimeout(800);

    for (const url of [MEALDB, `${R2}/recipes/a.png`, SEED, `${ORIGIN}/uploads/recipes/p.png`]) {
      assert.equal(requested.some((r) => r === url), true, `must load: ${url}\n${requested.join("\n")}`);
    }
    assert.deepEqual(requested.filter((url) => /evil\.example|\/images\/ingredients\//.test(url)), [], "a refused address makes no request");
    for (const id of ["card-outside", "card-mealdb-other-path", "match-outside", "planner-outside"]) {
      assert.equal(await page.getAttribute(`[data-case="${id}"] img`, "src"), "/placeholder.svg", id);
    }
  } finally {
    await browser.close();
  }
});
