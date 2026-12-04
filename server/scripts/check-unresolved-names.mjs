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
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

// TS2304 Cannot find name 'x'.  TS2552 Cannot find name 'x'. Did you mean 'y'?
// TS2662/TS2663 Cannot find name 'x'. Did you mean the static/instance member 'this.x'?
const UNRESOLVED = new Set(["TS2304", "TS2552", "TS2662", "TS2663"]);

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

const tscBin = createRequire(import.meta.url).resolve("typescript/bin/tsc");
const runTsc = (extra, project) => {
  const r = spawnSync(process.execPath, ["--max-old-space-size=6144", tscBin, ...extra, "--pretty", "false", "-p", project], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.error) { console.error(`check-unresolved-names: could not run tsc: ${r.error.message}`); process.exit(2); }
  return { status: r.status, output: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};

const unresolved = [];
for (const project of projects) {
  // Codex's P2 on #1577: a solution-style tsconfig (`files: []` plus `references`) makes `tsc -p` check NOTHING
  // and print nothing, which no diagnostic-based refusal can see. So first ask tsc which files the project
  // actually contains, and refuse a project with no source file of its own -- whatever the reason.
  const listed = runTsc(["--listFilesOnly"], project);
  const sources = listed.output.split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l && !/[\\/]node_modules[\\/]/.test(l) && !/\.d\.[cm]?ts$/.test(l) && /\.[cm]?tsx?$/.test(l));
  if (sources.length === 0) {
    console.error(`check-unresolved-names: project ${project} contains no source file tsc would check -- refusing to call that clean.`);
    console.error(listed.output.slice(0, 2000));
    process.exit(2);
  }

  const { status, output } = runTsc(["--noEmit"], project);
  const diagnostics = [...output.matchAll(/^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/gm)].map((m) => ({
    file: m[1], line: Number(m[2]), column: Number(m[3]), code: m[4], message: m[5],
  }));

  // The vacuous pass this campaign keeps finding, closed here: tsc exiting non-zero while printing no diagnostic
  // this script can read means the config, the install or the output format broke -- not that the code is clean.
  if (status !== 0 && diagnostics.length === 0) {
    console.error(`check-unresolved-names: tsc failed on ${project} but printed no diagnostic this script could parse -- refusing to call that clean.`);
    console.error(output.slice(0, 4000));
    process.exit(2);
  }

  // And the same refusal when tsc DID print a diagnostic, but about its own configuration rather than the code. The
  // first version of this script read a broken tsconfig.json as "one diagnostic, no unresolved names" and exited 0;
  // its own self-test caught that. A config or option error means nothing was checked.
  // TS5xxx are compiler-option errors. TS6xxx is NOT used: it includes code diagnostics such as TS6133 (declared but
  // never read), which would turn an ordinary unused variable into a refusal.
  const configErrors = diagnostics.filter((d) => /\.json$/i.test(d.file) || /^TS5\d{3}$/.test(d.code));
  const globalErrors = [...output.matchAll(/^error (TS\d+): (.*)$/gm)];
  if (configErrors.length > 0 || globalErrors.length > 0) {
    console.error(`check-unresolved-names: tsc reported a configuration error on ${project}, so the code was not checked -- refusing to call that clean.`);
    for (const d of configErrors) console.error(`  ${d.file}:${d.line}:${d.column}  ${d.code}  ${d.message}`);
    for (const m of globalErrors) console.error(`  ${m[1]}  ${m[2]}`);
    process.exit(2);
  }

  const found = diagnostics.filter((d) => UNRESOLVED.has(d.code));
  console.log(`check-unresolved-names: ${project}: ${sources.length} source file(s), ${diagnostics.length} diagnostic(s), ${found.length} unresolved name(s).`);
  unresolved.push(...found);
}

if (unresolved.length > 0) {
  console.error("\nEach of these is a ReferenceError (or an unchecked type) waiting for the line to run:\n");
  for (const d of unresolved) console.error(`  ${d.file}:${d.line}:${d.column}  ${d.code}  ${d.message}`);
  console.error("\nImport the name, pass it through the context it comes from, or define it. Do not suppress it.");
  process.exit(1);
}
