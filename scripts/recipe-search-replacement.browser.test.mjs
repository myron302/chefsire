import assert from "node:assert/strict";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import test from "node:test";
import { chromium } from "playwright";

const dist = resolve("dist/public");
const index = resolve(dist, "index.html");
const mimeTypes = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml",
  ".woff2": "font/woff2", ".png": "image/png", ".webp": "image/webp",
};

function deferred() {
  let signal;
  const promise = new Promise(resolve => { signal = resolve; });
  return { promise, signal };
}

async function withDeadline(promise, label) {
  let id;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      id = setTimeout(() => reject(new Error("Did not observe " + label)), 12_000);
    })]);
  } finally {
    clearTimeout(id);
  }
}

async function serveFixture(terms) {
  assert.ok(existsSync(index), "Build the client before running this regression");
  const writes = [];
  const routes = new Map([["random", "Default fixture"], ...terms.map(term => [term, term + " fixture"])].map(([key, title]) => [
    key, { title, started: deferred(), release: deferred() },
  ]));
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method !== "GET" && req.method !== "HEAD") {
      writes.push(req.method + " " + url.pathname);
      res.writeHead(405).end();
      return;
    }
    let fixture;
    if (url.pathname === "/api/recipes/random") fixture = routes.get("random");
    else if (url.pathname === "/api/recipes/search") fixture = routes.get(url.searchParams.get("q"));
    if (fixture) {
      fixture.started.signal();
      void fixture.release.promise.then(() => {
        if (res.destroyed) return;
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
          ok: true, items: [{ id: fixture.title, title: fixture.title, instructions: "Mix and bake until done." }],
        }));
      });
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      res.writeHead(401, { "content-type": "application/json" }).end("{}");
      return;
    }
    const source = resolve(dist, "." + decodeURIComponent(url.pathname));
    if (source !== dist && !source.startsWith(dist + sep)) {
      res.writeHead(403).end();
      return;
    }
    const file = existsSync(source) && statSync(source).isFile() ? source : index;
    res.writeHead(200, { "content-type": mimeTypes[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  await new Promise((done, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", done);
  });
  return {
    origin: "http://127.0.0.1:" + server.address().port,
    writes,
    routes,
    async close() {
      for (const r of routes.values()) r.release.signal();
      const closed = new Promise(done => server.close(done));
      server.closeAllConnections();
      await closed;
    },
  };
}

async function runIsolated(terms, scenario) {
  const fixture = await serveFixture(terms);
  let browser;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.routeWebSocket("**/*", socket => socket.close());
    await context.route("**/*", route => {
      const req = route.request();
      return new URL(req.url()).origin === fixture.origin && ["GET", "HEAD"].includes(req.method())
        ? route.continue()
        : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    await page.goto(fixture.origin + "/recipes", { waitUntil: "domcontentloaded" });
    const field = page.getByRole("textbox", { name: "Search recipes", exact: true });
    const button = page.getByRole("button", { name: "Search", exact: true });
    const card = title => page.getByRole("heading", { level: 3, name: title, exact: true });
    const submit = async term => {
      await field.fill(term);
      await button.click();
      await page.getByRole("status").filter({ hasText: "Searching for “" + term + "”" }).waitFor();
    };
    const cancelled = term => page.waitForEvent("requestfailed", {
      predicate: req => {
        const u = new URL(req.url());
        if (u.origin !== fixture.origin) return false;
        return term === "random" ? u.pathname === "/api/recipes/random"
          : u.pathname === "/api/recipes/search" && u.searchParams.get("q") === term;
      },
      timeout: 12_000,
    });
    const started = term => withDeadline(fixture.routes.get(term).started.promise, term + " fixture request");
    const release = term => fixture.routes.get(term).release.signal();
    await started("random");
    await scenario({ started, release, submit, card, cancelled });
    assert.deepEqual(fixture.writes, [], "Loopback fixture must stay read-only");
  } finally {
    await browser?.close();
    await fixture.close();
  }
}

test("the first submit replaces a still-open default recipe load", { timeout: 65_000 }, async () => {
  await runIsolated(["Early Carrot"], async ({ submit, started, cancelled, release, card }) => {
    await Promise.all([cancelled("random"), started("Early Carrot"), submit("Early Carrot")]);
    release("Early Carrot");
    await card("Early Carrot fixture").waitFor();
    release("random");
    assert.equal(await card("Default fixture").count(), 0);
  });
});

test("a second submit replaces a still-open search and keeps only the last results", { timeout: 65_000 }, async () => {
  await runIsolated(["Older Lemon", "Latest Apple"], async ({ submit, started, cancelled, release, card }) => {
    await Promise.all([cancelled("random"), started("Older Lemon"), submit("Older Lemon")]);
    await Promise.all([cancelled("Older Lemon"), started("Latest Apple"), submit("Latest Apple")]);
    release("Latest Apple");
    await card("Latest Apple fixture").waitFor();
    release("Older Lemon");
    release("random");
    assert.equal(await card("Older Lemon fixture").count(), 0);
    assert.equal(await card("Default fixture").count(), 0);
  });
});
