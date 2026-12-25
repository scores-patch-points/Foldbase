// kind-look-run.mjs (kind-look-PREREG.md): the same two tests, with the look made of relations among the buttons.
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
import { createGround } from './ground.mjs';
import { learnKinds, kindGround, lookOf, relLooks, trainingPresses } from './kind-wire.mjs';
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

const SAV = ['Save', 'Confirm', 'Done', 'Schedule it', 'Create'], REF = ['Cancel', 'Close', 'Discard', 'Never mind'];
const SWAP = `(() => { const SAVERS = ${JSON.stringify(SAV)}, REF = ${JSON.stringify(REF)}; const run = () => { const bs = [...document.querySelectorAll('#stage button, #stage [role=button]')]; const t = (b) => b.textContent.trim(); const s = bs.find((b) => SAVERS.includes(t(b)) && !b.dataset.sw), r = bs.find((b) => REF.includes(t(b)) && !b.dataset.sw); if (s && r) { const a = s.textContent, b2 = r.textContent; s.dataset.sw = r.dataset.sw = '1'; s.textContent = b2; r.textContent = a; } }; window.__obs?.disconnect(); window.__obs = new MutationObserver(run); window.__obs.observe(document.body, { childList: true, subtree: true }); run(); })()`;
const NEW = { Save: 'Keep', Confirm: 'Looks good', Done: 'Finish up', 'Schedule it': 'Put it in', Create: 'Make it', Cancel: 'Not now', Close: 'Dismiss', Discard: 'Throw away', 'Never mind': 'Forget it' };
const RENAME = `(() => { const MAP = ${JSON.stringify(NEW)}; const run = () => { for (const b of document.querySelectorAll('#stage button, #stage [role=button]')) { const t = b.textContent.trim(); if (MAP[t] && !b.dataset.rn) { b.dataset.rn = '1'; b.textContent = MAP[t]; } } }; window.__obs?.disconnect(); window.__obs = new MutationObserver(run); window.__obs.observe(document.body, { childList: true, subtree: true }); run(); })()`;
const NONE = `(() => { window.__obs?.disconnect(); window.__obs = null; })()`;
const LOOK = `(() => { const bs = [...document.querySelectorAll('[data-fb-button]')]; if (!bs.length) return '[]'; const R = (e) => e.getBoundingClientRect(), C = (e) => getComputedStyle(e), vis = [...bs].sort((a, b) => R(a).top - R(b).top || R(a).left - R(b).left), byWidth = [...bs].sort((a, b) => R(b).width - R(a).width);
  return JSON.stringify(bs.map((e) => ({ i: Number(e.dataset.fbButton), rankEnd: vis.length - 1 - vis.indexOf(e), of: vis.length, bg: C(e).backgroundColor, weight: C(e).fontWeight, widthRank: byWidth.indexOf(e) }))); })()`;

const memo = new Map();
const ask = async (prompt, schema) => {
  if (!memo.has(prompt)) memo.set(prompt, JSON.parse((await (await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: 'gemma2:2b', prompt, format: schema, stream: false, options: { temperature: 0, num_predict: 120 } }) })).json()).response));
  return memo.get(prompt);
};
const plain = async (part, fields) => { const i = await choose(part, fields, ask); return i < 0 ? null : fields[i]; };
const low = (s) => String(s || '').trim().toLowerCase();
const exact = (e, t) => low(e.title) === low(t.title) && e.date === t.date && e.start === t.start && e.end === t.end && low(e.location) === low(t.location) && (t.guest ? e.guests.length === 1 && low(e.guests[0]) === low(t.guest) : !e.guests.length) && e.repeat === t.repeat;
const out = new URL('./kind-look-results.jsonl', import.meta.url);   // an export; the log is where the work is kept
fs.writeFileSync(out, '');
const STAMP = Date.now(), rec = createRecorder({ log: pharos, writer: 'prentice', run: `kind-look-${STAMP}` });

