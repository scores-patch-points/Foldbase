// threads.mjs: reads every statement of a repo's .js/.mjs source files into THREADS for the loom.
// One thread per statement: id = hash of (file, span); features = strings read off the syntax tree only
// (kind, callee, member-chain shape, argument count and kinds, names read/written BY ROLE, the kinds of
// the statements before and after, depth, sub-words of the enclosing function's name and parameters,
// whether it returns/throws/awaits, the file's import specifiers).
// Does NOT: run any code, read test files or vendor/node_modules/minified files as sources, type-check,
// or resolve shadowing exactly (a name declared anywhere inside the enclosing function counts as local).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { tsPackage, tsWhy } from './deps.mjs';

if (!tsPackage) throw new Error(`threads.mjs: no TypeScript parser (${tsWhy})`);
export const ts = createRequire(import.meta.url)(tsPackage);
const SK = ts.SyntaxKind;

export const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
/** fooBar_baz2 -> ['foo','bar','baz2'] */
export const subwords = (name) => String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w.toLowerCase());

const SKIP_DIR = new Set(['node_modules', 'vendor', 'vendors', 'dist', 'build', 'out', 'coverage', 'third_party', 'bower_components']);
const TEST_DIR = new Set(['test', 'tests', '__tests__', 'spec', 'specs', 'fixtures', '__fixtures__', '__mocks__']);
const isTestName = (f) => /(\.|-|_)(test|spec)\.[cm]?js$/.test(f) || /^test[-_.]/.test(f);
/** { sources, tests }: repo-relative .js/.mjs paths, sorted. Minified and very large files are left out. */
export function walk(root) {
  const sources = [], tests = [];
  const go = (dir, inTest) => {
    let names; try { names = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { return; }
    for (const e of names.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) go(rel, inTest || TEST_DIR.has(e.name)); continue; }
      if (!/\.m?js$/.test(e.name) || /\.min\.m?js$/.test(e.name)) continue;
      let size = 0; try { size = fs.statSync(path.join(root, rel)).size; } catch { continue; }
      if (size > 400_000) continue;
      (inTest || isTestName(e.name) ? tests : sources).push(rel);
    }
  };
  go('', false);
  return { sources, tests };
}
const minified = (text) => { const lines = text.split('\n'); return text.length > 2000 && text.length / lines.length > 300; };

const isFn = (n) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n)
  || ts.isConstructorDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n);
const isStatement = (n) => n.kind >= SK.FirstStatement && n.kind <= SK.LastStatement && !ts.isBlock(n)
  || ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isExportAssignment(n);
const bindingNames = (n, out = []) => { if (!n) return out; if (ts.isIdentifier(n)) out.push(n.text); else n.elements?.forEach((e) => e.name && bindingNames(e.name, out)); return out; };
const kindName = (n) => SK[n.kind];
/** is this identifier a use of a variable (not a property name, key or label)? */
export function isRef(id) {
  const p = id.parent;
  if (!p) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) && p.name === id) return false;
  if (ts.isBindingElement(p) && p.propertyName === id) return false;
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return false;
  if (ts.isQualifiedName(p) || ts.isMetaProperty(p)) return false;
  return true;
}
/** is this identifier the name being declared (a write)? */
const isDeclName = (id) => { const p = id.parent; return (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p) || ts.isClassExpression(p)) && p.name === id; };

/** the name a function is known by: its own, or the variable/property it is assigned to */
function fnName(n) {
  if (n.name && (ts.isIdentifier(n.name) || ts.isPrivateIdentifier(n.name) || ts.isStringLiteral(n.name))) return n.name.text;
  if (ts.isConstructorDeclaration(n)) return 'constructor';
  const p = n.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  if (p && ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) return p.name.text;
  if (p && ts.isBinaryExpression(p) && p.right === n && ts.isPropertyAccessExpression(p.left)) return p.left.name.text;
  return null;
}

/**
 * readThreads(text, file, label) -> { threads, fns, scope }
 *   threads: [{ id, features, file, start, end, kind, fn (index into fns, or -1), direct (a direct statement of fn's body),
 *              synthetic (the expression of `(x) => expr`, read as one return), owner (name of the nearest named function) }]
 *   fns:     [{ file, name, start, end, bodyStart, bodyEnd, params, body: [thread index], block }]
 *   scope:   { imports: Map name -> specifier, module: Set of top-level declared names, specs: [specifier] }
 */
