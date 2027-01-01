// Reads the function to be mended: every expression in it that could be put right (a place), what is in scope there, and
// a copy of the file in which each place can be watched and given another value. The TypeScript parser reads; nothing is run.
import { parse, ts } from './codec-ts.mjs';

const K = ts.SyntaxKind;
const ASSIGN = (n) => ts.isBinaryExpression(n) && n.operatorToken.kind >= K.FirstAssignment && n.operatorToken.kind <= K.LastAssignment;
const STEP = (n) => (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === K.PlusPlusToken || n.operator === K.MinusMinusToken);
const CHANGES = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'set', 'add', 'delete', 'clear', 'next', 'copyWithin', 'write', 'exec', 'random', 'now']);
const NEVER = new Set([K.FunctionExpression, K.ArrowFunction, K.ClassExpression, K.RegularExpressionLiteral, K.SpreadElement, K.OmittedExpression, K.SuperKeyword, K.ImportKeyword, K.ParenthesizedExpression, K.DeleteExpression, K.VoidExpression, K.AwaitExpression, K.YieldExpression, K.MetaProperty, K.TemplateHead, K.TemplateMiddle, K.TemplateTail]);
const has = (node, test) => { let hit = false; const go = (n) => { if (hit) return; if (test(n)) { hit = true; return; } ts.forEachChild(n, go); }; go(node); return hit; };
const namesIn = (n, out = []) => { if (!n) return out; if (ts.isIdentifier(n)) out.push(n.text); else n.elements?.forEach((e) => e.name && namesIn(e.name, out)); return out; };
/** An identifier that stands for a value, not for the name of a field or of something being declared. */
const isUse = (n) => {
  const p = n.parent;
  if (!ts.isIdentifier(n) || !p) return false;
  if ((ts.isPropertyAccessExpression(p) || ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p)) && p.name === n) return false;
  if (ts.isBindingElement(p)) return p.initializer === n;
  if (ts.isParameter(p) || ts.isVariableDeclaration(p)) return p.initializer === n;
  return !(ts.isShorthandPropertyAssignment(p) || ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p) || ((ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p)) && p.name === n));
};
const usesIn = (node) => { const out = new Set(); const go = (n) => { if (isUse(n)) out.add(n.text); if (ts.isShorthandPropertyAssignment(n)) out.add(n.name.text); ts.forEachChild(n, go); }; go(node); return out; };

function isPlace(n) {
  const p = n.parent;
  if (!ts.isExpression(n) || NEVER.has(n.kind) || ASSIGN(n) || STEP(n)) return false;
  if (ts.isIdentifier(n) && !isUse(n)) return false;
  if (ts.isPropertyAssignment(p) && p.name === n) return false;
  if (ts.isExpressionStatement(p) || ts.isTaggedTemplateExpression(p) || ts.isDeleteExpression(p) || ts.isTypeOfExpression(p)) return false;
  if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression === n) return false;
  if ((ASSIGN(p) && p.left === n) || STEP(p)) return false;
  if ((ts.isForInStatement(p) || ts.isForOfStatement(p)) && p.initializer === n) return false;
  if (p.expression === n && ts.isOptionalChain(n) && (p.flags & ts.NodeFlags.OptionalChain) && !p.questionDotToken) return false; // the rest of a?.b.c leans on it
  return !has(n, (x) => ts.isAwaitExpression(x) || ts.isYieldExpression(x));
}
/** Is only its truth asked for here? */
function isTest(n) {
  const p = n.parent;
  if (ts.isParenthesizedExpression(p)) return isTest(p);
  if (ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) return p.expression === n;
  if (ts.isConditionalExpression(p) || ts.isForStatement(p)) return p.condition === n;
  if (ts.isPrefixUnaryExpression(p)) return p.operator === K.ExclamationToken;
  return ts.isBinaryExpression(p) && [K.AmpersandAmpersandToken, K.BarBarToken].includes(p.operatorToken.kind) && isTest(p);
}

/** Names declared inside the function that can be seen at a node. */
function seen(node, fn) {
  const at = node.getStart(), out = new Set(), add = (d) => { if (d.getEnd() <= at) namesIn(d.name).forEach((x) => out.add(x)); };
  for (let n = node.parent, from = node; n; from = n, n = n.parent) {
    if (ts.isFunctionLike(n)) n.parameters.forEach(add);
    if (ts.isBlock(n)) for (const s of n.statements) { if (ts.isVariableStatement(s)) s.declarationList.declarations.forEach(add); else if (ts.isFunctionDeclaration(s) && s.name) out.add(s.name.text); }
    if (ts.isVariableDeclarationList(n)) n.declarations.forEach(add);
    if ((ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n)) && n.initializer && ts.isVariableDeclarationList(n.initializer) && from !== n.expression) n.initializer.declarations.forEach(add);
    if (ts.isCatchClause(n) && n.variableDeclaration) add(n.variableDeclaration);
    if (n === fn) break;
  }
  return out;
}
/** Names that decide whether the node is reached, and names it already uses. */
function near(node, fn) {
  const out = new Set(usesIn(node)), take = (e) => e && usesIn(e).forEach((x) => out.add(x));
  for (let n = node; n && n !== fn; n = n.parent) {
    const p = n.parent;
    if ((ts.isIfStatement(p) || ts.isWhileStatement(p)) && p.expression !== n) take(p.expression);
    if ((ts.isConditionalExpression(p) || ts.isForStatement(p)) && p.condition !== n) take(p.condition);
    if (ts.isTemplateSpan(p) || ts.isTemplateExpression(p) || ts.isBinaryExpression(p)) take(p);
  }
  return out;
}

