// The language everything is written in: running, typing, printing and measuring programs, and what can be read off the
// shown examples (signs, fresh inputs, the kind of a void). Shapes are in PLAN.md. No model, no clock, no hidden chance.
import { createHash } from 'node:crypto';
import { BAD, CONSTS, LIMITS, PIECES, WORKINGS, heavy, isList, isNum, isObj, isStr } from './pieces.mjs';
import { fits, formsFor, nameOf, piecesOf, readings, resolve, tidy, typeFrom, unify } from './types.mjs';

export { BAD, CONSTS, LIMITS, PIECES, fits, formsFor, nameOf, piecesOf, resolve, typeFrom, unify };

// ---- hashes ----
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
export const hashOf = (v) => createHash('sha256').update(JSON.stringify(sorted(v))).digest('hex');
/** The library before anything is learned. Its hash covers the pieces' names, forms and doings, the constants and the limits. */
export const START = Object.freeze({ start: hashOf([PIECES.map((p) => [p.name, p.sigs, String(p.fn), String(p.show)]), WORKINGS, CONSTS, LIMITS]), learned: [] });
/** A part as a piece: named by the hash of its body, typed as openly as the body allows. null if it cannot be typed. */
export function pieceFrom(body, lib, more = {}) {
  const slots = new Set(), see = (n) => { if (n[0] === 'p' || n[0] === 'h') slots.add(n[1]); kidsOf(n).forEach(see); };
  see(body);
  const r = readings(body, { lib })[0];
  if (!r) return null;
  const holes = Array.from({ length: Math.max(-1, ...slots) + 1 }, (_, i) => { const t = r.param(i); return t === `$p${i}` ? r.hole(i) : t; });
  const [ret, ...params] = tidy([r.tree.type, ...holes]);
  return { name: `L${hashOf(body).slice(0, 10)}`, params, ret, body, ...more };
}

// ---- running ----
let fuel = 0, running = 0;
const good = (v) => (typeof v === 'number' ? Number.isFinite(v) : typeof v === 'string' ? v.length <= LIMITS.text : Array.isArray(v) ? v.length <= LIMITS.list && (fuel -= v.length) >= 0 : v !== undefined && v !== BAD);
const enter = (work) => {
  if (running === 0) fuel = LIMITS.fuel;
  running++;
  try { return work(); } catch (e) { if (e instanceof RangeError) return BAD; throw e; } finally { running--; }
};
const isFnType = (t) => t !== null && typeof t === 'object' && !Array.isArray(t);
const later = (work) => { let done = false, v; return () => (done ? v : (done = true, v = work())); };

function ev(n, c, v) {
  if (--fuel < 0) return BAD;
  switch (n[0]) {
    case 'v': { const x = v[n[1]]; return x === undefined ? BAD : x; }
    case 'k': return n[2];
    case 'p': if (!c.slots) { const x = c.p[n[1]]; return x === undefined ? BAD : x; } // falls through: in a piece, its own argument
    case 'h': {
      const slot = (c.slots ?? c.h)?.[n[1]];
      if (slot === undefined) return BAD;
      const xs = []; for (let i = 2; i < n.length; i++) { const x = ev(n[i], c, v); if (x === BAD) return BAD; xs.push(x); }
      if (!c.slots) { const x = typeof slot === 'function' ? slot(xs, c.p, v) : slot; return good(x) ? x : BAD; } // a stand-in, handed in with the inputs
      return slot.fn ? (xs.length ? slot.fn(...xs) : BAD) : slot.value();
    }
    case 'u': {
      const h = c.helpers?.[n[1]];
      if (!h || c.deep >= LIMITS.depth) return BAD;
      const xs = []; for (let i = 2; i < n.length; i++) { const x = ev(n[i], c, v); if (x === BAD) return BAD; xs.push(x); }
      if (typeof h === 'function') { const x = h(...xs); return good(x) ? x : BAD; }
      return ev(h.body, { p: xs, all: c.all, helpers: c.helpers, deep: c.deep + 1 }, []);
    }
    case 'c': {
      const piece = c.all.get(n[1]);
      if (!piece) return BAD;
      const { params } = piece.sigs[0];
      if (piece.body) {
        if (c.deep >= LIMITS.depth) return BAD;
        const slots = params.map((t, i) => (isFnType(t) ? { fn: fnOf(n[i + 2], c, v) } : { value: later(() => ev(n[i + 2], c, v)) }));
        return ev(piece.body, { p: [], slots, all: c.all, helpers: null, deep: c.deep + 1 }, []);
      }
      if (n[1] === 'ite') { const t = ev(n[2], c, v); return t === true ? ev(n[3], c, v) : t === false ? ev(n[4], c, v) : BAD; }
      if (n[1] === 'and') { const t = ev(n[2], c, v); if (t !== true) return t === false ? false : BAD; const u = ev(n[3], c, v); return typeof u === 'boolean' ? u : BAD; }
      const xs = [];
      for (let i = 0; i < params.length; i++) { const x = isFnType(params[i]) ? fnOf(n[i + 2], c, v) : ev(n[i + 2], c, v); if (x === BAD) return BAD; xs.push(x); }
      const out = piece.fn(...xs);
      return good(out) ? out : BAD;
    }
    default: return BAD;
  }
}
function fnOf(n, c, v) {
  if (n[0] === 'f') return (...xs) => ev(n[2], c, [...xs.slice(0, n[1]), ...v]);
  return (c.slots ?? c.h)?.[n[1]]?.fn ?? (() => BAD);
}
const frame = (env, lib, helpers) => [{ p: Array.isArray(env) ? env : env.p ?? [], h: env.h, all: piecesOf(lib), helpers, deep: 0 }, env.v ?? []];
/** The value of a program or a node, or BAD. env: the arguments as a list, or { p: arguments, v: enclosing functions'
 *  arguments (innermost first), h: stand-ins for holes, a value or (args, p, v) => value }. Always ends. */
