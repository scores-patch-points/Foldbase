// compose-paths.mjs: what the repo's own statements say about which statement shape takes in what another produces.
//   readSteps  every direct statement of every function body, names declared outside it turned into holes
//   learn      data-flow edges `producer shape > consumer shape : role of the value`, and recurring paths made
//              into single steps (two or three statements of one function, every link of which recurs)
//   shuffled   the control: the same steps, the producer ends of the links dealt again at random
// Does NOT: run anything, read test files, or read any statement that overlaps the span it is told to leave out.
import { ts, walk, isRef, hash, subwords } from '../threads.mjs';
import { readRel } from './common.mjs';

export const GLOBAL_OK = new Set(['require', 'module', 'exports', '__dirname', '__filename', 'undefined', 'NaN', 'Infinity']);
export const isGlobal = (n) => GLOBAL_OK.has(n) || n in globalThis;
const SK = ts.SyntaxKind;
const isFn = (n) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);
const MUTATORS = new Set(['push', 'unshift', 'splice', 'set', 'add', 'delete', 'sort', 'reverse', 'pop', 'shift']);
const SEQ = new Set(['map', 'filter', 'reduce', 'forEach', 'push', 'join', 'some', 'every', 'find', 'findIndex', 'flatMap', 'flat', 'sort', 'reverse', 'concat', 'slice', 'includes', 'indexOf', 'at', 'length', 'entries']);
const STR = new Set(['trim', 'split', 'toUpperCase', 'toLowerCase', 'startsWith', 'endsWith', 'replace', 'replaceAll', 'padStart', 'match', 'charCodeAt', 'localeCompare']);
export const singular = (w) => (/ies$/.test(w) ? w.slice(0, -3) + 'y' : /(ch|sh|x|ss|z)es$/.test(w) ? w.slice(0, -2) : /[^s]s$/.test(w) ? w.slice(0, -1) : w);
export const wordsOf = (s) => subwords(s).map(singular).filter((w) => w.length > 1);

/** the outline of an expression: the part of a statement's shape that other repeats of the pattern share */
function head(e) {
  if (!e) return 'none';
  while (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e)) e = e.expression;
  if (ts.isCallExpression(e)) { const c = e.expression; return ts.isPropertyAccessExpression(c) ? `.${c.name.text}()` : 'call()'; }
  if (ts.isNewExpression(e)) return `new ${ts.isIdentifier(e.expression) ? e.expression.text : ''}`;
  if (ts.isArrayLiteralExpression(e)) return e.elements.length ? '[..]' : '[]';
  if (ts.isObjectLiteralExpression(e)) return e.properties.length ? '{..}' : '{}';
  if (ts.isPropertyAccessExpression(e)) return '.prop';
  if (ts.isElementAccessExpression(e)) return '[i]';
  if (ts.isBinaryExpression(e)) { const op = SK[e.operatorToken.kind]; return /Bar|Ampersand|Question/.test(op) ? 'logic' : /Equals|LessThan|GreaterThan/.test(op) ? 'compare' : /Plus/.test(op) ? '+' : 'math'; }
  if (ts.isConditionalExpression(e)) return '?:';
  if (ts.isTemplateExpression(e)) return 'template';
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return 'str';
  if (ts.isNumericLiteral(e)) return 'num';
  if (ts.isIdentifier(e)) return 'name';
  if (ts.isPrefixUnaryExpression(e)) return `!`;
  return SK[e.kind];
}
function classOf(s) {
  if (ts.isReturnStatement(s)) return `ret ${head(s.expression)}`;
  if (ts.isVariableStatement(s)) return `var ${head(s.declarationList.declarations[0]?.initializer)}`;
  if (ts.isExpressionStatement(s)) return `do ${head(s.expression)}`;
  if (ts.isIfStatement(s)) return `if ${ts.isReturnStatement(s.thenStatement) || (ts.isBlock(s.thenStatement) && s.thenStatement.statements.some(ts.isReturnStatement)) ? 'ret' : ts.isThrowStatement(s.thenStatement) ? 'throw' : 'do'}`;
  return SK[s.kind].replace('Statement', '');
}
/** how a value is taken in at the place it is named */
function roleOf(id) {
  const p = id.parent;
  if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === id) return 'recv';
  if ((ts.isForOfStatement(p) || ts.isForInStatement(p)) && p.expression === id) return 'iter';
  if (ts.isSpreadElement(p) || ts.isSpreadAssignment(p)) return 'spread';
  if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.arguments?.includes(id)) return 'arg';
  if (ts.isShorthandPropertyAssignment(p) || (ts.isPropertyAssignment(p) && p.initializer === id) || ts.isArrayLiteralExpression(p)) return 'part';
  if (ts.isIfStatement(p) || ts.isPrefixUnaryExpression(p) || (ts.isConditionalExpression(p) && p.condition === id)) return 'cond';
  if (ts.isReturnStatement(p)) return 'bare';
  if (ts.isBinaryExpression(p)) return 'operand';
  return 'other';
}
function shapeUse(id) {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p) && p.expression === id) return ts.isCallExpression(p.parent) && p.parent.expression === p && SEQ.has(p.name.text) ? 'seq' : STR.has(p.name.text) ? 'str' : SEQ.has(p.name.text) ? 'seq' : 'obj';
  if (ts.isForOfStatement(p) && p.expression === id) return 'seq';
  if (ts.isCallExpression(p) && p.expression === id) return 'fn';
  return null;
}

