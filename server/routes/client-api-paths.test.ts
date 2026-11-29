/**
 * Every API call the client makes has to reach a route the server actually serves.
 *
 * Two shipped bugs in one week were the same bug. The drink builders saved to `/api/custom-drinks` (#1514) and
 * the shopping list looked barcodes up at `/api/products/barcode/:code` (#1515). Neither path is mounted, so
 * every save vanished and every scanned item went into the list as "Product 0123…" instead of its name. The
 * server returns the SPA's own page or a 404, nobody sees an error, and nothing in CI could notice, because no
 * test ever asked whether the address a page calls exists.
 *
 * This one does, against the REAL assembled router rather than a list of paths kept by hand. It reads every
 * `fetch(...)` and `apiRequest(...)` in client/src with a literal `/api/...` address, works out the method, and
 * asks Express itself whether something would handle it. A route that is written but never mounted fails here,
 * which is exactly the shape that bit both times: the handler existed, the wiring did not.
 *
 * What it can and cannot know is kept honest:
 *  - a placeholder that fills a whole segment is tried as an id, and also as every literal segment any route
 *    declares, because `/campaigns/${id}/${action}` is served if ANY action exists there;
 *  - a placeholder glued onto text (`/recommended${query}`) is a query suffix and ends the path;
 *  - a method computed at runtime is accepted if any method serves the path.
 * A call is only DEAD when no substitution and no method could make it reach a handler.
 */
import "../test-support/auth-test-env";
import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

process.env.DATABASE_URL ||= "postgres://u:p@127.0.0.1:5432/client_api_paths_unused_test";
const { default: api } = await import("./index");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLIENT = join(ROOT, "client", "src");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

/**
 * Calls that are known not to resolve, each with the reason it is allowed to stay that way. Adding to this list
 * is a decision, not a fix: a new entry needs a reason a reviewer would accept.
 */
const KNOWN_UNSERVED: Record<string, string> = {
  "POST /api/ocr/receipt":
    "server/routes/ocr.ts exists and is never mounted. Mounting it starts Google Cloud Vision calls, which are " +
    "billed per image, so wiring the receipt scanner up is Myron's decision to spend, not a bug fix.",
  "GET /api/restaurants/x1/details":
    "server/routes/restaurants.ts exists and is never mounted. Mounting it starts Foursquare API calls, which are " +
    "billed. usePlaceDetails only takes this path when the place source is 'fsq'; the Google path is separate.",
};

type Layer = { match?: (p: string) => boolean; route?: { path: string | string[]; methods: Record<string, boolean> }; handle?: { stack?: Layer[] }; path?: string };

function served(stack: Layer[], method: string, path: string): boolean {
  for (const layer of stack) {
    if (!layer.match || !layer.match(path)) continue;
    if (layer.route) {
      if (layer.route.methods[method.toLowerCase()] || layer.route.methods._all) return true;
      continue;
    }
    if (layer.handle?.stack) {
      const rest = path.slice((layer.path ?? "").length) || "/";
      if (served(layer.handle.stack, method, rest)) return true;
    }
  }
  return false;
}

const literals = new Set<string>();
(function collect(stack: Layer[]) {
  for (const layer of stack) {
    const paths = layer.route ? ([] as string[]).concat(layer.route.path) : [];
    for (const p of paths) for (const seg of String(p).split("/")) if (seg && !seg.startsWith(":") && !/[*()]/.test(seg)) literals.add(seg);
    if (layer.handle?.stack) collect(layer.handle.stack);
  }
})((api as any).stack);

function resolves(method: string | null, path: string): boolean {
  const methods = method ? [method] : METHODS;
  if (methods.some((m) => served((api as any).stack, m, path))) return true;
  const parts = path.split("/");
  const holes = parts.map((p, i) => (p === "x1" ? i : -1)).filter((i) => i >= 0);
  if (holes.length === 0) return false;
  if (holes.length > 2) return true; // too many to enumerate; not evidence of a dead call
  const words = ["x1", ...literals];
  const attempt = (k: number, cur: string[]): boolean =>
    k === holes.length
      ? methods.some((m) => served((api as any).stack, m, cur.join("/")))
      : words.some((w) => { const next = [...cur]; next[holes[k]] = w; return attempt(k + 1, next); });
  return attempt(0, parts);
}

