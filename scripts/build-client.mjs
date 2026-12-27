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
// After this change the live directory is never emptied. The new build is written to dist/.public-next-<pid>-<time> (not under the
// web root, so nothing serves it half-written), checked for the files the app and Apache need, and only then swapped
// in. The only gap left is between two rename() calls on the same filesystem. A build that fails leaves the live site
// exactly as it was; before, a build that failed during its write left the site empty until someone rebuilt it.
//
// What this does not change: old hashed assets are still gone after the swap (a tab opened before a deploy is told
// 404 for its old chunk names, as server/app.ts intends), and anything placed in dist/public by hand is still
// replaced on every build, as emptyOutDir already did.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Files the swap refuses to go live without: the app's page, the staff portal page and Apache's routing rules. */
export const REQUIRED_FILES = ["index.html", "ops.html", ".htaccess"];

/**
 * Build into `<dist>/.public-next-<pid>-<time>`, verify it, then swap it into `<dist>/public`.
 * `build(stagingDir)` must write a complete client build into `stagingDir` and return true on success.
 * Returns { swapped: true } or throws; on any throw the live directory has not been touched.
 *
 * Concurrency (Greptile and Codex on #2008): every run names its own staging and backup directories after its pid, so
 * two builds at once (a manual build during a deploy, two deploys close together) never delete each other's work. There
 * is no lock to be left behind by a killed build and block later deploys. Each swap renames whatever is live at that
 * moment aside and its own build in; the last swap wins, and every swap leaves a complete build live.
 * A leftover is removed only when the pid in its name is no longer running. The failure mode of a reused pid is a
 * leftover kept for one more run, never a deletion.
 */
const RUN_DIR = /^\.public-(next|prev)-(\d+)-\d+$/;

function pidIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM"; // exists, owned by someone else
  }
}

/** Run directories in `distDir` whose owner is gone, newest first. One that vanishes during the scan is skipped. */
function abandonedRunDirs(distDir) {
  const found = [];
  for (const name of readdirSync(distDir)) {
    const match = RUN_DIR.exec(name);
    if (!match || Number(match[2]) === process.pid || pidIsAlive(Number(match[2]))) continue;
    const full = path.join(distDir, name);
    try {
      found.push({ name, kind: match[1], full, mtime: statSync(full).mtimeMs });
    } catch (error) {
      if (error?.code !== "ENOENT") throw error; // another build removed it first (Greptile on #2008)
    }
  }
  return found.sort((x, y) => y.mtime - x.mtime);
}

/**
 * If no build is live, put back the newest backup of a run that is gone. A run that died between its two renames left
 * exactly that. A backup of a build that is still running is that build's to put back, so it is left alone.
 */
function recoverLive(distDir, live, log) {
  if (existsSync(live)) return;
  const backup = abandonedRunDirs(distDir).find((d) => d.kind === "prev");
  if (!backup) return;
  try {
    renameSync(backup.full, live);
    log(`[build-client] restored the previous build into ${live} (an earlier run was interrupted mid-swap)`);
  } catch (error) {
    if (!["ENOTEMPTY", "EEXIST", "ENOENT"].includes(error?.code)) throw error; // another run restored or swapped first
  }
}

/**
 * Remove what runs that are gone left behind. A backup is removed only while a build is live: when none is, a backup
 * may be the last complete build there is (Codex on #2008: a run that dies mid-swap after this run's recovery check).
 */
export function removeAbandoned(distDir, live) {
  for (const d of abandonedRunDirs(distDir)) {
    if (d.kind === "prev" && !existsSync(live)) continue;
    rmSync(d.full, { recursive: true, force: true });
  }
}

export function buildClientAtomically({ distDir, build, log = () => {}, betweenRenames = () => {} }) {
  mkdirSync(distDir, { recursive: true });
  const live = path.join(distDir, "public");
  const stamp = `${process.pid}-${Date.now()}`;
  const staging = path.join(distDir, `.public-next-${stamp}`);
  const previous = path.join(distDir, `.public-prev-${stamp}`);

  recoverLive(distDir, live, log);
  removeAbandoned(distDir, live);

  try {
    if (!build(staging)) throw new Error("client build failed; dist/public was left unchanged");
    const missing = REQUIRED_FILES.filter((name) => !existsSync(path.join(staging, name)) || !statSync(path.join(staging, name)).isFile());
    if (missing.length) throw new Error(`client build is missing ${missing.join(", ")}; dist/public was left unchanged`);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    recoverLive(distDir, live, log); // another run may have died mid-swap while this one was building
    throw error;
  }

  // The swap. Between these two calls dist/public does not exist; nothing else is done between them.
  let hadLive = true;
  try {
    renameSync(live, previous);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    hadLive = false; // a first build, or another run is mid-swap: either way there is nothing of ours to back up
  }
  betweenRenames(); // a test seam: lets a test put another build's swap exactly here
  try {
    renameSync(staging, live);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    if (["ENOTEMPTY", "EEXIST"].includes(error?.code) && REQUIRED_FILES.every((name) => existsSync(path.join(live, name)))) {
      // Another build went live in the instant between our renames. Its build is complete, so ours and our backup of
      // the older one are both surplus.
      rmSync(previous, { recursive: true, force: true });
      throw new Error("another client build went live while this one was swapping; its build is live and this one was discarded");
    }
    if (hadLive) {
      try {
        renameSync(previous, live); // put the old build back rather than leave no site at all
      } catch {}
    }
    throw error;
  }
  log(`[build-client] swapped the new build into ${live}`);
  rmSync(previous, { recursive: true, force: true });
  removeAbandoned(distDir, live);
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
