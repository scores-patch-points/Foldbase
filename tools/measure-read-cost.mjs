// READ COST on the app's OWN default space: what OPENING a stored log costs, and what one action costs once it is open (the engine's view(), and the page's refreshLog + fold). CPU time (process.cpuUsage), not wall:
// the machine is loaded by other sessions, and wall time then says nothing. One run, and every figure it prints is EXPLORATORY until it is repeated on an idle machine (app/hyphae/PHAROS.md section 1c holds what was measured and how it is labelled).
//   node tools/measure-read-cost.mjs [sizes=2000,8000,32000,64000] [--profile] [--actions=20]
//   node tools/measure-read-cost.mjs 2000,8000,32000 --base=/path/to/an/older/app --rounds=3 [--before-max=32000]
// The second form opens the SAME stored log with an older copy of the app (a `git archive` of the commit before, its app/ folder) and with this one, alternately, in one process, and prints each round: before and after, interleaved.
// The space is the app's (openSpace with its own kinds, cells.json, as app/test/write-cost.test.mjs builds it), with a mix that has a HOT referent (one cell edited again and again) and a spread of addresses (1,000 rows,
// 8 tables of 5 fields, 40 documents with blocks), so the cost of a hot referent's history and of many addresses are both in it.
import fs from 'node:fs';
import os from 'node:os';
import vm from 'node:vm';
import inspector from 'node:inspector';
import { openSpace } from '../app/engine.mjs';
import * as B from '../app/vendor/pharos/browser-store.mjs';
import * as Chat from '../app/vendor/chat/index.mjs';

const args = process.argv.slice(2), flag = (k, d) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? a.split('=')[1] : d; };
const SIZES = (args.find((a) => /^\d/.test(a)) || '2000,8000,32000,64000').split(',').map(Number), PROFILE = args.includes('--profile'), ACTIONS = Number(flag('actions', 20));
const cells = JSON.parse(fs.readFileSync(new URL('../app/vendor/pharos/cells.json', import.meta.url), 'utf8'));
const cpuNow = () => { const c = process.cpuUsage(); return (c.user + c.system) / 1000; };
const cpu = async (fn) => { const c0 = cpuNow(), w0 = performance.now(); const r = await fn(); return { cpu: cpuNow() - c0, wall: performance.now() - w0, r }; };
const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];

// a flat profile of one phase: self time by function (the sampling profiler of V8, 100 microseconds)
async function profiled(label, fn) {
  if (!PROFILE) return fn();
  const s = new inspector.Session(); s.connect(); const post = (m, p) => new Promise((res, rej) => s.post(m, p, (e, r) => (e ? rej(e) : res(r))));
  await post('Profiler.enable'); await post('Profiler.setSamplingInterval', { interval: 100 }); await post('Profiler.start');
  let out; try { out = await fn(); } finally { const { profile } = await post('Profiler.stop'); s.disconnect(); report(label, profile); }
  return out;
}
function report(label, profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n])), self = new Map(); let total = 0;
  profile.samples.forEach((id, i) => { const dt = profile.timeDeltas[i] || 0; self.set(id, (self.get(id) || 0) + dt); total += dt; });
  const by = new Map();
  for (const [id, t] of self) { const f = byId.get(id).callFrame, key = `${f.functionName || '(anonymous)'} ${f.url.replace(/^.*\/(app|tools)\//, '$1/')}:${f.lineNumber + 1}`; by.set(key, (by.get(key) || 0) + t); }
  const top = [...by].sort((a, b) => b[1] - a[1]).slice(0, 14);
  console.log(`  profile of ${label} (sampled ${(total / 1000).toFixed(0)} ms):`);
  for (const [k, t] of top) console.log(`    ${(100 * t / total).toFixed(1).padStart(5)}%  ${k}`);
}

// the page's own refreshLog + fold, run over the REAL engine (as app/test/page-fold-incremental.test.mjs runs them over a fake one)
const page = fs.readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
const pageCode = page.slice(page.indexOf('const IDISH='), page.indexOf('/* ================= SEED'));
const makePage = (ENGINE) => { const cx = vm.createContext({ window: { Chat }, Chat, ENGINE, console }); vm.runInContext(`const LOG = []; let D = null, CNT = 0; const FONTS = { sans: 1, serif: 1, mono: 1 }; const safeBlock = (x) => x;\n${pageCode}`, cx); return (s) => vm.runInContext(s, cx); };

// the generated mix. A hot cell (30%), edits spread over 1,000 rows (30%), new rows (15%), blocks (15%), block edits (5%), document renames (5%)
let s;   // the space now open
function generator() {
  let n = 0, seeded = false, nrow = 0, nblk = 0; const T = 8, F = 5, DOCS = 40, rows = [], blocks = []; let seed = 12345;
  const R = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }, int = (k) => Math.floor(R() * k);
  const add = (op, body) => { s.append(op, body); n++; };
  const step = () => {
    if (!seeded) {
      seeded = true; add('ws+', { id: 'w1', name: 'W' });
      for (let t = 0; t < T; t++) { add('tb+', { id: 't' + t, ws: 'w1', name: 'T' + t }); for (let f = 0; f < F; f++) add('fld+', { tb: 't' + t, id: `f${t}_${f}`, n: 'N' + f, t: 'text' }); }
      for (let d = 0; d < DOCS; d++) add('doc+', { id: 'd' + d, ws: 'w1', title: 'Doc' + d, kind: 'doc' });
      add('row+', { tb: 't0', id: 'rhot', v: {} }); rows.push([0, 'rhot']);
    }
    const r = R();
    if (r < 0.30) add('cell=', { tb: 't0', rid: 'rhot', fid: 'f0_0', v: 'hot' + n });
    else if (r < 0.45 || rows.length < 2) { const t = int(T), id = 'r' + (++nrow); if (rows.length < 1000) rows.push([t, id]); add('row+', { tb: 't' + t, id, v: { [`f${t}_0`]: 'x' } }); }
    else if (r < 0.75) { const [t, id] = rows[int(rows.length)]; add('cell=', { tb: 't' + t, rid: id, fid: `f${t}_${int(F)}`, v: 'v' + n }); }
    else if (r < 0.90 || !blocks.length) { const id = 'b' + (++nblk), after = blocks.length && R() < 0.5 ? blocks[int(blocks.length)] : null; blocks.push(id); add('blk+', { doc: 'd' + int(DOCS), id, t: 'p', x: 'text', ...(after ? { after } : {}) }); }
    else if (r < 0.95) add('blk=', { doc: 'd' + int(DOCS), id: blocks[int(blocks.length)], x: 'edit' + n });
    else add('doc=', { id: 'd' + int(DOCS), title: 'T' + n });
  };
  return { step, count: () => n };
}


