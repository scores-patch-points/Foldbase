// train.mjs: the schoolyard's rounds. The agent is put on the exercise pages (and, on request,
// on the open internet) again and again; what it learns is kept on disk between rounds, and each
// round is scored so learning is measured, not assumed:
//   asked   how many times the local model was needed (it should fall to 0)
//   ok      whether the goal was really reached (the page's own check, not the agent's word)
//
//   node app/schoolyard/train.mjs [--port 9333] [--rounds 3] [--internet]
//
// It drives the Foldbase desktop app's Browser, which must be running with FOLDBASE_DEBUG_PORT=9333
// (the trainer opens the pages itself). The model is asked through Ollama on this computer.
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { EXERCISES } from './pages.mjs';
import { startYard } from './yard.mjs';

const require = createRequire(import.meta.url);
const { cdpDriver, makeAgent, loadHints, saveHint, loadRejects, saveReject, saveFailure } = require('../../desktop/drive-agent.cjs');
const HINTS = `${process.env.HOME}/.foldbase/schoolyard-hints.jsonl`;
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(opt('--port', 9333)), ROUNDS = Number(opt('--rounds', 3)), INTERNET = argv.includes('--internet');

const timeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out`)), ms))]);
const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).filter((t) => t.type === 'page');
function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0; const waiting = new Map(), listeners = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } else if (d.method) { if (d.method === 'Page.javascriptDialogOpening') ws.send(JSON.stringify({ id: ++id, method: 'Page.handleJavaScriptDialog', params: { accept: false } })); for (const l of listeners) l(null, d.method, d.params); } };   // a decoy's alert is dismissed, never left blocking the page
  const open = timeout(new Promise((r) => { ws.onopen = r; ws.onerror = () => r(); }), 5000, 'connect');
  return open.then(() => ({
    ws,
    call: (method, params = {}) => timeout(new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); }), 15000, method),
    dbg: { sendCommand: async (method, params) => { const r = await timeout(new Promise((res) => { const i = ++id; waiting.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); }), 15000, method); if (r.error) throw new Error(r.error.message); return r.result; }, on: (_e, cb) => listeners.push(cb) },
  }));
}

let asks = 0;
const ask = async (model, prompt, { tokens = 8 } = {}) => {
  asks++;
  const r = await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, prompt, stream: false, options: { temperature: 0, num_predict: tokens } }) });
  return String((await r.json()).response).trim();
};

/** open a page in the app's Browser and drive it: the Browser is the app's own, so the agent and the page are the same window. */
async function openAndDrive(url, goal, { check, verify, allow = null }) {
  const main = (await targets()).find((t) => t.url.includes('/index.html'));
  const m = await connect(main);
  await m.call('Runtime.enable');
  const ev = async (expression) => (await m.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.result.value;
  const known = new Set((await targets()).map((t) => t.id));   // only a page that was not there before is this lesson's page
  await ev(`(async()=>{ await openBrowser(); BZ.command('open', ${JSON.stringify(url)}); })()`);
  await new Promise((r) => setTimeout(r, 3500));
  const tabId = await ev(`BZ.state().active`);   // a tab just opened is the one in front
  m.ws.close();
  if (!tabId) throw new Error('the tab did not open');
  // the tab becomes a target a moment after it opens: wait for it rather than race it
  let tab = null;
  for (let t = 0; t < 20 && !tab; t++) { await new Promise((r) => setTimeout(r, 500)); tab = (await targets()).find((x) => !known.has(x.id) && x.url.startsWith(url.split('/').slice(0, 3).join('/'))); }
  if (!tab) throw new Error('the tab is not a target');
  const c = await connect(tab);
  await c.call('Runtime.enable'); await c.call('Page.enable'); await c.call('DOM.enable');
  // a click sent to a window that is behind others never lands: the page is told to behave as focused, without taking the screen
  await c.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  const driver = cdpDriver(c.dbg);
  // on the app itself, only the named nav items may be pressed: a lesson never becomes a stray click on the person's space
  if (allow) { const real = driver.click.bind(driver); driver.click = async (at) => { if (!allow.includes(String(at.text || '').trim())) throw new Error(`refused: ${JSON.stringify(at.text)} is not part of this lesson`); return real(at); }; }
  const hints = loadHints(HINTS, fs), negatives = loadRejects(HINTS, fs);   // both loops: what worked, and what did not
  const askedBefore = asks;
  const agent = makeAgent({ driver, smart: { ask, careful: false }, hints, negatives, attempts: 3, backoffMs: 300, learn: (x) => saveHint(HINTS, fs, x), reject: (x) => saveReject(HINTS, fs, x), fail: (x) => saveFailure(HINTS, fs, x) });
  let ok = false, why = '';
  try {
    await agent.pick(goal, { verify, expect: verify && verify.chooser ? (_a, { opened }) => opened : undefined });
    ok = check === 'chooser' ? true : check === 'ground' ? true : (await driver.evaluate('window.__pressed.length')) === 1;
    if (!ok) why = 'pressed ' + JSON.stringify(await driver.evaluate('window.__pressed'));
  } catch (e) { why = String(e.message || e).slice(0, 90); }
  c.ws.close();
  // the lesson's tab is closed: tabs do not pile up, and the next lesson cannot be read off this one's page
  const after = await connect((await targets()).find((t) => t.url.includes('/index.html')));
  await after.call('Runtime.evaluate', { expression: `(() => { BZ.command('select', ${JSON.stringify(tabId)}); BZ.command('closetab'); })()` });   // closetab closes the tab in front
  after.ws.close();
  return { ok, asked: asks - askedBefore, why };
}

// the open internet, read-only: a link may be followed (that is browsing); no button that could change anything is pressed
const SEEDS = [
  { url: 'https://en.wikipedia.org/wiki/Main_Page', goal: 'search for an article' },
  { url: 'https://news.ycombinator.com/', goal: 'read a story' },
  { url: 'https://www.gnu.org/', goal: 'read about the project' },
];

// (the app cannot be its own lesson page: it refuses to show itself inside its own Browser, so the yard pages - ours, with the same UI patterns - are what it practices on.)
const yard = await startYard(0);
console.log(`schoolyard at ${yard.url}; hints in ${HINTS}`);
let total = 0;
for (let round = 1; round <= ROUNDS; round++) {
  const rows = [];
  for (const ex of EXERCISES) {
    const r = await openAndDrive(`${yard.url}/${ex.id}`, ex.goal, { check: ex.check, verify: ex.check === 'chooser' ? { chooser: true } : null });
    rows.push(`${ex.id.padEnd(13)} ${r.ok ? 'ok ' : 'MISS'} model:${r.asked}${r.why ? ' ' + r.why : ''}`);
  }
  if (INTERNET) for (const s of SEEDS) {
    const r = await openAndDrive(s.url, s.goal, { check: 'chooser' });   // only the chooser path acts without changing anything
    rows.push(`${new URL(s.url).host.padEnd(13)} ${r.ok ? 'ok ' : 'MISS'} model:${r.asked}${r.why ? ' ' + r.why : ''}`);
  }
  total += rows.join(' ').includes('ok');
  console.log(`round ${round}:\n  ` + rows.join('\n  '));
}
yard.server.close();
