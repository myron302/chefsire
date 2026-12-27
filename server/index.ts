// server/index.ts
//
// Startup order below is load-bearing; ES module imports are evaluated top to bottom, so these
// three lines are the boot sequence:
//   1. load every supported environment source (process env, <cwd>/.env, server/.env)
//   2. validate the JWT/auth configuration against what was loaded, exiting if production is unsafe
//   3. only then construct the app, routes, database runtime and sockets
import "./lib/load-env";
import "./boot/verify-auth-config";
import "./lib/async-error-forwarding.install";
import app from "./app";
import { attachDmRealtime } from "./realtime/dmSocket";
import { attachNotificationRealtime } from "./realtime/notificationSocket";
import { initializeCronJobs } from "./cron";
import { pool } from "./db/index";
import { sweepStaleUploadsOnStartup } from "./services/upload-staging";
import { startMemberRelations } from "./lib/member-relations";

const HAS_PASSENGER_PORT = !!process.env.PORT;
const PORT = Number(process.env.PORT || 3001);

// On Plesk/Passenger, bind to 127.0.0.1 (Passenger reverse-proxies to us).
// For local/dev, 0.0.0.0 is fine.
const HOST = process.env.HOST || (HAS_PASSENGER_PORT ? "127.0.0.1" : "0.0.0.0");

console.log(
  `[ChefSire] Booting… NODE_ENV=${process.env.NODE_ENV || "development"} | HOST=${HOST} | PORT=${PORT}${
    HAS_PASSENGER_PORT ? " (from Passenger)" : ""
  }`
);
console.log(`[ChefSire] CWD: ${process.cwd()}`);

// Database connection check
if (!process.env.DATABASE_URL) {
  console.error("⚠️  WARNING: DATABASE_URL is not set! Database operations will fail.");
} else {
  console.log("✓ DATABASE_URL is configured");
}

// OpenAI key check — logs to Plesk error log so you can confirm it's loaded
if (!process.env.OPENAI_API_KEY) {
  console.warn("⚠️  WARNING: OPENAI_API_KEY is not set — AI nutrition lookup will use built-in fallback data.");
} else {
  const prefix = process.env.OPENAI_API_KEY.substring(0, 7);
  console.log(`✓ OPENAI_API_KEY is configured (starts with: ${prefix}...)`);
}

const server = app.listen(PORT, HOST, () => {
  console.log(`[ChefSire] Listening on http://${HOST}:${PORT}`);
  // Wake up Neon (free tier suspends after inactivity — warm it now so the
  // first real user request isn't delayed by a cold-start).
  if (pool) {
    pool.query("SELECT 1").catch(() => {/* non-fatal */});
  }
  // Blocking and muting: create their tables now, so the post visibility predicate can apply blocks from the first
  // request rather than from the first block (lib/member-relations.ts, "Readiness"). Never holds the server up.
  startMemberRelations();
  // Remove upload leftovers from a previous process that died mid-request. The per-request cleanup covers every
  // outcome a request can reach, but not a crash, an OOM kill or a deploy restart. It runs once, never on a
  // timer, and can never prevent startup: every failure is counted and logged rather than thrown.
  sweepStaleUploadsOnStartup().catch((error) => {
    console.warn("[uploads] startup sweep failed:", error instanceof Error ? error.message : error);
  });
});

// Attach WebSocket handlers
attachDmRealtime(server);
const notificationHelper = attachNotificationRealtime(server);

// Initialize cron jobs for periodic tasks
initializeCronJobs();

// Export notification helper for use in other parts of the app
export { notificationHelper };

// Robust error handling—exit so Passenger restarts us and shows the real log line
server.on("error", (err: any) => {
  if (err && err.code === "EADDRINUSE") {
    console.error(
      `[ChefSire] EADDRINUSE on port ${PORT}. In production (Plesk/Passenger) you must use process.env.PORT.`
    );
  } else if (err && err.code === "EACCES") {
    console.error(`[ChefSire] EACCES on port ${PORT}. Try a non-privileged port (>1024).`);
  } else {
    console.error("[ChefSire] Server error:", err);
  }
  process.exit(1);
});

process.on("unhandledRejection", (e) => {
  console.error("[ChefSire] Unhandled promise rejection:", e);
  process.exit(1);
});

process.on("uncaughtException", (e) => {
  console.error("[ChefSire] Uncaught exception:", e);
  process.exit(1);
});
