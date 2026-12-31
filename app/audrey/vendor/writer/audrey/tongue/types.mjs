// Types: what may stand where. A type is 'num' 'str' 'bool' 'obj' 'any', a list [type], a function {fn:[types],ret},
// or an open type '$a' that takes the shape of what it meets. 'any' (a field of a record) fits everywhere; whether it was
// right is found out when the program runs.
import { PIECES } from './pieces.mjs';

const open = (t) => typeof t === 'string' && t[0] === '$';
const isFn = (t) => t !== null && typeof t === 'object' && !Array.isArray(t);
export const nameOf = (t) => (Array.isArray(t) ? `${nameOf(t[0])}[]` : isFn(t) ? `(${t.fn.map(nameOf).join(',')})=>${nameOf(t.ret)}` : t);
/** the exam's way of writing a type, 'num[][]', as ours, [['num']] */
export const typeFrom = (t) => (typeof t === 'string' && t.endsWith('[]') ? [typeFrom(t.slice(0, -2))] : t);

const chase = (t, s) => { let last = null; while (open(t) && s[t] !== undefined) { last = t; t = s[t]; } return [t, last]; };
export const resolve = (t, s) => { t = chase(t, s)[0]; return Array.isArray(t) ? [resolve(t[0], s)] : isFn(t) ? { fn: t.fn.map((x) => resolve(x, s)), ret: resolve(t.ret, s) } : t; };
const occurs = (v, t, s) => { t = chase(t, s)[0]; return t === v || (Array.isArray(t) ? occurs(v, t[0], s) : isFn(t) && (t.fn.some((x) => occurs(v, x, s)) || occurs(v, t.ret, s))); };
/** Make two types one. -> what the open types stand for now, or null. Never changes `s`. */
export function unify(a, b, s = {}) {
  const [x, xv] = chase(a, s), [y, yv] = chase(b, s);
  if (x === y) return s;
  if (open(x)) return occurs(x, y, s) ? null : { ...s, [x]: y };
  if (open(y)) return occurs(y, x, s) ? null : { ...s, [y]: x };
  if (x === 'any') return xv ? { ...s, [xv]: y } : s; // the plainer of the two is kept
  if (y === 'any') return yv ? { ...s, [yv]: x } : s;
  if (Array.isArray(x) && Array.isArray(y)) return unify(x[0], y[0], s);
  if (isFn(x) && isFn(y) && x.fn.length === y.fn.length) {
    for (let i = 0; i < x.fn.length && s; i++) s = unify(x.fn[i], y.fn[i], s);
    return s && unify(x.ret, y.ret, s);
  }
  return null;
}
export const fits = (have, want) => unify(have, want) !== null;

const START_BY = new Map(PIECES.map((p) => [p.name, p]));
const known = new WeakMap();
/** every piece by name, starting and learned: { name, sigs, fn? , body? } */
export function piecesOf(lib) {
  if (!lib?.learned?.length) return START_BY;
  const had = known.get(lib);
  if (had && had.n === lib.learned.length) return had.all;
  const all = new Map(START_BY);
  for (const p of lib.learned) all.set(p.name, { ...p, sigs: [{ params: p.params, ret: p.ret }] });
  known.set(lib, { n: lib.learned.length, all });
  return all;
}
const rename = (t, k) => (open(t) ? `${t}.${k}` : Array.isArray(t) ? [rename(t[0], k)] : isFn(t) ? { fn: t.fn.map((x) => rename(x, k)), ret: rename(t.ret, k) } : t);
const fresh = (sig, k) => ({ params: sig.params.map((t) => rename(t, k)), ret: rename(sig.ret, k) });
/** open types given plain names in the order met, so that the same signature is always written the same way */
export function tidy(types) {
  const names = new Map(), go = (t) => (open(t) ? (names.has(t) || names.set(t, `$${String.fromCharCode(97 + names.size)}`), names.get(t)) : Array.isArray(t) ? [go(t[0])] : isFn(t) ? { fn: t.fn.map(go), ret: go(t.ret) } : t);
  return types.map(go);
}
/** Which forms of which pieces can give this type? -> [{ name, params, ret }], open types filled in as far as known. */
export function formsFor(type, lib) {
  const out = [];
  for (const [name, p] of piecesOf(lib)) for (const sig of p.sigs) {
    const g = fresh(sig, 0), s = unify(g.ret, type);
    if (s) { const [ret, ...params] = tidy([g.ret, ...g.params].map((t) => resolve(t, s))); out.push({ name, params, ret }); }
  }
  return out;
}

