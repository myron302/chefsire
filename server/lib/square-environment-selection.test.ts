/**
 * Square environment selection: ONE authoritative, fail-closed policy (server/lib/square-environment.ts) shared by every integration.
 *
 *  - SQUARE_ENV unset: Sandbox outside a production runtime; a configuration FAULT under NODE_ENV=production (never silently LIVE).
 *  - SQUARE_ENV invalid: always a fault. SQUARE_ENV=sandbox: Sandbox everywhere.
 *  - SQUARE_ENV=production: LIVE only with NODE_ENV=production AND SQUARE_LIVE_PAYMENTS_ENABLED=true.
 *
 * Pure: no network call is made and no production endpoint is contacted.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SquareEnvironment } from "square";
import ts from "typescript";
import { SquareEnvironmentConfigError, isExplicitSandboxEnvironment, resolveSquareEnvironment, tryResolveSquareEnvironment } from "./square-environment";
import {
  createConnectedSquareClient,
  createPlatformSquareClient,
  squareApiEnvironment,
  squareEnvironmentConfigured,
  squareEnvironmentName,
  squareOauthApplication,
  squareOauthAuthorizeUrl,
} from "./square-integration";
import { assertSquareSandboxOnly, cateringSquarePaymentsEnabled, cateringSquareSandboxReady, SquareSandboxOnlyError } from "./square-checkout";
import { weddingSquareSandboxPreflight, WeddingSquareSandboxUnavailableError } from "./wedding-square-enrollment-preflight";
import { getSquareClient as getDrinksSquareClient, getSquareConfigError, isSquareConfigured, requireWebhookKey } from "./square";

const KEYS = [
  "SQUARE_ENV", "NODE_ENV", "SQUARE_LIVE_PAYMENTS_ENABLED", "SQUARE_APPLICATION_ID", "SQUARE_APPLICATION_SECRET",
  "SQUARE_ACCESS_TOKEN", "SQUARE_LOCATION_ID", "SQUARE_WEBHOOK_SIGNATURE_KEY",
  "SQUARE_CATERING_WEBHOOK_SIGNATURE_KEY", "SQUARE_CATERING_WEBHOOK_NOTIFICATION_URL",
];

function withEnv<T>(values: Record<string, string | undefined>, fn: () => T): T {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(values)) if (value !== undefined) process.env[key] = value;
  try { return fn(); } finally {
    for (const key of KEYS) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  }
}

const LIVE = { SQUARE_ENV: "production", NODE_ENV: "production", SQUARE_LIVE_PAYMENTS_ENABLED: "true" };
const CREDS = { SQUARE_ACCESS_TOKEN: "tok", SQUARE_LOCATION_ID: "loc", SQUARE_APPLICATION_ID: "app", SQUARE_APPLICATION_SECRET: "secret" };

/** The minimum a wedding-square sandbox enrollment preflight accepts, so this file can ask it what it thinks "sandbox" is. */
const SANDBOX_PREFLIGHT_ENV: Record<string, string> = {
  WEDDING_SQUARE_SANDBOX_ENROLLMENT_ENABLED: "true",
  SQUARE_ENV: "sandbox",
  SQUARE_ACCESS_TOKEN: "tok",
  WEDDING_SQUARE_SANDBOX_MERCHANT_ID: "merchant",
  SQUARE_LOCATION_ID: "loc",
  WEDDING_SQUARE_SANDBOX_PREMIUM_PLAN_VARIATION_ID: "pv",
  WEDDING_SQUARE_SANDBOX_ELITE_PLAN_VARIATION_ID: "ev",
  WEDDING_SQUARE_SANDBOX_PREMIUM_PLAN_ID: "pp",
  WEDDING_SQUARE_SANDBOX_ELITE_PLAN_ID: "ep",
};

/* ---------------------------------------------- the policy itself ---------------------------------------------- */

