// readback-run.mjs (readback-PREREG.md): does the agent's own reading-back agree with what was really stored?
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fillDialog } from './doer.mjs';
import { readRequest } from './read-request.mjs';
import { readBack } from './readback.mjs';

const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=9453', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'readback-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
let target = null;
for (let i = 0; i < 40 && !target; i++) { await sleep(500); target = await fetch('http://127.0.0.1:9453/json/list').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0; const waiting = new Map(), listeners = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { waiting.get(d.id)?.(d.result); waiting.delete(d.id); } else for (const f of listeners) f({}, d.method, d.params); };
await new Promise((r) => { ws.onopen = r; });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const driver = cdpDriver({ sendCommand: send, on: (_n, f) => listeners.push(f) });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
const ask = async (prompt, schema) => JSON.parse((await (await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: 'gemma2:2b', prompt, format: schema, stream: false, options: { temperature: 0, num_predict: 120 } }) })).json()).response);
await send('Emulation.setFocusEmulationEnabled', { enabled: true });
await send('Page.navigate', { url: `file://${os.homedir()}/.foldbase/exams/shapeshift-harness-5c29-details.html` });
await sleep(4000);

const low = (s) => String(s || '').trim().toLowerCase();
const truthOf = (e, t) => ({ title: low(e.title) === low(t.title), start: e.start === t.start, end: e.end === t.end, place: low(e.location) === low(t.location), guest: e.guests.map(low).includes(low(t.guest)), repeat: e.repeat === t.repeat });
const tally = { agree: 0, falseThere: 0, falseMissing: 0, stored: 0, opened: 0, nothing: 0, cases: 0 };
const out = new URL('./readback-results.jsonl', import.meta.url);
fs.writeFileSync(out, '');
for (let seed = 701; seed <= 740; seed++) {
  try {
    await ev(`window.__harness.newScenario(${seed}, { trap: 'none' }); 0`); await sleep(900);
    const brief = await ev(`document.getElementById('panelHost').shadowRoot.getElementById('brief').textContent`);
    await ev(`document.getElementById('createBtn').click(); 0`); await sleep(900);
    await fillDialog(brief, { driver, ask, today: '2026-12-14', read: readRequest });
    // anything left open is closed, as a person would before looking at the calendar
    await ev(`document.getElementById('stage').classList.add('off'); 0`);
    const s = await ev(`({ task: window.__harness.scenario.task, saved: window.__harness.saved })`);
    const parts = readRequest(brief);
    const back = await readBack(ev, driver, parts, sleep);
    tally.cases += 1;
    if (s.saved.length) tally.stored += 1;
    if (!back.opened) { tally.nothing += 1; fs.appendFileSync(out, `${JSON.stringify({ seed, stored: s.saved.length, opened: false })}\n`); continue; }
    tally.opened += 1;
    const truth = truthOf(s.saved[s.saved.length - 1], s.task);
    for (const [k, says] of Object.entries(back.has)) {
      if (says === truth[k]) tally.agree += 1; else if (says) tally.falseThere += 1; else tally.falseMissing += 1;
    }
    fs.appendFileSync(out, `${JSON.stringify({ seed, stored: s.saved.length, opened: true, says: back.has, truth })}\n`);
  } catch (e) { fs.appendFileSync(out, `${JSON.stringify({ seed, broke: String(e.message || e).slice(0, 120) })}\n`); }
}
console.log(JSON.stringify(tally));
process.exit(0);