/** one statement -> a step piece, or null when it cannot be moved elsewhere */
function piece(s, source, text, file, owner, scopeNames) {
  const own = new Set(), refs = [], defs = [], props = new Set(), words = new Set(); let bad = false;
  const bind = (n, out) => { if (ts.isIdentifier(n)) out.push(n.text); else n.elements?.forEach((e) => e.name && bind(e.name, out)); };
  if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) bind(d.name, defs);
  const inner = (n) => {
    if (ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n)) { const out = []; bind(n.name, out); if (!(ts.isVariableDeclaration(n) && n.parent?.parent === s)) out.forEach((x) => own.add(x)); }
    else if ((ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n)) && n.name) own.add(n.name.text);
    ts.forEachChild(n, inner);
  };
  inner(s);
  const start = s.getStart(source), mutates = new Set();
  const visit = (n) => {
    if (n.kind === SK.ThisKeyword || n.kind === SK.SuperKeyword || ts.isYieldExpression(n)) bad = true;
    if (ts.isIdentifier(n)) {
      const p = n.parent, decl = (ts.isVariableDeclaration(p) && p.name === n) || (ts.isBindingElement(p) && p.name === n);
      for (const w of wordsOf(n.text)) words.add(w);
      if (ts.isPropertyAccessExpression(p) && p.name === n) props.add(n.getStart(source) - start);
      else if (ts.isPropertyAssignment(p) && p.name === n) props.add(n.getStart(source) - start);
      else if (decl && defs.includes(n.text)) refs.push({ start: n.getStart(source) - start, end: n.getEnd() - start, name: n.text, def: true, short: ts.isBindingElement(p) && !p.propertyName && ts.isObjectBindingPattern(p.parent) });
      else if (isRef(n) && !own.has(n.text) && !defs.includes(n.text)) {
        if (scopeNames.has(n.text) || isGlobal(n.text)) return;
        refs.push({ start: n.getStart(source) - start, end: n.getEnd() - start, name: n.text, role: roleOf(n), shape: shapeUse(n), short: ts.isShorthandPropertyAssignment(p) });
        // is the value changed here?
        let top = n; while ((ts.isPropertyAccessExpression(top.parent) || ts.isElementAccessExpression(top.parent)) && top.parent.expression === top) top = top.parent;
        const up = top.parent;
        if (ts.isBinaryExpression(up) && up.left === top && up.operatorToken.kind >= SK.FirstAssignment && up.operatorToken.kind <= SK.LastAssignment) mutates.add(n.text);
        else if ((ts.isPostfixUnaryExpression(up) || ts.isPrefixUnaryExpression(up)) && (up.operator === SK.PlusPlusToken || up.operator === SK.MinusMinusToken)) mutates.add(n.text);
        else if (ts.isCallExpression(up) && up.expression === top && top !== n && MUTATORS.has(top.name?.text)) mutates.add(n.text);
      }
    } else if (ts.isStringLiteral(n)) for (const w of wordsOf(n.text.slice(0, 40))) words.add(w);
    ts.forEachChild(n, visit);
  };
  visit(s);
  if (bad) return null;
  const pad = text.slice(text.lastIndexOf('\n', start) + 1, start);
  const code = text.slice(start, s.getEnd());
  if (code.length > 260 || code.split('\n').length > 6) return null; // a long statement is one function's own, not a part to link
  const free = [...new Set(refs.filter((r) => !r.def).map((r) => r.name))];
  const outer = new Set(); const seen = (n) => { if (ts.isIdentifier(n) && isRef(n) && scopeNames.has(n.text) && !own.has(n.text)) outer.add(n.text); ts.forEachChild(n, seen); }; seen(s);
  return { code, pad: /^[ \t]*$/.test(pad) ? pad : '', refs, defs, mutates: [...mutates], free, outer: [...outer], cls: classOf(s), ret: ts.isReturnStatement(s), isConst: ts.isVariableStatement(s) && !!(s.declarationList.flags & ts.NodeFlags.Const),
    await: /\bawait\b/.test(code), words: [...words], file, owner, start, end: s.getEnd() };
}

