/**
 * Render privacy for a stored Bite (`stories.image_url`), in real Chromium: the real `BiteMedia` the Bites viewer renders, bundled with
 * esbuild and rendered by React, with every request recorded. A refused picture or video must make NO request and show the
 * placeholder; uploads, R2 and the seed's Unsplash shape must load, and a video keeps its ref and its props.
 */
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const ORIGIN = "https://chefsire.test";
const R2 = "https://media.chefsire.example";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const SEED = "https://images.unsplash.com/photo-1565299624946-b28f40a0ca4b?w=400&h=600&fit=crop&auto=format";

test("a Bite whose stored address is refused makes no request and shows the placeholder; first-party and seed shapes load", async () => {
  const esbuild = await import("esbuild");
  const entry = `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { BiteMedia } from "@/components/bites/BiteMedia";
    const h = React.createElement;
    const box = (id, child) => h("div", { key: id, "data-case": id }, child);
    const bite = (id, type, src) => box(id, h(BiteMedia, { src, type, alt: id, className: "media",
      videoRef: (el) => { if (el) el.dataset.refSeen = "yes"; }, videoProps: { muted: true, playsInline: true, preload: "auto" } }));
    createRoot(document.getElementById("root")).render(h("div", null, [
      bite("image-outside", "image", "https://bite-tracker.evil.example/b.jpg"),
      bite("video-outside", "video", "https://bite-tracker.evil.example/b.mp4"),
      bite("video-other-unsplash", "video", "https://images.unsplash.com/evil/clip.mp4"),
      bite("image-seed", "image", ${JSON.stringify(SEED)}),
      bite("image-r2", "image", "${R2}/bites/a.png"),
      bite("video-upload", "video", "/uploads/bites/clip.mp4"),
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
    await page.waitForSelector(`[data-case="image-r2"] img[src="${R2}/bites/a.png"]`, { timeout: 10_000 });
    await page.waitForTimeout(800);

    for (const url of [SEED, `${R2}/bites/a.png`, `${ORIGIN}/uploads/bites/clip.mp4`]) {
      assert.equal(requested.some((r) => r === url), true, `must load: ${url}\n${requested.join("\n")}`);
    }
    assert.deepEqual(requested.filter((url) => /evil\.example|unsplash\.com\/evil/.test(url)), [], "a refused address makes no request");
    for (const id of ["image-outside", "video-outside", "video-other-unsplash"]) {
      assert.equal(await page.getAttribute(`[data-case="${id}"] img`, "src"), "/placeholder.svg", id);
      assert.equal(await page.locator(`[data-case="${id}"] video`).count(), 0, `${id}: no <video> is created for a refused address`);
    }
    // An allowed video is a real <video> with the viewer's ref and props (the Bites viewer drives play, mute and progress through them).
    assert.equal(await page.getAttribute(`[data-case="video-upload"] video`, "data-ref-seen"), "yes");
    assert.equal(await page.getAttribute(`[data-case="video-upload"] video`, "preload"), "auto");
  } finally {
    await browser.close();
  }
});
