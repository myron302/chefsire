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

test("posts: first-party shapes and only the seed's exact Unsplash photo path render; club posts are first-party only", () => {
  const seed = "https://images.unsplash.com/photo-1621996346565-e3dbc353d2e5?w=400&h=400&fit=crop&auto=format";
  for (const ok of ["/uploads/posts/a.webp", "/uploads/posts/clip.mp4", `${R2}/posts/2026/a.jpg`, PNG, seed]) {
    assert.equal(renderableImageSrc(ok, "post", R2), ok, ok);
  }
  for (const ok of ["/uploads/posts/a.webp", "/uploads/posts/clip.mp4", `${R2}/posts/2026/a.jpg`, PNG]) {
    assert.equal(renderableImageSrc(ok, "clubPost", R2), ok, ok);
  }
  for (const denied of [
    "https://evil.example/p.jpg", "https://images.unsplash.com/evil/x.png", "https://images.unsplash.com/", "https://images.unsplash.com/photo-",
    "https://images.unsplash.com/photo-1/../x", "https://images.unsplash.com/photo-1%2F..%2Fx", "http://images.unsplash.com/photo-1",
    "https://images.unsplash.com.evil.example/photo-1", "https://plus.unsplash.com/premium_photo-1", "https://source.unsplash.com/photo-1",
    "https://lh3.googleusercontent.com/a/x", "https://api.dicebear.com/7.x/x/svg", "/api/users/u1/avatar",
    "data:video/mp4;base64,AAAA", "/uploads/../x",
  ]) assert.equal(renderableImageSrc(denied, "post", R2), null, denied);
  for (const denied of [seed, "https://evil.example/c.mp4", "https://lh3.googleusercontent.com/a/x", "/api/users/u1/avatar"]) {
    assert.equal(renderableImageSrc(denied, "clubPost", R2), null, denied);
  }
});

test("notifications: a snapshot gets exactly the avatar rule (the actor's avatar) and nothing more", () => {
  for (const ok of ["/uploads/avatars/a.png", "/uploads/products/p.png", `${R2}/a.png`, PNG, "https://lh3.googleusercontent.com/a/x", "https://api.dicebear.com/7.x/a/svg?seed=1", "/api/users/u1/avatar?v=2"]) {
    assert.equal(renderableImageSrc(ok, "notification", R2), ok, ok);
  }
  for (const denied of ["https://evil.example/a.png", "https://graph.facebook.com/1/picture", "https://images.unsplash.com/photo-1"]) {
    assert.equal(renderableImageSrc(denied, "notification", R2), null, denied);
  }
});

test("recipes: first-party, TheMealDB's exact thumbnail shape and the seed Unsplash shape render; nothing else does", () => {
  for (const ok of [
    "/uploads/recipes/a.webp", `${R2}/recipes/a.jpg`, PNG,
    "https://www.themealdb.com/images/media/meals/llcbn01574260722.jpg", "https://www.themealdb.com/images/media/meals/x_y-z.png",
    "https://images.unsplash.com/photo-1551782450-a2132b4ba21d?w=400&h=600&fit=crop&auto=format",
  ]) assert.equal(renderableImageSrc(ok, "recipe", R2), ok, ok);
  for (const denied of [
    "https://evil.example/r.jpg", "https://www.themealdb.com/meal/52772", "https://www.themealdb.com/images/media/meals/a.svg",
    "https://www.themealdb.com/images/media/meals/a.jpg/preview", "https://www.themealdb.com/images/ingredients/Lime.png",
    "https://themealdb.com/images/media/meals/a.jpg", "http://www.themealdb.com/images/media/meals/a.jpg",
    "https://www.themealdb.com.evil.example/images/media/meals/a.jpg", "https://www.themealdb.com/images/media/meals/../../x.jpg",
    "https://www.themealdb.com:444/images/media/meals/a.jpg", "https://images.unsplash.com/evil/x.png",
    "https://lh3.googleusercontent.com/a/x", "https://img.spoonacular.com/recipes/1-312x231.jpg", "/api/users/u1/avatar",
  ]) assert.equal(renderableImageSrc(denied, "recipe", R2), null, denied);
  // TheMealDB is a recipe writer only: no other field accepts it.
  for (const field of ["avatar", "notification", "post", "clubPost", "product", "clubCover", "story", "duet", "reviewPhoto", "storeMedia", "catering", "competitionPhoto"] as const) {
    assert.equal(renderableImageSrc("https://www.themealdb.com/images/media/meals/a.jpg", field, R2), null, field);
  }
});

