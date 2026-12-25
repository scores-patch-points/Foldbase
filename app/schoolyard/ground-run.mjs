// ground-run.mjs (ground-PREREG.md): does standing on her box beliefs change what she gets right?
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fillDialog } from './doer.mjs';
import { readRequest } from './read-request.mjs';
import { choose } from './box-choose.mjs';
import { buttonBeliefs, boxBeliefs, groundedBox } from './past.mjs';

const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=9460', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'past-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
let target = null;
for (let i = 0; i < 40 && !target; i++) { await sleep(500); target = await fetch('http://127.0.0.1:9460/json/list').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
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
const belief = (t) => past.get(t) ?? null;
const boxes = boxBeliefs(['./seeing-results.jsonl', './seeing-results-2.jsonl'].map((f) => new URL(f, import.meta.url)));
const plain = async (part, fields) => { const i = await choose(part, fields, ask); return i < 0 ? null : fields[i]; };
const ARMS = { past: plain, ground: groundedBox(boxes, plain) };
const out = new URL('./ground-results.jsonl', import.meta.url);
fs.writeFileSync(out, '');
for (const [arm, pickBox] of Object.entries(ARMS)) {
  const tally = { saved: 0, exact: 0, lost: 0, broke: 0 }, wrong = {};
  for (let seed = 1201; seed <= 1260; seed++) {
    const row = { arm, seed };
    try {
      await ev(`window.__harness.newScenario(${seed}, { trap: 'none' }); 0`); await sleep(500);
      const brief = await ev(`document.getElementById('panelHost').shadowRoot.getElementById('brief').textContent`);
      await ev(`document.getElementById('createBtn').click(); 0`); await sleep(700);
      const did = await fillDialog(brief, { driver, ask, today: '2026-12-14', read: readRequest, belief, pickBox });
      const t = await ev(`({ task: window.__harness.scenario.task, saved: window.__harness.saved, open: !!document.querySelector('#stage:not(.off)'), flow: window.__harness.scenario.arch })`);
      const e = t.saved[0], k = t.task;
      const parts = !e ? [] : [['title', low(e.title) === low(k.title)], ['date', e.date === k.date], ['start', e.start === k.start], ['end', e.end === k.end], ['location', low(e.location) === low(k.location)], ['guest', k.guest ? e.guests.length === 1 && low(e.guests[0]) === low(k.guest) : !e.guests.length], ['repeat', e.repeat === k.repeat]].filter((x) => !x[1]).map((x) => x[0]);
      for (const p of parts) wrong[p] = (wrong[p] || 0) + 1;
      Object.assign(row, { flow: t.flow, saved: t.saved.length > 0, exact: t.saved.length === 1 && exact(e, k), lost: !t.saved.length && !t.open, wrong: parts, pressed: did.tried });
      tally.saved += row.saved; tally.exact += row.exact; tally.lost += row.lost;
    } catch (e) { row.broke = String(e.message || e).slice(0, 120); tally.broke += 1; }
    fs.appendFileSync(out, `${JSON.stringify(row)}\n`);
  }
  console.log(`${arm.padEnd(6)} of 60: saved ${tally.saved}, exactly right ${tally.exact}, closed with nothing ${tally.lost}, broke ${tally.broke}, wrong by part ${JSON.stringify(wrong)}`);
}
process.exit(0);
