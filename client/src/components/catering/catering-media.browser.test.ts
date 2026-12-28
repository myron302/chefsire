/**
 * Render privacy for catering pictures, in real Chromium: the real public `PackageGallery` (package covers) and `PortfolioGallery`
 * (portfolio photos and its full-screen viewer), bundled with esbuild and rendered by React, with every request recorded. A refused
 * address must make NO request: a cover shows "No cover image", a portfolio photo the placeholder. Uploads and R2 must load.
 */
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const ORIGIN = "https://chefsire.test";
const R2 = "https://media.chefsire.example";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

test("catering covers and portfolio photos with a refused address make no request; uploads and R2 load", async () => {
  const esbuild = await import("esbuild");
  const pkg = (id: string, coverImage: string | null) => ({ id, providerId: "p", displayOrder: 0, title: id, description: "d", category: "buffet", coverImage, galleryImages: [], pricingModel: "per_person", startingPrice: 10, currency: "USD", minimumGuests: 10, maximumGuests: null, dietaryAccommodations: [], cuisines: [], includedServices: [], optionalAddOns: [], active: true, featured: false });
  const photo = (id: string, image: string) => ({ id, providerId: "p", image, title: id, description: null, category: "plated", sortOrder: 0, createdAt: "2026-12-20T00:00:00Z" });
  const entry = `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { PackageGallery } from "@/components/catering/PackageGallery";
    import { PortfolioGallery } from "@/components/catering/PortfolioGallery";
    const h = React.createElement;
    createRoot(document.getElementById("root")).render(h("div", null, [
      h("div", { key: "packages", "data-case": "packages" }, h(PackageGallery, { requestQuote: () => {}, packages: ${JSON.stringify([pkg("cover-outside", "https://cover-tracker.evil.example/c.jpg"), pkg("cover-r2", `${R2}/catering/c.png`)])} })),
      h("div", { key: "portfolio", "data-case": "portfolio" }, h(PortfolioGallery, { items: ${JSON.stringify([photo("photo-outside", "https://photo-tracker.evil.example/p.jpg"), photo("photo-upload", "/uploads/portfolio/p.png")])} })),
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
    await page.waitForSelector(`img[src="${R2}/catering/c.png"]`, { timeout: 10_000 });
    // Open the outside photo in the full-screen viewer too: it renders the same stored field again.
    await page.click('[aria-label="Open photo-outside"]');
    await page.waitForSelector('[role="dialog"]');
    await page.waitForTimeout(800);

    for (const url of [`${R2}/catering/c.png`, `${ORIGIN}/uploads/portfolio/p.png`]) {
      assert.equal(requested.some((r) => r === url), true, `must load: ${url}\n${requested.join("\n")}`);
    }
    assert.deepEqual(requested.filter((url) => /evil\.example/.test(url)), [], "a refused address makes no request");
    assert.equal(await page.locator('[aria-label="No cover image for cover-outside"]').count(), 1, "a refused cover reads as no cover");
    assert.equal(await page.getAttribute('[aria-label="Open photo-outside"] img', "src"), "/placeholder.svg");
    assert.equal(await page.getAttribute('[role="dialog"] figure img', "src"), "/placeholder.svg");
  } finally {
    await browser.close();
  }
});
