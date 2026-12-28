/**
 * `client/public/.htaccess` decides production routing on chefsire.com and on the staff host ops.chefsire.com: which
 * paths Apache answers from disk, which go to the Node app (Passenger), and which become the single-page app's
 * index.html. That includes the staff portal's host boundary. Until 2026-12-18 no test read the file at all, and a rule
 * written for Express (#1764's missing-asset 404) was found to be undone by it only by running Apache by hand.
 *
 * This runs the real Apache 2.4 against the real file, over a small docroot laid out like `dist/public`. Passenger is
 * stood in for by Apache's own 404 page, which names the path the app would have been given:
 *
 *   ErrorDocument 404 "APP %{REQUEST_URI}"
 *
 * so "APP /api/x" means "passed to Node as /api/x", "APP /__ops-portal/x" means "rewritten to the staff portal", and
 * the fixture's index.html ("SHELL") means "answered with the customer app's page". Apache must be installed (GitHub's
 * Ubuntu runners ship it; locally `apt-get install apache2`). There is no skip: a missing binary fails the suite.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const HTACCESS = path.join(repoRoot, "client/public/.htaccess");

function findApache(): { bin: string; modules: string } {
  for (const bin of ["/usr/sbin/apache2", "/usr/sbin/httpd"]) {
    for (const modules of ["/usr/lib/apache2/modules", "/usr/lib64/httpd/modules", "/usr/lib/httpd/modules"]) {
      if (existsSync(bin) && existsSync(path.join(modules, "mod_rewrite.so"))) return { bin, modules };
    }
  }
  throw new Error("Apache 2.4 with mod_rewrite is required for this suite (apt-get install apache2); it is not skipped");
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

function get(port: number, host: string, urlPath: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: urlPath, method: "GET", headers: { host }, timeout: 5_000 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: body.trim() }));
    });
    req.on("timeout", () => req.destroy(new Error(`GET ${host}${urlPath} timed out`)));
    req.on("error", reject);
    req.end();
  });
}

const SHELL = "SHELL";
const app = (p: string) => `APP ${p}`;

let port = 0;
let work = "";
let conf = "";
let bin = "";

test.before(async () => {
  const apache = findApache();
  bin = apache.bin;
  // Under /tmp on purpose, but readable by Apache's own user when this runs as root (it drops to www-data).
  work = mkdtempSync(path.join(tmpdir(), "chefsire-htaccess-"));
  chmodSync(work, 0o755);
  const root = path.join(work, "root");
  for (const dir of ["assets", "images"]) mkdirSync(path.join(root, dir), { recursive: true });
  copyFileSync(HTACCESS, path.join(root, ".htaccess"));
  writeFileSync(path.join(root, "index.html"), `${SHELL}\n`);
  writeFileSync(path.join(root, "ops.html"), "OPS-PAGE-ON-DISK\n");
  writeFileSync(path.join(root, "assets/app-abc123.js"), "ASSET-JS\n");
  writeFileSync(path.join(root, "images/logo.png"), "IMAGE\n");
  spawnSync("chmod", ["-R", "a+rX", work]);

  port = await freePort();
  const run = path.join(work, "run");
  mkdirSync(run);
  conf = path.join(work, "httpd.conf");
  const m = apache.modules;
  writeFileSync(conf, `ServerRoot ${run}
ServerName localhost
LoadModule mpm_event_module ${m}/mod_mpm_event.so
LoadModule authz_core_module ${m}/mod_authz_core.so
LoadModule dir_module ${m}/mod_dir.so
LoadModule mime_module ${m}/mod_mime.so
LoadModule rewrite_module ${m}/mod_rewrite.so
<IfDefine ASROOT>
User www-data
Group www-data
</IfDefine>
Listen 127.0.0.1:${port}
PidFile ${run}/httpd.pid
ErrorLog ${run}/error.log
TypesConfig /etc/mime.types
DocumentRoot ${root}
<Directory />
  AllowOverride None
  Require all denied
</Directory>
<Directory ${root}>
  AllowOverride All
  Require all granted
  DirectoryIndex index.html
</Directory>
ErrorDocument 404 "APP %{REQUEST_URI}"
`);
  const asRoot = typeof process.getuid === "function" && process.getuid() === 0 ? ["-DASROOT"] : [];
  const started = spawnSync(bin, ["-f", conf, ...asRoot, "-k", "start"], { encoding: "utf8" });
  assert.equal(started.status, 0, `apache did not start: ${started.stderr}${started.stdout}`);
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      await get(port, "chefsire.com", "/");
      break;
    } catch (error) {
      if (Date.now() > deadline) {
        const log = existsSync(path.join(run, "error.log")) ? readFileSync(path.join(run, "error.log"), "utf8") : "";
        throw new Error(`apache never answered: ${error}\n${log}`);
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
});

test.after(() => {
  if (conf) spawnSync(bin, ["-f", conf, "-k", "stop"]);
  if (work) rmSync(work, { recursive: true, force: true });
});

async function expectRoutes(host: string, table: Array<[string, string]>) {
  const wrong: string[] = [];
  for (const [urlPath, expected] of table) {
    const { body } = await get(port, host, urlPath);
    if (body !== expected) wrong.push(`${host}${urlPath}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(body.slice(0, 80))}`);
  }
  assert.deepEqual(wrong, [], wrong.join("\n"));
}

test("H1 the fixture is what the routes below assume: Apache serves its index and its files", async () => {
  assert.equal((await get(port, "chefsire.com", "/")).status, 200);
  assert.equal((await get(port, "chefsire.com", "/assets/app-abc123.js")).body, "ASSET-JS");
});

test("H2 chefsire.com: client routes get the app's page; Express-owned paths and missing build assets go to Node", async () => {
  await expectRoutes("chefsire.com", [
    ["/", SHELL],
    ["/recipes/123", SHELL],
    ["/drinks/smoothies?x=1", SHELL],
    ["/api/recipes", app("/api/recipes")],
    ["/api", app("/api")],
    ["/healthz", app("/healthz")],
    ["/uploads/a.jpg", app("/uploads/a.jpg")],
    ["/assets/app-abc123.js", "ASSET-JS"],
    // #1764: a stale chunk name is answered 404 by Express, never with the app's page.
    ["/assets/app-OLDHASH.js", app("/assets/app-OLDHASH.js")],
    ["/images/logo.png", "IMAGE"],
    // A missing image is Node's 404 too (decided 2026-12-19; it was the app's page with 200 until then).
    ["/images/missing.png", app("/images/missing.png")],
    ["/IMAGES/missing.png", app("/IMAGES/missing.png")],
    ["/%69mages/missing.png", app("/images/missing.png")],
    // The staff portal page is never served on the customer site.
    ["/ops.html", SHELL],
    ["/apix", SHELL],
  ]);
});

test("H3 ops.chefsire.com: only existing assets and images come from disk; everything else goes to Node under /__ops-portal", async () => {
  for (const host of ["ops.chefsire.com", "OPS.CHEFSIRE.COM", "ops.chefsire.com:443"]) {
    await expectRoutes(host, [
      ["/", app("/__ops-portal/")],
      ["/?next=%2Fstaff", app("/__ops-portal/")],
      ["/staff/users", app("/__ops-portal/staff/users")],
      ["/api/ops/auth/me", app("/__ops-portal/api/ops/auth/me")],
      ["/api/recipes", app("/__ops-portal/api/recipes")],
      ["/healthz", app("/__ops-portal/healthz")],
      ["/uploads/a.jpg", app("/__ops-portal/uploads/a.jpg")],
      ["/index.html", app("/__ops-portal/index.html")],
      ["/ops.html", app("/__ops-portal/ops.html")],
      ["/assets/app-abc123.js", "ASSET-JS"],
      ["/images/logo.png", "IMAGE"],
      ["/assets/app-OLDHASH.js", app("/__ops-portal/assets/app-OLDHASH.js")],
      ["/images/missing.png", app("/__ops-portal/images/missing.png")],
    ]);
  }
});

test("H4 a host that only resembles the staff host is the customer site, on both sides of the boundary", async () => {
  // server/lib/ops-host.ts compares the Host name exactly (port stripped), so these are the customer site there too.
  for (const host of ["ops.chefsire.com.evil.test", "xops.chefsire.com", "ops.chefsire.com."]) {
    await expectRoutes(host, [
      ["/", SHELL],
      ["/api/ops/auth/me", app("/api/ops/auth/me")],
      ["/ops.html", SHELL],
    ]);
  }
});
