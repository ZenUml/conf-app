/**
 * Static scan for the Mixpanel property names the code sends. Used by
 * tests/unit/analyticsPropertyRegistry.spec.ts.
 *
 * It uses the TypeScript parser only, with no type checker, so it runs in the
 * unit-test job even though the repo-wide typecheck is red.
 *
 * A "sink" is an expression whose object keys become Mixpanel properties:
 *  1. The properties argument of a tracking call in TRACKING_CALLS.
 *  2. The same argument of a wrapper: a function that passes one of its own
 *     parameters (directly or spread into an object) to a sink. Wrappers are
 *     found across files until no new one appears, so `trackUpgradeEvent`,
 *     `trackExportEvent` and friends need no list entry. A call resolves to the
 *     function the file declares, else to the one it imports.
 *  3. Anything typed `AnalyticsProperties` (including Partial/Pick/Omit of it):
 *     a variable initialiser, a `satisfies`/`as` operand, a parameter default,
 *     the return value of a function with that return type, and `x.key = v`
 *     on such a variable.
 *  4. The `properties` member of an object literal that also has an `event`
 *     member (the Mixpanel import shape, MixpanelServiceEvent).
 *  5. `{ m: v }` where `m` is an interface member typed AnalyticsProperties,
 *     declared in this file or one it imports (e.g. `EditHandle.props`).
 *  6. A member call whose name contains "track" (`deps.track(...)`) resolves
 *     to the wrapper of that name when all such wrappers agree on the argument
 *     position. Otherwise, and for an unresolved plain call to a wrapper's
 *     name, its object-literal arguments are checked; with none, the call is
 *     reported as unresolved.
 *
 * At a sink the scan takes the keys of object literals, follows spreads,
 * conditional and logical branches, and identifiers bound to a same-file
 * `const` (plus `id.key = v` assignments to it). An expression it cannot
 * follow (a call result, an imported value, an untyped parameter of a
 * function that is not a wrapper) is reported as `unresolved`, never dropped.
 * Computed keys (`[name]: v`) are reported as `dynamic`.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

export interface Sink {
  /** Argument index that carries event properties. */
  index: number;
  /** Keys of that argument that are not properties (e.g. the event name). */
  envelope?: string[];
  /** How the keys reach Mixpanel, for messages and baseline reasons. */
  via?: string;
}

/** Entry points of the tracking pipeline. Wrappers of these are found by the scan. */
export const TRACKING_CALLS: Record<string, Sink> = {
  trackAnalyticsEvent: { index: 1 },
  trackAnalyticsEventBeforeUnload: { index: 1 },
  _awaitableTrackAnalyticsEvent: { index: 1 },
  // Legacy path: trackEvent(label, action, category, details).
  trackEvent: { index: 3 },
  _awaitableTrackEvent: { index: 3 },
  // Backend: one flat payload; `event` is the event name, the rest is spread
  // into the Mixpanel properties (functions/service/mixpanelService.ts).
  mixpanelTrack: { index: 0, envelope: ["event"] },
};

// The type itself, or Partial/Readonly/Pick/Omit of it. `AnalyticsProperties['x']`
// names one member's type, and `{ props: AnalyticsProperties }` is a container.
const PROPERTY_TYPE = /^(?:(?:Partial|Readonly|Pick|Omit)<\s*)?AnalyticsProperties\b(?!\s*\[)/;

export interface PropertyUse {
  name: string;
  file: string;
  line: number;
  /** The call or type that made this a property site. */
  via?: string;
}

export interface Unresolved {
  file: string;
  line: number;
  expression: string;
}

export interface ScanResult {
  uses: PropertyUse[];
  /** Computed keys at a sink: never registrable by name. */
  dynamic: PropertyUse[];
  /** Sink expressions the scan could not follow to object keys. */
  unresolved: Unresolved[];
}

export interface SourceFile {
  /** Repo-relative path with forward slashes. */
  file: string;
  text: string;
}

/** Pull `<script>` blocks out of a .vue file, keeping line numbers. */
function vueScript(text: string): string {
  const lines = text.split("\n").map(() => "");
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const bodyStart = m.index + m[0].indexOf(">") + 1;
    const startLine = text.slice(0, bodyStart).split("\n").length - 1;
    m[1].split("\n").forEach((l, i) => {
      lines[startLine + i] = l;
    });
  }
  return lines.join("\n");
}

