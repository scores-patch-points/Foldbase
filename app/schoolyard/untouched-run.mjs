// untouched-run.mjs (untouched-PREREG.md): false alarms and catches, on the page as it is and on one that moves by itself.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createRecorder } from './cube-record.mjs';
import * as pharos from './log.mjs';
import { LOOK, watch, against } from './untouched.mjs';

const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const chromes = [];
process.on('exit', () => chromes.forEach((c) => c.kill()));
async function boot(port) {
  chromes.push(spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'nul-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' }));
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
  await send('Page.navigate', { url: `file://${os.homedir()}/.foldbase/exams/shapeshift-harness-5c29-details.html` });
  await sleep(3500);
  return { driver, ev, send };
}
const MOVE = `(() => { if (window.__moving) return; window.__moving = 1; const c = document.createElement('div'); c.style.cssText = 'position:fixed;left:4px;bottom:4px;font:11px sans-serif;pointer-events:none'; const s = c.cloneNode(); s.style.bottom = '20px'; document.body.append(c, s); let n = 0; setInterval(() => { c.textContent = new Date().toISOString(); s.textContent = ['Syncing', 'Up to date', 'Checking'][n++ % 3]; }, 100); })()`;
const BLANK = `(() => { for (let y = innerHeight - 40; y > 60; y -= 37) for (let x = innerWidth - 40; x > 60; x -= 53) { const e = document.elementFromPoint(x, y); if (e && !e.closest('#panelHost, button, a, input, select, textarea, label, summary, [role=button], [onclick], [tabindex]') && getComputedStyle(e).cursor !== 'pointer') return { x, y }; } return null; })()`;
const DISMISS = ['Cancel', 'Close', 'Discard', 'Never mind'];   // to make the round trip happen; never used to judge
const open = async (w) => { await w.ev(`document.getElementById('createBtn').click(); 0`); await sleep(450); };
const EPISODES = {
  wait: { truth: 'untouched', act: async () => { await sleep(2000); return true; } },
  blank: { truth: 'untouched', act: async (w) => { const at = await w.ev(BLANK); if (!at) return false; for (const type of ['mousePressed', 'mouseReleased']) await w.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 }); await sleep(450); return true; } },
  'round trip': { truth: 'untouched', act: async (w) => { await open(w); const b = (await w.driver.dialogButtons()).find((x) => DISMISS.includes(x.text)); if (!b) return false; await w.driver.click(await w.driver.buttonBox(b.i)); await sleep(500); return !(await w.driver.windowOpen()); } },
  open: { truth: 'changed', act: async (w) => { await open(w); return !!(await w.driver.windowOpen()); } },
  type: { truth: 'changed', act: async (w) => { await open(w); const c = (await w.driver.controls()).find((x) => ['text', 'textarea', ''].includes(x.type || '') && !x.value); if (!c) return false; return !!(await w.driver.set(c.i, 'Dentist appointment')); } },
};
const out = new URL('./untouched-results.jsonl', import.meta.url);   // an export; the log is where the work is kept
fs.writeFileSync(out, '');
const rec = createRecorder({ log: pharos, writer: 'prentice', run: `untouched-${Date.now()}` });
async function episode(w, page, seed, kind) {
  await w.send('Page.reload'); await sleep(900);
  for (let i = 0; i < 20 && !(await w.ev(`!!window.__harness`)); i++) await sleep(250);
  await w.ev(`window.__harness.newScenario(${seed}, { trap: 'none' }); 0`); await sleep(350);
  if (page === 'moving') { await w.ev(MOVE); await sleep(350); }
  const look = () => w.ev(LOOK);
  const before = await look();
  const ground = await watch(look, sleep);
  let did = false, broke = null;
  try { did = await EPISODES[kind].act(w); } catch (e) { broke = String(e.message || e).slice(0, 100); }
  const after = await look();
  const seen = against(ground, after);
  const row = { page, seed, kind, truth: EPISODES[kind].truth, ...(broke ? { broke } : did ? { ground: seen.verdict, naive: JSON.stringify(before) === JSON.stringify(after) ? 'untouched' : 'changed', restless: ground.restless.size, sample: [...seen.appeared.slice(0, 2), ...seen.gone.slice(0, 1), ...seen.differs.slice(0, 1).map((d) => `${d.was} -> ${d.is}`)] } : { skipped: true }) };
  fs.appendFileSync(out, `${JSON.stringify(row)}\n`);
  if (did && !broke) { const d = rec.record('DEF', { expects: EPISODES[kind].truth, episode: kind, page, seed }, 'Ground'); rec.check(d, { said: seen.verdict, restless: ground.restless.size }, 'Ground'); }
}
const LAST = Number(process.env.NUL_LAST || 2740);
const jobs = [];
for (let seed = Number(process.env.NUL_FIRST || 2701); seed <= LAST; seed++) for (const page of ['as it is', 'moving']) for (const kind of Object.keys(EPISODES)) jobs.push({ page, seed, kind });
const workers = await Promise.all(Array.from({ length: 4 }, (_x, i) => boot(9490 + i)));
await Promise.all(workers.map(async (w) => { for (let j = jobs.shift(); j; j = jobs.shift()) { try { await episode(w, j.page, j.seed, j.kind); } catch (e) { fs.appendFileSync(out, `${JSON.stringify({ ...j, broke: String(e.message || e).slice(0, 100) })}\n`); } } }));
console.log('done');
process.exit(0);
