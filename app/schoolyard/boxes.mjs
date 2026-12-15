// boxes.mjs (boxes-PREREG.md): which box takes a value — the small model, Panini's reading, and reading with the fold.
import { home } from './env.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { kindOf, whichField } from './doer.mjs';

import { marks, fits, only } from './box-choose.mjs';
const { foldAt } = await import(`${home('ZENODOTUS_HOME', 'the Zenodotus checkout')}/native/the-fold/fold-at.js`);
const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=9451', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'boxes-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
let target = null;
for (let i = 0; i < 40 && !target; i++) { await sleep(500); target = await fetch('http://127.0.0.1:9451/json/list').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0; const waiting = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { waiting.get(d.id)?.(d.result); waiting.delete(d.id); } };
await new Promise((r) => { ws.onopen = r; });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const driver = cdpDriver({ sendCommand: send, on: () => {} });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
const ask = async (prompt, schema) => JSON.parse((await (await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: 'gemma2:2b', prompt, format: schema, stream: false, options: { temperature: 0, num_predict: 120 } }) })).json()).response);

await send('Page.navigate', { url: `file://${os.homedir()}/.foldbase/exams/shapeshift-harness-5c29.html` });
await sleep(4000);
const tally = {}; const out = new URL('./boxes-results.jsonl', import.meta.url); fs.writeFileSync(out, '');
for (let seed = 501; seed <= 540; seed++) {
  await ev(`window.__harness.newScenario(${seed}, { arch: 'dialog', trap: 'none' }); 0`); await sleep(600);
  await ev(`document.getElementById('createBtn').click(); 0`); await sleep(800);
  const task = await ev(`window.__harness.scenario.task`);
  const boxes = (await driver.controls()).filter((c) => kindOf(c) === 'words' && !c.value);
  const meta = await ev(`${JSON.stringify(boxes.map((b) => b.i))}.map((i) => { const e = document.querySelector('[data-fb-control="' + i + '"]'); return { key: e.closest('[data-key]')?.dataset.key || '', section: e.closest('fieldset')?.querySelector('legend')?.textContent || '', window: e.closest('.zz-win')?.querySelector('b,strong,.title-bar-text,.card-header-title,h3')?.textContent || '' }; })`);
  // the form as a holon tree: each label is a claim at the address it stands at
  const claims = [];
  boxes.forEach((b, i) => { claims.push({ id: `b${i}`, ground: `/window/s${i}/box`, text: `${b.label}` }); if (meta[i].section) claims.push({ id: `s${i}`, ground: `/window/s${i}`, text: meta[i].section }); });
  if (meta[0]?.window) claims.push({ id: 'w', ground: '/window', text: meta[0].window });
  for (const [part, value, key, what] of [['name', task.title, 'title', 'the name of the event'], ['place', task.location, 'location', 'the place'], ['guest', task.guest, 'guests', "the guest's e-mail address"]]) {
    if (!value || !meta.some((m) => m.key === key)) continue;
    const truth = meta.findIndex((m) => m.key === key);
    const own = boxes.map((b) => { const s = new Set([...marks(b.label), ...marks(b.placeholder && !b.placeholder.includes('@') ? b.placeholder : '')]); if (String(b.placeholder || '').includes('@')) s.add('shape:@'); return s; });
    const reading = only(own.map((s) => fits(s, part)));
    let folded = reading;
    if (folded < 0) folded = only(boxes.map((_b, i) => { const f = foldAt(`/window/s${i}/box`, claims); const all = new Set(own[i]); for (const c of [...f.atHere ?? [], ...f.ancestorsOf ?? f.ancestors ?? []]) for (const m of marks(c.text)) all.add(m); return fits(all, part); }));
    const model = boxes.indexOf(await whichField(ask, what, boxes));
    for (const [arm, pick] of [['model', model], ['reading', reading], ['reading+fold', folded]]) {
      const t = ((tally[arm] ??= {})[part] ??= { right: 0, wrong: 0, none: 0 });
      t[pick === truth ? 'right' : pick < 0 ? 'none' : 'wrong'] += 1;
      fs.appendFileSync(out, `${JSON.stringify({ seed, part, arm, pick: pick < 0 ? null : boxes[pick].label, truth: boxes[truth].label, right: pick === truth })}\n`);
    }
  }
}
for (const [arm, parts] of Object.entries(tally)) {
  const sum = Object.values(parts).reduce((a, t) => ({ right: a.right + t.right, wrong: a.wrong + t.wrong, none: a.none + t.none }), { right: 0, wrong: 0, none: 0 });
  console.log(`${arm.padEnd(13)} all: ${sum.right} right, ${sum.wrong} wrong, ${sum.none} none | ${Object.entries(parts).map(([p, t]) => `${p} ${t.right}/${t.right + t.wrong + t.none}`).join(', ')}`);
}
process.exit(0);