function parse({ file, text }: SourceFile): ts.SourceFile {
  const isJs = /\.(js|mjs)$/.test(file);
  const isJsx = file.endsWith(".jsx");
  return ts.createSourceFile(
    file,
    file.endsWith(".vue") ? vueScript(text) : text,
    ts.ScriptTarget.Latest,
    true,
    isJsx ? ts.ScriptKind.JSX : isJs ? ts.ScriptKind.JS : file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function propName(n: ts.PropertyName | ts.Expression): string | undefined {
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
    return n.text;
  }
  // `[name]: v` with a non-literal name is dynamic.
  if (ts.isComputedPropertyName(n) && ts.isStringLiteralLike(n.expression)) return n.expression.text;
  return undefined;
}

function elementKey(a: ts.ElementAccessExpression): string | undefined {
  return ts.isStringLiteralLike(a.argumentExpression) ? a.argumentExpression.text : undefined;
}

function unwrap(e: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(e) ||
    ts.isAsExpression(e) ||
    ts.isSatisfiesExpression(e) ||
    ts.isNonNullExpression(e) ||
    ts.isTypeAssertionExpression(e) ||
    ts.isAwaitExpression(e)
  ) {
    e = e.expression;
  }
  return e;
}

type FunctionLike = ts.FunctionDeclaration | ts.MethodDeclaration | ts.ArrowFunction | ts.FunctionExpression;

/** Name a call site would use for this function, if any. */
function functionName(fn: FunctionLike): string | undefined {
  if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && fn.name) return propName(fn.name);
  const p = fn.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  if (p && ts.isPropertyAssignment(p)) return propName(p.name);
  return undefined;
}

function isFunctionLike(n: ts.Node): n is FunctionLike {
  return ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n);
}

function isTopLevel(fn: FunctionLike): boolean {
  return enclosingFunctions(fn).length === 0;
}

function enclosingFunctions(n: ts.Node): FunctionLike[] {
  const out: FunctionLike[] = [];
  for (let p = n.parent; p; p = p.parent) if (isFunctionLike(p)) out.push(p);
  return out;
}

function calleeName(c: ts.CallExpression): string | undefined {
  const x = c.expression;
  if (ts.isIdentifier(x)) return x.text;
  if (ts.isPropertyAccessExpression(x)) return x.name.text;
  return undefined;
}

function resolveImport(fromFile: string, spec: string, known: Set<string>): string | undefined {
  let base: string;
  if (spec.startsWith("@/")) base = path.posix.join("src", spec.slice(2));
  else if (spec.startsWith(".")) base = path.posix.join(path.posix.dirname(fromFile), spec);
  else return undefined;
  base = base.replace(/\.(js|mjs|ts)$/, "");
  for (const ext of [".ts", ".js", ".mjs", ".vue", "/index.ts", "/index.js", ""]) {
    if (known.has(base + ext)) return base + ext;
  }
  return undefined;
}

interface FileInfo {
  sf: ts.SourceFile;
  /** Every function-like declared in the file, by call name. */
  declared: Map<string, FunctionLike[]>;
  /** Local name -> [module file, exported name]. */
  imports: Map<string, [string, string]>;
  /** Same-file values bound to a name: initialisers, `x = v`, and `...rest` destructuring sources. */
  consts: Map<string, ts.Expression[]>;
  /** `id.key = v` assignments, by `id`. */
  assigned: Map<string, ts.Node[]>;
  /** Variables typed AnalyticsProperties. */
  typedVars: Set<string>;
  /** Interface/type members typed AnalyticsProperties (e.g. `props` in `EditHandle`). */
  typedMembers: Set<string>;
  /** Scanned files this file imports from. */
  importedFiles: Set<string>;
}

