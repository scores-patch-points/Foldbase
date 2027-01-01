// solve: programs that do what the shown examples show. Half the budget builds a bank of programs from the pieces up,
// cheapest first; the other half asks backward "what would need to be so?" and fills the voids that answer leaves.
// Budgets are counts of programs put together and run, inner searches included. No clock, no hidden chance.
import { bits, dice, expand, fresh, kindOf, pricer, typeFrom, typeOfValues, valueBits } from '../tongue/tongue.mjs';
import { alike, Bank, keyOf, purse, Q, rowKey, toLevel } from './bank.mjs';
import { BAD, CONSTS, evalNode, formsOf, isList, rawOf, typeKey, within, worldOf } from './lang.mjs';
import { learnedBack } from './learned.mjs';
import { Backward, usesOf } from './voids.mjs';

export const SEEDS = 3000, FITS = 20, ACTS = 3000;
const P_BIT = 1 << 30, NONE = [];

class World {
  constructor({ fn, params, ret, want, lib, counts, signs, helpers, money, pieces }) {
    Object.assign(this, { fn, params, ret, want, lib, counts, helpers, money });
    this.types = worldOf([...params, ret, ...Object.values(helpers).flatMap((h) => [...h.params, h.ret].map(typeFrom)), ...(signs.length && lib.learned.length ? [] : [])]);
    const helped = Object.fromEntries(Object.entries(helpers).map(([n, h]) => [n, { params: h.params.map(typeFrom), ret: typeFrom(h.ret), body: h.body }]));
    this.forms = formsOf({ world: this.types, lib: lib.learned, helpers: helped, pieces });
    this.pieces = pieces; this.consts = [...CONSTS, ...signs]; this.contexts = []; this.helpsWith = Object.values(helped).map((h) => h.ret);
  }
  has(name) { return !this.pieces || this.pieces.has(name); }
  context(scope, rows, { higher, maxKept, own, parent = null }) {
    const price = pricer(this.lib, this.counts, { names: [...scope.v, ...scope.p], helpers: this.helpsWith });
    const ctx = { id: this.contexts.length, scope, rows, price, parent, kids: new Map(), costs: new Map() };
    ctx.leaves = [
      ...scope.v.map((t, i) => ({ type: t, node: ['v', i], cost: toLevel(price(['v', i], t)), uses: 1 << i })),
      ...scope.p.map((t, i) => ({ type: t, node: ['p', i], cost: toLevel(price(['p', i], t)), uses: P_BIT })),
      ...this.consts.map((k) => ({ type: k[1], node: k, cost: toLevel(price(k, k[1])), uses: 0, value: k[2] })),
    ].filter((l) => !l.type.fn);
    ctx.ops = (h) => this.forms.filter((f) => h || !f.higher).map((f) => ({ ...f, cost: toLevel(price([f.kind, f.name], f.ret)) })).filter((f) => Number.isFinite(f.cost));
    ctx.bank = new Bank({ scope, rows, ops: ctx.ops(higher), leaves: ctx.leaves, purse: this.money, maxKept, own, bodies: higher ? (t, cost) => this.bodies(ctx, t, cost) : null });
    ctx.lister = ctx.bank;
    this.contexts.push(ctx);
    return ctx;
  }
  costOf(ctx, name, ret) { const id = `${name}|${typeKey(ret)}`; let c = ctx.costs.get(id); if (c === undefined) { c = toLevel(ctx.price(['c', name], ret)); ctx.costs.set(id, c); } return c; }
  /** the scope inside a function handed arguments of these types, standing in ctx */
  child(ctx, args) {
    const id = args.map(typeKey).join();
    let kid = ctx.kids.get(id);
    if (!kid) {
      kid = this.context({ v: [...args, ...ctx.scope.v], p: ctx.scope.p }, this.rowsFor(ctx, args), { higher: false, maxKept: 60_000, own: 1, parent: ctx });
      kid.args = args; ctx.kids.set(id, kid);
    }
    return kid;
  }
  bodies(ctx, t, cost) {
    const kid = this.child(ctx, t.fn), n = t.fn.length;
    kid.bank.run(this.kidCap, cost);
    kid.lent ??= new Map();
    const id = `${typeKey(t.ret)}|${cost}`; let out = kid.lent.get(id);
    if (out && out.level === kid.bank.level) return out;
    out = (kid.bank.at.get(typeKey(t.ret))?.[cost] ?? NONE).filter((b) => b.uses & ((1 << n) - 1)).map((b) => {
      const raw = rawOf(b);
      return { body: b, count: n, cost, uses: ((b.uses & ~P_BIT) >> n) | (b.uses & P_BIT), call: (v, p) => (...a) => { const s = a.length > n ? a.slice(0, n) : a; for (const x of s) if (x === BAD) return BAD; return evalNode(raw, v.length ? [...s, ...v] : s, p); } };
    });
    out.level = kid.bank.level; kid.lent.set(id, out);
    return out;
  }
  /** rows to work functions on: the elements of the cheapest lists she has, and what a loop may carry */
  rowsFor(ctx, args) {
    const shown = [], extra = [], had = new Set(), CAP = 140;
    const put = (vals, r) => { const row = { v: [...vals, ...r.v], p: r.p, ex: r.ex }, k = rowKey(row), to = r.ex < 0 ? extra : shown; if (to.length >= (r.ex < 0 ? 40 : CAP) || had.has(k)) return; had.add(k); to.push(row); };
    const of = (t, most) => ctx.lister.list(t).filter((n) => n.uses).slice(0, most);
    const [a, b, c] = args.map(typeKey), whole = args.length === 3 && b === 'num' && c === `[${a}]`, carry = args.length === 3 && !whole && c === 'num';
    if (whole) for (const L of of([args[0]], 24)) ctx.lister.rows.forEach((r, k) => { const xs = L.vals[k]; if (xs !== BAD) xs.slice(0, 24).forEach((x, i) => put([x, i, xs], r)); });
    else if (carry) {
      const zero = this.consts.filter((k) => k[1] === a).map((k) => k[2]).slice(0, 3); if (isList(args[0])) zero.unshift([]);
      const top = ctx.id === 0 || !ctx.parent;
      for (const L of of([args[1]], 6)) ctx.lister.rows.forEach((r, k) => {
        const xs = L.vals[k]; if (xs === BAD) return;
        const w = top && r.ex >= 0 ? this.want[r.ex] : null, scan = isList(w) && w.length === xs.length && typeKey(this.ret) === `[${a}]`;
        xs.slice(0, 16).forEach((x, i) => { if (scan) for (const s of i ? [w[i - 1]] : zero) put([s, x, i], r); for (const s of zero.slice(0, i ? 1 : 3)) put([s, x, i], r); if (a === b && i) put([xs[i - 1], x, i], r); if (a === `[${b}]`) put([xs.slice(0, i), x, i], r); });
      });
    } else {
      const pools = args.map((t) => [...of([t], 8).flatMap((L) => ctx.lister.rows.flatMap((r, k) => (L.vals[k] === BAD ? [] : L.vals[k].slice(0, 8).map((x) => [x, r])))), ...of(t, 24).flatMap((n) => ctx.lister.rows.flatMap((r, k) => (n.vals[k] === BAD ? [] : [[n.vals[k], r]])))]);
      const most = Math.max(0, ...pools.map((x) => x.length));
      if (pools.every((x) => x.length)) for (let i = 0; i < most; i++) { const [, r] = pools[0][i % pools[0].length]; put(pools.map((x, j) => x[(i * (2 * j + 1)) % x.length][0]), r); }
    }
    return [...shown, ...extra];
  }
  leavesOf(ctx, type) { const k = typeKey(type); return ctx.leaves.filter((l) => l.value !== undefined && typeKey(l.type) === k); }
  texts(ctx) { return this.leavesOf(ctx, 'str'); }
  foldArgs(name, acc, xt) { return [acc, xt, 'num']; }
  frameFold(name, L, z, h) { return ['c', name, L, z, ['f', 3, h]]; }
  /** what a loop may start from */
  starts(ctx, type, V) {
    const k = typeKey(type), out = this.leavesOf(ctx, type).slice(0, 4).map((l) => ({ raw: l.node, cost: l.cost, at: () => l.value }));
    if (isList(type)) for (const n of ctx.bank.list(type).slice(0, 400)) if (n.uses && n.vals.every((v) => isList(v) && !v.length)) { out.push({ raw: rawOf(n), cost: n.cost, at: () => NONE }); break; }
    if (k !== 'str' && !V.ctx.parent) for (const n of ctx.bank.list(type).filter((x) => x.uses).slice(0, 2)) { const at = V.ctx.bank.places(V.rows); if (at) { const vals = at.map((i) => n.vals[i]); if (!vals.includes(BAD)) out.push({ raw: rawOf(n), cost: n.cost, at: (i) => vals[i] }); } }
    return out;
  }
  /** a record, field by field: every answer has the same names, and she has each name as a sign */
  record(back, V) {
    const names = Object.keys(V.want[0] ?? {}); if (!names.length || names.length > 6 || !V.want.every((w) => Object.keys(w).length === names.length && names.every((n) => n in w))) return null;
    const keys = names.map((n) => this.texts(V.ctx).find((l) => l.value === n)); if (!keys.every(Boolean)) return null;
    const subs = names.map((n) => { const w = V.want.map((x) => x[n]), t = typeOfValues(w); return JSON.stringify(t).includes('any') ? null : back.void(V.ctx, t, V.rows, w, `it would be the field ${n}`); });
    const make = this.costOf(V.ctx, 'make', 'obj'), cat = this.costOf(V.ctx, 'cat', 'obj');
    return { subs, cost: names.length * make + (names.length - 1) * cat + keys.reduce((s, k) => s + k.cost, 0), frame: (hs) => hs.map((h, i) => ['c', 'make', keys[i].node, h]).reduce((a, b) => ['c', 'cat', a, b]) };
  }
  learnedBack(back, V) { return learnedBack(this, back, V); }
}

