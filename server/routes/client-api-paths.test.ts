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

/** Calls this test cannot read statically, each keyed without its line number so edits nearby do not churn it. */
const KNOWN_UNSUPPORTED = new Set<string>([
  // The caller passes a route suffix such as "/billing/payments" into a shared helper, so the endpoint is chosen
  // at runtime. These routes are NOT checked by this scan; the server-side catering HTTP suites exercise them.
  "? /api/catering/bookings/…  <- components/catering/BookingBilling.tsx",
  "? /api/catering/bookings/…  <- components/catering/BookingCloseout.tsx",
  "? /api/catering/bookings/…  <- components/catering/BookingExecution.tsx",
  "? /api/catering/bookings/…  <- pages/services/catering-booking-workspace.tsx",
  // The action segment is a function parameter, so its values are invisible here. Some action exists at that
  // position, so the call is not provably dead -- but which ones the client sends is not checked by this scan.
  "POST /api/catering/bookings/x1/x1  <- components/catering/BookingManager.tsx",
  "POST /api/drinks/creator-dashboard/campaign-actions/x1/x1  <- components/drinks/CampaignActionCenterSection.tsx",
  "POST /api/drinks/campaigns/x1/experiments/x1/x1  <- components/drinks/CampaignFixExperimentsSection.tsx",
  "POST /api/drinks/campaigns/x1/unlock-controls/x1  <- components/drinks/CampaignUnlockControls.tsx",
  "POST /api/drinks/collaborations/x1/x1  <- pages/drinks/creator-dashboard.tsx",
]);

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



/**
 * The statically known values an interpolated expression can take, or null when it is opaque.
 *
 * Codex on #1515: trying every route literal at a placeholder validated actions the client cannot send.
 * `CampaignPinButton` interpolates only `isPinned ? "unpin" : "pin"`, and the old resolver accepted it by
 * substituting `follow`, so deleting both pin handlers left the check green. A conditional of literals is read
 * for exactly its alternatives, and every one of them has to be served, because the client can send each.
 */
/**
 * Every literal segment any route declares. Used in one direction only: an opaque placeholder that fails as an id
 * is downgraded to UNSUPPORTED if some literal there would be served, because the variable might hold that
 * action. It never makes a call count as served -- that is what let `follow` stand in for `pin`. And if no
 * literal at all would be served there, the call is DEAD: no value of that variable can reach a handler, which
 * is exactly how `/api/products/barcode/${code}` is caught.
 */
const routeLiterals = new Set<string>();
(function collect(stack: Layer[]) {
  for (const layer of stack) {
    const paths = layer.route ? ([] as string[]).concat(layer.route.path) : [];
    for (const p of paths) for (const seg of String(p).split("/")) if (seg && !seg.startsWith(":") && !/[*()]/.test(seg)) routeLiterals.add(seg);
    if (layer.handle?.stack) collect(layer.handle.stack);
  }
})((api as any).stack);

function someValueCouldServe(methods: string[], path: string): boolean {
  const parts = path.split("/");
  const holes = parts.map((p, i) => (p === "x1" ? i : -1)).filter((i) => i >= 0);
  if (holes.length === 0 || holes.length > 2) return holes.length > 2;
  const words = ["x1", ...routeLiterals];
  const attempt = (k: number, cur: string[]): boolean =>
    k === holes.length
      ? methods.some((m) => served((api as any).stack, m, cur.join("/")))
      : words.some((w) => { const next = [...cur]; next[holes[k]] = w; return attempt(k + 1, next); });
  return attempt(0, parts);
}

function alternativesOf(e: ts.Expression): string[] | null {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) e = e.expression;
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
  if (ts.isConditionalExpression(e)) {
    const a = alternativesOf(e.whenTrue);
    const b = alternativesOf(e.whenFalse);
    return a && b ? [...a, ...b] : null;
  }
  return null;
}

/**
 * Whether an interpolation glued onto the path can only ever add a query string. Most glued values here are
 * exactly that -- `const search = params.size ? `?${params}` : ""` -- and they are read by following the
 * identifier to its declaration in the same file. Anything that cannot be shown to start with `?` (or be empty)
 * stays unsupported: `${path}` holding `/billing/payments` is the case Codex named, and it is not a query.
 */
