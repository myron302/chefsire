import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The app builds JSX with Vite's automatic runtime; tsx's classic transform needs `React` in scope. Test-only shim.
(globalThis as { React?: typeof React }).React = React;
const { default: NotFound } = await import("./not-found");

test("the 404 page speaks to a visitor, not a developer, and offers a way home", () => {
  const html = renderToStaticMarkup(<NotFound />);
  assert.match(html, /404 Page Not Found/, "the heading other suites recognise a fall-through by");
  assert.doesNotMatch(html, /router|forget to add/i, "no developer copy");
  assert.match(html, /We couldn(&#x27;|')t find that page\./);
  assert.match(html, /<a href="\/"[^>]*>Go to the ChefSire home page<\/a>/);
});