function indexFile(src: SourceFile, known: Set<string>): FileInfo {
  const sf = parse(src);
  const info: FileInfo = {
    sf,
    declared: new Map(),
    imports: new Map(),
    consts: new Map(),
    assigned: new Map(),
    typedVars: new Set(),
    typedMembers: new Set(),
    importedFiles: new Set(),
  };
  const walk = (n: ts.Node) => {
    if (isFunctionLike(n)) {
      const name = functionName(n);
      if (name) info.declared.set(name, [...(info.declared.get(name) ?? []), n]);
    }
    const bind = (name: string, v: ts.Expression) => info.consts.set(name, [...(info.consts.get(name) ?? []), v]);
    if (ts.isVariableDeclaration(n) && ts.isObjectBindingPattern(n.name) && n.initializer) {
      for (const el of n.name.elements) {
        if (el.dotDotDotToken && ts.isIdentifier(el.name)) bind(el.name.text, n.initializer);
      }
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left)) {
      bind(n.left.text, n.right);
    }
    if (ts.isPropertySignature(n) && n.type && PROPERTY_TYPE.test(n.type.getText(sf))) {
      const k = propName(n.name);
      if (k) info.typedMembers.add(k);
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) {
      if (n.initializer) bind(n.name.text, n.initializer);
      if (n.type && PROPERTY_TYPE.test(n.type.getText(sf))) info.typedVars.add(n.name.text);
    }
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && n.importClause?.namedBindings) {
      const target = resolveImport(src.file, n.moduleSpecifier.text, known);
      if (target) info.importedFiles.add(target);
      const nb = n.importClause.namedBindings;
      if (target && ts.isNamedImports(nb)) {
        for (const el of nb.elements) {
          info.imports.set(el.name.text, [target, (el.propertyName ?? el.name).text]);
        }
      }
    }
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      (ts.isPropertyAccessExpression(n.left) || ts.isElementAccessExpression(n.left)) &&
      ts.isIdentifier(n.left.expression)
    ) {
      const id = n.left.expression.text;
      info.assigned.set(id, [...(info.assigned.get(id) ?? []), n.left]);
    }
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return info;
}

/** file -> function name -> sink, for wrappers found so far. */
type WrapperTable = Map<string, Map<string, Sink>>;

const isScoped = (fn: FunctionLike) => !(ts.isMethodDeclaration(fn) || (fn.parent && ts.isPropertyAssignment(fn.parent)));

/** Every wrapper by name, across files: member calls (`deps.track(...)`) resolve by name. */
function wrappersByName(wrappers: WrapperTable): Map<string, Sink[]> {
  const out = new Map<string, Sink[]>();
  for (const table of wrappers.values()) {
    for (const [name, sink] of table) out.set(name, [...(out.get(name) ?? []), sink]);
  }
  return out;
}

type Resolution = { sink: Sink } | { sink?: undefined; miss: boolean };

/**
 * What a call does with its arguments. `miss` marks a call that looks like
 * tracking (its name is an entry point or a wrapper) but resolves to no sink:
 * the spec reports it instead of dropping its keys.
 */
function resolveCall(
  call: ts.CallExpression,
  file: string,
  info: FileInfo,
  wrappers: WrapperTable,
  byName: Map<string, Sink[]>,
  infos: Map<string, FileInfo>,
): Resolution {
  const name = calleeName(call);
  if (name === undefined) return { miss: false };
  const via = `${name}()`;
  const entry = Object.prototype.hasOwnProperty.call(TRACKING_CALLS, name) ? TRACKING_CALLS[name] : undefined;
  const local = info.declared.get(name) ?? [];
  const ownWrapper = wrappers.get(file)?.get(name);
  if (ts.isIdentifier(call.expression)) {
    // Plain call: a function in scope in this file, else its import, else the entry point.
    if (local.some(isScoped)) return ownWrapper ? { sink: { ...ownWrapper, via } } : { miss: false };
    const imp = info.imports.get(name);
    const imported = imp && wrappers.get(imp[0])?.get(imp[1]);
    if (imported) return { sink: { ...imported, via } };
    // Imported from a scanned module that declares it, and not a wrapper there.
    if (imp && infos.get(imp[0])?.declared.has(imp[1]) && !entry) return { miss: false };
    if (entry) return { sink: { ...entry, via } };
    return { miss: byName.has(name) };
  }
  const thisCall = (call.expression as ts.PropertyAccessExpression).expression.kind === ts.SyntaxKind.ThisKeyword;
  if (thisCall && local.some((f) => !isScoped(f))) return ownWrapper ? { sink: { ...ownWrapper, via } } : { miss: false };
  // Other member calls (`deps.track(...)`, `tracking.trackX(...)`): by name, when
  // unambiguous. Only names that say "track": `store.record(...)` is not tracking.
  if (!/track/i.test(name)) return { miss: false };
  const candidates = [...(byName.get(name) ?? []), ...(entry ? [entry] : [])];
  const indexes = new Set(candidates.map((c) => c.index));
  if (candidates.length && indexes.size === 1) return { sink: { ...candidates[0], via } };
  return { miss: candidates.length > 0 };
}

