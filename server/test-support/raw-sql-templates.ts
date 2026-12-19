/**
 * Every drizzle `sql` tagged template in shipped server code, rendered to text PostgreSQL can PREPARE.
 *
 * How a substitution `${e}` is rendered, using the TypeScript TYPE CHECKER for what `e` is (Codex on #1686: a SQL-valued helper call
 * rendered as a bound value made its whole predicate disappear):
 *  - a nested `sql` template (also through `(...)`, `as`, `!`, `satisfies`): inlined;
 *  - a conditional whose branches are `sql` templates: one VARIANT per branch, up to MAX_VARIANTS per template;
 *  - `sql.raw("literal")`: inlined;
 *  - a SQL-valued expression (Drizzle's SQL or anything with getSQL(), or any/unknown) that can be RESOLVED: a const whose
 *    initializer is a `sql` template, or a call to a function whose body returns exactly one `sql` template, is inlined, with the
 *    function's parameters bound to the call's arguments;
 *  - a TYPED SQL-valued expression that cannot be resolved (`sql.join`, a computed `sql.raw`, a column object, a helper with several
 *    returns): `$n`, and the template is marked `unresolved`;
 *  - an UNTYPED (`any`/`unknown`) expression that cannot be resolved: `$n` as a value, and COUNTED in `anyTyped`. Most are plain values
 *    (`req.user.id`), but one could be a fragment, so the suite holds the number of such statements to a ceiling;
 *  - anything else (a string, number, date, boolean...): a bound value, `$n`.
 * An `unresolved` template is reported as "not checkable", never as clean.
 *
 * The tag is found through the file's imports from drizzle-orm, so `import { sql as q }` and `import * as d` (`d.sql`) are found
 * too. Tagged templates with any OTHER tag whose text starts like a statement are returned by `unrecognizedSqlTags`.
 */
import ts from "typescript";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

export type RawSqlTemplate = { file: string; line: number; text: string; unresolved: boolean; variant: number; anyTyped: number };

const MAX_VARIANTS = 32;
const MAX_DEPTH = 6;

const COMPILER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  skipLibCheck: true, noEmit: true, esModuleInterop: true, resolveJsonModule: true, strict: false, types: ["node"],
};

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

/** `(x)`, `x as T`, `x!`, `x satisfies T`, `<T>x` are the same expression to Drizzle (Codex on #1686). */
const unwrap = (e: ts.Expression): ts.Expression => {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
  return e;
};

/** A program over the given absolute file paths; `virtual` supplies in-memory sources (unit tests). */
export function sqlProgram(files: string[], virtual: Record<string, string> = {}) {
  const host = ts.createCompilerHost(COMPILER_OPTIONS);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, lang, ...rest) => (name in virtual ? ts.createSourceFile(name, virtual[name], lang, true) : getSourceFile(name, lang, ...rest));
  const fileExists = host.fileExists.bind(host);
  host.fileExists = (name) => name in virtual || fileExists(name);
  const readFile = host.readFile.bind(host);
  host.readFile = (name) => (name in virtual ? virtual[name] : readFile(name));
  return ts.createProgram([...files, ...Object.keys(virtual)], COMPILER_OPTIONS, host);
}