test("missing SQUARE_ENV: Sandbox outside a production runtime, a fault under NODE_ENV=production -- never LIVE", () => {
  for (const nodeEnv of ["development", "test", undefined]) {
    for (const blank of [undefined, "", "   "]) {
      withEnv({ SQUARE_ENV: blank, NODE_ENV: nodeEnv }, () => {
        assert.equal(squareEnvironmentName(), "sandbox", `${nodeEnv}/${JSON.stringify(blank)}`);
        assert.equal(squareApiEnvironment(), SquareEnvironment.Sandbox);
      });
    }
  }
  for (const blank of [undefined, "", "  "]) {
    withEnv({ SQUARE_ENV: blank, NODE_ENV: "production", SQUARE_LIVE_PAYMENTS_ENABLED: "true" }, () => {
      assert.throws(() => resolveSquareEnvironment(), (error: unknown) => error instanceof SquareEnvironmentConfigError && error.reason === "missing_in_production_runtime");
      assert.throws(() => squareApiEnvironment(), SquareEnvironmentConfigError);
      assert.equal(tryResolveSquareEnvironment(), null);
      assert.equal(squareEnvironmentConfigured(), false);
    });
  }
});

test("invalid or ambiguous SQUARE_ENV is always a fault, in every runtime, even with the live flag set", () => {
  for (const value of ["prod", "live", "sandbx", "production!", "1", "true", "staging", "sandbox,production", "production sandbox", "bogus-secret-looking-value"]) {
    for (const nodeEnv of ["production", "development", "test", undefined]) {
      withEnv({ SQUARE_ENV: value, NODE_ENV: nodeEnv, SQUARE_LIVE_PAYMENTS_ENABLED: "true" }, () => {
        assert.throws(() => resolveSquareEnvironment(), (error: unknown) => error instanceof SquareEnvironmentConfigError && error.reason === "invalid_value", value);
        assert.equal(tryResolveSquareEnvironment(), null);
      });
    }
  }
});

test("SQUARE_ENV=sandbox selects Sandbox whatever NODE_ENV says (value trimmed, case-insensitive)", () => {
  for (const nodeEnv of ["production", "development", "test", undefined]) {
    for (const value of ["sandbox", " Sandbox ", "SANDBOX"]) {
      withEnv({ SQUARE_ENV: value, NODE_ENV: nodeEnv }, () => {
        assert.equal(squareEnvironmentName(), "sandbox");
        assert.equal(squareApiEnvironment(), SquareEnvironment.Sandbox);
      });
    }
  }
});

test("isExplicitSandboxEnvironment: sandbox only when it is said out loud, and never for anything that could be LIVE", () => {
  // The stricter variant the wedding-square sandbox subsystem needs. It is the only reason any of those 42 modules
  // used to read SQUARE_ENV themselves, so what it means has to be pinned here rather than inferred from its name.
  for (const nodeEnv of ["production", "development", "test", undefined]) {
    withEnv({ SQUARE_ENV: "sandbox", NODE_ENV: nodeEnv }, () => assert.equal(isExplicitSandboxEnvironment(), true, `sandbox / ${nodeEnv}`));
  }
  // It does NOT trim or fold case, unlike the policy, and that is deliberate. An earlier version did, which left the
  // wedding-square subsystem half-converted: these gates accepted "Sandbox" while sandboxEnvironmentSchema in
  // wedding-square-enrollment-preflight.ts still required the exact token, so enrollment got further in and then
  // failed anyway. This case holds the helper to the comparison those 44 files were already making, and pins it to
  // the schema's own literal, so the two cannot drift apart without a test failing.
  for (const value of [" Sandbox ", "SANDBOX", "Sandbox", "sandbox "]) {
    withEnv({ SQUARE_ENV: value }, () => assert.equal(isExplicitSandboxEnvironment(), false, `${JSON.stringify(value)} is not the exact token`));
    assert.throws(() => weddingSquareSandboxPreflight({ ...SANDBOX_PREFLIGHT_ENV, SQUARE_ENV: value }, "premium"), WeddingSquareSandboxUnavailableError, `preflight agrees about ${JSON.stringify(value)}`);
  }
  assert.equal(isExplicitSandboxEnvironment({ SQUARE_ENV: "sandbox" } as NodeJS.ProcessEnv), true);
  assert.doesNotThrow(() => weddingSquareSandboxPreflight({ ...SANDBOX_PREFLIGHT_ENV, SQUARE_ENV: "sandbox" }, "premium"), "and about the exact token");
  // Unlike the policy, it does NOT default: an unset or blank SQUARE_ENV is "not said", not Sandbox. That is the
  // difference the subsystem depends on -- the feature must not start on an inherited default.
  for (const value of [undefined, "", "   "]) {
    for (const nodeEnv of ["production", "development", "test", undefined]) {
      withEnv({ SQUARE_ENV: value, NODE_ENV: nodeEnv }, () => assert.equal(isExplicitSandboxEnvironment(), false, `${JSON.stringify(value)} / ${nodeEnv}`));
    }
  }
  // And nothing that is, or could become, LIVE ever reads as sandbox.
  for (const env of [LIVE, { ...LIVE, SQUARE_LIVE_PAYMENTS_ENABLED: undefined }, { SQUARE_ENV: "production" }, { SQUARE_ENV: "prod" }, { SQUARE_ENV: "live" }, { SQUARE_ENV: "typo" }]) {
    withEnv(env, () => assert.equal(isExplicitSandboxEnvironment(), false, JSON.stringify(env)));
  }
  // It reads the object it is given, like the rest of the policy, and not process.env in that case.
  withEnv(LIVE, () => {
    assert.equal(isExplicitSandboxEnvironment({ SQUARE_ENV: "sandbox" } as NodeJS.ProcessEnv), true);
    assert.equal(isExplicitSandboxEnvironment({} as NodeJS.ProcessEnv), false);
  });
});

