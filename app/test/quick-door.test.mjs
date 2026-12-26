// The quicker door (tools/upstream/quick-door): what arrives is judged against only what can bear on it, where it lies, with no copy of the log; a piece read once is not kept; a pass reads every piece, then judges once.
// The control is main's own door: today's vendored pharos with core, gate and carrier put back as they were (the fixtures), so the old gate runs on its own core, access, sync and intake.
// On random logs with grants (with dates, passed on), revocations, withdrawals of grants, of revocations, of entries and of withdrawals, and entries signed badly, by the wrong key or by none:
// the new door never refuses what the old let in; what only it lets in is an entry the whole log has withdrawn (a withdrawn revocation among them, which still revokes, as in the whole log);
// and after every batch has arrived, the device never counts an entry that neither main nor the whole log counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as core from '../vendor/pharos/core.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as C from '../vendor/pharos/carrier.mjs';
import * as N from '../vendor/pharos/intake.mjs';
import { gate, bearing } from '../vendor/pharos/gate.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
core.configure({ cells }); I.usePure();
const rng = (a) => () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const seedHex = (n) => n.toString(16).padStart(64, '0');
const docLog = (w) => { const h = core.open('L', { writer: w, store: core.memoryStore() }); core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:doc', body: { name: 'doc', cell: 'INS·Figure' } }); return h; };

/** main's door, whole: a copy of today's vendored pharos with the three files the quicker door changed put back as they were */
async function mainDoor() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-door-main-')), fx = new URL('../../tools/upstream/quick-door/fixtures/', import.meta.url);
  fs.cpSync(new URL('../vendor/pharos/', import.meta.url), dir, { recursive: true });
  for (const [to, from] of [['core.mjs', 'core-before-quick-door.mjs'], ['gate.mjs', 'gate-before.mjs'], ['carrier.mjs', 'carrier-before.mjs']]) fs.copyFileSync(new URL(from, fx), path.join(dir, to));
  const at = (f) => import(new URL(f, `file://${dir}/`).href);
  const X = { core: await at('core.mjs'), A: await at('access.mjs'), I: await at('identity-pure.mjs'), G: await at('gate.mjs'), N: await at('intake.mjs'), dir };
  X.core.configure({ cells }); X.I.usePure(); return X;
}

/** a log of our own: a root, four members, grants (some with dates, some narrow, some passed on), revocations, withdrawals of grants, of revocations, of entries and of withdrawals, and entries signed badly, by the wrong key or by none */
function world(seed, n = 80) {
  const R = rng(seed), pick = (a) => a[Math.floor(R() * a.length)];
  const h = core.open('L', { writer: 'dev.a', store: core.memoryStore() }), root = I.keyFromSeed(seedHex(seed * 10 + 1)), ks = [2, 3, 4, 5].map((i) => I.keyFromSeed(seedHex(seed * 10 + i))), all = [root, ...ks];
  I.ensureKinds(h); A.ensureKinds(h); core.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:doc', body: { name: 'doc', cell: 'INS·Figure' } });
  const caps = [], revs = [], rets = [], by0 = h.by;
  const sign = (e) => { const r = R(); if (r < 0.06) return; if (r < 0.12) { core.weave(h, { cell: 'EVA·Pattern', kind: 'signature', addr: `signature:bad:${e.id.slice(0, 12)}`, body: { key: pick(all).pub, ids: [e.id], sig: 'ab'.repeat(64) } }); return; } I.signIds(h, r < 0.8 ? ks[+e.by.split('.')[1]] || root : pick(all), [e.id]); if (R() < 0.25) I.signIds(h, root, [e.id]); };
  for (let i = 0; i < n; i++) {
    const r = R(), ents = core.entries(h).filter((e) => e.kind !== 'kind' && e.kind !== 'frame'); h.by = by0;
    const j = Math.floor(R() * 4), w = `guest.${j}.x`;
    if (r < 0.14 || i < 4) {
      const s = i < 4 ? i : Math.floor(R() * 4), passers = caps.filter((c) => c.g), g = R() < 0.6 || !passers.length ? root : ks[pick(passers).s];
      const d = R(), dates = d < 0.12 ? { until: '2000-01-01T00:00:00.000Z' } : d < 0.22 ? { until: '2999-01-01T00:00:00.000Z' } : d < 0.28 ? { from: '2999-01-01T00:00:00.000Z' } : {};
      const gr = R() < 0.35;
      try { caps.push({ id: A.grantCap(h, g, { subject: ks[s].pub, writer: R() < 0.9 ? `guest.${s}.*` : 'guest.*', scope: R() < 0.75 ? '*' : 'doc:', rights: gr ? ['read', 'write', 'grant'] : ['read', 'write'], ...dates }).id, s, g: gr }); } catch { /* a grant the key may not make */ }
    } else if (r < 0.22 && caps.length) revs.push(A.revoke(h, pick([root, root, ...ks]), pick(caps).id).id);
    else if (r < 0.26 && revs.length) { h.by = w; sign(core.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: `retract:rr${i}`, of: [pick(revs)], body: {} })); }   // a revocation withdrawn
    else if (r < 0.48) { h.by = w; const want = R() < 0.3 && rets.length ? pick(rets) : null, t = want ? core.entries(h).find((e) => e.id === want) : pick(ents); const e = core.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: `retract:${i}`, of: [t.id], body: {} }); rets.push(e.id); sign(e); }
    else { h.by = w; sign(core.weave(h, { cell: 'INS·Figure', kind: 'doc', addr: R() < 0.8 ? `doc:${i}` : `row:${i}`, body: { id: `d${i}` } })); }
  }
  return { raw: core.entries(h), roots: { [root.pub]: true } };
}

