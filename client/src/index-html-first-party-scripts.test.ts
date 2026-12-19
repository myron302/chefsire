import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

/**
 * Every page of chefsire.com is this file, and Vite copies a classic `<script src>` into the build unchanged. So a script from
 * another host here runs on chefsire.com, as chefsire.com, for every visitor: it can call the API as the signed-in member, and
 * whoever controls that host can change what it does at any time. Until this test, the page loaded Replit's development banner
 * (`https://replit.com/public/js/replit-dev-banner.js`) in production -- a leftover of the Replit template, of no use outside it.
 *
 * Scripts must be same-origin. If a third-party script is ever genuinely needed, it is a decision to take on purpose (and
 * pin with Subresource Integrity), not a line in a template.
 *
 * The file is parsed as a browser parses it and every URL is resolved against the site, as a browser resolves it, so spellings
 * that look relative but are not (`/\other.host/x.js`, `//other.host`, `https:&#47;&#47;other.host`) are judged by where they
 * actually go (Codex, #1815).
 */
const SITE = "https://chefsire.com";
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const doc = new JSDOM(html, { url: `${SITE}/` }).window.document;

/** Every URL the page names in a src or href, resolved exactly as the browser would. */
function resolvedUrls(selector: string): { tag: string; url: URL }[] {
  return [...doc.querySelectorAll(selector)].flatMap((el) =>
    ["src", "href"].filter((a) => el.hasAttribute(a)).map((a) => ({ tag: el.outerHTML, url: new URL(el.getAttribute(a)!, doc.baseURI) })));
}

test("index.html loads no script from another host", () => {
  const scripts = [...doc.querySelectorAll("script")];
  assert.ok(scripts.length > 0, "the entry script is found, so this check is not vacuous");
  for (const s of scripts) assert.ok(s.hasAttribute("src"), `every script is loaded from a file, none inline: ${s.outerHTML}`);
  // Scripts, and anything that fetches a module or script ahead of time.
  const loaded = resolvedUrls('script, link[rel~="modulepreload" i], link[rel~="preload" i][as="script" i]');
  for (const { tag, url } of loaded) assert.equal(url.origin, SITE, `must be same-origin: ${tag}`);
  assert.doesNotMatch(html, /replit\.com/i);
});

test("the only other host index.html contacts is Google Fonts, for stylesheets and font files", () => {
  const hosts = new Set(resolvedUrls("[src], [href]").map(({ url }) => url.origin).filter((o) => o !== SITE));
  assert.deepEqual([...hosts].sort(), ["https://fonts.googleapis.com", "https://fonts.gstatic.com"]);
});

test("the check resolves URLs the way a browser does (each spelling here leaves the site)", () => {
  for (const spelling of ["/\\other.example/x.js", "//other.example/x.js", "https:&#47;&#47;other.example/x.js", "\\\\other.example/x.js"]) {
    const probe = new JSDOM(`<script src="${spelling}"></script>`, { url: `${SITE}/` }).window.document;
    const s = probe.querySelector("script")!;
    assert.notEqual(new URL(s.getAttribute("src")!, probe.baseURI).origin, SITE, spelling);
  }
});
