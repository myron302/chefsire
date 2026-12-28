/**
 * The address rule every member image field uses (lib/member-media-url). The routes that apply it are exercised over HTTP
 * by server/routes/member-media-url.postgres.test.ts; this file pins the rule itself, including every second spelling of
 * an outside address that could otherwise normalise into an upload's shape.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { isFirstPartyMediaUrl, memberMediaUrlAllowed, memberMediaUrlsAllowed } from "./member-media-url";

const R2 = { R2_PUBLIC_BASE_URL: "https://media.chefsire.test" } as NodeJS.ProcessEnv;
const NONE = {} as NodeJS.ProcessEnv;

test("the shapes ChefSire's upload routes produce are accepted", () => {
  for (const value of [
    "/uploads/0b8f7c1e-1111-4222-8333-944445555666.webp", // uploadUrlPath(generatedMediaName)
    "/uploads/reviews/review-0b8f7c1e.jpg", // storeVerifiedImage's subdirectory
    "/uploads/avatar-0b8f7c1e.png",
  ]) {
    assert.equal(isFirstPartyMediaUrl(value, NONE), true, value);
    assert.equal(isFirstPartyMediaUrl(value, R2), true, value);
  }
  for (const value of ["https://media.chefsire.test/posts/a.webp", "https://media.chefsire.test/avatars/avatar-1.png"]) {
    assert.equal(isFirstPartyMediaUrl(value, R2), true, value);
    assert.equal(isFirstPartyMediaUrl(value, NONE), false, `${value} without R2 configured`);
  }
  // A base configured with a trailing slash or a path, as publicUrl treats it.
  assert.equal(isFirstPartyMediaUrl("https://cdn.example.test/media/posts/a.webp", { R2_PUBLIC_BASE_URL: "https://cdn.example.test/media/" } as NodeJS.ProcessEnv), true);
});

test("an outside address is refused in every spelling, including ones that normalise into an upload's shape", () => {
  const refused = [
    "https://tracker.example/pixel.png",
    "http://tracker.example/uploads/a.png",
    "//tracker.example/uploads/a.png", // protocol-relative
    "/uploads/../api/users/1/avatar", // dot segment
    "/uploads/./a.png",
    "/uploads/%2e%2e/a.png", // encoded dot segment
    "/uploads/a.png?x=1",
    "/uploads/a.png#x",
    "/uploads/",
    "/uploads//tracker.example/a.png",
    "/uploads\\..\\a.png",
    "/UPLOADS/a.png",
    " /uploads/a.png",
    "/uploads/a.png ",
    "https://media.chefsire.test@tracker.example/posts/a.png", // user-info
    "https://media.chefsire.test.tracker.example/posts/a.png", // look-alike host
    "https://media.chefsire.test:444/posts/a.png", // other port
    "http://media.chefsire.test/posts/a.png", // other scheme than the configured base
    "HTTPS://MEDIA.CHEFSIRE.TEST/posts/a.png", // a second spelling of the base
    "https://media.chefsire.test/posts/../../a.png",
    "https://media.chefsire.test/posts/%2e%2e/a.png",
    "https://media.chefsire.test/",
    "https://media.chefsire.test",
    "javascript:alert(1)",
    "data:image/png;base64,iVBORw0KGgo=",
    "/api/users/1/avatar?v=1",
    "a.png",
    `/uploads/${"a".repeat(2050)}.png`,
  ];
  for (const value of refused) assert.equal(isFirstPartyMediaUrl(value, R2), false, JSON.stringify(value));
  for (const value of [null, undefined, 1, {}, ["/uploads/a.png"], ""]) assert.equal(isFirstPartyMediaUrl(value, R2), false, String(value));
});

test("an unusable R2 base accepts nothing absolute", () => {
  for (const base of ["", "   ", "not a url", "ftp://media.example/", "https://u:p@media.example", "https://media.example/?x=1"]) {
    assert.equal(isFirstPartyMediaUrl(`${base.replace(/\/$/, "")}/posts/a.png`, { R2_PUBLIC_BASE_URL: base } as NodeJS.ProcessEnv), false, base);
  }
});

test("clearing is allowed, a value already stored is kept, and anything else must be an upload", () => {
  for (const value of [null, undefined, ""]) assert.equal(memberMediaUrlAllowed(value, [], R2), true, String(value));
  assert.equal(memberMediaUrlAllowed("https://lh3.googleusercontent.com/a/x", [], R2), false);
  assert.equal(memberMediaUrlAllowed("https://lh3.googleusercontent.com/a/x", ["https://lh3.googleusercontent.com/a/x"], R2), true);
  // Only an exact match is kept: no prefix, case or whitespace variant of the stored value.
  assert.equal(memberMediaUrlAllowed("https://lh3.googleusercontent.com/a/x2", ["https://lh3.googleusercontent.com/a/x"], R2), false);
  assert.equal(memberMediaUrlAllowed("HTTPS://lh3.googleusercontent.com/a/x", ["https://lh3.googleusercontent.com/a/x"], R2), false);
  // An empty or non-string stored value keeps nothing.
  assert.equal(memberMediaUrlAllowed("https://tracker.example/a.png", ["", null, undefined, 3], R2), false);
  assert.equal(memberMediaUrlAllowed(42, [42], R2), false);
  assert.equal(memberMediaUrlsAllowed(["/uploads/a.png", "https://media.chefsire.test/posts/b.png"], [], R2), true);
  assert.equal(memberMediaUrlsAllowed(["/uploads/a.png", "https://tracker.example/b.png"], [], R2), false);
  assert.equal(memberMediaUrlsAllowed(["https://seed.example/b.png", "/uploads/a.png"], ["https://seed.example/b.png"], R2), true);
});