interface Leaf {
  expr: ts.Node;
  envelope?: string[];
}

/** Declarations a call can reach: same file (plain or `this.`), else the imported module. */
function calledFunctions(call: ts.CallExpression, info: FileInfo, infos: Map<string, FileInfo>): FunctionLike[] {
  const x = call.expression;
  let name: string | undefined;
  if (ts.isIdentifier(x)) name = x.text;
  else if (ts.isPropertyAccessExpression(x) && x.expression.kind === ts.SyntaxKind.ThisKeyword) name = x.name.text;
  if (name === undefined) return [];
  const local = info.declared.get(name);
  if (local?.length) return local;
  const imp = info.imports.get(name);
  return (imp && infos.get(imp[0])?.declared.get(imp[1])) || [];
}

/**
 * Expand a sink expression into object-literal keys (`onKey`) and leaves the
 * scan cannot follow (`onLeaf`). Identifiers that name a parameter of an
 * enclosing function come back as leaves; the caller decides whether that
 * makes the function a wrapper.
 */
function expand(
  expr: ts.Expression | undefined,
  infos: Map<string, FileInfo>,
  envelope: string[] | undefined,
  onKey: (name: string | undefined, node: ts.Node) => void,
  onLeaf: (leaf: Leaf) => void,
  seen = new Set<ts.Node>(),
  depth = 0,
): void {
  if (!expr) return;
  const e = unwrap(expr);
  if (seen.has(e) || depth > 12) return;
  seen.add(e);
  const info = infos.get(e.getSourceFile().fileName)!;
  const next = (x: ts.Expression | undefined) => expand(x, infos, envelope, onKey, onLeaf, seen, depth + 1);
  if (ts.isObjectLiteralExpression(e)) {
    for (const p of e.properties) {
      if (ts.isSpreadAssignment(p)) {
        next(p.expression);
        continue;
      }
      if (!p.name) continue;
      const name = propName(p.name);
      if (name !== undefined && envelope?.includes(name)) continue;
      onKey(name, p);
    }
    return;
  }
  if (ts.isConditionalExpression(e)) {
    next(e.whenTrue);
    next(e.whenFalse);
    return;
  }
  // `cond && {...}` spreads only the right side; `a || b` and `a ?? b` either.
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    next(e.right);
    return;
  }
  if (ts.isBinaryExpression(e) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) {
    next(e.left);
    next(e.right);
    return;
  }
  if (ts.isIdentifier(e) && e.text === "undefined") return;
  if (e.kind === ts.SyntaxKind.NullKeyword || e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return;
  if (ts.isIdentifier(e)) {
    // An enclosing function's parameter: a wrapper, decided by the caller.
    for (const fn of enclosingFunctions(e)) {
      if (fn.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === e.text)) {
        onLeaf({ expr: e, envelope });
        return;
      }
    }
    const init = info.consts.get(e.text);
    if (init) {
      init.forEach(next);
      for (const a of info.assigned.get(e.text) ?? []) {
        const key = ts.isPropertyAccessExpression(a) ? a.name.text : elementKey(a as ts.ElementAccessExpression);
        if (key === undefined || !envelope?.includes(key)) onKey(key, a);
      }
      return;
    }
  }
  if (ts.isCallExpression(e)) {
    // Object.freeze(x) / Object.assign(a, b) carry their arguments' keys.
    const callee = e.expression;
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "Object"
      && (callee.name.text === "freeze" || callee.name.text === "assign")) {
      e.arguments.forEach(next);
      return;
    }
    // A props helper: follow its return values, in this file or the one it is imported from.
    const fns = calledFunctions(e, info, infos);
    if (fns?.length) {
      for (const fn of fns) {
        if (fn.body && !ts.isBlock(fn.body)) next(fn.body);
        else if (fn.body) {
          const ret = (n: ts.Node) => {
            if (ts.isReturnStatement(n)) next(n.expression);
            else if (!isFunctionLike(n)) ts.forEachChild(n, ret);
          };
          ts.forEachChild(fn.body, ret);
        }
      }
      return;
    }
  }
  onLeaf({ expr: e, envelope });
}

