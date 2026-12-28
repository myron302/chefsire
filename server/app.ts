// server/app.ts
import "./lib/load-env";
import "./lib/async-error-forwarding.install"; // before ./routes: wraps handlers as they are registered
import express, { Request, Response, NextFunction } from "express";
import compression from "compression";
import morgan from "morgan";
import passport from "passport";
import cookieParser from "cookie-parser";
import path from "node:path";
import routes from "./routes";
import { setupGoogleOAuth } from "./services/google-oauth.service";
import { setupFacebookOAuth } from "./services/facebook-oauth.service";
import { setupTikTokOAuth } from "./services/tiktok-oauth.service";
import { UPLOADS_DIR } from "./lib/uploads-dir";
import { uploadsNotFoundHandler, uploadsStaticHandler } from "./lib/uploads-static";
import { CLIENT_STATIC_DIR_CANDIDATES, resolveClientStaticDir } from "./lib/public-static-dirs";
import { createCorsMiddleware, currentCorsPolicy } from "./lib/cors-policy";
import { resolveTrustProxy, TrustProxyConfigError, type TrustProxyResolution } from "./lib/proxy-trust";
import { opsHostBoundary } from "./lib/ops-host";
import { sendSpaShell } from "./lib/spa-shell";
import { createOpsRouter } from "./routes/ops";
import { classifyBodyParseRefusal, markParserErrors } from "./lib/body-parse-refusal";
import { setServerPageHeaders } from "./lib/html-escape";
import { isUndecodablePathParam, UNDECODABLE_PARAM_ERROR } from "./lib/undecodable-param";

const app = express();

// Which peer is a trusted reverse proxy. Default: one hop (the direct peer is the proxy -- nginx/Passenger on the same Plesk host), unchanged from
// when this was a literal `1`. Configurable and validated through TRUST_PROXY (see lib/proxy-trust), because the SAME decision also governs how
// the browser-origin checks read X-Forwarded-Proto, including on Socket.IO requests that never pass through Express.
// With a hop count, `req.ip` is the RIGHTMOST X-Forwarded-For entry (the one the nearest proxy appended), so extra entries a client prepends are
// ignored; `req.protocol` and `req.hostname` take the LEFTMOST X-Forwarded-Proto / -Host (Express's rule), which is why the origin checks do not
// use them. An invalid TRUST_PROXY stops the server from starting rather than silently trusting the wrong peers.
let trustProxy: TrustProxyResolution;
try {
  trustProxy = resolveTrustProxy();
} catch (error) {
  if (error instanceof TrustProxyConfigError) {
    console.error(`[ChefSire] Refusing to start — ${error.message}`);
    process.exit(1);
  }
  throw error;
}
app.set("trust proxy", trustProxy.setting);
console.log(`✓ trust proxy: ${trustProxy.description}${trustProxy.source === "env" ? " (TRUST_PROXY)" : ""}`);

// Browser origin policy: an explicit allowlist (CLIENT_URL, APP_BASE_URL, APP_URL, CORS_ALLOWED_ORIGINS, and CORS_DEV_ORIGINS outside
// production) that fails closed. This used to be `cors({ credentials: true, origin: process.env.CLIENT_URL || true })`, which reflected
// ANY origin with credentials whenever CLIENT_URL was missing. The same policy guards both Socket.IO servers. See lib/cors-policy.ts.
// Staff portal boundary (ops.chefsire.com), first: staff APIs only exist on the ops host, and the ops host serves only
// them and the portal page. See lib/ops-host.ts.
const clientDir = resolveClientStaticDir() ?? "";
app.use(opsHostBoundary(() => clientDir));

currentCorsPolicy(); // resolve now so configuration warnings print at boot, not on the first cross-origin request
const corsMiddleware = createCorsMiddleware();
// The ops host is same-origin only: it never answers with CORS headers.
app.use((req, res, next) => (res.locals.opsHost ? next() : corsMiddleware(req, res, next)));
// Both parsers are wrapped so that a body they refuse is answered as the caller's mistake and never logged (lib/body-parse-refusal).
app.use(markParserErrors(express.json({
  limit: "2mb",
  verify: (req, _res, buf) => {
    (req as Request & { rawBody?: string }).rawBody = buf.toString("utf8");
  },
})));
app.use(markParserErrors(express.urlencoded({
  extended: true,
  limit: "2mb",
  verify: (req, _res, buf) => {
    (req as Request & { rawBody?: string }).rawBody = buf.toString("utf8");
  },
})));
app.use(compression());
app.use(cookieParser()); // Parse cookies before Passport

// Initialize Passport
app.use(passport.initialize());

// Setup OAuth providers
setupGoogleOAuth();
app.locals.facebookOAuthAvailable = setupFacebookOAuth();
app.locals.tiktokOAuthAvailable = setupTikTokOAuth();

if (process.env.NODE_ENV !== "production") {
  app.use(morgan("dev"));
}

// Health
app.get("/healthz", (_req: Request, res: Response) => {
  res.status(200).json({ ok: true, env: process.env.NODE_ENV || "development" });
});

// Staff portal API (ops host only; the boundary above 404s it everywhere else)
app.use("/api/ops", createOpsRouter());

// API routes (mounted under /api)
app.use("/api", routes);

// Optional API banner (at /api)
app.get("/api", (_req, res) => {
  res.json({
    name: "ChefSire API",
    status: "running",
    timestamp: new Date().toISOString(),
  });
});

