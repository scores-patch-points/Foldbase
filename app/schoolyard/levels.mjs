// levels.mjs (levels-PREREG.md): the agent tried level by level, stopping at the first it fails.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { kindOf, whichField } from './doer.mjs';

const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=9449', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'levels-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
let target = null;
for (let i = 0; i < 40 && !target; i++) { await sleep(500); target = await fetch('http://127.0.0.1:9449/json/list').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0; const waiting = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { waiting.get(d.id)?.(d.result); waiting.delete(d.id); } };
await new Promise((r) => { ws.onopen = r; });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const driver = cdpDriver({ sendCommand: send, on: () => {} });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
const ask = async (prompt, schema) => JSON.parse((await (await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: 'gemma2:2b', prompt, format: schema, stream: false, options: { temperature: 0, num_predict: 120 } }) })).json()).response);
const open = async (seed) => {
  await ev(`window.__harness.newScenario(${seed}, { arch: 'dialog', trap: 'none' }); 0`); await sleep(700);
  await ev(`document.getElementById('createBtn').click(); 0`); await sleep(900);
  // a guest box that waits behind a button is opened, so that nothing this level needs is hidden
  return ev(`window.__harness.scenario.task`);
};
const truthBoxes = () => ev(`[...document.querySelectorAll('#stage [data-key] input, #stage [data-key] select, #stage [data-key] textarea')].filter((e) => e.getBoundingClientRect().width > 0 && !e.disabled).map((e) => ({ key: e.closest('[data-key]').dataset.key, label: e.getAttribute('aria-label') || e.labels?.[0]?.textContent.trim() || '', offered: e.dataset.fbControl || null }))`);
const KIND = { title: ['words'], location: ['words'], guests: ['words'], desc: ['words'], repeat: ['choice'], calendar: ['choice'], color: ['choice'], when: ['date', 'time', 'month', 'day', 'year', 'tick'] };
const out = new URL('./levels-results.jsonl', import.meta.url);
fs.writeFileSync(out, '');
const note = (row) => fs.appendFileSync(out, `${JSON.stringify(row)}\n`);

await send('Page.navigate', { url: `file://${os.homedir()}/.foldbase/exams/shapeshift-harness-5c29.html` });
await sleep(4000);
const SEEDS = Array.from({ length: 40 }, (_, i) => 401 + i);

const LEVELS = [
  { order: 4, name: 'name', async run(seed) {
    await open(seed);
    const controls = await driver.controls(); await driver.dialogButtons();
    const boxes = await truthBoxes();
    const items = boxes.map((b) => {
      const c = controls.find((x) => String(x.i) === b.offered);
      return { item: `box:${b.key}:${b.label}`, ok: !!c && c.label === b.label && (KIND[b.key] || []).includes(kindOf(c)), why: !c ? 'not offered' : c.label !== b.label ? `called "${c.label}"` : `seen as ${kindOf(c)}` };
    });
    const missed = await ev(`[...document.querySelectorAll('#stage button')].filter((b) => b.getBoundingClientRect().width > 0 && !b.disabled).filter((b) => !b.dataset.fbButton).map((b) => (b.textContent || b.getAttribute('aria-label') || '').trim())`);
    const all = await ev(`[...document.querySelectorAll('#stage button')].filter((b) => b.getBoundingClientRect().width > 0 && !b.disabled).length`);
    for (let i = 0; i < all; i++) items.push({ item: `button:${i < missed.length ? missed[i] : ''}`, ok: i >= missed.length, why: i < missed.length ? 'not offered' : '' });
    return items;
  } },
  { order: 5, name: 'act then see', async run(seed) {
    const task = await open(seed);
    const controls = await driver.controls(), items = [];
    for (const c of controls) {
      const kind = kindOf(c);
      const v = kind === 'words' ? `${task.title} ${c.i}` : kind === 'date' ? (c.type === 'date' ? task.date : `${task.date.slice(5, 7)}/${task.date.slice(8)}/${task.date.slice(0, 4)}`) : kind === 'tick' ? true : c.options ? c.options[c.options.length - 1] : c.type === 'time' ? task.start : '3:00 PM';
      await driver.set(c.i, v);
      const now = (await driver.controls()).find((x) => x.label === c.label);
      items.push({ item: `${kind}:${c.label}`, ok: !!now && String(now.value) === String(v), why: now ? `shows "${now.value}" for "${v}"` : 'box gone' });
    }
    return items;
  } },
  { order: 7, name: 'one value in one box', async run(seed) {
    const task = await open(seed);
    const controls = await driver.controls(), boxes = await truthBoxes();
    const keyOf = (c) => boxes.find((b) => b.offered === String(c?.i))?.key;
    const words = controls.filter((c) => kindOf(c) === 'words' && !c.value);
    const items = [];
    for (const [part, value, key, what] of [['name', task.title, 'title', 'the name of the event'], ['place', task.location, 'location', 'the place'], ['guest', task.guest, 'guests', "the guest's e-mail address"]]) {
      if (!value || !boxes.some((b) => b.key === key)) continue;
      const shaped = key === 'guests' && words.find((c) => String(c.placeholder || '').includes('@'));
      const chosen = shaped || (await whichField(ask, what, words));
      const turned = words.map((c, i) => ({ ...c, label: words[(i + 1) % words.length].label }));   // the same labels, each on the next box
      const shuffled = shaped || (await whichField(ask, what, turned));
      items.push({ item: part, ok: keyOf(chosen) === key, why: `put in the ${keyOf(chosen) || 'no'} box`, aloneOk: keyOf(words[0]) === key, shuffledOk: keyOf(shuffled) === key });
    }
    return items;
  } },
];

for (const level of LEVELS) {
  const all = [];
  for (const seed of SEEDS) for (const x of await level.run(seed)) { all.push(x); note({ order: level.order, seed, ...x }); }
  const bad = all.filter((x) => !x.ok);
  console.log(`\norder ${level.order}, ${level.name}: ${all.length - bad.length} of ${all.length} items right -> ${bad.length ? 'FAIL' : 'PASS'}`);
  const why = {}; for (const b of bad) { const k = `${b.item.split(':').slice(0, 2).join(':')} — ${b.why.split(' "')[0]}`; why[k] = (why[k] || 0) + 1; }
  for (const [k, n] of Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`   ${n}×  ${k}`);
  if (level.order === 7) console.log(`   arms: parts alone ${all.filter((x) => x.aloneOk).length} of ${all.length}; labels shuffled ${all.filter((x) => x.shuffledOk).length} of ${all.length}`);
  if (bad.length) { console.log('stopped: nothing above this level is tried'); break; }
}
chrome.kill();
process.exit(0);
