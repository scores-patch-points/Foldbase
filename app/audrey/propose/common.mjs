// propose/common.mjs: what the weave, random and search proposers share.
//   testTexts     the repo's test files as text (read, never run, never edited)
//   examples      assert.equal/deepEqual(fn(literals), literal) pairs read off the tests' syntax trees
//   usedNames     property names, literals and argument kinds the tests and callers use around a function
//   bodyEdit      one whole edit that replaces a target function's body
//   accept        does a candidate body parse and use no undefined name, in its file
//   probe         call in-scope functions on literal values, in the sandbox only, and kill what is left
// Does NOT: evaluate any test or repo code in this process (literals are evaluated by a small reader of
// literal nodes only), write outside the system temp folder, or decide which candidate is right.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ts, walk, hash, isRef } from '../threads.mjs';
import { sandbox, ts as codec } from '../deps.mjs';

/** a repo file as the agent sees it: ctx.read or ctx.tools.read (agent.mjs) when given, else from disk */
export const readRel = (ctx, rel) => { const read = ctx.read ?? ctx.tools?.read; if (read) { try { const t = read(rel); if (typeof t === 'string') return t; } catch { /* fall through to disk */ } } return fs.readFileSync(path.join(ctx.root, rel), 'utf8'); };
/** best of each target in turn, so one target cannot use up the loop's budget */
export const interleave = (lists) => { const out = []; for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]); return out; };
const parse = (text, file = 'a.mjs') => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

export function testTexts(ctx) {
  const out = [];
  for (const file of walk(ctx.root).tests) { try { out.push({ file, text: readRel(ctx, file) }); } catch { /* unreadable: skipped */ } }
  return out;
}

const NONE = Symbol('not a literal');
/** the value of a literal node, or NONE. Nothing is executed. */
export function literal(n) {
  if (ts.isParenthesizedExpression(n)) return literal(n.expression);
  if (ts.isNumericLiteral(n)) return Number(n.text);
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (n.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (n.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (n.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isIdentifier(n)) return n.text === 'undefined' ? undefined : n.text === 'NaN' ? NaN : n.text === 'Infinity' ? Infinity : NONE;
  if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.MinusToken) { const v = literal(n.operand); return typeof v === 'number' ? -v : NONE; }
  if (ts.isArrayLiteralExpression(n)) { const out = []; for (const e of n.elements) { const v = literal(e); if (v === NONE) return NONE; out.push(v); } return out; }
  if (ts.isObjectLiteralExpression(n)) {
    const out = {};
    for (const p of n.properties) {
      if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name))) return NONE;
      const v = literal(p.initializer); if (v === NONE) return NONE; out[p.name.text] = v;
    }
    return out;
  }
  return NONE;
}
const calleeLast = (c) => (ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : null);
const EQUALS = new Set(['equal', 'strictEqual', 'deepEqual', 'deepStrictEqual', 'toBe', 'toEqual', 'toStrictEqual', 'is', 'same']);
const callOf = (n, name) => (ts.isCallExpression(n) && calleeLast(n.expression) === name ? n : ts.isAwaitExpression(n) || ts.isParenthesizedExpression(n) ? callOf(n.expression, name) : null);

/** [{ args, value, file }] where the test says fn(args) equals value, both sides literal. In file order. */
export function examples(tests, name) {
  const out = [], seen = new Set();
  const add = (call, valueNode, file) => {
    const args = call.arguments.map(literal), value = literal(valueNode);
    if (value === NONE || args.includes(NONE)) return;
    const key = canon([args, value]); if (seen.has(key)) return; seen.add(key);
    out.push({ args, value, file });
  };
  for (const { file, text } of tests) {
    if (!text.includes(name)) continue;
    const visit = (n) => {
      if (ts.isCallExpression(n) && EQUALS.has(calleeLast(n.expression))) {
        const [a, b] = n.arguments;
        if (a && b) { const ca = callOf(a, name), cb = callOf(b, name); if (ca) add(ca, b, file); else if (cb) add(cb, a, file); }
        // expect(fn(x)).toBe(v)
        const inner = ts.isPropertyAccessExpression(n.expression) && ts.isCallExpression(n.expression.expression) ? n.expression.expression : null;
        if (inner && calleeLast(inner.expression) === 'expect' && inner.arguments[0] && a && !b) { const c = callOf(inner.arguments[0], name); if (c) add(c, a, file); }
      }
      ts.forEachChild(n, visit);
    };
    visit(parse(text, file));
  }
  return out;
}

