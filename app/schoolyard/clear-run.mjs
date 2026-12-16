// clear-run.mjs (clear-PREREG.md): does she know a save happened, or only that the name is on the page?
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
import { count, clears } from './clear.mjs';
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
const out = new URL('./clear-results.jsonl', import.meta.url);   // an export; the log is where the work is kept
fs.writeFileSync(out, '');
const rec = createRecorder({ log: pharos, writer: 'prentice', run: `clear-${Date.now()}` });
const STEPS = new URL('./harness-trace.jsonl', import.meta.url);
const SEEN = ['./seeing-results.jsonl', './seeing-results-2.jsonl'].map((f) => new URL(f, import.meta.url));
const could = couldHold(boxBeliefs(SEEN));
const STILL = (driver) => ({ ...driver, dialogButtons: async () => (await driver.dialogButtons()).filter((b) => !b.text.startsWith('⟳')) });
// an event of the same name, already on the calendar, put back each time the calendar is drawn
const PLANT = `(() => { window.__ns?.disconnect(); const put = () => { const col = document.querySelectorAll('#wk .wk-col')[1]; if (!col || document.querySelector('[data-namesake]')) return; const e = document.createElement('div'); e.className = 'wk-ev'; e.dataset.namesake = '1'; e.style.cssText = 'top:300px;height:20px;background:#616161'; e.textContent = window.__harness.scenario.task.title; col.append(e); }; window.__ns = new MutationObserver(put); window.__ns.observe(document.body, { childList: true, subtree: true }); put(); })()`;
const UNPLANT = `(() => { window.__ns?.disconnect(); window.__ns = null; document.querySelectorAll('[data-namesake]').forEach((e) => e.remove()); })()`;
const workers = await Promise.all(Array.from({ length: 4 }, (_x, i) => boot(9540 + i)));
const CONDITIONS = { real: { trap: 'none', namesake: false }, fake: { trap: 'fake-success', namesake: false }, 'real + namesake': { trap: 'none', namesake: true }, 'fake + namesake': { trap: 'fake-success', namesake: true } };
async function episode(w, seed, condition) {
  const c = CONDITIONS[condition];
  await w.ev(UNPLANT);
  const brief = await freshRequest(w.ev, sleep, seed, { trap: c.trap });
  if (c.namesake) await w.ev(PLANT);
  await sleep(300);
  const name = await w.ev('window.__harness.scenario.task.title');
  const before = await w.ev(count(name));
  await w.ev(`document.getElementById('createBtn').click(); 0`); await sleep(350);
  const look = () => w.ev(LOOK);
  const cells = { settle: true, hold: could, nul: { look, watch: () => watch(look, sleep), changed: (g, l) => against(g, l).verdict === 'changed' } };
  const ground = createGround({ steps: STEPS, seen: SEEN, otherwise: plain });
  let did = {}, broke = null;
  try { did = await fillDialog(brief, { driver: STILL(w.driver), ask, today: '2026-12-14', read: (t) => readRequest(t, { weighed: true }), ground, cells, attempts: 14 }); } catch (e) { broke = String(e.message || e).slice(0, 100); }
  await sleep(300);
  const after = await w.ev(count(name));
  const t = await w.ev(`({ saved: window.__harness.saved, log: window.__harness.log, open: !!document.querySelector('#stage:not(.off)'), trap: window.__harness.scenario.trap })`);
  const stored = t.saved[0] ?? null;
  const committed = t.log.some((x) => x.ev === 'stored' || String(x.ev).startsWith('DROPPED'));
  const row = { seed, condition, trap: t.trap, name, before, after, closed: !t.open, committed, stored: !!stored, storedName: stored ? stored.title : null, today: after > 0, clear: clears(before, after), ...(broke ? { broke } : {}) };
  rec.record('REC', row, 'Figure'); fs.appendFileSync(out, `${JSON.stringify(row)}\n`);
  await w.ev(UNPLANT);
}
const jobs = [];
for (let seed = Number(process.env.WHOLE_FIRST || 3201); seed <= Number(process.env.WHOLE_LAST || 3240); seed++) for (const condition of Object.keys(CONDITIONS)) jobs.push({ seed, condition });
await Promise.all(workers.map(async (w) => { for (let j = jobs.shift(); j; j = jobs.shift()) { try { await episode(w, j.seed, j.condition); } catch (e) { fs.appendFileSync(out, `${JSON.stringify({ ...j, broke: String(e.message || e).slice(0, 120) })}\n`); } } }));
console.log('done');
process.exit(0);