export function readThreads(text, file, label = '') {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const threads = [], fns = [], imports = new Map(), moduleNames = new Set(), specs = [];
  for (const s of source.statements) {
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) {
      specs.push(s.moduleSpecifier.text);
      const c = s.importClause; if (!c) continue;
      if (c.name) imports.set(c.name.text, s.moduleSpecifier.text);
      const b = c.namedBindings;
      if (b && ts.isNamespaceImport(b)) imports.set(b.name.text, s.moduleSpecifier.text);
      else b?.elements.forEach((e) => imports.set(e.name.text, s.moduleSpecifier.text));
    } else if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        const names = bindingNames(d.name); names.forEach((n) => moduleNames.add(n));
        const init = d.initializer; // const x = require('y')
        if (init && ts.isCallExpression(init) && ts.isIdentifier(init.expression) && init.expression.text === 'require' && init.arguments[0] && ts.isStringLiteral(init.arguments[0])) {
          specs.push(init.arguments[0].text); names.forEach((n) => { imports.set(n, init.arguments[0].text); moduleNames.delete(n); });
        }
      }
    } else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) moduleNames.add(s.name.text);
  }
  const fimp = [...new Set(specs)].map((s) => `fimp:${s}`);

  // names declared anywhere inside a function (its params, its locals, those of functions inside it)
  const declaredIn = new Map();
  const declared = (fn) => {
    let set = declaredIn.get(fn); if (set) return set;
    set = new Set();
    const visit = (n) => { if (ts.isIdentifier(n) && isDeclName(n)) set.add(n.text); else if (ts.isCatchClause(n) && n.variableDeclaration) bindingNames(n.variableDeclaration.name, []).forEach((x) => set.add(x)); ts.forEachChild(n, visit); };
    ts.forEachChild(fn, visit);
    declaredIn.set(fn, set); return set;
  };
  const fnIndex = new Map();
  const fnRecord = (fn) => {
    if (fnIndex.has(fn)) return fnIndex.get(fn);
    const params = fn.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : null));
    const body = fn.body;
    fns.push({ file, name: fnName(fn), start: fn.getStart(source), end: fn.getEnd(), bodyStart: body ? body.getStart(source) : -1, bodyEnd: body ? body.getEnd() : -1,
      params, body: [], block: !!body && ts.isBlock(body), words: subwords(fnName(fn) ?? '') });
    fnIndex.set(fn, fns.length - 1); return fns.length - 1;
  };
  const enclosing = (n) => { const chain = []; for (let p = n.parent; p; p = p.parent) if (isFn(p)) chain.push(p); return chain; };
  /** the role a name plays at a place: param#i, local, import:<name>, module:<name>, global:<name> */
  const roleOf = (name, chain, own) => {
    if (own?.has(name)) return 'local';
    if (chain.length) { const i = chain[0].parameters.findIndex((p) => bindingNames(p.name).includes(name)); if (i >= 0) return `param#${i}`; }
    for (const fn of chain) if (declared(fn).has(name)) return 'local';
    if (imports.has(name)) return `import:${name}`;
    if (moduleNames.has(name)) return `module:${name}`;
    return `global:${name}`;
  };
  const chainShape = (e, chain, own) => {
    if (ts.isIdentifier(e)) return roleOf(e.text, chain, own);
    if (e.kind === SK.ThisKeyword) return 'this';
    if (ts.isPropertyAccessExpression(e)) return `${chainShape(e.expression, chain, own)}.${e.name.text}`;
    if (ts.isElementAccessExpression(e)) return `${chainShape(e.expression, chain, own)}[]`;
    if (ts.isCallExpression(e)) return `${chainShape(e.expression, chain, own)}()`;
    if (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e) || ts.isNonNullExpression?.(e)) return chainShape(e.expression, chain, own);
    return `<${kindName(e)}>`;
  };
  const LIT = new Map([[SK.StringLiteral, 'str'], [SK.NoSubstitutionTemplateLiteral, 'str'], [SK.TemplateExpression, 'tpl'], [SK.NumericLiteral, 'num'], [SK.RegularExpressionLiteral, 'regex'],
    [SK.ArrayLiteralExpression, 'arr'], [SK.ObjectLiteralExpression, 'obj'], [SK.ArrowFunction, 'fn'], [SK.FunctionExpression, 'fn'], [SK.TrueKeyword, 'bool'], [SK.FalseKeyword, 'bool'], [SK.NullKeyword, 'null']]);
  const argKind = (a) => LIT.get(a.kind) ?? (ts.isIdentifier(a) ? 'name' : ts.isCallExpression(a) ? 'call' : ts.isPropertyAccessExpression(a) ? 'member' : ts.isSpreadElement(a) ? 'spread' : 'expr');

  /** features of one statement; `node` is the statement, or the expression of a concise arrow body (asReturn) */
  const featuresOf = (node, chain, sibs, i, depth, asReturn) => {
    const f = new Set(), kind = asReturn ? 'ReturnStatement' : kindName(node);
    f.add(`k:${kind}`);
    const own = new Set(); // names declared inside this statement (callback params, its own declarations)
    const pre = (n) => { if (ts.isIdentifier(n) && isDeclName(n) && !(ts.isVariableDeclaration(n.parent) && n.parent.parent?.parent === node)) own.add(n.text); ts.forEachChild(n, pre); };
    ts.forEachChild(node, pre);
    const head = asReturn ? node : ts.isExpressionStatement(node) || ts.isReturnStatement(node) || ts.isThrowStatement(node) || ts.isIfStatement(node) || ts.isWhileStatement(node) || ts.isSwitchStatement(node) ? node.expression
      : ts.isVariableStatement(node) ? node.declarationList.declarations[0]?.initializer : null;
    if (head) f.add(`x:${kindName(head)}`);
    if (ts.isVariableStatement(node)) f.add(`decl:${node.declarationList.flags & ts.NodeFlags.Const ? 'const' : node.declarationList.flags & ts.NodeFlags.Let ? 'let' : 'var'}`);
    if (asReturn || ts.isReturnStatement(node)) f.add('ret');
    if (ts.isThrowStatement(node)) f.add('throw');
    let calls = 0;
    const visit = (n) => {
      if (n !== node && (ts.isBlock(n) || (isStatement(n) && !asReturn))) return; // nested statements are threads of their own
      if (ts.isAwaitExpression(n)) f.add('await');
      if (ts.isYieldExpression(n)) f.add('yield');
      if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
        const c = n.expression, last = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : null;
        if (last) f.add(`callee:${last}`);
        const args = n.arguments ?? [];
        f.add(`chain:${chainShape(n, chain, own)}`); f.add(`argn:${args.length}`);
        if (calls++ === 0) f.add(`argk:${args.map(argKind).join(',')}`);
        if (ts.isNewExpression(n)) f.add('new');
      } else if (ts.isPropertyAccessExpression(n)) f.add(`prop:${n.name.text}`);
      else if (ts.isBinaryExpression(n)) {
        const op = n.operatorToken.getText(source); f.add(`op:${op}`);
        if (n.operatorToken.kind >= SK.FirstAssignment && n.operatorToken.kind <= SK.LastAssignment) {
          if (ts.isIdentifier(n.left)) f.add(`w:${roleOf(n.left.text, chain, own)}`);
          else if (ts.isPropertyAccessExpression(n.left)) f.add(`wprop:${n.left.name.text}`);
        }
      } else if (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) f.add(`op:${ts.tokenToString(n.operator)}`);
      else if (ts.isConditionalExpression(n)) f.add('op:?:');
      else if (ts.isIdentifier(n)) {
        if (isDeclName(n)) { if (ts.isVariableDeclaration(n.parent) && n.parent.parent?.parent === node) f.add(`w:${chain.length ? 'local' : `module:${n.text}`}`); }
        else if (isRef(n)) f.add(`r:${roleOf(n.text, chain, own)}`);
      }
      const lit = LIT.get(n.kind); if (lit && n !== node) f.add(`lit:${lit}`);
      ts.forEachChild(n, visit);
    };
    visit(node);
    f.add(`prev:${i > 0 ? kindName(sibs[i - 1]) : '^'}`); f.add(`next:${sibs && i < sibs.length - 1 ? kindName(sibs[i + 1]) : '$'}`);
    f.add(chain.length ? `depth:${Math.min(depth, 4)}` : 'top');
    const named = chain.find((fn) => fnName(fn));
    if (named) { for (const w of subwords(fnName(named))) f.add(`fw:${w}`); f.add(`np:${named.parameters.length}`); for (const p of named.parameters) for (const n of bindingNames(p.name)) for (const w of subwords(n)) f.add(`pw:${w}`); }
    for (const x of fimp) f.add(x);
    return [...f];
  };

  const push = (node, chain, sibs, i, depth, asReturn = false) => {
    const start = node.getStart(source), end = node.getEnd();
    const fn = chain.length ? fnRecord(chain[0]) : -1;
    const direct = chain.length > 0 && (asReturn || node.parent === chain[0].body);
    threads.push({ id: 't' + hash(`${label}|${file}|${start}|${end}`), features: featuresOf(node, chain, sibs ?? [node], i, depth, asReturn), file, start, end, kind: asReturn ? 'ReturnStatement' : kindName(node), fn, direct, synthetic: asReturn, owner: (() => { const named = chain.find((c) => fnName(c)); return named ? fnName(named) : null; })() });
    if (direct) fns[fn].body.push(threads.length - 1);
  };
  const walkNode = (n, depth) => {
    if (isFn(n)) {
      fnRecord(n);
      if (n.body && !ts.isBlock(n.body) && fnName(n)) push(n.body, [n, ...enclosing(n)], null, 0, 0, true); // `const f = (x) => expr`: one return
      ts.forEachChild(n, (c) => walkNode(c, 0)); return;
    }
    const list = ts.isBlock(n) || ts.isSourceFile(n) || ts.isModuleBlock?.(n) ? n.statements : ts.isCaseClause(n) || ts.isDefaultClause(n) ? n.statements : null;
    if (list) {
      const d = ts.isBlock(n) && n.parent && isFn(n.parent) ? 0 : depth + 1;
      list.forEach((s, i) => { if (!ts.isBlock(s) && isStatement(s)) push(s, enclosing(s), list, i, ts.isSourceFile(n) ? 0 : d); walkNode(s, ts.isSourceFile(n) ? 0 : d); });
      return;
    }
    // a statement that is the single body of an if/for/while without braces
    ts.forEachChild(n, (c) => { if (isStatement(c) && !ts.isBlock(c) && isStatement(n) && !ts.isFunctionDeclaration(n) && !ts.isClassDeclaration(n)) push(c, enclosing(c), [c], 0, depth + 1); walkNode(c, depth); });
  };
  walkNode(source, 0);
  return { threads, fns, scope: { imports, module: moduleNames, specs } };
}