test("LIVE needs SQUARE_ENV=production AND NODE_ENV=production AND SQUARE_LIVE_PAYMENTS_ENABLED=true; any one missing refuses", () => {
  withEnv(LIVE, () => {
    assert.equal(squareEnvironmentName(), "production");
    assert.equal(squareApiEnvironment(), SquareEnvironment.Production);
  });
  withEnv({ ...LIVE, SQUARE_ENV: " Production " }, () => assert.equal(squareEnvironmentName(), "production"));
  for (const flag of [undefined, "", "false", "1", "yes", "TRUE-ish"]) {
    withEnv({ ...LIVE, SQUARE_LIVE_PAYMENTS_ENABLED: flag }, () => {
      assert.throws(() => resolveSquareEnvironment(), (error: unknown) => error instanceof SquareEnvironmentConfigError && error.reason === "live_not_enabled", String(flag));
    });
  }
  for (const nodeEnv of ["development", "test", undefined, "staging"]) {
    withEnv({ ...LIVE, NODE_ENV: nodeEnv }, () => {
      assert.throws(() => resolveSquareEnvironment(), (error: unknown) => error instanceof SquareEnvironmentConfigError && error.reason === "live_requires_production_runtime", String(nodeEnv));
    });
  }
});

test("a configuration error never echoes the configured value", () => {
  withEnv({ SQUARE_ENV: "bogus-secret-looking-value", NODE_ENV: "test" }, () => {
    try { resolveSquareEnvironment(); assert.fail("expected a throw"); } catch (error) {
      assert.ok(error instanceof SquareEnvironmentConfigError);
      assert.equal(String(error.message).includes("bogus-secret-looking-value"), false);
    }
  });
});

test("the policy accepts an explicit environment object and does not read process.env in that case", () => {
  withEnv({ SQUARE_ENV: "sandbox" }, () => {
    assert.equal(resolveSquareEnvironment({ SQUARE_ENV: "production", NODE_ENV: "production", SQUARE_LIVE_PAYMENTS_ENABLED: "true" } as NodeJS.ProcessEnv), "production");
    assert.equal(resolveSquareEnvironment({} as NodeJS.ProcessEnv), "sandbox");
  });
});

/* ------------------------------ every integration obeys it (payments, OAuth, refunds, reconciliation) ------------------------------ */

