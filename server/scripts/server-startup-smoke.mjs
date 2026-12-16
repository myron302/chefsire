#!/usr/bin/env node
// server/scripts/server-startup-smoke.mjs
//
// Starts the production server bundle exactly as Plesk/Passenger does (`node server/dist/index.js`) and
// waits for GET /healthz to answer 200. Fails if the process exits first or never becomes healthy.
//
// Why this exists: on Dec 13 2026 a directory import (`nodemailer/lib/addressparser`) passed every test,
// because the suites run through tsx, which resolves directory imports. The production bundle is ESM with
// packages left external, and Node's ESM loader refuses a directory import, so the deployed server died at
// startup and chefsire.com returned 500. Nothing in CI ever started the built server. This does.
//
// Usage: node server/scripts/server-startup-smoke.mjs [path-to-bundle]   (default: server/dist/index.js)
// Runs with NODE_ENV=test and no database or third-party credentials, so it checks that the bundle loads
// and listens, not that production configuration is complete.
//
// Isolation from dotenv files: the server loads <cwd>/.env and server/.env (located relative to the bundle),
// so passing a clean environment is not enough on a machine that has either file. The bundle is therefore
// copied into a fresh temporary directory laid out like the repository (server/dist/index.js beside a copy
// of package.json, with node_modules symlinked so external packages resolve exactly as they do in place)
// and run from there. Neither dotenv file exists in that directory.

import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const bundle = resolve(process.argv[2] ?? "server/dist/index.js");
const TIMEOUT_MS = Number(process.env.STARTUP_SMOKE_TIMEOUT_MS || 45_000);
const POLL_MS = 500;

if (!existsSync(bundle)) {
  console.error(`[startup-smoke] ${bundle} does not exist. Run the server build first.`);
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

const port = await freePort();

const repoRoot = resolve(dirname(bundle), "..", "..");
const sandbox = mkdtempSync(join(tmpdir(), "chefsire-startup-smoke-"));
const sandboxBundle = join(sandbox, "server", "dist", "index.js");
mkdirSync(dirname(sandboxBundle), { recursive: true });
cpSync(bundle, sandboxBundle);
cpSync(join(repoRoot, "package.json"), join(sandbox, "package.json"));
symlinkSync(join(repoRoot, "node_modules"), join(sandbox, "node_modules"), "dir");
const cleanup = () => rmSync(sandbox, { recursive: true, force: true });

// Only what the boot path needs. Secrets and service URLs from the runner's environment are deliberately
// not passed through, so the check cannot reach a real database or third-party service.
const childEnv = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: String(port),
};

const child = spawn(process.execPath, [sandboxBundle], {
  cwd: sandbox,
  env: childEnv,
  stdio: ["ignore", "pipe", "pipe"],
});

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

function fail(reason) {
  console.error(`[startup-smoke] FAIL: ${reason}`);
  console.error("[startup-smoke] server output follows:\n" + output);
  if (exited === null) child.kill("SIGKILL");
  cleanup();
  process.exit(1);
}

const deadline = Date.now() + TIMEOUT_MS;
let lastError = "no attempt yet";

while (Date.now() < deadline) {
  if (exited !== null) {
    fail(`server exited before becoming healthy (code ${exited.code}, signal ${exited.signal})`);
  }
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(2_000) });
    if (res.status === 200) {
      const body = await res.text();
      console.log(`[startup-smoke] OK: /healthz returned 200 ${body.trim()} from ${bundle}`);
      child.kill("SIGTERM");
      await new Promise((r) => {
        if (exited !== null) return r();
        child.once("exit", r);
        setTimeout(() => {
          if (exited === null) child.kill("SIGKILL");
          r();
        }, 5_000).unref();
      });
      cleanup();
      process.exit(0);
    }
    lastError = `HTTP ${res.status}`;
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
  }
  await new Promise((r) => setTimeout(r, POLL_MS));
}

fail(`/healthz did not return 200 within ${TIMEOUT_MS} ms (last result: ${lastError})`);