export const run = (node, env, lib, helpers) => enter(() => { const [c, v] = frame(env, lib, helpers); return ev(node.body ?? node, c, v); });
/** A function node as a JavaScript function, for working a piece on values already known. */
export const closure = (node, env, lib, helpers) => { const [c, v] = frame(env, lib, helpers), f = fnOf(node, c, v); return (...xs) => enter(() => f(...xs)); };
/** One piece on values (and, where it takes a function, JavaScript functions that may give BAD). */
export function apply(name, xs, lib) {
  return enter(() => {
    const piece = piecesOf(lib).get(name), { params } = piece.sigs[0];
    if (piece.body) return ev(piece.body, { p: [], slots: params.map((t, i) => (isFnType(t) ? { fn: xs[i] } : { value: () => xs[i] })), all: piecesOf(lib), helpers: null, deep: 0 }, []);
    if (!piece.lazy && xs.includes(BAD)) return BAD;
    const out = piece.fn(...xs);
    return good(out) ? out : BAD;
  });
}

// ---- learned pieces written out ----
export const kidsOf = (n) => (n[0] === 'k' || n[0] === 'v' ? [] : n[0] === 'f' ? [n[2]] : n.slice(2));
const withKids = (n, g) => (n[0] === 'k' || n[0] === 'v' ? n : n[0] === 'f' ? ['f', n[1], g(n[2], n[1])] : [n[0], n[1], ...n.slice(2).map((k) => g(k, 0))]);
const shift = (n, by, own = 0) => (by === 0 ? n : n[0] === 'v' ? (n[1] < own ? n : ['v', n[1] + by]) : withKids(n, (k, m) => shift(k, by, own + m)));
/** the body of a function of n arguments with the arguments put in; it stood outside `d` functions it now stands inside */
const putIn = (n, count, xs, d, own = 0) => {
  if (n[0] !== 'v') return withKids(n, (k, m) => putIn(k, count, xs, d, own + m));
  const at = n[1] - own;
  return at < 0 ? n : at < count ? shift(xs[at], own) : ['v', n[1] - count + d];
};
const fillIn = (n, args, d = 0) => {
  const m = withKids(n, (k, more) => fillIn(k, args, d + more));
  if (m[0] !== 'p' && m[0] !== 'h') return m;
  const a = args[m[1]], xs = m.slice(2);
  if (!xs.length) return shift(a, d);
  return a[0] === 'f' ? putIn(a[2], a[1], xs, d) : [...shift(a, d), ...xs];
};
/** A node with every learned piece written out in starting pieces. */
export function expand(node, lib) {
  if (!lib?.learned?.length) return node;
  const all = piecesOf(lib);
  const go = (n) => { const m = withKids(n, go), piece = m[0] === 'c' && all.get(m[1]); return piece?.body ? fillIn(go(piece.body), m.slice(2)) : m; };
  return go(node);
}