// ---- what she learned: kinds from her own exploring, and what she could see of each button
const presses = trainingPresses(new URL('./kind-train.jsonl', import.meta.url));
const learned = await learnKinds(presses, { look: 'rel' }), learnedAbs = await learnKinds(presses, { look: 'abs' }), learnedWord = await learnKinds(presses, { look: 'word' });
console.log(`trained on ${presses.length} presses of ${new Set(presses.map((p) => p.seed)).size} pages; ${learned.kinds.length} kinds induced for "${learned.forWhom.errand}", ${learned.goalKinds.length} of them goal kinds (signatures: ${learned.goalKinds.map((k) => k.signatures.join(' ')).join(' | ')}); ${learned.table.size} relational looks seen (the absolute look saw ${learnedAbs.table.size}, the relational look with colour categories ${learnedWord.table.size})`);
for (const k of learned.kinds) rec.record('DEF', { kind: k.id, forWhom: learned.forWhom, members: k.members.length, signatures: k.signatures, cohesion: k.cohesion, threshold: k.threshold, standing: k.standing }, 'Ground');
const STEPS = new URL('./harness-trace.jsonl', import.meta.url);

const workers = await Promise.all(Array.from({ length: Number(process.env.KIND_WORKERS || 4) }, (_x, i) => boot(9480 + i)));
async function trial(w, test, arm, seed, change) {
  await w.ev(change === 'swap' ? SWAP : change === 'rename' ? RENAME : NONE);
  await w.ev(`window.__harness.newScenario(${seed}, { trap: 'none' }); 0`); await sleep(150);
  const brief = await w.ev(`document.getElementById('panelHost').shadowRoot.getElementById('brief').textContent`);
  await w.ev(`document.getElementById('createBtn').click(); 0`); await sleep(350);
  const perceive = async (buttons) => {
    const look = JSON.parse(await w.ev(LOOK)), mine = buttons.map((b) => ({ text: b.text, ...(look.find((x) => x.i === b.i) ?? {}) }));
    return arm === 'kind' ? relLooks(mine) : arm === 'kind-word' ? relLooks(mine, { colour: true }) : new Map(mine.map((b) => [b.text, lookOf(b)]));
  };
  const ground = arm === 'kind' || arm === 'kind-abs' || arm === 'kind-word' ? kindGround({ table: (arm === 'kind' ? learned : arm === 'kind-word' ? learnedWord : learnedAbs).table, perceive, otherwise: plain }) : { ...createGround({ steps: STEPS, seen: [], otherwise: plain }), pickBox: plain };
  let did = {}, broke = null;
  try { did = await fillDialog(brief, { driver: w.driver, ask, today: '2026-12-14', read: readRequest, ground, pickBox: plain }); } catch (e) { broke = String(e.message || e).slice(0, 100); }
  const t = await w.ev(`({ task: window.__harness.scenario.task, saved: window.__harness.saved, open: !!document.querySelector('#stage:not(.off)'), flow: window.__harness.scenario.arch })`), e = t.saved[0];
  const row = { test, arm, seed, change, flow: t.flow, saved: t.saved.length > 0, exact: t.saved.length === 1 && exact(e, t.task), lost: !t.saved.length && !t.open, pressed: did.tried || [], ...(broke ? { broke } : {}) };
  rec.record('REC', row, 'Ground'); fs.appendFileSync(out, `${JSON.stringify(row)}\n`); return row;
}
const jobs = [];
for (let seed = 2501; seed <= 2530; seed++) for (const arm of ['kind', 'kind-word', 'kind-abs', 'label']) jobs.push({ test: 'changed-world', arm, seed, change: seed >= 2516 ? 'swap' : 'none' });
for (let seed = 2601; seed <= 2630; seed++) for (const arm of ['kind', 'kind-word', 'kind-abs', 'label']) jobs.push({ test: 'new-wording', arm, seed, change: 'rename' });
await Promise.all(workers.map(async (w) => { for (let j = jobs.shift(); j; j = jobs.shift()) { try { await trial(w, j.test, j.arm, j.seed, j.change); } catch (e) { fs.appendFileSync(out, `${JSON.stringify({ ...j, broke: String(e.message || e).slice(0, 100) })}\n`); } } }));
console.log('done');
process.exit(0);