/** a stable text for a value, so two values can be compared (undefined, NaN and -0 kept apart from null and 0) */
export function canon(v) {
  if (v === undefined) return 'u';
  if (typeof v === 'number') return Number.isNaN(v) ? 'NaN' : Object.is(v, -0) ? '-0' : String(v);
  if (v === null || typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return `?${typeof v}`;
}
export const shapeOf = (v) => (Array.isArray(v) ? 'seq' : v === null ? 'null' : typeof v === 'object' ? 'obj' : typeof v === 'string' ? 'str' : typeof v === 'number' ? 'num' : typeof v === 'boolean' ? 'bool' : typeof v === 'function' ? 'fn' : 'none');
const NODE_SHAPE = (a) => (ts.isArrayLiteralExpression(a) ? 'seq' : ts.isObjectLiteralExpression(a) ? 'obj' : ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a) || ts.isTemplateExpression(a) ? 'str'
  : ts.isNumericLiteral(a) ? 'num' : ts.isArrowFunction(a) || ts.isFunctionExpression(a) ? 'fn' : a.kind === ts.SyntaxKind.TrueKeyword || a.kind === ts.SyntaxKind.FalseKeyword ? 'bool' : null);

/**
 * usedNames(texts, name) -> { props, strings, numbers, argShapes: [Map shape -> count per argument place], files }
 * Read from every top-level statement (not an import) that mentions `name`, in the given files.
 */
export function usedNames(texts, name) {
  const props = new Set(), strings = new Set(), numbers = new Set(), argShapes = [], files = [];
  for (const { file, text } of texts) {
    if (!text.includes(name)) continue;
    const source = parse(text, file); let hit = false;
    for (const s of source.statements) {
      if (ts.isImportDeclaration(s)) continue;
      let mentions = false;
      const look = (n) => { if (ts.isIdentifier(n) && n.text === name && (isRef(n) || (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n))) mentions = true; else ts.forEachChild(n, look); };
      look(s); if (!mentions) continue; hit = true;
      const visit = (n) => {
        if (ts.isPropertyAccessExpression(n)) props.add(n.name.text);
        else if (ts.isPropertyAssignment(n) && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name))) props.add(n.name.text);
        else if (ts.isShorthandPropertyAssignment(n)) props.add(n.name.text);
        else if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && n.text.length <= 24) strings.add(n.text);
        else if (ts.isNumericLiteral(n)) numbers.add(Number(n.text));
        if (ts.isCallExpression(n) && calleeLast(n.expression) === name) n.arguments.forEach((a, i) => { const sh = NODE_SHAPE(a); if (!sh) return; const m = (argShapes[i] ??= new Map()); m.set(sh, (m.get(sh) ?? 0) + 1); });
        ts.forEachChild(n, visit);
      };
      visit(s);
    }
    if (hit) files.push(file);
  }
  return { props, strings, numbers, argShapes, files };
}

/** where a target's body is, from the ctx fields or (when absent) from the file's own tree */
export function bodySpan(target, text) {
  if (Number.isInteger(target.bodyStart) && Number.isInteger(target.bodyEnd) && target.bodyStart >= 0) return { start: target.bodyStart, end: target.bodyEnd, params: target.params ?? [] };
  let found = null;
  const visit = (n) => {
    if (found) return;
    if ((ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n)) && n.body && n.getStart() >= target.start && n.getEnd() <= target.end)
      found = { start: n.body.getStart(), end: n.body.getEnd(), params: n.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : null)) };
    else ts.forEachChild(n, visit);
  };
  visit(parse(text, target.file));
  return found;
}
const indent = (code, pad) => code.split('\n').map((l) => (l.trim() ? pad + l : l)).join('\n');
/** one whole edit: the target's body replaced by `{ statements }`. `statements` is text without the braces. */
export function bodyEdit(target, text, statements, meta) {
  const span = bodySpan(target, text); if (!span) return null;
  const lineStart = text.lastIndexOf('\n', target.start) + 1, pad = text.slice(lineStart, target.start).match(/^\s*/)[0];
  const body = `{\n${indent(statements.trim(), pad + '  ')}\n${pad}}`;
  return { file: target.file, start: span.start, end: span.end, text: body, ...meta, id: 'e' + hash(`${target.file}|${span.start}|${span.end}|${body}`) };
}
export const applyEdit = (text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end);
/** same code but for spacing and semicolons at ends: used to drop twins and to know the right body in tests */
export const normal = (code) => code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([{}()[\],;:=+\-*/<>!?&|.])\s*/g, '$1').replace(/;}/g, '}').trim();

