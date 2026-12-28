/**
 * The single-page app's page (dist/public/index.html), answered for every client route.
 *
 * `res.sendFile` without a callback hands a missing file to the global error handler, which logs it and answers 500.
 * index.html is missing in exactly one ordinary situation: while a deploy rebuilds dist/public underneath the running
 * process. Until 2026-12-27 the client build emptied that directory first (vite's emptyOutDir), so every page request
 * during a deploy's write phase was a 500 (reproduced locally: 82 of them in 2.3 s of a 25 s build). scripts/build-client.mjs
 * now builds beside the live directory and swaps it in, which leaves only the instant between two renames; this
 * answers that instant -- and any build run some other way -- honestly: 503 with Retry-After, never cached, so a browser
 * or monitor is told "try again in a moment" rather than "the server is broken".
 *
 * Any other failure (a permissions error, a read error part-way) is still the server's fault and still goes to the
 * error handler as before.
 */
import path from "node:path";
import type { NextFunction, Response } from "express";

export const SHELL_UPDATING_RETRY_AFTER_SECONDS = 5;
const MISSING = new Set(["ENOENT", "ENOTDIR"]);

export function sendSpaShell(res: Response, next: NextFunction, clientDir: string): void {
  // Never cache index.html so browsers always get the latest asset hashes
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  res.sendFile(path.join(clientDir, "index.html"), (error?: NodeJS.ErrnoException) => {
    if (!error) return;
    if (res.headersSent) return next(error);
    if (error.code && MISSING.has(error.code)) {
      console.warn("[spa-shell] index.html is missing (a deploy is replacing dist/public); answered 503");
      res
        .status(503)
        .set({ "Retry-After": String(SHELL_UPDATING_RETRY_AFTER_SECONDS), "X-Content-Type-Options": "nosniff" })
        .type("text/plain")
        .send("ChefSire is updating. Please refresh in a few seconds.");
      return;
    }
    next(error);
  });
}
