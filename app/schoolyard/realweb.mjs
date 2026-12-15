// realweb.mjs: the agent on real public sites, LOOK ONLY. A separate Chrome with an empty profile (no sign-ins), links
// only, and every request that is not a GET is refused at the network, so nothing can be submitted. Two rounds: what
// round 1 learns (kept only when the errand's own check passes) round 2 may use. node realweb.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { cdpDriver, makeAgent, loadHints, saveHint, loadRejects, saveReject } = require('../../desktop/drive-agent.cjs');
// ARM=nomodel picks with nomodel.mjs, no model at all; ERRANDS_FILE swaps the errands
const ARM = ['nomodel', 'panini'].includes(process.env.ARM) ? process.env.ARM : 'agent';
const picker = ARM === 'agent' ? null : await import(ARM === 'panini' ? './panini-pick.mjs' : './nomodel.mjs');
const HINTS = `${os.homedir()}/.foldbase/realweb-hints.jsonl`;
const OUT = new URL('./failures/2026-12-14/realweb-results.jsonl', import.meta.url);
const PORT = 9444;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// the check is on where it ENDS UP, written here before the first run
const ERRANDS = [
  { start: 'https://en.wikipedia.org/wiki/Main_Page', goal: 'random article', want: '/wiki/', not: 'Main_Page' },
  { start: 'https://en.wikipedia.org/wiki/Earth', goal: 'view the history of this page', want: 'action=history' },
  { start: 'https://en.wikipedia.org/wiki/Earth', goal: 'read it in Spanish', want: 'es.wikipedia.org' },
  { start: 'https://news.ycombinator.com/', goal: 'see the newest stories', want: '/newest' },
  { start: 'https://news.ycombinator.com/', goal: 'show me the job postings', want: '/jobs' },
  { start: 'https://www.gnu.org/', goal: 'read about the philosophy', want: '/philosophy' },
  { start: 'https://www.gnu.org/', goal: 'lee sobre la filosofía', lang: 'es', want: '/philosophy' },
  { start: 'https://www.python.org/', goal: 'downlods', want: '/downloads' },
  { start: 'https://www.python.org/', goal: 'documentation', want: 'doc' },
  { start: 'https://www.openstreetmap.org/', goal: 'how do I get help', want: '/help' },
  { start: 'https://developer.mozilla.org/en-US/', goal: 'learn about CSS', want: '/CSS' },
  { start: 'https://www.gov.uk/', goal: 'I need a passport', want: 'passport' },
];

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-chrome-'));
const chrome = spawn(['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/'), [`--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1200,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());

let page = null;
for (let i = 0; i < 40 && !page; i++) {
  await sleep(500);
  page = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null);
}
if (!page) throw new Error('Chrome did not start');

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0, blocked = 0;
const waiting = new Map(), listeners = [];
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const i = ++id;
  const timer = setTimeout(() => { waiting.delete(i); reject(new Error(`${method} timed out`)); }, 20000);
  waiting.set(i, (d) => { clearTimeout(timer); if (d.error) reject(new Error(`${method}: ${d.error.message}`)); else resolve(d.result); });
  ws.send(JSON.stringify({ id: i, method, params }));
});
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id) { waiting.get(d.id)?.(d); waiting.delete(d.id); return; }
  if (d.method === 'Fetch.requestPaused') {
    const read = ['GET', 'HEAD', 'OPTIONS'].includes(d.params.request.method);
    if (!read) blocked += 1;
    send(read ? 'Fetch.continueRequest' : 'Fetch.failRequest', { requestId: d.params.requestId, ...(read ? {} : { errorReason: 'BlockedByClient' }) }).catch(() => {});
    return;
  }
  for (const f of listeners) f({}, d.method, d.params);
};
await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('no connection to Chrome')); });
for (const domain of ['Runtime', 'Page', 'DOM']) await send(`${domain}.enable`);
await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
await send('Emulation.setFocusEmulationEnabled', { enabled: true });

await send('Page.navigate', { url: ERRANDS[0].start }).catch(() => {});
await sleep(6000);

let asks = 0;
const ask = async (model, prompt, { tokens = 8 } = {}) => {
  asks += 1;
  const r = await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model, prompt, stream: false, options: { temperature: 0, num_predict: tokens } }) });
  return String((await r.json()).response).trim();
};

const driver = cdpDriver({ sendCommand: send, on: (_name, f) => listeners.push(f) });
const realClick = driver.click.bind(driver);
let chosen = null;
driver.click = async (at) => {
  // what is under the point, not what the finder called it: some finders give only a position
  const hit = (await send('Runtime.evaluate', { expression: `(() => { const e = document.elementFromPoint(${Number(at.x)}, ${Number(at.y)}); const a = e && e.closest('a[href]'); return a ? (a.textContent || a.getAttribute('aria-label') || a.href).trim().slice(0, 60) : null; })()`, returnByValue: true })).result.value;
  if (hit === null) throw new Error(`refused: ${JSON.stringify(at.text || '')} is not a link`);
  chosen = hit;
  return realClick(at);
};
driver.dismiss = async () => false;   // no banner is ever accepted or closed for the person
const url = async () => (await send('Runtime.evaluate', { expression: 'location.href', returnByValue: true })).result.value;

const SET = process.env.ERRANDS_FILE ? JSON.parse(fs.readFileSync(process.env.ERRANDS_FILE, 'utf8')) : ERRANDS;
for (const round of ARM !== 'agent' || process.env.ERRANDS_FILE ? [1] : [1, 2]) {
  let right = 0;
  console.log(`\nROUND ${round}`);
  for (const e of SET) {
    const t0 = Date.now(), before = asks;
    const held = [];
    let why = '', at = '';
    chosen = null;
    let nomination;
    try {
      await send('Page.navigate', { url: e.start }).catch(() => {});   // a slow site is waited for, not given up on
      await sleep(5000);
      await driver.think(`errand: ${e.goal}`).catch(() => {});
      const hints = loadHints(HINTS, fs), negatives = loadRejects(HINTS, fs);
      const agent = makeAgent({ driver, smart: { ask }, hints, negatives, attempts: 2, backoffMs: 500, learn: (x) => held.push(x), reject: (x) => saveReject(HINTS, fs, x) });
      const from = await url();
      if (picker) {
        const links = (await send('Runtime.evaluate', { returnByValue: true, expression: `[...document.querySelectorAll('a[href]')].map((a, i) => { const r = a.getBoundingClientRect(), c = getComputedStyle(a); if (r.width < 3 || r.height < 3 || c.visibility === 'hidden') return null; return { i, text: (a.textContent || a.getAttribute('aria-label') || a.title || '').trim().slice(0, 80), href: a.href }; }).filter(Boolean)` })).result.value;
        const { pick, top, read } = await picker.choose(e.goal, e.lang || 'en', links);
        if (read) console.log(`       reads: about [${read.about}] act [${read.acts}] roles [${read.roles}]`);
        if (pick === null) {
          why = top.length ? `would ask: ${top.map((t) => t.text || t.href).join(' / ').slice(0, 120)}` : 'would ask: no link shares a word';
          if (top.length > 1) {
            const said = await (await import('./model-tie.mjs')).nominate(e.goal, top);
            nomination = said.nominated ? { text: said.nominated.text, right: said.nominated.href.includes(e.want) } : { text: null };
            console.log(`       tie: the model nominates ${JSON.stringify(nomination.text)}${nomination.right ? ' (that is the right one)' : ''}; not pressed`);
          }
        }
        else {
          const at = (await send('Runtime.evaluate', { returnByValue: true, expression: `(() => { const a = document.querySelectorAll('a[href]')[${links[pick].i}]; a.scrollIntoView({ block: 'center' }); const r = a.getClientRects()[0]; return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()` })).result.value;
          await driver.spotlight(at, `${e.goal} -> ${links[pick].text}`).catch(() => {});
          await sleep(800);
          await driver.click(at);
        }
      } else await Promise.race([
        agent.pick(e.goal, { expect: (after, { before: b, opened }) => opened || after !== b }),
        sleep(60000).then(() => { throw new Error('gave up after 60 s'); }),
      ]);
      await sleep(2500);
      at = await url();
      if (at === from) why = 'the address did not change';
    } catch (err) { why = String(err.message || err).slice(0, 160); at = await url().catch(() => ''); }
    const ok = at.includes(e.want) && !(e.not && at.includes(e.not));
    if (ok) { right += 1; for (const x of held) saveHint(HINTS, fs, x); }
    const row = { arm: ARM, set: process.env.ERRANDS_FILE ? 'fresh' : 'dev', round, goal: e.goal, start: e.start, ok, chose: chosen, at, asked: asks - before, seconds: Math.round((Date.now() - t0) / 1000), why, nomination, at_time: new Date().toISOString() };
    fs.appendFileSync(OUT, `${JSON.stringify(row)}\n`);
    console.log(`  ${ok ? 'ok  ' : 'MISS'} ${e.goal.padEnd(32)} pressed ${JSON.stringify(chosen)}  model:${row.asked}  ${row.seconds}s${ok ? '' : `  -> ${why || at}`}`);
  }
  console.log(`${ARM} round ${round}: ${right} of ${SET.length} right; non-GET requests refused so far: ${blocked}`);
}
ws.close();
chrome.kill();
process.exit(0);
