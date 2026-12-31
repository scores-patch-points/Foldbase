// A learned piece run backwards: the values wanted are pushed down through its body, one step at a time, to the one
// argument that is not known. The other arguments are taken from the cheapest things she has. Each step uses a split she
// already knows, so no way back is written by hand for any learned piece.
import { expand } from '../tongue/tongue.mjs';
import { alike, rowKey } from './bank.mjs';
import { BAD, evalNode, isList, typeKey } from './lang.mjs';

const has = (n, t) => (n[0] === 'p' && n[1] === t) || (n[0] !== 'k' && n.some((x) => Array.isArray(x) && has(x, t)));
const bodies = new WeakMap();
const same = (a, b) => typeKey(a) === typeKey(b);

export function learnedBack(world, back, V) {
  const out = [];
  if (V.check !== 'equals') return out;
  for (const form of world.forms) {
    if (form.kind !== 'c' || !form.name.startsWith('L') || !same(form.ret, V.type)) continue;
    const piece = world.lib.learned.find((l) => l.name === form.name); if (!piece) continue;
    if (!bodies.has(piece)) bodies.set(piece, expand(piece.body, world.lib));
    const body = bodies.get(piece), types = form.args.map((a) => a.type), high = types.map((t) => !!t.fn);
    const unknown = types.map((_, i) => i).filter((i) => !high.some((h, j) => h && j !== i)); // a function she does not know must be the one asked for
    for (const t of unknown) {
      const picks = types.map((ty, j) => (j === t ? [null] : [...world.leavesOf(V.ctx, ty).slice(0, 6).map((l) => ({ raw: l.node, cost: l.cost, vals: V.rows.map(() => l.value) })), ...back.things(V, (x) => same(x, ty), 6).map((x) => ({ raw: x.raw, cost: x.n.cost, vals: x.vals }))].sort((a, b) => a.cost - b.cost).slice(0, 10)));
      if (picks.some((x) => !x.length)) continue;
      let sets = [[]]; for (const p of picks) sets = sets.flatMap((s) => p.map((x) => [...s, x])).slice(0, 60);
      for (const set of sets) {
        const got = push(body, V.rows.map((_, k) => ({ v: [], k })), V.want, t, (k) => set.map((s) => (s ? s.vals[k] : undefined)));
        if (!got) continue;
        const sub = high[t] ? ask(world, back, V, types[t], got) : meetAll(back, V, types[t], got);
        if (!sub) continue;
        const cost = world.costOf(V.ctx, form.name, V.type) + set.reduce((s, x) => s + (x ? x.cost : 0), 0);
        out.push({ how: `${form.name} run backwards`, cost, subs: [sub], frame: ([h]) => ['c', form.name, ...set.map((s, j) => (s ? s.raw : high[j] ? ['f', types[j].fn.length, h] : h))] });
      }
    }
  }
  return out;
}
const meetAll = (back, V, type, { rows, want }) => { // one value for each row of the void
  const at = new Map();
  for (let i = 0; i < rows.length; i++) { const k = rows[i].k; if (at.has(k)) { if (!alike(at.get(k), want[i])) return null; } else at.set(k, want[i]); }
  const ks = [...at.keys()].sort((a, b) => a - b); if (!ks.length) return null;
  return back.void(V.ctx, type, ks.map((k) => V.rows[k]), ks.map((k) => at.get(k)), 'given this, a learned piece gives what is wanted');
};
const ask = (world, back, V, type, { rows, want, handed }) => {
  const kid = world.child(V.ctx, type.fn), out = [], w = [], seen = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = V.rows[rows[i].k], row = { v: [...handed[i], ...r.v], p: r.p, ex: r.ex }, k = rowKey(row);
    if (seen.has(k)) { if (!alike(w[seen.get(k)], want[i])) return null; continue; }
    seen.set(k, out.length); out.push(row); w.push(want[i]);
  }
  return out.length ? back.void(kid, type.ret, out, w, 'worked inside a learned piece it gives what is wanted') : null;
};
/** -> { rows, want, handed } : what argument t would have to be, or give, on which rows. null if there is no way back. */
function push(n, rows, want, t, argsAt) {
  if (n[0] === 'p' && n[1] === t) {
    if (n.length === 2) return { rows, want };
    const handed = rows.map((r) => n.slice(2).map((a) => evalNode(a, r.v, argsAt(r.k))));
    return handed.some((h) => h.includes(BAD)) ? null : { rows, want, handed };
  }
  if (n[0] !== 'c') return null;
  const name = n[1], ks = n.slice(2), at = ks.findIndex((k) => has(k, t));
  if (at < 0 || ks.some((k, i) => i !== at && has(k, t) && !(name === 'ite' && i > 0))) return null;
  const val = (i) => { const v = rows.map((r) => evalNode(ks[i], r.v, argsAt(r.k))); return v.includes(BAD) ? null : v; };
  const go = (w, rs = rows) => (rs.length && !w.some((x) => x === null || x === undefined || (typeof x === 'number' && !Number.isFinite(x))) ? push(ks[at], rs, w, t, argsAt) : null);
  const inside = (L, f, wantOf, hand) => { const rs = [], w = []; L.forEach((xs, q) => xs.forEach((x, i) => { const y = wantOf(q, i); if (y === undefined) return; rs.push({ v: [...hand(q, i, x), ...rows[q].v], k: rows[q].k }); w.push(y); })); return rs.length ? push(f[2], rs, w, t, argsAt) : null; };
  switch (name) {
    case 'join': { const s = at === 0 && val(1); if (!s) return null; return go(want.map((w, i) => (s[i] === '' ? [...w] : w === '' ? [] : w.split(s[i])))); }
    case 'rev': return go(want.map((w) => (typeof w === 'string' ? [...w].reverse().join('') : [...w].reverse())));
    case 'toStr': return want.every((w) => w !== '' && String(Number(w)) === w) ? go(want.map(Number)) : null;
    case 'toNum': return go(want.map(String));
    case 'pair': return want.every((w) => w.length === 2) ? go(want.map((w) => w[at])) : null;
    case 'not': return go(want.map((w) => !w));
    case 'cat': {
      const o = val(1 - at); if (!o) return null;
      return go(want.map((w, i) => { const a = o[i]; if (a.length > w.length || !(typeof w === 'string' || isList(w))) return null; const cut = at ? w.slice(0, a.length) : w.slice(w.length - a.length); return alike(cut, a) ? (at ? w.slice(a.length) : w.slice(0, w.length - a.length)) : null; }));
    }
    case 'add': case 'sub': case 'mul': case 'over': {
      const o = val(1 - at); if (!o) return null;
      return go(want.map((w, i) => { const a = o[i]; if (name === 'add') return w - a; if (name === 'sub') return at ? a - w : w + a; if (name === 'mul') return a !== 0 ? w / a : null; return at ? (w !== 0 ? a / w : null) : w * a; }));
    }
    case 'ite': {
      if (at === 0) return null;
      const c = val(0); if (!c) return null;
      const keep = rows.map((_, i) => i).filter((i) => c[i] === (at === 1));
      return go(keep.map((i) => want[i]), keep.map((i) => rows[i]));
    }
    case 'map': { const L = at === 1 && val(0); return L && L.every((x, i) => x.length === want[i].length) ? inside(L, ks[1], (q, i) => want[q][i], (q, i, x) => [x, i, L[q]].slice(0, ks[1][1])) : null; }
    case 'filter': {
      const L = at === 1 && val(0); if (!L) return null;
      const marks = L.map((xs, q) => { const w = want[q], a = []; let j = 0; for (const x of xs) { const h = j < w.length && alike(x, w[j]); a.push(h); if (h) j++; } return j === w.length ? a : null; });
      return marks.includes(null) ? null : inside(L, ks[1], (q, i) => marks[q][i], (q, i, x) => [x, i, L[q]].slice(0, ks[1][1]));
    }
    case 'scan': {
      const L = at === 2 && val(0), z = L && val(1); if (!z || !L.every((x, i) => x.length === want[i].length)) return null;
      return inside(L, ks[2], (q, i) => want[q][i], (q, i, x) => [i ? want[q][i - 1] : z[q], x, i].slice(0, ks[2][1]));
    }
    case 'fold': { // a list of one shows one step
      const L = at === 2 && val(0), z = L && val(1); if (!z || L.some((x, i) => !x.length && !alike(z[i], want[i]))) return null;
      return inside(L, ks[2], (q) => (L[q].length === 1 ? want[q] : undefined), (q, i, x) => [z[q], x, i].slice(0, ks[2][1]));
    }
    default: return null;
  }
}