function pathOf(n: ts.Node): string | null {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (!ts.isTemplateExpression(n)) return null;
  let text = n.head.text;
  for (const span of n.templateSpans) {
    const wholeSegment = text.endsWith("/") && /^($|[/?])/.test(span.literal.text);
    if (!wholeSegment) return text;
    text += "x1" + span.literal.text;
  }
  return text;
}

function methodOf(opts: ts.Node | undefined): string | null {
  if (!opts) return "GET";
  if (!ts.isObjectLiteralExpression(opts)) return null;
  for (const p of opts.properties) {
    if (ts.isSpreadAssignment(p)) return null;
    if (ts.isShorthandPropertyAssignment(p) && p.name.getText() === "method") return null;
    if (ts.isPropertyAssignment(p) && p.name.getText() === "method") {
      return ts.isStringLiteral(p.initializer) || ts.isNoSubstitutionTemplateLiteral(p.initializer)
        ? p.initializer.text.toUpperCase()
        : null;
    }
  }
  return "GET";
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

type Call = { key: string; where: string };
function clientCalls(): Call[] {
  const calls: Call[] = [];
  for (const file of sourceFiles(CLIENT)) {
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        const callee = n.expression.getText(sf);
        let raw: string | null = null;
        let method: string | null = "GET";
        if (callee === "fetch" && n.arguments[0]) {
          raw = pathOf(n.arguments[0]);
          method = methodOf(n.arguments[1]);
        } else if (callee === "apiRequest" && n.arguments.length >= 2) {
          method = ts.isStringLiteral(n.arguments[0]) ? n.arguments[0].text.toUpperCase() : null;
          raw = pathOf(n.arguments[1]);
        }
        if (raw && raw.startsWith("/api/")) {
          const path = raw.slice(4).split("?")[0].replace(/\/$/, "") || "/";
          if (!resolves(method, path)) {
            calls.push({
              key: `${method ?? "?"} /api${path}`,
              where: `${relative(CLIENT, file)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`,
            });
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return calls;
}

test("the resolver can tell a served route from an unserved one", () => {
  // Without this, an empty router or a resolver that always says no would make the real test pass on nothing.
  assert.equal(served((api as any).stack, "GET", "/lookup/0123456789012"), true, "the barcode lookup is served");
  assert.equal(served((api as any).stack, "POST", "/drinks/custom-drinks"), true, "the drink create route is served");
  assert.equal(served((api as any).stack, "GET", "/drinks/custom-drinks"), false, "the method is part of the answer");
  assert.equal(served((api as any).stack, "GET", "/products/barcode/0123456789012"), false, "#1515's old path is not");
  assert.equal(served((api as any).stack, "POST", "/custom-drinks"), false, "#1514's old path is not");
});

test("every API call in the client reaches a route the server serves", () => {
  const unserved = clientCalls();
  const unexpected = unserved.filter((c) => !(c.key in KNOWN_UNSERVED));
  assert.deepEqual(
    unexpected.map((c) => `${c.key}  <- ${c.where}`),
    [],
    "these calls can never succeed: the address is not mounted on the server",
  );
});

test("every known exception is still real, so the list cannot rot", () => {
  // An entry whose call has since been fixed or removed would sit here excusing nothing, and the next person
  // to add a real dead call would see a list and assume exceptions are normal.
  const live = new Set(clientCalls().map((c) => c.key));
  for (const key of Object.keys(KNOWN_UNSERVED)) {
    assert.ok(live.has(key), `${key} is listed as a known exception but no longer occurs; remove it`);
  }
});