const clone = (xs) => xs.map((e) => structuredClone(e));
/** a device holding `held` takes in `batches` through its door; what it let in, and what counts on it afterwards */
function arrive(X, held, batches, roots) {
  const h = X.core.open('L', { writer: 'q', store: X.core.memoryStore(), frame: false }); X.core.appendTo(h, 'x.phr', clone(held));
  const door = X.G.gate(h, { roots }), let_in = new Set();
  for (const b of batches) for (const e of X.N.intake(h, clone(b), { policy: door }).accepted) let_in.add(e.id);
  return { let_in, counted: X.A.verifyAccess(h, { roots }).counted };
}

test('the new door never refuses what main let in, lets in only what the whole log withdrew, and counts nothing main and the whole log do not', async () => {
  const M = await mainDoor(), B = { core, A, I, G: { gate }, N };
  let splits = 0, extra = 0, revokes = 0, mainLooser = 0;
  try {
    for (let seed = 1; seed <= 10; seed++) {
      const { raw, roots } = world(seed), R = rng(seed * 7 + 3), kind = new Map(raw.map((e) => [e.id, e.kind]));
      const whole = A.verifyAccess(core.overlay('L', raw), { roots }), unc = new Set(whole.uncounted.map((u) => u.id)), caps = new Set(raw.filter((e) => e.kind === 'capability').map((e) => e.id));
      for (let t = 0; t < 6; t++) {
        const cut = R() * 0.8, held = [], rest = []; for (const e of raw) (R() < cut ? held : rest).push(e);
        if (!rest.length) continue; splits++;
        const nb = 1 + Math.floor(R() * 3), batches = Array.from({ length: nb }, () => []); for (const e of rest) batches[Math.floor(R() * nb)].push(e);
        const was = arrive(M, held, batches, roots), now = arrive(B, held, batches, roots), at = `seed ${seed}/${t}`;
        for (const id of was.let_in) assert.ok(now.let_in.has(id), `${at}: ${kind.get(id)} let in by main is refused now`);
        for (const id of now.let_in) if (!was.let_in.has(id)) {
          extra++; assert.ok(!whole.counted.has(id) && !unc.has(id), `${at}: ${kind.get(id)} let in now is not withdrawn in the whole log`);
          if (raw.some((e) => e.id === id && e.kind === 'retract' && e.of.some((x) => caps.has(x)))) revokes++;
        }
        // a revocation that does not count still revokes in the whole log, but neither door lets it in, so both may count what the whole log does not (open, not this patch's): the new door must never add to that
        for (const id of now.counted) if (!whole.counted.has(id)) assert.ok(was.counted.has(id), `${at}: ${kind.get(id)} counts on the device, but neither main nor the whole log counts it`);
        if ([...was.counted].some((id) => !whole.counted.has(id))) mainLooser++;
      }
    }
  } finally { fs.rmSync(M.dir, { recursive: true, force: true }); }
  assert.ok(splits > 40, 'enough splits were judged');
  console.log(`# ${splits} splits; ${extra} withdrawn entries let in beside their withdrawal (${revokes} withdrawn revocations, which still revoke); main counted what the whole log does not in ${mainLooser}`);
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