test("marketplace platform client (capture, refund, reconciliation) cannot be built for a missing / invalid / unsafe environment", () => {
  for (const env of [
    { ...CREDS, NODE_ENV: "production" },                                              // SQUARE_ENV missing in production
    { ...CREDS, NODE_ENV: "production", SQUARE_ENV: "prod" },                          // invalid
    { ...CREDS, NODE_ENV: "test", SQUARE_ENV: "production", SQUARE_LIVE_PAYMENTS_ENABLED: "true" }, // live outside production runtime
    { ...CREDS, NODE_ENV: "production", SQUARE_ENV: "production" },                    // live without the explicit flag
  ]) {
    withEnv(env, () => {
      assert.throws(() => createPlatformSquareClient(), SquareEnvironmentConfigError, JSON.stringify(env.SQUARE_ENV));
      assert.throws(() => createConnectedSquareClient("provider-token"), SquareEnvironmentConfigError);
    });
  }
  withEnv({ ...CREDS, NODE_ENV: "test", SQUARE_ENV: "sandbox" }, () => {
    assert.ok(createPlatformSquareClient());
    assert.ok(createConnectedSquareClient("provider-token"));
  });
  withEnv({ ...CREDS, ...LIVE }, () => assert.ok(createPlatformSquareClient(), "explicitly configured live is still reachable when everything is deliberate"));
});

test("a missing platform credential still fails closed in every environment", () => {
  withEnv({ NODE_ENV: "test", SQUARE_ENV: "sandbox" }, () => assert.throws(() => createPlatformSquareClient(), /SQUARE_ACCESS_TOKEN/));
  withEnv({ NODE_ENV: "test", SQUARE_ENV: "sandbox", SQUARE_ACCESS_TOKEN: "tok" }, () => assert.throws(() => createConnectedSquareClient(""), /access token is required/));
});

test("provider OAuth: not configured and no authorize URL for a missing / invalid / unsafe environment; the host follows the environment", () => {
  for (const env of [{ NODE_ENV: "production" }, { NODE_ENV: "production", SQUARE_ENV: "live" }, { NODE_ENV: "test", SQUARE_ENV: "production" }, { NODE_ENV: "production", SQUARE_ENV: "production" }]) {
    withEnv({ ...CREDS, ...env }, () => {
      assert.equal(squareOauthApplication(), null, JSON.stringify(env));
      assert.throws(() => squareOauthAuthorizeUrl(), SquareEnvironmentConfigError);
    });
  }
  withEnv({ ...CREDS, NODE_ENV: "test" }, () => {
    assert.deepEqual(squareOauthApplication(), { clientId: "app", clientSecret: "secret" });
    assert.equal(squareOauthAuthorizeUrl(), "https://connect.squareupsandbox.com/oauth2/authorize");
  });
  withEnv({ ...CREDS, NODE_ENV: "production", SQUARE_ENV: "sandbox" }, () => assert.equal(squareOauthAuthorizeUrl(), "https://connect.squareupsandbox.com/oauth2/authorize"));
  withEnv({ ...CREDS, ...LIVE }, () => assert.equal(squareOauthAuthorizeUrl(), "https://connect.squareup.com/oauth2/authorize"));
});

test("drink / membership / bundle checkout and its webhook use the same policy and fail closed", () => {
  for (const env of [{ NODE_ENV: "production" }, { NODE_ENV: "production", SQUARE_ENV: "prod" }, { NODE_ENV: "production", SQUARE_ENV: "production" }, { NODE_ENV: "test", SQUARE_ENV: "production", SQUARE_LIVE_PAYMENTS_ENABLED: "true" }]) {
    withEnv({ ...CREDS, SQUARE_WEBHOOK_SIGNATURE_KEY: "whsec", ...env }, () => {
      assert.match(String(getSquareConfigError()), /SQUARE_ENV/, JSON.stringify(env));
      assert.equal(isSquareConfigured(), false);
      assert.throws(() => getDrinksSquareClient(), /SQUARE_ENV/);
      assert.throws(() => requireWebhookKey(), /not safely configured/);
    });
  }
  // Credentials in the module-level config are read at import; the environment is read at USE time, so only the environment is exercised here.
  withEnv({ NODE_ENV: "test", SQUARE_ENV: "sandbox", SQUARE_WEBHOOK_SIGNATURE_KEY: "whsec" }, () => {
    assert.doesNotMatch(String(getSquareConfigError()), /SQUARE_ENV/, "sandbox environment is accepted (any remaining error is about credentials)");
  });
});

