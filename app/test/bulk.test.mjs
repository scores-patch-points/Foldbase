// Which entries hold bytes outside the log, and where those bytes are placed (hyphae/bulk.mjs): the second cut of the engine split. Until it, engine.mjs named the app's kinds (`file+`, `voice+`, `read`,
// `mail+`, `mail-out+`) to answer these questions. Now each kind's descriptor says it (a `bulk` hook) and the engine asks the table.
// THE ORACLE: the code that answered them in engine.mjs before this cut is copied below, VERBATIM (the only change: `space.viewAll()` became an argument). The new code must give the same answer for every
// kind and for every shape of body, including malformed ones, over many randomized logs. What would show it wrong: any difference from the old answer, or a difference in whether it throws.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindTable, HYPHAE_KINDS } from '../hyphae/kinds.mjs';
import { APP_KINDS } from '../kinds.mjs';
import { bulkOf } from '../hyphae/bulk.mjs';

// ---------------------------------------------------------------- THE OLD CODE (engine.mjs, before the cut) ----------------------------------------------------------------
const bytesNamedBy = (e) => (!e.body ? null : e.op === 'file+' || e.op === 'voice+' ? e.body.hash : (e.op === 'mail+' || e.op === 'mail-out+') && e.body.part ? e.body.part.h : null);
const sealedBlobs = (e) => (e.body && Array.isArray(e.body.blobs) ? e.body.blobs.filter((x) => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)) : []);   // regex-ok: a hash
const keyedContent = (e) => ((e.op === 'mail+' || e.op === 'mail-out+') && e.body && e.body.part ? e.body.part.h : null);
const referencedHashes = (view) => { const out = new Set(); const walk = (v) => { if (typeof v === 'string') { if (/^[0-9a-f]{64}$/.test(v)) out.add(v); } else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object' && !(v instanceof Uint8Array)) Object.values(v).forEach(walk); }; for (const e of view) { if (e.op === 'file+' || e.op === 'read' || e.op === 'voice+') walk(e.body); else { const h = keyedContent(e); if (h) out.add(h); for (const x of sealedBlobs(e)) out.add(x); } } return out; };   // regex-ok: a hash
const placements = (view) => {
  const gone = new Set(view.filter((e) => e.op === 'retract').map((e) => e.body.of)), kept = new Map(), files = new Set(), readFrom = new Map();
  for (const e of view) {
    if (e.op === 'keep=' && !gone.has(e.id)) kept.set(e.body.hash, Array.isArray(e.body.nodes) ? e.body.nodes : null);
    else if (e.op === 'file+') files.add(e.body.hash);
    else if (e.op === 'read' && e.body.textHash) (readFrom.get(e.body.textHash) || readFrom.set(e.body.textHash, new Set()).get(e.body.textHash)).add(e.body.hash);
  }
  return (hash) => {
    if (kept.has(hash)) return kept.get(hash);
    if (files.has(hash) || !readFrom.has(hash)) return null;
    const all = new Set(); for (const from of readFrom.get(hash)) { const nodes = kept.get(from); if (!nodes) return null; for (const n of nodes) all.add(n); }
    return [...all];
  };
};
const tombTargets = (v) => new Set(v.filter((e) => e.op === 'tomb+' && e.body).map((e) => e.body.of));
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

const table = kindTable(HYPHAE_KINDS, APP_KINDS), BK = bulkOf(table);
const OPS = Object.keys(table.ops).filter((op) => op !== 'bigfolder+');   // younger than the code this is compared with, and apart on purpose: see the test of that
const H = (n) => n.toString(16).padStart(64, '0');
const HASHES = Array.from({ length: 8 }, (_, i) => H(i + 1));
const seeded = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
/** the answer, or the kind of error it threw: the new code must agree on both */
const run = (fn) => { try { return { ok: fn() }; } catch (e) { return { threw: e.constructor.name }; } };
const sorted = (set) => [...set].sort();

function bodies(rnd, ids) {
  const pick = (a) => a[Math.floor(rnd() * a.length)], h = () => pick(HASHES);
  return [
    () => undefined, () => null, () => ({}), () => ({ hash: h(), name: 'x' }), () => ({ hash: 'not-a-hash' }), () => ({ hash: undefined }), () => ({ hash: 5 }),
    () => ({ textHash: h(), hash: h() }), () => ({ textHash: '', hash: h() }), () => ({ textHash: h() }), () => ({ textHash: h(), hash: undefined }),
    () => ({ part: { h: h() } }), () => ({ part: {} }), () => ({ part: null }), () => ({ part: { h: 5 } }), () => ({ part: { h: h() }, blobs: [h()] }),
    () => ({ blobs: [h(), 'zz', 5, h(), H(99).toUpperCase()] }), () => ({ blobs: 'nope' }), () => ({ blobs: [] }),
    () => ({ of: pick(ids) }), () => ({ of: pick(ids), why: 'x' }),
    () => ({ hash: h(), nodes: [pick(['r:a', 'd:b', 'r:c'])] }), () => ({ hash: h(), nodes: [pick(['r:a', 'd:b']), pick(['r:c', 'd:d'])] }), () => ({ hash: h(), nodes: null }), () => ({ hash: h(), nodes: 'all' }), () => ({ hash: h(), nodes: [] }),
    () => ({ nested: { deep: [{ x: h() }, h(), [h()]] }, hash: h() }), () => ({ bytes: new Uint8Array(32), hash: h() }), () => ({ a: { b: { c: { d: h() } } } }),
  ].map((f) => f)[Math.floor(rnd() * 29)]();
}

function randomView(rnd) {
  const n = 6 + Math.floor(rnd() * 14), ids = Array.from({ length: n }, (_, i) => `e${i}`), pick = (a) => a[Math.floor(rnd() * a.length)];
  // most entries are the kinds that hold or place bytes, so that a keep=, the retraction of it and the reads of a file meet on the same few hashes
  const RELEVANT = ['file+', 'keep=', 'read', 'retract', 'mail+', 'mail-out+', 'voice+', 'tomb+'];
  return ids.map((id) => ({ id, op: rnd() < 0.75 ? pick(RELEVANT) : pick(OPS), body: bodies(rnd, ids) }));
}

test('1. for every kind and every shape of body, the new helpers answer as the old engine code did: what an entry names, keys and seals', () => {
  const rnd = seeded(11); let n = 0;
  for (let i = 0; i < 3000; i++) {
    const e = randomView(rnd)[0];
    assert.deepEqual(run(() => BK.named(e)), run(() => bytesNamedBy(e)), `named: ${e.op} ${JSON.stringify(e.body)}`);
    assert.deepEqual(run(() => BK.keyed(e)), run(() => keyedContent(e)), `keyed: ${e.op}`);
    assert.deepEqual(run(() => BK.sealed(e)), run(() => sealedBlobs(e)), `sealed: ${e.op}`); n++;
  }
  for (const op of OPS) for (const body of [undefined, null, {}, { hash: H(1), part: { h: H(2) }, blobs: [H(3)] }]) {   // and every kind, with the shapes that matter, whatever the random draw gave
    const e = { id: 'x', op, body };
    assert.deepEqual(run(() => BK.named(e)), run(() => bytesNamedBy(e)), `${op}`); assert.deepEqual(run(() => BK.keyed(e)), run(() => keyedContent(e)), `${op}`);
  }
  assert.equal(n, 3000);
});

test('2. over randomized logs: the hashes a log references, where each is placed, and what a tombstone points at, are all as before', () => {
  const rnd = seeded(23); let withTombs = 0, withKeeps = 0, withReads = 0;
  for (let i = 0; i < 1500; i++) {
    const view = randomView(rnd);
    assert.deepEqual(run(() => sorted(BK.referenced(view))), run(() => sorted(referencedHashes(view))), `referenced #${i}`);
    assert.deepEqual(run(() => sorted(BK.tombTargets(view))), run(() => sorted(tombTargets(view))), `tombstones #${i}`);
    const old = run(() => placements(view)), now = run(() => BK.placements(view));
    assert.equal(now.threw, old.threw, `placements #${i} throws the same`);
    if (old.ok) for (const h of [...HASHES, H(99)]) assert.deepEqual(now.ok(h), old.ok(h), `placements #${i} for ${h.slice(-2)}`);
    if (view.some((e) => e.op === 'tomb+')) withTombs++; if (view.some((e) => e.op === 'keep=')) withKeeps++; if (view.some((e) => e.op === 'read')) withReads++;
  }
  assert.ok(withTombs > 100 && withKeeps > 100 && withReads > 100, `the logs exercise tombstones (${withTombs}), keeps (${withKeeps}) and reads (${withReads})`);
});

test('3. the cases that matter, by name', () => {
  const E = (id, op, body) => ({ id, op, body }), a = H(1), b = H(2), c = H(3);
  // a text read out of a file is stored where the file is
  const view = [E('f', 'file+', { hash: a }), E('k', 'keep=', { hash: a, nodes: ['r:x'] }), E('r1', 'read', { hash: a, textHash: b }), E('r2', 'read', { hash: c, textHash: b })];
  assert.deepEqual(BK.placements(view)(a), ['r:x'], 'the file: where keep= says');
  assert.equal(BK.placements(view)(b), null, 'its text, read from two files, one of which is kept nowhere in particular: everywhere');
  assert.deepEqual(BK.placements([view[0], view[1], view[2]])(b), ['r:x'], 'its text from the kept one alone: where that is');
  assert.equal(BK.placements([...view, E('d', 'retract', { of: 'k' })])(a), null, 'and a retracted keep= no longer says');
  // mail keeps its words sealed under a key of their own; the bytes are named, and the key is the part that can be erased
  const mail = E('m', 'mail+', { id: 'm1', part: { h: a }, blobs: [b, 'nope'] });
  assert.equal(BK.named(mail), a); assert.equal(BK.keyed(mail), a); assert.deepEqual(BK.sealed(mail), [b]);
  assert.deepEqual(sorted(BK.referenced([mail])), sorted([a, b]));
  // a file or a voice note names its bytes, and every hash in a file, read or voice body counts
  assert.equal(BK.named(E('v', 'voice+', { doc: 'd', hash: c })), c); assert.equal(BK.keyed(E('v', 'voice+', { hash: c })), null);
  assert.deepEqual(sorted(BK.referenced([E('v', 'voice+', { hash: c, words: [{ w: 'x', h: a }] })])), sorted([a, c]));
  assert.deepEqual([...BK.tombTargets([E('t', 'tomb+', { of: 'f' }), E('u', 'tomb+', null)])], ['f']);
});

test('4. an app of its own says what it holds in its own descriptors, and the engine-side helpers need no list of kinds', () => {
  const photo = { op: 'photo+', kind: 'photo', cell: 'INS·Figure', addr: (b) => `photo:${b.id}`, bulk: { named: (b) => b.sha, scan: true, own: (b) => b.sha } };
  const note = { op: 'note+', kind: 'note', cell: 'INS·Figure', addr: (b) => `note:${b.id}` };
  const mine = bulkOf(kindTable(HYPHAE_KINDS, [photo, note])), s = H(5);
  assert.equal(mine.named({ op: 'photo+', body: { sha: s } }), s); assert.equal(mine.named({ op: 'note+', body: { sha: s } }), null);
  assert.deepEqual([...mine.referenced([{ id: 'p', op: 'photo+', body: { sha: s } }, { id: 'n', op: 'note+', body: { sha: H(6) } }])], [s], 'only what its kind says to scan');
  assert.equal(mine.named({ op: 'file+', body: { hash: s } }), null, 'Foldbase\'s kinds are not known to it');
  assert.deepEqual(mine.sealed({ op: 'note+', body: { blobs: [s] } }), [s], 'sealed blobs are any entry\'s: no kind is named');
});

test('what is kept apart (a large file, a big folder) names nothing to fetch, hold or repair; its key is still one that travels and can be erased', () => {
  const E = (op, body) => ({ id: op, op, body }), folder = E('bigfolder+', { id: 'f', k: H(1), blobs: [H(2)] }), big = E('file+', { hash: H(3), big: { v: 1, k: H(4) } }), plain = E('file+', { hash: H(5) });
  assert.deepEqual(sorted(BK.referenced([folder, big, plain])), [H(5)]); assert.equal(BK.keyed(folder), H(1)); assert.equal(BK.keyed(big), H(4));
});
