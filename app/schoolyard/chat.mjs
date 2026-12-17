// chat.mjs: talk to the agent instead of writing goals into a script.
// Every line you type is a goal for the page open in the app's Browser; it chooses a control,
// acts, and reads the ground back to see whether it worked - and what it learns is kept, like
// every other run. Slash lines are for asking it things, not for doing:
//   /see    what it sees on the page now (the schema)
//   /know   what it has learned (concepts -> controls, and the notes from watching pages)
//   /quit
// Safety, unchanged: it may open a file chooser (nothing is put in it) or follow a link. It never
// presses a button that could change something on a site.
//
//   node app/schoolyard/chat.mjs [--port 9333]
import fs from 'node:fs';
import readline from 'node:readline';
import { createRequire } from 'node:module';
import { loadNotes } from './study.mjs';

const require = createRequire(import.meta.url);
const { cdpDriver, makeAgent, loadHints, saveHint, loadRejects, saveReject } = require('../../desktop/drive-agent.cjs');
const HINTS = `${process.env.HOME}/.foldbase/schoolyard-hints.jsonl`;
const argv = process.argv.slice(2), at = argv.indexOf('--port'), PORT = at >= 0 ? Number(argv[at + 1]) : 9333;

const timeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out`)), ms))]);
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).filter((t) => t.type === 'page' && t.url.startsWith('http'));
function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0; const waiting = new Map(), listeners = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } else if (d.method) for (const l of listeners) l(null, d.method, d.params); };
  return timeout(new Promise((r) => { ws.onopen = r; ws.onerror = () => r(); }), 5000, 'connect').then(() => ({
    ws,
    call: (method, params = {}) => timeout(new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); }), 15000, method),
    dbg: { sendCommand: async (method, params) => { const r = await timeout(new Promise((res) => { const i = ++id; waiting.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); }), 15000, method); if (r.error) throw new Error(r.error.message); return r.result; }, on: (_e, cb) => listeners.push(cb) },
  }));
}
const ask = async (model, prompt, { tokens = 8 } = {}) => { const r = await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, prompt, stream: false, options: { temperature: 0, num_predict: tokens } }) }); return String((await r.json()).response).trim(); };

// the page it talks to: the tab the app says is in front (not a stale target of a tab already closed)
const front = await (async () => {
  const main = await connect((await targets()).find((t) => t.url.includes('/index.html')));
  await main.call('Runtime.enable');
  // select it first: a background tab's renderer is throttled, and a call into it hangs
  const d = await main.call('Runtime.evaluate', { expression: `(async () => { await openBrowser(); const tabs = BZ.state().tabs.filter((x) => /^https?:/.test(x.url || '') && !String(x.url).includes('127.0.0.1:8893')); const t = tabs[tabs.length - 1]; if (!t) return null; BZ.command('select', t.id); return t.url; })()`, awaitPromise: true, returnByValue: true });   // regex-ok: a URL's scheme
  main.ws.close();
  return d.result.result.value;
})();
const page = front && (await targets()).find((t) => t.url === front);
if (!page) { console.error('no web page is open in the app\'s Browser - open one first'); process.exit(2); }
const c = await connect(page);
await c.call('Runtime.enable'); await c.call('Page.enable'); await c.call('DOM.enable');
const drv = cdpDriver(c.dbg);
const realClick = drv.click.bind(drv);
drv.click = async (at) => { if (!/^(a|link)$/.test(String(at.role || '')) && !/file|upload/i.test(String(at.text || ''))) throw new Error(`refused: ${JSON.stringify(at.text)} is not a link or an upload`); return realClick(at); };   // regex-ok: an element's tag; TYPED GAP: the words file/upload are English, not read
const hints = loadHints(HINTS, fs), negatives = loadRejects(HINTS, fs), notes = loadNotes();
// when unsure it asks here, and the next line typed is the answer
let answering = null;
const choose = (goal, options) => new Promise((resolve) => {
  console.log(`  I am not sure what "${goal}" means here. Which one?`);
  options.forEach((o, i) => console.log(`    ${i + 1}) ${o}`));
  console.log('    0) none of these');
  answering = (line) => resolve(options[Number(line) - 1] ?? null);
  rl.prompt();
});
const agent = makeAgent({ driver: drv, smart: { ask }, hints, negatives, notes, choose, attempts: 3, backoffMs: 300, learn: (x) => saveHint(HINTS, fs, x), reject: (x) => saveReject(HINTS, fs, x), journal: (x) => { if (x.step === 'learned') console.log('  (learned', JSON.stringify(x.goal), '->', JSON.stringify(x.control.text || x.control.aria), ')'); } });

console.log(`talking about ${page.url}`);
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
rl.prompt();
let done = false;
rl.on('line', async (line) => {
  if (done) return;
  if (answering) { const answer = answering; answering = null; return answer(line.trim()); }
  const said = line.trim(); if (!said) return rl.prompt();
  if (said === '/quit') { done = true; rl.close(); c.ws.close(); return; }
  if (said === '/know') {
    console.log([...hints].slice(-8).map(([k, v]) => `  ${k} -> ${JSON.stringify(v.text || v.aria)}`).join('\n') || '  (nothing learned yet)');
    for (const [k, v] of [...notes].slice(-3)) console.log(`  notes for ${k}: ${v.slice(-2).join(' / ')}`);
    return rl.prompt();
  }
  try {
    if (said === '/see') { const cs = await drv.candidates(); console.log(cs.map((x) => `${x.i}. ${x.role} ${JSON.stringify(x.text || x.aria)}${x.where && x.where !== 'page' ? ` [in: ${x.where}]` : ''}`).join('\n')); return rl.prompt(); }
    const r = await agent.pick(said, { expect: (after, { before, opened }) => opened || after !== before });
    console.log(' ', r);
  } catch (e) { console.log(' ', String(e.message || e).slice(0, 140)); }
  if (!done) rl.prompt();
});
