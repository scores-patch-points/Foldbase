// Backward: "what would need to be so?" A void is values wanted on some rows, with a check. It is filled from a bank, or a
// piece is run backwards and leaves smaller voids. The 13 declared splits are the functions in SPLITS. States (whole
// programs with open holes) are tried by fewest bits: what is already written, plus a guess at what the open voids cost.
import { alike, keyOf, rowKey, toLevel } from './bank.mjs';
import { BAD, evalNode, isList, rawOf, typeKey } from './lang.mjs';

export const DEPTH = 4;
export const SPLITS = ['joined', 'each element', 'some left out', 'end to end', 'count or total', 'sum undone', 'number as text',
  'turned round', 'two cases', 'running value', 'order by key', 'field by field', 'carried value'];
export const NEW_SPLITS = ['running value', 'order by key', 'field by field', 'carried value'];

const P_BIT = 1 << 30;
export const usesOf = (node, inner = 0) => { // which names a raw node uses: bit i for v i, one bit for p
  switch (node[0]) {
    case 'p': return node.slice(2).reduce((u, a) => u | usesOf(a), P_BIT);
    case 'v': return node[1] < 30 ? 1 << node[1] : 0;
    case 'k': return 0;
    case 'f': { const u = usesOf(node[2]); return ((u & ~P_BIT) >> node[1]) | (u & P_BIT); }
    default: return node.slice(2).reduce((u, a) => (Array.isArray(a) ? u | usesOf(a) : u), 0);
  }
};
export const plug = (node, slot, body) => {
  if (!Array.isArray(node)) return node;
  if (node[0] === 'h') return node[1] === slot ? body : node;
  if (node[0] === 'k') return node;
  let same = true; const out = node.map((x) => { if (!Array.isArray(x)) return x; const y = plug(x, slot, body); if (y !== x) same = false; return y; });
  return same ? node : out;
};
const renumber = (node, map) => (!Array.isArray(node) || node[0] === 'k' ? node : node[0] === 'h' ? ['h', map.get(node[1])] : node.map((x) => (Array.isArray(x) ? renumber(x, map) : x)));

class Heap { // cheapest first; equal costs in the order they came
  a = []; n = 0;
  less(x, y) { return x.rank < y.rank || (x.rank === y.rank && x.n < y.n); }
  push(x) { x.n = this.n++; const a = this.a; let i = a.push(x) - 1; while (i) { const p = (i - 1) >> 1; if (!this.less(a[i], a[p])) break; [a[i], a[p]] = [a[p], a[i]]; i = p; } }
  pop() { const a = this.a, top = a[0], end = a.pop(); if (a.length) { a[0] = end; let i = 0; for (;;) { let m = i; for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && this.less(a[c], a[m])) m = c; if (m === i) break; [a[i], a[m]] = [a[m], a[i]]; i = m; } } return top; }
  get size() { return this.a.length; }
}

const cut = (v, a, b) => v.slice(a, b);
const int = Number.isInteger;

export class Backward {
  /** world: what grow.mjs made (contexts, purse, costs). check(raw, how): runs a whole program, notes it if it fits. */
  constructor(world, { check, valueBits, only = null, useBack = true, note }) {
    Object.assign(this, { world, check, useBack, note });
    this.valueBits = valueBits; this.on = new Set(only ?? SPLITS); this.nextVoid = 0; this.nextSlot = 1; this.known = new Map();
    this.open = new Map();
  }
  cost(ctx, name, ret) { return this.world.costOf(ctx, name, ret); }
  void(ctx, type, rows, want, why, extra = {}) {
    if (!rows.length) return { ctx, type, rows, want, why, check: 'equals', key: 'empty', at: 'empty', ...extra };
    const at = extra.at ?? keyOf(rows.map(rowKey)), check = extra.check ?? 'equals';
    const key = `${ctx.id}|${typeKey(type)}|${at}|${check}|${check === 'equals' ? keyOf(want) : keyOf(extra.groups)}`;
    let v = this.known.get(key);
    if (!v) ctx.asked = true;
    if (!v) this.known.set(key, v = { id: `v${++this.nextVoid}`, ctx, type, rows, want, why, check, at, key, ...extra, est: this.guess(want, check) });
    return v;
  }
  guess(want, check) { // a guess at the bits a filling will take: a share of the bits of the different values wanted
    if (check === 'orders') return toLevel(8);
    const seen = new Set(), some = [];
    for (const w of want) { const k = keyOf([w]); if (!seen.has(k)) { seen.add(k); some.push(w); if (some.length >= 24) break; } }
    if (some.length === 1) return toLevel(5);
    return toLevel(5 + Math.min(25, 0.25 * this.valueBits(some)));
  }
  valsAt(node, V) {
    const places = this.places(V);
    if (places) return places.map((i) => node.vals[i]);
    const raw = rawOf(node); return V.rows.map((r) => evalNode(raw, r.v, r.p));
  }
  places(V) { if (V.placed === undefined || V.placedBank !== V.ctx.bank) { V.placed = V.ctx.bank.places(V.rows); V.placedBank = V.ctx.bank; } return V.placed; }