/** The acts, in the log's terms: a void is a DEF with its check, a split SEG, a filling INS, a verdict EVA, NUL not reached. */
function notes() {
  const acts = [], at = new Map(), plain = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'symbol' ? 'BAD' : x)) ?? 'null');
  const room = () => acts.length < ACTS;
  return {
    acts,
    def(V) { if (at.has(V.id) || !room()) return; at.set(V.id, acts.length); acts.push({ op: 'DEF', body: { void: V.id, type: V.type, want: plain(V.want.slice(0, 6)), of: V.want.length, why: V.why, check: V.check }, depth: 'Figure' }); },
    seg(V, splits) { if (V.told || !room()) return; V.told = true; acts.push({ op: 'SEG', body: { void: V.id, ways: splits.length, first: splits.slice(0, 5).map((s) => ({ how: s.how, voids: s.subs.map((x) => x.id) })) }, depth: 'Pattern', of: at.get(V.id) }); },
    ins(V, raw, how) { V.filled = true; if (V.told2 > 2 || !room()) return; V.told2 = (V.told2 ?? 0) + 1; acts.push({ op: 'INS', body: { void: V.id, filledBy: raw, how }, depth: 'Figure', of: at.get(V.id) }); },
    eva(body, V) { if (room()) acts.push({ op: 'EVA', body, depth: 'Figure', of: V ? at.get(V.id) : 0 }); },
    nul(v) { if (room()) acts.push({ op: 'NUL', body: { void: v.id, verdict: 'not reached' }, depth: 'Figure', of: at.get(v.id) }); },
  };
}

