// custody-run.mjs (custody-PREREG.md): do beliefs that rest on traceable perceptions of referents help?
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fillDialog } from './doer.mjs';
import { readRequest } from './read-request.mjs';
import { choose } from './box-choose.mjs';
import { buttonBeliefs, groundedBox } from './past.mjs';
import { snapshot, lookAtNew, judge } from './readback.mjs';
import { perceive, chains, beliefs as boxBeliefsOf, keepBeliefs, standOnMarks } from './custody.mjs';
import { createRecorder } from './cube-record.mjs';
import { marks } from './box-choose.mjs';
import * as pharos from './log.mjs';

const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=9461', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'past-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
let target = null;
for (let i = 0; i < 40 && !target; i++) { await sleep(500); target = await fetch('http://127.0.0.1:9461/json/list').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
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
await send('Page.navigate', { url: `file://${os.homedir()}/.foldbase/exams/shapeshift-harness-5c29-details.html` });
await sleep(4000);

const low = (s) => String(s || '').trim().toLowerCase();
const exact = (e, t) => low(e.title) === low(t.title) && e.date === t.date && e.start === t.start && e.end === t.end && low(e.location) === low(t.location) && (t.guest ? e.guests.length === 1 && low(e.guests[0]) === low(t.guest) : !e.guests.length) && e.repeat === t.repeat;
const beliefs = buttonBeliefs(new URL('./harness-trace.jsonl', import.meta.url));
const truthy = (b) => (b.state === 'held' ? true : b.state === 'refused' ? false : null);
const past = new Map(beliefs.map((b) => [b.button, truthy(b)]));
const belief = (t) => past.get(t) ?? null;
const plain = async (part, fields) => { const i = await choose(part, fields, ask); return i < 0 ? null : fields[i]; };
const STAMP = Date.now(), COLLECT = `custody-collect-${STAMP}`;
const out = new URL('./custody-results.jsonl', import.meta.url);   // an export; the log is where the work is kept
fs.writeFileSync(out, '');
const diff = (e, k) => !e ? [] : [['title', low(e.title) === low(k.title)], ['date', e.date === k.date], ['start', e.start === k.start], ['end', e.end === k.end], ['location', low(e.location) === low(k.location)], ['guest', k.guest ? e.guests.length === 1 && low(e.guests[0]) === low(k.guest) : !e.guests.length], ['repeat', e.repeat === k.repeat]].filter((x) => !x[1]).map((x) => x[0]);
const begin = async (seed) => { await ev(`window.__harness.newScenario(${seed}, { trap: 'none' }); 0`); await sleep(500); const brief = await ev(`document.getElementById('panelHost').shadowRoot.getElementById('brief').textContent`); const before = await snapshot(ev); await ev(`document.getElementById('createBtn').click(); 0`); await sleep(700); return { brief, before }; };
const truth = () => ev(`({ task: window.__harness.scenario.task, saved: window.__harness.saved, open: !!document.querySelector('#stage:not(.off)'), flow: window.__harness.scenario.arch })`);
const keep = (rec, arm, seed, t, did, extra = {}) => {
  const e = t.saved[0], row = { arm, seed, flow: t.flow, saved: t.saved.length > 0, exact: t.saved.length === 1 && exact(e, t.task), lost: !t.saved.length && !t.open, wrong: diff(e, t.task), ...extra };
  rec.record('REC', row, 'Ground'); fs.appendFileSync(out, `${JSON.stringify(row)}\n`); return row;
};

// ---- collect: act, then look at what was made, and keep each look with its chain
const cube = createRecorder({ log: pharos, writer: 'prentice', run: COLLECT });
for (let seed = 1301; seed <= 1360; seed++) {
  try {
    const { brief, before } = await begin(seed);
    const did = await fillDialog(brief, { driver, ask, today: '2026-12-14', read: readRequest, belief, pickBox: plain, cube });
    const t = await truth();
    await ev(`document.getElementById('stage').classList.add('off'); 0`);
    const look = await lookAtNew(ev, driver, before, sleep);
    const seen = look.appeared ? judge(look.text, readRequest(brief)) : {};
    if (look.appeared) perceive({ cube, did, text: look.text, event: `${COLLECT}:${seed}`, seen });
    keep(cube, 'collect', seed, t, did, { looked: look.appeared });
  } catch (e) { fs.appendFileSync(out, `${JSON.stringify({ arm: 'collect', seed, broke: String(e.message || e).slice(0, 100) })}\n`); }
}
const { perceptions, dropped } = chains(pharos, COLLECT);
console.log(`collected ${perceptions.length} perceptions with a chain (${perceptions.filter((p) => p.right).length} right, ${perceptions.filter((p) => !p.right).length} wrong); dropped ${JSON.stringify(dropped)}`);

// ---- test
const markKeys = (p) => { const m = new Set([...marks(p.box), ...marks(p.placeholder && !p.placeholder.includes('@') ? p.placeholder : '')]); if (String(p.placeholder || '').includes('@')) m.add('shape:@'); return [...m]; };
let r = 5; const rnd = () => { r = (r * 1103515245 + 12345) % 2147483648; return r / 2147483648; };
const labelStates = boxBeliefsOf(perceptions, (p) => [p.box]), markStates = boxBeliefsOf(perceptions, markKeys), scrambledStates = boxBeliefsOf(perceptions, markKeys, { scramble: rnd });
const ARMS = {
  none: { states: new Map() }, label: { states: labelStates }, marks: { states: markStates }, scrambled: { states: scrambledStates },
};
for (const [arm, { states }] of Object.entries(ARMS)) {
  const rec = createRecorder({ log: pharos, writer: 'prentice', run: `custody-test-${arm}-${STAMP}` });
  const stood = states.size ? keepBeliefs(rec, states, arm) : 0;
  const tally = { saved: 0, exact: 0, lost: 0, broke: 0 }, wrong = {};
  let picks = 0, asked = 0;
  const asking = async (part, fields) => { asked++; return plain(part, fields); };
  const mk = (f) => markKeys({ box: f.label, placeholder: f.placeholder });
  const real = arm === 'none' ? asking : arm === 'label' ? groundedBox(states, asking) : standOnMarks(states, mk, asking);
  for (let seed = 1401; seed <= 1460; seed++) {
    try {
      const { brief } = await begin(seed);
      const did = await fillDialog(brief, { driver, ask, today: '2026-12-14', read: readRequest, belief, pickBox: async (part, fields) => { picks++; return real(part, fields); } });
      const row = keep(rec, arm, seed, await truth(), did);
      for (const p of row.wrong) wrong[p] = (wrong[p] || 0) + 1;
      tally.saved += row.saved; tally.exact += row.exact; tally.lost += row.lost;
    } catch (e) { tally.broke++; fs.appendFileSync(out, `${JSON.stringify({ arm, seed, broke: String(e.message || e).slice(0, 100) })}\n`); }
  }
  console.log(`${arm.padEnd(9)} of 60: saved ${tally.saved}, exactly right ${tally.exact}, form lost ${tally.lost}, broke ${tally.broke}; beliefs stood on ${stood}; boxes chosen ${picks}, left to the reading or model ${asked}; wrong by part ${JSON.stringify(wrong)}`);
}
process.exit(0);
