/**
 * Render privacy for competition dish photos (`competition_participants.final_dish_photo_url`, CompetitionRoomPage), in real
 * Chromium: `PolicyImg` with the `competitionPhoto` field exactly as the room page calls it, with every request recorded. A refused
 * address must make NO request and show the placeholder; uploads, R2 and the competition seed's Unsplash shape must load.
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

test("competition dish photos with a refused address make no request; first-party and the seed shape load", async () => {
  const esbuild = await import("esbuild");
  const entry = `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { PolicyImg } from "@/components/ui/policy-img";
    const h = React.createElement;
    const img = (id, src) => h("div", { key: id, "data-case": id }, h(PolicyImg, { field: "competitionPhoto", src, fallbackSrc: "/placeholder.svg", alt: id }));
    createRoot(document.getElementById("root")).render(h("div", null, [
      img("outside", "https://dish-tracker.evil.example/d.jpg"),
      img("other-unsplash", "https://images.unsplash.com/evil/d.jpg"),
      img("seed", ${JSON.stringify(SEED)}),
      img("r2", "${R2}/competitions/d.png"),
      img("upload", "/uploads/competitions/d.png"),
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
    await page.waitForSelector(`[data-case="r2"] img[src="${R2}/competitions/d.png"]`, { timeout: 10_000 });
    await page.waitForTimeout(800);
    for (const url of [`${R2}/competitions/d.png`, `${ORIGIN}/uploads/competitions/d.png`, SEED]) {
      assert.equal(requested.some((r) => r === url), true, `must load: ${url}\n${requested.join("\n")}`);
    }
    assert.deepEqual(requested.filter((url) => /evil\.example|unsplash\.com\/evil/.test(url)), [], "a refused address makes no request");
    for (const id of ["outside", "other-unsplash"]) assert.equal(await page.getAttribute(`[data-case="${id}"] img`, "src"), "/placeholder.svg", id);
  } finally {
    await browser.close();
  }
});
