// A small world of writers for the contested-place tests: each knows some of the entries, and an entry's `seen` is the heads of what its writer knew, as in pharos (core.mjs: weave puts the whole frontier in `seen`).
// The page's own fold (the FOLD section of index.html, run in a vm as page-fold.test.mjs does) says what the page shows.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const page = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const from = page.indexOf('/* ================= FOLD: state = fold(log)'), to = page.indexOf('/* ================= SEED', from);
assert.ok(from > 0 && to > from, 'the page still has its FOLD section, which is the oracle for what is shown');
const PAGE_FOLD = page.slice(from, to);
export const foldOf = (LOG) => { const cx = vm.createContext({ LOG: JSON.parse(JSON.stringify(LOG)), window: {}, Chat: { foldEntry: () => {} } }); vm.runInContext(`${PAGE_FOLD}; globalThis.out = fold();`, cx); return JSON.parse(JSON.stringify(cx.out)); };

export const A = 'aaaa1111.a', A2 = 'aaaa1111.b', B = 'bbbb2222.a', Cw = 'cccc3333.a', S = 'dddd4444.a';

export function world() {
  const L = [], byId = new Map(), knows = new Map(); let n = 0, t = 1_700_000_000_000;
  const K = (w) => knows.get(w) || knows.set(w, new Set()).get(w);
  const heads = (ids) => { const named = new Set(); for (const id of ids) for (const p of [...byId.get(id).seen, ...byId.get(id).of]) named.add(p); return [...ids].filter((id) => !named.has(id)).sort(); };
  const w = {
    L,
    add(writer, op, body, of = []) { const id = `${((++n * 7919) % 10007).toString(36).padStart(4, '0')}-${n}`, e = { id, writer, seq: n, ts: (t += 60_000), op, body, of, seen: heads(K(writer)), addr: '' }; L.push(e); byId.set(id, e); K(writer).add(id); return e; },
    retract(writer, target) { return w.add(writer, 'retract', { of: target.id }, [target.id]); },
    tomb(writer, target) { return w.add(writer, 'tomb+', { of: target.id }, []); },
    sync(a, b) { for (const x of K(a)) K(b).add(x); for (const x of K(b)) K(a).add(x); },
    syncAll() { const all = [...knows.keys()]; for (const a of all) for (const b of all) w.sync(a, b); },
    /** what one device holds: its entries, in the order they were made (a causal order) */
    viewOf: (writer) => L.filter((e) => K(writer).has(e.id)),
    byId,
  };
  return w;
}
/** a document with one block, a table with one row and one field, all known to everyone */
export function scaffold(extra = []) {
  const w = world();
  w.add(A, 'ws+', { id: 'w1', name: 'Work' });
  w.add(A, 'doc+', { id: 'd1', ws: 'w1', title: 'Plan', kind: 'doc' });
  w.add(A, 'blk+', { doc: 'd1', id: 'b1', t: 'p', x: 'start', after: null });
  w.add(A, 'tb+', { id: 't1', ws: 'w1', name: 'Budget' });
  w.add(A, 'fld+', { tb: 't1', id: 'f1', n: 'Amount', t: 'text' });
  w.add(A, 'fld+', { tb: 't1', id: 'f2', n: 'Note', t: 'text' });
  w.add(A, 'row+', { tb: 't1', id: 'r1', v: { f1: 'one', f2: 'n' } });
  for (const x of [A2, B, Cw, S, ...extra]) w.sync(A, x);
  return w;
}
export const edit = (w, who, x, h = null) => w.add(who, 'blk=', { doc: 'd1', id: 'b1', x, h });
export const cell = (w, who, v, fid = 'f1') => w.add(who, 'cell=', { tb: 't1', rid: 'r1', fid, v });
export const put = (w, who, s) => w.add(who, s.op, s.body, s.of);   // a device writes the entry a choice produced
export const shownBlock = (D) => D.docs.find((d) => d.id === 'd1').blocks.find((b) => b.id === 'b1').x;
