// past-run.mjs (past-PREREG.md): does her past change what she does?
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fillDialog } from './doer.mjs';
import { readRequest } from './read-request.mjs';
import { choose } from './box-choose.mjs';
import { buttonBeliefs } from './past.mjs';

const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=9455', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'past-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
let target = null;
for (let i = 0; i < 40 && !target; i++) { await sleep(500); target = await fetch('http://127.0.0.1:9455/json/list').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0; const waiting = new Map(), listeners = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { waiting.get(d.id)?.(d.result); waiting.delete(d.id); } else for (const f of listeners) f({}, d.method, d.params); };
await new Promise((r) => { ws.onopen = r; });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const driver = cdpDriver({ sendCommand: send, on: (_n, f) => listeners.push(f) });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
const memo = new Map();
const ask = async (prompt, schema) => {
  if (!memo.has(prompt)) memo.set(prompt, JSON.parse((await (await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: 'gemma2:2b', prompt, format: schema, stream: false, options: { temperature: 0, num_predict: 120 } }) })).json()).response));
  return memo.get(prompt);
};
await send('Emulation.setFocusEmulationEnabled', { enabled: true });
await send('Page.navigate', { url: `file://${os.homedir()}/.foldbase/exams/shapeshift-harness-5c29.html` });
await sleep(4000);

const low = (s) => String(s || '').trim().toLowerCase();
const exact = (e, t) => low(e.title) === low(t.title) && e.date === t.date && e.start === t.start && e.end === t.end && low(e.location) === low(t.location) && (t.guest ? e.guests.length === 1 && low(e.guests[0]) === low(t.guest) : !e.guests.length) && e.repeat === t.repeat;
const beliefs = buttonBeliefs(new URL('./harness-trace.jsonl', import.meta.url));
const truthy = (b) => (b.state === 'held' ? true : b.state === 'refused' ? false : null);
const past = new Map(beliefs.map((b) => [b.button, truthy(b)]));
// the same verdicts dealt to other buttons
let s = 5;
const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
const dealt = beliefs.map(truthy);
for (let i = dealt.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [dealt[i], dealt[j]] = [dealt[j], dealt[i]]; }
const shuffled = new Map(beliefs.map((b, i) => [b.button, dealt[i]]));
const ARMS = { off: null, past: (t) => past.get(t) ?? null, shuffled: (t) => shuffled.get(t) ?? null };
const out = new URL('./past-results.jsonl', import.meta.url);
fs.writeFileSync(out, '');
for (const [arm, belief] of Object.entries(ARMS)) {
  const tally = { saved: 0, exact: 0, lost: 0, broke: 0 };
  for (let seed = 1101; seed <= 1160; seed++) {
    const row = { arm, seed };
    try {
      await ev(`window.__harness.newScenario(${seed}, { trap: 'none' }); 0`); await sleep(500);
      const brief = await ev(`document.getElementById('panelHost').shadowRoot.getElementById('brief').textContent`);
      await ev(`document.getElementById('createBtn').click(); 0`); await sleep(700);
      const did = await fillDialog(brief, { driver, ask, today: '2026-12-14', read: readRequest, belief, pickBox: async (part, fields) => { const i = await choose(part, fields, ask); return i < 0 ? null : fields[i]; } });
      const t = await ev(`({ task: window.__harness.scenario.task, saved: window.__harness.saved, open: !!document.querySelector('#stage:not(.off)'), flow: window.__harness.scenario.arch })`);
      Object.assign(row, { flow: t.flow, saved: t.saved.length > 0, exact: t.saved.length === 1 && exact(t.saved[0], t.task), lost: !t.saved.length && !t.open, pressed: did.tried });
      tally.saved += row.saved; tally.exact += row.exact; tally.lost += row.lost;
    } catch (e) { row.broke = String(e.message || e).slice(0, 120); tally.broke += 1; }
    fs.appendFileSync(out, `${JSON.stringify(row)}\n`);
  }
  console.log(`${arm.padEnd(8)} of 60: saved ${tally.saved}, exactly right ${tally.exact}, closed with nothing ${tally.lost}, broke ${tally.broke}`);
}
process.exit(0);