  /** what the bank already holds that meets a void: nodes, cheapest first */
  meet(V, many = 6) {
    if (V.check === 'orders') return this.meetOrder(V, many);
    const bank = V.ctx.bank, at = this.places(V);
    if (at) {
      const hit = bank.index(V.type, at, V.at).get(keyOf(V.want)) ?? [], out = [];
      for (const n of hit) { if (at.every((i, k) => alike(n.vals[i], V.want[k]))) out.push(n); if (out.length >= many) break; }
      return out;
    }
    if (V.met && V.metAt === bank.kept) return V.met;
    const out = V.met ?? [], all = bank.list(V.type), end = Math.min(all.length, 1500);
    for (let j = V.scanned ?? 0; j < end && out.length < many && this.world.money.left() > 0; j++) {
      const raw = rawOf(all[j]); this.world.money.tried++;
      if (V.rows.every((r, k) => alike(evalNode(raw, r.v, r.p), V.want[k]))) out.push(all[j]);
      V.scanned = j + 1;
    }
    V.met = out; V.metAt = bank.kept; return out;
  }
  meetOrder(V, many) { // keys that put the rows of each group in the order wanted; equal keys keep their old places
    const bank = V.ctx.bank, at = this.places(V), out = [];
    if (!at) return out;
    for (const type of ['num', 'str']) for (const n of bank.list(type)) {
      if (!(n.uses & 1)) continue;
      const good = V.groups.every((g) => { for (let i = 0; i < g.length; i++) { const a = n.vals[at[g[i]]]; if (a === BAD) return false; if (i) { const b = n.vals[at[g[i - 1]]]; if (a < b || (a === b && V.orig[g[i]] < V.orig[g[i - 1]])) return false; } } return true; });
      if (good) { out.push(n); if (out.length >= many) return out.sort((a, b) => a.cost - b.cost); }
    }
    return out.sort((a, b) => a.cost - b.cost);
  }

  /** the programs of the bank that hold a list, as they stand on the rows of V; different values only */
  things(V, want, most, look = 600) {
    const out = [], seen = new Set();
    const types = [...V.ctx.bank.typeAt.values()].filter(want).sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
    const all = types.flatMap((t) => V.ctx.bank.list(t).slice(0, look)).filter((n) => n.uses).sort((a, b) => a.cost - b.cost);
    for (const n of all) {
      const vals = this.valsAt(n, V); if (vals.includes(BAD)) continue;
      const k = typeKey(n.type) + keyOf(vals); if (seen.has(k)) continue; seen.add(k);
      out.push({ n, vals, raw: rawOf(n) }); if (out.length >= most) break;
    }
    return out;
  }
  lists(V) { return (V.listsHere ??= this.things(V, isList, 40)); }
  same(V) { return this.things(V, (t) => typeKey(t) === typeKey(V.type), 80, 3000); }

  /** the void for the body of a function that goes over the elements of L. wantOf(k, i) -> value, or undefined if unknown */
  inner(V, L, outType, args, wantOf, why, extraV = () => []) {
    const kid = this.world.child(V.ctx, args), rows = [], want = [], seen = new Map(); let clash = false;
    L.forEach((xs, k) => xs.forEach((x, i) => {
      const w = wantOf(k, i); if (w === undefined) return;
      const row = { v: [...extraV(k, i, x), i, xs, ...V.rows[k].v], p: V.rows[k].p, ex: V.rows[k].ex }, key = rowKey(row);
      if (seen.has(key)) { if (!alike(want[seen.get(key)], w)) clash = true; return; }
      seen.set(key, rows.length); rows.push(row); want.push(w);
    }));
    return clash || !rows.length ? null : this.void(kid, outType, rows, want, why);
  }

