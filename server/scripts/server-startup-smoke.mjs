#!/usr/bin/env node
// server/scripts/server-startup-smoke.mjs
//
// Starts the production server bundle exactly as Plesk/Passenger does (`node server/dist/index.js`), once with
// NODE_ENV=test and once with NODE_ENV=production, and in each mode checks that it serves the site, not only that
// it answers /healthz. Fails if the process exits first, never becomes healthy, or serves the wrong thing.
//
// Why this exists: on Dec 13 2026 a directory import (`nodemailer/lib/addressparser`) passed every test,
// because the suites run through tsx, which resolves directory imports. The production bundle is ESM with
// packages left external, and Node's ESM loader refuses a directory import, so the deployed server died at
// startup and chefsire.com returned 500. Nothing in CI ever started the built server. This does.
//
// Why production mode too (added 2026-12-18): production runs with NODE_ENV=production, and the boot path
// branches on it (the JWT configuration check refuses to start without a real secret, request logging, error
// detail). A crash on a production-only branch passed the NODE_ENV=test start, so it is started both ways.
//
// Why the site and not just /healthz (added 2026-12-18): /healthz answers 200 while every page says "Client
// bundle not found", if the server cannot find dist/public from where it runs. The render smoke check in CI
// serves dist/public from its own small HTTP server, so before this nothing checked that THIS server serves it.
//
// Usage: node server/scripts/server-startup-smoke.mjs [path-to-bundle]   (default: server/dist/index.js)
// The built client must be at <repo>/dist/public (run `npm run build` first). No database or third-party
// credentials are given, so this checks that the bundle loads, listens and serves, not that production
// configuration is complete. The production JWT secret is random per run and never leaves this process tree.
//
// Isolation from dotenv files: the server loads <cwd>/.env and server/.env (located relative to the bundle),
// so passing a clean environment is not enough on a machine that has either file. The bundle is therefore
// copied into a fresh temporary directory laid out like the deployment (server/dist/index.js beside a copy
// of package.json, dist/public and node_modules symlinked so they resolve exactly as they do in place)
// and run from there. Neither dotenv file exists in that directory.

import { spawn } from "node:child_process";
import { request } from "node:http";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const bundle = resolve(process.argv[2] ?? "server/dist/index.js");
const TIMEOUT_MS = Number(process.env.STARTUP_SMOKE_TIMEOUT_MS || 45_000);
const POLL_MS = 500;
const SETTLE_MS = 3_000;
const repoRoot = resolve(dirname(bundle), "..", "..");
const clientDir = join(repoRoot, "dist", "public");

if (!existsSync(bundle)) {
  console.error(`[startup-smoke] ${bundle} does not exist. Run the server build first.`);
  process.exit(1);
}
if (!existsSync(join(clientDir, "index.html"))) {
  console.error(`[startup-smoke] ${clientDir}/index.html does not exist. Run the client build first.`);
  process.exit(1);
}

const indexHtml = readFileSync(join(clientDir, "index.html"));
const opsHtml = existsSync(join(clientDir, "ops.html")) ? readFileSync(join(clientDir, "ops.html")) : null;
if (opsHtml === null) {
  console.error(`[startup-smoke] ${clientDir}/ops.html does not exist: the staff portal entry was not built.`);
  process.exit(1);
}
/** The staff portal host production uses when OPS_HOST is unset (server/lib/ops-host.ts). */
const OPS_HOST = "ops.chefsire.com";

/** Every same-origin build asset the shell loads: module scripts, modulepreloads and stylesheets under /assets/. */
function shellAssets(html) {
  const found = new Set();
  for (const match of html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="(\/assets\/[^"?#]+)"/g)) {
    found.add(match[1]);
  }
  return [...found];
}

const assets = shellAssets(indexHtml.toString("utf8"));
if (!assets.some((a) => a.endsWith(".js")) || !assets.some((a) => a.endsWith(".css"))) {
  console.error(`[startup-smoke] could not find a script and a stylesheet under /assets/ in index.html: ${assets.join(", ")}`);
  process.exit(1);
}
const opsAssets = shellAssets(opsHtml.toString("utf8"));
if (!opsAssets.some((a) => a.endsWith(".js"))) {
  console.error(`[startup-smoke] could not find a script under /assets/ in ops.html: ${opsAssets.join(", ")}`);
  process.exit(1);
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}

/** One GET over node:http (fetch will not send a chosen Host header, which the staff portal host needs). */
function get(port, path, host = `127.0.0.1:${port}`) {
  return new Promise((resolveGet, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET", headers: { host }, timeout: 5_000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolveGet({ status: res.statusCode, type: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error(`GET ${path} timed out`)));
    req.on("error", reject);
    req.end();
  });
}

