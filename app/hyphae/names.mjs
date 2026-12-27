// names.mjs: what a line of time holds, name -> thing, so that thousands of lines cost only what differs between them.
// To the caller a Map, in the order names were first put. Inside it is a tree by hash whose branches are shared: snap() is a second one of the same content at once, and a change afterwards copies only the few branches above it (about log32 of the names).
//   snap() -> Names        diff(other) -> the names that do not hold the same thing        fresh(seen) -> the things in branches not in `seen`, which are added to it
const hashOf = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); return (h ^ (h >>> 13)) >>> 0; };
const ones = (b) => { b -= (b >>> 1) & 0x55555555; b = (b & 0x33333333) + ((b >>> 2) & 0x33333333); return Math.imul((b + (b >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24; };
const bitOf = (h, s) => 1 << ((h >>> s) & 31), slot = (n, bit) => ones(n.bits & (bit - 1)), DEEP = 35;   // below that the hash has no bits left: those that are alike lie in one list
// a leaf: { k, h, v, q }, never changed. a branch: { own, bits, kids }; bits null: a list of leaves with one hash
const isLeaf = (n) => n.kids === undefined, mineOf = (n, own) => (n.own === own ? n : { own, bits: n.bits, kids: n.kids.slice() });

function put(n, s, leaf, own) {
  if (isLeaf(n)) { if (n.k === leaf.k) return leaf; let b = s >= DEEP ? { own, bits: null, kids: [n] } : { own, bits: bitOf(n.h, s), kids: [n] }; return put(b, s, leaf, own); }
  const c = mineOf(n, own); if (c.bits === null) { const i = c.kids.findIndex((l) => l.k === leaf.k); if (i < 0) c.kids.push(leaf); else c.kids[i] = leaf; return c; }
  const bit = bitOf(leaf.h, s), i = slot(c, bit); if (c.bits & bit) c.kids[i] = put(c.kids[i], s + 5, leaf, own); else { c.kids.splice(i, 0, leaf); c.bits |= bit; } return c;
}
/** it is there: without it, or null when nothing is left */
function cut(n, s, h, k, own) {
  if (isLeaf(n)) return null; const c = mineOf(n, own);
  if (c.bits === null) c.kids.splice(c.kids.findIndex((l) => l.k === k), 1); else { const bit = bitOf(h, s), i = slot(c, bit), kid = cut(c.kids[i], s + 5, h, k, own); if (kid) c.kids[i] = kid; else { c.kids.splice(i, 1); c.bits &= ~bit; } }
  return !c.kids.length ? null : c.kids.length === 1 && isLeaf(c.kids[0]) ? c.kids[0] : c;
}
function* leaves(n) { if (!n) return; if (isLeaf(n)) yield n; else for (const k of n.kids) yield* leaves(k); }
const gather = (n, out) => { if (isLeaf(n)) out.push(n); else for (const k of n.kids) gather(k, out); return out; };
function apart(a, b, s, out) {
  if (a === b) return;
  if (!a || !b || isLeaf(a) || isLeaf(b) || a.bits === null || b.bits === null) { const m = new Map(); for (const l of leaves(a)) m.set(l.k, l.v); for (const l of leaves(b)) { if (!m.has(l.k)) out.push(l.k); else { if (m.get(l.k) !== l.v) out.push(l.k); m.delete(l.k); } } out.push(...m.keys()); return; }
  for (let i = 0, bits = a.bits | b.bits; i < 32; i++) { const bit = 1 << i; if (bits & bit) apart(a.bits & bit ? a.kids[slot(a, bit)] : null, b.bits & bit ? b.kids[slot(b, bit)] : null, s + 5, out); }
}

export class Names {
  #root = null; #own = {}; #next = 0; size = 0;
  constructor(entries = []) { for (const [k, v] of entries) this.set(k, v); }
  #leaf(k) { const h = hashOf(k); let n = this.#root, s = 0; while (n && !isLeaf(n)) { if (n.bits === null) return n.kids.find((l) => l.k === k) || null; const bit = bitOf(h, s); if (!(n.bits & bit)) return null; n = n.kids[slot(n, bit)]; s += 5; } return n && n.k === k ? n : null; }
  get(k) { return this.#leaf(k)?.v; }
  has(k) { return !!this.#leaf(k); }
  set(k, v) { const was = this.#leaf(k); if (was && was.v === v) return this; const leaf = { k, h: was ? was.h : hashOf(k), v, q: was ? was.q : this.#next++ }; this.#root = this.#root ? put(this.#root, 0, leaf, this.#own) : leaf; if (!was) this.size++; return this; }
  delete(k) { const was = this.#leaf(k); if (!was) return false; this.#root = cut(this.#root, 0, was.h, k, this.#own); this.size--; return true; }
  snap() { const s = new Names(); s.#root = this.#root; s.#next = this.#next; s.size = this.size; this.#own = {}; return s; }   // from now on neither changes a branch the other has
  diff(other) { const out = []; apart(this.#root, other.#root, 0, out); return out; }
  *fresh(seen) { const go = function* (n) { if (isLeaf(n)) { yield n.v; return; } if (seen.has(n)) return; seen.add(n); for (const k of n.kids) yield* go(k); }; if (this.#root) yield* go(this.#root); }
  #all() { return this.#root ? gather(this.#root, []).sort((a, b) => a.q - b.q) : []; }
  *entries() { for (const l of this.#all()) yield [l.k, l.v]; }
  *keys() { for (const l of this.#all()) yield l.k; }
  *values() { for (const l of this.#all()) yield l.v; }
  [Symbol.iterator]() { return this.entries(); }
}
