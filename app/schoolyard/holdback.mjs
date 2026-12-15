// holdback.mjs (holdback-PREREG.md): press only when the lead beats chance. `node holdback.mjs snap <errand files>` saves
// each start page's links; `node holdback.mjs score <pages.json> <errand files>` scores four arms on them, offline.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const DEVSRC = fs.readFileSync(new URL('./realweb.mjs', import.meta.url), 'utf8');
const BUILTIN = (0, eval)(DEVSRC.slice(DEVSRC.indexOf('const ERRANDS = [') + 'const ERRANDS = '.length, DEVSRC.indexOf('\n];') + 2));
const errandsOf = (f) => (f === 'builtin' ? BUILTIN : JSON.parse(fs.readFileSync(f, 'utf8')));
const [mode, ...args] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (mode === 'snap') {
  const [out, ...files] = args;
  const pages = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : {};
  const chrome = spawn(['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/'), ['--headless=new', '--remote-debugging-port=9447', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'snap-'))}`, '--window-size=1200,900', 'about:blank'], { stdio: 'ignore' });
  let page = null;
  for (let i = 0; i < 40 && !page; i++) { await sleep(500); page = await fetch('http://127.0.0.1:9447/json/list').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
  const ws = new WebSocket(page.webSocketDebuggerUrl); let id = 0; const w = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { w.get(d.id)?.(d.result); w.delete(d.id); } };
  await new Promise((r) => { ws.onopen = r; });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; w.set(i, r); setTimeout(() => r(null), 60000); ws.send(JSON.stringify({ id: i, method, params })); });
  for (const url of [...new Set(files.flatMap(errandsOf).map((e) => e.start))]) {
    if (pages[url]?.length) continue;
    await send('Page.navigate', { url }); await sleep(7000);
    const r = await send('Runtime.evaluate', { returnByValue: true, expression: `[...document.querySelectorAll('a[href]')].map((a) => { const r = a.getBoundingClientRect(); return r.width < 3 || r.height < 3 || getComputedStyle(a).visibility === 'hidden' ? null : { text: (a.textContent || a.getAttribute('aria-label') || a.title || '').trim().slice(0, 80), href: a.href }; }).filter(Boolean)` });
    pages[url] = r?.result?.value ?? [];
    console.log(`${pages[url].length} links  ${url}`);
    fs.writeFileSync(out, JSON.stringify(pages));
  }
  chrome.kill(); process.exit(0);
}

const [pagesFile, ...files] = args;
const pages = JSON.parse(fs.readFileSync(pagesFile, 'utf8'));
const words = await import('./nomodel.mjs');
const reader = await import('./panini-pick.mjs');
const { nominate } = await import('./model-tie.mjs');
const site = (u) => new URL(u).host;
const others = [...BUILTIN, ...errandsOf('realweb-errands-fresh.json')];   // errands already seen, used only as noise
const host = (e) => site(e.start);
const lang = (e) => e.lang || 'en';
const QUANTILE = 0.95;
const nullCache = new Map();
async function bar(arm, url) {
  const key = `${arm} ${url}`;
  if (!nullCache.has(key)) {
    const shares = [];
    for (const o of others.filter((x) => host(x) !== site(url))) shares.push((await (arm === 'words' ? words : reader).choose(o.goal, lang(o), pages[url])).share);
    shares.sort((a, b) => a - b);
    nullCache.set(key, shares[Math.min(shares.length - 1, Math.floor(QUANTILE * shares.length))] ?? 0);
  }
  return nullCache.get(key);
}
const right = (e, l) => e.want && l.href.includes(e.want) && !(e.not && l.href.includes(e.not));
const out = new URL('./failures/2026-12-14/holdback-results.jsonl', import.meta.url);
for (const file of files) {
  const tally = {}, ties = { asked: 0, right: 0 };
  for (const e of errandsOf(file)) {
    const links = pages[e.start] ?? [];
    if (!links.length) { console.log(`  no page saved: ${e.start}`); continue; }
    const exists = links.some((l) => right(e, l));
    for (const arm of ['words', 'reader']) {
      const c = await (arm === 'words' ? words : reader).choose(e.goal, lang(e), links);
      const b = await bar(arm, e.start);
      for (const [rule, pick] of [['ANY', c.pick], ['NULL', c.share > b ? c.pick : null]]) {
        const got = pick === null ? (exists ? 'needless hold' : 'right hold') : right(e, links[pick]) ? 'right press' : 'wrong press';
        const t = (tally[`${rule}-${arm}`] ??= { 'right press': 0, 'wrong press': 0, 'right hold': 0, 'needless hold': 0 });
        t[got] += 1;
        let nomination;
        if (rule === 'NULL' && arm === 'reader' && pick === null && c.top.length > 1) {
          const n = (await nominate(e.goal, c.top)).nominated;
          if (n) { ties.asked += 1; if (right(e, n)) ties.right += 1; nomination = { text: n.text, right: !!right(e, n) }; }
        }
        fs.appendFileSync(out, `${JSON.stringify({ file, arm: `${rule}-${arm}`, goal: e.goal, got, chose: pick === null ? null : links[pick].text, share: c.share, bar: b, nomination })}\n`);
      }
    }
  }
  console.log(file);
  for (const [k, v] of Object.entries(tally)) console.log(`  ${k.padEnd(12)} ${Object.entries(v).map(([a, n]) => `${a} ${n}`).join(', ')}`);
  console.log(`  on reader holds the model nominated ${ties.asked} times, right ${ties.right}`);
}
process.exit(0);