/** Each asset a shell loads, with its type, never the shell, and the built bytes. */
async function checkAssets(port, list, host) {
  for (const asset of list) {
    const res = await get(port, asset, host);
    const expected = asset.endsWith(".css") ? "text/css" : /\.m?js$/.test(asset) ? "javascript" : null;
    if (res.status !== 200) throw new Error(`${asset} returned HTTP ${res.status}`);
    if (expected !== null && !res.type.includes(expected)) throw new Error(`${asset} returned ${res.type}, expected ${expected}`);
    if (res.type.startsWith("text/html")) throw new Error(`${asset} returned text/html: the shell, not the asset`);
    if (!res.body.equals(readFileSync(join(clientDir, asset)))) throw new Error(`${asset} did not return the built file`);
  }
}

/** What the running server must serve. Each entry throws with a reason when it does not hold. */
async function checkSite(port, mode) {
  const health = await get(port, "/healthz");
  const healthBody = JSON.parse(health.body.toString("utf8"));
  if (healthBody.env !== mode) throw new Error(`/healthz reports env ${JSON.stringify(healthBody.env)}, expected ${mode}`);

  // The shell, at the root and at a deep client route (the single-page fallback), byte for byte the built file.
  for (const path of ["/", "/recipes/startup-smoke-deep-route"]) {
    const page = await get(port, path);
    if (page.status !== 200) throw new Error(`${path} returned HTTP ${page.status}`);
    if (!page.type.startsWith("text/html")) throw new Error(`${path} returned ${page.type}, expected text/html`);
    if (!page.body.equals(indexHtml)) throw new Error(`${path} did not return the built dist/public/index.html`);
  }

  // Every asset the shell loads, with the right type and the built bytes. A missing static mount would hand back
  // the shell here (200 text/html), which is why the type and the bytes are both checked, not the status alone.
  // Every asset the shell loads. A missing static mount would hand back the shell here (200 text/html), which is
  // why the type and the bytes are both checked, not the status alone.
  await checkAssets(port, assets);

  // A build asset that does not exist is a 404, never the shell (server/app.ts's terminal /assets handler).
  const missingAsset = await get(port, "/assets/startup-smoke-missing-chunk.js");
  if (missingAsset.status !== 404) throw new Error(`a missing /assets/ file returned HTTP ${missingAsset.status} ${missingAsset.type}, expected 404`);
  // And an image (server/app.ts's staticMissNotFound): no client route lives under /images. Also spelled the ways express.static
  // decodes, which a literal mount path did not match (Codex, #1798).
  for (const missing of [
    "/images/startup-smoke-missing.png",
    "/images%2Fstartup-smoke-missing.png",
    "/%69mages/startup-smoke-missing.png",
    "/IMAGES/startup-smoke-missing.png",
    "/x/..%2Fimages/startup-smoke-missing.png",
    "/assets%2Fstartup-smoke-missing.js",
    "/%61ssets/startup-smoke-missing.js",
  ]) {
    const miss = await get(port, missing);
    if (miss.status !== 404) throw new Error(`a missing static file at ${missing} returned HTTP ${miss.status} ${miss.type}, expected 404`);
  }
  // Control: an image that exists is still served, so the 404 above is about the miss and not the whole mount.
  const image = await get(port, "/images/favicon-32x32.png");
  if (image.status !== 200 || !image.type.startsWith("image/")) throw new Error(`/images/favicon-32x32.png returned HTTP ${image.status} ${image.type}`);

  // An unknown API path is the API's JSON 404, never the shell.
  const missingApi = await get(port, "/api/startup-smoke-missing");
  if (missingApi.status !== 404 || !missingApi.type.startsWith("application/json")) {
    throw new Error(`an unknown /api/ path returned HTTP ${missingApi.status} ${missingApi.type}, expected a JSON 404`);
  }

  if (mode === "production") {
    // The staff portal host, which production serves by default: its own page and assets, never the customer app.
    const portal = await get(port, "/", OPS_HOST);
    if (portal.status !== 200 || !portal.type.startsWith("text/html")) throw new Error(`${OPS_HOST} / returned HTTP ${portal.status} ${portal.type}`);
    if (!portal.body.equals(opsHtml)) throw new Error(`${OPS_HOST} / did not return the built dist/public/ops.html`);
    await checkAssets(port, opsAssets, OPS_HOST);
    const refused = await get(port, "/api/startup-smoke-missing", OPS_HOST);
    if (refused.status !== 404) throw new Error(`${OPS_HOST} answered a customer /api/ path with HTTP ${refused.status}`);
    return `${assets.length} shell assets, and the staff portal host's page and ${opsAssets.length} assets`;
  }
  return `${assets.length} shell assets`;
}