test("Catering stays Sandbox-only: production, missing-in-production and invalid environments are all refused", () => {
  const webhook = { SQUARE_CATERING_WEBHOOK_SIGNATURE_KEY: "k", SQUARE_CATERING_WEBHOOK_NOTIFICATION_URL: "https://chefsire.test/hook" };
  withEnv({ ...webhook, NODE_ENV: "test", SQUARE_ENV: "sandbox" }, () => {
    assert.doesNotThrow(() => assertSquareSandboxOnly());
    assert.equal(cateringSquareSandboxReady(), true);
    assert.equal(cateringSquarePaymentsEnabled(), true);
  });
  withEnv({ ...webhook, NODE_ENV: "test" }, () => assert.equal(cateringSquarePaymentsEnabled(), true, "unset outside production stays Sandbox (existing local workflow)"));
  withEnv({ ...webhook, ...LIVE }, () => {
    assert.throws(() => assertSquareSandboxOnly(), SquareSandboxOnlyError, "a fully, deliberately LIVE environment is still refused for Catering");
    assert.equal(cateringSquareSandboxReady(), false);
    assert.equal(cateringSquarePaymentsEnabled(), false);
  });
  for (const env of [{ NODE_ENV: "production" }, { NODE_ENV: "production", SQUARE_ENV: "typo" }, { NODE_ENV: "test", SQUARE_ENV: "production" }]) {
    withEnv({ ...webhook, ...env }, () => {
      assert.throws(() => assertSquareSandboxOnly());
      assert.equal(cateringSquarePaymentsEnabled(), false, JSON.stringify(env));
    });
  }
});

/* ------------------------------------- structural guard: no second policy can creep back ------------------------------------- */

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist") continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.ts$/.test(entry) && !full.includes(`${path.sep}test-support${path.sep}`)) out.push(full);
  }
  return out;
}

