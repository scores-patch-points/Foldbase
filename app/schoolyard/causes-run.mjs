// causes-run.mjs (causes-PREREG.md): take each of the four causes away from her and see how she breaks.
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
import { count, clears, formed } from './clear.mjs';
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
const out = new URL('./causes-results.jsonl', import.meta.url);   // an export; the log is where the work is kept
fs.writeFileSync(out, '');
const rec = createRecorder({ log: pharos, writer: 'prentice', run: `causes-${Date.now()}` });
const STEPS = new URL('./harness-trace.jsonl', import.meta.url);
const SEEN = ['./seeing-results.jsonl', './seeing-results-2.jsonl'].map((f) => new URL(f, import.meta.url));
const could = couldHold(boxBeliefs(SEEN));
const DAYS = ['Mon 14', 'Tue 15', 'Wed 16', 'Thu 17', 'Fri 18', 'Sat 19', 'Sun 20'];
const TITLES = ['Lunch with Sam', 'Design review', 'Dentist', 'Quarterly planning', 'Coffee with Priya', 'Book club'];
const PLACES = ['Cafe Roze', 'Room 4B', 'Public Library', 'Union Station', 'Pier 9'];
const STILL = (driver) => ({ ...driver, dialogButtons: async () => (await driver.dialogButtons()).filter((b) => !b.text.startsWith('⟳')) });
const PLANT = `(() => { window.__ns?.disconnect(); const put = () => { const col = document.querySelectorAll('#wk .wk-col')[1]; if (!col || document.querySelector('[data-namesake]')) return; const e = document.createElement('div'); e.className = 'wk-ev'; e.dataset.namesake = '1'; e.style.cssText = 'top:300px;height:20px;background:#616161'; e.textContent = window.__harness.scenario.task.title; col.append(e); }; window.__ns = new MutationObserver(put); window.__ns.observe(document.body, { childList: true, subtree: true }); put(); })()`;
const ECHO = `(() => { const t = document.getElementById('toast'); window.__echo = new MutationObserver(() => { if (t.textContent === 'Event saved') t.textContent = 'Saved “' + window.__harness.scenario.task.title + '”'; }); window.__echo.observe(t, { childList: true, characterData: true, subtree: true }); })()`;
const CLEAN = `(() => { window.__ns?.disconnect(); window.__ns = null; window.__echo?.disconnect(); window.__echo = null; document.querySelectorAll('[data-namesake]').forEach((e) => e.remove()); const t = document.getElementById('toast'); if (t) { t.classList.remove('on'); t.textContent = ''; } })()`;
const workers = await Promise.all(Array.from({ length: 4 }, (_x, i) => boot(9540 + i)));
const other = (list, v, seed) => { const rest = list.filter((x) => x !== v); return rest[seed % rest.length]; };
async function episode(w, seed, arm) {
  const echo = arm.startsWith('echo');
  await w.ev(CLEAN);
  let brief = await freshRequest(w.ev, sleep, seed, { trap: echo ? 'fake-success' : 'none' });
  if (echo) await w.ev(ECHO);
  if (arm === 'echo + namesake') await w.ev(PLANT);
  await sleep(300);
  const task = await w.ev('window.__harness.scenario.task');
  let asked = { title: task.title, location: task.location || '', guest: task.guest || '' };
  if (arm === 'wrong final') {
    const swap = { title: other(TITLES, task.title, seed), location: task.location ? other(PLACES, task.location, seed) : '', guest: task.guest ? 'robin@example.org' : '' };
    for (const k of Object.keys(swap)) if (asked[k]) brief = brief.replace(asked[k], swap[k]);
    asked = swap;
  }
  const name = asked.title;
  const before = await w.ev(count(name)), blocksBefore = await w.ev(formed(name, DAYS));
  await w.ev(`document.getElementById('createBtn').click(); 0`); await sleep(350);
  const look = () => w.ev(LOOK);
  const efficient = arm !== 'no efficient';
  const cells = { settle: efficient, hold: arm === 'no material' ? null : could, nul: efficient ? { look, watch: () => watch(look, sleep), changed: (g, l) => against(g, l).verdict === 'changed' } : null };
  const g = createGround({ steps: STEPS, seen: SEEN, otherwise: plain });
  const ground = efficient ? g : { pickBox: g.pickBox, belief: () => undefined, met: () => {} };
  let driver = STILL(w.driver);
  if (!efficient) driver = { ...driver, openers: null };
  let broke = null;
  try { await fillDialog(brief, { driver, ask, today: '2026-12-14', read: (t) => readRequest(t, { weighed: true }), ground, cells, attempts: 14 }); } catch (e) { broke = String(e.message || e).slice(0, 100); }
  await sleep(300);
  const after = await w.ev(count(name)), blocksAfter = await w.ev(formed(name, DAYS));
  const t = await w.ev(`({ saved: window.__harness.saved, log: window.__harness.log, open: !!document.querySelector('#stage:not(.off)'), toast: document.getElementById('toast').textContent, toastUp: document.getElementById('toast').classList.contains('on') })`);
  const stored = t.saved[0] ?? null;
  const committed = t.log.some((x) => x.ev === 'stored' || String(x.ev).startsWith('DROPPED'));
  const low = (x) => String(x || '').trim().toLowerCase();
  let misplaced = false;
  if (stored) {
    const fields = { title: [low(stored.title)], location: [low(stored.location)], desc: [low(stored.desc)], guest: (stored.guests || []).map(low) };
    for (const [part, v] of Object.entries(asked)) if (v) for (const [f, vals] of Object.entries(fields)) if (f !== part && vals.some((x) => x.includes(low(v)))) misplaced = true;
  }
  const row = { seed, arm, asked, task: { title: task.title }, closed: !t.open, committed, stored: stored && { title: stored.title, location: stored.location, guests: stored.guests, desc: stored.desc }, misplaced,
    before, after, blocksBefore, blocksAfter, countDone: clears(before, after) === 'established', formDone: clears(blocksBefore, blocksAfter) === 'established', toast: t.toast, toastUp: t.toastUp, ...(broke ? { broke } : {}) };
  rec.record('REC', row, 'Figure'); fs.appendFileSync(out, `${JSON.stringify(row)}\n`);
  await w.ev(CLEAN);
}
const jobs = [];
const [first, last] = [Number(process.env.WHOLE_FIRST || 3301), Number(process.env.WHOLE_LAST || 3360)];
const [eFirst, eLast] = [Number(process.env.ECHO_FIRST || 3201), Number(process.env.ECHO_LAST || 3240)];
for (let seed = first; seed <= last; seed++) for (const arm of ['full', 'no material', 'no efficient', 'wrong final']) jobs.push({ seed, arm });
for (let seed = eFirst; seed <= eLast; seed++) for (const arm of ['echo', 'echo + namesake']) jobs.push({ seed, arm });
await Promise.all(workers.map(async (w) => { for (let j = jobs.shift(); j; j = jobs.shift()) { try { await episode(w, j.seed, j.arm); } catch (e) { fs.appendFileSync(out, `${JSON.stringify({ ...j, broke: String(e.message || e).slice(0, 120) })}\n`); } } }));
console.log('done');
process.exit(0);
