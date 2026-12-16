// kind-train-run.mjs (kind-wire-PREREG.md): her own exploration: press every button on a filled form, and keep what it did and what she could see of it first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { home } from './env.mjs';
import { createRecorder } from './cube-record.mjs';
import { fillDialog } from './doer.mjs';
import { readRequest } from './read-request.mjs';
import { choose } from './box-choose.mjs';
import * as pharos from './log.mjs';

const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const WORKERS = Number(process.env.CONSEQ_WORKERS || 4);
const chromes = [];
process.on('exit', () => chromes.forEach((c) => c.kill()));
// one browser per worker: pages are independent, so they run side by side
async function boot(port) {
  const chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'conseq-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
  chromes.push(chrome);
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
  return { driver, ev, send, filling: null };
}

const SAV = ['Save', 'Confirm', 'Done', 'Schedule it', 'Create'], REF = ['Cancel', 'Close', 'Discard', 'Never mind'];   // scoring only
const SWAP = `(() => { const SAVERS = ${JSON.stringify(SAV)}, REF = ${JSON.stringify(REF)}; const run = () => { const bs = [...document.querySelectorAll('#stage button, #stage [role=button]')]; const t = (b) => b.textContent.trim(); const s = bs.find((b) => SAVERS.includes(t(b)) && !b.dataset.sw), r = bs.find((b) => REF.includes(t(b)) && !b.dataset.sw); if (s && r) { const a = s.textContent, b2 = r.textContent; s.dataset.sw = r.dataset.sw = '1'; s.textContent = b2; r.textContent = a; } }; window.__swapObs = new MutationObserver(run); window.__swapObs.observe(document.body, { childList: true, subtree: true }); run(); })()`;
// what is perceivable of each button in the open window: place, look, neighbours, and what surrounds the window
const LOOK = `(() => { const bs = [...document.querySelectorAll('[data-fb-button]')]; if (!bs.length) return '[]'; const root = bs[0].closest('[role=dialog],.zz-modal,dialog,#stage') || document.body;
  const R = (e) => e.getBoundingClientRect(), C = (e) => getComputedStyle(e), vis = [...bs].sort((a, b) => R(a).top - R(b).top || R(a).left - R(b).left), byWidth = [...bs].sort((a, b) => R(b).width - R(a).width);
  const sty = (e) => (e ? C(e).backgroundColor + '|' + C(e).fontWeight : 'none'), inputs = root.querySelectorAll('input,select,textarea').length;
  return JSON.stringify(bs.map((e) => { const i = vis.indexOf(e), L = vis[i - 1], Rr = vis[i + 1], s = C(e); return { i: Number(e.dataset.fbButton), rankStart: i, rankEnd: vis.length - 1 - i, of: vis.length, bg: s.backgroundColor, weight: s.fontWeight, border: s.borderTopWidth + '|' + s.borderTopColor, tag: e.tagName, widthRank: byWidth.indexOf(e), left: sty(L), right: sty(Rr), nbLeft: L ? L.textContent.trim() : '', nbRight: Rr ? Rr.textContent.trim() : '', inputs, sw: e.dataset.sw || '' }; })); })()`;


