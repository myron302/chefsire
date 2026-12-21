import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "parse5";

/**
 * Every page of chefsire.com is this file, and Vite copies a classic `<script src>` into the build unchanged. So a script from
 * another host here runs on chefsire.com, as chefsire.com, for every visitor: it can call the API as the signed-in member, and
 * whoever controls that host can change what it does at any time. Until this test, the page loaded Replit's development banner
 * (`https://replit.com/public/js/replit-dev-banner.js`) in production -- a leftover of the Replit template, of no use outside it.
 *
 * Scripts must be same-origin. If a third-party script is ever genuinely needed, it is a decision to take on purpose (and
 * pin with Subresource Integrity), not a line in a template.
 *
 * The file is judged the way a browser reads it (Codex, #1815):
 *  - parsed by parse5, the HTML parser jsdom uses, with SCRIPTING ENABLED (parse5's default, and every visitor's browser).
 *    jsdom on its own parses with scripting disabled, so `<noscript><style></noscript><script src=…>` hid a live script inside
 *    a style element it never closed;
 *  - every URL resolved against the site, so spellings that look relative but are not (`/\other.host/x.js`, `//other.host`,
 *    `https:&#47;&#47;other.host`) are judged by where they go;
 *  - no `<base>`, which would move every relative URL somewhere else.
 */
const SITE = "https://chefsire.com";

type Attr = { name: string; value: string; prefix?: string };
type Node = { nodeName: string; tagName?: string; value?: string; attrs?: Attr[]; childNodes?: Node[]; content?: Node };
/** Attributes are kept as a LIST, never keyed by name: SVG's `href` and `xlink:href` share a local name (Codex, #1815). */
type Element = { tag: string; attrs: Attr[]; text: string };

/** Every element, as a scripting-enabled browser parses the page (template contents included, to be conservative). */
function elements(html: string): Element[] {
  const out: Element[] = [];
  const walk = (n: Node) => {
    if (n.tagName) {
      const text = (n.childNodes ?? []).filter((c) => c.nodeName === "#text").map((c) => c.value ?? "").join("");
      out.push({ tag: n.tagName.toLowerCase(), attrs: n.attrs ?? [], text });
    }
    for (const c of n.childNodes ?? []) walk(c);
    if (n.content) walk(n.content);
  };
  walk(parse(html, { scriptingEnabled: true }) as unknown as Node);
  return out;
}

const attr = (e: Element, name: string) => e.attrs.find((a) => !a.prefix && a.name.toLowerCase() === name)?.value;
const describe = (e: Element) => `<${e.tag} ${e.attrs.map((a) => `${a.prefix ? a.prefix + ":" : ""}${a.name}="${a.value}"`).join(" ")}>`;
/** EVERY src or href the element carries, in any namespace, each resolved as the browser would. None can hide behind another. */
const urlAttrs = (e: Element) => e.attrs.filter((a) => ["src", "href"].includes(a.name.toLowerCase()));
const urlsOf = (e: Element) => urlAttrs(e).map((a) => new URL(a.value, `${SITE}/`));
const loadsScript = (e: Element) => {
  const rel = (attr(e, "rel") ?? "").toLowerCase().split(/\s+/);
  return e.tag === "script" || (e.tag === "link" && (rel.includes("modulepreload") || (rel.includes("preload") && attr(e, "as")?.toLowerCase() === "script")));
};