test("only square-environment.ts reads SQUARE_ENV, and only square-integration.ts picks an SDK environment", () => {
  for (const file of sourceFiles(SERVER)) {
    const relative = path.relative(SERVER, file);
    const text = readFileSync(file, "utf8");
    // Parser-aware (Codex on #1803): a regex took the text between two "*/*" strings for a comment and dropped it.
    const code = withoutComments(file, text);
    if (relative !== path.join("lib", "square-environment.ts")) {
      // `process.env.SQUARE_ENV` was the only shape this looked for, so `const env = process.env; env.SQUARE_ENV`
      // walked straight past it -- which is how routes/wedding-square-sandbox-card-setup.ts kept its own copy of
      // the comparison while the other 42 files were converted. Any property or destructured read counts now.
      // A schema KEY that declares the expected value (sandboxEnvironmentSchema's `SQUARE_ENV: z.literal("sandbox")`)
      // is deliberately still allowed: it validates an environment object handed to it, it does not branch on one.
      assert.doesNotMatch(code, /\w+\.SQUARE_ENV\b/, `${relative} reads SQUARE_ENV directly`);
      assert.doesNotMatch(code, /\[["']SQUARE_ENV["']\]/, `${relative} reads SQUARE_ENV directly`);
      assert.doesNotMatch(code, /\{[^}\n]*\bSQUARE_ENV\s*[,}]/, `${relative} destructures SQUARE_ENV`);
    }
    if (relative !== path.join("lib", "square-integration.ts")) {
      assert.doesNotMatch(code, /SquareEnvironment\.(Production|Sandbox)/, `${relative} chooses an SDK environment itself`);
      assert.doesNotMatch(code, /new SquareClient\(/, `${relative} builds a Square client outside the shared factory`);
    }
    assert.doesNotMatch(code, /isSandbox\b/, `${relative} derives its own sandbox flag`);
  }
});

test("marketplace capture, refund and the public config route consult the shared policy before any provider work", () => {
  const payments = readFileSync(path.join(SERVER, "routes", "payments.ts"), "utf8");
  assert.equal((payments.match(/squareEnvironmentConfigured\(\)/g) ?? []).length, 2, "capture and refund guards");
  assert.match(payments, /tryResolveSquareEnvironment\(\)/);
  assert.doesNotMatch(payments, /NODE_ENV/);
});

/* ------------------------- structural guard, second half: no LIVE call can route around the policy ------------------------- */

/**
 * The guard above forbids two SPELLINGS outside the factory: `new SquareClient(` and `SquareEnvironment.Production`. That left
 * open every other way to reach Square's LIVE API without asking `resolveSquareEnvironment`, so without the
 * `SQUARE_LIVE_PAYMENTS_ENABLED=true` switch that makes going live Myron's deliberate act (done-condition 5):
 *  - a raw `fetch("https://connect.squareup.com/v2/...")`. Eleven wedding modules already call the SANDBOX host with raw
 *    fetch, so pointing one of them at the live host is the natural edit, and nothing would have noticed;
 *  - `new Square.SquareClient(...)` after `import * as Square from "square"`, or an aliased `import { SquareClient as C }`;
 *  - a client handed the live base URL as a string `environment`, which the SDK accepts.
 * None of these existed on 2026-12-19; this makes that a rule rather than an observation. The rule is positive: outside the
 * factory, a server file may take TYPES and `WebhooksHelper` (signature checks, no network) from `square`, and nothing else,
 * and no server file but the factory may name the live API host at all. It does not catch a host assembled at runtime from
 * pieces or read from configuration; nothing static can.
 */
const FACTORY = path.join("lib", "square-integration.ts");
const RUNTIME_IMPORTS_ALLOWED_OUTSIDE_FACTORY = new Set(["WebhooksHelper"]);
const LIVE_HOST = /squareup\.com/i; // "squareupsandbox.com" does not contain this, so the Sandbox host is untouched

function scriptKindOf(fileName: string): ts.ScriptKind {
  return /\.(m|c)?js$/.test(fileName) ? ts.ScriptKind.JS : /\.tsx$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
}

/**
 * The source with its comments removed by TypeScript's own printer, so string and template contents survive intact. A
 * regex cannot do this: Codex showed on #1803 that two `Accept: "*\/*"` header strings made `/\*[\s\S]*?\*\//` swallow
 * everything between them, a live `fetch` included.
 */
function withoutComments(fileName: string, text: string): string {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, false, scriptKindOf(fileName));
  return ts.createPrinter({ removeComments: true }).printFile(source);
}

/** Every way `fileName`'s source obtains something at runtime from the `square` package, other than what is allowed. */
function squareRuntimeReachOutsideFactory(fileName: string, text: string): string[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, scriptKindOf(fileName));
  // Parentheses and type assertions are transparent: `require(("square"))` and `require("square" as const)` load it too.
  const unwrap = (node: ts.Node | undefined): ts.Node | undefined => {
    while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)
      || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node))) node = node.expression;
    return node;
  };
  const isSquare = (raw: ts.Node | undefined) => {
    const node = unwrap(raw);
    return !!node && ts.isStringLiteralLike(node) && (node.text === "square" || node.text.startsWith("square/"));
  };
  /** The argument that names the module: the first, or for `loader.call(this, "square")` / `.apply(this, ["square"])` the second. */
  const loadedName = (call: ts.CallExpression): ts.Node | undefined => {
    const callee = unwrap(call.expression);
    if (callee && ts.isPropertyAccessExpression(callee) && (callee.name.text === "call" || callee.name.text === "apply")) {
      const second = unwrap(call.arguments[1]);
      if (callee.name.text === "apply" && second && ts.isArrayLiteralExpression(second)) return second.elements[0];
      return second;
    }
    return call.arguments[0];
  };
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && isSquare(node.moduleSpecifier)) {
      const clause = node.importClause;
      if (!clause) found.push("side-effect import of square");
      else if (!clause.isTypeOnly) {
        if (clause.name) found.push(`default import ${clause.name.text}`);
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) found.push(`namespace import * as ${bindings.name.text}`);
        if (bindings && ts.isNamedImports(bindings)) {
          for (const element of bindings.elements) {
            if (element.isTypeOnly) continue;
            const imported = (element.propertyName ?? element.name).text;
            if (!RUNTIME_IMPORTS_ALLOWED_OUTSIDE_FACTORY.has(imported)) found.push(`imports ${imported}`);
            else if (element.propertyName) found.push(`imports ${imported} under another name`);
          }
        }
      }
    } else if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)
      && isSquare(node.moduleReference.expression)) {
      found.push(`import ${node.name.text} = require("square")`);
    } else if (ts.isExportDeclaration(node) && isSquare(node.moduleSpecifier) && !node.isTypeOnly) {
      const named = node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements : undefined;
      if (!named) found.push("re-exports square wholesale");
      else for (const element of named) if (!element.isTypeOnly) found.push(`re-exports ${(element.propertyName ?? element.name).text}`);
    } else if (ts.isCallExpression(node) && (isSquare(node.arguments[0]) || isSquare(loadedName(node)))) {
      // ANY call given the package name loads it, whatever the callee is called: require, module.require, a
      // createRequire(import.meta.url) loader under any name, import(). Codex on #1803 showed `module.require` and a
      // renamed createRequire walking past a check that knew only `require`. No server call passes "square" for any
      // other reason (measured 2026-12-19: none at all), so this costs nothing.
      found.push(`loads square through ${node.expression.kind === ts.SyntaxKind.ImportKeyword ? "import()" : node.expression.getText(source)}()`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function serverSources(dir: string = SERVER, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    // test-support is scanned too: shipped code imports from it (lib/closure-feature.ts takes local-test-database), so
    // excluding it would leave a directory a live call could be put in and reached from production.
    if (entry === "node_modules" || entry === "dist") continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) serverSources(full, out);
    else if (/\.(tsx?|m?js|cjs)$/.test(entry) && !/\.test\.(tsx?|m?js)$/.test(entry) && !/\.d\.ts$/.test(entry)) out.push(full);
  }
  return out;
}

