// phone-page.mjs: how busy the whole page is on a phone once it shares a computer's Foldbase. Two headless Chromes: the phone's with JIT=0 runs JavaScript with no compiler, as GrapheneOS's web view does.
//   JIT=0 N=300 node tools/bench/phone-page.mjs
import { start, waitFor, sleep } from '../../app/e2e/devices.mjs';
const N = Number(process.env.N || 300), off = process.env.JIT === '0', t00 = Date.now(), secs = () => ((Date.now() - t00) / 1000).toFixed(1);
const M = await start(), P = await start({ args: off ? ['--js-flags=--jitless'] : [] }); let code = 0;
try {
  const routes = ['relay:' + M.relayUrl], mac = await M.device(M.base, { name: 'mac' }); await M.begin(mac);
  await mac.ev(`(async () => { for (let i = 0; i < ${N}; i++) { const id = 'dn' + i; await appendQ('doc+', { id, ws: 'w1', title: 'Note ' + i, kind: 'note' }); await appendQ('blk+', { doc: id, id: 'bn' + i, after: null, t: 'p', x: 'some words of note ' + i }); if (i % 5 === 4) await ENGINE.settle(); } await ENGINE.settle(); D = fold(); render(); await keepNow(); return 1; })()`);
  const link = await mac.ev(`ENGINE.share({ routes: ${JSON.stringify(routes)}, until: null })`); await mac.ev('ENGINE.syncOnce().then(() => 1)'); console.log(`${secs()} s: the computer has ${await mac.ev('LOG.length')} entries`);
  const ph = await P.device(M.base + '#join=' + link, { name: 'phone', width: 390, routes }); await P.cdp('Performance.enable', {}, ph.tab); await P.cdp('Profiler.enable', {}, ph.tab);
  const busy = async () => Object.fromEntries((await P.cdp('Performance.getMetrics', {}, ph.tab)).metrics.map((m) => [m.name, m.value]));
  const t1 = Date.now(); await waitFor('what the computer has', () => ph.ev(`typeof LOG !== "undefined" && LOG.length >= ${N * 2}`), 50000); const b0 = await busy(); console.log(`${secs()} s: joined in ${((Date.now() - t1) / 1000).toFixed(1)} s, page busy ${b0.TaskDuration.toFixed(1)} s (script ${b0.ScriptDuration.toFixed(1)})`);
  await sleep(4000);
  const over = async (what, ms, run) => { const a = await busy(), t = Date.now(); await P.cdp('Profiler.start', {}, ph.tab); await run(); await sleep(Math.max(0, ms - (Date.now() - t))); const { profile: p } = await P.cdp('Profiler.stop', {}, ph.tab), b = await busy(), w = (Date.now() - t) / 1000;
    console.log(`${what}: busy ${((b.TaskDuration - a.TaskDuration) / w * 100).toFixed(0)}% of ${w.toFixed(1)} s (script ${(b.ScriptDuration - a.ScriptDuration).toFixed(2)} s, layout ${(b.LayoutDuration - a.LayoutDuration + b.RecalcStyleDuration - a.RecalcStyleDuration).toFixed(2)} s)`);
    const m = new Map(p.nodes.map((n) => [n.id, n])), up = new Map(); for (const n of p.nodes) for (const c of n.children || []) up.set(c, n.id); const self = {}, whole = {};
    p.samples.forEach((s, i) => { const dt = p.timeDeltas[i] / 1000, seen = new Set(); for (let id = s, first = true; id; id = up.get(id), first = false) { const c = m.get(id).callFrame, k = `${c.functionName || '-'} ${c.url.split('/').pop().slice(0, 24)}:${c.lineNumber + 1}`; if (first) self[k] = (self[k] || 0) + dt; if (!seen.has(k)) { seen.add(k); whole[k] = (whole[k] || 0) + dt; } } });
    const top = (o, n) => Object.entries(o).filter(([k]) => !/^\((idle|root|program)/.test(k)).sort((x, y) => y[1] - x[1]).slice(0, n).map(([k, v]) => `${Math.round(v)} ${k}`).join(' | '); console.log('   whole: ' + top(whole, 18)); console.log('   self: ' + top(self, 8)); };
  await over('nothing happening', 10000, async () => {});
  await over('one change arrives', 7000, async () => { await mac.note('fresh one'); await mac.ev('ENGINE.settle().then(() => ENGINE.syncOnce()).then(() => 1)'); });
  await over('one note made on the phone', 5000, () => ph.ev(`act('doc+', { id: uid('d'), ws: 'w1', title: 'from the phone', kind: 'note' }).then(() => 1)`));
} catch (e) { code = 1; console.log('FAIL ' + e.message + ' ' + P.errors.slice(0, 2).join(' | ')); }
await Promise.all([M.stop(), P.stop()]); process.exit(code);
