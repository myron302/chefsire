/**
 * The single-page app's page while a deploy replaces dist/public: a missing index.html is 503 with Retry-After, never
 * a 500, and never cached. Everything else is unchanged: a present file is the page, and any other read failure still
 * reaches the error handler.
 *
 * Real express, real sendFile, over a real socket. Until 2026-12-27 the fallback was a bare `res.sendFile(...)`, and a
 * running production server answered 500 to every page request while the build had emptied dist/public (reproduced:
 * 82 page 500s in 2.3 s of one local build).
 */
import test from "node:test";
import assert from "node:assert/strict";
import express, { type NextFunction, type Request, type Response } from "express";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { AddressInfo } from "node:net";
import { sendSpaShell, SHELL_UPDATING_RETRY_AFTER_SECONDS } from "./spa-shell";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "spa-shell-"));
const present = path.join(root, "present");
const gone = path.join(root, "gone"); // never created: the directory itself is missing, as mid-swap
const emptied = path.join(root, "emptied"); // exists, but index.html does not: as during an in-place emptyOutDir build
const broken = path.join(root, "broken"); // index.html is a directory: a read failure that is not "missing"
fs.mkdirSync(present);
fs.writeFileSync(path.join(present, "index.html"), "<!doctype html><title>SHELL</title>");
fs.mkdirSync(emptied);
fs.mkdirSync(path.join(broken, "index.html"), { recursive: true });

const handled: unknown[] = [];
const app = express();
app.get("/:which/*", (req: Request, res: Response, next: NextFunction) => {
  sendSpaShell(res, next, path.join(root, req.params.which));
});
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  handled.push(err);
  res.status(500).json({ error: "Internal Server Error" });
});
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
test.after(() => {
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
});

test("a present index.html is the page, uncached", async () => {
  const res = await fetch(`${base}/present/recipes`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /SHELL/);
  assert.equal(res.headers.get("cache-control"), "no-cache, no-store, must-revalidate");
});

for (const [name, which] of [["the client directory is missing (mid-swap)", "gone"], ["index.html is missing (an emptied directory)", "emptied"]]) {
  test(`${name}: 503 with Retry-After, uncached, plain text, and not passed to the error handler`, async () => {
    const before = handled.length;
    const res = await fetch(`${base}/${which}/recipes`);
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("retry-after"), String(SHELL_UPDATING_RETRY_AFTER_SECONDS));
    assert.equal(res.headers.get("cache-control"), "no-cache, no-store, must-revalidate");
    assert.match(res.headers.get("content-type") ?? "", /^text\/plain/);
    assert.equal(await res.text(), "ChefSire is updating. Please refresh in a few seconds.");
    assert.equal(handled.length, before, "a missing page during a deploy is not a server error");
  });
}

test("any other read failure still goes to the error handler (500), unchanged", async () => {
  const before = handled.length;
  const res = await fetch(`${base}/broken/recipes`);
  assert.equal(res.status, 500);
  assert.equal(handled.length, before + 1);
});

test("server/app.ts answers its single-page fallback through sendSpaShell, not a bare sendFile", () => {
  const appSource = fs.readFileSync(path.join(import.meta.dirname, "..", "app.ts"), "utf8");
  const fallback = appSource.slice(appSource.indexOf("// SPA fallback for any non-API route"), appSource.indexOf("// FINAL: 404 for unknown API paths"));
  assert.ok(fallback.length > 0, "the fallback block was not found in server/app.ts");
  assert.match(fallback, /sendSpaShell\(res, next, clientDir\)/);
  assert.doesNotMatch(fallback, /res\.sendFile\(/);
});
