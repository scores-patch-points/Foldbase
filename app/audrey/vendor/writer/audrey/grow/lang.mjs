// The pieces as the search sees them: each type form of each piece written out for the types a task can meet, and a quick
// evaluator for programs as plain JSON. What a piece does comes from tongue; nothing is declared here.
import { BAD, CONSTS, PIECES } from '../tongue/pieces.mjs';

export { BAD, CONSTS, PIECES };
export const isList = Array.isArray;
const keys = new Map();
export const typeKey = (t) => { if (typeof t === 'string') return t; let k = keys.get(t); if (!k) keys.set(t, k = t.fn ? `(${t.fn.map(typeKey).join()})>${typeKey(t.ret)}` : `[${typeKey(t[0])}]`); return k; };
const FN = new Map(PIECES.map((p) => [p.name, p]));
export const LAZY = new Set(PIECES.filter((p) => p.lazy).map((p) => p.name));

// ---- running a program written as JSON ----
let now = { lib: new Map(), helpers: {} };
/** which learned pieces and earlier functions programs may use, for the runs that follow. Returns what was there before. */
export const within = (w) => { const was = now; now = w; return was; };
export function evalNode(n, v, p) {
  switch (n[0]) {
    case 'v': { const x = v[n[1]]; return x === undefined ? BAD : x; }
    case 'k': return n[2];
    case 'p': { const x = p[n[1]]; if (n.length === 2) return x === undefined ? BAD : x; const a = args(n, v, p); return a === BAD ? BAD : x(...a); }
    case 'f': return (...a) => { const s = a.length > n[1] ? a.slice(0, n[1]) : a; return s.includes(BAD) ? BAD : evalNode(n[2], [...s, ...v], p); };
    case 'c': {
      if (LAZY.has(n[1])) { const c = evalNode(n[2], v, p); if (typeof c !== 'boolean') return BAD; if (n[1] === 'and') { if (!c) return false; const r = evalNode(n[3], v, p); return typeof r === 'boolean' ? r : BAD; } return evalNode(c ? n[3] : n[4], v, p); }
      const a = args(n, v, p); if (a === BAD) return BAD;
      const piece = FN.get(n[1]); if (piece) return n[1] === 'trail' ? trail(...a) : piece.fn(...a);
      const own = now.lib.get(n[1]); return own ? evalNode(own.body, [], a) : BAD;
    }
    case 'u': { const h = now.helpers[n[1]], a = h ? args(n, v, p) : BAD; return a === BAD ? BAD : evalNode(h.body, [], a); }
    default: return BAD;
  }
}
function args(n, v, p) { const a = new Array(n.length - 2); for (let i = 2; i < n.length; i++) { const x = evalNode(n[i], v, p); if (x === BAD) return BAD; a[i - 2] = x; } return a; }
/** as `trail`, but a step that changes nothing, or more than 300 steps, is given up at once: only programs that would end late are lost */
const real = FN.get('trail').fn;
function trail(start, step, until) {
  let n = 0, last;
  return real(start, (x) => { if (++n > 300) return BAD; const y = step(x); if (y === x && n > 1 && last === x) return BAD; last = y; return y; }, until);
}
export const fnOf = (name) => (name === 'trail' ? trail : FN.get(name).fn);

// ---- types ----
const bind = (t, b) => (t === '$a' || t === '$b' ? b[t] : typeof t === 'string' ? t : t.fn ? { fn: t.fn.map((x) => bind(x, b)), ret: bind(t.ret, b) } : [bind(t[0], b)]);
const uses = (t, s) => (t === s ? true : typeof t === 'string' ? false : t.fn ? t.fn.some((x) => uses(x, s)) || uses(t.ret, s) : uses(t[0], s));
const subterms = (t, out) => { if (t.fn) { t.fn.forEach((x) => subterms(x, out)); subterms(t.ret, out); return out; } out.set(typeKey(t), t); if (isList(t)) subterms(t[0], out); return out; };
/** the type a value has; null if it is none of ours */
export const typeOfValue = (v) => (typeof v === 'number' ? 'num' : typeof v === 'string' ? 'str' : typeof v === 'boolean' ? 'bool' : isList(v) ? (v.length ? [typeOfValue(v[0]) ?? 'any'] : ['any']) : v && typeof v === 'object' ? 'obj' : null);

/** every type a program for this task may pass through */
export function worldOf(types) {
  const w = new Map(); for (const t of ['num', 'str', 'bool', ['num'], ['str']]) w.set(typeKey(t), t);
  for (const t of types) subterms(t, w);
  if (types.some((t) => typeKey(t).includes('str'))) w.set('[[str]]', [['str']]);
  w.delete('any');
  return w;
}
/** type forms -> written-out forms { name, args: [{t}], ret, fn, lazy, kind: 'c'|'u' } */
export function formsOf({ world, lib, helpers, pieces = null }) {
  const out = [], types = [...world.values()], records = world.has('obj') || world.has('[obj]');
  const add = (name, kind, params, ret, fn, lazy = false) => {
    const open = ['$a', '$b'].filter((s) => uses(ret, s) || params.some((t) => uses(t, s)));
    const go = (i, b) => {
      if (i < open.length) { for (const t of types) go(i + 1, { ...b, [open[i]]: t }); return; }
      const ps = params.map((t) => bind(t, b)), r = bind(ret, b);
      const known = (t) => (t.fn ? t.fn.every(known) && known(t.ret) : world.has(typeKey(t)));
      if (!known(r) || !ps.every(known)) return;
      out.push({ name, kind, args: ps.map((t) => ({ t: t.fn ? { fn: t.fn, ret: t.ret } : typeKey(t), type: t, higher: !!t.fn })), ret: r, retKey: typeKey(r), fn, lazy, sym: SYM.has(name), higher: ps.some((t) => t.fn) });
    };
    go(0, {});
  };
  for (const p of PIECES) {
    if (pieces && !pieces.has(p.name)) continue;
    if ((p.name === 'get' || p.name === 'make') && !records) continue;
    for (const s of p.sigs) {
      if (p.name === 'get') { for (const t of types) add('get', 'c', s.params, t, (o, k) => { const v = p.fn(o, k), y = v === BAD ? null : typeOfValue(v); return y && fits(v, t) ? v : BAD; }); continue; }
      if (p.name === 'make') { for (const t of types) add('make', 'c', ['str', t], 'obj', p.fn); continue; }
      add(p.name, 'c', s.params, s.ret, fnOf(p.name), p.lazy);
    }
  }
  for (const l of lib) add(l.name, 'c', l.params, l.ret, (...a) => evalNode(l.body, [], a));
  for (const [name, h] of Object.entries(helpers)) add(name, 'u', h.params, h.ret, (...a) => evalNode(h.body, [], a));
  return out;
}
const SYM = new Set(['add', 'mul', 'max2', 'min2', 'eq', 'and']);
/** is the value of this type? an empty list is of every list type */
export const fits = (v, t) => (t === 'any' ? true : isList(t) ? isList(v) && v.every((x) => fits(x, t[0])) : typeOfValue(v) === t);

/** a node of a bank as plain JSON */
export const rawOf = (n) => (n.raw ??= n.leaf ?? (n.body ? ['f', n.count, rawOf(n.body)] : [n.op.kind, n.op.name, ...n.args.map(rawOf)]));