const cache = new Map();
/** every function body of the file -> [{ owner, params, pieces: [piece|null] }] */
export function readFns(text, file) {
  const key = hash(`${file}|${text}`);
  let got = cache.get(key); if (got) return got;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS), scopeNames = new Set();
  const bind = (n) => { if (ts.isIdentifier(n)) scopeNames.add(n.text); else n.elements?.forEach((e) => e.name && bind(e.name)); };
  for (const s of source.statements) {
    if (ts.isImportDeclaration(s)) { const c = s.importClause; if (c?.name) scopeNames.add(c.name.text); const b = c?.namedBindings; if (b) { if (ts.isNamespaceImport(b)) scopeNames.add(b.name.text); else b.elements.forEach((e) => scopeNames.add(e.name.text)); } }
    else if (ts.isVariableStatement(s)) s.declarationList.declarations.forEach((d) => bind(d.name));
    else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) scopeNames.add(s.name.text);
  }
  const fns = [];
  const visit = (n) => {
    if (isFn(n) && n.body && ts.isBlock(n.body)) {
      const owner = n.name?.text ?? (ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name) ? n.parent.name.text : '');
      const params = []; const take = (x) => { if (ts.isIdentifier(x)) params.push(x.text); else x.elements?.forEach((e) => e.name && take(e.name)); };
      n.parameters.forEach((p) => take(p.name));
      fns.push({ owner, params, start: n.getStart(source), end: n.getEnd(), pieces: n.body.statements.map((s) => piece(s, source, text, file, owner, scopeNames)) });
    }
    ts.forEachChild(n, visit);
  };
  visit(source);
  got = { fns, scope: scopeNames };
  cache.set(key, got); if (cache.size > 3000) cache.delete(cache.keys().next().value);
  return got;
}

/** the data-flow links inside one function: [{ from: index or -1 (a parameter), to, name, role }] */
export function links(fn) {
  const out = [], last = new Map(fn.params.map((p) => [p, -1]));
  fn.pieces.forEach((p, i) => {
    if (!p) return;
    const done = new Set();
    for (const r of p.refs) if (!r.def && last.has(r.name) && !done.has(r.name)) { done.add(r.name); out.push({ from: last.get(r.name), to: i, name: r.name, role: r.role }); }
    for (const d of p.defs) last.set(d, i);
    for (const m of p.mutates) if (last.has(m)) last.set(m, i);
  });
  return out;
}
export const PARAM = 'param';
export const edgeKey = (from, to, role) => `${from}>${to}:${role}`;
export const backKey = (from, role) => `${from}>:${role}`;

/**
 * learn(ctx, target) -> { steps, edges: [[from, to, role, fn]], fns }
 * A step is { key, parts: [piece], count, chain }. `chain` marks a recurring path used as one step.
 */
export function learn(ctx, target) {
  const { sources } = walk(ctx.root), fns = [];
  for (const rel of sources) {
    let text; try { text = readRel(ctx, rel); } catch { continue; }
    if (!text || (text.length > 2000 && text.length / text.split('\n').length > 300)) continue;
    const got = readFns(text, rel);
    for (const f of got.fns) {
      if (rel === target.file && f.start < target.end && f.end > target.start) continue; // never the blanked function
      fns.push({ ...f, file: rel });
    }
  }
  const edges = [], flows = fns.map(links);
  flows.forEach((ls, f) => { for (const l of ls) edges.push([l.from < 0 ? PARAM : fns[f].pieces[l.from]?.cls ?? PARAM, fns[f].pieces[l.to].cls, l.role, f]); });
  return { fns, flows, edges };
}

