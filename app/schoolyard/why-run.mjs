// why-run.mjs: where the names, places and guests go. Diagnosis only, on pages already used (REUSED), with the page's own redesign buttons hidden.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { home } from './env.mjs';
import { createRecorder } from './cube-record.mjs';
import { fillDialog } from './doer.mjs';
import { readRequest } from './read-request.mjs';
import { choose } from './box-choose.mjs';
import { createGround } from './ground.mjs';
import { LOOK, watch, against } from './untouched.mjs';
import { freshRequest } from './fresh-request.mjs';
import { couldHold } from './could-hold.mjs';
import { boxBeliefs } from './past.mjs';
import * as pharos from './log.mjs';

const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const WORKERS = Number(process.env.CONSEQ_WORKERS || 4);
const chromes = [];
process.on('exit', () => chromes.forEach((c) => c.kill()));
// one browser per worker: pages are independent, so they run side by side
async function boot(port) {
  const chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'conseq-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
  chromes.push(chrome);
  let target = null;
  for (let i = 0; i < 40 && !target; i++) { await sleep(500); target = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0; const waiting = new Map(), listeners = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { waiting.get(d.id)?.(d.result); waiting.delete(d.id); } else for (const f of listeners) f({}, d.method, d.params); };
  await new Promise((r) => { ws.onopen = r; });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const driver = cdpDriver({ sendCommand: send, on: (_n, f) => listeners.push(f) });
  const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.navigate', { url: `file://${os.homedir()}/.foldbase/exams/shapeshift-harness-5c29.html` });
  await sleep(3500);
  return { driver, ev, send, filling: null };
}

const memo = new Map();
const ask = async (prompt, schema) => {
  if (!memo.has(prompt)) memo.set(prompt, JSON.parse((await (await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: 'gemma2:2b', prompt, format: schema, stream: false, options: { temperature: 0, num_predict: 120 } }) })).json()).response));
  return memo.get(prompt);
};
const plain = async (part, fields) => { const i = await choose(part, fields, ask); return i < 0 ? null : fields[i]; };
const low = (s) => String(s || '').trim().toLowerCase();
const exact = (e, t) => low(e.title) === low(t.title) && e.date === t.date && e.start === t.start && e.end === t.end && low(e.location) === low(t.location) && (t.guest ? e.guests.length === 1 && low(e.guests[0]) === low(t.guest) : !e.guests.length) && e.repeat === t.repeat;
const leftOut = (e, t) => { const asked = ['title', 'location', 'guest'].filter((k) => t[k]); if (!e) return [asked.length, asked.length]; return [asked.filter((k) => !(k === 'guest' ? e.guests.map(low).includes(low(t.guest)) : low(e[k]) === low(t[k]))).length, asked.length]; };
const out = new URL('./why-results.jsonl', import.meta.url);
fs.writeFileSync(out, '');
const STEPS = new URL('./harness-trace.jsonl', import.meta.url);
const SEEN = ['./seeing-results.jsonl', './seeing-results-2.jsonl'].map((f) => new URL(f, import.meta.url));
const workers = await Promise.all(Array.from({ length: 4 }, (_x, i) => boot(9520 + i)));
const could = couldHold(boxBeliefs(SEEN));
const KEYS = { title: 'title', location: 'location', guest: 'guests' };
async function trial(w, seed) {
  const brief = await freshRequest(w.ev, sleep, seed);
  await w.ev(`document.getElementById('createBtn').click(); 0`); await sleep(350);
  const puts = [], seenKeys = new Set();
  const inView = () => w.ev(`[...new Set([...document.querySelectorAll('#stage [data-key]')].filter((k) => [...k.querySelectorAll('input, textarea, select')].some((e) => e.getClientRects().length)).map((k) => k.dataset.key))]`);
  const driver = {
    ...w.driver,
    async dialogButtons() { return (await w.driver.dialogButtons()).filter((b) => !b.text.startsWith('⟳')); },
    async controls() { for (const k of await inView()) seenKeys.add(k); return w.driver.controls(); },
    async set(i, v) {
      const key = await w.ev(`document.querySelector('[data-fb-control="${Number(i)}"]')?.closest('[data-key]')?.dataset.key || 'no-key'`);
      const took = await w.driver.set(i, v);
      puts.push({ v: String(v), key, took: !!took, seen: [...seenKeys] });
      return took;
    },
  };
  const look = () => w.ev(LOOK);
  const cells = { settle: true, hold: could, nul: { look, watch: () => watch(look, sleep), changed: (g, l) => against(g, l).verdict === 'changed' } };
  const ground = createGround({ steps: STEPS, seen: SEEN, otherwise: plain });
  try { await fillDialog(brief, { driver, ask, today: '2026-12-14', read: readRequest, ground, cells, attempts: 14 }); } catch (e) { fs.appendFileSync(out, `${JSON.stringify({ seed, broke: String(e.message || e).slice(0, 100) })}\n`); return; }
  const t = await w.ev(`({ task: window.__harness.scenario.task, saved: window.__harness.saved, flow: window.__harness.scenario.arch })`), e = t.saved[0];
  const read = readRequest(brief), READ = { title: read.title, location: read.place, guest: read.guest };
  const parts = [];
  for (const k of ['title', 'location', 'guest']) {
    const want = t.task[k]; if (!want) continue;
    let why;
    const mine = puts.filter((p) => p.took && low(p.v) === low(want)), right = mine.filter((p) => p.key === KEYS[k]);
    if (!e) why = 'no event saved';
    else if (k === 'guest' ? e.guests.map(low).includes(low(want)) : low(e[k]) === low(want)) why = 'right';
    else if (!mine.length) why = READ[k] && low(READ[k]) === low(want) ? 'read right, never typed' : 'misread the request';
    else if (right.length) why = 'typed in the right box, lost before saving';
    else why = mine[0].seen.includes(KEYS[k]) ? 'its box was in view, chose another' : 'typed before its box had appeared';
    parts.push({ part: k, want, read: READ[k] ?? null, why, boxes: [...new Set(mine.map((p) => p.key))] });
  }
  fs.appendFileSync(out, `${JSON.stringify({ seed, flow: t.flow, saved: !!e, parts })}\n`);
}
const jobs = [];
for (let seed = 3001; seed <= 3080; seed++) jobs.push(seed);
await Promise.all(workers.map(async (w) => { for (let seed = jobs.shift(); seed !== undefined; seed = jobs.shift()) { try { await trial(w, seed); } catch (e) { fs.appendFileSync(out, `${JSON.stringify({ seed, broke: String(e.message || e).slice(0, 120) })}\n`); } } }));
console.log('done');
process.exit(0);
