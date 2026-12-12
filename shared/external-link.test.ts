import test from "node:test";
import assert from "node:assert/strict";
import { externalHttpLink } from "./external-link";

test("http and https links pass, normalised by the URL parser", () => {
  assert.equal(externalHttpLink("https://www.zola.com/registry/ab"), "https://www.zola.com/registry/ab");
  assert.equal(externalHttpLink("  http://Blooms.example "), "http://blooms.example/");
  assert.equal(externalHttpLink("HTTPS://example.test/a?b=1#c"), "https://example.test/a?b=1#c");
});

test("every scheme that can run script or carry a document is refused, however it is spelled", () => {
  for (const value of [
    "javascript:alert(1)", "JavaScript:alert(1)", " javascript:alert(1)", "java\tscript:alert(1)", "java\nscript:alert(1)",
    "\u0000javascript:alert(1)", "javascript://example.test/%0Aalert(1)", "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)", "blob:https://chefsire.com/x", "file:///etc/passwd", "ftp://example.test/", "mailto:a@example.test",
  ]) {
    assert.equal(externalHttpLink(value), null, JSON.stringify(value));
  }
});

test("relative, empty, hostless, oversized and non-string values are refused", () => {
  for (const value of ["", "   ", "/registry", "//evil.test/x", "example.test", "https://", `https://example.test/${"a".repeat(2048)}`, null, undefined, 42, {}, ["https://example.test"]]) {
    assert.equal(externalHttpLink(value), null, JSON.stringify(value));
  }
});

test("a typed link with no scheme is read as https when it names a dotted host; any other scheme is still refused", async () => {
  const { typedExternalHttpLink } = await import("./external-link");
  assert.equal(typedExternalHttpLink("zola.com/registry/ab"), "https://zola.com/registry/ab");
  assert.equal(typedExternalHttpLink(" www.target.com/gift-registry "), "https://www.target.com/gift-registry");
  assert.equal(typedExternalHttpLink("https://www.amazon.com/wedding/x"), "https://www.amazon.com/wedding/x");
  for (const value of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,x", "Amazon", "my registry", "/registry", "//evil.test", "\\\\evil.test", "java\tscript:alert(1)", "", null]) {
    assert.equal(typedExternalHttpLink(value), null, JSON.stringify(value));
  }
});
