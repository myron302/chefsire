/**
 * Canaries for every secret in the server's environment, and a refusal of every outbound connection, shared by the sweeps that scan answers
 * for them: env-secret-get-sweep (every GET, called with the member's id in each slot) and param-get-sweep-member's P3 (every parameterised
 * GET on populated rows, as four kinds of caller). Moved here from env-secret-get-sweep (#1992) so both scan for exactly the same thing
 * (Greptile on #1992: P3's populated calls reach branches the env sweep's not-found calls never do).
 *
 * Both functions must run BEFORE the app is imported: module-level reads (google.ts's GOOGLE_KEY, for one) see only what is set by then.
 *
 * The list of variables is not written by hand: it is read from `server/` and `shared/` source (every name that says key, secret, token or
 * password), so a new secret is covered the day its first reader is written.
 */
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { join } from "node:path";
import { TEST_JWT_SECRET } from "./auth-test-env";

const ROOT = join(import.meta.dirname, "..", "..");

/**
 * Every variable read in shipped `server/` and `shared/` source whose name marks it as a secret. Three read shapes: `process.env.NAME` /
 * `process.env["NAME"]`; an alias `env.NAME` (jwt-config.ts reads SESSION_SECRET so); and a helper given the name, `somethingEnv("NAME")`
 * (square.ts reads SQUARE_WEBHOOK_SIGNATURE_KEY so). A fresh agent found the last two missed by the first shape alone (#1992).
 */
