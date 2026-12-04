#!/usr/bin/env node
/**
 * Fails when TypeScript cannot resolve a NAME anywhere in the project.
 *
 * Why this exists, and why it is narrower than "tsc passes": the repository carries about a thousand type errors
 * (993 on 2026-12-04), so a full typecheck cannot gate CI today. But one family of those errors is not a typing
 * question at all. "Cannot find name 'x'" on a value is a ReferenceError the moment that line runs:
 *
 *   - #903 (2026-03-23) moved campaign routes into server/routes/drinks/*.ts and never handed them sixteen names.
 *     Creating, editing and following a campaign answered 500 for eight months (#1576).
 *   - client/src/pages/drinks/creator-public.tsx rendered `joinMembershipMutation.isPending`, which was never
 *     defined, inside the member-only collection card shown to a signed-in non-member: the page that sells a
 *     membership threw while rendering it.
 *
 * tsc reported every one of those, 90 in all, and nothing read the report. So this gate fails on that family only,
 * by SIGNATURE rather than by count: one new unresolved name fails CI regardless of how many other errors exist.
 * Type-only unresolved names (an interface nobody imported) are included on purpose -- they are cheap to fix, and
 * telling them apart from values here would be a second, weaker typechecker.
 *
 * Usage: node server/scripts/check-unresolved-names.mjs [-p <tsconfig dir or file>]...
 */
import { existsSync, statSync } from "node:fs";
import { resolve, join } from "node:path";
import { createRequire } from "node:module";

const ts = createRequire(import.meta.url)("typescript");

// TS2304 Cannot find name 'x'.  TS2552 Cannot find name 'x'. Did you mean 'y'?
// TS2662/TS2663 Cannot find name 'x'. Did you mean the static/instance member 'this.x'?
const UNRESOLVED = new Set([2304, 2552, 2662, 2663]);

// One or more projects: `-p a -p b`. CI checks the root project and scripts/ (which the root does not include).
const args = process.argv.slice(2);
const projects = [];
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "-p" || args[i] === "--project") {
    if (!args[i + 1]) { console.error("check-unresolved-names: -p needs a value"); process.exit(2); }
    projects.push(args[i + 1]);
    i += 1;
  }
}
if (projects.length === 0) projects.push(".");

const refuse = (project, why, diagnostics = []) => {
  console.error(`check-unresolved-names: ${project}: ${why} -- refusing to call that clean.`);
  for (const d of diagnostics.slice(0, 20)) console.error(`  ${format(d)}`);
  process.exit(2);
};
const format = (d) => {
  const text = ts.flattenDiagnosticMessageText(d.messageText, " ");
  if (!d.file || d.start === undefined) return `TS${d.code}  ${text}`;
  const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
  return `${d.file.fileName}:${line + 1}:${character + 1}  TS${d.code}  ${text}`;
};

// Run through the compiler API rather than the tsc CLI, because the CLI can decide to check nothing and still
// exit cleanly. Codex found three such ways on #1577, each now refused or overridden below:
//   1. a reference-only project (`files: []` + `references`) contains no source file;
//   2. a single SYNTAX error anywhere makes tsc skip semantic diagnostics for the whole project, so a missing
//      name next to it went unreported -- here semantic diagnostics are asked for directly, and a syntax error
//      is refused besides, since a file that does not parse cannot be said to resolve its names;
//   3. `noCheck: true` (directly or through `extends`) disables type checking -- forced off here.
const unresolved = [];
for (const project of projects) {
  const configPath = existsSync(project) && statSync(project).isDirectory() ? join(project, "tsconfig.json") : project;
  if (!existsSync(configPath)) refuse(project, `no tsconfig at ${configPath}`);
  const configErrors = [];
  const parsed = ts.getParsedCommandLineOfConfigFile(resolve(configPath), { noCheck: false, noEmit: true }, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => configErrors.push(d),
  });
  if (!parsed || configErrors.length > 0) refuse(project, "its tsconfig could not be read", configErrors);
  const optionErrors = parsed.errors.filter((d) => d.category === ts.DiagnosticCategory.Error);
  if (optionErrors.length > 0) refuse(project, "its tsconfig has errors, so the code was not checked as configured", optionErrors);

  const options = { ...parsed.options, noCheck: false, noEmit: true, incremental: false, composite: false };
  delete options.tsBuildInfoFile;
  const program = ts.createProgram({ rootNames: parsed.fileNames, options, projectReferences: parsed.projectReferences });
  const sources = program.getSourceFiles().filter((f) => !f.isDeclarationFile && !/[\\/]node_modules[\\/]/.test(f.fileName) && /\.[cm]?[jt]sx?$/.test(f.fileName));
  if (sources.length === 0) refuse(project, "it contains no source file the compiler would check");

  const global = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics()].filter((d) => d.category === ts.DiagnosticCategory.Error);
  if (global.length > 0) refuse(project, "the compiler reported a configuration or global error", global);
  const syntax = sources.flatMap((f) => program.getSyntacticDiagnostics(f));
  if (syntax.length > 0) refuse(project, `${syntax.length} syntax error(s): a file that does not parse cannot be checked for names`, syntax);

  const semantic = sources.flatMap((f) => program.getSemanticDiagnostics(f));
  const found = semantic.filter((d) => UNRESOLVED.has(d.code));
  console.log(`check-unresolved-names: ${project}: ${sources.length} source file(s), ${semantic.length} semantic diagnostic(s), ${found.length} unresolved name(s).`);
  unresolved.push(...found);
}

if (unresolved.length > 0) {
  console.error("\nEach of these is a ReferenceError (or an unchecked type) waiting for the line to run:\n");
  for (const d of unresolved) console.error(`  ${format(d)}`);
  console.error("\nImport the name, pass it through the context it comes from, or define it. Do not suppress it.");
  process.exit(1);
}
