/**
 * scripts/build-client.mjs: the client build is swapped into dist/public, never written into it.
 *
 * C1 is the reason the script exists. A server keeps serving dist/public (express.static plus the app's own
 * single-page fallback, server/lib/spa-shell) while a build runs in a separate process, as Plesk's deploy does beside
 * the running Passenger process. Every page request during the build must be the page: no 500, no 503, no 404.
 * C0 is its control: the same probe against an in-place rebuild (empty the directory, then write it file by file, which
 * is what vite's emptyOutDir did before) must see the gap, so a probe that cannot see one cannot pass C1.
 *
 * C2-C4: a build that fails, or comes back without a file the site needs, leaves the live site exactly as it was; and
 * leftovers from an interrupted run are cleared. C5 holds `npm run build:client` to this script, so a revert to
 * `vite build` is red here and not only in production.
 *
 * The fake build writes 400 files with a 3 ms pause each (about 1.2 s): long enough for the probe to land many requests
 * inside the write phase. The real vite build is exercised by CI's `npm run build` step and the startup smoke after it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { sendSpaShell } from "../server/lib/spa-shell";
// @ts-expect-error -- a plain .mjs module with no type declarations
import { buildClientAtomically, REQUIRED_FILES } from "./build-client.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const scriptUrl = new URL("./build-client.mjs", import.meta.url).href;

function writeBuild(dir: string, stamp: string) {
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><title>SHELL ${stamp}</title>`);
  fs.writeFileSync(path.join(dir, "ops.html"), `<!doctype html><title>OPS ${stamp}</title>`);
  fs.writeFileSync(path.join(dir, ".htaccess"), `# ${stamp}\n`);
  fs.writeFileSync(path.join(dir, "assets", `index-${stamp}.js`), `console.log(${JSON.stringify(stamp)})`);
}

/** A child process that rebuilds `distDir` with a slow writer, either through the script (swap) or in place (control). */
function runChildBuild(distDir: string, mode: "swap" | "in-place"): Promise<number> {
  const child = `
    import fs from "node:fs"; import path from "node:path";
    const { buildClientAtomically } = await import(${JSON.stringify(scriptUrl)});
    const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3);
    const slowWrite = (dir) => {
      fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
      for (let i = 0; i < 400; i++) { fs.writeFileSync(path.join(dir, "assets", "chunk-" + i + ".js"), "x"); pause(); }
      fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>SHELL new</title>");
      fs.writeFileSync(path.join(dir, "ops.html"), "<!doctype html><title>OPS new</title>");
      fs.writeFileSync(path.join(dir, ".htaccess"), "# new\\n");
      return true;
    };
    const distDir = ${JSON.stringify(distDir)};
    if (${JSON.stringify(mode)} === "swap") {
      buildClientAtomically({ distDir, build: slowWrite });
    } else {
      const live = path.join(distDir, "public");
      fs.rmSync(live, { recursive: true, force: true }); // what vite's emptyOutDir did to the live directory
      slowWrite(live);
    }
  `;
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ["--input-type=module", "-e", child], { stdio: ["ignore", "inherit", "inherit"] });
    p.on("error", reject);
    p.on("exit", (code) => resolve(code ?? -1));
  });
}

/** Serve `<distDir>/public` the way server/app.ts does, and probe `/recipes` until the child build finishes. */
async function probeDuringBuild(mode: "swap" | "in-place") {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), "build-client-"));
  const live = path.join(distDir, "public");
  writeBuild(live, "old");
  const app = express();
  app.use(express.static(live));
  app.get("*", (_req, res, next) => sendSpaShell(res, next, live));
  app.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).send("error");
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const statuses = new Map<string, number>();
  let done = false;
  const build = runChildBuild(distDir, mode).finally(() => (done = true));
  let requests = 0;
  while (!done) {
    const res = await fetch(`${base}/recipes`);
    const body = await res.text();
    const key = res.status === 200 && /SHELL (old|new)/.test(body) ? "page" : String(res.status);
    statuses.set(key, (statuses.get(key) ?? 0) + 1);
    requests++;
  }
  const exit = await build;
  const after = await (await fetch(`${base}/recipes`)).text();
  server.close();
  const leftovers = fs.readdirSync(distDir).sort();
  fs.rmSync(distDir, { recursive: true, force: true });
  return { exit, statuses: Object.fromEntries(statuses), requests, after, leftovers };
}

