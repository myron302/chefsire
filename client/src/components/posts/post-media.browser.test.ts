/**
 * Render privacy for stored post media and notification snapshots, in real Chromium: the real `MediaCarousel` (post cards, the feed
 * and profile modals), `PolicyImg`/`PolicyVideo` (feed, profile grids, reviews, club posts) and `NotificationThumb` (the bell), bundled
 * with esbuild and rendered by React, with every request the page makes recorded. An address the policy refuses for its field must
 * produce NO request at all (not a request that fails) and show the first-party placeholder; allowed shapes must still load.
 */
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const ORIGIN = "https://chefsire.test";
const R2 = "https://media.chefsire.example";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const SEED_UNSPLASH = "https://images.unsplash.com/photo-1621996346565-e3dbc353d2e5?w=400&h=400&fit=crop&auto=format";

test("post media and notification snapshots with a refused address make no request and show the placeholder; allowed shapes load", async () => {
  const esbuild = await import("esbuild");
  const entry = `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import MediaCarousel from "@/components/posts/MediaCarousel";
    import { PolicyImg, PolicyVideo } from "@/components/ui/policy-img";
    import { NotificationThumb } from "@/components/NotificationBell";
    const h = React.createElement;
    const box = (id, child) => h("div", { key: id, "data-case": id }, child);
    createRoot(document.getElementById("root")).render(h("div", null, [
      // A post whose cover is outside: the slot stays, the placeholder shows.
      box("carousel-outside", h(MediaCarousel, { imageUrl: "https://tracker.evil.example/cover.png", additionalImages: ["/uploads/posts/second.png"] })),
      // A post whose cover is a video on an outside host: no <video> request either.
      box("carousel-video-outside", h(MediaCarousel, { imageUrl: "https://tracker.evil.example/clip.mp4" })),
      box("carousel-r2", h(MediaCarousel, { imageUrl: "${R2}/posts/a.png" })),
      box("carousel-seed", h(MediaCarousel, { imageUrl: ${JSON.stringify(SEED_UNSPLASH)} })),
      box("carousel-unsplash-other-path", h(MediaCarousel, { imageUrl: "https://images.unsplash.com/evil-path/x.png" })),
      box("img-post-outside", h(PolicyImg, { field: "post", src: "https://img-tracker.evil.example/p.png", fallbackSrc: "/placeholder.svg" })),
      box("img-post-upload", h(PolicyImg, { field: "post", src: "/uploads/posts/grid.png" })),
      box("video-post-outside", h(PolicyVideo, { field: "post", src: "https://vid-tracker.evil.example/v.mp4", fallbackSrc: "/placeholder.svg" })),
      box("video-post-upload", h(PolicyVideo, { field: "post", src: "/uploads/posts/clip.mp4", preload: "auto" })),
      // A club post has no outside writer at all, so even the seed Unsplash shape is refused there.
      box("img-club-unsplash", h(PolicyImg, { field: "clubPost", src: ${JSON.stringify(SEED_UNSPLASH.replace("1621996346565", "1000000000001"))}, fallbackSrc: "/placeholder.svg" })),
      box("video-club-outside", h(PolicyVideo, { field: "clubPost", src: "https://club-tracker.evil.example/c.mp4", fallbackSrc: "/placeholder.svg" })),
      box("notif-outside", h(NotificationThumb, { imageUrl: "https://notif-tracker.evil.example/a.png", icon: "icon-outside" })),
      box("notif-facebook", h(NotificationThumb, { imageUrl: "https://graph.facebook.com/1/picture", icon: "icon-facebook" })),
      box("notif-google", h(NotificationThumb, { imageUrl: "https://lh3.googleusercontent.com/a/actor", icon: "icon-google" })),
      box("notif-upload", h(NotificationThumb, { imageUrl: "/uploads/avatars/actor.png", icon: "icon-upload" })),
    ]));
  `;
  const built = await esbuild.build({
    stdin: { contents: entry, resolveDir: path.join(ROOT, "client/src"), loader: "tsx" },
    bundle: true, write: false, format: "iife", jsx: "automatic", platform: "browser",
    alias: { "@": path.join(ROOT, "client/src"), "@shared": path.join(ROOT, "shared") },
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
    await page.waitForSelector(`[data-case="carousel-r2"] img[src="${R2}/posts/a.png"]`, { timeout: 10_000 });
    await page.waitForSelector(`[data-case="notif-google"] img`, { timeout: 10_000 });
    await page.waitForTimeout(800);

    const was = (url: string) => requested.some((r) => r === url || r.startsWith(url));
    // Allowed shapes load.
    for (const url of [`${R2}/posts/a.png`, SEED_UNSPLASH, `${ORIGIN}/uploads/posts/grid.png`, `${ORIGIN}/uploads/posts/clip.mp4`,
      "https://lh3.googleusercontent.com/a/actor", `${ORIGIN}/uploads/avatars/actor.png`]) {
      assert.equal(was(url), true, `must load: ${url}\n${requested.join("\n")}`);
    }
    // Refused addresses make no request at all, on any host they name.
    assert.deepEqual(requested.filter((url) => /evil\.example|facebook\.com|images\.unsplash\.com\/(?!photo-1621996346565)/.test(url)), []);

    // Placeholders show where a refused address was.
    assert.equal(await page.getAttribute('[data-case="carousel-outside"] img', "src"), "/placeholder.svg");
    assert.match(await page.locator('[data-case="carousel-outside"]').innerText(), /1 \/ 2/, "the refused cover keeps its slot in the gallery");
    assert.equal(await page.locator('[data-case="carousel-video-outside"] video').count(), 0);
    assert.equal(await page.getAttribute('[data-case="carousel-video-outside"] img', "src"), "/placeholder.svg");
    assert.equal(await page.getAttribute('[data-case="carousel-unsplash-other-path"] img', "src"), "/placeholder.svg");
    assert.equal(await page.getAttribute('[data-case="img-post-outside"] img', "src"), "/placeholder.svg");
    for (const id of ["video-post-outside", "video-club-outside"]) {
      assert.equal(await page.locator(`[data-case="${id}"] video`).count(), 0, id);
      assert.equal(await page.getAttribute(`[data-case="${id}"] img`, "src"), "/placeholder.svg", id);
    }
    assert.equal(await page.getAttribute('[data-case="img-club-unsplash"] img', "src"), "/placeholder.svg");
    assert.equal(await page.getAttribute('[data-case="video-post-upload"] video', "src"), "/uploads/posts/clip.mp4");
    for (const id of ["outside", "facebook"]) {
      assert.equal(await page.locator(`[data-case="notif-${id}"] img`).count(), 0, id);
      assert.equal(await page.locator(`[data-case="notif-${id}"]`).innerText(), `icon-${id}`);
    }
  } finally {
    await browser.close();
  }
});