// Serve uploaded files — UPLOADS_DIR is the canonical absolute path shared by all write sites
// (routes/upload.ts, lib/data-uri.ts, routes/auth.ts, etc.). The mount's headers, and why they are what they
// are, live in lib/uploads-static so the application and its tests exercise one handler.
app.use("/uploads", uploadsStaticHandler(UPLOADS_DIR));
// Terminal, so a missing object answers 404 instead of falling through to the single-page app's catch-all and
// coming back as 200 with the app's HTML. See lib/uploads-static for what that masked.
app.use("/uploads", uploadsNotFoundHandler());

// Serve built client at dist/public. The candidate locations and the choice between them live in
// lib/public-static-dirs, which is also what private booking storage validates itself against: this mount is
// unauthenticated, so the isolation check has to be reading the same list the app actually serves from.
const hasClient = clientDir !== "";

if (!hasClient) {
  console.warn('[WARN] Client bundle not found. Checked:', CLIENT_STATIC_DIR_CANDIDATES);
}

if (hasClient) {
  app.use(
    express.static(clientDir, {
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        }
      },
    })
  );
}

// Terminal for the build's hashed assets, as `/uploads` is above: a missing `/assets/…` file answers 404 instead of
// falling through to the catch-all below and coming back as 200 with the app's HTML. A tab opened before a deploy
// asks for the old build's chunk names; it should be told plainly that they are gone, not handed a page of HTML
// labelled as a successful script or stylesheet. server/scripts/server-startup-smoke.mjs asserts this on the bundle.
// `/images` is the same: no client route lives under it, so a missing image is a 404 rather than a page of HTML labelled
// as a successful image.
//
// Matched on the DECODED, normalised path, because express.static decodes before it looks for a file: a literal
// `app.use("/assets")` mount let `/images%2Fx.png`, `/%69mages/x.png` and `/x/..%2Fimages/x.png` be served while the
// file exists and fall through to the app's page when it does not (Codex, #1798).
const STATIC_ONLY_PATH = /^\/(?:assets|images)(?:\/|$)/i;
function staticMissNotFound(req: Request, res: Response, next: NextFunction) {
  let decoded: string;
  try {
    decoded = path.posix.normalize(decodeURIComponent(req.path));
  } catch {
    decoded = req.path; // malformed percent-encoding: express.static could not have served it either
  }
  if (!STATIC_ONLY_PATH.test(decoded)) return next();
  res
    .status(404)
    .set({ "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store, must-revalidate" })
    .json({ ok: false, error: "Not found" });
}
app.use(staticMissNotFound);

// SPA fallback for any non-API route
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api")) return next();
  if (!hasClient) {
    return res
      .status(200)
      .send("Client bundle not found. Build UI with `npm run build` to populate dist/public.");
  }
  // A missing index.html (a deploy replacing dist/public) is a 503 with Retry-After, not a 500: see lib/spa-shell.
  sendSpaShell(res, next, clientDir);
});

// FINAL: 404 for unknown API paths (keep this at the end)
app.all("/api/*", (_req: Request, res: Response) => {
  res.status(404).json({ error: "API endpoint not found" });
});

// Global error handler
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  // Detail (message and stack, which for a database failure means driver text, host names and SQL) is returned only when the runtime
  // is EXPLICITLY "development". It used to be returned whenever NODE_ENV was anything but "production", so an unset, misspelled,
  // "test" or "staging" environment answered every unhandled error with its stack trace.
  const exposeDetail = process.env.NODE_ENV === "development";
  const message = err instanceof Error ? err.message : "Unknown error";
  const stack = err instanceof Error ? err.stack : undefined;

  // A body the parsers above refused is the caller's mistake, not the server's: a 4xx with a fixed body, and the server-page headers
  // (no-store, no-referrer, nosniff), because the bodies refused this way include token-bearing auth forms. Logged by KIND ONLY: the
  // parser's error carries the whole raw body (`.body`) and its message quotes the text around the fault, and the path is left out
  // because some paths carry a token (`/shared/:token`, `/gifts/:token`). A parser fault that is the server's (5xx) stays a 500, logged
  // the same way. See lib/body-parse-refusal.ts.
  const refusal = classifyBodyParseRefusal(err);
  if (refusal) {
    console.error(`[${refusal.clientFault ? "request body refused" : "ERROR body parser"}] ${refusal.kind} (${refusal.status}) on a ${_req.method} request`);
    // Not `next(err)`: Express's default handler would log the parser's stack, whose message can quote the body.
    if (res.headersSent) return next(new Error("a refused request body arrived after the response had started"));
    setServerPageHeaders(res);
    return res.status(refusal.status).json({ error: refusal.error });
  }

  // A path parameter that does not decode is the caller's mistake too, and Express's error for it quotes the raw parameter, which can be
  // a share or gift token: a fixed 400, logged by kind only. See lib/undecodable-param.ts.
  if (isUndecodablePathParam(err)) {
    console.error(`[request refused] undecodable path parameter (400) on a ${_req.method} request`);
    if (res.headersSent) return next(new Error("an undecodable path parameter arrived after the response had started"));
    setServerPageHeaders(res);
    return res.status(400).json({ error: UNDECODABLE_PARAM_ERROR });
  }

  // ALWAYS log the error server-side
  console.error("[ERROR]", err);

  // A response is already (partly) on the wire: a second status/body would throw ERR_HTTP_HEADERS_SENT. Express's contract is to delegate
  // to its default handler, which closes the connection so the client sees a truncated response rather than a corrupted one.
  if (res.headersSent) {
    return next(err);
  }

  if (!exposeDetail) {
    res.status(500).json({ error: "Internal Server Error" });
  } else {
    // In development, include details for debugging
    res.status(500).json({
      error: "Internal Server Error",
      message,
      stack,
    });
  }
});

export default app;
