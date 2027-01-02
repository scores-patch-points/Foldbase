// phone-start.mjs: what a person waits for on a phone: until the app can be used, and how long the screen stands still while the rest comes in. For joining a computer's Foldbase, and for opening it again.
//   JIT=0 N=300 node tools/bench/phone-start.mjs       JIT=0: no JavaScript compiler, as GrapheneOS's web view may be
import { start, waitFor, sleep } from '../../app/e2e/devices.mjs';
const N = Number(process.env.N || 300), off = process.env.JIT === '0', r1 = (x) => Math.round(x);
const M = await start(), P = await start({ args: off ? ['--js-flags=--jitless'] : [] }); let code = 0;
// long tasks (over 50 ms) and the first moment the app's own screen can be pressed, written down by the page itself
const WATCH = `window.__long=[];new PerformanceObserver((l)=>{for(const e of l.getEntries())__long.push([Math.round(e.startTime),Math.round(e.duration)]);}).observe({type:'longtask',buffered:true});
const __t=setInterval(()=>{try{if(typeof ENGINE!=='undefined'&&ENGINE&&typeof D!=='undefined'&&D&&document.querySelector('#main')?.children.length){window.__usable=Math.round(performance.now());window.__had=LOG.length;clearInterval(__t);}}catch(e){}},20);`;
try {
  const routes = ['relay:' + M.relayUrl], mac = await M.device(M.base, { name: 'mac' }); await M.begin(mac);
  await mac.ev(`(async () => { for (let i = 0; i < ${N}; i++) { const id = 'dn' + i; await appendQ('doc+', { id, ws: 'w1', title: 'Note ' + i, kind: 'note' }); await appendQ('blk+', { doc: id, id: 'bn' + i, after: null, t: 'p', x: 'some words of note ' + i }); if (i % 5 === 4) await ENGINE.settle(); } await ENGINE.settle(); await keepNow(); return 1; })()`);
  const link = await mac.ev(`ENGINE.deviceLink({ routes: ${JSON.stringify(routes)}, name: 'phone' })`); await mac.ev('ENGINE.syncOnce().then(() => 1)');
  const ph = await P.device('about:blank', { name: 'phone', width: 390, routes }); await P.cdp('Page.addScriptToEvaluateOnNewDocument', { source: WATCH }, ph.tab); await P.cdp('Profiler.enable', {}, ph.tab);
  const all = `typeof LOG !== "undefined" && LOG.length >= ${N * 2}`;
  const run = async (what, go) => {
    await go(); await sleep(50); if (process.env.PROF) await P.cdp('Profiler.start', {}, ph.tab).catch(() => {});
    await waitFor('everything', () => ph.ev(all + ' && window.__usable > 0 && performance.now()'), 50000); const whole = await ph.ev('performance.now()'); await sleep(2500);
    const s = await ph.ev('({ usable: __usable, had: __had, long: __long })'), worst = Math.max(0, ...s.long.map((x) => x[1]));
    console.log(`${what}: usable at ${s.usable} ms with ${s.had} entries, everything at ${r1(whole)} ms; stands still ${r1(s.long.reduce((a, x) => a + x[1], 0))} ms in ${s.long.length} goes, the longest ${worst} ms; after usable the longest ${Math.max(0, ...s.long.filter((x) => x[0] > s.usable).map((x) => x[1]))} ms`);
    if (process.env.PROF) { const { profile: p } = await P.cdp('Profiler.stop', {}, ph.tab), m = new Map(p.nodes.map((n) => [n.id, n])), up = new Map(), self = {}, sum = {}; for (const n of p.nodes) for (const c of n.children || []) up.set(c, n.id);
      p.samples.forEach((id0, i) => { const dt = p.timeDeltas[i] / 1000, seen = new Set(); for (let id = id0; id; id = up.get(id)) { const c = m.get(id).callFrame, k = `${c.functionName || '-'} ${c.url.split('/').pop().slice(0, 22)}:${c.lineNumber + 1}`; if (id === id0) self[k] = (self[k] || 0) + dt; if (!seen.has(k)) { seen.add(k); sum[k] = (sum[k] || 0) + dt; } } });
      const top = (o, n) => Object.entries(o).filter(([k]) => !/^\((idle|root)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${r1(v)} ${k}`).join(' | '); console.log('   whole: ' + top(sum, 34) + '\n   self: ' + top(self, 14)); }
  };
  await run('joining', () => P.cdp('Page.navigate', { url: M.base + '#join=' + link }, ph.tab));
  await ph.ev('ENGINE.settle().then(() => 1)'); await sleep(1500);
  await run('opening again', () => P.cdp('Page.reload', {}, ph.tab));
} catch (e) { code = 1; console.log('FAIL ' + e.message + ' ' + P.errors.slice(0, 2).join(' | ')); }
await Promise.all([M.stop(), P.stop()]); process.exit(code);
