/**
 * The post form's photo gallery, in real Chromium, after #1807 made every gallery image an UPLOAD (the paste-a-link boxes are gone).
 * GPT asked on #1536 (2026-12-19 16:36 UTC) for the gallery journey, its cancellation and its reordering to be proved in a browser,
 * not inferred from the diff. The real `CreatePost` page is bundled with esbuild and rendered by React, with a signed-in member and
 * every request the page makes answered here.
 *
 * WHAT IT PROVES:
 *  1. two images chosen at once, plus one added through "Add image", form a gallery in that order; moving and removing reorder it;
 *     and the post that is sent carries exactly the gallery's order (cover first);
 *  2. a non-image chosen through "Add image" is refused before any upload, and a failed upload leaves the gallery as it was;
 *  3. while an "Add image" upload is in flight, reorder and remove are disabled and Submit says "Uploading...";
 *  4. "Remove Media" during that upload CANCELS it: when the upload answers afterwards, its image is not added and the form is not
 *     left stuck in "Uploading...";
 *  5. choosing new media during that upload REPLACES the gallery: the late answer is discarded, not appended to the new media.
 */
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const ORIGIN = "https://chefsire.test";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const png = (name: string) => ({ name, mimeType: "image/png", buffer: PNG });

test("post gallery: upload, add, reorder, remove, submit order, and an in-flight upload cancelled or replaced", async () => {
  const esbuild = await import("esbuild");
  const entry = `
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
    import { UserContext } from "@/contexts/UserContext";
    import { Toaster } from "@/components/ui/toaster";
    import CreatePost from "@/pages/social/create-post";
    const h = React.createElement;
    const noop = () => {};
    const user = { id: "member-1", username: "member1", displayName: "Member One", email: "m@example.test" };
    const value = { user, loading: false, login: async () => ({ ok: true }), logout: noop, signup: async () => ({ ok: true }),
      updateUser: noop, refreshUser: async () => {}, sessionStatus: "authenticated", retrySession: noop };
    createRoot(document.getElementById("root")).render(
      h(QueryClientProvider, { client: new QueryClient() },
        h(UserContext.Provider, { value }, h(CreatePost), h(Toaster))));
  `;
  const built = await esbuild.build({
    stdin: { contents: entry, resolveDir: path.join(ROOT, "client/src"), loader: "tsx" },
    bundle: true, write: false, format: "iife", jsx: "automatic", platform: "browser",
    alias: { "@": path.join(ROOT, "client/src"), "@shared": path.join(ROOT, "shared") },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" }, logLevel: "silent",
    loader: { ".png": "dataurl", ".svg": "dataurl", ".jpg": "dataurl" },
  });
  const script = built.outputFiles[0].text;

  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const uploads: string[] = [];
    const posts: any[] = [];
    // An upload whose file name starts with "held-" is answered only when the test releases it.
    const held = new Map<string, () => void>();
    const heldArrived = new Map<string, Promise<void>>();
    const arrivedResolvers = new Map<string, () => void>();
    for (const name of ["held-late.png", "held-replaced.png"]) heldArrived.set(name, new Promise((r) => arrivedResolvers.set(name, r)));
    // Bounded: if a change stops an upload being sent, fail and say which, rather than hang until CI kills the job.
    const arrived = async (name: string) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          heldArrived.get(name)!,
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`upload ${name} never reached the server`)), 10_000); }),
        ]);
      } finally {
        clearTimeout(timer); // or a passing run waits out the timer after the browser has closed
      }
    };
    // Release a held upload and wait until the browser has read the whole answer, then two frames for the page's own handler
    // (its res.json() and React's commit) to run, so "the late answer changed nothing" is checked after the answer was handled.
    const releaseAndSettle = async (name: string) => {
      const finished = page.waitForEvent("requestfinished", {
        predicate: (r) => r.url() === `${ORIGIN}/api/upload/image` && (r.postDataBuffer()?.toString("latin1") ?? "").includes(`filename="${name}"`),
        timeout: 10_000,
      });
      const before = await page.evaluate(() => (window as any).__uploadJsonRead ?? 0);
      held.get(name)!();
      await finished;
      // The page's handler continues straight after its res.json() resolves; wait for that read, then two frames for React.
      await page.waitForFunction((n) => ((window as any).__uploadJsonRead ?? 0) > n, before, { timeout: 10_000 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50)))));
    };
    // Counts every upload answer the page has finished parsing.
    await page.addInitScript(() => {
      const json = Response.prototype.json;
      Response.prototype.json = function (this: Response) {
        const isUpload = this.url.endsWith("/api/upload/image");
        return json.call(this).then((value: unknown) => {
          if (isUpload) (window as any).__uploadJsonRead = ((window as any).__uploadJsonRead ?? 0) + 1;
          return value;
        });
      };
    });

    await page.route("**/*", async (route) => {
      const req = route.request();
      const url = req.url();
      if (url === `${ORIGIN}/`) return route.fulfill({ contentType: "text/html", body: `<!doctype html><div id="root"></div><script src="/app.js"></script>` });
      if (url === `${ORIGIN}/app.js`) return route.fulfill({ contentType: "text/javascript", body: script });
      if (url === `${ORIGIN}/api/upload/image` && req.method() === "POST") {
        const name = /filename="([^"]+)"/.exec(req.postDataBuffer()?.toString("latin1") ?? "")?.[1] ?? "unnamed";
        uploads.push(name);
        if (name.startsWith("fail-")) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Upload refused for the test" }) });
        if (name.startsWith("held-")) {
          arrivedResolvers.get(name)?.();
          await new Promise<void>((release) => held.set(name, release));
        }
        return route.fulfill({ contentType: "application/json", body: JSON.stringify({ url: `/uploads/${name}` }) });
      }
      if (url === `${ORIGIN}/api/posts` && req.method() === "POST") {
        posts.push(JSON.parse(req.postData() ?? "null"));
        return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ id: "post-1" }) });
      }
      if (url.startsWith(`${ORIGIN}/uploads/`)) return route.fulfill({ contentType: "image/png", body: PNG });
      if (url.startsWith(`${ORIGIN}/api/`)) return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
      return route.fulfill({ status: 404, body: "" });
    });

    await page.goto(`${ORIGIN}/`);
    await page.waitForSelector('[data-testid="input-file"]', { state: "attached", timeout: 15_000 });

    const gallery = () => page.$$eval('img[alt^="Selected image "]', (els) => els.map((e) => e.getAttribute("src")));
    const submit = page.locator('[data-testid="button-submit-post"]');
    const waitGallery = async (expected: string[], why: string) => {
      try {
        await page.waitForFunction((exp) => {
          const got = Array.from(document.querySelectorAll('img[alt^="Selected image "]')).map((e) => e.getAttribute("src"));
          return JSON.stringify(got) === JSON.stringify(exp);
        }, expected, { timeout: 5_000 });
      } catch {
        assert.deepEqual(await gallery(), expected, why);
      }
    };
    const toastSays = (text: string) => page.waitForSelector(`text=${text}`, { timeout: 5_000 });

    // 1. Two at once, then one more through "Add image".
    await page.setInputFiles('[data-testid="input-file"]', [png("a.png"), png("b.png")]);
    await waitGallery(["/uploads/a.png", "/uploads/b.png"], "two chosen images form the gallery in order");
    await page.setInputFiles('[data-testid="input-gallery-file"]', [png("c.png")]);
    await waitGallery(["/uploads/a.png", "/uploads/b.png", "/uploads/c.png"], "Add image appends to the gallery");

    // Reorder: image 3 earlier, then remove the cover.
    await page.click('button[aria-label="Move image 3 earlier"]');
    await waitGallery(["/uploads/a.png", "/uploads/c.png", "/uploads/b.png"], "moving image 3 earlier swaps it with image 2");
    await page.click('button[aria-label="Move image 1 later"]');
    await waitGallery(["/uploads/c.png", "/uploads/a.png", "/uploads/b.png"], "moving the cover later makes image 2 the cover");
    await page.click('button[aria-label="Remove image 2"]');
    await waitGallery(["/uploads/c.png", "/uploads/b.png"], "removing image 2 keeps the rest in order");
    assert.equal(await page.isDisabled('button[aria-label="Move image 1 earlier"]'), true, "the cover cannot move earlier");
    assert.equal(await page.isDisabled('button[aria-label="Move image 2 later"]'), true, "the last image cannot move later");

    // 2. A non-image through "Add image" is refused before any upload; a failed upload leaves the gallery alone.
    const before = uploads.length;
    await page.setInputFiles('[data-testid="input-gallery-file"]', [{ name: "clip.mp4", mimeType: "video/mp4", buffer: Buffer.from("x") }]);
    await toastSays("Additional gallery items must be images.");
    assert.equal(uploads.length, before, "a refused video was uploaded anyway");
    await page.setInputFiles('[data-testid="input-gallery-file"]', [png("fail-x.png")]);
    await toastSays("Upload refused for the test");
    await waitGallery(["/uploads/c.png", "/uploads/b.png"], "a failed upload changed the gallery");
    assert.equal(await submit.isEnabled(), true, "a failed upload left the form stuck");

    // The post carries the gallery's order: cover first, then the rest.
    await page.fill('[data-testid="textarea-caption"]', "Gallery order");
    await submit.click();
    for (let i = 0; i < 50 && posts.length === 0; i++) await page.waitForTimeout(100);
    assert.equal(posts.length, 1, "no post was sent");
    assert.equal(posts[0].imageUrl, "/uploads/c.png");
    assert.deepEqual(posts[0].additionalImages, ["/uploads/b.png"]);

    // 3 and 4. A fresh form: an "Add image" upload in flight, then "Remove Media" before it answers.
    await page.goto(`${ORIGIN}/`);
    await page.waitForSelector('[data-testid="input-file"]', { state: "attached", timeout: 15_000 });
    await page.setInputFiles('[data-testid="input-file"]', [png("d.png"), png("e.png")]);
    await waitGallery(["/uploads/d.png", "/uploads/e.png"], "fresh gallery");
    await page.setInputFiles('[data-testid="input-gallery-file"]', [png("held-late.png")]);
    await arrived("held-late.png");
    await page.waitForSelector('[data-testid="button-submit-post"]:has-text("Uploading...")', { timeout: 5_000 });
    for (const label of ["Move image 1 later", "Move image 2 earlier", "Remove image 1", "Remove image 2"]) {
      assert.equal(await page.isDisabled(`button[aria-label="${label}"]`), true, `${label} is enabled during an upload`);
    }
    await page.click('button:has-text("Remove Media")');
    await releaseAndSettle("held-late.png");
    assert.deepEqual(await gallery(), [], "an upload answered after Remove Media was added to the gallery");
    assert.equal(await submit.textContent().then((t) => t?.includes("Uploading...")), false, "the form is stuck in Uploading...");
    assert.equal(await submit.isEnabled(), true);
    // What would be SENT, not only what is drawn: the gallery is hidden once the media is removed, so a late image could sit in the
    // form unseen and still be posted. Submitting now must be refused as "no media", and nothing may be sent.
    await page.fill('[data-testid="textarea-caption"]', "After cancel");
    await submit.click();
    await toastSays("Please upload a photo or video");
    assert.equal(posts.length, 1, "a post was sent carrying an upload that Remove Media had cancelled");

    // 5. New media chosen while an "Add image" upload is still in flight replaces the gallery; the late answer is discarded. The
    // main picker is hidden while media is shown, so the member's only way to replace it is "Remove Media" and then a new pick.
    await page.setInputFiles('[data-testid="input-file"]', [png("f.png"), png("g.png")]);
    await waitGallery(["/uploads/f.png", "/uploads/g.png"], "gallery before the replacement");
    await page.setInputFiles('[data-testid="input-gallery-file"]', [png("held-replaced.png")]);
    await arrived("held-replaced.png");
    await page.click('button:has-text("Remove Media")');
    await page.setInputFiles('[data-testid="input-file"]', [png("h.png")]);
    await waitGallery(["/uploads/h.png"], "new media replaces the gallery");
    await releaseAndSettle("held-replaced.png");
    assert.deepEqual(await gallery(), ["/uploads/h.png"], "a superseded upload was appended to the new media");
    assert.equal(await submit.isEnabled(), true);
    await submit.click();
    for (let i = 0; i < 50 && posts.length === 1; i++) await page.waitForTimeout(100);
    assert.equal(posts.length, 2, "the replacement post was not sent");
    assert.equal(posts[1].imageUrl, "/uploads/h.png");
    assert.deepEqual(posts[1].additionalImages, [], "a superseded upload was sent with the new media");
  } finally {
    await browser.close();
  }
});