const MOST = 32; // readings of one part kept, when holes leave its type open
/** Read a tree. cx: { params, vars, lib, helpers, holes }. -> [{ tree, holes }] : every way it can be typed, first the
 *  one that takes the pieces' forms in their order. tree = { node, type, vars, kids }. */
export function readings(node, { params = null, vars = [], lib = null, helpers = {}, holes = null, want = null } = {}) {
  const pieces = piecesOf(lib); let k = 0;
  const slotOf = (kind, i) => (kind === 'p' ? params : holes)?.[i];
  const args = (nodes, wants, vs, s) => { // one after another; wants may be null
    let ways = [{ s, kids: [] }];
    nodes.forEach((n, i) => { ways = ways.flatMap((w) => go(n, vs, w.s, wants?.[i]).map((r) => ({ s: r.s, kids: [...w.kids, r.tree] }))).slice(0, MOST); });
    return ways;
  };
  const wanted = (rs, want) => (want === undefined || want === null ? rs : rs.flatMap((r) => { const s = unify(r.tree.type, want, r.s); return s ? [{ ...r, s }] : []; }));
  const leaf = (n, type, vs, s, kids = []) => [{ s, tree: { node: n, type, vars: vs, kids } }];
  function go(n, vs, s, want) {
    const [op, x] = n;
    if (op === 'v') return vs[x] === undefined ? [] : wanted(leaf(n, vs[x], vs, s), want);
    if (op === 'k') return wanted(leaf(n, x, vs, s), want);
    if (op === 'p' || op === 'h') { // a hole, or an argument whose type is not given, is open
      const given = slotOf(op, x), type = given ?? `$${op}${x}`;
      if (op === 'p' && params && given === undefined) return [];
      const xs = n.slice(2);
      if (!xs.length) return wanted(leaf(n, type, vs, s), want);
      const ret = isFn(given) ? given.ret : `$${op}${x}.ret`;
      return wanted(args(xs, isFn(given) ? given.fn : null, vs, s).flatMap((w) => { const t = unify(type, { fn: w.kids.map((c) => c.type), ret }, w.s); return t ? leaf(n, ret, vs, t, w.kids) : []; }), want);
    }
    if (op === 'f') {
      const fn = want && chase(want, s)[0];
      if (!isFn(fn) || fn.fn.length !== x) return [];
      return go(n[2], [...fn.fn, ...vs], s, fn.ret).map((r) => ({ s: r.s, tree: { node: n, type: fn, vars: vs, kids: [r.tree] } }));
    }
    if (op === 'u') {
      const h = helpers[x], xs = n.slice(2);
      if (!h || h.params.length !== xs.length) return [];
      return wanted(args(xs, h.params, vs, s).flatMap((w) => leaf(n, h.ret, vs, w.s, w.kids)), want);
    }
    if (op !== 'c' || !pieces.has(x)) return [];
    const { sigs } = pieces.get(x), xs = n.slice(2), isF = sigs[0].params.map(isFn);
    if (isF.length !== xs.length) return [];
    // what is not a function is read first: it says what the functions will be handed
    const firsts = args(xs.filter((_, i) => !isF[i]), null, vs, s), out = [];
    for (const w of firsts) {
      const here = [];
      for (const sig of sigs) {
        const g = fresh(sig, ++k), plain = g.params.filter((_, i) => !isF[i]);
        let t = w.s;
        for (let i = 0; i < plain.length && t; i++) t = unify(plain[i], w.kids[i].type, t);
        if (!t) continue;
        for (const r of args(xs.filter((_, i) => isF[i]), g.params.filter((_, i) => isF[i]), vs, t)) {
          let a = 0, b = 0;
          here.push(...leaf(n, g.ret, vs, r.s, isF.map((q) => (q ? r.kids[b++] : w.kids[a++]))));
        }
      }
      // handed an 'any', a piece with several forms may give any of what they give
      const vague = here.length > 1 && w.kids.some((c) => resolve(c.type, w.s) === 'any') && new Set(here.map((r) => JSON.stringify(resolve(r.tree.type, r.s)))).size > 1;
      out.push(...(vague ? [{ s: here[0].s, tree: { ...here[0].tree, type: 'any' } }] : here));
    }
    return wanted(out.slice(0, MOST), want);
  }
  const close = (t, s) => ({ node: t.node, type: resolve(t.type, s), vars: t.vars.map((v) => resolve(v, s)), kids: t.kids.map((c) => close(c, s)) });
  return go(node, vars, {}, want ?? undefined).map(({ tree, s }) => ({ tree: close(tree, s), hole: (i) => resolve(slotOf('h', i) ?? `$h${i}`, s), param: (i) => resolve(slotOf('p', i) ?? `$p${i}`, s) }));
}
