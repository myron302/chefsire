/**
 * The gate in check-unresolved-names.mjs, shown able to fail -- a gate nobody has seen say no is decoration.
 * Each case is a throwaway TypeScript project in a temp directory, so this never depends on the state of the repo.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./check-unresolved-names.mjs", import.meta.url));

function project(files, tsconfig = { compilerOptions: { strict: true, noEmit: true, target: "es2022", module: "esnext", moduleResolution: "bundler", skipLibCheck: true, types: [] }, include: ["*.ts"] }) {
  const dir = mkdtempSync(join(tmpdir(), "unresolved-names-"));
  writeFileSync(join(dir, "tsconfig.json"), typeof tsconfig === "string" ? tsconfig : JSON.stringify(tsconfig));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  const run = spawnSync(process.execPath, [SCRIPT, "-p", dir], { encoding: "utf8" });
  rmSync(dir, { recursive: true, force: true });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

test("a value nobody defined fails the gate and is named, with its file and line", () => {
  // The #1576 shape: a handler calling a helper that was never passed in.
  const r = project({ "route.ts": "export function handler() {\n  return validateCreatorCampaignLinks(1);\n}\n" });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /route\.ts:2:\d+\s+TS2304\s+Cannot find name 'validateCreatorCampaignLinks'/);
});

test("the did-you-mean variant (TS2552) fails too", () => {
  const r = project({ "page.ts": "const joinMembership = 1;\nexport const x = joinMembershp;\n" });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /TS2552/);
});

test("an unimported TYPE fails as well, on purpose", () => {
  const r = project({ "data.ts": "export const items: DetoxRecipe[] = [];\n" });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /Cannot find name 'DetoxRecipe'/);
});

test("other type errors do NOT fail it -- the gate is the unresolved-name family only", () => {
  const r = project({ "ok.ts": "export const n: number = 'not a number';\n" });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /1 semantic diagnostic\(s\), 0 unresolved name\(s\)/);
});

test("an unused local (TS6133) is a code diagnostic, not a config error, and does not fail it", () => {
  const r = project({ "ok.ts": "export function f() { const unused = 1; return 2; }\n" },
    { compilerOptions: { strict: true, noEmit: true, noUnusedLocals: true, target: "es2022", module: "esnext", moduleResolution: "bundler", skipLibCheck: true, types: [] }, include: ["*.ts"] });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /1 semantic diagnostic\(s\), 0 unresolved name\(s\)/);
});

test("a clean project passes", () => {
  const r = project({ "ok.ts": "export const n: number = 1;\n" });
  assert.equal(r.status, 0, r.out);
});

test("tsc failing without a readable diagnostic is refused, not called clean", () => {
  // A broken tsconfig makes tsc exit non-zero with a config error the per-file pattern does not match.
  const r = project({ "ok.ts": "export const n = 1;\n" }, "{ this is not json");
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /refusing to call that clean/);
});

const OPTIONS = { strict: true, noEmit: true, target: "es2022", module: "esnext", moduleResolution: "bundler", skipLibCheck: true, types: [] };

test("a reference-only project, which tsc -p checks nothing in, is refused -- Codex's P2 on #1577", () => {
  // Codex's reproduction: `files: []` plus `references` to a project holding a missing name. `tsc -p` on the
  // root checks no file and prints nothing, so the first version of this gate exited 0.
  const dir = mkdtempSync(join(tmpdir(), "unresolved-names-"));
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ files: [], references: [{ path: "./sub" }] }));
  writeFileSync(join(dir, "sub", "tsconfig.json"), JSON.stringify({ compilerOptions: { ...OPTIONS, noEmit: false, composite: true, emitDeclarationOnly: true, outDir: "out" }, include: ["*.ts"] }));
  writeFileSync(join(dir, "sub", "x.ts"), "export const x = missingProductionName;\n");
  const run = spawnSync(process.execPath, [SCRIPT, "-p", dir], { encoding: "utf8" });
  const out = `${run.stdout}${run.stderr}`;
  rmSync(dir, { recursive: true, force: true });
  assert.equal(run.status, 2, out);
  assert.match(out, /contains no source file the compiler would check/);
});

test("every -p is checked: a missing name in the SECOND project still fails it", () => {
  const dir = mkdtempSync(join(tmpdir(), "unresolved-names-"));
  for (const name of ["a", "b"]) {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, "tsconfig.json"), JSON.stringify({ compilerOptions: OPTIONS, include: ["*.ts"] }));
  }
  writeFileSync(join(dir, "a", "ok.ts"), "export const n = 1;\n");
  writeFileSync(join(dir, "b", "prestart.ts"), "export const run = () => startServerNow();\n");
  const run = spawnSync(process.execPath, [SCRIPT, "-p", join(dir, "a"), "-p", join(dir, "b")], { encoding: "utf8" });
  const out = `${run.stdout}${run.stderr}`;
  rmSync(dir, { recursive: true, force: true });
  assert.equal(run.status, 1, out);
  assert.match(out, /prestart\.ts:1:\d+\s+TS2304\s+Cannot find name 'startServerNow'/);
});

test("a syntax error elsewhere does not hide a missing name -- Codex's third P2 on #1577", () => {
  // Codex's reproduction: tsc skips semantic diagnostics for the whole project when any file fails to parse, so
  // the CLI-based gate reported one diagnostic and zero unresolved names. A file that does not parse is refused.
  const r = project({ "x.ts": "export const x = missingProductionName;\nexport const y = ;\n" });
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /syntax error/);
});

test("noCheck in the tsconfig is overridden, not obeyed -- Codex's fourth P2 on #1577", () => {
  const r = project({ "x.ts": "export const x = missingProductionName;\n" },
    { compilerOptions: { ...OPTIONS, noCheck: true }, include: ["*.ts"] });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /Cannot find name 'missingProductionName'/);
});

test("JavaScript the tsconfig checks (allowJs + checkJs) is checked too -- Codex's fifth P2 on #1577", () => {
  // Codex's reproduction: the API rewrite filtered its worklist to .ts/.tsx, so a checked .js file holding a
  // missing name was dropped and the project reported clean.
  const r = project(
    { "ok.ts": "export const n = 1;\n", "production.js": "export const result = missingProductionName;\n" },
    { compilerOptions: { ...OPTIONS, allowJs: true, checkJs: true }, include: ["*.ts", "*.js"] },
  );
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /production\.js:1:\d+\s+TS2304\s+Cannot find name 'missingProductionName'/);
});
