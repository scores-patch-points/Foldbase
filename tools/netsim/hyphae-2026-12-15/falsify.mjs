// Falsification run for falsify-prereg.md. Real engine (app/engine.mjs), stand-in shelves in this process, generated traffic. EXPLORATORY.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const APP = decodeURIComponent(new URL('../../../app', import.meta.url).pathname);
const imp = (p) => import(pathToFileURL(`${APP}/${p}`).href);
const { openSpace } = await imp('engine.mjs');
const B = await imp('vendor/pharos/browser-store.mjs');
const { server } = await imp('serve.mjs');
const cells = JSON.parse(fs.readFileSync(`${APP}/vendor/pharos/cells.json`, 'utf8'));

const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const exp = (rnd, mean) => -Math.log(1 - rnd()) * mean;
const randStr = (rnd, n) => { let s = ''; const c = 'abcdefghijklmnopqrstuvwxyz0123456789 '; for (let i = 0; i < n; i++) s += c[Math.floor(rnd() * c.length)]; return s; };
const median = (xs) => { const a = [...xs].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
const pct = (xs, p) => { const a = [...xs].sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : null; };
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const se = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1) / xs.length); };

/** a stand-in shelf: list / get / create-only put, and a log of everything it was handed (what an observer of that place sees) */
function shelf(tag, st, { account } = {}) {
  const m = new Map(), log = [];
  const guard = () => { const d = st.down[tag]; if (d === 'signed-out') throw Object.assign(new Error('Sign in again'), { code: 'signed-out' }); if (d) throw new Error(`${tag} down`); };
  const api = {
    list: async () => { guard(); return [...m.keys()]; },
    get: async (n) => { guard(); return m.get(n) || null; },
    putNew: async (n, b) => {
      guard();
      const had = m.get(n);
      if (had) { if (Buffer.compare(Buffer.from(had), Buffer.from(b)) === 0) return; throw Object.assign(new Error('taken'), { status: 409 }); }
      m.set(n, Uint8Array.from(b));
      log.push({ name: n, size: b.length, sha: crypto.createHash('sha256').update(b).digest('hex'), vt: st.vt, pass: st.pass, rt: performance.now() });
    },
  };
  if (account) api.account = async () => account;
  return { m, log, api };
}

// ---------- T1: as built ----------
async function runT1(bAccount, N = 40) {
  const st = { vt: 0, pass: 0, down: {} }, A = shelf('A', st), Bs = shelf('B', st, { account: bAccount });
  const F = await openSpace({ name: 't1', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, adapters: { gdrive: () => A.api, jmap: () => Bs.api } });
  await F.addRoute('gdrive:123-abc.apps.googleusercontent.com'); await F.addRoute('jmap:api.fastmail.com');
  const rnd = mulberry32(7); let vt = 0;
  for (let i = 0; i < N; i++) {
    vt += exp(rnd, 1); st.vt = vt; st.pass = i;
    F.append('ws+', { id: 'e' + i, name: randStr(rnd, 200 + Math.floor(rnd() * 2800)) });
    await F.settle(); await F.syncOnce();
  }
  // twins: the same ordinal inside the same pass on each shelf
  const ordinal = (log) => { const c = new Map(); return log.map((o) => { const k = c.get(o.pass) || 0; c.set(o.pass, k + 1); return { ...o, key: `${o.pass}.${k}` }; }); };
  const a = ordinal(A.log), b = ordinal(Bs.log), bKey = new Map(b.map((o) => [o.key, o]));
  const twins = a.filter((o) => bKey.has(o.key)).map((o) => [o, bKey.get(o.key)]);
  const bNames = new Set(b.map((o) => o.name)), bShas = new Set(b.map((o) => o.sha));
  const bSizeCount = new Map(); for (const o of b) bSizeCount.set(o.size, (bSizeCount.get(o.size) || 0) + 1);
  const nameMatch = a.filter((o) => bNames.has(o.name)).length / a.length;
  const bytesMatch = a.filter((o) => bShas.has(o.sha)).length / a.length;
  const sizeUniqueCorrect = twins.filter(([x, y]) => bSizeCount.get(x.size) === 1 && y.size === x.size).length / a.length;
  const sizeEqualTwin = twins.filter(([x, y]) => x.size === y.size).length / twins.length;
  const gaps = twins.map(([x, y]) => Math.abs(x.rt - y.rt));
  const sampleNames = [a[0] && a[0].name, b[0] && b[0].name];
  return { objectsA: a.length, objectsB: b.length, twinPairs: twins.length, nameMatch, bytesMatch, sizeUniqueCorrect, sizeEqualTwin, gapMsMedian: median(gaps), gapMsP95: pct(gaps, 0.95), sampleNames, sizes: a.map((o) => o.size), overheadHint: Math.min(...a.map((o) => o.size)) };
}