/** The failures for one page; empty means it passes. Shared by the real page and the fixtures that prove the check bites. */
function problems(html: string): string[] {
  const all = elements(html);
  const found: string[] = [];
  if (!all.some((e) => e.tag === "script")) found.push("no script found at all");
  for (const e of all) {
    if (e.tag === "base") found.push(`a <base> moves every relative URL: ${describe(e)}`);
    // Anything that embeds another document, or runs code without a <script> element (Codex, #1815: an iframe's srcdoc).
    if (["iframe", "frame", "frameset", "object", "embed", "portal", "fencedframe"].includes(e.tag)) found.push(`embedded document: ${describe(e)}`);
    for (const a of e.attrs) {
      if (a.name.toLowerCase() === "srcdoc") found.push(`srcdoc document: ${describe(e)}`);
      if (/^on/i.test(a.name)) found.push(`inline event handler: ${describe(e)}`);
      if (/^\s*(?:javascript|data|vbscript):/i.test(a.value.replace(/[\u0000-\u001f]/g, "")) && ["src", "href", "action", "formaction", "data"].includes(a.name.toLowerCase())) found.push(`script or data URL: ${describe(e)}`);
    }
    if (e.tag === "meta" && /refresh/i.test(attr(e, "http-equiv") ?? "")) found.push(`meta refresh: ${describe(e)}`);
    if (e.tag === "script" && (urlAttrs(e).length === 0 || e.text.trim())) found.push(`inline script: ${describe(e)}`);
    for (const url of urlsOf(e)) {
      if (loadsScript(e) && url.origin !== SITE) found.push(`script from another origin: ${describe(e)}`);
      else if (![SITE, "https://fonts.googleapis.com", "https://fonts.gstatic.com"].includes(url.origin)) found.push(`other host: ${describe(e)}`);
    }
  }
  return found;
}

test("index.html loads scripts only from chefsire.com, and contacts no other host than Google Fonts", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.deepEqual(problems(html), []);
  // Not vacuous: the page's own entry script and both font hosts are seen.
  const urls = elements(html).flatMap(urlsOf).map((u) => u.origin);
  assert.ok(urls.includes("https://fonts.googleapis.com") && urls.includes("https://fonts.gstatic.com"));
  assert.ok(elements(html).some((e) => e.tag === "script" && attr(e, "src") === "/src/main.tsx"));
});

test("each way of sneaking a script in is caught", () => {
  const page = (extra: string) => `<!doctype html><html><head><title>t</title></head><body><script type="module" src="/src/main.tsx"></script>${extra}</body></html>`;
  assert.deepEqual(problems(page("")), [], "the clean fixture passes");
  for (const extra of [
    `<script src="https://replit.com/public/js/replit-dev-banner.js"></script>`,
    `<script src="/\\other.example/x.js"></script>`,
    `<script src="\\\\other.example/x.js"></script>`,
    `<script src="//other.example/x.js"></script>`,
    `<script src="https:&#47;&#47;other.example/x.js"></script>`,
    `<link rel="modulepreload" href="https:&#47;&#47;other.example/m.js">`,
    `<link rel="preload" as="script" href="https://other.example/p.js">`,
    `<noscript><style></noscript><script src="https://other.example/x.js"></script>`,
    `<svg><script src="/ignored.js" href="https://other.example/x.js" xlink:href="/safe.js"></script></svg>`,
    `<svg><script xlink:href="https://other.example/x.js"></script></svg>`,
    `<svg><script href="https:&#47;&#47;other.example/x.js"></script></svg>`,
    `<script src="/src/main.tsx">fetch("/api/me")</script>`,
    `<base href="https://other.example/">`,
    `<script>fetch("/api/me")</script>`,
    `<img src="https://tracker.example/p.gif">`,
    `<iframe srcdoc="<script src='https://other.example/x.js'></script>"></iframe>`,
    `<iframe src="/same-origin-page"></iframe>`,
    `<object data="/x.svg"></object>`,
    `<embed src="/x.svg">`,
    `<img src="/ok.png" onerror="import('https://other.example/x.js')">`,
    `<body onload="1">`,
    `<a href="javascript:import('https://other.example/x.js')">x</a>`,
    `<a href="java\tscript:alert(1)">x</a>`,
    `<meta http-equiv="refresh" content="0;url=https://other.example/">`,
  ]) assert.notDeepEqual(problems(page(extra)), [], extra);
});
