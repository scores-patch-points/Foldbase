// seeing-run.mjs (seeing-PREREG.md): the agent learns only from what it sees after it has saved.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fillDialog, whichField } from './doer.mjs';
import { readRequest } from './read-request.mjs';
import { choose } from './box-choose.mjs';
import { snapshot, lookAtNew, judge } from './readback.mjs';

const { cdpDriver } = createRequire(import.meta.url)('../../desktop/drive-agent.cjs');
const pharos = await import('./log.mjs');
const log = pharos.open('default', { writer: 'schoolyard-seeing' });
if (!pharos.hasKind(log, 'seen-lesson')) pharos.weave(log, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:seen-lesson', body: { name: 'seen-lesson', cell: 'EVA·Figure' } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromePath = ['', 'Applications', ['Goo', 'gle Chrome.app'].join(''), 'Contents', 'MacOS', ['Goo', 'gle Chrome'].join('')].join('/');
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=9454', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'seeing-'))}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => chrome.kill());
let target = null;
for (let i = 0; i < 40 && !target; i++) { await sleep(500); target = await fetch('http://127.0.0.1:9454/json/list').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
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
await send('Page.navigate', { url: `file://${os.homedir()}/.foldbase/exams/shapeshift-harness-5c29-invites.html` });
await sleep(4000);

const low = (s) => String(s || '').trim().toLowerCase();
const exact = (e, t) => low(e.title) === low(t.title) && e.date === t.date && e.start === t.start && e.end === t.end && low(e.location) === low(t.location) && (t.guest ? e.guests.length === 1 && low(e.guests[0]) === low(t.guest) : !e.guests.length) && e.repeat === t.repeat;
const sign = (b) => `${b.label}|${b.placeholder || ''}`;
let s = 11;
const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
const out = new URL('./seeing-results-2.jsonl', import.meta.url);
fs.writeFileSync(out, '');
const RUN = new Date().toISOString();

for (const arm of ['off', 'seeing', 'shuffled']) {
  const known = new Map();   // `${part}|${box}` -> right, the latest standing
  const marks = [];
  const pickBox = async (part, fields) => {
    if (arm !== 'off') {
      const good = fields.find((c) => known.get(`${part}|${sign(c)}`) === true);
      if (good) return good;
      fields = fields.filter((c) => known.get(`${part}|${sign(c)}`) !== false);
    }
    const i = await choose(part, fields, ask);
    return i < 0 ? null : fields[i];
  };
  for (let seed = 901; seed <= 960; seed++) {
    const row = { arm, seed };
    try {
      await ev(`window.__harness.newScenario(${seed}, { arch: 'dialog', trap: 'none' }); 0`); await sleep(500);
      const brief = await ev(`document.getElementById('panelHost').shadowRoot.getElementById('brief').textContent`);
      const before = await snapshot(ev);
      await ev(`document.getElementById('createBtn').click(); 0`); await sleep(700);
      const did = await fillDialog(brief, { driver, ask, today: '2026-12-14', read: readRequest, pickBox });
      await ev(`document.getElementById('stage').classList.add('off'); 0`);
      const look = await lookAtNew(ev, driver, before, sleep);
      const seen = look.appeared ? judge(look.text, readRequest(brief)) : {};
      // the lesson: what was seen, traced back to the box chosen
      for (const [part, box] of Object.entries(did.used || {})) {
        if (!look.appeared || seen[part] === undefined) continue;
        let right = seen[part];
        if (arm === 'shuffled') { marks.push(right); right = marks[Math.floor(rnd() * marks.length)]; }
        known.set(`${part}|${box}`, right);
        if (arm === 'seeing') pharos.weave(log, { cell: 'EVA·Figure', kind: 'seen-lesson', addr: `lesson:${part}:${box}`, body: { run: RUN, part, box, right, seed } });
      }
      const truth = await ev(`({ task: window.__harness.scenario.task, saved: window.__harness.saved, sent: window.__harness.sent.length })`);
      const ok = truth.saved.length === 1 && exact(truth.saved[0], truth.task);
      Object.assign(row, { outcome: ok ? 'right' : truth.saved.length ? 'saved-wrong' : 'nothing', inviteOnWrong: !ok && truth.sent > 0, claimed: !!did.saved, appeared: look.appeared, seen, used: did.used });
    } catch (e) { row.outcome = 'broke'; row.why = String(e.message || e).slice(0, 120); }
    fs.appendFileSync(out, `${JSON.stringify(row)}\n`);
  }
  const all = fs.readFileSync(out, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => r.arm === arm);
  const line = (rs) => `right ${rs.filter((r) => r.outcome === 'right').length}, saved wrong ${rs.filter((r) => r.outcome === 'saved-wrong').length}, invites on a wrong event ${rs.filter((r) => r.inviteOnWrong).length}, nothing ${rs.filter((r) => r.outcome === 'nothing').length}, broke ${rs.filter((r) => r.outcome === 'broke').length}`;
  console.log(`${arm.padEnd(8)} all 60: ${line(all)}\n${' '.repeat(8)} last 30: ${line(all.slice(30))}`);
}
process.exit(0);