test("the detector flags every shape of reaching Square around the factory, and passes what is allowed", () => {
  const flagged = (text: string, file = "x.ts") => squareRuntimeReachOutsideFactory(file, text).length > 0;
  for (const bypass of [
    'import { SquareClient } from "square";',
    'import { SquareClient as C } from "square";',
    'import { WebhooksHelper as W } from "square";',
    'import { SquareEnvironment, WebhooksHelper } from "square";',
    'import * as Square from "square"; new Square.SquareClient({});',
    'import Square from "square";',
    'import "square";',
    'import sq = require("square");',
    'export { SquareClient } from "square";',
    'export * from "square";',
    'const { SquareClient } = await import("square");',
    'import { SquareClient } from "square/legacy";',
  ]) assert.equal(flagged(bypass), true, `not flagged: ${bypass}`);
  assert.equal(flagged('const { SquareClient } = require("square");', "x.mjs"), true, "require() in a .mjs script");
  // Codex on #1803: CommonJS member calls and a renamed createRequire loader.
  assert.equal(flagged('const { SquareClient: C } = module.require("square"); new C({ token });', "x.cjs"), true, "module.require");
  assert.equal(flagged('import { createRequire } from "node:module"; const load = createRequire(import.meta.url); const { SquareClient } = load("square");', "x.mjs"), true, "createRequire under another name");
  assert.equal(flagged('const sq = globalThis.require?.call(null, "x") ?? process.mainModule.require("square/legacy");', "x.cjs"), true, "member require of a subpath");
  // Codex on #1803, round 3: a wrapped literal, and the name passed through .call / .apply.
  assert.equal(flagged('const { SquareClient: C } = require(("square")); new C({ token });', "x.cjs"), true, "parenthesised literal");
  assert.equal(flagged('const m = require("square" as string);'), true, "type assertion around the literal");
  assert.equal(flagged('const { SquareClient } = require.call(null, "square");', "x.cjs"), true, "require.call");
  assert.equal(flagged('const { SquareClient } = require.apply(null, [("square")]);', "x.cjs"), true, "require.apply");
  // Data uses of the provider name stay legal (measured 2026-12-19: 12 in 5 files, e.g. marketplace-payment.ts).
  assert.equal(flagged('const rows = where(eq(table.paymentProvider, "square")); const p = { provider: "square" as const };'), false, "the provider name as data");

  /*
   * What this guard claims, written down so review rounds have an end (the assert-coverage audit took 19): it catches every
   * way a person writing ORDINARY code loads the package or names the live host -- static import and export, require,
   * module.require, a createRequire loader under any name, import(), .call/.apply, wrapped literals, and the host as text.
   * It does NOT claim to defeat deliberate obfuscation: eval, a module name or host built from pieces or held in a
   * variable, or a path into node_modules. Nothing static can, and code written that way would not pass review.
   */
  for (const allowed of [
    'import { WebhooksHelper } from "square";',
    'import type { SquareClient, Square } from "square";',
    'import { type SquareClient, WebhooksHelper } from "square";',
    'export type { Square } from "square";',
    'import { SquareClient } from "./square-integration";',
  ]) assert.equal(flagged(allowed), false, `flagged but allowed: ${allowed}`);

  assert.match('fetch("https://connect.squareup.com/v2/payments")', LIVE_HOST);
  assert.match("const base = `https://pci-connect.squareup.com`;", LIVE_HOST);
  assert.doesNotMatch(withoutComments("x.ts", 'fetch("https://connect.squareupsandbox.com/v2/payments")'), LIVE_HOST);
  assert.doesNotMatch(withoutComments("x.ts", "// the live host is connect.squareup.com\nconst x = 1;"), LIVE_HOST);
  assert.doesNotMatch(withoutComments("x.ts", "/* connect.squareup.com */ const x = 1;"), LIVE_HOST);
  // Codex on #1803: two "*/*" strings are not a comment, and a live request between them must stay visible.
  const between = 'const a = { Accept: "*/*" };\nfetch("https://connect.squareup.com/v2/payments", { headers: a });\nconst b = { Accept: "*/*" };';
  assert.match(withoutComments("x.ts", between), LIVE_HOST, "a live call between two */* strings");
  assert.match(withoutComments("x.ts", "const u = `https://${'connect'}.squareup.com/v2`; // tail"), LIVE_HOST, "template contents survive");
  assert.match(withoutComments("x.mjs", 'const u = "https://connect.squareup.com"; /* x */'), LIVE_HOST, ".mjs is parsed too");
});