test("C0 (control): an in-place rebuild is seen by the probe as a run of non-page answers", async () => {
  const r = await probeDuringBuild("in-place");
  assert.equal(r.exit, 0);
  assert.ok(r.requests >= 20, `the probe made only ${r.requests} requests; it cannot judge the gap`);
  const misses = r.requests - (r.statuses.page ?? 0);
  assert.ok(misses > 0, `the probe saw no gap in an in-place rebuild (${JSON.stringify(r.statuses)}), so C1 proves nothing`);
});

test("C1: every page request during a swapped build is the page, and the new build is live afterwards", async () => {
  const r = await probeDuringBuild("swap");
  assert.equal(r.exit, 0);
  assert.ok(r.requests >= 20, `the probe made only ${r.requests} requests; it cannot judge the gap`);
  assert.deepEqual(r.statuses, { page: r.requests }, `non-page answers during the build: ${JSON.stringify(r.statuses)}`);
  assert.match(r.after, /SHELL new/);
  assert.deepEqual(r.leftovers, ["public"], "no staging or previous directory is left behind");
});

function scratchDist() {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), "build-client-"));
  writeBuild(path.join(distDir, "public"), "old");
  return distDir;
}
const liveIndex = (distDir: string) => fs.readFileSync(path.join(distDir, "public", "index.html"), "utf8");

test("C2: a failed build leaves the live site exactly as it was", () => {
  const distDir = scratchDist();
  assert.throws(
    () => buildClientAtomically({ distDir, build: (dir: string) => (fs.mkdirSync(dir), fs.writeFileSync(path.join(dir, "index.html"), "half"), false) }),
    /client build failed; dist\/public was left unchanged/,
  );
  assert.match(liveIndex(distDir), /SHELL old/);
  assert.ok(fs.existsSync(path.join(distDir, "public", "assets", "index-old.js")));
  fs.rmSync(distDir, { recursive: true, force: true });
});

for (const name of REQUIRED_FILES as string[]) {
  test(`C3: a build without ${name} is refused, and the live site is unchanged`, () => {
    const distDir = scratchDist();
    assert.throws(
      () => buildClientAtomically({ distDir, build: (dir: string) => (writeBuild(dir, "new"), fs.rmSync(path.join(dir, name)), true) }),
      new RegExp(`missing ${name.replace(".", "\\.")}`),
    );
    assert.match(liveIndex(distDir), /SHELL old/);
    assert.deepEqual(fs.readdirSync(distDir), ["public"]);
    fs.rmSync(distDir, { recursive: true, force: true });
  });
}

test("C4: leftovers of an interrupted run are cleared, and a first build (no live directory yet) works", () => {
  const distDir = scratchDist();
  writeBuild(path.join(distDir, ".public-next"), "stale");
  writeBuild(path.join(distDir, ".public-prev"), "stale");
  buildClientAtomically({ distDir, build: (dir: string) => (writeBuild(dir, "new"), true) });
  assert.match(liveIndex(distDir), /SHELL new/);
  assert.ok(!fs.existsSync(path.join(distDir, "public", "assets", "index-stale.js")), "the stale staging build was not swapped in");
  assert.deepEqual(fs.readdirSync(distDir), ["public"]);
  fs.rmSync(path.join(distDir, "public"), { recursive: true });
  buildClientAtomically({ distDir, build: (dir: string) => (writeBuild(dir, "first"), true) });
  assert.match(liveIndex(distDir), /SHELL first/);
  fs.rmSync(distDir, { recursive: true, force: true });
});

test("C4b: a run that died between its two renames is recovered: the previous build goes back live before the next build, even if that build fails", () => {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), "build-client-"));
  writeBuild(path.join(distDir, ".public-prev"), "lastgood"); // dist/public itself is missing
  assert.throws(() => buildClientAtomically({ distDir, build: () => false }), /client build failed/);
  assert.match(liveIndex(distDir), /SHELL lastgood/);
  assert.ok(!fs.existsSync(path.join(distDir, ".public-prev")));
  fs.rmSync(distDir, { recursive: true, force: true });
});

test("C5: `npm run build:client` is this script, and `npm run build` still runs it", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
  assert.equal(pkg.scripts["build:client"], "node scripts/build-client.mjs");
  assert.match(pkg.scripts.build, /npm run build:client/);
});
