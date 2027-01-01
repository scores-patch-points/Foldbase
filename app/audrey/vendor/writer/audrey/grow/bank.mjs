// The bank: programs built from the pieces up, cheapest first by bits. Two programs are merged only when they give the
// same values on every row, shown and fresh. A row is one place a program can stand: the task's arguments (p) and, for the
// body of a function, the values handed to it (v, innermost first). Shown rows come first.
import { BAD, evalNode, typeKey } from './lang.mjs';

export const Q = 2; // half bits: costs are whole numbers of these
export const toLevel = (bits) => Math.max(1, Math.round(bits * Q));

// ---- values ----
const f64 = new Float64Array(1), i32 = new Int32Array(f64.buffer);
const mix = (h, x) => { h = Math.imul(h ^ x, 0x9e3779b1); return h ^ (h >>> 15); };
/** a 32-bit mark of a value; -0 is 0 */
export function markOf(v) {
  if (v === BAD) return 0x0badbad;
  if (typeof v === 'number') { f64[0] = v === 0 ? 0 : v; return mix(mix(1, i32[0]), i32[1]); }
  if (typeof v === 'string') { let h = 2; for (let i = 0; i < v.length; i++) h = mix(h, v.charCodeAt(i) + 1); return mix(h, v.length); }
  if (typeof v === 'boolean') return v ? 0x5bd1e995 : 0x1b873593;
  if (Array.isArray(v)) { let h = 3; for (let i = 0; i < v.length; i++) h = mix(h, markOf(v[i])); return mix(h, v.length + 7); }
  if (v === null || v === undefined) return 0x7f4a7c15;
  if (typeof v === 'object') { let h = 4; for (const k of Object.keys(v).sort()) h = mix(mix(h, markOf(k)), markOf(v[k])); return mix(h, 11); }
  return 5;
}
export function alike(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return typeof a === 'number' && a !== a && b !== b;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => alike(x, b[i]));
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => k in b && alike(a[k], b[k]));
}
/** one number (53 bits) for the marks of several rows; vals[at[i]] or vals[i] */
export function keyOf(vals, at = null) {
  let a = 0x811c9dc5, b = 0x1000193;
  const n = at ? at.length : vals.length;
  for (let i = 0; i < n; i++) { const m = markOf(at ? vals[at[i]] : vals[i]); a = mix(a, m); b = Math.imul(b ^ m, 0x85ebca6b) + i | 0; b ^= b >>> 13; }
  return (a >>> 0) * 2097152 + (b >>> 11);
}
const size = (v) => (typeof v === 'string' || Array.isArray(v) ? v.length : 0);
/** values the bank will hold: not lost, and not huge */
export const fine = (v, depth = 0) => {
  if (v === BAD || v === undefined || v === null) return false;
  if (typeof v === 'number') return Number.isFinite(v) && Math.abs(v) < 1e12;
  if (typeof v === 'string') return v.length <= 120;
  if (Array.isArray(v)) { if (v.length > 60) return false; for (const x of v) if (!fine(x, depth + 1)) return false; return true; }
  return true;
};

/** Shared by every bank of one call to solve: how many programs were put together and run. */
export const purse = (limit) => ({ tried: 0, limit, left() { return this.limit - this.tried; } });