test("only square-integration.ts may name Square's LIVE host or take a client or environment from the square package", () => {
  const files = serverSources();
  const factory = files.find((file) => path.relative(SERVER, file) === FACTORY);
  assert.ok(factory, "the scan must reach the factory");
  const factoryText = readFileSync(factory, "utf8");
  // Positive controls: the factory is the one place that does both, so a scan that cannot see them is blind, not clean.
  assert.match(withoutComments(factory, factoryText), LIVE_HOST, "the factory names the live host; the scan must see it");
  assert.ok(squareRuntimeReachOutsideFactory(factory, factoryText).some((hit) => hit === "imports SquareClient"),
    "the factory imports SquareClient; the detector must see it");

  let squareImporters = 0;
  let rawSandboxCallers = 0;
  const violations: string[] = [];
  for (const file of files) {
    const relative = path.relative(SERVER, file);
    if (relative === FACTORY) continue;
    const text = readFileSync(file, "utf8");
    const code = withoutComments(file, text);
    if (/\bfrom\s*["']square(\/[^"']*)?["']/.test(code)) squareImporters++;
    if (/squareupsandbox\.com/.test(code)) rawSandboxCallers++;
    if (LIVE_HOST.test(code)) violations.push(`${relative}: names Square's live host`);
    for (const hit of squareRuntimeReachOutsideFactory(relative, text)) violations.push(`${relative}: ${hit}`);
  }
  assert.deepEqual(violations, [], "LIVE Square must go through square-integration.ts, which asks resolveSquareEnvironment");
  // Measured 2026-12-19 over 476 server source files: 5 others import from "square" (types or WebhooksHelper) and 11 call
  // the Sandbox host directly.
  // Floors, not counts: they prove the walk reached the files this guard exists for.
  assert.ok(squareImporters >= 4, `only ${squareImporters} files outside the factory mention "square"; the walk is not reaching them`);
  assert.ok(rawSandboxCallers >= 9, `only ${rawSandboxCallers} files call the Sandbox host directly; the walk is not reaching them`);
});