// ---------- T2: the planned wrapper, simulated on real sizes ----------
const BUCKETS = [1024, 16384, 262144, 1048576];
const bucket = (n) => BUCKETS.find((b) => b >= n) || n;
function trial(rnd, { N, rho, pad, cover, sizes }) {
  const real = []; let t = 0;
  for (let i = 0; i < N; i++) { t += exp(rnd, 1); real.push({ i, t, size: sizes[Math.floor(rnd() * sizes.length)] }); }
  const span = t + 5 * Math.max(rho, 1);
  const seen = () => real.map((r) => ({ id: r.i, real: true, t: r.t + (rho > 0 ? exp(rnd, rho) : 0), s: pad ? bucket(r.size) : r.size }));
  const addCover = (list) => { if (!cover) return list; const n = Math.round(cover * N); for (let k = 0; k < n; k++) list.push({ id: -1 - k, real: false, t: rnd() * span, s: pad ? bucket(sizes[Math.floor(rnd() * sizes.length)]) : sizes[Math.floor(rnd() * sizes.length)] }); return list; };
  const A = addCover(seen()), Bl = addCover(seen());
  const bySize = new Map(); for (const o of Bl) { if (!bySize.has(o.s)) bySize.set(o.s, []); bySize.get(o.s).push(o); }
  const pairs = [];
  for (const a of A) for (const b of bySize.get(a.s) || []) pairs.push([Math.abs(a.t - b.t), a, b]);
  pairs.sort((x, y) => x[0] - y[0]);
  const usedA = new Set(), usedB = new Set(), got = new Map();
  for (const [, a, b] of pairs) { if (usedA.has(a) || usedB.has(b)) continue; usedA.add(a); usedB.add(b); got.set(a, b); }
  let right = 0, chance = 0;
  for (const a of A) { if (!a.real) continue; const b = got.get(a); if (b && b.real && b.id === a.id) right++; chance += 1 / (bySize.get(a.s) || [1]).length; }
  return { precision: right / N, chance: chance / N };
}
function cell(label, opts, trials = 200, seed = 100) {
  const rnd = mulberry32(seed), ps = [], cs = [];
  for (let k = 0; k < trials; k++) { const r = trial(rnd, opts); ps.push(r.precision); cs.push(r.chance); }
  const p = mean(ps), c = mean(cs);
  return { label, ...{ N: opts.N, rho: opts.rho, pad: !!opts.pad, cover: opts.cover || 0 }, precision: +p.toFixed(3), se: +se(ps).toFixed(3), chance: +c.toFixed(3), times: +(p / c).toFixed(1), trials };
}

// ---------- A1: accessibility on the real engine ----------
async function runA1() {
  const st = { vt: 0, pass: 0, down: {} }, A = shelf('A', st), Bs = shelf('B', st, { account: 'acct-b' });
  const adapters = { gdrive: () => A.api, jmap: () => Bs.api };
  const relay = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
  const mk = (o = {}) => openSpace({ name: 'a1', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, adapters, ...o });
  const F = await mk(); F.append('ws+', { id: 'seed', name: 'seed' });
  const link = await F.share({ routes: [`relay:${relay}`] }), G = await mk({ join: link });
  await F.addRoute('gdrive:123-abc.apps.googleusercontent.com'); await F.addRoute('jmap:api.fastmail.com'); await G.syncOnce();
  const learned = G.routeList().map((r) => r.uri.split(':')[0]);
  server.closeAllConnections(); await new Promise((r) => server.close(r));   // the relay is gone: only the two shelves are left
  const out = [];
  const scenarios = [['none down', {}], ['shelf A down', { A: true }], ['shelf B down', { B: true }], ['shelf A signed out', { A: 'signed-out' }], ['A and B down', { A: true, B: true }]];
  for (const [label, down] of scenarios) {
    st.down = {}; const mark = 'w-' + label;
    F.append('ws+', { id: mark, name: mark }); await F.settle(); await F.syncOnce();   // written while every shelf is up
    st.down = { ...down };
    let err = null; try { await G.syncOnce(); } catch (e) { err = String(e.message || e); }
    const read = G.view().some((e) => e.body && e.body.name === mark);
    out.push({ scenario: label, deviceGReadsIt: read, ...(err ? { error: err } : {}) });
    st.down = {}; await G.syncOnce().catch(() => {});
  }
  return { gLearnedRoutes: learned, results: out };
}

// ---------- A2: analytic ----------
function a2() {
  const rows = [];
  for (const p of [0.05, 0.2]) rows.push({ p, onePlace: +(1 - p).toFixed(4), twoIndependent: +(1 - p ** 2).toFixed(4), threeIndependent: +(1 - p ** 3).toFixed(4), twoSameOwnerFailTogether: +(1 - p).toFixed(4) });
  return rows;
}

const result = { stamp: 'exploratory, stand-in shelves, one process, seeded', t1: {}, t2: {}, a1: null, a2: a2() };
const t1a = await runT1(undefined), t1b = await runT1('acct-b');
result.t1 = { bNoAccount: { ...t1a, sizes: undefined }, bWithAccount: { ...t1b, sizes: undefined } };
const sizes = t1a.sizes;
const base = { N: 40, sizes };
result.t2.dense = [
  cell('W1 re-seal only, exact sizes, no delay', { ...base, rho: 0, pad: false }),
  cell('W2 + pad to buckets, no delay', { ...base, rho: 0, pad: true }),
  ...[0.1, 1, 10, 100].map((rho) => cell(`W3 + delay, rho=${rho}`, { ...base, rho, pad: true })),
  ...[[1, 1], [1, 10], [4, 1], [4, 10]].map(([c, rho]) => cell(`W4 + cover x${c}, rho=${rho}`, { ...base, rho, pad: true, cover: c }, 150))
];
const sparse = { N: 8, sizes };
result.t2.sparse = [
  cell('W3 sparse pocket (8 events), rho=1', { ...sparse, rho: 1, pad: true }, 300, 200),
  cell('W3 sparse pocket (8 events), rho=10', { ...sparse, rho: 10, pad: true }, 300, 200),
  cell('W3 sparse pocket (8 events), rho=100', { ...sparse, rho: 100, pad: true }, 300, 200),
  cell('W4 sparse + cover x4, rho=10', { ...sparse, rho: 10, pad: true, cover: 4 }, 300, 200)
];
result.a1 = await runA1();
fs.writeFileSync('/private/tmp/claude-501/s/652665459944/scratchpad/falsify-results.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
process.exit(0);