let nextId = 1;
export class Bank {
  /** scope: { v: [types], p: [types] }; rows: [{v,p,ex}] with ex = the example, or -1 for a fresh one. */
  constructor({ scope, rows, ops, leaves, purse: money, maxKept = 60_000, bodies = null, own = 0 }) {
    this.id = nextId++;
    Object.assign(this, { scope, rows, ops, money, maxKept, bodies, own });
    this.shown = rows.findIndex((r) => r.ex < 0); if (this.shown < 0) this.shown = rows.length;
    this.types = new Map(); this.typeAt = new Map(); this.seen = new Map(); this.at = new Map();
    this.kept = 0; this.tried = 0; this.level = 0; this.full = false; this.indexes = new Map();
    this.leaves = leaves; this.walk = this.#grow(); this.topLevel = 160;
  }
  list(type) { return this.types.get(typeKey(type)) ?? NONE; }
  #put(node) {
    const type = node.tk;
    let live = false;
    for (let i = 0; i < this.shown; i++) if (node.vals[i] !== BAD) { live = true; break; }
    if (!live && this.rows.length) return null;
    let seen = this.seen.get(type); if (!seen) this.seen.set(type, seen = new Set());
    const key = keyOf(node.vals);
    if (seen.has(key)) return null;
    seen.add(key);
    let all = this.types.get(type); if (!all) { this.types.set(type, all = []); this.typeAt.set(type, node.type); }
    all.push(node); this.kept++;
    let by = this.at.get(type); if (!by) this.at.set(type, by = []);
    (by[node.cost] ??= []).push(node);
    return node;
  }
  #make(op, args, cost) {
    const n = this.rows.length, vals = new Array(n), a = new Array(args.length);
    for (let k = 0; k < n; k++) {
      let lost = false;
      for (let j = 0; j < args.length; j++) {
        const x = args[j];
        if (x.body) { const row = this.rows[k]; a[j] = x.call(row.v, row.p); } else { a[j] = x.vals[k]; if (a[j] === BAD) { if (op.lazy && j) continue; lost = true; break; } }
      }
      if (lost) { vals[k] = BAD; continue; }
      let r;
      try { r = op.fn(...a); } catch { r = BAD; }
      vals[k] = fine(r) ? r : BAD;
      // a program that is lost on its first three shown rows is lost
      if (k === 2 && this.shown > 2 && this.own === 0 && vals[0] === BAD && vals[1] === BAD && vals[2] === BAD) return null;
    }
    let uses = 0; for (const x of args) uses |= x.uses;
    return { type: op.ret, tk: op.retKey, cost, op, args, vals, uses };
  }
  /** the nodes that may stand at argument type t with this cost */
  #choices(t, cost) {
    if (typeof t.t === 'string') return this.at.get(t.t)?.[cost] ?? NONE;
    return this.bodies ? this.bodies(t.t, cost) : NONE;
  }
  * #grow() {
    for (const l of this.leaves) this.#put({ type: l.type, tk: typeKey(l.type), cost: l.cost, leaf: l.node, vals: this.rows.map((r) => evalNode(l.node, r.v, r.p)), uses: l.uses, args: NONE });
    for (let c = 2; c <= this.topLevel; c++) {
      for (const op of this.ops) {
        const rest = c - op.cost; if (rest < op.args.length) continue;
        const lists = new Array(op.args.length), costs = new Array(op.args.length);
        yield* this.#fill(op, 0, rest, lists, costs, c);
        if (this.kept >= this.maxKept) { this.full = true; return; }
      }
      this.level = c;
      yield true;
    }
    this.full = true;
  }
  * #fill(op, j, rest, lists, costs, c) {
    const last = j === op.args.length - 1;
    for (let k = last ? rest : 1; k <= rest - (op.args.length - 1 - j); k++) {
      const l = this.#choices(op.args[j], k);
      if (!l.length) continue;
      lists[j] = l;
      if (!last) { yield* this.#fill(op, j + 1, rest - k, lists, costs, c); continue; }
      const lens = lists.map((x) => x.length), idx = lens.map(() => 0);
      for (;;) {
        const args = idx.map((i, q) => lists[q][i]);
        if (!(op.sym && args[0] !== args[1] && args[0].cost === args[1].cost && idx[0] > idx[1])) {
          this.money.tried++; this.tried++;
          const node = this.#make(op, args, c);
          if (node) this.#put(node);
          if (this.kept >= this.maxKept) { this.full = true; return; }
          if ((this.tried & 63) === 0 || this.money.left() <= 0) yield false;
        }
        let d = idx.length - 1;
        while (d >= 0 && ++idx[d] >= lens[d]) idx[d--] = 0;
        if (d < 0) break;
      }
    }
  }
  /** build on until this bank has tried `upTo` programs in all, or a cost level is done, or the purse is empty */
  run(upTo, level = Infinity) {
    while (!this.full && this.tried < upTo && this.level < level && this.money.left() > 0) if (this.walk.next().done) this.full = true;
    return this;
  }
  /** where these rows stand in this bank, or null if one is missing */
  places(rows) {
    if (!this.rowAt) { this.rowAt = new Map(); this.rows.forEach((r, i) => { const k = rowKey(r); if (!this.rowAt.has(k)) this.rowAt.set(k, i); }); }
    const out = new Array(rows.length);
    for (let i = 0; i < rows.length; i++) { const a = this.rowAt.get(rowKey(rows[i])); if (a === undefined) return null; out[i] = a; }
    return out;
  }
  /** programs of a type by their values on some rows: key -> [nodes], cheapest first */
  index(type, at, name) {
    const id = `${typeKey(type)}|${name}`; let ix = this.indexes.get(id);
    if (!ix) this.indexes.set(id, ix = { map: new Map(), done: 0 });
    const all = this.list(type);
    for (; ix.done < all.length; ix.done++) {
      const node = all[ix.done], key = keyOf(node.vals, at), had = ix.map.get(key);
      if (!had) ix.map.set(key, [node]); else if (had.length < 40) had.push(node);
    }
    return ix.map;
  }
}
const NONE = [];
export const rowKey = (r) => (r.key ??= `${r.ex < 0 ? 'f' : ''}${keyOf(r.v)}:${keyOf(r.p)}`);
export const sizeOf = size;