/** names the file already lacks when the target's body is empty: a candidate may not add to them */
export const lacking = (text, target, file) => { const span = bodySpan(target, text); return new Set(span ? codec.undefinedNames(applyEdit(text, { start: span.start, end: span.end, text: '{}' }), file) : []); };
/** a candidate is offered only when the file with it in place parses and uses no undefined name beyond `base` */
export function accept(text, edit, file, base) {
  const after = applyEdit(text, edit);
  return codec.parses(after, file) && codec.undefinedNames(after, file).every((n) => base.has(n));
}

/** kill what a sandboxed run left behind: only processes whose command line names this run's own folder */
export function sweep(root) {
  const left = spawnSync('pgrep', ['-f', root], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number).filter((p) => p && p !== process.pid);
  for (const pid of left) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
  return left.length;
}
const COPY_SKIP = new Set(['node_modules', '.git', 'coverage', 'dist']);
/**
 * probe(ctx, file, names, tuples) -> Map `${name}(${tuple index})` -> value, for in-scope functions called on literal tuples.
 * The repo is copied to a sandbox folder; the file gets one added line that hands its in-scope functions out; a runner
 * there calls them. No network, no home folder, 10 s, SIGKILL, then a sweep. Returns an empty map when anything fails.
 */
export function probe(ctx, file, names, tuples) {
  const got = new Map(); if (!names.length || !tuples.length) return got;
  const root = sandbox.folder();
  try {
    fs.cpSync(ctx.root, path.join(root, 'repo'), { recursive: true, filter: (src) => !COPY_SKIP.has(path.basename(src)) });
    const text = readRel(ctx, file), esm = /\.mjs$/.test(file) || /^\s*(import|export)\s/m.test(text);
    const hand = `{ ${names.map((n) => `${JSON.stringify(n)}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} }`;
    fs.writeFileSync(path.join(root, 'repo', file), `${text}\n;${esm ? `export const __probe__ = ${hand};` : `module.exports.__probe__ = ${hand};`}\n`);
    const runner = path.join(root, 'tmp', 'probe-runner.mjs');
    fs.writeFileSync(runner, `const mod = await import(${JSON.stringify(path.join(root, 'repo', file))});
const fns = mod.__probe__ ?? mod.default?.__probe__ ?? {}, tuples = ${JSON.stringify(tuples)}, out = {};
const plain = (v, d = 0) => v === undefined ? { u: 1 } : typeof v === 'number' && !Number.isFinite(v) ? { n: String(v) } : v === null || ['number', 'string', 'boolean'].includes(typeof v) ? v
  : d > 6 || typeof v !== 'object' || (!Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype) ? { x: 1 } : Array.isArray(v) ? v.map((e) => plain(e, d + 1)) : { o: Object.fromEntries(Object.entries(v).map(([k, e]) => [k, plain(e, d + 1)])) };
for (const [name, f] of Object.entries(fns)) { if (typeof f !== 'function') continue; tuples.forEach((t, i) => { if (t.length !== f.length) return; try { const v = f(...structuredClone(t)); if (!(v && typeof v.then === 'function')) out[name + '(' + i + ')'] = plain(v); } catch {} }); }
process.stdout.write('PROBE' + JSON.stringify(out));`);
    const r = sandbox.node(root, [runner], { timeout: 10_000 });
    const at = (r.stdout ?? '').lastIndexOf('PROBE');
    if (at >= 0) {
      const back = (v) => (Array.isArray(v) ? v.map(back) : v && typeof v === 'object' ? ('u' in v ? undefined : 'n' in v ? Number(v.n) : 'x' in v ? NONE : Object.fromEntries(Object.entries(v.o).map(([k, e]) => [k, back(e)]))) : v);
      for (const [k, v] of Object.entries(JSON.parse(r.stdout.slice(at + 5)))) { const b = back(v); if (!canon(b).includes('?symbol')) got.set(k, b); }
    }
  } catch { /* a failed probe offers nothing */ } finally { sweep(root); sandbox.drop(root); }
  return got;
}
