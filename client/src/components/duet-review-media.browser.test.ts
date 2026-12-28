/**
 * Render privacy for stored duet media (`recipe_duets.duet_image_url`/`duet_video_url`, RecipeDuets) and review photos
 * (`recipe_review_photos.photo_url`, RecipeReviews), in real Chromium: `PolicyImg`/`PolicyVideo` with the `duet` and `reviewPhoto`
 * fields, exactly as those components call them, bundled with esbuild and rendered by React, with every request recorded. A refused
 * address must make NO request and show the placeholder; uploads and R2 must load. Both fields are first-party only.
 */
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ORIGIN = "https://chefsire.test";
const R2 = "https://media.chefsire.example";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const SEED = "https://images.unsplash.com/photo-1565299624946-b28f40a0ca4b?w=400&h=600&fit=crop&auto=format";

test("duet media and review photos with a refused address make no request and show the placeholder; uploads and R2 load", async () => {
  const esbuild = await import("esbuild");
  const entry = `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { PolicyImg, PolicyVideo } from "@/components/ui/policy-img";
    const h = React.createElement;
    const box = (id, child) => h("div", { key: id, "data-case": id }, child);
    const img = (id, field, src) => box(id, h(PolicyImg, { field, src, fallbackSrc: "/placeholder.svg", alt: id }));
    const vid = (id, field, src) => box(id, h(PolicyVideo, { field, src, fallbackSrc: "/placeholder.svg", controls: true }));
    createRoot(document.getElementById("root")).render(h("div", null, [
      img("duet-image-outside", "duet", "https://duet-tracker.evil.example/d.jpg"),
      vid("duet-video-outside", "duet", "https://duet-tracker.evil.example/d.mp4"),
      img("duet-image-seed-shape", "duet", ${JSON.stringify(SEED)}),
      img("review-outside", "reviewPhoto", "https://review-tracker.evil.example/r.jpg"),
      img("review-seed-shape", "reviewPhoto", ${JSON.stringify(SEED)}),
      img("duet-image-r2", "duet", "${R2}/duets/a.png"),
      vid("duet-video-upload", "duet", "/uploads/duets/clip.mp4"),
      img("review-upload", "reviewPhoto", "/uploads/reviews/review-1.png"),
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
      if (url.endsWith(".mp4")) return route.fulfill({ contentType: "video/mp4", body: Buffer.alloc(0) });
      return route.fulfill({ contentType: "image/png", body: PNG });
    });
    await page.goto(`${ORIGIN}/`);
    await page.waitForSelector(`[data-case="duet-image-r2"] img[src="${R2}/duets/a.png"]`, { timeout: 10_000 });
    await page.waitForTimeout(800);

    for (const url of [`${R2}/duets/a.png`, `${ORIGIN}/uploads/duets/clip.mp4`, `${ORIGIN}/uploads/reviews/review-1.png`]) {
      assert.equal(requested.some((r) => r === url), true, `must load: ${url}\n${requested.join("\n")}`);
    }
    assert.deepEqual(requested.filter((url) => /evil\.example|unsplash/.test(url)), [], "a refused address makes no request");
    for (const id of ["duet-image-outside", "duet-video-outside", "duet-image-seed-shape", "review-outside", "review-seed-shape"]) {
      assert.equal(await page.getAttribute(`[data-case="${id}"] img`, "src"), "/placeholder.svg", id);
      assert.equal(await page.locator(`[data-case="${id}"] video`).count(), 0, id);
    }
  } finally {
    await browser.close();
  }
});