const memo = new Map();
const ask = async (prompt, schema) => {
  if (!memo.has(prompt)) memo.set(prompt, JSON.parse((await (await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: 'gemma2:2b', prompt, format: schema, stream: false, options: { temperature: 0, num_predict: 120 } }) })).json()).response));
  return memo.get(prompt);
};
const plain = async (part, fields) => { const i = await choose(part, fields, ask); return i < 0 ? null : fields[i]; };
const DONE = new Error('filled');   // her code is about to press a button: the form is filled, so stop here
const STATE = `(() => { const open = !!document.querySelector('#stage:not(.off)'); const bs = [...document.querySelectorAll('#stage button, #stage [role=button]')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => b.textContent.trim()); return JSON.stringify({ stored: window.__harness.saved.length, open, buttons: bs, error: (document.querySelector('#stage .zz-err') || {}).textContent || '' }); })()`;
const out = new URL('./kind-train.jsonl', import.meta.url);   // an export; the log is where the work is kept
// a restart keeps what was collected and redoes only the page it was on
const had = process.env.RESUME && fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const doneSeeds = (phase) => { const seeds = had.filter((r) => r.phase === phase && r.occurrence).map((r) => r.seed), last = Math.max(0, ...seeds); return new Set(seeds.filter((x) => x !== last)); };
const keep = (r) => !(r.occurrence && !doneSeeds(r.phase).has(r.seed));
fs.writeFileSync(out, had.filter(keep).map((r) => `${JSON.stringify(r)}\n`).join(''));
const STAMP = Date.now(), rec = createRecorder({ log: pharos, writer: 'prentice', run: `kind-train-${STAMP}` });
const FOR_WHOM = { errand: 'get this event saved', who: 'a person who has filled the form in' };
const roleOf = (label, swapped) => { const r = SAV.includes(label) ? 'saver' : REF.includes(label) ? 'dismisser' : 'other'; return swapped ? (r === 'saver' ? 'dismisser' : r === 'dismisser' ? 'saver' : r) : r; };
const FIRST = Number(process.env.KIND_FIRST || 2201), LAST = Number(process.env.KIND_LAST || 2240);
const bucket = (n) => (n === 0 ? '0' : n <= 3 ? '1-3' : '4+');
let presses = 0;
async function page(w, phase, seed) {
  const filling = { ...w.driver, async buttonBox() { throw DONE; } };
  const filled = async () => {
    await w.ev(`window.__harness.newScenario(${seed}, { trap: 'none' }); 0`); await sleep(150);
    const brief = await w.ev(`document.getElementById('panelHost').shadowRoot.getElementById('brief').textContent`);
    await w.ev(`document.getElementById('createBtn').click(); 0`); await sleep(350);
    try { await fillDialog(brief, { driver: filling, ask, today: '2026-12-14', read: readRequest, pickBox: plain }); } catch (e) { if (e !== DONE) throw e; }
  };
  await filled();
  const labels = (await w.driver.dialogButtons()).map((b) => b.text);
  for (let k = 0; k < labels.length; k++) {
    if (k > 0) await filled();
    const here = await w.driver.dialogButtons(), b = here.find((x) => x.text === labels[k]); if (!b) continue;
    const seen = (JSON.parse(await w.ev(LOOK)).find((x) => x.i === b.i)) ?? null, percept = seen && { rankEnd: seen.rankEnd, of: seen.of, bg: seen.bg, weight: seen.weight, widthRank: seen.widthRank };
    const swapped = (await w.ev(`(document.querySelector('[data-fb-button="${b.i}"]') || {dataset: {}}).dataset.sw || ''`)) === '1';
    const before = JSON.parse(await w.ev(STATE));
    await w.driver.click(await w.driver.buttonBox(b.i)); await sleep(300);
    const after = JSON.parse(await w.ev(STATE));
    const stored = after.stored - before.stored;
    const V = [`v:stored:${stored}`, `v:window:${after.open ? 'open' : 'gone'}`, `v:error:${after.error ? 'yes' : 'no'}`, `v:buttons:${after.open && after.buttons.join('|') !== before.buttons.join('|') ? 'changed' : 'same'}`, `v:afterbuttons:${bucket(after.open ? after.buttons.length : 0)}`];
    const row = { occurrence: true, phase, seed, label: labels[k], V, percept, role: roleOf(labels[k], swapped), forWhom: FOR_WHOM };
    fs.appendFileSync(out, `${JSON.stringify(row)}\n`); presses++;
    rec.record('SIG', { phase, seed, label: labels[k], consequences: V, forWhom: FOR_WHOM }, 'Figure');
  }
}
const workers = await Promise.all(Array.from({ length: WORKERS }, (_x, i) => boot(9470 + i)));
for (const phase of ['pre']) {
  const todo = Array.from({ length: LAST - FIRST + 1 }, (_x, i) => FIRST + i).filter((x) => !doneSeeds(phase).has(x));
  const queue = [...todo];   // pages are taken as workers become free
  await Promise.all(workers.map(async (w) => { for (let seed = queue.shift(); seed !== undefined; seed = queue.shift()) { try { await page(w, phase, seed); } catch (e) { fs.appendFileSync(out, `${JSON.stringify({ phase, seed, broke: String(e.message || e).slice(0, 100) })}\n`); } } }));
  console.log(`${phase}: done (${todo.length} pages)`);
}
console.log(`collected ${presses} presses this start`);
process.exit(0);