test("product pictures and club covers: first-party shapes only, because every writer is upload-only or writes nothing", () => {
  for (const field of ["product", "clubCover"] as const) {
    for (const ok of ["/uploads/products/a.webp", "/uploads/products/2026/a-b_c.png", `${R2}/products/a.jpg`, PNG]) {
      assert.equal(renderableImageSrc(ok, field, R2), ok, `${field} ${ok}`);
    }
    for (const denied of [
      "https://evil.example/p.jpg", "http://evil.example/p.jpg", "//evil.example/p.jpg",
      // The seed sample products name Unsplash in a key that is not a column, so no product row can hold it from the seed.
      "https://images.unsplash.com/photo-1621996346565-e3dbc353d2e5?w=400&h=400&fit=crop&auto=format",
      "https://www.themealdb.com/images/media/meals/a.jpg", "https://lh3.googleusercontent.com/a/x", "https://api.dicebear.com/7.x/a/svg",
      "/api/users/u1/avatar", "/api/users/u1/avatar?v=2", "/uploads/../x", "/uploads/", `${R2}.evil.example/x`, `${R2}/../x`,
      "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", "javascript:alert(1)", "", undefined, null,
    ]) assert.equal(renderableImageSrc(denied, field, R2), null, `${field} ${String(denied)}`);
    // The R2 base is unknown until /api/media/sources answers: an R2 address waits rather than loading from a guessed host.
    assert.equal(renderableImageSrc(`${R2}/products/a.jpg`, field, null), null, field);
  }
});

test("bites: first-party shapes and only the seed's exact Unsplash photo path, as for posts", () => {
  const seed = "https://images.unsplash.com/photo-1565299624946-b28f40a0ca4b?w=400&h=600&fit=crop&auto=format";
  for (const ok of ["/uploads/bites/a.webp", "/uploads/bites/clip.mp4", `${R2}/bites/2026/a.jpg`, PNG, seed]) {
    assert.equal(renderableImageSrc(ok, "story", R2), ok, ok);
  }
  for (const denied of [
    "https://evil.example/b.mp4", "https://images.unsplash.com/evil/x.png", "http://images.unsplash.com/photo-1",
    "https://images.unsplash.com.evil.example/photo-1", "https://www.themealdb.com/images/media/meals/a.jpg",
    "https://lh3.googleusercontent.com/a/x", "/api/users/u1/avatar", "data:video/mp4;base64,AAAA", "/uploads/../x", "blob:https://chefsire.com/x",
  ]) assert.equal(renderableImageSrc(denied, "story", R2), null, denied);
});

test("duet media and review photos: first-party only, because every writer is upload-only", () => {
  for (const field of ["duet", "reviewPhoto"] as const) {
    for (const ok of ["/uploads/duets/a.webp", "/uploads/reviews/review-1.jpg", "/uploads/duets/clip.mp4", `${R2}/reviews/a.png`, PNG]) {
      assert.equal(renderableImageSrc(ok, field, R2), ok, `${field} ${ok}`);
    }
    for (const denied of [
      "https://evil.example/d.mp4", "https://images.unsplash.com/photo-1551782450-a2132b4ba21d?w=400", "https://www.themealdb.com/images/media/meals/a.jpg",
      "https://lh3.googleusercontent.com/a/x", "/api/users/u1/avatar", "/uploads/../x", `${R2}.evil.example/x`, "javascript:alert(1)", "",
    ]) assert.equal(renderableImageSrc(denied, field, R2), null, `${field} ${denied}`);
  }
});

test("store logos and banners: first-party only, because the one writer is upload-only", () => {
  for (const ok of ["/uploads/stores/logo.png", `${R2}/stores/banner.jpg`, PNG]) assert.equal(renderableImageSrc(ok, "storeMedia", R2), ok, ok);
  for (const denied of [
    "https://evil.example/logo.png", "https://images.unsplash.com/photo-1551782450-a2132b4ba21d?w=400", "https://lh3.googleusercontent.com/a/x",
    "/api/users/u1/avatar", "/uploads/../x", `${R2}.evil.example/x`, "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", "",
  ]) assert.equal(renderableImageSrc(denied, "storeMedia", R2), null, denied);
});

test("catering package covers and gallery, and portfolio photos: first-party only, because every writer stores an upload", () => {
  for (const ok of ["/uploads/catering/cover.webp", "/uploads/portfolio/p.jpg", `${R2}/catering/a.png`, PNG]) assert.equal(renderableImageSrc(ok, "catering", R2), ok, ok);
  for (const denied of [
    "https://evil.example/c.jpg", "https://images.unsplash.com/photo-1551782450-a2132b4ba21d?w=400", "https://lh3.googleusercontent.com/a/x",
    "/api/users/u1/avatar", "/uploads/../x", `${R2}.evil.example/x`, "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", "",
  ]) assert.equal(renderableImageSrc(denied, "catering", R2), null, denied);
});

