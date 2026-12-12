/**
 * Every drizzle `sql` tagged template in shipped server code, rendered to text PostgreSQL can PREPARE: each substitution becomes a
 * `$n` placeholder, a nested `sql` template is inlined, a conditional between `sql` templates takes the branch that is a template, and
 * `sql.raw("literal")` is inlined. Anything else that builds SQL (`sql.raw(variable)`, `sql.join`, `sql.identifier`) marks the template
 * `unresolved`, and a substitution that is really a fragment in a variable usually makes the text a syntax error. Both are reported as
 * "not checkable", never as clean.
 *
 * Parsed with the TypeScript compiler API, not a regex, so template boundaries and nesting are the compiler's.
 */
import ts from "typescript";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

export type RawSqlTemplate = { file: string; line: number; text: string; unresolved: boolean };

const isSqlTag = (n: ts.Node): n is ts.TaggedTemplateExpression => ts.isTaggedTemplateExpression(n) && n.tag.getText() === "sql";

function render(tpl: ts.TaggedTemplateExpression, state: { n: number; unresolved: boolean }): string {
  const t = tpl.template;
  if (ts.isNoSubstitutionTemplateLiteral(t)) return t.text;
  let s = t.head.text;
  for (const span of t.templateSpans) {
    const e = span.expression;
    let piece: string;
    if (isSqlTag(e)) piece = render(e, state);
    else if (ts.isConditionalExpression(e) && (isSqlTag(e.whenTrue) || isSqlTag(e.whenFalse))) {
      piece = render((isSqlTag(e.whenTrue) ? e.whenTrue : e.whenFalse) as ts.TaggedTemplateExpression, state);
    } else if (ts.isCallExpression(e) && /^sql\.(raw|join|identifier)$/.test(e.expression.getText())) {
      const a = e.arguments[0];
      if (e.expression.getText() === "sql.raw" && a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))) piece = a.text;
      else { state.unresolved = true; piece = `$${++state.n}`; }
    } else piece = `$${++state.n}`;
    s += piece + span.literal.text;
  }
  return s;
}

/** The outermost `sql` templates in one source text. */
export function rawSqlTemplatesIn(file: string, source: string): RawSqlTemplate[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const out: RawSqlTemplate[] = [];
  const visit = (n: ts.Node, insideSql: boolean) => {
    if (isSqlTag(n) && !insideSql) {
      const state = { n: 0, unresolved: false };
      const text = render(n, state);
      out.push({ file, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, text, unresolved: state.unresolved });
    }
    ts.forEachChild(n, (c) => visit(c, insideSql || isSqlTag(n)));
  };
  visit(sf, false);
  return out;
}

/** Shipped server code: tracked `server/` TypeScript, without tests, test support, one-off scripts or quarantined migrations. */
export function shippedServerFiles(repoRoot: string) {
  return execFileSync("git", ["ls-files", "server/*.ts", "server/**/*.ts"], { cwd: repoRoot }).toString().trim().split("\n")
    .filter((f) => f && !/\.test\.|(^|\/)test-support\/|^server\/scripts\/|^server\/migration-quarantine\/|\.d\.ts$/.test(f));
}

export function shippedRawSqlTemplates(repoRoot: string) {
  return shippedServerFiles(repoRoot).flatMap((f) => rawSqlTemplatesIn(f, readFileSync(`${repoRoot}/${f}`, "utf8")));
}

export const isRuntimeDdl = (text: string) => /^\s*(CREATE|ALTER|DO\s)/i.test(text);
export const isStatement = (text: string) => /^\s*(SELECT|WITH|INSERT|UPDATE|DELETE)\b/i.test(text);
