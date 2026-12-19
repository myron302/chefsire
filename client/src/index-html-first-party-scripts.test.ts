import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * Every page of chefsire.com is this file, and Vite copies a classic `<script src>` into the build unchanged. So a script from
 * another host here runs on chefsire.com, as chefsire.com, for every visitor: it can call the API as the signed-in member, and
 * whoever controls that host can change what it does at any time. Until this test, the page loaded Replit's development banner
 * (`https://replit.com/public/js/replit-dev-banner.js`) in production -- a leftover of the Replit template, of no use outside it.
 *
 * Scripts must be same-origin. If a third-party script is ever genuinely needed, it is a decision to take on purpose (and
 * pin with Subresource Integrity), not a line in a template.
 */
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("index.html loads no script from another host", () => {
  const scripts = [...html.matchAll(/<script\b[^>]*>/gi)].map((m) => m[0]);
  assert.ok(scripts.length > 0, "the entry script is found, so this check is not vacuous");
  for (const tag of scripts) {
    const src = /\bsrc\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1];
    assert.ok(src, `every script is loaded from a file, none inline: ${tag}`);
    assert.match(src, /^\/(?!\/)/, `script must be same-origin (a root-relative path): ${tag}`);
  }
  assert.doesNotMatch(html, /replit\.com/i);
});

test("the only other host index.html contacts is Google Fonts, for stylesheets and font files", () => {
  const hosts = new Set([...html.matchAll(/\b(?:src|href)\s*=\s*["'](?:https?:)?\/\/([^/"']+)/gi)].map((m) => m[1].toLowerCase()));
  assert.deepEqual([...hosts].sort(), ["fonts.googleapis.com", "fonts.gstatic.com"]);
});
