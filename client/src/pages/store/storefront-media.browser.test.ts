/**
 * Render privacy for a storefront, in real Chromium: the real `StoreViewerContent` (StoreHeader, the theme variables) bundled with
 * esbuild and rendered by React, with every request recorded. A stored logo or banner that is not a ChefSire upload, and a stored
 * theme "colour" carrying a `url()` (saved before #1807 checked colours), must make NO request; the store icon, the gradient and the
 * preset colour show instead. An uploaded logo and an R2 banner must load.
 */
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const ORIGIN = "https://chefsire.test";
const R2 = "https://media.chefsire.example";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const EVIL_COLOUR = "transparent), url(https://colour-tracker.evil.example/p.png), linear-gradient(transparent";

test("a storefront's refused logo, banner and url() colour make no request; uploads and R2 load", async () => {
  const esbuild = await import("esbuild");
  const store = (id: string, customization: Record<string, unknown>) => ({ id, handle: id, name: id, bio: "", theme: "modern", published: true, layout: { version: 2, customization } });
  const entry = `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import StoreViewerContent from "@/pages/store/StoreViewerContent";
    const h = React.createElement;
    const box = (id, store) => h("div", { key: id, "data-case": id }, h(StoreViewerContent, { store, products: [], previewMode: true }));
    createRoot(document.getElementById("root")).render(h("div", null, [
      box("outside", ${JSON.stringify(store("outside", { logo: "https://logo-tracker.evil.example/l.png", bannerImage: "https://banner-tracker.evil.example/b.png" }))}),
      box("colour", ${JSON.stringify(store("colour", { tokens: { primary: EVIL_COLOUR, secondary: EVIL_COLOUR, accent: EVIL_COLOUR, surface: EVIL_COLOUR, text: EVIL_COLOUR } }))}),
      box("legacy-colour", ${JSON.stringify(store("legacy-colour", { colors: { primary: EVIL_COLOUR, secondary: EVIL_COLOUR, accent: EVIL_COLOUR } }))}),
      box("first-party", ${JSON.stringify(store("first-party", { logo: "/uploads/stores/logo.png", bannerImage: `${R2}/stores/banner.png`, tokens: { primary: "#123456" } }))}),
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
      if (/fonts\.(googleapis|gstatic)\.com/.test(url)) return route.fulfill({ contentType: "text/css", body: "" });
      return route.fulfill({ contentType: "image/png", body: PNG });
    });
    await page.goto(`${ORIGIN}/`);
    await page.waitForSelector(`[data-case="first-party"] img[src="${R2}/stores/banner.png"]`, { timeout: 10_000 });
    await page.waitForTimeout(800);

    for (const url of [`${R2}/stores/banner.png`, `${ORIGIN}/uploads/stores/logo.png`]) {
      assert.equal(requested.some((r) => r === url), true, `must load: ${url}\n${requested.join("\n")}`);
    }
    assert.deepEqual(requested.filter((url) => /evil\.example/.test(url)), [], "a refused address makes no request");
    // The refused store looks like a store with no logo or banner: no <img> for either, the gradient and the store icon instead.
    assert.equal(await page.locator(`[data-case="outside"] img`).count(), 0);
    const outsideBanner = await page.evaluate(() => {
      const banner = document.querySelector('[data-case="outside"] .relative.h-48') as HTMLElement | null;
      return banner ? { background: getComputedStyle(banner).backgroundImage, icon: banner.querySelectorAll("svg").length } : null;
    });
    assert.match(outsideBanner?.background ?? "", /^linear-gradient\(/, "a refused banner shows the gradient, as for a store with none");
    assert.equal((outsideBanner?.icon ?? 0) > 0, true, "and the store icon");
    const html = await page.content();
    assert.equal(html.includes("evil.example"), false, "no refused address or url() colour reaches the page at all");
    // The url() colour fell back to the preset's colour, so the gradient is a real gradient.
    const gradient = await page.evaluate(() => {
      const banner = document.querySelector('[data-case="colour"] .relative.h-48') as HTMLElement | null;
      return banner ? getComputedStyle(banner).backgroundImage : "";
    });
    assert.match(gradient, /^linear-gradient\(/);
  } finally {
    await browser.close();
  }
});