function makeRenderer(program: ts.Program) {
  const checker = program.getTypeChecker();
  const namesBySource = new Map<ts.SourceFile, Set<string>>();
  const namesFor = (sf: ts.SourceFile) => { let n = namesBySource.get(sf); if (!n) namesBySource.set(sf, (n = sqlNames(sf))); return n; };
  const isSqlTag = (n: ts.Node): n is ts.TaggedTemplateExpression => ts.isTaggedTemplateExpression(n) && namesFor(n.getSourceFile()).has(n.tag.getText());
  const sqlCallName = (e: ts.Expression) => {
    if (!ts.isCallExpression(e) || !ts.isPropertyAccessExpression(e.expression)) return null;
    return namesFor(e.getSourceFile()).has(e.expression.expression.getText()) ? e.expression.name.text : null;
  };
  /**
   * Is this expression's value SQL ("sql"), a bound value ("value"), or not provably either ("any")? A VALUE is proved positively
   * (Codex on #1686: a generic `T`, and by the same token `object` or `{}`, can hold SQL): primitives and their literals, enums, Date,
   * binary buffers, and arrays of those. Anything Drizzle renders through getSQL() is SQL, and so is an array that may hold SQL.
   * Everything else (any, unknown, a type parameter, object, an interface without getSQL) is "any": bound as a value, and counted.
   */
  const kindOf = (e: ts.Expression): "sql" | "value" | "any" => classify(checker.getTypeAtLocation(e));
  const PRIMITIVE = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.BooleanLike |
    ts.TypeFlags.EnumLike | ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never;
  const classifying = new Set<ts.Type>();
  const classify = (type: ts.Type): "sql" | "value" | "any" => {
    // A recursive type (JSON, say) is not proved a value by going round it again (Codex on #1686: it overflowed the stack).
    if (classifying.has(type)) return "any";
    classifying.add(type);
    try {
      const parts = type.isUnion() ? type.types : [type];
      let result: "sql" | "value" | "any" = "value";
      for (const t of parts) {
        const k = classifyOne(t);
        if (k === "sql") return "sql";
        if (k === "any") result = "any";
      }
      return result;
    } finally {
      classifying.delete(type);
    }
  };
  const classifyOne = (t: ts.Type): "sql" | "value" | "any" => {
    if (t.flags & PRIMITIVE) return "value";
    if (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return "any";
    // An array of SQL chunks is rendered by Drizzle as a parenthesised list of them (Codex on #1686).
    if (checker.isArrayType(t) || checker.isTupleType(t)) return classify(checker.getUnionType(checker.getTypeArguments(t as ts.TypeReference).slice()));
    const name = (t.aliasSymbol ?? t.getSymbol())?.getName() ?? "";
    if (/^(SQL|SQLWrapper|Aliased|Placeholder|Param|Name|View|Subquery)$/.test(name)) return "sql";
    if (checker.getPropertyOfType(t, "getSQL")) return "sql"; // anything Drizzle renders through getSQL(): columns, tables, SQL objects
    if (/^(Date|Buffer|Uint8Array)$/.test(name)) return "value";
    return "any";
  };
  type Bindings = Map<ts.Symbol, { expr: ts.Expression; bindings: Bindings }>;
  const symbolOf = (e: ts.Expression) => {
    let symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(e) ? e.name : e);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    return symbol;
  };
  /**
   * Is this variable's SQL exactly its initializer? Only a `const` whose every use is a plain read: a `let` can be reassigned, and a
   * use like `x.append(...)` changes the object (Codex on #1686: `cols.append(sql\`, expiry_date\`)` was dropped). Any property
   * access on it counts as a possible change, since the SQL object's own methods are how it is changed.
   */
  const unchanged = (decl: ts.VariableDeclaration) =>
    !!(ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) && ts.isIdentifier(decl.name) && untouched(decl.name, decl.getSourceFile());
  /**
   * Is the binding named here only ever READ within `scope`? Not assigned (`x = ...`, `x += ...`, `x++`), and no property of it touched.
   * Used for consts (whole file) and for a helper's parameters (its body: Codex on #1686, `x = sql\`...\`` before the return).
   */
  const untouched = (name: ts.Identifier, scope: ts.Node) => {
    const symbol = checker.getSymbolAtLocation(name);
    let changed = false;
    const visit = (n: ts.Node) => {
      if (changed) return;
      if (ts.isIdentifier(n) && n !== name && (checker.getSymbolAtLocation(n) === symbol || checker.getShorthandAssignmentValueSymbol(n.parent) === symbol)) {
        // Climb through anything that leaves it the same reference: `(x)`, `x as T`, `x!`, and the literals of a destructuring
        // assignment (`[x] = ...`, `({ x } = ...)`), so `(x) = sql\`...\`` is an assignment too (Codex on #1686).
        let top: ts.Node = n;
        const transparent = (p: ts.Node) => ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p) || ts.isSatisfiesExpression(p)
          || ts.isTypeAssertionExpression(p) || ts.isArrayLiteralExpression(p) || ts.isObjectLiteralExpression(p) || ts.isShorthandPropertyAssignment(p)
          || (ts.isPropertyAssignment(p) && p.initializer === top) || ts.isSpreadElement(p) || ts.isSpreadAssignment(p);
        while (top.parent && transparent(top.parent)) top = top.parent;
        const parent = top.parent;
        if (top === n && (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === n) changed = true;
        if (ts.isPropertyAccessExpression(parent) && parent.expression === top) changed = true;
        if (ts.isElementAccessExpression(parent) && parent.expression === top) changed = true;
        if (ts.isBinaryExpression(parent) && parent.left === top && parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment) changed = true;
        if ((ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) && (parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken)) changed = true;
        if ((ts.isForOfStatement(parent) || ts.isForInStatement(parent)) && parent.initializer === top) changed = true;
      }
      ts.forEachChild(n, visit);
    };
    visit(scope);
    return !changed;
  };

  /**
   * The single `sql` template a SQL-valued expression stands for, or null: a const initialised with one, or a call to a function whose
   * body returns exactly one. For a call, the function's parameters are bound to the call's arguments, so `helper(sql.raw("r.id"))`
   * renders the helper's template with `r.id` where its parameter was.
   */
  const resolve = (e: ts.Expression, bindings: Bindings): { template: ts.TaggedTemplateExpression; bindings: Bindings } | null => {
    const decl = symbolOf(ts.isCallExpression(e) ? e.expression : e)?.valueDeclaration;
    if (!decl) return null;
    let fn: ts.SignatureDeclaration | undefined;
    if (ts.isVariableDeclaration(decl) && decl.initializer) {
      const init = unwrap(decl.initializer);
      if (!ts.isCallExpression(e)) return isSqlTag(init) && unchanged(decl) ? { template: init, bindings: new Map() } : null;
      if ((ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && unchanged(decl)) fn = init; // a `let` helper can be replaced (Codex on #1686)
    } else if (ts.isCallExpression(e) && ts.isFunctionDeclaration(decl) && decl.name && untouched(decl.name, decl.getSourceFile())) fn = decl;
    // An object or class method can be replaced on its object (Codex on #1686), so a method call is never resolved.
    const body = fn && (fn as ts.FunctionLikeDeclaration).body;
    if (!fn || !body || !ts.isCallExpression(e)) return null;
    // Only plain positional parameters are bound. A rest parameter, a default, or a spread argument would need their semantics (Codex on
    // #1686: binding `...xs` to one argument dropped the rest), so such a call is not resolved and its statement is unresolved.
    if (fn.parameters.some((param) => param.dotDotDotToken || param.initializer || !ts.isIdentifier(param.name))) return null;
    if (fn.parameters.some((param) => !untouched(param.name as ts.Identifier, body))) return null;
    if (e.arguments.some((a) => ts.isSpreadElement(a))) return null;
    let result: ts.Expression | undefined;
    if (ts.isExpression(body)) result = unwrap(body);
    else {
      const returns: ts.ReturnStatement[] = [];
      const find = (n: ts.Node) => { if (ts.isReturnStatement(n)) returns.push(n); else if (!ts.isFunctionLike(n)) ts.forEachChild(n, find); };
      ts.forEachChild(body, find);
      if (returns.length === 1 && returns[0].expression) result = unwrap(returns[0].expression);
    }
    if (!result || !isSqlTag(result)) return null;
    const bound: Bindings = new Map();
    fn.parameters.forEach((param, k) => {
      const sym = ts.isIdentifier(param.name) ? checker.getSymbolAtLocation(param.name) : undefined;
      const arg = (e as ts.CallExpression).arguments[k];
      if (sym && arg) bound.set(sym, { expr: arg, bindings });
    });
    return { template: result, bindings: bound };
  };

  const isSqlBranch = (e: ts.Expression): boolean => {
    const u = unwrap(e);
    return isSqlTag(u) || (ts.isConditionalExpression(u) && (isSqlBranch(u.whenTrue) || isSqlBranch(u.whenFalse)));
  };
  type Partial = { text: string; n: number };
  const rendered = new Set<ts.Node>();
  type State = { unresolved: boolean; anyTyped: number };
  const render = (tpl: ts.TaggedTemplateExpression, state: State, startN: number, depth: number, bindings: Bindings): Partial[] => {
    rendered.add(tpl);
    const t = tpl.template;
    if (ts.isNoSubstitutionTemplateLiteral(t)) return [{ text: t.text, n: startN }];
    let acc: Partial[] = [{ text: t.head.text, n: startN }];
    for (const span of t.templateSpans) {
      const e = unwrap(span.expression);
      const next: Partial[] = [];
      for (const p of acc) {
        const value = (): Partial => ({ text: `$${p.n + 1}`, n: p.n + 1 });
        const pieces: Partial[] = [];
        const sub = (x: ts.Expression, scope: Bindings): void => {
          x = unwrap(x);
          if (isSqlTag(x)) { pieces.push(...render(x, state, p.n, depth, scope)); return; }
          // A parameter of a helper being inlined stands for the argument its caller passed.
          const bound = ts.isIdentifier(x) ? scope.get(symbolOf(x) as ts.Symbol) : undefined;
          if (bound && depth < MAX_DEPTH) { sub(bound.expr, bound.bindings); return; }
          const call = sqlCallName(x);
          if (call) {
            const a = (x as ts.CallExpression).arguments[0];
            if (call === "raw" && a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))) pieces.push({ text: a.text, n: p.n });
            else { state.unresolved = true; pieces.push(value()); }
            return;
          }
          // A conditional choosing between SQL literals, at any depth (`a ? sql`x` : b ? sql`y` : sql`z``): every branch is a variant.
          // The top-level case is handled below; without this, a nested one was bound as `$n` and its SQL never checked (#1800).
          if (ts.isConditionalExpression(x) && (isSqlBranch(x.whenTrue) || isSqlBranch(x.whenFalse))) {
            sub(x.whenTrue, scope);
            sub(x.whenFalse, scope);
            return;
          }
          const kind = kindOf(x);
          if (kind === "value") { pieces.push(value()); return; }
          const target = depth < MAX_DEPTH ? resolve(x, scope) : null;
          if (target) { pieces.push(...render(target.template, state, p.n, depth + 1, target.bindings)); return; }
          // Typed SQL that cannot be resolved is unresolved. An untyped (`any`) one is far more often a plain value (`req.user.id`),
          // so it is bound as a value and COUNTED, and the suite holds that count to a ceiling (the known blind spot, ratcheted).
          if (kind === "sql") state.unresolved = true;
          else state.anyTyped++; // "any": not provably a value, not provably SQL
          pieces.push(value());
        };
        if (ts.isConditionalExpression(e) && (isSqlTag(unwrap(e.whenTrue)) || isSqlTag(unwrap(e.whenFalse)))) { sub(e.whenTrue, bindings); sub(e.whenFalse, bindings); }
        else sub(e, bindings);
        for (const piece of pieces) next.push({ text: p.text + piece.text + span.literal.text, n: piece.n });
      }
      acc = next;
      if (acc.length > MAX_VARIANTS) { state.unresolved = true; acc = acc.slice(0, MAX_VARIANTS); }
    }
    return acc;
  };
  /**
   * Places that may change a SQL object after it is made: `x.append(...)` or any use of `x.queryChunks`, where `x` is (or may be) SQL.
   * Codex on #1686 showed three ways a change escapes a check of the initial text (through an alias, a function receiving the object,
   * and a statement extended after it was written). Rather than track every alias, the suite requires there be none in shipped code,
   * and a program that has any is not checked at all.
   */
  /** SQL-shaped, or untyped (any/unknown, or a type parameter): a URLSearchParams or FormData `.append` is not a SQL change. */
  const mayBeSqlObject = (type: ts.Type): boolean =>
    (type.isUnion() ? type.types : [type]).some((t) => !!(t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) || classifyOne(t) === "sql");
  const sqlShaped = (type: ts.Type) => (type.isUnion() ? type.types : [type]).some((t) => classifyOne(t) === "sql");
  const mutations = (sf: ts.SourceFile) => {
    const found: string[] = [];
    const visit = (n: ts.Node) => {
      if (ts.isPropertyAccessExpression(n) && /^(append|queryChunks)$/.test(n.name.text) && mayBeSqlObject(checker.getTypeAtLocation(n.expression))) {
        found.push(`${sf.fileName}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} .${n.name.text}`);
      }
      const at = () => `${sf.fileName}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
      // queryChunks has no use but changing a SQL object's insides: its name anywhere is a finding.
      if ((ts.isIdentifier(n) || ts.isStringLiteralLike(n)) && n.text === "queryChunks" && !ts.isPropertyAccessExpression(n.parent)) found.push(`${at()} queryChunks`);
      // Destructuring a member out of a value that may be SQL (Codex on #1686): `const { append } = q`, or a rest element that keeps them.
      // On a SQL-typed value any member taken counts; on an untyped one (rest elements of `req.body` are everywhere) only the two names.
      if (ts.isObjectBindingPattern(n) && ts.isVariableDeclaration(n.parent) && n.parent.initializer) {
        const type = checker.getTypeAtLocation(n.parent.initializer);
        const named = n.elements.some((el) => /^(append|queryChunks)$/.test((el.propertyName ?? el.name).getText()));
        if ((sqlShaped(type) && n.elements.length > 0) || (named && mayBeSqlObject(type))) found.push(`${at()} destructured`);
      }
      // Reflection over a value that may be SQL: Reflect.get(q, "append"), Object.assign(q, ...), and the like.
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && /^(Reflect|Object)$/.test(n.expression.expression.getText())
        && n.arguments.some((a) => sqlShaped(checker.getTypeAtLocation(a)))) {
        found.push(`${at()} ${n.expression.getText()}`);
      }
      // Bracket access: a literal naming either member, or any computed name, on a value that may be SQL (Codex on #1686).
      if (ts.isElementAccessExpression(n) && mayBeSqlObject(checker.getTypeAtLocation(n.expression))) {
        const arg = n.argumentExpression;
        const literal = ts.isStringLiteralLike(arg) ? arg.text : null;
        // A computed name on an untyped value is everywhere (`(req as any)[key]`); only a CALL through one could be `append`.
        const computedCall = literal === null && (sqlShaped(checker.getTypeAtLocation(n.expression)) || (ts.isCallExpression(n.parent) && n.parent.expression === n));
        if (computedCall || (literal !== null && /^(append|queryChunks)$/.test(literal))) found.push(`${sf.fileName}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} [${arg.getText()}]`);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return found;
  };
  return { render, rendered, isSqlTag, mutations };
}

/** Templates in the given source files of a program: one entry per outermost `sql` template per variant. */
export function rawSqlTemplatesOf(program: ts.Program, fileNames: string[], label: (fileName: string) => string): RawSqlTemplate[] {
  const { render, rendered, isSqlTag, mutations } = makeRenderer(program);
  const mutated = fileNames.some((f) => mutations(program.getSourceFile(f)!).length > 0);
  const out: RawSqlTemplate[] = [];
  for (const fileName of fileNames) {
    const sf = program.getSourceFile(fileName);
    if (!sf) throw new Error(`not in the program: ${fileName}`);
    // A template inside another is skipped only if the outer one's rendering actually included it; one hidden inside, say, a function
    // call in a substitution is returned on its own, so no template disappears.
    const visit = (n: ts.Node) => {
      if (isSqlTag(n) && !rendered.has(n)) {
        const state = { unresolved: false, anyTyped: 0 };
        const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
        render(n, state, 0, 0, new Map()).forEach((v, variant) =>
          out.push({ file: label(fileName), line, text: v.text, unresolved: state.unresolved || mutated, variant, anyTyped: state.anyTyped }));
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return out;
}

/** For unit tests: templates in one in-memory source, type-checked against the repository's node_modules. */
export function rawSqlTemplatesIn(repoRoot: string, file: string, source: string) {
  const name = path.join(repoRoot, "server", "__virtual__", file);
  return rawSqlTemplatesOf(sqlProgram([], { [name]: source }), [name], () => file);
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
  const files = shippedServerFiles(repoRoot).map((f) => path.join(repoRoot, f));
  return rawSqlTemplatesOf(sqlProgram(files), files, (f) => path.relative(repoRoot, f));
}

/** Every place shipped server code may change a SQL object after making it (see `mutations`): must be empty. */
export function shippedSqlMutations(repoRoot: string) {
  const files = shippedServerFiles(repoRoot).map((f) => path.join(repoRoot, f));
  const program = sqlProgram(files);
  const { mutations } = makeRenderer(program);
  return files.flatMap((f) => mutations(program.getSourceFile(f)!)).map((m) => path.relative(repoRoot, m));
}

export function shippedUnrecognizedSqlTags(repoRoot: string) {
  return shippedServerFiles(repoRoot).flatMap((f) => unrecognizedSqlTags(f, readFileSync(`${repoRoot}/${f}`, "utf8")));
}
