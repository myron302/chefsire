#!/usr/bin/env node
// scripts/build-client.mjs -- `npm run build:client`
//
// Builds the client into a staging directory beside dist/public, then swaps it into place with two renames.
//
// Why: production deploys build in place on the running host (Plesk pulls `main`, runs the build, and Passenger
// keeps serving the old process meanwhile). A plain `vite build` with `emptyOutDir` deletes dist/public -- index.html,
// ops.html, every asset and the .htaccess routing file -- and then writes the new build file by file. Every page
// request that arrived in that gap was a 500 ("ENOENT ... dist/public/index.html" from the app's single-page fallback),
// and Apache had no routing rules at all. Measured locally on 2026-12-27: a 2.3 s run of 500s on `/` and `/recipes`
// during one 25 s build, on a fast machine; the gap is the write phase, so a slower host has a longer one. That is one
// candidate for the brief 500s recorded after every merge to main on 2026-12-27 (05:20, 06:20, 08:50 ET); Plesk's
// logs decide whether it is the only one.
//
// After this change the live directory is never emptied. The new build is written to dist/.public-next (not under the
// web root, so nothing serves it half-written), checked for the files the app and Apache need, and only then swapped
// in. The only gap left is between two rename() calls on the same filesystem. A build that fails leaves the live site
// exactly as it was; before, a build that failed during its write left the site empty until someone rebuilt it.
//
// What this does not change: old hashed assets are still gone after the swap (a tab opened before a deploy is told
// 404 for its old chunk names, as server/app.ts intends), and anything placed in dist/public by hand is still
// replaced on every build, as emptyOutDir already did.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Files the swap refuses to go live without: the app's page, the staff portal page and Apache's routing rules. */
export const REQUIRED_FILES = ["index.html", "ops.html", ".htaccess"];

/**
 * Build into `<dist>/.public-next`, verify it, then swap it into `<dist>/public`.
 * `build(stagingDir)` must write a complete client build into `stagingDir` and return true on success.
 * Returns { swapped: true } or throws; on any throw the live directory has not been touched.
 */
export function buildClientAtomically({ distDir, build, log = () => {} }) {
  const release = acquireBuildLock(distDir);
  try {
    return buildAndSwap({ distDir, build, log });
  } finally {
    release();
  }
}

function pidIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM"; // exists, owned by someone else
  }
}

/**
 * One build at a time per dist directory: a second build (say, a manual one during a deploy) would otherwise treat the
 * first one's staging and backup directories as leftovers and delete them. The lock is a directory (mkdir is atomic)
 * holding the owner's pid. A lock whose pid is no longer running -- a build that was killed -- is taken over, so a
 * crash can never block every later deploy. A lock with no pid yet is a build that is just starting, unless it is
 * over a minute old.
 */
export const LOCK_NAME = ".build-client.lock";
function acquireBuildLock(distDir) {
  mkdirSync(distDir, { recursive: true });
  const lock = path.join(distDir, LOCK_NAME);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(lock);
      writeFileSync(path.join(lock, "pid"), String(process.pid));
      return () => rmSync(lock, { recursive: true, force: true });
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      let pid = NaN;
      try {
        pid = Number(readFileSync(path.join(lock, "pid"), "utf8"));
      } catch {}
      const starting = !Number.isInteger(pid) && Date.now() - statSync(lock).mtimeMs < 60_000;
      if (starting || (Number.isInteger(pid) && pidIsAlive(pid))) {
        throw new Error(`another client build (${Number.isInteger(pid) ? `pid ${pid}` : "starting"}) holds ${lock}; dist/public was left unchanged`);
      }
      // Its owner is gone. Take it over by renaming it aside, then check that what was moved is still that dead owner's
      // lock: another build may have taken it over first and made a fresh one, which must be put back, not deleted.
      const aside = `${lock}.stale-${process.pid}-${Date.now()}`;
      try {
        renameSync(lock, aside);
      } catch (renameError) {
        if (renameError?.code === "ENOENT") continue; // someone else moved it first; try mkdir again
        throw renameError;
      }
      let movedPid = NaN;
      try {
        movedPid = Number(readFileSync(path.join(aside, "pid"), "utf8"));
      } catch {}
      if (movedPid !== pid && !(Number.isNaN(movedPid) && Number.isNaN(pid))) {
        try {
          renameSync(aside, lock);
        } catch {}
        throw new Error(`another client build took over ${lock} first; dist/public was left unchanged`);
      }
      rmSync(aside, { recursive: true, force: true });
    }
  }
  throw new Error(`could not take ${lock}; dist/public was left unchanged`);
}

function buildAndSwap({ distDir, build, log }) {
  const live = path.join(distDir, "public");
  const staging = path.join(distDir, ".public-next");
  const previous = path.join(distDir, ".public-prev");

  // A run that died between its two renames left no live directory and the last good build in .public-prev: put that
  // back before anything else, so a failure below cannot leave the site with nothing.
  if (!existsSync(live) && existsSync(previous)) {
    renameSync(previous, live);
    log(`[build-client] restored the previous build into ${live} (an earlier run was interrupted mid-swap)`);
  }
  // Leftovers from an interrupted earlier run. Neither is served: both sit outside the web root.
  rmSync(staging, { recursive: true, force: true });
  rmSync(previous, { recursive: true, force: true });

  if (!build(staging)) throw new Error("client build failed; dist/public was left unchanged");

  const missing = REQUIRED_FILES.filter((name) => !existsSync(path.join(staging, name)) || !statSync(path.join(staging, name)).isFile());
  if (missing.length) {
    rmSync(staging, { recursive: true, force: true });
    throw new Error(`client build is missing ${missing.join(", ")}; dist/public was left unchanged`);
  }

  // The swap. Between these two calls dist/public does not exist; nothing else is done between them.
  const hadLive = existsSync(live);
  if (hadLive) renameSync(live, previous);
  try {
    renameSync(staging, live);
  } catch (error) {
    if (hadLive) renameSync(previous, live); // put the old build back rather than leave no site at all
    throw error;
  }
  log(`[build-client] swapped the new build into ${live}`);
  rmSync(previous, { recursive: true, force: true });
  return { swapped: true };
}

function viteBuild(repoRoot) {
  return (stagingDir) => {
    const viteBin = path.join(repoRoot, "node_modules", "vite", "bin", "vite.js");
    // --emptyOutDir is explicit because the staging directory is outside vite's root (client/), where vite would
    // otherwise refuse to empty it. It only ever empties the staging directory.
    const result = spawnSync(process.execPath, [viteBin, "build", "--outDir", stagingDir, "--emptyOutDir", ...process.argv.slice(2)], {
      cwd: repoRoot,
      stdio: "inherit",
    });
    return result.status === 0;
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  try {
    buildClientAtomically({ distDir: path.join(repoRoot, "dist"), build: viteBuild(repoRoot), log: console.log });
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