function isQuerySuffix(e: ts.Expression, sf: ts.SourceFile, depth = 0): boolean {
  if (depth > 4) return false;
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) e = e.expression;
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text === "" || e.text.startsWith("?");
  if (ts.isTemplateExpression(e)) return e.head.text.startsWith("?");
  if (ts.isConditionalExpression(e)) return isQuerySuffix(e.whenTrue, sf, depth + 1) && isQuerySuffix(e.whenFalse, sf, depth + 1);
  if (ts.isIdentifier(e)) {
    // The lookup is by name across the whole file, so it could find a same-named variable in another function.
    // Rather than guess which one is in scope, it only trusts a name declared exactly once in the file: two
    // declarations mean the answer is not knowable here, and not knowable is unsupported, never "query".
    const found: ts.Expression[] = [];
    let declarations = 0;
    const look = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === e.text) {
        declarations++;
        if (n.initializer) found.push(n.initializer);
      }
      if (
        (ts.isParameter(n) || ts.isBindingElement(n) || ts.isImportClause(n) || ts.isImportSpecifier(n) ||
          ts.isNamespaceImport(n) || ts.isImportEqualsDeclaration(n) || ts.isFunctionDeclaration(n) ||
          ts.isFunctionExpression(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n) ||
          ts.isEnumDeclaration(n) || ts.isModuleDeclaration(n)) &&
        n.name && ts.isIdentifier(n.name) && n.name.text === e.text
      ) declarations++;
      ts.forEachChild(n, look);
    };
    look(sf);
    return declarations === 1 && found.length === 1 ? isQuerySuffix(found[0], sf, depth + 1) : false;
  }
  return false;
}

/** One request shape: the literal path with each interpolation either fixed to a known value or an opaque id. */
type Shape = { path: string; opaque: boolean };
/**
 * The concrete paths a template can produce, or `{ unsupported }` with the reason it cannot be read.
 *
 * Codex on #1515: an interpolation glued onto text is not necessarily a query suffix.
 * `/api/catering/bookings/${bookingId}${path}`, where `path` is `/billing/payments`, was cut back to
 * `/api/catering/bookings/` and then validated against the bookings LIST route, so the mutation endpoints
 * behind it counted as checked even if they vanished. Text after a `?` is a query string and is dropped;
 * any other glued interpolation makes the call unsupported, never silently shortened.
 */
function shapesOf(n: ts.Node, sf: ts.SourceFile): Shape[] | { unsupported: string } | null {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return [{ path: n.text, opaque: false }];
  if (!ts.isTemplateExpression(n)) return null;
  let shapes: Shape[] = [{ path: n.head.text, opaque: false }];
  for (const span of n.templateSpans) {
    const inQuery = shapes[0].path.includes("?");
    if (inQuery) { shapes = shapes.map((sh) => ({ ...sh, path: sh.path + "q" + span.literal.text })); continue; }
    const known = alternativesOf(span.expression);
    if (known) {
      shapes = shapes.flatMap((sh) => known.map((v) => ({ ...sh, path: sh.path + v + span.literal.text })));
      continue;
    }
    const wholeSegment = shapes[0].path.endsWith("/") && /^($|[/?])/.test(span.literal.text);
    if (!wholeSegment) {
      if (isQuerySuffix(span.expression, sf)) { shapes = shapes.map((sh) => ({ ...sh, path: sh.path + "?q" + span.literal.text })); continue; }
      return { unsupported: `\${${span.expression.getText(sf)}} is glued to the path, so its value decides the route` };
    }
    shapes = shapes.map((sh) => ({ path: sh.path + "x1" + span.literal.text, opaque: true }));
  }
  return shapes;
}

/** The method, or null when it is computed at runtime. */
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

