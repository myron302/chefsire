/**
 * Every drizzle `sql` tagged template in shipped server code, rendered to text PostgreSQL can PREPARE: each substitution becomes a
 * `$n` placeholder, a nested `sql` template is inlined, and `sql.raw("literal")` is inlined. A conditional whose branches are `sql`
 * templates yields one VARIANT per branch (Codex on #1686: checking one branch left the other unchecked), up to MAX_VARIANTS per
 * template. Anything else that builds SQL (`sql.raw(variable)`, `sql.join`, `sql.identifier`, too many variants) marks the template
 * `unresolved`, and a substitution that is really a fragment in a variable usually makes the text a syntax error. Both are reported as
 * "not checkable", never as clean.
 *
 * The tag is found through the file's imports from drizzle-orm, so `import { sql as q }` and `import * as d` (`d.sql`) are found too
 * (Codex on #1686). Tagged templates with any OTHER tag whose text starts like a statement are returned by `unrecognizedSqlTags`, so a
 * SQL tag this file does not know about cannot hide statements.
 *
 * Parsed with the TypeScript compiler API, not a regex, so template boundaries and nesting are the compiler's.
 */
import ts from "typescript";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

export type RawSqlTemplate = { file: string; line: number; text: string; unresolved: boolean; variant: number };

const MAX_VARIANTS = 32;

/** The expressions that name drizzle's `sql` in this file: `sql`, a renamed import, or `<namespace>.sql`. */
function sqlNames(sf: ts.SourceFile) {
  const names = new Set<string>();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || st.moduleSpecifier.text !== "drizzle-orm") continue;
    const b = st.importClause?.namedBindings;
    if (b && ts.isNamedImports(b)) for (const el of b.elements) { if ((el.propertyName ?? el.name).text === "sql") names.add(el.name.text); }
    if (b && ts.isNamespaceImport(b)) names.add(`${b.name.text}.sql`);
  }
  return names;
}

/** Leading whitespace, `-- line` and block comments removed, for deciding what kind of statement a template is (Codex on #1686). */
const withoutLeadingComments = (text: string) => text.replace(/^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/, "");
export const isRuntimeDdl = (text: string) => /^(CREATE|ALTER|DO\s)/i.test(withoutLeadingComments(text));
export const isStatement = (text: string) => /^(SELECT|WITH|INSERT|UPDATE|DELETE)\b/i.test(withoutLeadingComments(text));

/** Templates in one source text: one entry per outermost `sql` template per variant. */
export function rawSqlTemplatesIn(file: string, source: string): RawSqlTemplate[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const names = sqlNames(sf);
  const isSqlTag = (n: ts.Node): n is ts.TaggedTemplateExpression => ts.isTaggedTemplateExpression(n) && names.has(n.tag.getText());
  const sqlCall = (e: ts.Expression) => {
    if (!ts.isCallExpression(e) || !ts.isPropertyAccessExpression(e.expression)) return null;
    return names.has(e.expression.expression.getText()) ? e.expression.name.text : null;
  };

  /** `(x)`, `x as T`, `x!`, `x satisfies T`, `<T>x` are the same expression to Drizzle (Codex on #1686). */
  const unwrap = (e: ts.Expression): ts.Expression => {
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
    return e;
  };

  // Each rendering is a list of variants; `counter` numbers placeholders per variant.
  type Partial = { text: string; n: number };
  const rendered = new Set<ts.Node>();
  const render = (tpl: ts.TaggedTemplateExpression, state: { unresolved: boolean }, startN: number): Partial[] => {
    rendered.add(tpl);
    const t = tpl.template;
    if (ts.isNoSubstitutionTemplateLiteral(t)) return [{ text: t.text, n: startN }];
    let acc: Partial[] = [{ text: t.head.text, n: startN }];
    for (const span of t.templateSpans) {
      const e = unwrap(span.expression);
      const next: Partial[] = [];
      for (const p of acc) {
        const pieces: Partial[] = [];
        if (isSqlTag(e)) pieces.push(...render(e, state, p.n));
        else if (ts.isConditionalExpression(e) && (isSqlTag(unwrap(e.whenTrue)) || isSqlTag(unwrap(e.whenFalse)))) {
          for (const branch of [unwrap(e.whenTrue), unwrap(e.whenFalse)]) {
            if (isSqlTag(branch)) pieces.push(...render(branch, state, p.n));
            else { pieces.push({ text: `$${p.n + 1}`, n: p.n + 1 }); state.unresolved = true; }
          }
        } else if (sqlCall(e)) {
          const a = (e as ts.CallExpression).arguments[0];
          if (sqlCall(e) === "raw" && a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))) pieces.push({ text: a.text, n: p.n });
          else { state.unresolved = true; pieces.push({ text: `$${p.n + 1}`, n: p.n + 1 }); }
        } else pieces.push({ text: `$${p.n + 1}`, n: p.n + 1 });
        for (const piece of pieces) next.push({ text: p.text + piece.text + span.literal.text, n: piece.n });
      }
      acc = next;
      if (acc.length > MAX_VARIANTS) { state.unresolved = true; acc = acc.slice(0, MAX_VARIANTS); }
    }
    return acc;
  };

  // A template inside another is skipped only if the outer one's rendering actually included it; one hidden inside, say, a function
  // call in a substitution is returned on its own, so no template disappears.
  const out: RawSqlTemplate[] = [];
  const visit = (n: ts.Node, insideSql: boolean) => {
    if (isSqlTag(n) && !rendered.has(n)) {
      const state = { unresolved: false };
      const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
      render(n, state, 0).forEach((v, variant) => out.push({ file, line, text: v.text, unresolved: state.unresolved, variant }));
    }
    ts.forEachChild(n, (c) => visit(c, false));
  };
  visit(sf, false);
  return out;
}

/** Tagged templates whose tag is NOT drizzle's `sql` but whose text starts like a SQL statement: `file:line tag`. */
export function unrecognizedSqlTags(file: string, source: string) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const names = sqlNames(sf);
  const found: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isTaggedTemplateExpression(n) && !names.has(n.tag.getText())) {
      const head = ts.isNoSubstitutionTemplateLiteral(n.template) ? n.template.text : n.template.head.text;
      if (isStatement(head) || isRuntimeDdl(head)) found.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${n.tag.getText()}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

/** Shipped server code: tracked `server/` TypeScript, without tests, test support, one-off scripts or quarantined migrations. */
export function shippedServerFiles(repoRoot: string) {
  return execFileSync("git", ["ls-files", "server/*.ts", "server/**/*.ts"], { cwd: repoRoot }).toString().trim().split("\n")
    .filter((f) => f && !/\.test\.|(^|\/)test-support\/|^server\/scripts\/|^server\/migration-quarantine\/|\.d\.ts$/.test(f));
}

export function shippedRawSqlTemplates(repoRoot: string) {
  return shippedServerFiles(repoRoot).flatMap((f) => rawSqlTemplatesIn(f, readFileSync(`${repoRoot}/${f}`, "utf8")));
}

export function shippedUnrecognizedSqlTags(repoRoot: string) {
  return shippedServerFiles(repoRoot).flatMap((f) => unrecognizedSqlTags(f, readFileSync(`${repoRoot}/${f}`, "utf8")));
}
