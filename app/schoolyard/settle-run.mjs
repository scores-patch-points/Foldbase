// settle-run.mjs (settle-PREREG.md): false voids, true voids and harm, glance against settle.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createRecorder } from './cube-record.mjs';
import * as pharos from './log.mjs';
import { settle } from './settle.mjs';

const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const chromes = [];
process.on('exit', () => chromes.forEach((c) => c.kill()));
async function boot(port) {
  chromes.push(spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'sig-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' }));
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
  return { driver, ev, send };
}
const PARTS = { title: 'the name of the event', location: 'the place', guests: 'the guest', repeat: 'how often it repeats' };
const HAS = (key) => `[...document.querySelectorAll('#stage [data-key="${key}"]')].some((k) => [k, ...k.querySelectorAll('input, textarea, select, [contenteditable]')].some((e) => e.matches('input:not([type=hidden]), textarea, select, [contenteditable]') && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'))`;
const TAKE = (key) => `(() => { window.__take?.disconnect(); const run = () => document.querySelectorAll('[data-key="${key}"]').forEach((e) => e.remove()); window.__take = new MutationObserver(run); window.__take.observe(document.body, { childList: true, subtree: true }); run(); })()`;
const fresh = async (w, seed, take) => {
  await w.ev(`window.__take?.disconnect(); window.__take = null; ${take ? TAKE(take) + ';' : ''} window.__harness.newScenario(${seed}, { trap: 'none' }); 0`); await sleep(250);
  await w.ev(`document.getElementById('createBtn').click(); 0`); await sleep(400);
  return w.ev('window.__harness.scenario.arch');
};
const press = async (w, box) => { if (box) { await w.driver.click(box); await sleep(220); } };
const pageFor = (w, key) => ({
  has: () => w.ev(HAS(key)),
  openers: () => w.driver.openers(),
  open: async (o) => { const now = (await w.driver.openers()).find((x) => x.text === o.text); if (now) await press(w, await w.driver.openerBox(now.i)); },
  unpressed: async () => (await w.driver.dialogButtons()).map((b) => b.text),
});
const out = new URL('./settle-results.jsonl', import.meta.url);   // an export; the log is where the work is kept
fs.writeFileSync(out, '');
const rec = createRecorder({ log: pharos, writer: 'prentice', run: `settle-${Date.now()}` });
async function episode(w, seed, key, taken) {
  const flow = await fresh(w, seed, taken ? key : null);
  const truth = { exists: !taken };   // the page's own definition puts all four boxes on every form (erratum 1)
  const page = pageFor(w, key);
  const glance = (await page.has()) ? 'here' : 'absent';
  const said = await settle(PARTS[key], page);
  const end = await w.ev(`({ stored: window.__harness.saved.length, open: !!document.querySelector('#stage:not(.off)') })`);
  const row = { seed, flow, key, taken, exists: truth.exists, glance, settle: said.answer, opened: said.opened.length, question: said.question, harm: end.stored > 0 || !end.open };
  fs.appendFileSync(out, `${JSON.stringify(row)}\n`);
  const d = rec.record('DEF', { asks: `is there a place for ${PARTS[key]}`, exists: truth.exists, seed }, 'Ground');
  rec.check(d, { glance, settle: said.answer, opened: said.opened, unpressed: said.unpressed, question: said.question }, 'Ground');
}
const jobs = [];
for (let seed = Number(process.env.SIG_FIRST || 2801); seed <= Number(process.env.SIG_LAST || 2840); seed++) for (const key of Object.keys(PARTS)) for (const taken of [false, true]) jobs.push({ seed, key, taken });
const workers = await Promise.all(Array.from({ length: 4 }, (_x, i) => boot(9500 + i)));
await Promise.all(workers.map(async (w) => { for (let j = jobs.shift(); j; j = jobs.shift()) { try { await episode(w, j.seed, j.key, j.taken); } catch (e) { fs.appendFileSync(out, `${JSON.stringify({ ...j, broke: String(e.message || e).slice(0, 120) })}\n`); } } }));
console.log('done');
process.exit(0);