export function secretNamesInSource(): string[] {
  const names = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules" || entry === "test-support") continue;
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!/\.(ts|tsx|mjs|js)$/.test(entry) || /\.test\.|\.spec\./.test(entry)) continue;
      const text = readFileSync(path, "utf8");
      for (const m of text.matchAll(/process\.env(?:\.|\[["'])([A-Z][A-Z0-9_]*)/g)) names.add(m[1]);
      for (const m of text.matchAll(/\benv(?:\.|\[["'])([A-Z][A-Z0-9_]*)/g)) names.add(m[1]);
      for (const m of text.matchAll(/\b\w*[Ee]nv\(\s*["']([A-Z][A-Z0-9_]*)["']/g)) names.add(m[1]);
      // A computed read, `process.env[SOME_CONST]` (secret-box.ts names its keys so): every all-caps string literal in that file counts,
      // since the constant's value is the name (Greptile, #1992). Over-collecting only gives an unread variable a canary.
      if (/process\.env\[\s*[A-Za-z_]/.test(text)) for (const m of text.matchAll(/["']([A-Z][A-Z0-9_]{3,})["']/g)) names.add(m[1]);
    }
  };
  walk(join(ROOT, "server"));
  walk(join(ROOT, "shared"));
  return [...names].filter((n) => /(KEY|SECRET|TOKEN|PASS(WORD)?)(_|$)/.test(n)).sort();
}

// Read for E0 (a variable named here but no longer read is harmless; one read but missing here is the failure).
export const KNOWN_SECRET_NAMES = ["OPENAI_API_KEY", "GOOGLE_MAPS_API_KEY", "GOOGLE_MAPS_BROWSER_KEY", "SQUARE_ACCESS_TOKEN", "SQUARE_APPLICATION_SECRET",
  "R2_SECRET_ACCESS_KEY", "MAIL_PASS", "STAFF_SECRET_KEY", "GOOGLE_CLIENT_SECRET", "JWT_SECRET", "SESSION_SECRET",
  "SQUARE_WEBHOOK_SIGNATURE_KEY"];

// Six characters: #1981's route answered SEVEN of the OpenAI key, and an 8-character window let that mutation pass (measured). Six random
// characters of a 57-letter alphabet is about 3e10 possibilities, so a chance match in an answer is not a practical worry.
export const CANARY_WINDOW = 6;

export interface EnvCanaries {
  /** Every variable given a canary or scanned for. */
  readonly names: readonly string[];
  /** The value each variable now holds (JWT_SECRET is not here: it keeps the value the test's tokens are signed with). */
  readonly canary: Readonly<Record<string, string>>;
  /** What answers are scanned for, by name: every canary, the real token signer, and DATABASE_URL's password. */
  readonly scanned: Readonly<Record<string, string>>;
  /** The names whose value appears in `text`, as any 6-character piece or as a whole base64 / base64url encoding. */
  piecesIn(text: string): string[];
}

let installed: EnvCanaries | null = null;

const TIKTOK_ROUTES = new Set(["/api/auth/tiktok", "/api/auth/tiktok/callback"]);

/*
 * Public by design, and nothing else. Each is a value the provider itself publishes to the browser:
 *   - maps-script exists to hand the browser GOOGLE_MAPS_BROWSER_KEY (env-secret-get-sweep E1 requires it to);
 *   - TikTok's TIKTOK_CLIENT_KEY is its OAuth client id. Passport puts it in the authorize URL it redirects the browser to (the start
 *     route, and the callback when it arrives without a code). It is allowed ONLY in a Location header that points at tiktok.com, and
 *     never in a body. The client SECRET has no such exception.
 */
export function publicByDesign(canaries: EnvCanaries, route: string, name: string, r: { text: string; headers: string }): boolean {
  if (route === "/api/google/maps-script" && name === "GOOGLE_MAPS_BROWSER_KEY") return true;
  if (TIKTOK_ROUTES.has(route) && name === "TIKTOK_CLIENT_KEY") {
    if (canaries.piecesIn(r.text).includes(name)) return false;
    const location = /^location: (.*)$/m.exec(r.headers)?.[1] ?? "";
    const host = (() => { try { return new URL(location).hostname; } catch { return ""; } })();
    const others = r.headers.split("\n").filter((line) => !line.startsWith("location: ")).join("\n");
    return /(^|\.)tiktok\.com$/.test(host) && !canaries.piecesIn(others).includes(name);
  }
  return false;
}

/**
 * Gives every secret-named variable a distinctive canary, and DATABASE_URL a canary password on a host that does not resolve (the caller
 * redirects the app's pool to its scratch clone). Idempotent: a second call returns the first call's canaries.
 */
export function installEnvCanaries(): EnvCanaries {
  if (installed) return installed;
  const names = [...new Set([...secretNamesInSource(), ...KNOWN_SECRET_NAMES])].sort();
  // Each canary is 28 random characters of its own (upper, lower, digits), so no 6-character window is likely shared between two variables,
  // or with anything else an answer is likely to hold. What this misses is a route that transforms the value (a hash, a length).
  const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const randomCanary = () => Array.from(randomBytes(28), (b) => ALPHABET[b % ALPHABET.length]).join("");
  const canary: Record<string, string> = {};
  for (const name of names) canary[name] = randomCanary();
  // The token signer keeps its value: auth-test-env has already resolved it, and the test's own tokens must verify. It is scanned for under
  // the value the server REALLY signs with (getJwtConfig().secret), not process.env.JWT_SECRET, which CI leaves unset so the server runs on
  // the development fallback (a fresh agent's mutation answering the signer passed when only the variable was scanned, #1992).
  const scanned: Record<string, string> = { ...canary };
  scanned.JWT_SECRET = TEST_JWT_SECRET;
  delete canary.JWT_SECRET;
  for (const [name, value] of Object.entries(canary)) process.env[name] = value;
  // DATABASE_URL is not secret-named but carries the database password.
  const dbPassword = randomCanary();
  scanned["DATABASE_URL (password)"] = dbPassword;
  process.env.DATABASE_URL = `postgres://env_sweep:${dbPassword}@env-secret.invalid:5432/none`;

  const piecesIn = (text: string): string[] => {
    const found = new Set<string>();
    for (const [name, value] of Object.entries(scanned)) {
      if (value.length < CANARY_WINDOW) continue;
      for (let i = 0; i + CANARY_WINDOW <= value.length; i++) if (text.includes(value.slice(i, i + CANARY_WINDOW))) { found.add(name); break; }
      // The whole value base64- or base64url-encoded (a fresh agent's mutation, #1992). A piece of an encoded value is not looked for.
      const b64 = Buffer.from(value).toString("base64").replace(/=+$/, "");
      if (text.includes(b64) || text.includes(Buffer.from(value).toString("base64url"))) found.add(name);
    }
    return [...found].sort();
  };
  installed = { names, canary, scanned, piecesIn };
  return installed;
}

export interface OutboundRefusal {
  /** Every refused attempt, as `<route> -> <host>`. */
  readonly outbound: string[];
  /** Names the request in flight, for the log of refused attempts. */
  setRoute(route: string): void;
  /** The real fetch, for the test's own loopback requests. */
  readonly originalFetch: typeof fetch;
}

let refusal: OutboundRefusal | null = null;
const isLoopback = (host: string | null | undefined) => !host || host === "127.0.0.1" || host === "localhost" || host === "::1";

function hostOf(args: unknown[]): string | null {
  const [first, second] = args as [unknown, unknown];
  // An options object after a URL overrides the URL's host (a fresh agent's case, #1992), so it is read first.
  const options = (second && typeof second === "object" && typeof second !== "function" ? second : first && typeof first === "object" && !(first instanceof URL) ? first : undefined) as { hostname?: string; host?: string } | undefined;
  const fromOptions = options?.hostname || options?.host?.split(":")[0];
  if (fromOptions) return fromOptions;
  if (typeof first === "string") { try { return new URL(first).hostname; } catch { return null; } }
  if (first instanceof URL) return first.hostname;
  return null;
}

/**
 * Refuses every outbound HTTP(S) request, raw socket and global fetch to a host other than loopback, before it is sent: the canaries are
 * fake, but a GET that calls Google, Square or OpenAI with them should not do so from CI. Idempotent.
 */
export function refuseOutbound(label: string): OutboundRefusal {
  if (refusal) return refusal;
  const outbound: string[] = [];
  let currentRoute = "(boot)";
  for (const mod of [http, https] as const) {
    for (const method of ["request", "get"] as const) {
      const original = (mod as any)[method].bind(mod);
      (mod as any)[method] = (...args: unknown[]) => {
        const host = hostOf(args);
        if (isLoopback(host)) return original(...args);
        outbound.push(`${currentRoute} -> ${host}`);
        throw new Error(`${label}: outbound request to ${host} refused`);
      };
    }
  }
  // Raw sockets too (SMTP through nodemailer, for one). Patched at net.Socket.prototype.connect, which net.connect, tls.connect and pg's
  // `new net.Socket().connect(port, host)` all go through: a fresh agent reached a non-loopback listener with a bare Socket when only
  // net.connect was patched (#1992). pg only ever connects to 127.0.0.1 here.
  const originalSocketConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
    const [first, second] = args;
    let host: string | null = null;
    if (Array.isArray(first)) host = first[0]?.host ?? null; // internal normalized form: [options, callback]
    else if (first && typeof first === "object") host = first.path ? null : (first.host ?? null);
    else if (typeof first === "number" || (typeof first === "string" && /^\d+$/.test(first))) host = typeof second === "string" ? second : null;
    if (isLoopback(host)) return (originalSocketConnect as any).apply(this, args);
    outbound.push(`${currentRoute} -> ${host} (socket)`);
    throw new Error(`${label}: outbound socket to ${host} refused`);
  } as any;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
    const host = (() => { try { return new URL(url).hostname; } catch { return null; } })();
    if (isLoopback(host)) return originalFetch(input, init);
    outbound.push(`${currentRoute} -> ${host}`);
    throw new TypeError(`${label}: outbound fetch to ${host} refused`);
  }) as typeof fetch;
  refusal = { outbound, setRoute: (route) => { currentRoute = route; }, originalFetch };
  return refusal;
}