/** The query key, as the default fetcher joins it, when a useQuery call has no queryFn of its own. */
function defaultFetcherKey(call: ts.CallExpression): ts.Node | null {
  const opts = call.arguments[0];
  if (!opts || !ts.isObjectLiteralExpression(opts)) return null;
  let key: ts.Expression | null = null;
  for (const p of opts.properties) {
    if (ts.isSpreadAssignment(p)) return null; // a spread could carry a queryFn
    const name = p.name && ts.isStringLiteral(p.name) ? p.name.text : p.name?.getText();
    if (name === "queryFn") return null; // its own fetcher: the key is only a cache key
    if (ts.isPropertyAssignment(p) && name === "queryKey") key = p.initializer;
  }
  while (key && (ts.isAsExpression(key) || ts.isParenthesizedExpression(key))) key = key.expression;
  if (!key || !ts.isArrayLiteralExpression(key) || key.elements.length === 0) return null;
  // queryKey.join("/"): rebuild it as a template the shape reader understands.
  const first = key.elements[0];
  const head = ts.isTemplateExpression(first) ? first.head.text :
    ts.isStringLiteralLike(first) ? first.text : "";
  if (!head.startsWith("/api/")) return null;
  const rest = key.elements.slice(1);
  if (rest.length === 0) return first;
  const spans = rest.map((el, i) =>
    ts.factory.createTemplateSpan(
      el as ts.Expression,
      i === rest.length - 1 ? ts.factory.createTemplateTail("") : ts.factory.createTemplateMiddle("/"),
    ),
  );
  if (ts.isTemplateExpression(first)) {
    // Append the join separator to the original tail, keeping the interpolated segments.
    const prefix = [...first.templateSpans];
    const tail = prefix.pop()!;
    prefix.push(ts.factory.createTemplateSpan(tail.expression, ts.factory.createTemplateMiddle(tail.literal.text + "/")));
    return ts.factory.createTemplateExpression(first.head, [...prefix, ...spans]);
  }
  return ts.factory.createTemplateExpression(ts.factory.createTemplateHead(head + "/"), spans);
}