export function count(edges) {
  const full = new Map(), back = new Map(), fnsOf = new Map();
  for (const [from, to, role, f] of edges) {
    const k = edgeKey(from, to, role);
    full.set(k, (full.get(k) ?? 0) + 1);
    back.set(backKey(from, role), (back.get(backKey(from, role)) ?? 0) + 1);
    (fnsOf.get(k) ?? fnsOf.set(k, new Set()).get(k)).add(f);
  }
  return { full, back, recurs: (k) => (fnsOf.get(k)?.size ?? 0) >= 2 };
}

const skeleton = (p) => { let code = p.code, names = [...new Set(p.refs.map((r) => r.name))]; for (const r of [...p.refs].sort((a, b) => b.start - a.start)) code = code.slice(0, r.start) + `$${names.indexOf(r.name)}` + code.slice(r.end); return code.replace(/\s+/g, ' '); };
const partsKey = (parts) => { if (parts.length === 1) return skeleton(parts[0]); const names = []; return parts.map((p) => { let code = p.code; for (const r of p.refs) if (!names.includes(r.name)) names.push(r.name); for (const r of [...p.refs].sort((a, b) => b.start - a.start)) code = code.slice(0, r.start) + `$${names.indexOf(r.name)}` + code.slice(r.end); return code.replace(/\s+/g, ' '); }).join(' | '); };

/** single statements, and recurring paths of 2 and 3 statements */
export function stepsOf(C, counts) {
  const steps = new Map();
  const add = (parts, chain, support) => {
    const key = partsKey(parts); let s = steps.get(key);
    if (!s) steps.set(key, (s = { key, parts, count: 0, chain, support, from: [] }));
    s.count++; if (s.from.length < 6) s.from.push(parts[0]);
  };
  C.fns.forEach((fn, f) => {
    fn.pieces.forEach((p) => { if (p) add([p], false, 0); });
    const good = C.flows[f].filter((l) => l.from >= 0 && fn.pieces[l.from] && counts.recurs(edgeKey(fn.pieces[l.from].cls, fn.pieces[l.to].cls, l.role)));
    const w = (l) => Math.log1p(counts.full.get(edgeKey(fn.pieces[l.from].cls, fn.pieces[l.to].cls, l.role)));
    for (const a of good) {
      if (fn.pieces[a.from].ret) continue;
      add([fn.pieces[a.from], fn.pieces[a.to]], true, w(a));
      for (const b of good) if (b.from === a.to) add([fn.pieces[a.from], fn.pieces[b.from], fn.pieces[b.to]], true, (w(a) + w(b)) / 2);
    }
  });
  return [...steps.values()];
}

/** the control's links: the same consumers and roles, the producers dealt again */
export function shuffleEdges(edges, rng) {
  const from = edges.map((e) => e[0]);
  for (let i = from.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [from[i], from[j]] = [from[j], from[i]]; }
  return edges.map(([, to, role, f], i) => [from[i], to, role, f]);
}
/** the control's paths-as-steps: as many as the real ones, their statements drawn at random and joined by one name */
export function shuffleChains(real, rng) {
  const singles = real.filter((s) => !s.chain), makers = singles.filter((s) => s.parts[0].defs.length === 1), takers = singles.filter((s) => s.parts[0].free.length);
  const out = [];
  if (!makers.length || !takers.length) return singles;
  for (const chain of real.filter((s) => s.chain)) {
    const parts = [makers[Math.floor(rng() * makers.length)].parts[0]];
    while (parts.length < chain.parts.length) {
      const next = takers[Math.floor(rng() * takers.length)].parts[0], give = parts.at(-1).defs[0], take = next.free[Math.floor(rng() * next.free.length)];
      if (!give || next.defs.includes(give) || take === undefined) break;
      parts.push({ ...next, free: next.free.map((x) => (x === take ? give : x)), refs: next.refs.map((r) => (r.name === take && !r.def ? { ...r, name: give } : r)), mutates: next.mutates.map((x) => (x === take ? give : x)) });
    }
    out.push({ ...chain, parts, key: `x${out.length}:${parts.map(skeleton).join('|')}` });
  }
  return [...singles, ...out];
}
