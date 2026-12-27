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
import { syncBuiltinESMExports } from "node:module";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { sendSpaShell } from "../server/lib/spa-shell";
// @ts-expect-error -- a plain .mjs module with no type declarations
import { buildClientAtomically, LOCK_NAME, REQUIRED_FILES } from "./build-client.mjs";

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

/**
 * A child process that rebuilds `distDir` with a slow writer, either through the script (swap) or in place (control).
 * Half way through writing it stops, creates `<signalDir>/mid`, and waits until the parent creates `<signalDir>/probed`,
 * so the parent's mid-write probes land inside the write phase every time, however the two processes are scheduled.
 */
function runChildBuild(distDir: string, signalDir: string, mode: "swap" | "in-place"): Promise<number> {
  const child = `
    import fs from "node:fs"; import path from "node:path";
    const { buildClientAtomically } = await import(${JSON.stringify(scriptUrl)});
    const signalDir = ${JSON.stringify(signalDir)};
    const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    const slowWrite = (dir) => {
      fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
      for (let i = 0; i < 200; i++) {
        if (i === 100) {
          fs.writeFileSync(path.join(signalDir, "mid"), "");
          const until = Date.now() + 30000;
          while (!fs.existsSync(path.join(signalDir, "probed"))) { if (Date.now() > until) process.exit(3); sleep(5); }
        }
        fs.writeFileSync(path.join(dir, "assets", "chunk-" + i + ".js"), "x"); sleep(2);
      }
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

type Tally = Record<string, number>;
const bump = (t: Tally, k: string) => (t[k] = (t[k] ?? 0) + 1);

/** Serve `<distDir>/public` the way server/app.ts does, and probe `/recipes` mid-write and until the child finishes. */
async function probeDuringBuild(mode: "swap" | "in-place") {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), "build-client-"));
  const signalDir = fs.mkdtempSync(path.join(os.tmpdir(), "build-client-signal-"));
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
  const probe = async () => {
    const res = await fetch(`${base}/recipes`);
    const body = await res.text();
    return res.status === 200 && /SHELL (old|new)/.test(body) ? "page" : String(res.status);
  };
  const midWrite: Tally = {};
  const whole: Tally = {};
  let done = false;
  const build = runChildBuild(distDir, signalDir, mode).finally(() => (done = true));
  let signalled = false;
  while (!done) {
    if (!signalled && fs.existsSync(path.join(signalDir, "mid"))) {
      for (let i = 0; i < 10; i++) bump(midWrite, await probe());
      fs.writeFileSync(path.join(signalDir, "probed"), "");
      signalled = true;
      continue;
    }
    bump(whole, await probe());
  }
  const exit = await build;
  const after = await probe();
  const afterBody = await (await fetch(`${base}/recipes`)).text();
  server.close();
  const leftovers = fs.readdirSync(distDir).sort();
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.rmSync(signalDir, { recursive: true, force: true });
  return { exit, signalled, midWrite, whole, after, afterBody, leftovers };
}

test("C0 (control): mid-write, an in-place rebuild is not the page; so the probe can see a gap", async () => {
  const r = await probeDuringBuild("in-place");
  assert.equal(r.exit, 0);
  assert.equal(r.signalled, true, "the child never reached the middle of its write phase");
  assert.equal(r.midWrite.page ?? 0, 0, `the probe saw the page mid-write in an in-place rebuild (${JSON.stringify(r.midWrite)}), so C1 proves nothing`);
});

test("C1: mid-write, a swapped build is still the page; no answer is ever a 500 or 404; the new build is live afterwards", async () => {
  const r = await probeDuringBuild("swap");
  assert.equal(r.exit, 0);
  assert.equal(r.signalled, true, "the child never reached the middle of its write phase");
  assert.deepEqual(r.midWrite, { page: 10 }, `non-page answers inside the write phase: ${JSON.stringify(r.midWrite)}`);
  // The instant between the two renames is the one gap this design leaves, and spa-shell answers it 503 + Retry-After.
  // A probe may land in it, so 503 is allowed here and nowhere else; anything else is a defect.
  const unexpected = Object.keys(r.whole).filter((k) => k !== "page" && k !== "503");
  assert.deepEqual(unexpected, [], `answers during the build: ${JSON.stringify(r.whole)}`);
  assert.equal(r.after, "page");
  assert.match(r.afterBody, /SHELL new/);
  assert.deepEqual(r.leftovers, ["public"], "no staging, previous or lock directory is left behind");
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

/** A real process that is still running, holding `lockDir` as build-client's lock does. */
function holdLock(lockDir: string) {
  const p = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
  fs.mkdirSync(lockDir);
  fs.writeFileSync(path.join(lockDir, "pid"), String(p.pid));
  return p;
}

test("L1: a second build while another holds the lock is refused, and touches neither the live site nor the first build's work", () => {
  const distDir = scratchDist();
  const holder = holdLock(path.join(distDir, LOCK_NAME));
  writeBuild(path.join(distDir, ".public-next"), "first-build-in-progress");
  try {
    assert.throws(() => buildClientAtomically({ distDir, build: (dir: string) => (writeBuild(dir, "second"), true) }), /another client build \(pid \d+\)/);
    assert.match(liveIndex(distDir), /SHELL old/);
    assert.match(fs.readFileSync(path.join(distDir, ".public-next", "index.html"), "utf8"), /first-build-in-progress/);
  } finally {
    holder.kill();
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});

test("L2: a lock left by a build that was killed is taken over, so a crash cannot block every later deploy", async () => {
  const distDir = scratchDist();
  const dead = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await new Promise((r) => dead.on("exit", r));
  fs.mkdirSync(path.join(distDir, LOCK_NAME));
  fs.writeFileSync(path.join(distDir, LOCK_NAME, "pid"), String(dead.pid));
  buildClientAtomically({ distDir, build: (dir: string) => (writeBuild(dir, "new"), true) });
  assert.match(liveIndex(distDir), /SHELL new/);
  assert.deepEqual(fs.readdirSync(distDir), ["public"], "the lock is released");
  fs.rmSync(distDir, { recursive: true, force: true });
});

test("L3: taking over a dead build's lock never deletes a lock another build has just taken", async () => {
  const distDir = scratchDist();
  const dead = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await new Promise((r) => dead.on("exit", r));
  const lock = path.join(distDir, LOCK_NAME);
  const pidFile = path.join(lock, "pid");
  fs.mkdirSync(lock);
  fs.writeFileSync(pidFile, String(dead.pid));
  // The race: this build reads the dead pid, and before it moves the lock aside another build has replaced it with its
  // own. Simulated by rewriting the pid file right after this build's first read of it. The script imports node:fs by
  // name, so the patch is published to ESM importers with syncBuiltinESMExports.
  const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
  const realRead = fs.readFileSync;
  let reads = 0;
  const patched = function (this: unknown, ...args: unknown[]) {
    const out = (realRead as (...a: unknown[]) => unknown).apply(this, args);
    if (String(args[0]) === pidFile && ++reads === 1) fs.writeFileSync(pidFile, String(holder.pid));
    return out;
  };
  const setRead = (fn: unknown) => {
    (fs as unknown as { readFileSync: unknown }).readFileSync = fn;
    syncBuiltinESMExports();
  };
  setRead(patched);
  try {
    assert.throws(() => buildClientAtomically({ distDir, build: (dir: string) => (writeBuild(dir, "new"), true) }), /took over .* first/);
    assert.equal(reads >= 1, true, "the race was not exercised");
    assert.equal(realRead(pidFile, "utf8"), String(holder.pid), "the other build's lock is still in place");
    assert.match(liveIndex(distDir), /SHELL old/);
  } finally {
    setRead(realRead);
    holder.kill();
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});