const line = (sf: ts.SourceFile, n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;

/** Members typed AnalyticsProperties that a file can construct: its own and its imports'. */
function typedMembersFor(info: FileInfo, infos: Map<string, FileInfo>): Set<string> {
  const out = new Set(info.typedMembers);
  for (const f of info.importedFiles) for (const m of infos.get(f)?.typedMembers ?? []) out.add(m);
  return out;
}

/** A parameter of an enclosing function, annotated AnalyticsProperties. */
function typedParam(e: ts.Expression, sf: ts.SourceFile): boolean {
  if (!ts.isIdentifier(e)) return false;
  for (const fn of enclosingFunctions(e)) {
    const p = fn.parameters.find((x) => ts.isIdentifier(x.name) && x.name.text === e.text);
    if (p) return !!p.type && PROPERTY_TYPE.test(p.type.getText(sf));
  }
  return false;
}

/** An object literal, or a same-file name bound to one. */
function objectLike(e: ts.Expression, info: FileInfo): boolean {
  if (ts.isObjectLiteralExpression(e)) return true;
  if (ts.isCallExpression(e) && /^Object\.(assign|freeze)$/.test(e.expression.getText())) return true;
  if (ts.isIdentifier(e)) return (info.consts.get(e.text) ?? []).some((v) => ts.isObjectLiteralExpression(unwrap(v)));
  return false;
}

const TYPED: Sink = { index: -1, via: "AnalyticsProperties type" };

/** Sink expressions in one file: (expression, envelope, the call that made it a sink). */
function sinkExpressions(
  file: string,
  infos: Map<string, FileInfo>,
  wrappers: WrapperTable,
  misses?: ts.CallExpression[],
): Array<[ts.Expression, Sink]> {
  const info = infos.get(file)!;
  const { sf } = info;
  const byName = wrappersByName(wrappers);
  const members = typedMembersFor(info, infos);
  const typed = (t: ts.TypeNode | undefined) => !!t && PROPERTY_TYPE.test(t.getText(sf));
  const out: Array<[ts.Expression, Sink]> = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      const r = resolveCall(n, file, info, wrappers, byName, infos);
      if (r.sink && n.arguments[r.sink.index]) out.push([n.arguments[r.sink.index], r.sink]);
      else if (!r.sink && r.miss) {
        // A tracking-looking call the scan cannot resolve (an injected `track`,
        // `deps.track`, the SDK's `mixpanel.track`): check every object argument.
        const objects = n.arguments.filter((a) => objectLike(unwrap(a), info) || typedParam(unwrap(a), sf));
        const via = `${calleeName(n)}() (unresolved callee; object arguments checked)`;
        for (const a of objects) out.push([a, { index: -1, via }]);
        if (objects.length === 0) misses?.push(n);
      }
    }
    if (ts.isVariableDeclaration(n) && typed(n.type) && n.initializer) out.push([n.initializer, TYPED]);
    if ((ts.isSatisfiesExpression(n) || ts.isAsExpression(n)) && typed(n.type)) out.push([n.expression, TYPED]);
    if (ts.isParameter(n) && typed(n.type) && n.initializer) out.push([n.initializer, TYPED]);
    if (isFunctionLike(n) && typed(n.type) && n.body) {
      if (!ts.isBlock(n.body)) out.push([n.body, TYPED]);
      else {
        const ret = (r: ts.Node) => {
          if (ts.isReturnStatement(r) && r.expression) out.push([r.expression, TYPED]);
          else if (!isFunctionLike(r)) ts.forEachChild(r, ret);
        };
        ts.forEachChild(n.body, ret);
      }
    }
    // `{ props }` where `props` is a member typed AnalyticsProperties here or in an imported module.
    if ((ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) && members.has(propName(n.name) ?? "")) {
      out.push([ts.isPropertyAssignment(n) ? n.initializer : n.name, { index: -1, via: "AnalyticsProperties member" }]);
    }
    if (ts.isObjectLiteralExpression(n)) {
      let hasEvent = false;
      let props: ts.Expression | undefined;
      for (const p of n.properties) {
        const k = p.name ? propName(p.name) : undefined;
        if (k === "event") hasEvent = true;
        if (k === "properties") {
          if (ts.isPropertyAssignment(p)) props = p.initializer;
          else if (ts.isShorthandPropertyAssignment(p)) props = p.name;
        }
      }
      if (hasEvent && props) out.push([props, { index: -1, via: "{ event, properties }" }]);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/**
 * Find wrappers: functions whose parameter reaches a sink. Repeats over all
 * files until the table stops growing.
 */
function findWrappers(files: SourceFile[], infos: Map<string, FileInfo>): WrapperTable {
  const wrappers: WrapperTable = new Map();
  const size = () => [...wrappers.values()].reduce((n, t) => n + t.size, 0);
  for (let round = 0; round < 10; round++) {
    const before = size();
    for (const { file } of files) {
      for (const [expr, sink] of sinkExpressions(file, infos, wrappers)) {
        expand(expr, infos, sink.envelope, () => {}, (leaf) => {
          if (!ts.isIdentifier(leaf.expr)) return;
          const id = leaf.expr.text;
          const leafFile = leaf.expr.getSourceFile().fileName;
          for (const fn of enclosingFunctions(leaf.expr)) {
            const idx = fn.parameters.findIndex((p) => ts.isIdentifier(p.name) && p.name.text === id);
            if (idx < 0) continue;
            const name = functionName(fn);
            // Entry points keep their table entry (and its envelope); a nested
            // function that reuses an entry point's name is still a wrapper.
            if (!name || (Object.prototype.hasOwnProperty.call(TRACKING_CALLS, name) && isTopLevel(fn))) return;
            const table = wrappers.get(leafFile) ?? new Map<string, Sink>();
            if (!table.has(name)) {
              table.set(name, { index: idx, envelope: sink.envelope });
              wrappers.set(leafFile, table);
            }
            return;
          }
        });
      }
    }
    if (size() === before) break;
  }
  return wrappers;
}

export function scanSources(files: SourceFile[]): ScanResult {
  const known = new Set(files.map((f) => f.file));
  const infos = new Map(files.map((f) => [f.file, indexFile(f, known)]));
  const wrappers = findWrappers(files, infos);
  const result: ScanResult = { uses: [], dynamic: [], unresolved: [] };
  for (const { file } of files) {
    const info = infos.get(file)!;
    const { sf } = info;
    const misses: ts.CallExpression[] = [];
    for (const [expr, sink] of sinkExpressions(file, infos, wrappers, misses)) {
      expand(
        expr,
        infos,
        sink.envelope,
        (name, node) => {
          const nsf = node.getSourceFile();
          if (name === undefined) {
            const key = ts.isPropertyAssignment(node) || ts.isMethodDeclaration(node) ? node.name.getText(nsf) : node.getText(nsf);
            result.dynamic.push({ name: key, file: nsf.fileName, line: line(nsf, node) });
          } else {
            result.uses.push({ name, file: nsf.fileName, line: line(nsf, node), via: sink.via });
          }
        },
        (leaf) => {
          const lsf = leaf.expr.getSourceFile();
          if (ts.isIdentifier(leaf.expr)) {
            const id = leaf.expr.text;
            const fn = enclosingFunctions(leaf.expr).find((f) =>
              f.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === id),
            );
            const name = fn && functionName(fn);
            if (name && wrappers.get(lsf.fileName)?.has(name)) return; // followed through its callers
            // A parameter of an entry point itself: its callers are the sinks.
            if (name && fn && isTopLevel(fn) && Object.prototype.hasOwnProperty.call(TRACKING_CALLS, name)) return;
          }
          // `handle.props` read from a member typed AnalyticsProperties: checked where it is built.
          if (ts.isPropertyAccessExpression(leaf.expr) && typedMembersFor(infos.get(lsf.fileName)!, infos).has(leaf.expr.name.text)) return;
          const text = leaf.expr.getText(lsf).replace(/\s+/g, " ");
          result.unresolved.push({ file: lsf.fileName, line: line(lsf, leaf.expr), expression: text.slice(0, 80) });
        },
      );
    }
    for (const call of misses) {
      result.unresolved.push({
        file,
        line: line(sf, call),
        expression: `${call.expression.getText(sf).replace(/\s+/g, " ")}(...): call not resolved to a tracking function`,
      });
    }
    // `x.key = v` on a variable typed AnalyticsProperties.
    for (const id of info.typedVars) {
      for (const a of info.assigned.get(id) ?? []) {
        const key = ts.isPropertyAccessExpression(a) ? a.name.text : elementKey(a as ts.ElementAccessExpression);
        if (key === undefined) result.dynamic.push({ name: a.getText(sf), file, line: line(sf, a) });
        else result.uses.push({ name: key, file, line: line(sf, a), via: TYPED.via });
      }
    }
  }
  // De-duplicate: one node can be reached from two sinks.
  const dedupe = <T extends { file: string; line: number }>(xs: T[], key: (x: T) => string) => {
    const s = new Set<string>();
    return xs.filter((x) => {
      const k = `${x.file}:${x.line}:${key(x)}`;
      if (s.has(k)) return false;
      s.add(k);
      return true;
    });
  };
  result.uses = dedupe(result.uses, (u) => u.name);
  result.dynamic = dedupe(result.dynamic, (u) => u.name);
  result.unresolved = dedupe(result.unresolved, (u) => u.expression);
  return result;
}

/** Top-level keys of the `AnalyticsProperties` type in types.ts. */
export function registeredNames(typesSource: string): Set<string> {
  const sf = ts.createSourceFile("types.ts", typesSource, ts.ScriptTarget.Latest, true);
  const names = new Set<string>();
  const topLevel = (t: ts.TypeNode) => {
    if (ts.isTypeLiteralNode(t)) {
      for (const m of t.members) {
        const k = m.name ? propName(m.name) : undefined;
        if (k) names.add(k);
      }
    } else if (ts.isIntersectionTypeNode(t) || ts.isUnionTypeNode(t)) {
      t.types.forEach(topLevel);
    } else if (ts.isParenthesizedTypeNode(t)) {
      topLevel(t.type);
    }
  };
  sf.forEachChild((n) => {
    if (ts.isTypeAliasDeclaration(n) && n.name.text === "AnalyticsProperties") topLevel(n.type);
  });
  if (names.size === 0) throw new Error("AnalyticsProperties type literal not found in src/utils/analytics/types.ts");
  return names;
}

const SKIP_DIR = new Set(["node_modules", "dist", "__fixtures__", "fixtures", "__mocks__"]);
const EXT = /\.(ts|tsx|js|jsx|mjs|vue)$/;
const NOT_SOURCE = /\.(spec|test|node-test|stories)\.[a-z]+$|\.d\.ts$/;

export function readSources(root: string, dirs: string[]): SourceFile[] {
  const out: SourceFile[] = [];
  const walk = (dir: string) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIR.has(ent.name) || ent.name.startsWith(".")) continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (EXT.test(ent.name) && !NOT_SOURCE.test(ent.name)) {
        out.push({ file: path.relative(root, p).split(path.sep).join("/"), text: fs.readFileSync(p, "utf8") });
      }
    }
  };
  for (const d of dirs) walk(path.join(root, d));
  return out.sort((a, b) => a.file.localeCompare(b.file));
}