const opts = () => ({ cells, autosync: false, syncMs: 3_600_000 });
const backend = B.memoryBackend(), blobBackend = B.memoryBackend();
const BASE = flag('base', null), ROUNDS = Number(flag('rounds', 3)), BEFORE_MAX = Number(flag('before-max', Infinity));
const ENGINES = [['after', openSpace]];
if (BASE) ENGINES.unshift(['before', (await import(new URL(`${BASE.replace(/\/$/, '')}/engine.mjs`, 'file:///').href)).openSpace]);

/** open the stored log with `open`, then measure: OPEN (CPU and wall), the first view(), the page's first refreshLog+fold, and ACTIONS actions (append; view(); refreshLog; fold; settle = sign and save) */
async function round(open, N, tag) {
  let o;
  const opened = await profiled(`OPEN at ${N} (${tag})`, () => cpu(async () => { s = await open({ name: 'Foldbase', backend, blobBackend, ...opts() }); }));
  const v = await cpu(() => s.view()), ev = makePage(s), first = await cpu(() => ev('refreshLog(); D = fold()'));
  const per = { append: [], view: [], refresh: [], fold: [], settle: [] };
  for (let i = 0; i < ACTIONS; i++) {
    per.append.push((await cpu(() => gen.step())).cpu);
    per.view.push((await cpu(() => s.view())).cpu);
    per.refresh.push((await cpu(() => ev('refreshLog()'))).cpu);
    per.fold.push((await cpu(() => ev('D = fold()'))).cpu);
    per.settle.push((await cpu(() => s.settle())).cpu);   // what runs 120 ms after a write: sign the new entries and save them
  }
  if (PROFILE) {
    await profiled(`ENGINE.view() x${ACTIONS} at ${N} (${tag})`, async () => { for (let i = 0; i < ACTIONS; i++) { gen.step(); s.view(); } });
    await profiled(`refreshLog + fold x${ACTIONS} at ${N} (${tag})`, async () => { for (let i = 0; i < ACTIONS; i++) { gen.step(); ev('refreshLog()'); ev('D = fold()'); } });
  }
  const m = { N, tag, inView: s.view().length, open: opened.cpu, openWall: opened.wall, firstView: v.cpu, firstPage: first.cpu, append: median(per.append), view: median(per.view), refresh: median(per.refresh), fold: median(per.fold), settle: median(per.settle) };
  m.page = m.refresh + m.fold;
  await s.settle(); s.close();
  return m;
}
const show = (m) => `${String(m.N).padStart(6)} ${m.tag.padEnd(6)} (${m.inView} in view): OPEN ${m.open.toFixed(0)} ms CPU [${m.openWall.toFixed(0)} wall]; first view() ${m.firstView.toFixed(1)}; first refreshLog+fold ${m.firstPage.toFixed(0)} | per action (median CPU ms): append ${m.append.toFixed(3)}, view() ${m.view.toFixed(2)}, refreshLog ${m.refresh.toFixed(2)}, fold ${m.fold.toFixed(3)}, refreshLog+fold ${m.page.toFixed(2)}, settle (sign + save) ${m.settle.toFixed(2)}`;

console.log(`node ${process.version}, load ${os.loadavg().map((x) => x.toFixed(0)).join('/')}, ${ACTIONS} actions per size${BASE ? `, ${ROUNDS} interleaved rounds (before = ${BASE})` : ''}; CPU ms unless marked`);
s = await openSpace({ name: 'Foldbase', backend, blobBackend, ...opts() });
const gen = generator();
for (const N of SIZES) {
  while (gen.count() < N) gen.step();
  await s.settle(); s.close();
  const all = [];
  for (let r = 1; r <= (BASE ? ROUNDS : 1); r++) for (const [tag, open] of ENGINES) {
    if (tag === 'before' && N > BEFORE_MAX) continue;
    const m = await round(open, N, tag); m.round = r; all.push(m); console.log(`  round ${r}: ${show(m)}`);
  }
  if (BASE) for (const tag of ['before', 'after']) {
    const ms = all.filter((m) => m.tag === tag); if (!ms.length) continue;
    const med = (k) => median(ms.map((m) => m[k])).toFixed(k === 'fold' ? 3 : 2);
    console.log(`MEDIAN of ${ms.length} ${String(N).padStart(6)} ${tag.padEnd(6)}: OPEN ${median(ms.map((m) => m.open)).toFixed(0)} ms CPU; per action: view() ${med('view')}, refreshLog+fold ${med('page')}, settle ${med('settle')}`);
  }
}