const fileCache = new Map(); // content hash -> parsed threads of one file
/**
 * repoThreads(root, { label, read }) -> { threads, fns, files: Map rel -> { text, scope, from, to }, tests, ms }
 * `read(rel)` may be given to read a file some other way than from disk (the agent's own view).
 */
export function repoThreads(root, { label = '', read = null } = {}) {
  const t0 = performance.now(), { sources, tests } = walk(root);
  const threads = [], fns = [], files = new Map();
  for (const rel of sources) {
    let text; try { text = read ? read(rel) : fs.readFileSync(path.join(root, rel), 'utf8'); } catch { continue; }
    if (typeof text !== 'string' || minified(text)) continue;
    const key = hash(`${label}|${rel}|${text}`);
    let got = fileCache.get(key);
    if (!got) { try { got = readThreads(text, rel, label); } catch { continue; } fileCache.set(key, got); if (fileCache.size > 5000) fileCache.delete(fileCache.keys().next().value); }
    const t0i = threads.length, f0 = fns.length;
    for (const f of got.fns) fns.push({ ...f, root, label, body: f.body.map((i) => i + t0i) });
    for (const t of got.threads) threads.push({ ...t, root, label, fn: t.fn < 0 ? -1 : t.fn + f0 });
    files.set(rel, { text, scope: got.scope, from: t0i, to: threads.length, key });
  }
  return { root, label, threads, fns, files, tests, ms: Math.round(performance.now() - t0) };
}
