import assert from "node:assert/strict";
import test from "node:test";
import { isFirstPartyUpload, normalizeR2PublicBase, renderableImageSrc } from "./image-source-policy";

const R2 = "https://media.chefsire.example";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("avatars: first-party shapes and the two named provider hosts render, exactly as stored", () => {
  for (const ok of [
    "/uploads/avatars/abc-123.webp",
    `${R2}/avatars/2026/abc.jpg`,
    "/api/users/6f1c2a9e-1111-4c3b-9a55-0e2d7c1b9f00/avatar",
    "/api/users/6f1c2a9e-1111-4c3b-9a55-0e2d7c1b9f00/avatar?v=a1B2_c3",
    PNG,
    "https://lh3.googleusercontent.com/a/ACg8ocK=s96-c",
    "https://api.dicebear.com/7.x/avataaars/svg?seed=chef",
  ]) assert.equal(renderableImageSrc(ok, "avatar", R2), ok, ok);
});

test("avatars: every outside address, and every spelling that only looks first-party or listed, is withheld", () => {
  for (const denied of [
    "https://evil.example/me.jpg", "http://lh3.googleusercontent.com/a/x", "https://lh3.googleusercontent.com.evil.example/a",
    "https://evil.example@lh3.googleusercontent.com/a", "https://lh3.googleusercontent.com:8443/a", "https://LH3.googleusercontent.com/a",
    "https:\\\\lh3.googleusercontent.com/a", "//lh3.googleusercontent.com/a", " https://lh3.googleusercontent.com/a",
    "https://graph.facebook.com/123/picture", "https://p16-sign.tiktokcdn.com/x.jpeg", "https://images.unsplash.com/photo-1",
    "/uploads/../secret", "/uploads/.hidden", "/uploads/%2e%2e/x", "/uploads//evil.example/x", "/uploads/",
    `${R2}.evil.example/x`, `${R2}/../x`, `${R2}/`, "https://media.chefsire.example/a b",
    "/api/users/x/avatar?v=1&next=https://evil.example", "/api/users/../avatar", "/api/google/photo?ref=abc",
    "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", "data:text/html;base64,PGgxPg==", "data:image/png,notbase64",
    "javascript:alert(1)", "blob:https://chefsire.com/x", "", " ", undefined, null, 42, { src: "/uploads/a.png" },
  ]) assert.equal(renderableImageSrc(denied, "avatar", R2), null, String(denied));
});

test("an R2 upload renders only once the R2 base is known, and only for that exact base", () => {
  assert.equal(renderableImageSrc(`${R2}/a.png`, "avatar", null), null);
  assert.equal(renderableImageSrc(`${R2}/a.png`, "avatar", "https://other.example"), null);
  assert.equal(isFirstPartyUpload(`${R2}/a.png`, R2), true);
});

test("the R2 base is normalised as the server's publicUrl uses it, and refused when unusable", () => {
  assert.equal(normalizeR2PublicBase(`${R2}/`), R2);
  assert.equal(normalizeR2PublicBase(` ${R2} `), R2);
  for (const bad of [undefined, null, "", "  ", "media.chefsire.example", "ftp://x.example", "https://u:p@x.example", "https://x.example/?q=1", "https://x.example/#f", 7]) {
    assert.equal(normalizeR2PublicBase(bad), null, String(bad));
  }
});

test("no client page renders a stored avatar through a raw <img>: avatars go through AvatarImage or PolicyImg", async () => {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const root = new URL("../client/src/", import.meta.url).pathname;
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) {
        // An <img ...> element (possibly over several lines) whose src expression mentions an avatar field.
        for (const match of readFileSync(path, "utf8").matchAll(/<img\b[^>]*?\bsrc=\{([^}]*)\}/gs)) {
          if (/avatar/i.test(match[1]) && !/^avatarPreview$/.test(match[1].trim())) offenders.push(`${path.slice(root.length)}: ${match[1].trim()}`);
        }
      }
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});
