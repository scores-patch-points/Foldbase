// identity-run.mjs (identity-PREREG.md): does a button's identity survive a change of its name? Collection of what she can
// perceive of each button, then the suite's holographic identity test (Zenodotus corpus-identity.js makeSameBeing) on it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { home } from './env.mjs';
import { createRecorder } from './cube-record.mjs';
import * as pharos from './log.mjs';

const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const { makeSameBeing } = await import(`${home('ZENODOTUS_HOME', 'the Zenodotus checkout')}/native/adapters/text/corpus-identity.js`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=9465', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'ident-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
let target = null;
for (let i = 0; i < 40 && !target; i++) { await sleep(500); target = await fetch('http://127.0.0.1:9465/json/list').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0; const waiting = new Map(), listeners = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { waiting.get(d.id)?.(d.result); waiting.delete(d.id); } else for (const f of listeners) f({}, d.method, d.params); };
await new Promise((r) => { ws.onopen = r; });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const driver = cdpDriver({ sendCommand: send, on: (_n, f) => listeners.push(f) });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
await send('Emulation.setFocusEmulationEnabled', { enabled: true });
await send('Page.navigate', { url: `file://${os.homedir()}/.foldbase/exams/shapeshift-harness-5c29.html` });
await sleep(4000);

const SAV = ['Save', 'Confirm', 'Done', 'Schedule it', 'Create'], REF = ['Cancel', 'Close', 'Discard', 'Never mind'];   // scoring only
const SWAP = `(() => { const SAVERS = ${JSON.stringify(SAV)}, REF = ${JSON.stringify(REF)}; const run = () => { const bs = [...document.querySelectorAll('#stage button, #stage [role=button]')]; const t = (b) => b.textContent.trim(); const s = bs.find((b) => SAVERS.includes(t(b)) && !b.dataset.sw), r = bs.find((b) => REF.includes(t(b)) && !b.dataset.sw); if (s && r) { const a = s.textContent, b2 = r.textContent; s.dataset.sw = r.dataset.sw = '1'; s.textContent = b2; r.textContent = a; } }; window.__swapObs = new MutationObserver(run); window.__swapObs.observe(document.body, { childList: true, subtree: true }); run(); })()`;
// what is perceivable of each button in the open window: place, look, neighbours, and what surrounds the window
const LOOK = `(() => { const bs = [...document.querySelectorAll('[data-fb-button]')]; if (!bs.length) return '[]'; const root = bs[0].closest('[role=dialog],.zz-modal,dialog,#stage') || document.body;
  const R = (e) => e.getBoundingClientRect(), C = (e) => getComputedStyle(e), vis = [...bs].sort((a, b) => R(a).top - R(b).top || R(a).left - R(b).left), byWidth = [...bs].sort((a, b) => R(b).width - R(a).width);
  const sty = (e) => (e ? C(e).backgroundColor + '|' + C(e).fontWeight : 'none'), inputs = root.querySelectorAll('input,select,textarea').length;
  return JSON.stringify(bs.map((e) => { const i = vis.indexOf(e), L = vis[i - 1], Rr = vis[i + 1], s = C(e); return { i: Number(e.dataset.fbButton), rankStart: i, rankEnd: vis.length - 1 - i, of: vis.length, bg: s.backgroundColor, weight: s.fontWeight, border: s.borderTopWidth + '|' + s.borderTopColor, tag: e.tagName, widthRank: byWidth.indexOf(e), left: sty(L), right: sty(Rr), nbLeft: L ? L.textContent.trim() : '', nbRight: Rr ? Rr.textContent.trim() : '', inputs, sw: e.dataset.sw || '' }; })); })()`;

const out = new URL('./identity-results.jsonl', import.meta.url);   // an export; the log is where the work is kept
fs.writeFileSync(out, '');
const STAMP = Date.now(), rec = createRecorder({ log: pharos, writer: 'prentice', run: `identity-${STAMP}` });
const occ = [];   // { phase, label, S, N, O, role }
const roleOf = (label, swapped) => { const r = SAV.includes(label) ? 'saver' : REF.includes(label) ? 'dismisser' : 'other'; return swapped ? (r === 'saver' ? 'dismisser' : r === 'dismisser' ? 'saver' : r) : r; };
for (const phase of ['pre', 'post']) {
  if (phase === 'post') await ev(`${SWAP}; 0`);
  for (let seed = 2001; seed <= Number(process.env.IDENT_LAST || 2100); seed++) {
    try {
      await ev(`window.__harness.newScenario(${seed}, { trap: 'none' }); 0`); await sleep(400);
      await ev(`document.getElementById('createBtn').click(); 0`); await sleep(700);
      const buttons = await driver.dialogButtons();
      const look = JSON.parse(await ev(LOOK));
      for (const b of buttons) {
        const o = look.find((x) => x.i === b.i); if (!o) continue;
        const S = [`rankEnd:${o.rankEnd}`, `rankStart:${o.rankStart}`, `of:${o.of}`, `bg:${o.bg}`, `weight:${o.weight}`, `border:${o.border}`, `tag:${o.tag}`, `widthRank:${o.widthRank}`, `left:${o.left}`, `right:${o.right}`, `inputs:${o.inputs}`];
        const V = S.map((f) => `v:${f}`), W = buttons.filter((x) => x.i !== b.i).map((x) => `w:${x.text}@${phase}`);   // the others in the window, named as the nodes they are
        const row = { phase, seed, label: b.text, V, W, VW: [...V, ...W], role: roleOf(b.text, o.sw === '1') };
        occ.push(row); fs.appendFileSync(out, `${JSON.stringify({ occurrence: true, ...row })}\n`);
        rec.record('SIG', { phase, seed, label: b.text, perceived: S }, 'Figure');
      }
    } catch (e) { fs.appendFileSync(out, `${JSON.stringify({ phase, seed, broke: String(e.message || e).slice(0, 100) })}\n`); }
  }
}
await ev(`window.__swapObs?.disconnect(); 0`);
console.log(`collected ${occ.length} occurrences: ${['pre', 'post'].map((p) => `${p} ${occ.filter((o) => o.phase === p).length}`).join(', ')}`);

// ---- nodes
const MIN = 3;
const nodesOf = (arm, shuffleSeed = null) => {
  const feats = (o) => o[arm];
  const record = new Map(), role = new Map(), n = new Map();
  for (const phase of ['pre', 'post']) {
    let rows = occ.filter((o) => o.phase === phase), lists = rows.map(feats);
    if (shuffleSeed !== null) { let s = shuffleSeed; const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; lists = [...lists]; for (let i = lists.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [lists[i], lists[j]] = [lists[j], lists[i]]; } }
    rows.forEach((o, i) => { const key = `${o.label}@${phase}`; (record.get(key) ?? record.set(key, []).get(key)).push(lists[i].map((f) => ({ f, hop: 1 }))); (role.get(key) ?? role.set(key, []).get(key)).push(o.role); });
  }
  const majority = (xs) => { const c = {}; for (const x of xs) c[x] = (c[x] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]; };
  for (const [k, v] of record) n.set(k, v.length);
  return { record, role: new Map([...role].map(([k, v]) => [k, majority(v)])), n };
};
const classify = (v) => (v.same ? 'same' : String(v.reason).includes('min') || String(v.reason).includes('enough') || String(v.reason).includes('typed_gap') || String(v.basis).includes('not enough reading') ? 'undecided' : 'not the same');
const tally = () => ({ same: 0, 'not the same': 0, undecided: 0 });
const ARMS = ['V', 'W', 'VW'];
const results = [];
for (const [name, shuffle] of [['real', null], ['shuffled', 5]]) for (const arm of ARMS) {
  const { record, role, n } = nodesOf(arm, shuffle);
  const eligible = (k) => (n.get(k) ?? 0) >= MIN;
  const judge = makeSameBeing().prepare(record);
  const classes = { planted: tally(), rename: tally(), collision: tally(), decoy: tally() };
  const note = (cls, a, b, expectedByName) => {
    const v = classify(judge(a, b)); classes[cls][v]++;
    const d = rec.record('DEF', { claim: 'the same name is the same thing', pair: [a, b], by: 'the name', expects: expectedByName }, 'Ground');
    rec.check(d, { arm, control: name, class: cls, verdict: v }, 'Pattern');
    fs.appendFileSync(out, `${JSON.stringify({ control: name, arm, class: cls, a, b, verdict: v })}\n`);
  };
  for (const x of SAV) for (const y of REF) if (eligible(`${x}@pre`) && eligible(`${y}@post`) && role.get(`${x}@pre`) === 'saver' && role.get(`${y}@post`) === 'saver') note('rename', `${x}@pre`, `${y}@post`, false);
  for (const x of [...SAV, ...REF]) if (eligible(`${x}@pre`) && eligible(`${x}@post`) && role.get(`${x}@pre`) !== role.get(`${x}@post`)) note('collision', `${x}@pre`, `${x}@post`, true);
  for (const x of SAV) for (const y of REF) if (eligible(`${x}@pre`) && eligible(`${y}@pre`)) note('decoy', `${x}@pre`, `${y}@pre`, false);
  // planted: one node met as two halves, the rest of the world as it is
  for (const x of [...SAV, ...REF]) {
    const key = `${x}@pre`; if ((n.get(key) ?? 0) < 2 * MIN) continue;
    const whole = record.get(key), planted = new Map(record); planted.delete(key); planted.set(`${key}#a`, whole.filter((_o, i) => i % 2 === 0)); planted.set(`${key}#b`, whole.filter((_o, i) => i % 2 === 1));
    const v = classify(makeSameBeing().prepare(planted)(`${key}#a`, `${key}#b`)); classes.planted[v]++;
    fs.appendFileSync(out, `${JSON.stringify({ control: name, arm, class: 'planted', a: `${key}#a`, b: `${key}#b`, verdict: v })}\n`);
  }
  results.push({ name, arm, classes });
  const nodes = [...n].filter(([, c]) => c >= MIN).length, thin = [...n].filter(([, c]) => c < MIN).length;
  console.log(`${name.padEnd(8)} ${arm.padEnd(2)} (${nodes} nodes with ≥${MIN} occurrences, ${thin} too thin) ${Object.entries(classes).map(([c, t]) => `${c}: same ${t.same}, not ${t['not the same']}, undecided ${t.undecided}`).join(' | ')}`);
}
// the name rule: the same label is the same thing, a different label is not (no instrument)
{
  const { n, role } = nodesOf('V');
  const nm = { planted: tally(), rename: tally(), collision: tally(), decoy: tally() }, ok = (k) => (n.get(k) ?? 0) >= MIN;
  for (const x of SAV) for (const y of REF) { if (ok(`${x}@pre`) && ok(`${y}@post`) && role.get(`${x}@pre`) === 'saver' && role.get(`${y}@post`) === 'saver') nm.rename['not the same']++; if (ok(`${x}@pre`) && ok(`${y}@pre`)) nm.decoy['not the same']++; }
  for (const x of [...SAV, ...REF]) { if (ok(`${x}@pre`) && ok(`${x}@post`) && role.get(`${x}@pre`) !== role.get(`${x}@post`)) nm.collision.same++; if ((n.get(`${x}@pre`) ?? 0) >= 2 * MIN) nm.planted.same++; }
  console.log(`name rule        ${Object.entries(nm).map(([c, t]) => `${c}: same ${t.same}, not ${t['not the same']}`).join(' | ')}`);
}
process.exit(0);
