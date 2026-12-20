/**
 * Render privacy for avatars, in real Chromium: the real `Avatar`/`AvatarImage`/`AvatarFallback`, bundled with esbuild and rendered by
 * React, with every request the page makes recorded. An outside address stored on a member's row must produce NO request at all (not
 * a request that fails) and show the fallback; first-party shapes and the two named provider hosts must still load.
 */
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const ORIGIN = "https://chefsire.test";
const R2 = "https://media.chefsire.example";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const CASES = [
  { id: "outside", src: "https://tracker.evil.example/pixel.png", loads: false },
  { id: "lookalike", src: "https://lh3.googleusercontent.com.evil.example/a.png", loads: false },
  { id: "facebook", src: "https://graph.facebook.com/1/picture", loads: false },
  { id: "upload", src: "/uploads/avatars/me.png", loads: true },
  { id: "r2", src: `${R2}/avatars/me.png`, loads: true },
  { id: "google", src: "https://lh3.googleusercontent.com/a/me", loads: true },
] as const;

test("an avatar (AvatarImage or PolicyImg) with an outside address makes no request and shows its fallback; allowed shapes still load", async () => {
  const esbuild = await import("esbuild");
  const entry = `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
    import { PolicyImg } from "@/components/ui/policy-img";
    const cases = ${JSON.stringify(CASES)};
    createRoot(document.getElementById("root")).render(
      React.createElement("div", null, cases.map((c) => React.createElement(Avatar, { key: c.id, "data-case": c.id },
        React.createElement(AvatarImage, { src: c.src, alt: c.id }),
        React.createElement(AvatarFallback, null, "fallback-" + c.id))),
        React.createElement(PolicyImg, { field: "avatar", src: "https://img-tracker.evil.example/p.png", fallbackSrc: "/images/placeholder-avatar.svg", "data-case": "policy-img-outside" }),
        React.createElement(PolicyImg, { field: "avatar", src: "/uploads/avatars/requester.png", "data-case": "policy-img-upload" })));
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
      return route.fulfill({ contentType: "image/png", body: PNG });
    });
    await page.goto(`${ORIGIN}/`);
    for (const c of CASES.filter((x) => x.loads)) {
      await page.waitForSelector(`[data-case="${c.id}"] img`, { timeout: 10_000 });
    }
    await page.waitForTimeout(500);

    for (const c of CASES) {
      const expected = c.src.startsWith("/") ? `${ORIGIN}${c.src}` : c.src;
      const was = requested.some((url) => url === expected || url.startsWith(expected));
      assert.equal(was, c.loads, `${c.id}: ${c.loads ? "must load" : "must make no request"} (${c.src})`);
      const fallback = await page.locator(`[data-case="${c.id}"]`).innerText();
      assert.equal(fallback.includes(`fallback-${c.id}`), !c.loads, `${c.id}: fallback ${c.loads ? "hidden" : "shown"}`);
    }
    // PolicyImg (raw <img> sites): the outside address is never requested; the code-supplied fallback and a real upload are.
    assert.equal(await page.getAttribute('[data-case="policy-img-outside"]', "src"), "/images/placeholder-avatar.svg");
    assert.equal(requested.includes(`${ORIGIN}/images/placeholder-avatar.svg`), true);
    assert.equal(requested.includes(`${ORIGIN}/uploads/avatars/requester.png`), true);
    assert.equal(requested.some((url) => /evil\.example|facebook\.com/.test(url)), false, `no outside request at all: ${requested.join(", ")}`);
  } finally {
    await browser.close();
  }
});
