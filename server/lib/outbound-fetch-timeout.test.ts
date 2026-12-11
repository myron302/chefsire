/**
 * Every `fetch(...)` the server makes carries an abort signal, so no member's request can wait on another site forever.
 *
 * Fourteen calls had none (Google Places/Maps x5, Foursquare, TheCocktailDB x3, TheMealDB x2, Spoonacular, OpenFoodFacts and the recipe
 * providers), found on 2026-12-05 after the barcode lookup's made a CI suite fail at random (#1588, #1590). This is the guard that keeps
 * the class closed: it parses every server source file with the TypeScript compiler and fails on any call to `fetch` whose options do
 * not name a `signal`. Parsed, not grepped, so a call split over lines, a `return fetch(...)` or an aliased options object is judged by
 * what it is.
 *
 * What it does not prove: that the signal is a TIMEOUT. A call given some other signal passes here; the call sites use
 * `outboundSignal()` (server/lib/outbound-timeout.ts), and `lookup-upstream-timeout.test.ts` proves one end to end.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const ROOT = join(import.meta.dirname, "..");

/** Server code that runs in the server. Tests, their harnesses and one-off maintenance scripts are not on a member's request path. */
function serverSources(dir = ROOT): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (["node_modules", "test-support", "scripts", "__tests__"].includes(name)) continue;
      out.push(...serverSources(path));
    } else if (/\.(ts|mts|cts)$/.test(name) && !/\.(test|spec)\.[mc]?ts$/.test(name) && !name.endsWith(".d.ts")) {
      out.push(path);
    }
  }
  return out;
}

/** Calls to `fetch` (bare, or as `globalThis.fetch`) whose options argument does not visibly carry a `signal`. */
export function unboundedFetches(fileName: string, source: string): string[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isFetch = (ts.isIdentifier(callee) && callee.text === "fetch")
        || (ts.isPropertyAccessExpression(callee) && callee.name.text === "fetch" && ts.isIdentifier(callee.expression) && callee.expression.text === "globalThis");
      if (isFetch) {
        const options = node.arguments[1];
        const bounded = options !== undefined && ts.isObjectLiteralExpression(options)
          && options.properties.some((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText(sf) === "signal");
        if (!bounded) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          found.push(`${fileName}:${line + 1} ${node.getText(sf).replace(/\s+/g, " ").slice(0, 100)}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

test("G0 the check itself: it finds unbounded calls in every shape, and passes bounded ones", () => {
  const bad = [
    "await fetch(url);",
    "await fetch(url, { headers: {} });",
    "return fetch(`${a}/b`);",
    "const r = await fetch(\n  url,\n  { method: 'GET' },\n);",
    "await globalThis.fetch(url);",
    "const opts = { signal: s }; await fetch(url, opts);",
  ];
  for (const code of bad) assert.equal(unboundedFetches("x.ts", code).length, 1, code);
  const good = [
    "await fetch(url, { signal: AbortSignal.timeout(5) });",
    "await fetch(url, { headers: {}, signal: outboundSignal() });",
    "await fetch(\n  url,\n  {\n    signal,\n  },\n);",
    "const html = `<script>fetch(path)</script>`;", // a string handed to a browser is not a server call
    "await other.fetch(url);",
  ];
  for (const code of good) assert.deepEqual(unboundedFetches("x.ts", code), [], code);
});

test("G1 no server fetch(...) is left without a signal", () => {
  const files = serverSources();
  assert.ok(files.length > 200, `only ${files.length} server files found -- the walk stopped seeing the tree`);
  const found = files.flatMap((file) => unboundedFetches(relative(ROOT, file), readFileSync(file, "utf8")));
  assert.deepEqual(found, [], "an outbound fetch with no signal: pass { signal: outboundSignal() } (server/lib/outbound-timeout.ts)");
});

test("G2 an upstream body that stalls past the bound ends the member's response instead of leaving it open (Codex, #1591)", async () => {
  const { createServer } = await import("node:http");
  const { default: nodeFetch } = await import("node-fetch");
  const { outboundSignal, pipeUpstreamBody } = await import("./outbound-timeout");
  const held: Array<import("node:http").ServerResponse> = [];
  // Sends its headers and half an image, then never another byte: the timeout fires mid-body.
  const upstream = createServer((_req, res) => { res.writeHead(200, { "content-type": "image/png" }); res.write(Buffer.alloc(1024, 1)); held.push(res); });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
  const upstreamUrl = `http://127.0.0.1:${(upstream.address() as { port: number }).port}/photo`;
  // The proxy, exactly as /api/google/photo streams it.
  const proxy = createServer(async (_req, res) => {
    const r = await nodeFetch(upstreamUrl, { signal: outboundSignal(300) });
    res.setHeader("content-type", "image/png");
    pipeUpstreamBody(r.body, res);
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", () => resolve()));
  try {
    const started = Date.now();
    const outcome = await fetch(`http://127.0.0.1:${(proxy.address() as { port: number }).port}/`, { signal: AbortSignal.timeout(5_000) })
      .then((r) => r.arrayBuffer()).then(() => "ended", (error: Error) => (error.name === "TimeoutError" ? "HUNG" : "closed"));
    assert.notEqual(outcome, "HUNG", "the member's response was still open 5 s after the upstream timed out");
    assert.ok(Date.now() - started < 3_000, `took ${Date.now() - started} ms`);
  } finally {
    for (const res of held) res.destroy();
    upstream.closeAllConnections(); proxy.closeAllConnections();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
  }
});