/** fn: { name, params: [[name, type]], ret, visible: [{ args, want }] } -> { fits, shuffleBits, tried, voids, acts } */
export function solve(fn, { lib = { learned: [] }, counts = null, signs = [], helpers = {}, refused = [], budget = 500_000, seed = 7, useBack = true, splits = null, pieces = null } = {}) {
  const was = within({ lib: new Map((lib.learned ?? []).map((l) => [l.name, l])), helpers });
  try { return search(fn, { lib, counts: counts && Object.keys(counts).length ? counts : null, signs, helpers, refused, budget, seed, useBack, splits, pieces }); } finally { within(was); }
}

function search(fn, { lib, counts, signs, helpers, refused, budget, seed, useBack, splits, pieces }) {
  const args = fn.visible.map((c) => c.args), want = fn.visible.map((c) => c.want), money = purse(Math.floor(budget / 2));
  const vague = (t) => JSON.stringify(t).includes('any');
  const params = fn.params.map((p, i) => { const t = typeFrom(isList(p) ? p[1] : p); if (!vague(t)) return t; const u = typeOfValues(args.map((a) => a[i])); return vague(u) ? 'obj' : u; });
  let ret = typeFrom(fn.ret); if (vague(ret)) { const u = typeOfValues(want); if (!vague(u)) ret = u; }
  const program = (body) => ({ params: fn.params.map((p) => typeFrom(isList(p) ? p[1] : p)), ret: typeFrom(fn.ret), body });
  const note = notes(), none = { fits: [], shuffleBits: null, tried: 0, voids: [], acts: note.acts };
  if (!fn.visible.length) return none;
  const more = { helpers: Object.fromEntries(Object.entries(helpers).map(([n, h]) => [n, h])) };
  const world = new World({ fn, params, ret, want, lib, counts, signs, helpers, money, pieces });
  const rows = [...args.map((p, ex) => ({ v: NONE, p, ex })), ...fresh({ ...fn, params: fn.params }, seed).map((p) => ({ v: NONE, p, ex: -1 }))];
  const shown = args.map((_, i) => i), scope = { v: [], p: params };
  world.kidCap = Math.floor(budget * 0.07);
  const top = world.context(scope, rows, { higher: true, maxKept: 170_000, own: 0 });
  // first a small bank without functions: its lists say what functions will be worked on
  top.lister = new Bank({ scope, rows, ops: top.ops(false), leaves: top.leaves, purse: money, maxKept: 3000, own: 0 }).run(Math.min(SEEDS, budget * 0.02));

  // ---- fits ----
  const doing = (raw) => rows.map((r) => evalNode(raw, r.v, r.p)), no = new Set(refused.map((b) => keyOf(doing(b.body ?? b)))), fits = new Map(); let bar = Infinity;
  const take = (raw, how, does) => {
    const k = keyOf(does); if (no.has(k)) return false;
    const len = bits(program(raw), lib, counts, more), had = fits.get(k);
    if (!Number.isFinite(len) || (had && had.bits <= len)) return false;
    fits.set(k, { program: program(raw), bits: len, how });
    const lens = [...fits.values()].map((f) => f.bits).sort((a, b) => a - b);
    bar = Math.min(lens[FITS - 1] ?? Infinity, lens[0] + 10) * Q;
    return true;
  };
  const check = (raw, how, V) => {
    if (money.left() <= 0) return;
    money.tried++;
    for (let k = 0; k < args.length; k++) if (!alike(evalNode(raw, NONE, args[k]), want[k])) { note.eva({ program: raw, verdict: `wrong on example ${k + 1}` }, V); return; }
    if (take(raw, how.join(', then '), doing(raw))) note.eva({ program: raw, verdict: 'fits every example shown' }, V);
  };

  // ---- the bank ----
  const back = new Backward(world, { check, valueBits, only: splits, useBack: useBack && lib.learned.length > 0, note });
  const whole = back.void(top, ret, rows.slice(0, args.length), want, 'the shown examples');
  note.def(whole);
  const reap = () => { for (const n of top.bank.index(ret, shown, 'shown').get(keyOf(want)) ?? []) if (shown.every((i) => alike(n.vals[i], want[i])) && take(rawOf(n), 'bank', n.vals)) note.eva({ program: rawOf(n), verdict: 'fits every example shown' }, whole); };
  top.bank.run(Infinity); reap();

  // ---- backward, in rounds: the banks inside functions grow, and the voids are asked again ----
  money.limit = budget;
  for (let r = 0; r < 8 && money.left() > 0; r++) {
    const asked = world.contexts.filter((c) => c.parent && c.asked && !c.bank.full);
    const share = Math.floor(money.left() * (r < 7 ? 0.35 : 1) / Math.max(1, asked.length));
    if (r) { for (const c of asked) c.bank.run(c.bank.tried + share); if (!asked.length) { if (top.bank.full) break; top.bank.run(top.bank.tried + Math.floor(money.left() / 2)); reap(); } }
    back.round(whole, { most: 1500 * (r + 1), bar: () => bar, many: 2 + 2 * r, spend: Math.floor(money.left() * (r < 7 ? 0.5 : 1)) });
  }
  // ---- the same answers, shuffled: how cheap is a program that means nothing? Only looked up. ----
  const rnd = dice(seed), real = keyOf(want), tried = new Set([real]); let shuffleBits = null;
  for (let t = 0; t < 24; t++) {
    const w = [...want]; for (let i = w.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [w[i], w[j]] = [w[j], w[i]]; }
    const k = keyOf(w); if (tried.has(k)) continue; tried.add(k);
    const n = top.bank.index(ret, shown, 'shown').get(k)?.[0];
    if (n && shown.every((i) => alike(n.vals[i], w[i]))) { const b = bits(program(rawOf(n)), lib, counts, more); if (shuffleBits === null || b < shuffleBits) shuffleBits = b; }
  }
  const voids = back.lacking(program(null)).map((v) => ({ ...v, kind: kindOf(v) }));
  for (const v of voids) note.nul(v);
  const best = [...fits.values()].sort((a, b) => a.bits - b.bits || (JSON.stringify(a.program.body) < JSON.stringify(b.program.body) ? -1 : 1)).slice(0, FITS);
  return { fits: best, shuffleBits, tried: money.tried, voids, acts: note.acts };
}
export { expand, usesOf };