// ---- types ----
const parts = (x, more = {}) => (x.body ? { node: x.body, cx: { params: x.params.map(typeFrom), want: x.ret && typeFrom(x.ret), ...more } } : { node: x, cx: more });
/** The type of a program or a node, or null if it is not well made. more: { params, vars, lib, helpers, holes, want }. */
export const typeOf = (x, more) => sites(x, more)?.type ?? null;
/** The tree with, at every node, its type and the types of the functions' arguments in scope: { node, type, vars, kids }. */
export const sites = (x, more) => { const { node, cx } = parts(x, more); return readings(node, cx)[0]?.tree ?? null; };

// ---- printing ----
const WORD = /^[A-Za-z_$][\w$]*$/;
const TAKEN = new Set('break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static await async of arguments eval undefined NaN Infinity Math String Number Array Set Object'.split(' '));
const hasAny = (t) => t === 'any' || (Array.isArray(t) ? hasAny(t[0]) : isFnType(t) && (hasAny(t.ret) || t.fn.some(hasAny)));
const literal = (v) => (typeof v === 'number' ? (v < 0 || Object.is(v, -0) ? `(${v})` : v % 1 === 0 && String(v).length < 16 ? String(v) : `(${v})`) : JSON.stringify(v).replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`));
/** The program as a JavaScript function. more: { names: argument names, helpers, show: other written forms, for tests }. */
export function print(program, name, lib, { names, helpers, show = {} } = {}) {
  const body = expand(program.body, lib), params = names ?? program.names ?? program.params.map((_, i) => 'abcdefgh'[i] ?? `a${i}`);
  const called = new Set(), look = (n) => { if (n[0] === 'u') called.add(n[1]); if (n[0] === 'h') throw new Error('a program with a hole cannot be printed'); kidsOf(n).forEach(look); };
  look(body);
  // an earlier function handed in without its types may take and give anything
  const loose = {}, see = (n) => { if (n[0] === 'u') loose[n[1]] = helpers?.[n[1]] ?? { params: n.slice(2).map(() => 'any'), ret: 'any' }; kidsOf(n).forEach(see); };
  see(program.body);
  if (!sites(program, { lib, helpers: loose })) throw new Error(`not well typed: ${JSON.stringify(program.body)}`);
  // Written out, a learned piece handed a field of a record may show that some part can never give a value. It is still written.
  const plainTree = (n) => ({ node: n, type: n[0] === 'k' ? n[1] : n[0] === 'p' ? typeFrom(program.params[n[1]]) : 'any', vars: [], kids: kidsOf(n).map(plainTree) });
  const typed = sites({ ...program, body }, { helpers: loose }), tree = typed ?? plainTree(body);
  const some = (t, f) => f(t) || t.kids.some((k) => some(k, f));
  const vague = !typed || some(tree, (t) => hasAny(t.type));
  const byPiece = piecesOf(null);
  // What sort of thing a part is for certain. With no 'any' in the program its type says so; with one, only its making does.
  const sortOfType = (t) => (t === 'str' ? 'str' : t === 'obj' ? 'obj' : Array.isArray(t) ? 'list' : null);
  const certain = (t) => {
    if (!vague) return sortOfType(t.type);
    const [op, x] = t.node;
    if (op === 'p' || op === 'k') return sortOfType(t.type);
    if (op !== 'c') return null;
    if (['drop', 'take', 'rev'].includes(x)) return certain(t.kids[0]);
    if (x === 'cat') return certain(t.kids[0]) ?? certain(t.kids[1]);
    if (x === 'ite') { const a = certain(t.kids[1]); return a && a === certain(t.kids[2]) ? a : null; }
    const sorts = new Set(byPiece.get(x).sigs.map((s) => sortOfType(s.ret)));
    return sorts.size === 1 ? [...sorts][0] : null;
  };
  const fresh = (bases, scope) => {
    const out = [];
    for (const b of bases) { let w = b; for (let i = 2; scope.includes(w) || out.includes(w) || params.includes(w) || called.has(w) || w === name || TAKEN.has(w); i++) w = `${b}${i}`; out.push(w); }
    return out;
  };
  const uses = (n, i) => (n[0] === 'v' ? n[1] === i : kidsOf(n).some((k) => uses(k, n[0] === 'f' ? i + n[1] : i)));
  const pr = (t, scope) => {
    const [op, x] = t.node;
    if (op === 'p') return params[x];
    if (op === 'v') return scope[x];
    if (op === 'k') return typed || !isNum(t.node[2]) ? literal(t.node[2]) : `(${t.node[2]})`;
    if (op === 'u') return `${x}(${t.kids.map((k) => pr(k, scope)).join(', ')})`;
    const args = t.kids.map((k) => (k.node[0] !== 'f' ? pr(k, scope) : {
      body: (ns) => pr(k.kids[0], [...ns, ...scope]),
      js: (bases) => {
        const n = k.node[1], ns = fresh(bases.slice(0, n), scope); let used = n;
        while (used > 0 && !uses(k.node[2], used - 1)) used--;
        return `(${ns.slice(0, used).join(', ')}) => ${pr(k.kids[0], [...ns, ...scope])}`;
      },
    }));
    const q = {
      sort: (i) => certain(t.kids[i]),
      element: (i) => (vague ? null : t.kids[i].type[0]),
      gives: (i) => (vague ? null : t.kids[i].kids[0].type),
      field: (i) => { const k = t.kids[i].node; return k[0] === 'k' && WORD.test(k[2]) && k[2] !== '__proto__' ? `.${k[2]}` : null; },
      names: (bases) => fresh(bases, scope),
    };
    return (show[x] ?? byPiece.get(x).show)(args, q);
  };
  const text = pr(tree, []);
  return `function ${name}(${params.join(', ')}) {\n  return ${tidyRecords(text)};\n}`;
}
/** Two records side by side read better as one: ({ ...({ ["a"]: 1 }), ...({ ["b"]: 2 }) }) is ({ ["a"]: 1, ["b"]: 2 }).
 *  Done only on text outside quotes that begins and ends a record, so it cannot change what the code does. */
function tidyRecords(text) {
  // where each bracket closes, skipping what stands in quotes
  const close = new Map(), stack = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') { for (i++; text[i] !== '"'; i++) if (text[i] === '\\') i++; continue; }
    if ('([{'.includes(text[i])) stack.push(i); else if (')]}'.includes(text[i])) close.set(stack.pop(), i);
  }
  const cut = new Set(); let quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') { quoted = !quoted; continue; }
    if (quoted) { if (text[i] === '\\') i++; continue; }
    if (text.startsWith('...({ ', i) && close.get(i + 3) === close.get(i + 4) + 1) { for (let j = i; j < i + 6; j++) cut.add(j); const e = close.get(i + 4); for (let j = e - 1; j <= e + 1; j++) cut.add(j); }
  }
  return cut.size ? Array.from({ length: text.length }, (_, i) => (cut.has(i) ? '' : text[i])).join('') : text;
}

// ---- length in bits ----
const isStart = (n) => CONSTS.some((k) => k[1] === n[1] && k[2] === n[2]);
const outOf = (kind) => kind.split('|')[0].split('>').at(-1);
const MIX = 0.25; // this part of the odds is always shared equally
export const SIGNS = 8;
/** What a choice is counted as: a piece by its name, any argument as 'name', a starting constant, a sign, an earlier function. */
export const keyOf = (n) => (n[0] === 'c' ? n[1] : n[0] === 'p' || n[0] === 'v' || n[0] === 'h' ? 'name' : n[0] === 'k' ? (isStart(n) ? 'const' : 'sign') : n[0] === 'u' ? 'helper' : null);
const plainPieces = new WeakMap();
const NOLIB = {};
/** Which pieces can give this type, one each however many forms they have. */
export function givers(type, lib) {
  let m = plainPieces.get(lib ?? NOLIB); if (!m || m.n !== (lib?.learned?.length ?? 0)) plainPieces.set(lib ?? NOLIB, m = { n: lib?.learned?.length ?? 0, by: new Map() });
  const id = nameOf(type);
  if (!m.by.has(id)) m.by.set(id, [...piecesOf(lib)].filter(([, p]) => p.sigs.some((s) => fits(s.ret, type))).map(([n]) => n));
  return m.by.get(id);
}
/** Prices of choices in one scope. scope: { names: [types of everything that can be named here], helpers: [types they give], kind? }.
 *  -> price(node, type) in bits: -log2 of the odds of this choice among all that give `type`. At equal odds each piece,
 *  name, starting constant and earlier function is one choice, and "a sign" is one more, with 3 bits for which of 8.
 *  With counts, three quarters of the odds follow how often each was used where that type was wanted (or, given a kind,
 *  under that kind); a quarter stays equal. What the counts leave out (names, constants) keeps its equal share. */
export function pricer(lib, counts, { names = [], helpers = [], kind = null } = {}) {
  const memo = new Map();
  const oddsFor = (type) => {
    const id = nameOf(type); let o = memo.get(id); if (o) return o;
    const many = { name: names.filter((t) => fits(isFnType(t) ? t.ret : t, type)).length, const: CONSTS.filter((k) => fits(k[1], type)).length, sign: fits('num', type) || fits('str', type) ? 1 : 0, helper: helpers.filter((t) => fits(t, type)).length };
    const pieces = givers(type, lib), all = [...Object.entries(many).filter(([, n]) => n), ...pieces.map((p) => [p, 1])];
    const total = all.reduce((s, [, n]) => s + n, 0), row = {};
    if (counts) for (const [k, c] of kind && counts[kind] ? [[kind, counts[kind]]] : Object.entries(counts).filter(([k]) => outOf(k) === id)) for (const [p, n] of Object.entries(c)) row[p] = (row[p] ?? 0) + n;
    const others = Object.keys(many).some((k) => row[k] !== undefined); // are names and constants counted too?
    const counted = all.filter(([k]) => others || !(k in many)), share = counted.reduce((s, [, n]) => s + n, 0) / total, seen = counted.reduce((s, [k]) => s + (row[k] ?? 0), 0);
    o = new Map();
    for (const [k, n] of all) o.set(k, -Math.log2(seen && (others || !(k in many)) ? MIX / total + (1 - MIX) * share * ((row[k] ?? 0) / seen) / n : 1 / total));
    memo.set(id, o);
    return o;
  };
  return (node, type) => {
    const key = keyOf(node);
    if (key === null) return 0; // where a function is wanted, writing one is no choice
    return (oddsFor(type).get(key) ?? Infinity) + (key === 'sign' ? Math.log2(SIGNS) : 0);
  };
}
/** How many choices give this type at equal odds. */
export const choices = (type, lib, scope = {}) => Math.round(2 ** pricer(lib, null, scope)(['k', 'str', ''], type)) || 0;
/** The length of a program or node. Each node is priced at its own type, so lengths add up from below. Holes cost nothing.
 *  more: { params, vars, helpers, kind (of the whole), piece: true if holes and arguments are a piece's own }. Infinity if not well made. */
export function bits(x, lib, counts = null, more = {}) {
  const { node, cx } = parts(x, more), r = readings(node, { ...cx, lib })[0];
  if (!r) return Infinity;
  let params = cx.params;
  if (!params) { const n = new Set(), see = (m) => { if (m[0] === 'p' || (more.piece && m[0] === 'h')) n.add(m[1]); kidsOf(m).forEach(see); }; see(node); params = [...n].sort((a, b) => a - b).map((i) => r.param(i)); }
  const gives = Object.values(more.helpers ?? {}).map((h) => h.ret), pricers = new Map();
  const priceIn = (vars, kind) => { const id = `${vars.map(nameOf).join()}|${kind ?? ''}`; if (!pricers.has(id)) pricers.set(id, pricer(lib, counts, { names: [...vars, ...params], helpers: gives, kind })); return pricers.get(id); };
  const go = (t, top) => {
    let sum = t.node[0] === 'h' && !more.piece ? 0 : isFnType(t.type) && t.node[0] !== 'f' ? 1 : priceIn(t.vars, top ? more.kind : null)(t.node, t.type);
    for (const k of t.kids) sum += go(k, false);
    return sum;
  };
  return go(r.tree, true);
}
/** What it costs to state a learned piece: its body, with its own arguments as names. */
export const pieceBits = (piece, lib) => bits({ params: piece.params, ret: piece.ret, body: piece.body }, lib, null, { holes: piece.params, piece: true });

// ---- the length of values, in one fixed code ----
const gamma = (n) => 2 * Math.floor(Math.log2(n)) + 1; // a whole number from 1 up, told without saying first how long it is
const CHAR = Math.log2(96); // 95 plain characters and one that means "another follows", which then takes 16 more
const TAG = Math.log2(6);
const costOf = (v, told) => {
  const tag = told ? 0 : TAG;
  if (v === null || v === undefined) return TAG;
  if (typeof v === 'boolean') return tag + 1;
  if (isNum(v)) return tag + 1 + (Number.isInteger(v) ? gamma(Math.abs(v) + 1) + (v === 0 ? 0 : 1) : gamma(String(v).length) + String(v).length * Math.log2(14));
  if (isStr(v)) { let s = gamma(v.length + 1); for (let i = 0; i < v.length; i++) { const c = v.charCodeAt(i); s += CHAR + (c >= 32 && c < 127 ? 0 : 16); } return tag + s; }
  if (isList(v)) return tag + gamma(v.length + 1) + listCost(v);
  const ks = Object.keys(v);
  return tag + gamma(ks.length + 1) + ks.reduce((s, k) => s + costOf(k, true) + costOf(v[k], false), 0);
};
const sortName = (v) => (v === null || v === undefined ? 'none' : isList(v) ? 'list' : typeof v);
const listCost = (vs) => { const same = new Set(vs.map(sortName)).size === 1 && sortName(vs[0]) !== 'none'; return vs.reduce((s, v) => s + costOf(v, same), 0); };
/** Bits to write the values out one after another. If they are all of one sort, the sort is taken as told. */
export const valueBits = (values) => listCost(values);

// ---- reading the examples ----
/** The type of some values together; 'any' where they differ or nothing is known. */
export function typeOfValues(vs) {
  if (!vs.length) return 'any';
  const s = new Set(vs.map(sortName));
  if (s.size > 1) return 'any';
  const [x] = s;
  return x === 'list' ? [typeOfValues(vs.flat())] : { number: 'num', string: 'str', boolean: 'bool', object: 'obj' }[x] ?? 'any';
}
const eq = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const sized = (v) => isStr(v) || isList(v);
const partOf = (o, i) => { // some of the input left out, or one element of it
  if (!sized(o) || !sized(i) || isStr(o) !== isStr(i)) return isList(i) && i.some((x) => eq(x, o));
  let j = 0; for (const x of i) if (j < o.length && eq(x, o[j])) j++;
  return j === o.length;
};
const holdsIt = (o, i) => { if (!sized(o) || !sized(i) || isStr(o) !== isStr(i)) return isList(o) && o.some((x) => eq(x, i)); if (isStr(o)) return o.includes(i); for (let a = 0; a + i.length <= o.length; a++) if (i.every((x, k) => eq(x, o[a + k]))) return true; return false; };
const reordered = (o, i) => sized(o) && sized(i) && isStr(o) === isStr(i) && o.length === i.length && eq([...o].map((x) => JSON.stringify(x)).sort(), [...i].map((x) => JSON.stringify(x)).sort());
const sizeOf = (v) => (isNum(v) ? v : sized(v) ? v.length : null);
/** The kind of a void: types in, type out, and the signs that are true of every example, for some one input.
 *  Inside a function the type in is that of its first argument. 'num[]>num[]|same,reordered' */
export function kindOf({ envs, type, want, check }) {
  const all = envs.map((e) => (Array.isArray(e) ? e : e.v?.length ? e.v : e.p ?? [])), inside = envs.some((e) => !Array.isArray(e) && e.v?.length);
  const wide = Math.max(0, ...all.map((a) => a.length)), cols = Array.from({ length: inside ? Math.min(1, wide) : wide }, (_, k) => all.map((a) => a[k]));
  const ins = [...new Set(cols.map((c) => nameOf(typeOfValues(c.filter((v) => v !== undefined)))))].sort();
  const out = nameOf(typeFrom(type)), signs = [];
  if (check !== 'orders' && want.length) {
    const some = (f) => cols.some((c) => c.every((x, k) => x !== undefined && f(want[k], x)));
    if (some((o, i) => sized(o) && sized(i) && o.length === i.length)) signs.push('same');
    if (some(partOf)) signs.push('part');
    if (some(reordered)) signs.push('reordered');
    if (some(holdsIt)) signs.push('holds');
    if (want.length > 2 && cols.some((c) => {
      const ps = c.map((x, k) => [sizeOf(x), sizeOf(want[k])]); if (ps.some(([a, b]) => a === null || b === null)) return false;
      ps.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      return ps[0][1] < ps.at(-1)[1] && ps.every((q, k) => k === 0 || q[1] >= ps[k - 1][1]);
    })) signs.push('grows');
  }
  return `${inside ? 'each ' : ''}${ins.join(',')}>${out}|${check === 'orders' ? 'orders' : signs.join(',')}`;
}

/** Up to 8 marks read from the task, as constants: names of fields, marks in the shown texts, quoted parts of the
 *  statement, and what recurs in the answers. No other word of the statement is read. Order fixed: turns are taken. */
export function signs(fn, say = '') {
  const texts = (v, out = []) => { if (isStr(v)) out.push(v); else if (isList(v)) v.forEach((x) => texts(x, out)); else if (isObj(v)) Object.values(v).forEach((x) => texts(x, out)); return out; };
  const numbers = (v, out = []) => { if (isNum(v)) out.push(v); else if (isList(v)) v.forEach((x) => numbers(x, out)); else if (isObj(v)) Object.values(v).forEach((x) => numbers(x, out)); return out; };
  const fields = (v, out = []) => { if (isList(v)) v.forEach((x) => fields(x, out)); else if (isObj(v)) for (const k of Object.keys(v)) { out.push(k); fields(v[k], out); } return out; };
  const n = fn.visible.length, tally = (per) => { const m = new Map(); per.forEach((xs) => new Set(xs).forEach((x) => m.set(x, (m.get(x) ?? 0) + 1))); return m; };
  const ranked = (m, least = 1) => [...m].filter(([, c]) => c >= least).sort((a, b) => b[1] - a[1]).map(([x]) => x); // equals stay in the order met
  const isMark = (c) => !/[\p{L}\p{N}\s]/u.test(c);
  const ins = fn.visible.map((c) => texts(c.args)), outs = fn.visible.map((c) => texts(c.want));
  const marks = ranked(tally(fn.visible.map((_, k) => [...ins[k], ...outs[k]].flatMap((s) => [...s].filter((c) => isMark(c) || c === '\n')))));
  const shown = new Set(fn.visible.flatMap((c) => [...c.args, c.want]).map(String));
  const quoted = [], rest = say.replace(/"([^"]*)"/g, (_, q) => { quoted.push(q); return ' '; });
  const unseen = (x) => !shown.has(String(x)), told = [...quoted.filter((q) => q.length <= 3), ...(rest.match(/(?<![\w.])\d+(?![\w]|\.\d)/g) ?? []).map(Number)].filter(unseen), long = quoted.filter((q) => q.length > 3 && q.length <= 12 && unseen(q)); // long ones are mostly examples: last
  const given = new Set(ins.flat().flatMap((s) => [...s])), half = Math.max(2, Math.ceil(n / 2));
  const again = [
    ...ranked(tally(outs.map((o, k) => (isStr(fn.visible[k].want) ? [] : o.filter((s) => s.length > 1)))), 2),
    ...ranked(tally(outs.map((o) => o.flatMap((s) => [...s].filter((c) => /[\p{L}\p{N}]/u.test(c) && !given.has(c))))), half),
    ...ranked(tally(fn.visible.map((c) => { const had = new Set(numbers(c.args)); return numbers(c.want).filter((x) => !had.has(x)); })), 2)];
  const names = ranked(tally(fn.visible.map((c) => [...fields(c.args), ...fields(c.want)])));
  const queues = [names, marks, told, again], out = [], seen = new Set(CONSTS.map((k) => JSON.stringify(k[2])));
  while (out.length < SIGNS && (queues.some((q) => q.length) || long.length)) for (const q of queues.some((o) => o.length) ? queues : [long]) {
    while (q.length && seen.has(JSON.stringify(q[0]))) q.shift();
    if (!q.length || out.length >= SIGNS) continue;
    const x = q.shift(); seen.add(JSON.stringify(x)); out.push(['k', isNum(x) ? 'num' : 'str', x]);
  }
  return out;
}

/** A small seeded source of numbers below 1 (mulberry32). */
export function dice(seed) {
  let s = seed | 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Up to `many` new inputs, each a list of arguments: shown ones cut, joined or nudged. What is true of every shown value
 *  of an argument is kept: not empty, one length, two lengths that go together, no number below the smallest sign (0 or 1), rising order, rows of one width. */
export function fresh(fn, seed = 7, many = 8) {
  const rnd = dice(parseInt(hashOf([seed, fn.visible.map((c) => c.args)]).slice(0, 8), 16)), pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const shown = fn.visible.map((c) => c.args), wide = Math.max(0, ...shown.map((a) => a.length));
  const rule = (vs) => { // what holds of all the values met in one place
    const ns = vs.filter(isNum), ss = vs.filter(sized), rows = vs.filter(isList), even = (g) => g.every((x) => sized(x) && x.length === g[0].length), grids = rows.filter((g) => g.length > 1);
    return { low: ns.length ? (ns.every((x) => x >= 1) ? 1 : ns.every((x) => x >= 0) ? 0 : -Infinity) : -Infinity, whole: ns.every(Number.isInteger),
      full: ss.length > 0 && ss.every((x) => x.length), fixed: ss.length > 1 && new Set(ss.map((x) => x.length)).size === 1 && new Set(ss.map((x) => JSON.stringify(x))).size > 1,
      rising: rows.filter((r) => r.length > 1).length > 1 && rows.every((r) => r.every((x, i) => isNum(x) && (i === 0 || r[i - 1] <= x))), even: grids.length > 0 && rows.every(even), inner: rows.length ? () => rule(rows.flat()) : null };
  };
  const rules = Array.from({ length: wide }, (_, k) => rule(shown.map((a) => a[k])));
  // two arguments whose lengths go together (as many of one as of the other, or always one more) keep them
  for (let a = 0; a < wide; a++) for (let b = a + 1; b < wide; b++) {
    const ds = shown.map((x) => (sized(x[a]) && sized(x[b]) ? x[a].length - x[b].length : NaN));
    if (ds.length > 2 && new Set(ds).size === 1 && !Number.isNaN(ds[0])) rules[a].fixed = rules[b].fixed = true;
  }
  let letters = [...new Set(shown.flat().flatMap((v) => (isStr(v) ? [...v] : [])))];
  const change = (v, others, r) => {
    if (isNum(v)) { const d = pick([1, -1, 2, 3, 10]), x = rnd() < 0.3 && others.length ? pick(others) : rnd() < 0.15 ? v * 2 : v + d; return isNum(x) && x >= r.low ? x : v + Math.abs(d); }
    if (typeof v === 'boolean') return !v;
    if (isStr(v)) {
      const cs = [...v], how = r.fixed ? 2 : Math.floor(rnd() * 4);
      if (how === 0) { const a = Math.floor(rnd() * (cs.length + 1)), b = a + Math.floor(rnd() * (cs.length - a + 1)); const s = cs.slice(a, b).join(''); return s || !r.full ? s : v; }
      if (how === 1 && others.length) return v + pick(others);
      if (!cs.length || !letters.length) return others.length ? pick(others) : v;
      const i = Math.floor(rnd() * cs.length);
      if (how === 3) cs.splice(i, 0, cs[i]); else cs[i] = pick(letters);
      return cs.join('');
    }
    if (isList(v)) {
      const inner = r.inner?.() ?? rule(v);
      const how = r.fixed ? 2 : Math.floor(rnd() * 4);
      let out = v;
      if (how === 0) { const a = Math.floor(rnd() * (v.length + 1)), b = a + Math.floor(rnd() * (v.length - a + 1)); out = v.slice(a, b); if (!out.length && r.full) out = v; }
      else if (how === 1 && others.length) { const o = pick(others); if (!r.even || !v.length || !o.length || o[0].length === v[0].length) out = v.concat(o); }
      else if (v.length) { const i = Math.floor(rnd() * v.length); out = [...v]; if (how === 3 && !r.fixed) out.splice(i, 0, v[i]); else out[i] = change(v[i], v.filter((_, k) => k !== i), r.even ? { ...inner, fixed: true } : inner); }
      return r.rising ? [...out].sort((a, b) => a - b) : out;
    }
    if (isObj(v)) { const ks = Object.keys(v); if (!ks.length) return v; const k = pick(ks); return { ...v, [k]: change(v[k], others.filter(isObj).map((o) => o[k]).filter((x) => x !== undefined), rule([v[k]])) }; }
    return v;
  };
  const seen = new Set(shown.map((a) => JSON.stringify(a))), out = [];
  for (let tries = 0; out.length < many && tries < many * 60; tries++) {
    // nothing new to be had from the shown characters alone: take in their neighbours of the same sort
    if (tries === many * 30) { const sort = (c) => (/\p{Lu}/u.test(c) ? 1 : /\p{L}/u.test(c) ? 2 : /\p{N}/u.test(c) ? 3 : 4); letters = [...new Set(letters.flatMap((c) => [c, ...[-1, 1].map((d) => c.codePointAt(0) + d).filter((x) => x >= 32 && x !== 127).map((x) => String.fromCodePoint(x)).filter((x) => sort(x) === sort(c))]))]; }
    const at = Math.floor(rnd() * shown.length), base = shown[at], k = Math.floor(rnd() * Math.max(1, base.length));
    const next = base.map((v, i) => (i === k || rnd() < 0.3 ? change(v, shown.filter((_, j) => j !== at).map((a) => a[i]).filter((x) => x !== undefined), rules[i]) : v));
    const id = JSON.stringify(next);
    if (!seen.has(id) && next.every((v) => !heavy(v))) { seen.add(id); out.push(next); }
  }
  return out;
}