export function functionOf(source, name) {
  for (const s of source.statements) {
    if (ts.isFunctionDeclaration(s) && s.name?.text === name && s.body) return { fn: s, whole: s };
    if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) {
      if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) return { fn: d.initializer, whole: s };
    }
  }
  return null;
}

/** The task gives the function more arguments than the file does: the missing ones are written in, by their given names. */
export function withArguments(text, file, name, params) {
  const { fn } = functionOf(parse(text, file), name) ?? {};
  if (!fn || fn.parameters.length >= params.length || !fn.parameters.length || fn.parameters.at(-1).dotDotDotToken) return text;
  const at = fn.parameters.at(-1).getEnd(), paren = /\(/.test(text.slice(fn.getStart(), fn.parameters[0].getStart()));
  if (!paren || usesIn(fn).has(params[fn.parameters.length][0])) return text;
  return `${text.slice(0, at)}, ${params.slice(fn.parameters.length).map(([n]) => n).join(', ')}${text.slice(at)}`;
}

/** -> { start, end, places: [{ id, start, end, chunk, test, text, names, subs, near }], module, used, literals } or null */
export function readFunction(text, file, name) {
  const source = parse(text, file), found = functionOf(source, name);
  if (!found || source.parseDiagnostics.length) return null;
  const { fn, whole } = found, module = new Set(), inside = new Set(), literals = new Map(), nodes = [];
  for (const s of source.statements) {
    if (ts.isImportDeclaration(s) && s.importClause) { const c = s.importClause; if (c.name) module.add(c.name.text); if (c.namedBindings) (ts.isNamespaceImport(c.namedBindings) ? [c.namedBindings] : c.namedBindings.elements).forEach((e) => module.add(e.name.text)); }
    else if (ts.isVariableStatement(s)) s.declarationList.declarations.forEach((d) => namesIn(d.name).forEach((x) => module.add(x)));
    else if (ts.isFunctionDeclaration(s) && s.name) module.add(s.name.text);
  }
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n)) namesIn(n.name).forEach((x) => inside.add(x));
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && n.text.length <= 40) literals.set(`s${n.text}`, n.text);
    if (ts.isNumericLiteral(n)) literals.set(`n${n.text}`, Number(n.text));
    if (isPlace(n)) nodes.push({ n, start: n.getStart(source), end: n.getEnd(), chunk: false });
    if (ts.isTemplateExpression(n) && !ts.isTaggedTemplateExpression(n.parent)) for (const part of [n.head, ...n.templateSpans.map((s) => s.literal)]) {
      if (part.text) nodes.push({ n: part, start: part.getStart(source) + 1, end: part.getEnd() - (ts.isTemplateTail(part) ? 1 : 2), chunk: true, value: part.text });
    }
    ts.forEachChild(n, visit);
  };
  fn.parameters.forEach(visit); visit(fn.body);
  if (nodes.some((x) => x.n === fn.body && ts.isBlock(fn.body))) nodes.shift();
  const pure = nodes.filter((x) => !x.chunk && !ts.isIdentifier(x.n) && !ts.isLiteralExpression(x.n) && ![K.TrueKeyword, K.FalseKeyword, K.NullKeyword].includes(x.n.kind) && x.end - x.start <= 120
    && !has(x.n, (y) => ASSIGN(y) || STEP(y) || (ts.isCallExpression(y) && ts.isPropertyAccessExpression(y.expression) && CHANGES.has(y.expression.name.text))))
    .map((x) => { const own = new Set(); has(x.n, (y) => { if (ts.isParameter(y) || ts.isVariableDeclaration(y)) namesIn(y.name).forEach((z) => own.add(z)); return false; }); return { text: text.slice(x.start, x.end), needs: [...usesIn(x.n)].filter((u) => inside.has(u) && !own.has(u)) }; });
  const places = nodes.sort((a, b) => a.start - b.start || b.end - a.end).map((x, id) => {
    const names = seen(x.n, fn);
    return { id, start: x.start, end: x.end, chunk: x.chunk, value: x.value, test: !x.chunk && isTest(x.n), text: text.slice(x.start, x.end), names: [...names],
      subs: [...new Set(pure.filter((s) => s.needs.every((u) => names.has(u))).map((s) => s.text))].slice(0, 40), near: [...near(x.n, fn)] };
  });
  return { start: whole.getStart(source), end: whole.getEnd(), places, module: [...module].filter((x) => x !== name), used: [...usesIn(fn)], literals: [...literals.values()] };
}

/** The file with every place watched: __m(place, its value, the values in scope). */
export function watched(text, read) {
  const { places, module } = read;
  const emit = (from, to, list) => {
    let out = '', at = from;
    while (list.length) {
      const p = list[0]; let k = 1; while (k < list.length && list[k].start < p.end) k++;
      const inner = p.chunk ? JSON.stringify(p.value) : emit(p.start, p.end, list.slice(1, k));
      const call = `__m(${p.id},()=>(${inner}),()=>[${[...p.names, ...module, ...p.subs].map((x) => `()=>(${x})`).join(',')}])`;
      out += text.slice(at, p.start) + (p.chunk ? `\${${call}}` : call);
      at = p.end; list = list.slice(k);
    }
    return out + text.slice(at, to);
  };
  return emit(0, text.length, places);
}
