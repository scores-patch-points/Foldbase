// LOOK: from the failing test output and the test files, find the source declarations to work on.
// Three kinds of evidence, each written on the target as a reason:
//   names   what the tests import from source files, and which of those a failing test's body uses
//   frames  stack frames of failing tests that land inside a source declaration
//   files   the source files the tests import, one step and two steps away
// Also reads the error messages for names that are plainly missing (no such export, not defined...).
// Does NOT: run anything, change anything, or guess a fix. Reads syntax through ts.mjs only.
import path from 'node:path';
import { needTs } from './deps.mjs';
import { ts as tsc } from './threads.mjs';

const TRY = ['', '.mjs', '.js', '.cjs', '.ts', '/index.mjs', '/index.js', '/index.cjs', '/index.ts'];
const WORD = /[A-Za-z_$][\w$]*/g;

/** A relative import spec, seen from `from`, as a repo file; null if it is a package or does not exist. */
export function resolveSpec(tools, from, spec) {
  if (!/^\.{1,2}(\/|$)/.test(spec)) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  if (base.startsWith('..')) return null;
  for (const tail of TRY) if (tools.read(base + tail) != null) return base + tail;
  return null;
}

/** What a module would be imported as from another file of the repo. */
export function specFrom(from, to) {
  const rel = path.posix.relative(path.posix.dirname(from), to);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

/** Names a file exports: { names: Set (with 'default'), stars: [spec] for `export * from` }. */
export function exportsOf(text, file) {
  const ts = needTs(), names = new Set(), stars = [];
  for (const d of ts.declarations(text, file)) if (d.exported) names.add(d.name);
  for (const m of text.matchAll(/^[ \t]*export\s+(?:const|let|var)\s+([^=;]+?)\s*=/gm)) for (const w of m[1].match(WORD) ?? []) names.add(w);
  for (const m of text.matchAll(/^[ \t]*export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(',')) { const w = part.trim().split(/\s+as\s+/).pop().trim(); if (w) names.add(w); }
  }
  if (/^[ \t]*export\s+default\b/m.test(text)) names.add('default');
  if (isCjs(text)) { // module.exports = { a, b: c }, module.exports = name, exports.a = ...
    for (const m of text.matchAll(/^[ \t]*(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=(?!=)/gm)) names.add(m[1]);
    const source = tsc.createSourceFile(file, text, tsc.ScriptTarget.Latest, true, tsc.ScriptKind.JS);
    for (const s of source.statements) {
      const e = tsc.isExpressionStatement(s) && tsc.isBinaryExpression(s.expression) ? s.expression : null;
      if (!e || e.left.getText() !== 'module.exports') continue;
      names.add('default');
      if (tsc.isObjectLiteralExpression(e.right)) for (const p of e.right.properties) if (p.name && (tsc.isIdentifier(p.name) || tsc.isStringLiteral(p.name))) names.add(p.name.text);
    }
  }
  for (const m of text.matchAll(/^[ \t]*export\s*\*\s*from\s*['"]([^'"]+)['"]/gm)) stars.push(m[1]);
  return { names, stars };
}

/** Is this text CommonJS: it speaks of require or module.exports and has no import or export statement? */
export const isCjs = (text) => !/^\s*(import\s*['"{*\w]|export\s)/m.test(text) && /\brequire\s*\(|\bmodule\.exports\b|^\s*exports\./m.test(text);

/**
 * What a file takes from other modules by `require('./x')` or `await import('./x')`, and which members it
 * uses of a whole module it holds under one name: [{ local, name, spec, how: 'named'|'namespace'|'member', ns? }]
 */
export function looseImports(text, file) {
  const out = [], whole = new Map(), T = tsc, source = T.createSourceFile(file, text, T.ScriptTarget.Latest, true, T.ScriptKind.JS);
  const specOf = (e) => {
    while (e && (T.isAwaitExpression(e) || T.isParenthesizedExpression(e))) e = e.expression;
    return e && T.isCallExpression(e) && (e.expression.kind === T.SyntaxKind.ImportKeyword || (T.isIdentifier(e.expression) && e.expression.text === 'require')) && e.arguments[0] && T.isStringLiteralLike(e.arguments[0]) ? e.arguments[0].text : null;
  };
  const visit = (n) => {
    if (T.isImportDeclaration(n) && n.importClause && T.isStringLiteral(n.moduleSpecifier)) {
      const c = n.importClause, b = c.namedBindings, spec = n.moduleSpecifier.text;
      if (b && T.isNamespaceImport(b)) whole.set(b.name.text, spec);
      if (c.name && /\.cjs$/.test(spec)) whole.set(c.name.text, spec);
    }
    if (T.isVariableDeclaration(n) && n.initializer) {
      const member = T.isPropertyAccessExpression(n.initializer) ? n.initializer : null, spec = specOf(member ? member.expression : n.initializer);
      if (spec && member && T.isIdentifier(n.name)) out.push({ local: n.name.text, name: member.name.text, spec, how: 'named' });
      else if (spec && T.isIdentifier(n.name)) { whole.set(n.name.text, spec); out.push({ local: n.name.text, name: 'namespace', spec, how: 'namespace' }); }
      else if (spec && T.isObjectBindingPattern(n.name)) for (const e of n.name.elements) if (T.isIdentifier(e.name) && !e.dotDotDotToken) out.push({ local: e.name.text, name: (e.propertyName ?? e.name).text, spec, how: 'named' });
    }
    T.forEachChild(n, visit);
  };
  visit(source);
  const seen = new Set();
  const members = (n) => {
    if (T.isPropertyAccessExpression(n) && T.isIdentifier(n.expression) && whole.has(n.expression.text) && !seen.has(n.getText())) {
      seen.add(n.getText()); out.push({ local: n.name.text, name: n.name.text, spec: whole.get(n.expression.text), how: 'member', ns: n.expression.text });
    }
    T.forEachChild(n, members);
  };
  if (whole.size) members(source);
  return out;
}

/** How many tests (test(...) or it(...) calls) in the files that import `local` mention it. */
export function testsUsing(tools, imports, local) {
  let count = 0;
  const said = new RegExp(`(?<![\\w$])${local.replace(/[$]/g, '\\$&')}(?![\\w$])`);
  for (const file of new Set(imports.filter((i) => i.local === local).map((i) => i.test))) {
    const source = tsc.createSourceFile(file, tools.read(file), tsc.ScriptTarget.Latest, true, tsc.ScriptKind.JS);
    const visit = (n) => { if (tsc.isCallExpression(n) && /^(test|it)(\.\w+)?$/.test(n.expression.getText()) && said.test(n.getText())) { count++; return; } tsc.forEachChild(n, visit); };
    visit(source);
  }
  return count;
}

/** Does `file` export `name`, following `export * from` up to three steps? */
export function exportsName(tools, file, name, depth = 3) {
  const text = tools.read(file); if (text == null) return false;
  const { names, stars } = exportsOf(text, file);
  if (names.has(name)) return true;
  if (depth > 0 && name !== 'default') for (const spec of stars) { const next = resolveSpec(tools, file, spec); if (next && exportsName(tools, next, name, depth - 1)) return true; }
  return false;
}

// the text of the call that starts on a line: from the line's start to where its brackets close
function callSpan(text, line) {
  const starts = lineStarts(text), from = starts[line - 1] ?? 0;
  let depth = 0, opened = false, quote = null;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if ('([{'.includes(c)) { depth++; opened = true; } else if (')]}'.includes(c)) { depth--; if (opened && depth <= 0) return text.slice(from, i + 1); }
  }
  return text.slice(from);
}
const lineStarts = (text) => { const out = [0]; for (let i = 0; i < text.length; i++) if (text[i] === '\n') out.push(i + 1); return out; };

function framesIn(stack, tools) {
  const out = [];
  for (const raw of String(stack).split('\n')) {
    const m = /^(?:#\s+)?(?:at )?(?:async )?(?:(.+?) \()?([^()\s]+):(\d+):(\d+)\)?$/.exec(raw.trim());
    if (!m || m[2].startsWith('node:') || path.isAbsolute(m[2]) || tools.read(m[2]) == null) continue;
    out.push({ fn: m[1] ?? null, file: m[2], line: Number(m[3]), col: Number(m[4]), test: tools.isTest(m[2]) });
  }
  return out;
}

/** Names the error messages say are missing. */
export function missingNames(text) {
  const out = [], seen = new Set();
  const add = (o) => { const k = JSON.stringify(o); if (!seen.has(k)) { seen.add(k); out.push(o); } };
  for (const m of text.matchAll(/The requested module '([^']+)' does not provide an export named '([^']+)'/g)) add({ kind: 'export', spec: m[1], name: m[2] });
  for (const m of text.matchAll(/Named export '([^']+)' not found\. The requested module '([^']+)'/g)) add({ kind: 'export', spec: m[2], name: m[1] });
  for (const m of text.matchAll(/Cannot find module '([^']+)'(?: imported from '?([^'\n]+?)'?$)?/gm)) add({ kind: 'module', spec: m[1], from: m[2] ?? null });
  for (const m of text.matchAll(/Cannot find package '([^']+)'/g)) add({ kind: 'package', name: m[1] });
  for (const m of text.matchAll(/\b([A-Za-z_$][\w$]*) is not defined/g)) add({ kind: 'undefined', name: m[1] });
  for (const m of text.matchAll(/\b([A-Za-z_$][\w$.]*) is not a (function|constructor)/g)) add({ kind: 'notFunction', name: m[1] });
  return out;
}

/**
 * look({ tools, tap, tests }) -> {
 *   testFiles      [file]
 *   failingTests   [{ name, file, line, error, names: [names the test's body uses that come from source] }]
 *   imports        [{ test, local, name, spec, how, file }]   file = resolved source file or null; a member
 *                  used of a whole module is { how: 'member', local: member, name: member, ns: the module's name }
 *   files          [{ file, distance }]                        1 = imported by a test, 2 = by one of those
 *   missing        [{ kind: 'export'|'module'|'undefined'|'notFunction', name?, spec?, from? }]
 *   frames         [{ fn, file, line, col, test }]             of failing tests, innermost first
 *   targets        [{ file, name, start, end, exported, score, why: [string] }]  best first
 * }
 */
export function look({ tools, tap, tests }) {
  const ts = needTs();
  const testFiles = tests.filter((f) => tools.read(f) != null);
  // names: what each test file imports, and from where
  const imports = [], distance = new Map();
  const reach = (from, d, through = new Set()) => { // source files `from` links to get distance d
    const text = tools.read(from); if (text == null || through.has(from)) return;
    through.add(from);
    for (const spec of ts.read(text, from).CON) {
      const file = resolveSpec(tools, from, spec); if (!file) continue;
      if (tools.isTest(file)) reach(file, d, through); // a test helper: look through it
      else if (!distance.has(file) || distance.get(file) > d) distance.set(file, d);
    }
  };
  for (const test of testFiles) {
    const text = tools.read(test);
    reach(test, 1);
    for (const [local, how] of ts.statements(text, test).imports) {
      const file = resolveSpec(tools, test, how.spec);
      if (file || /^\.{1,2}\//.test(how.spec)) imports.push({ test, local, name: how.how === 'named' ? how.from : how.how, spec: how.spec, how: how.how, file: file && !tools.isTest(file) ? file : null });
    }
    for (const l of looseImports(text, test)) {
      const file = resolveSpec(tools, test, l.spec);
      if (file || /^\.{1,2}\//.test(l.spec)) imports.push({ test, ...l, file: file && !tools.isTest(file) ? file : null });
    }
  }
  for (const file of [...distance.keys()].sort()) if (distance.get(file) === 1) reach(file, 2);

  // failing tests, the names their bodies use, and their stack frames
  const frames = [], failingTests = [];
  for (const f of tap.failing) {
    const text = f.file ? tools.read(f.file) : null;
    const mine = imports.filter((i) => i.test === f.file);
    const whole = f.failureType === 'testCodeFailure' && f.line === 1 && f.name === f.file; // the file itself failed to load
    const words = new Set((text && f.line && !whole ? callSpan(text, f.line) : text ?? '').match(WORD) ?? []);
    failingTests.push({ name: f.name, file: f.file, line: f.line, error: f.error, names: mine.filter((i) => words.has(i.local)).map((i) => i.local) });
    frames.push(...framesIn(f.stack, tools));
  }
  frames.push(...framesIn(tap.text.split('\n').filter((l) => /^#\s+at /.test(l)).join('\n'), tools));
  for (const fr of frames) if (!fr.test && !distance.has(fr.file)) distance.set(fr.file, 3);
  const files = [...distance].map(([file, d]) => ({ file, distance: d })).sort((a, b) => a.distance - b.distance || (a.file < b.file ? -1 : 1));
  const missing = missingNames(tap.text);

  // targets: every declaration in those files, scored by the evidence for it
  const said = new Set((tap.failing.map((f) => `${f.error}\n${f.stack}`).join('\n') + '\n' + tap.text.split('\n').filter((l) => l.startsWith('#')).join('\n')).match(WORD) ?? []);
  const targets = [];
  for (const { file, distance: d } of files) {
    const text = tools.read(file); let decls;
    try { decls = ts.declarations(text, file); } catch { continue; }
    const starts = lineStarts(text);
    for (const decl of decls) {
      const why = []; let score = 0;
      const give = (n, reason) => { score += n; why.push(reason); };
      frames.forEach((fr, i) => {
        if (fr.file !== file) return;
        const at = (starts[fr.line - 1] ?? 0) + fr.col - 1;
        if (at >= decl.start && at <= decl.end) give(i === frames.findIndex((x) => !x.test) ? 12 : 8, `frame ${fr.file}:${fr.line}`);
      });
      for (const t of failingTests) {
        const imp = imports.find((i) => i.test === t.file && i.file === file && i.name === decl.name);
        if (!imp) continue;
        if (t.names.includes(imp.local)) give(6, `used by failing test: ${t.name}`); else give(3, `imported by failing file: ${t.file}`);
      }
      if (said.has(decl.name)) give(2, 'named in the failure');
      if (d === 1) give(1, 'one step from a test');
      targets.push({ file, name: decl.name, start: decl.start, end: decl.end, exported: !!decl.exported, score, why });
    }
  }
  // one step along calls: what a strongly pointed-at declaration mentions is pointed at too
  for (const strong of targets.filter((t) => t.score >= 6)) {
    const words = new Set((tools.read(strong.file).slice(strong.start, strong.end).match(WORD) ?? []));
    for (const t of targets) if (t !== strong && t.name !== strong.name && words.has(t.name) && !t.why.some((w) => w.startsWith('mentioned by'))) { t.score += 2; t.why.push(`mentioned by ${strong.name}`); }
  }
  targets.sort((a, b) => b.score - a.score || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.start - b.start));
  return { testFiles, failingTests, imports, files, missing, frames, targets };
}