test("competition dish photos: first-party and only the competition seed's exact Unsplash shape", () => {
  const seed = "https://images.unsplash.com/photo-1604908177524-402b5f37d1d2?w=800&h=600&fit=crop";
  for (const ok of ["/uploads/competitions/d.jpg", `${R2}/competitions/d.png`, PNG, seed]) assert.equal(renderableImageSrc(ok, "competitionPhoto", R2), ok, ok);
  for (const denied of [
    "https://evil.example/d.jpg", "https://images.unsplash.com/evil/x.png", "http://images.unsplash.com/photo-1", "https://lh3.googleusercontent.com/a/x",
    "/api/users/u1/avatar", "/uploads/../x", "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", "",
  ]) assert.equal(renderableImageSrc(denied, "competitionPhoto", R2), null, denied);
});

test("a field the policy does not know renders nothing (no prototype key is a field)", () => {
  for (const field of ["__proto__", "constructor", "toString", "products", "club"]) {
    assert.equal(renderableImageSrc("https://images.unsplash.com/photo-1", field as never, R2), null, field);
  }
});

test("no client page renders a stored avatar, post, notification, recipe, product picture, club cover, Bite, duet, review photo, store logo or banner, catering picture or competition dish photo through a raw <img>/<video>/<source>", async () => {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const root = new URL("../client/src/", import.meta.url).pathname;
  // Expressions that name a stored field this slice covers. Post media go through MediaCarousel, PolicyImg or PolicyVideo; notification
  // snapshots through NotificationThumb; avatars through AvatarImage or PolicyImg.
  const COVERED = /avatar|(?:^|[^A-Za-z0-9_.])(?:[A-Za-z]*[pP]ost|p|n|notification)\.(?:imageUrl|additionalImages)(?![A-Za-z0-9_])|\.post\.(?:imageUrl|additionalImages)|(?:^|[^A-Za-z0-9_])recipe\??\.imageUrl|sourceRecipeImageUrl|getRecipeImageUrl\(|selectedRecipeImageUrl|(?:^|[^A-Za-z0-9_])(?:product|p)\??\.(?:images|image_url)(?![A-Za-z0-9_])|productImages|primaryImage|club\??\.coverImage|content\??\.url|duet(?:Image|Video)Url|photo\??\.photoUrl|banner_url|logo_url|bannerImage|(?:config|c)\.logo(?![A-Za-z0-9_])|finalDishPhotoUrl/i;
  // Catering package covers and portfolio photos are `item.coverImage` / `item.image` in components/catering; elsewhere those names
  // are drinks and recipes from code or other fields, so this one is matched by folder.
  const COVERED_IN_CATERING = /(?:^|[^A-Za-z0-9_])(?:item|items\[[^\]]*\])\??\.(?:coverImage|image|galleryImages)(?![A-Za-z0-9_])/;
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) {
        // An <img>, <video> or <source> element (possibly over several lines) whose src expression names a covered field.
        const text = readFileSync(path, "utf8");
        // A variable holding a recipe list image (`const img = getImage(r)`) counts as that field too.
        const viaGetImage = new Set([...text.matchAll(/\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*getImage\(/g)].map((m) => m[1]));
        // So does a variable that takes a product picture list or one of its entries: `const image = drop.productImages?.[0]`, or the
        // parameter of `formData.images.map((imageUrl, i) => ...)` / `product.images.map((image, index) => ...)`. A name match cannot
        // see any other indirection; read each component that receives a product or club object.
        for (const m of text.matchAll(/\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;\n]*(?:productImages|\b(?:product|p|formData)\??\.images\b)/g)) viaGetImage.add(m[1]);
        for (const m of text.matchAll(/\b(?:product|p|formData)\??\.images\??\.map\(\s*\(?\s*([A-Za-z_$][\w$]*)/g)) viaGetImage.add(m[1]);
        for (const match of text.matchAll(/<(?:img|video|source)\b[^>]*?\bsrc=\{([^}]*)\}/gs)) {
          if (viaGetImage.has(match[1].trim()) || /getImage\(/.test(match[1])) offenders.push(`${path.slice(root.length)}: ${match[1].trim()}`);
          else if (COVERED.test(match[1]) && !/^avatarPreview$/.test(match[1].trim())) offenders.push(`${path.slice(root.length)}: ${match[1].trim()}`);
          else if (/\/catering\//.test(path) && COVERED_IN_CATERING.test(match[1])) offenders.push(`${path.slice(root.length)}: ${match[1].trim()}`);
        }
      }
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});
