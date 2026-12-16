// shape-run.mjs (shape-PREREG.md): a curve over experience, new wording, a changed world.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fillDialog } from './doer.mjs';
import { readRequest } from './read-request.mjs';
import { choose } from './box-choose.mjs';
import { marks } from './box-choose.mjs';
import { createGround } from './ground.mjs';
import { groundedBox } from './past.mjs';
import { chains, beliefs as boxBeliefsOf, keepBeliefs, standOnMarks } from './custody.mjs';
import { createRecorder } from './cube-record.mjs';
import { snapshot } from './readback.mjs';
import * as pharos from './log.mjs';

const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=9463', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'shape-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
let target = null;
for (let i = 0; i < 40 && !target; i++) { await sleep(500); target = await fetch('http://127.0.0.1:9463/json/list').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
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
const load = async () => { await send('Page.navigate', { url: `file://${os.homedir()}/.foldbase/exams/shapeshift-harness-5c29-details.html` }); await sleep(4000); };
await load();

const low = (s) => String(s || '').trim().toLowerCase();
const exact = (e, t) => low(e.title) === low(t.title) && e.date === t.date && e.start === t.start && e.end === t.end && low(e.location) === low(t.location) && (t.guest ? e.guests.length === 1 && low(e.guests[0]) === low(t.guest) : !e.guests.length) && e.repeat === t.repeat;
const diff = (e, k) => !e ? [] : [['title', low(e.title) === low(k.title)], ['date', e.date === k.date], ['start', e.start === k.start], ['end', e.end === k.end], ['location', low(e.location) === low(k.location)], ['guest', k.guest ? e.guests.length === 1 && low(e.guests[0]) === low(k.guest) : !e.guests.length], ['repeat', e.repeat === k.repeat]].filter((x) => !x[1]).map((x) => x[0]);
const STEPS = new URL('./harness-trace.jsonl', import.meta.url);
const STAMP = Date.now();
const out = new URL('./shape-results.jsonl', import.meta.url);   // an export; the log is where the work is kept
fs.writeFileSync(out, '');
const plain = async (part, fields) => { const i = await choose(part, fields, ask); return i < 0 ? null : fields[i]; };
const truth = () => ev(`({ task: window.__harness.scenario.task, saved: window.__harness.saved, open: !!document.querySelector('#stage:not(.off)'), flow: window.__harness.scenario.arch })`);
const trial = async (rec, test, seed, ground, pickBox) => {
  await ev(`window.__harness.newScenario(${seed}, { trap: 'none' }); 0`); await sleep(500);
  const brief = await ev(`document.getElementById('panelHost').shadowRoot.getElementById('brief').textContent`);
  await ev(`document.getElementById('createBtn').click(); 0`); await sleep(700);
  let did = {}, broke = null;
  try { did = await fillDialog(brief, { driver, ask, today: '2026-12-14', read: readRequest, ground: ground ? { ...ground, pickBox: pickBox ?? plain } : null, pickBox: pickBox ?? plain }); } catch (e) { broke = String(e.message || e).slice(0, 100); }
  const t = await truth(), e = t.saved[0];
  const row = { test, seed, flow: t.flow, saved: t.saved.length > 0, exact: t.saved.length === 1 && exact(e, t.task), lost: !t.saved.length && !t.open, wrong: diff(e, t.task), used: did.used || {}, pressed: did.tried || [], ...(broke ? { broke } : {}) };
  rec.record('REC', row, 'Ground'); fs.appendFileSync(out, `${JSON.stringify(row)}\n`); return row;
};
const tally = (rows) => `saved ${rows.filter((r) => r.saved).length}, exactly right ${rows.filter((r) => r.exact).length}, form lost ${rows.filter((r) => r.lost).length}, broke ${rows.filter((r) => r.broke).length} of ${rows.length}`;

// ---- changed world: needs no perceptions, so it goes first
const SWAP = `(() => { const SAVERS = ['Save', 'Confirm', 'Done', 'Schedule it', 'Create'], REF = ['Cancel', 'Close', 'Discard', 'Never mind']; const run = () => { const bs = [...document.querySelectorAll('#stage button, #stage [role=button]')]; const t = (b) => b.textContent.trim(); const s = bs.find((b) => SAVERS.includes(t(b)) && !b.dataset.sw), r = bs.find((b) => REF.includes(t(b)) && !b.dataset.sw); if (s && r) { const a = s.textContent, b2 = r.textContent; s.dataset.sw = r.dataset.sw = '1'; s.textContent = b2; r.textContent = a; } }; window.__swapObs = new MutationObserver(run); window.__swapObs.observe(document.body, { childList: true, subtree: true }); run(); })()`;
for (const arm of ['fixed', 'revising']) {
  await load();
  const rec = createRecorder({ log: pharos, writer: 'prentice', run: `shape-drift-${arm}-${STAMP}` });
  const g = createGround({ steps: STEPS, seen: [], otherwise: plain, revising: arm === 'revising', keep: (button, saved, change) => { const figure = rec.record('SIG', { button, saw: saved ? 'the event, after pressing it' : 'the window gone and no event' }, 'Figure'); rec.record('REC', { claim: `${button} saves`, ...change, arm }, 'Pattern', [figure]); } });
  const rows = [];
  for (let seed = 1601; seed <= 1630; seed++) {
    if (seed === 1616) await ev(`${SWAP}; 0`);
    rows.push({ ...(await trial(rec, `drift-${arm}`, seed, g)), after: seed >= 1616 });
  }
  const before = rows.filter((r) => !r.after), after = rows.filter((r) => r.after), first = (r) => r.pressed[0];
  const trusted = after.filter((r) => ['Save', 'Confirm', 'Done', 'Schedule it'].includes(first(r))).length;
  console.log(`drift ${arm.padEnd(8)} before the change: ${tally(before)}\n${' '.repeat(15)} after the change:  ${tally(after)}; first press went to the old saver ${trusted} of ${after.length}; after, by fifths of the 15: ${[0, 5, 10].map((i) => after.slice(i, i + 5).filter((r) => r.saved).length).join(', ')} saved`);
}
await ev(`window.__swapObs?.disconnect(); 0`);

// ---- wait for the collect run of custody-run.mjs
const CUSTODY = new URL('./custody-results.jsonl', import.meta.url);
while (!fs.existsSync(CUSTODY) || !fs.readFileSync(CUSTODY, 'utf8').split('\n').some((l) => l.includes('"arm":"none"'))) await sleep(60000);
const entries = pharos.recent(pharos.open('default', { writer: 'prentice' }), { kinds: ['prentice-eva-figure'] });
const COLLECT = [...new Set(entries.map((e) => String(e.addr).split(':')[1]).filter((r) => String(r).startsWith('custody-collect-')))].sort().pop();
const { perceptions, dropped } = chains(pharos, COLLECT);
console.log(`using ${perceptions.length} chained perceptions of ${COLLECT}; dropped ${JSON.stringify(dropped)}`);
const seedOf = (p) => Number(String(p.event).split(':').pop());
const markKeys = (p) => { const m = new Set([...marks(p.box), ...marks(p.placeholder && !p.placeholder.includes('@') ? p.placeholder : '')]); if (String(p.placeholder || '').includes('@')) m.add('shape:@'); return [...m]; };
const mk = (f) => markKeys({ box: f.label, placeholder: f.placeholder });
const marksPick = (states) => standOnMarks(states, mk, plain);
const g0 = createGround({ steps: STEPS, seen: [], otherwise: plain });

// ---- curve over experience, and new wording, on the same 30 pages
const runPages = async (name, pick) => {
  await load();
  const rec = createRecorder({ log: pharos, writer: 'prentice', run: `shape-${name}-${STAMP}` });
  const rows = []; for (let seed = 1501; seed <= 1530; seed++) rows.push(await trial(rec, name, seed, g0, pick));
  return { rows, rec };
};
const curve = {};
for (const k of [0, 20, 60]) {
  const used = perceptions.filter((p) => seedOf(p) <= 1300 + k);
  const states = boxBeliefsOf(used, markKeys);
  const name = `curve-${k}`;
  const { rows, rec } = await (async () => { const rec0 = createRecorder({ log: pharos, writer: 'prentice', run: `shape-${name}-${STAMP}` }); keepBeliefs(rec0, states, name); return runPages(name, k ? marksPick(states) : plain); })();
  curve[k] = rows; console.log(`curve k=${String(k).padEnd(2)} (${used.length} perceptions): ${tally(rows)}`);
}
const labels = {}; for (const p of perceptions) (labels[p.part] ??= new Set()).add(p.box);
const held = new Set(Object.entries(labels).flatMap(([part, set]) => [...set].sort().filter((_l, i) => i % 2 === 1).map((l) => `${part}|${l}`)));
const train = perceptions.filter((p) => !held.has(`${p.part}|${p.box}`));
console.log(`held-out labels (never trained on): ${[...held].join('; ')}; training on ${train.length} of ${perceptions.length} perceptions`);
const FIELD = { name: 'title', place: 'location', guest: 'guest' };
const wording = {};
for (const arm of ['label', 'marks']) {
  const states = boxBeliefsOf(train, arm === 'label' ? (p) => [p.box] : markKeys);
  const { rows } = await runPages(`wording-${arm}`, arm === 'label' ? groundedBox(states, plain) : marksPick(states));
  wording[arm] = rows; console.log(`wording ${arm.padEnd(5)}: ${tally(rows)}`);
}
const unseen = (rows) => { let n = 0, right = 0; for (const r of rows) for (const [part, box] of Object.entries(r.used)) if (held.has(`${part}|${box.split('|')[0]}`) && r.saved) { n++; right += !r.wrong.includes(FIELD[part]); } return `${right} of ${n}`; };
console.log(`on picks with a held-out label, the part was right in the saved event: none ${unseen(curve[0])}, label ${unseen(wording.label)}, marks ${unseen(wording.marks)}`);
process.exit(0);