type Finding = { key: string; where: string; reason?: string };
type Scan = { dead: Finding[]; unsupported: Finding[]; served: number };
function scanClient(files = sourceFiles(CLIENT), read = (file: string) => readFileSync(file, "utf8")): Scan {
  const out: Scan = { dead: [], unsupported: [], served: 0 };
  for (const file of files) {
    const sf = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        const callee = n.expression.getText(sf);
        let target: ts.Node | null = null;
        let method: string | null = "GET";
        if (callee === "fetch" && n.arguments[0]) {
          target = n.arguments[0];
          method = methodOf(n.arguments[1]);
        } else if (callee === "apiRequest" && n.arguments.length >= 2) {
          method = ts.isStringLiteral(n.arguments[0]) ? n.arguments[0].text.toUpperCase() : null;
          target = n.arguments[1];
        } else if (callee === "useQuery" || callee === "useSuspenseQuery") {
          // Codex on #1515: a query with no queryFn is fetched by the default fetcher at queryKey.join("/"),
          // and this visitor could not see one. That hid a real dead call -- AddItemForm asked for /api/user.
          target = defaultFetcherKey(n);
          method = "GET";
        }
        const where = `${relative(CLIENT, file)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
        const raw = target ? (target.pos >= 0 ? target.getText(sf) : "") : "";
        const shapes = target ? shapesOf(target, sf) : null;
        if (shapes && !Array.isArray(shapes)) {
          const literalHead = ts.isTemplateExpression(target!) ? target!.head.text : "";
          if (literalHead.startsWith("/api/")) out.unsupported.push({ key: `${method ?? "?"} ${literalHead}…`, where, reason: shapes.unsupported });
        } else if (shapes && shapes[0].path.startsWith("/api/")) {
          const methods = method ? [method] : METHODS;
          const paths = shapes.map((sh) => sh.path.slice(4).split("?")[0].replace(/\/$/, "") || "/");
          // Every concrete request the client can send has to reach a handler. With a computed method, each
          // path has to be served by SOME method, which is the most that can be known without running it.
          const missing = paths.filter((p) => !methods.some((m) => served((api as any).stack, m, p)));
          if (missing.length === 0) out.served++;
          else if (shapes.some((sh) => sh.opaque) && missing.every((p) => someValueCouldServe(methods, p))) {
            out.unsupported.push({ key: `${method ?? "?"} /api${missing[0]}`, where, reason: "an action held in a variable, and some action exists there" });
          } else out.dead.push({ key: `${method ?? "?"} /api${missing[0]}`, where });
          void raw;
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out;
}

test("the resolver can tell a served route from an unserved one", () => {
  // Without this, an empty router or a resolver that always says no would make the real test pass on nothing.
  assert.equal(served((api as any).stack, "GET", "/lookup/0123456789012"), true, "the barcode lookup is served");
  assert.equal(served((api as any).stack, "POST", "/drinks/custom-drinks"), true, "the drink create route is served");
  assert.equal(served((api as any).stack, "GET", "/drinks/custom-drinks"), false, "the method is part of the answer");
  assert.equal(served((api as any).stack, "GET", "/products/barcode/0123456789012"), false, "#1515's old path is not");
  assert.equal(served((api as any).stack, "POST", "/custom-drinks"), false, "#1514's old path is not");
});

test("default queries join the key as a GET and custom fetchers own their keys", () => {
  const result = scanClient(["fixture.ts"], () => [
    'useQuery({ queryKey: [`/api/missing-fixture/${id}`, "details"] as const })',
    'useSuspenseQuery({ queryKey: ["/api/missing-fixture", "list"] })',
    'useQuery({ queryKey: ["/api/cache-only"], queryFn: load })',
  ].join("\n"));
  assert.deepEqual(result.dead.map((c) => c.key), [
    "GET /api/missing-fixture/x1/details",
    "GET /api/missing-fixture/list",
  ]);
});

test("a destructured binding can shadow a query suffix", () => {
  const result = scanClient(["fixture.ts"], () =>
    'const suffix = "?page=1"; function load({ suffix }) { fetch(`/api/recipes${suffix}`); }');
  assert.equal(result.unsupported.length, 1);
  assert.equal(result.served, 0);
});

const scan = scanClient();

test("every API call in the client reaches a route the server serves", () => {
  const unexpected = scan.dead.filter((c) => !(c.key in KNOWN_UNSERVED));
  assert.deepEqual(
    unexpected.map((c) => `${c.key}  <- ${c.where}`),
    [],
    "these calls can never succeed: no handler serves at least one request the client can send",
  );
  assert.ok(scan.served > 400, `the scan read ${scan.served} served calls; far fewer means the reader broke, not the client`);
});

test("calls this test cannot read are named, not passed", () => {
  // A call whose route is decided by a value glued into the path cannot be checked statically. Counting it as
  // checked is what let the catering mutations look covered. Each one is listed with its reason so a reviewer
  // can see the size of the blind spot, and a NEW one fails here until someone either makes it readable or
  // adds it to the list with a reason.
  const unexpected = scan.unsupported.filter((c) => !KNOWN_UNSUPPORTED.has(`${c.key}  <- ${c.where.replace(/:\d+$/, "")}`));
  assert.deepEqual(
    unexpected.map((c) => `${c.key}  <- ${c.where.replace(/:\d+$/, "")}   (${c.reason})`),
    [],
    "a new call this test cannot read: make the path statically readable, or add it to KNOWN_UNSUPPORTED with a reason",
  );
});

test("every listed unsupported call still occurs, so that list cannot rot either", () => {
  const live = new Set(scan.unsupported.map((c) => `${c.key}  <- ${c.where.replace(/:\d+$/, "")}`));
  for (const key of KNOWN_UNSUPPORTED) assert.ok(live.has(key), `${key} is listed as unsupported but no longer occurs; remove it`);
});

test("every known exception is still real, so the list cannot rot", () => {
  // An entry whose call has since been fixed or removed would sit here excusing nothing, and the next person
  // to add a real dead call would see a list and assume exceptions are normal.
  const live = new Set(scan.dead.map((c) => c.key));
  for (const key of Object.keys(KNOWN_UNSERVED)) {
    assert.ok(live.has(key), `${key} is listed as a known exception but no longer occurs; remove it`);
  }
});