async function runMode(mode) {
  const port = await freePort();
  const sandbox = mkdtempSync(join(tmpdir(), "chefsire-startup-smoke-"));
  const sandboxBundle = join(sandbox, "server", "dist", "index.js");
  mkdirSync(dirname(sandboxBundle), { recursive: true });
  mkdirSync(join(sandbox, "dist"), { recursive: true });
  cpSync(bundle, sandboxBundle);
  cpSync(join(repoRoot, "package.json"), join(sandbox, "package.json"));
  symlinkSync(join(repoRoot, "node_modules"), join(sandbox, "node_modules"), "dir");
  symlinkSync(clientDir, join(sandbox, "dist", "public"), "dir");


  // Only what the boot path needs. Secrets and service URLs from the runner's environment are deliberately
  // not passed through, so the check cannot reach a real database or third-party service. Production mode
  // refuses to start without a JWT secret (and refuses the known development fallback), so it gets a random one.
  const childEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: mode,
    HOST: "127.0.0.1",
    PORT: String(port),
    // Production also gets an UNREACHABLE database and placeholder OAuth credentials, so the boot branches keyed on
    // their presence (the pool and its warm-up query, strategy registration) run. Nothing listens on port 9.
    ...(mode === "production"
      ? {
          JWT_SECRET: randomBytes(32).toString("hex"),
          DATABASE_URL: "postgres://startup_smoke:unused@127.0.0.1:9/startup_smoke",
          GOOGLE_CLIENT_ID: "startup-smoke.apps.googleusercontent.com",
          GOOGLE_CLIENT_SECRET: "startup-smoke-placeholder",
        }
      : {}),
  };
  // Production runs from an empty directory, so the client is found through the bundle-relative candidate in
  // server/lib/public-static-dirs.ts; test mode runs from the sandbox root, the cwd-relative one. Both are covered.
  // The empty directory is outside the sandbox, so neither cwd-relative candidate (./dist/public, ../dist/public) exists.
  const emptyCwd = mode === "production" ? mkdtempSync(join(tmpdir(), "chefsire-startup-smoke-cwd-")) : null;
  const cwd = emptyCwd ?? sandbox;
  const cleanup = () => {
    rmSync(sandbox, { recursive: true, force: true });
    if (emptyCwd) rmSync(emptyCwd, { recursive: true, force: true });
  };

  const child = spawn(process.execPath, [sandboxBundle], { cwd, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });

  let output = "";
  const keep = (chunk) => {
    output += chunk.toString();
    if (output.length > 20_000) output = output.slice(-20_000);
  };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);

  let exited = null;
  child.on("exit", (code, signal) => {
    exited = { code, signal };
  });

  const stop = () =>
    new Promise((r) => {
      if (exited !== null) return r();
      child.once("exit", r);
      child.kill("SIGTERM");
      setTimeout(() => {
        if (exited === null) child.kill("SIGKILL");
        r();
      }, 5_000).unref();
    });

  const fail = async (reason) => {
    console.error(`[startup-smoke] FAIL (NODE_ENV=${mode}): ${reason}`);
    console.error("[startup-smoke] server output follows:\n" + output);
    await stop();
    cleanup();
    process.exit(1);
  };

  const deadline = Date.now() + TIMEOUT_MS;
  let lastError = "no attempt yet";
  while (Date.now() < deadline) {
    if (exited !== null) {
      await fail(`server exited before becoming healthy (code ${exited.code}, signal ${exited.signal})`);
    }
    let healthy = false;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(2_000) });
      healthy = res.status === 200;
      lastError = `HTTP ${res.status}`;
      await res.arrayBuffer();
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (healthy) {
      let summary;
      try {
        summary = await checkSite(port, mode);
      } catch (error) {
        await fail(error instanceof Error ? error.message : String(error));
      }
      // Still up a moment later: index.ts exits on an unhandled rejection, and the warm-up query, the upload sweep and
      // the first timers settle after listen, so a failure there would otherwise land after the check had passed.
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      if (exited !== null) await fail(`server exited ${SETTLE_MS} ms after serving (code ${exited.code}, signal ${exited.signal})`);
      console.log(`[startup-smoke] OK (NODE_ENV=${mode}): /healthz 200, the shell at / and a deep route, ${summary}, and 404s for a missing asset and API path, from ${bundle}`);
      await stop();
      cleanup();
      return;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  await fail(`/healthz did not return 200 within ${TIMEOUT_MS} ms (last result: ${lastError})`);
}

for (const mode of ["test", "production"]) {
  await runMode(mode);
}
process.exit(0);