  // ---- pieces run backwards. Each gives { subs: [voids], ...} or null. Used by the splits and by learned pieces. ----
  backJoin(V, sep, how) {
    const out = [];
    if (sep !== '') {
      if (!V.want.some((w) => w.includes(sep))) return out;
      const parts = V.want.map((w) => w.split(sep));
      if (V.want.includes('')) out.push(V.want.map((w, i) => (w === '' ? [] : parts[i])));
      out.push(parts);
    } else {
      if (V.want.some((w) => w.length > 1)) for (const n of [1, 2, 3]) if (V.want.every((w) => w.length % n === 0) && (n === 1 || V.want.some((w) => w.length > n))) out.push(V.want.map((w) => { const r = []; for (let i = 0; i < w.length; i += n) r.push(w.slice(i, i + n)); return r; }));
      // or cut evenly into as many parts as a list she has holds
      const seen = new Set(out.map((x) => keyOf(x)));
      for (const L of this.lists(V).slice(0, 12)) {
        if (!L.vals.every((v, k) => (v.length ? V.want[k].length % v.length === 0 : V.want[k] === ''))) continue;
        const cutUp = V.want.map((w, k) => { const m = L.vals[k].length, s = m ? w.length / m : 0; return Array.from({ length: m }, (_, i) => w.slice(i * s, (i + 1) * s)); });
        if (L.vals.every((v) => v.length < 2) || seen.has(keyOf(cutUp))) continue;
        seen.add(keyOf(cutUp)); out.push(cutUp);
      }
    }
    return out.map((parts) => this.void(V.ctx, ['str'], V.rows, parts, `joined with ${JSON.stringify(sep)} it gives what is wanted`));
  }
  backMap(V, L, xt) {
    if (!isList(V.type) || !L.every((v, k) => v.length === V.want[k].length) || !L.some((v) => v.length)) return null;
    return this.inner(V, L, V.type[0], [xt, 'num', [xt]], (k, i) => V.want[k][i], 'worked on each element it gives what is wanted', (k, i, x) => [x]);
  }
  backFilter(V, L, xt) { // an element that could be either kept or left out says nothing, and is not asked about
    if (!L.some((v, k) => v.length > V.want[k].length)) return null;
    const marks = [];
    for (let k = 0; k < L.length; k++) {
      const from = L[k], w = V.want[k], n = from.length, a = new Array(n).fill(false), b = new Array(n).fill(false);
      let j = 0; for (let i = 0; i < n; i++) if (j < w.length && alike(from[i], w[j])) { a[i] = true; j++; }
      if (j < w.length) return null;
      j = w.length - 1; for (let i = n - 1; i >= 0; i--) if (j >= 0 && alike(from[i], w[j])) { b[i] = true; j--; }
      marks.push(a.map((x, i) => (x === b[i] ? x : undefined)));
    }
    return this.inner(V, L, 'bool', [xt, 'num', [xt]], (k, i) => marks[k][i], 'true for the elements that stay', (k, i, x) => [x]);
  }
  backScan(V, L, xt, init) {
    if (!isList(V.type) || !L.every((v, k) => v.length === V.want[k].length) || !L.some((v) => v.length)) return null;
    const args = this.world.foldArgs('scan', V.type[0], xt);
    return args && this.inner(V, L, V.type[0], args, (k, i) => V.want[k][i], 'from the value carried so far and the next element it gives the next value', (k, i, x) => [i ? V.want[k][i - 1] : init(k), x]);
  }
  backFold(V, L, xt, init) { // only the steps the examples show: a list of one, or a list that goes one further than another's
    const args = this.world.foldArgs('fold', V.type, xt); if (!args) return null;
    const before = (k) => { // the answer one step earlier, if it is known
      const xs = L[k], n = xs.length;
      if (n === 1) return init(k);
      for (let j = 0; j < L.length; j++) if (L[j].length === n - 1 && L[j].every((x, i) => alike(x, xs[i])) && alike(V.rows[j].p.length > 1 ? V.rows[j].p.slice(1) : 0, V.rows[k].p.length > 1 ? V.rows[k].p.slice(1) : 0)) return V.want[j];
      return undefined;
    };
    if (L.some((v, k) => !v.length && !alike(init(k), V.want[k]))) return null;
    const accs = L.map((v, k) => (v.length ? before(k) : undefined));
    const sub = this.inner(V, L, V.type, args, (k, i) => (i === L[k].length - 1 && accs[k] !== undefined ? V.want[k] : undefined), 'from the value carried so far and the next element it gives the next value', (k, i, x) => [accs[k], x]);
    return sub && { ...sub, vague: true, key: `${sub.key}|vague`, id: sub.id };
  }
  backOrder(V, L, xt) {
    if (!L.some((v) => v.length > 1) || alikeAll(L, V.want)) return null;
    const kid = this.world.child(V.ctx, [xt]), rows = [], groups = [], orig = [];
    for (let k = 0; k < L.length; k++) {
      const from = L[k], w = V.want[k]; if (from.length !== w.length) return null;
      const left = from.map((x, i) => i), order = [];
      for (const y of w) { const j = left.findIndex((i) => alike(from[i], y)); if (j < 0) return null; order.push(left.splice(j, 1)[0]); }
      if (from.length > 1) { groups.push(order.map((_, i) => rows.length + i)); for (const i of order) { orig.push(i); rows.push({ v: [from[i], ...V.rows[k].v], p: V.rows[k].p, ex: V.rows[k].ex }); } }
    }
    return groups.length ? this.void(kid, 'num', rows, rows.map(() => null), 'a key that puts the elements in the order wanted', { check: 'orders', groups, orig }) : null;
  }
  /** a sum with one side known. side 0: she has the first number, the second is wanted */
  backSum(name, side, w, a) {
    switch (name) {
      case 'add': return w - a;
      case 'sub': return side === 0 ? a - w : w + a;
      case 'mul': return a !== 0 && (int(w / a) || !int(w)) ? w / a : null;
      case 'over': return side === 0 ? (w !== 0 ? a / w : null) : w * a;
      default: return null;
    }
  }
  backCat(V, A, side) {
    const rest = [];
    for (let k = 0; k < A.length; k++) {
      const a = A[k], w = V.want[k]; if (a.length > w.length) return null;
      const part = side ? cut(w, w.length - a.length) : cut(w, 0, a.length); if (!alike(part, a)) return null;
      rest.push(side ? cut(w, 0, w.length - a.length) : cut(w, a.length));
    }
    return this.void(V.ctx, V.type, V.rows, rest, side ? 'with what she has put after it, it gives what is wanted' : 'put after what she has, it gives what is wanted');
  }

