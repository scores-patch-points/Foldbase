// The quicker door (tools/upstream/quick-door): what arrives is judged against only what can bear on it, where it lies, with no copy of the log; a piece read once is not kept; a pass reads every piece, then judges once.
// The door as it was (the fixture) is the control: on random logs with grants, withdrawals of grants and of entries, and entries signed by the wrong key, the new door never refuses what the old let in,
// and the only thing it lets in that the old did not is an entry a withdrawal had already taken back (let in beside it, so a pinned history can be held whole and a deletion undone).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as core from '../vendor/pharos/core.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as C from '../vendor/pharos/carrier.mjs';
import { gate, bearing } from '../vendor/pharos/gate.mjs';
import { gate as gateBefore } from '../../tools/upstream/quick-door/fixtures/gate-before.mjs';

core.configure({ cells: JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')) }); I.usePure();
const rng = (a) => () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const seedHex = (n) => n.toString(16).padStart(64, '0');
const docLog = (w) => { const h = core.open('L', { writer: w, store: core.memoryStore() }); core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:doc', body: { name: 'doc', cell: 'INS·Figure' } }); return h; };

/** a log of our own: a root, three members, grants (some with an end, some narrow), withdrawals of grants, of entries and of withdrawals, and entries signed by the wrong key or by none */
function world(seed) {
  const R = rng(seed), h = core.open('L', { writer: 'dev.a', store: core.memoryStore() }), root = I.keyFromSeed(seedHex(seed * 10 + 1)), ks = [2, 3, 4].map((i) => I.keyFromSeed(seedHex(seed * 10 + i)));
  I.ensureKinds(h); A.ensureKinds(h); core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:doc', body: { name: 'doc', cell: 'INS·Figure' } });
  const caps = [], by0 = h.by;
  for (let i = 0; i < 60; i++) {
    const r = R(), ents = core.entries(h).filter((e) => e.kind !== 'kind' && e.kind !== 'frame'); h.by = by0;
    const j = Math.floor(R() * 3), k = ks[j], w = `guest.${j}.x`;
    if (r < 0.12 || i < 3) { const s = i < 3 ? i : Math.floor(R() * 3), g = R() < 0.7 || !caps.length ? root : k; caps.push(A.grantCap(h, g, { subject: ks[s].pub, writer: `guest.${s}.*`, scope: R() < 0.8 ? '*' : 'doc:', rights: R() < 0.3 ? ['read', 'write', 'grant'] : ['read', 'write'], until: R() < 0.25 ? '2999-01-01T00:00:00.000Z' : null }).id); }
    else if (r < 0.2) A.revoke(h, R() < 0.6 ? root : k, caps[Math.floor(R() * caps.length)]);
    else if (r < 0.45) { h.by = w; const t = ents[Math.floor(R() * ents.length)], e = core.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: `retract:${i}`, of: [t.id], body: {} }); if (R() < 0.9) I.signIds(h, R() < 0.8 ? k : root, [e.id]); }
    else { h.by = w; const e = core.weave(h, { cell: 'INS·Figure', kind: 'doc', addr: R() < 0.8 ? `doc:${i}` : `row:${i}`, body: { id: `d${i}` } }); if (R() < 0.92) I.signIds(h, R() < 0.85 ? k : ks[Math.floor(R() * 3)], [e.id]); }
  }
  return { raw: core.entries(h), roots: { [root.pub]: true } };
}

test('the new door never refuses what the old let in; what only it lets in is an entry already withdrawn', () => {
  let splits = 0, extra = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const { raw, roots } = world(seed), R = rng(seed + 100);
    for (let t = 0; t < 6; t++) {
      const cut = R(), held = [], cands = []; for (const e of raw) (R() < cut ? held : cands).push(e);
      if (!cands.length) continue; splits++;
      const judge = (g) => { const h = core.open('L', { writer: 'q', store: core.memoryStore(), frame: false }); core.appendTo(h, 'x.phr', held); return g(h, { roots }).filter(h, cands); };
      const was = judge(gateBefore), now = judge(gate);
      for (const e of cands) {
        if (was.ok.has(e.id)) assert.ok(now.ok.has(e.id), `seed ${seed}: ${e.kind} let in before is refused now`);
        else if (now.ok.has(e.id)) { extra++; assert.ok(raw.some((x) => x.kind === 'retract' && x.of.includes(e.id)), `seed ${seed}: ${e.kind} let in now was not withdrawn`); }
      }
    }
  }
  assert.ok(splits > 20, 'enough splits were judged');
  console.log(`# ${splits} splits; ${extra} withdrawn entries let in beside their withdrawal`);
});

test('what bears on an arriving entry: its grants, the withdrawals that reach them, the signatures over them; not the rest of the log', () => {
  const { raw } = world(3), docs = raw.filter((e) => e.kind === 'doc'), cand = docs.at(-1), near = bearing(raw.filter((e) => e.id !== cand.id), [cand]), ids = new Set(near.map((e) => e.id));
  assert.ok(ids.has(cand.id));
  for (const e of raw) if (e.kind === 'capability') assert.ok(ids.has(e.id), 'every grant');
  for (const e of raw) if (e.kind === 'signature' && e.body.ids.includes(cand.id)) assert.ok(ids.has(e.id), 'its signatures');
  assert.ok(docs.slice(0, -1).some((e) => !ids.has(e.id)), 'other entries are left out');
});

test('a piece read once is not kept: a passing store is read again each time; a held stream is not', () => {
  const h = docLog('w'); core.weave(h, { cell: 'INS·Figure', kind: 'doc', addr: 'doc:1', body: {} });
  const bytes = core.recordBytes(core.entries(h)); let reads = 0;
  const piece = (passing) => ({ ...(passing ? { passing: true } : {}), id: `p${passing}`, list: () => ['p'], stat: () => ({ size: bytes.length, gen: 0, stamp: 0 }), read: (_f, a, b) => { reads++; return bytes.subarray(a, b); } });
  const once = piece(true); core.streamInfo({ store: once }, 'p'); core.streamInfo({ store: once }, 'p'); assert.equal(reads, 2, 'passing: read each time, so nothing was kept');
  reads = 0; const kept = piece(false); core.streamInfo({ store: kept }, 'p'); core.streamInfo({ store: kept }, 'p'); assert.equal(reads, 1, 'a held stream is still kept');
});

test('a place that fails half way through a pass: what was read is kept, and the next pass does the rest', async () => {
  const src = docLog('w'); for (let i = 0; i < 12; i++) core.weave(src, { cell: 'INS·Figure', kind: 'doc', addr: `doc:${i}`, body: { i } });
  const raw = core.entries(src), files = new Map(), c = C.memoryCarrier(files);
  raw.forEach((e, i) => { const b = core.recordBytes([e]); c.putNew(`w/${String(i + 1).padStart(6, '0')}-1-${C.hash8(b)}.seg`, b); });
  let left = 5; const h = core.open('L', { writer: 'q', store: core.memoryStore(), frame: false }), known = new Set(), policy = { filter: (_r, x) => ({ ok: new Set(x.map((e) => e.id)), why: new Map() }) };
  await assert.rejects(C.fetch(h, { ...c, get: (n) => { if (left-- <= 0) throw new Error('line cut'); return c.get(n); } }, { known, policy }));
  assert.equal(core.entries(h).length, 5); assert.equal(known.size, 5);
  await C.fetch(h, c, { known, policy }); assert.deepEqual(core.entries(h).map((e) => e.id).sort(), raw.map((e) => e.id).sort());
});
