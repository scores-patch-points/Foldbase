// recall-run.mjs (recall-PREREG.md): learn on tutored pages, then choose on unseen ones with recall on, off and shuffled.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { kindOf, whichField } from './doer.mjs';
import { choose, WHAT } from './box-choose.mjs';

const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const pharos = await import('./log.mjs');
const log = pharos.open('default', { writer: 'schoolyard-recall' });
if (!pharos.hasKind(log, 'box-lesson')) pharos.weave(log, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:box-lesson', body: { name: 'box-lesson', cell: 'EVA·Figure' } });
const SITE = 'shapeshift-harness-5c29', RUN = new Date().toISOString();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=9452', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'recall-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
let target = null;
for (let i = 0; i < 40 && !target; i++) { await sleep(500); target = await fetch('http://127.0.0.1:9452/json/list').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0; const waiting = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { waiting.get(d.id)?.(d.result); waiting.delete(d.id); } };
await new Promise((r) => { ws.onopen = r; });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const driver = cdpDriver({ sendCommand: send, on: () => {} });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
const memo = new Map();   // the model is deterministic at temperature 0: one call for one question
const ask = async (prompt, schema) => {
  if (!memo.has(prompt)) memo.set(prompt, JSON.parse((await (await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: 'gemma2:2b', prompt, format: schema, stream: false, options: { temperature: 0, num_predict: 120 } }) })).json()).response));
  return memo.get(prompt);
};
await send('Page.navigate', { url: `file://${os.homedir()}/.foldbase/exams/shapeshift-harness-5c29.html` });
await sleep(4000);

async function items(from, to) {
  const out = [];
  for (let seed = from; seed <= to; seed++) {
    await ev(`window.__harness.newScenario(${seed}, { arch: 'dialog', trap: 'none' }); 0`); await sleep(450);
    await ev(`document.getElementById('createBtn').click(); 0`); await sleep(600);
    const task = await ev(`window.__harness.scenario.task`);
    const boxes = (await driver.controls()).filter((c) => kindOf(c) === 'words' && !c.value);
    const keys = await ev(`${JSON.stringify(boxes.map((b) => b.i))}.map((i) => document.querySelector('[data-fb-control="' + i + '"]').closest('[data-key]')?.dataset.key || '')`);
    for (const [part, key, value] of [['name', 'title', task.title], ['place', 'location', task.location], ['guest', 'guests', task.guest]]) {
      if (value && keys.includes(key)) out.push({ seed, part, boxes, truth: keys.indexOf(key) });
    }
  }
  return out;
}
const sign = (b) => `${b.label}|${b.placeholder || ''}`;

// ── recall, read back from the log: the latest entry for (part, box) stands; this site first, then any ─────────────
const standing = (entries) => {
  const by = new Map();
  for (const e of entries) { by.set(`${e.part}|${e.site}|${e.box}`, e.right); by.set(`${e.part}|*|${e.box}`, e.right); }
  return (part, box) => by.get(`${part}|${SITE}|${sign(box)}`) ?? by.get(`${part}|*|${sign(box)}`);
};
async function recalled(item, known) {
  const good = item.boxes.findIndex((b) => known(item.part, b) === true);
  if (good >= 0) return good;
  const open = item.boxes.filter((b) => known(item.part, b) !== false);
  if (!open.length) return -1;
  const pick = await choose(item.part, open, ask);
  return pick < 0 ? -1 : item.boxes.indexOf(open[pick]);
}

// training: choose as the agent would, be told, file it
const train = await items(541, 580);
let entries = [];
for (const item of train) {
  const pick = await recalled(item, standing(entries));
  if (pick < 0) continue;
  const body = { run: RUN, site: SITE, part: item.part, box: sign(item.boxes[pick]), right: pick === item.truth, seed: item.seed };
  pharos.weave(log, { cell: 'EVA·Figure', kind: 'box-lesson', addr: `lesson:${body.part}:${body.box}`, body });
  entries.push(body);
}
entries = pharos.recent(log, { kinds: ['box-lesson'] }).map((e) => e.body).filter((b) => b.run === RUN).sort((a, b) => a.seed - b.seed);
const wrongBefore = new Set(entries.filter((e) => !e.right).map((e) => `${e.part}|${e.box}`));
console.log(`trained on ${train.length} items: ${entries.length} lessons read back from the log, ${entries.filter((e) => e.right).length} right, ${entries.filter((e) => !e.right).length} wrong`);

const test = await items(601, 640);
let s = 7;
const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
const shuffles = Array.from({ length: 20 }, () => {
  const marks = entries.map((e) => e.right);
  for (let i = marks.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [marks[i], marks[j]] = [marks[j], marks[i]]; }
  return standing(entries.map((e, i) => ({ ...e, right: marks[i] })));
});
const known = standing(entries);
const tally = {};
const out = new URL('./recall-results.jsonl', import.meta.url);
fs.writeFileSync(out, '');
const count = (arm, item, pick, weight = 1) => {
  const t = (tally[arm] ??= { right: 0, wrong: 0, held: 0, repeated: 0, n: 0 });
  t.n += weight;
  if (pick === item.truth) t.right += weight;
  else if (pick < 0) t.held += weight;
  else { t.wrong += weight; if (wrongBefore.has(`${item.part}|${sign(item.boxes[pick])}`)) t.repeated += weight; }
  if (weight === 1) fs.appendFileSync(out, `${JSON.stringify({ seed: item.seed, part: item.part, arm, pick: pick < 0 ? null : sign(item.boxes[pick]), right: pick === item.truth })}\n`);
};
for (const item of test) {
  count('model', item, item.boxes.indexOf(await whichField(ask, WHAT[item.part], item.boxes)));
  count('combined', item, await choose(item.part, item.boxes, ask));
  count('recall', item, await recalled(item, known));
  for (const k of shuffles) count('shuffled', item, await recalled(item, k), 1 / shuffles.length);
}
const n = (x) => (Math.round(x * 10) / 10).toString();
console.log(`test items: ${test.length}`);
for (const [arm, t] of Object.entries(tally)) console.log(`  ${arm.padEnd(9)} right ${n(t.right)}  wrong ${n(t.wrong)}  held ${n(t.held)}  repeated mistakes ${n(t.repeated)}`);
process.exit(0);
