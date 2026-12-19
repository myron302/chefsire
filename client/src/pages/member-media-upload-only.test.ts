/**
 * The four forms whose image box used to take a pasted outside link now offer uploads only, because the server accepts only
 * ChefSire upload addresses for those fields (server/lib/member-media-url, #1807). A paste box there would only lead to a
 * refusal at submit. Each form must still have a working upload path, or the catering form a way to Settings, where the
 * one profile photo is uploaded.
 *
 * Source-level, like signed-out-prompts.test.ts: these pages have no component harness.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const PASTE_SIGNS = [/paste (a )?(media )?url/i, /image url/i, /placeholder="https?:\/\//i, /type="url"/];

const FORMS: Array<{ file: string; upload: RegExp[] }> = [
  { file: "pages/social/create-post.tsx", upload: [/type="file"[\s\S]{0,200}multiple/, /fetch\("\/api\/upload\/image"/, /id="gallery-file-input"/] },
  { file: "components/create-post-modal.tsx", upload: [/type="file"/, /\/api\/upload\/image/] },
  { file: "pages/clubs/[id].tsx", upload: [/id="club-file-input"/, /"\/api\/upload\/image"/] },
  { file: "pages/services/catering-provider.tsx", upload: [/<Link href="\/settings"[^>]*data-testid="link-catering-photo-settings"/] },
];

for (const { file, upload } of FORMS) {
  test(`${file}: no paste-a-link box for images, and an upload path remains`, () => {
    const source = read(file);
    for (const sign of PASTE_SIGNS) assert.doesNotMatch(source, sign, `${file} still offers a pasted image link (${sign})`);
    for (const path of upload) assert.match(source, path, `${file} lost its upload path (${path})`);
  });
}

test("the settings page still uploads the avatar the catering form links to", () => {
  const source = read("pages/settings.tsx");
  assert.match(source, /id="avatar-upload"/);
  assert.match(source, /\/api\/upload\/image/);
});

test("create-post: a gallery upload appends to the gallery as it is now, and is discarded if the media was cleared or replaced", () => {
  const source = read("pages/social/create-post.tsx");
  const start = source.indexOf("const addUploadedImagesToGallery");
  const handler = source.slice(start, source.indexOf("\n  };\n", start));
  assert.ok(start > 0 && handler.length > 0, "addUploadedImagesToGallery not found");
  assert.match(handler, /const token = \+\+imageSelectToken\.current/);
  assert.match(handler, /if \(imageSelectToken\.current !== token\) return;\s*\/\/ Appended/);
  assert.match(handler, /if \(imageSelectToken\.current === token\) setIsUploading\(false\)/);
  assert.match(handler, /setFormData\(\(prev\) =>[\s\S]*buildPostImages\(prev\.imageUrl, prev\.additionalImages\)/);
  assert.doesNotMatch(handler, /orderedImages/, "the handler must not append to the pre-upload snapshot");
});