  // ---- the 13 splits. Each pushes { frame: slots => node, cost, subs, how } ----
  splitsOf(V) {
    if (V.splits && V.splitsAt === V.ctx.bank.kept) return V.splits;
    const out = [], { ctx, type } = V, tk = typeKey(type);
    const add = (how, cost, subs, frame) => { if (subs.every(Boolean) && this.on.has(how)) out.push({ how, cost, subs, frame, rank: cost + subs.reduce((s, x) => s + x.est, 0) }); };
    const c = (name, ret = type) => this.cost(ctx, name, ret);
    const on = (how) => this.on.has(how);
    if (V.check === 'orders' || V.key === 'empty') return [];
    const fn3 = (h) => ['f', 3, h];

    if (tk === 'str' && on('joined')) for (const s of [...this.world.texts(ctx)]) for (const sub of this.backJoin(V, s.value)) add('joined', c('join') + s.cost, [sub], ([h]) => ['c', 'join', h, s.node]);
    const lists = this.lists(V);
    if (isList(type)) {
      for (const L of lists) {
        const xt = L.n.type[0];
        if (on('each element') && !(typeKey(L.n.type) === tk && alikeAll(L.vals, V.want))) add('each element', c('map') + L.n.cost, [this.backMap(V, L.vals, xt)], ([h]) => ['c', 'map', L.raw, fn3(h)]);
        if (typeKey(L.n.type) === tk) {
          if (on('some left out')) add('some left out', c('filter') + L.n.cost, [this.backFilter(V, L.vals, xt)], ([h]) => ['c', 'filter', L.raw, fn3(h)]);
          if (on('order by key') && this.world.has('sortBy')) add('order by key', c('sortBy') + L.n.cost, [this.backOrder(V, L.vals, xt)], ([h]) => ['c', 'sortBy', L.raw, ['f', 1, h]]);
        }
        if (on('running value') && this.world.has('scan') && L.n.cost <= toLevel(24)) for (const z of this.world.starts(ctx, type[0], V)) {
          const sub = this.backScan(V, L.vals, xt, z.at); if (sub) add('running value', c('scan') + L.n.cost + z.cost, [sub], ([h]) => this.world.frameFold('scan', L.raw, z.raw, h));
        }
      }
      if (on('field by field') && typeKey(type[0]) !== 'bool' && V.want.every((w) => w.length === 2) && V.want.length > 1) { // always two: a pair
        add('field by field', c('pair'), [0, 1].map((j) => this.void(ctx, type[0], V.rows, V.want.map((w) => w[j]), `it would stand at place ${j}`)), ([a, b]) => ['c', 'pair', a, b]);
      }
    }
    if (tk === 'obj' && on('field by field') && this.world.has('make')) { const s = this.world.record(this, V); if (s) add('field by field', s.cost, s.subs, s.frame); }
    if (tk === 'str' || isList(type)) {
      if (on('end to end')) {
        const near = []; // what she has that begins or ends every answer
        const consts = this.world.leavesOf(ctx, type).map((l) => ({ n: { cost: l.cost }, vals: V.rows.map(() => l.value), raw: l.node }));
        for (const A of [...consts, ...this.same(V)]) for (const side of [0, 1]) {
          if (A.vals.every((v) => !v.length)) continue;
          const sub = this.backCat(V, A.vals, side); if (sub) near.push([A, side, sub]);
        }
        near.sort((a, b) => a[0].n.cost + a[2].est - b[0].n.cost - b[2].est);
        for (const [A, side, sub] of near.slice(0, 12)) add('end to end', c('cat') + A.n.cost, [sub], ([h]) => ['c', 'cat', ...(side ? [h, A.raw] : [A.raw, h])]);
      }
      if (on('turned round') && V.how !== 'turned round' && V.want.some((w) => w.length > 1)) {
        const back = V.want.map((w) => (typeof w === 'string' ? [...w].reverse().join('') : [...w].reverse()));
        if (!alikeAll(back, V.want)) add('turned round', c('rev'), [this.void(ctx, type, V.rows, back, 'turned round it gives what is wanted')], ([h]) => ['c', 'rev', h]);
      }
    }
    if (tk === 'num') {
      if (on('sum undone')) {
        const have = [...this.world.leavesOf(ctx, 'num').map((l) => ({ n: { cost: l.cost }, vals: V.rows.map(() => l.value), raw: l.node })), ...this.same(V).slice(0, 40)];
        for (const A of have) for (const [name, side] of [['add', 0], ['sub', 0], ['sub', 1], ['mul', 0], ['over', 0], ['over', 1]]) {
          if (!this.world.has(name)) continue;
          if (A.vals.every((a) => a === 0) || ((name === 'mul' || (name === 'over' && side)) && A.vals.every((a) => a === 1))) continue;
          const rest = V.want.map((w, k) => this.backSum(name, side, w, A.vals[k])); if (rest.some((r) => r === null || !Number.isFinite(r))) continue;
          add('sum undone', c(name) + A.n.cost, [this.void(ctx, 'num', V.rows, rest, `${name} with what she has it gives what is wanted`)], ([h]) => ['c', name, ...(side ? [h, A.raw] : [A.raw, h])]);
        }
      }
      if (on('number as text') && V.want.every((w) => int(w) && w >= 0)) add('number as text', c('toNum'), [this.void(ctx, 'str', V.rows, V.want.map(String), 'read as a number it gives what is wanted')], ([h]) => ['c', 'toNum', h]);
    }
    if (tk === 'str' && on('number as text') && V.want.every((w) => w !== '' && String(Number(w)) === w)) add('number as text', c('toStr'), [this.void(ctx, 'num', V.rows, V.want.map(Number), 'written as a text it gives what is wanted')], ([h]) => ['c', 'toStr', h]);
    if (on('two cases') && V.rows.length > 1 && !V.half) {
      const masks = new Map();
      for (const l of this.world.leavesOf(ctx, type)) this.#mask(masks, { cost: l.cost, leafValue: l.value }, V.rows.map(() => l.value), l.node, V);
      const at = this.places(V), all = ctx.bank.list(type).slice(0, 4000);
      for (const n of all) this.#mask(masks, n, at ? at.map((i) => n.vals[i]) : this.valsAt(n, V), null, V);
      const best = [...masks.values()].sort((a, b) => a.cost - 2 * a.hits - (b.cost - 2 * b.hits)).slice(0, 10);
      for (const A of best) {
        const rest = V.rows.map((_, k) => k).filter((k) => !A.mask[k]);
        const B = this.void(ctx, type, rest.map((k) => V.rows[k]), rest.map((k) => V.want[k]), 'the cases that are left', { half: true });
        const test = this.void(ctx, 'bool', V.rows, A.mask, 'it tells the two cases apart');
        add('two cases', c('ite') + A.cost, [B, test], ([b, t]) => ['c', 'ite', t, A.raw ?? rawOf(A.node), b]);
      }
    }
    if (on('carried value') && this.world.has('fold') && !isBool(tk)) for (const L of lists.slice(0, 16)) for (const z of this.world.starts(ctx, type, V)) {
      const sub = this.backFold(V, L.vals, L.n.type[0], z.at); if (sub) add('carried value', c('fold') + L.n.cost + z.cost, [sub], ([h]) => this.world.frameFold('fold', L.raw, z.raw, h));
    }
    if (this.useBack) for (const s of this.world.learnedBack(this, V)) out.push({ ...s, rank: s.cost + s.subs.reduce((t, x) => t + x.est, 0) });
    out.sort((a, b) => a.rank - b.rank);
    V.splits = out; V.splitsAt = ctx.bank.kept;
    return out;
  }
  #mask(masks, node, vals, raw, V) {
    let hits = 0; const mask = vals.map((v, k) => { const h = v !== BAD && alike(v, V.want[k]); if (h) hits++; return h; });
    if (!hits || hits === vals.length) return;
    const k = keyOf(mask), had = masks.get(k); if (!had || node.cost < had.cost) masks.set(k, { mask, hits, cost: node.cost, node, raw });
  }
  /** counts and totals: the function inside is not known, so it is tried from the bank of bodies over a few lists */
  counts(V, most) {
    const found = [];
    if (typeKey(V.type) !== 'num' || !this.on.has('count or total')) return found;
    const c = (name, ret) => this.cost(V.ctx, name, ret);
    for (const L of this.lists(V).slice(0, 8)) {
      const xt = L.n.type[0], kid = this.world.child(V.ctx, [xt, 'num', [xt]]);
      if (!L.vals.some((v) => v.length)) continue;
      const rows = [], spans = [];
      L.vals.forEach((xs, k) => { spans.push([rows.length, rows.length + xs.length]); xs.forEach((x, i) => rows.push({ v: [x, i, xs, ...V.rows[k].v], p: V.rows[k].p, ex: V.rows[k].ex })); });
      const at = kid.bank.places(rows); if (!at) continue;
      for (const [bt, kinds] of [['bool', xt === 'num' ? ['count', 'total'] : ['count']], ['num', ['sum']]]) for (const n of kid.bank.list(bt).slice(0, most)) {
        if (!(n.uses & 7)) continue;
        for (const kind of kinds) {
          if (this.world.money.left() <= 0) return found;
          this.world.money.tried++;
          let good = true;
          for (let k = 0; k < spans.length && good; k++) { let t = 0; for (let q = spans[k][0]; q < spans[k][1]; q++) { const v = n.vals[at[q]]; if (v === BAD) { good = false; break; } t += kind === 'count' ? (v ? 1 : 0) : kind === 'total' ? (v ? rows[q].v[0] : 0) : v; } if (good && t !== V.want[k]) good = false; }
          if (!good) continue;
          const f = ['f', 3, rawOf(n)];
          found.push(kind === 'sum' ? { raw: ['c', 'sum', ['c', 'map', L.raw, f]], cost: c('sum', 'num') + c('map', ['num']) + L.n.cost + n.cost }
            : { raw: ['c', kind === 'count' ? 'len' : 'sum', ['c', 'filter', L.raw, f]], cost: c(kind === 'count' ? 'len' : 'sum', 'num') + c('filter', L.n.type) + L.n.cost + n.cost });
        }
      }
    }
    return found.sort((a, b) => a.cost - b.cost).slice(0, 6);
  }

  /** one round over the voids with the banks as they stand. Ends when nothing is left to split, or after `most` states. */
  round(top, { most, bar, many, spend }) {
    const heap = new Heap(), done = new Map(), { money } = this.world, stop = money.tried + spend;
    const push = (s) => { s.rank = s.cost + s.open.reduce((t, o) => t + o.V.est, 0); if (s.rank - s.open.reduce((t, o) => t + o.V.est / 2, 0) < bar()) heap.push(s); };
    push({ cost: 0, raw: ['h', 0], open: [{ slot: 0, V: top, depth: 0 }], how: [] });
    let states = 0;
    while (heap.size && states < most && money.left() > 0 && money.tried < stop) {
      const s = heap.pop(); states++;
      const o = s.open[0], V = o.V;
      if (s.open.length === 1) { const had = done.get(V.key); if (had !== undefined && had <= s.cost) continue; done.set(V.key, s.cost); }
      this.note.def(V);
      if (!this.open.has(V.id) || this.open.get(V.id).cost > s.cost) this.open.set(V.id, { V, s, slot: o.slot, cost: s.cost + V.est });
      const put = (raw, cost, how) => { // fill this void with a thing that meets it
        const next = plug(s.raw, o.slot, raw), open = s.open.slice(1), c = s.cost + cost;
        if (c >= bar()) return;
        this.note.ins(V, raw, how);
        if (!open.length) this.check(next, [...s.how, how], V); else push({ cost: c, raw: next, open, how: [...s.how, how] });
      };
      const single = s.open.length === 1;
      if (V.key === 'empty') { continue; }
      const hits = this.meet(V, V.vague ? 400 : single ? many : 2);
      for (const n of hits) put(rawOf(n), n.cost, 'has it');
      if (o.depth >= DEPTH) continue;
      V.counted ??= new Map();
      const kept = V.ctx.bank.kept; if (V.counted.get('at') !== kept) { V.counted.set('at', kept); V.counted.set('got', V.vague ? [] : this.counts(V, many * 250)); }
      for (const f of V.counted.get('got')) put(f.raw, f.cost, 'count or total');
      if (V.vague) continue;
      const seen = this.splitsOf(V); if (seen.length) this.note.seg(V, seen);
      for (const sp of seen) {
        const slots = sp.subs.map(() => this.nextSlot++);
        let raw = plug(s.raw, o.slot, sp.frame(slots.map((n) => ['h', n]))), cost = s.cost + sp.cost;
        const open = sp.subs.map((sub, j) => ({ slot: slots[j], V: sub, depth: o.depth + 1 }));
        // a void with nothing in the bank comes first; it is the one that decides
        if (open.length > 1) open.sort((a, b) => (this.meet(a.V, 1).length ? 1 : 0) - (this.meet(b.V, 1).length ? 1 : 0));
        push({ cost, raw, open: [...open, ...s.open.slice(1)], how: [...s.how, sp.how] });
      }
    }
    return { states, left: heap.size };
  }
  /** the voids still open, cheapest first, each with its whole program */
  lacking(program, most = 12) {
    return [...this.open.values()].filter(({ V }) => !V.filled).sort((a, b) => a.cost - b.cost || (a.V.id < b.V.id ? -1 : 1)).slice(0, most).map(({ V, s, slot }) => {
      const map = new Map([[slot, 0]]); s.open.forEach((o) => { if (!map.has(o.slot)) map.set(o.slot, map.size); });
      return { id: V.id, type: V.type, envs: V.rows.map((r) => ({ p: r.p, v: r.v })), want: V.want, check: V.check, why: V.why, frame: { ...program, body: renumber(s.raw, map) } };
    });
  }
}
const isBool = (t) => t === 'bool';
const alikeAll = (a, b) => a.length === b.length && a.every((x, i) => alike(x, b[i]));
export { alikeAll };
