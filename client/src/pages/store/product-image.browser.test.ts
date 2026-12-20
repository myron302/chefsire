/**
 * Render privacy for stored product pictures and club covers, in real Chromium: the real Marketplace grid card and list item and the
 * storefront `ProductCard`, plus `PolicyImg` with the `product` field (product page main image and gallery, checkout summary, the
 * seller's product list, edit form, drop notice and drops tab) and the `clubCover` field (the club page header), bundled with esbuild
 * and rendered by React, with every request recorded. A refused address must make NO request and show the placeholder or the
 * component's own fallback; uploads and R2 must still load.
 */
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const ORIGIN = "https://chefsire.test";
const R2 = "https://media.chefsire.example";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
// The seed's sample products name this host, but under a key that is not a `products` column: no writer can put it in a product row.
const UNSPLASH = "https://images.unsplash.com/photo-1621996346565-e3dbc353d2e5?w=400&h=400&fit=crop&auto=format";

test("product pictures and club covers with a refused address make no request and show the fallback; uploads and R2 load", async () => {
  const esbuild = await import("esbuild");
  const product = (id: string, images: string[]) => ({ id: 1, name: id, description: "", price: 5, images, rating: 0, reviewCount: 0, sellerName: "s", location: "" });
  const entry = `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { MarketplaceProductCard } from "@/pages/store/components/MarketplaceProductCard";
    import { MarketplaceProductListItem } from "@/pages/store/components/MarketplaceProductListItem";
    import { ProductCard } from "@/components/store/ProductCard";
    import { PolicyImg } from "@/components/ui/policy-img";
    const h = React.createElement;
    const box = (id, child) => h("div", { key: id, "data-case": id }, child);
    const noop = () => {};
    const grid = (p) => h(MarketplaceProductCard, { product: p, onSelect: noop, onFavorite: noop });
    const list = (p) => h(MarketplaceProductListItem, { product: p, onSelect: noop, onFavorite: noop });
    const store = (id, images) => h(ProductCard, { product: { id, name: id, price: 5, images }, showActions: false });
    const icon = h("span", { className: "fallback-icon" }, "icon");
    createRoot(document.getElementById("root")).render(h("div", null, [
      box("grid-outside", grid(${JSON.stringify(product("grid-outside", ["https://grid-tracker.evil.example/g.jpg"]))})),
      box("grid-unsplash", grid(${JSON.stringify(product("grid-unsplash", [UNSPLASH]))})),
      box("grid-r2", grid(${JSON.stringify(product("grid-r2", [`${R2}/products/g.png`]))})),
      box("list-outside", list(${JSON.stringify(product("list-outside", ["https://list-tracker.evil.example/l.jpg"]))})),
      box("list-upload", list(${JSON.stringify(product("list-upload", ["/uploads/products/l.png"]))})),
      box("store-outside", store("store-outside", ["https://store-tracker.evil.example/s.jpg"])),
      box("store-r2", store("store-r2", ["${R2}/products/s.png"])),
      box("gallery-outside", h(PolicyImg, { field: "product", src: "https://gallery-tracker.evil.example/x.jpg", fallbackSrc: "/placeholder-product.svg" })),
      box("checkout-outside", h(PolicyImg, { field: "product", src: "https://checkout-tracker.evil.example/c.jpg", fallback: icon })),
      box("club-outside", h(PolicyImg, { field: "clubCover", src: "https://club-tracker.evil.example/cover.jpg", fallback: h("div", { className: "cover-fallback" }) })),
      box("club-product-shape", h(PolicyImg, { field: "clubCover", src: ${JSON.stringify(UNSPLASH)}, fallback: h("div", { className: "cover-fallback" }) })),
      box("club-upload", h(PolicyImg, { field: "clubCover", src: "/uploads/clubs/cover.png", fallback: h("div", { className: "cover-fallback" }) })),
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
    await page.waitForSelector(`[data-case="store-r2"] img[src="${R2}/products/s.png"]`, { timeout: 10_000 });
    await page.waitForTimeout(800);

    for (const url of [`${R2}/products/g.png`, `${ORIGIN}/uploads/products/l.png`, `${R2}/products/s.png`, `${ORIGIN}/uploads/clubs/cover.png`]) {
      assert.equal(requested.some((r) => r === url), true, `must load: ${url}\n${requested.join("\n")}`);
    }
    assert.deepEqual(requested.filter((url) => /evil\.example|unsplash/.test(url)), [], "a refused address makes no request");
    for (const id of ["grid-outside", "grid-unsplash", "list-outside", "gallery-outside"]) {
      assert.equal(await page.getAttribute(`[data-case="${id}"] img`, "src"), "/placeholder-product.svg", id);
    }
    // Fallbacks that are not pictures: the storefront card's cart icon, the checkout's package icon, the club page's grey band.
    assert.equal(await page.locator(`[data-case="store-outside"] img`).count(), 0, "storefront card: no <img> for a refused address");
    assert.equal(await page.locator(`[data-case="store-outside"] svg`).count() > 0, true, "storefront card: shows its cart icon");
    assert.equal(await page.locator(`[data-case="checkout-outside"] img`).count(), 0);
    assert.equal(await page.locator(`[data-case="checkout-outside"] .fallback-icon`).count(), 1);
    for (const id of ["club-outside", "club-product-shape"]) {
      assert.equal(await page.locator(`[data-case="${id}"] img`).count(), 0, id);
      assert.equal(await page.locator(`[data-case="${id}"] .cover-fallback`).count(), 1, id);
    }
  } finally {
    await browser.close();
  }
});
