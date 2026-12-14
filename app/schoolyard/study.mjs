// study.mjs: watch and listen to a page, and learn from it without touching anything.
// It opens the page in the app's Browser (read only: it never clicks), reads what is on it
// (Alhazen reads the text into keys/formats/structure), asks the local model what the page
// is teaching as one-line lessons, and keeps them under CONCEPTS - the same referents the
// agent's memory uses - so later choosing can consult them. Nothing is uploaded anywhere.
//
//   node app/schoolyard/study.mjs <url> [--port 9333] [--model gemma2:2b]

import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Alhazen = require('/Users/mlacy/Downloads/workspace/Alhazen/alhazen.js');
export const NOTES = `${process.env.HOME}/.foldbase/study.jsonl`;

const STOP = new Set(['the', 'a', 'an', 'my', 'to', 'of', 'on', 'in', 'with', 'and', 'or', 'for', 'it', 'this', 'that', 'is', 'from']);
export const conceptOf = (goal) => [...new Set(String(goal || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)))].sort().join('-');

/** the notes kept so far, by concept: Map<concept, string[]> */
export function loadNotes(file = NOTES, fsLike = fs) {
  const out = new Map();
  let raw = ''; try { raw = fsLike.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of raw.split('\n')) { if (!line.trim()) continue; try { const x = JSON.parse(line); if (x && x.concept && x.note) out.set(x.concept, [...(out.get(x.concept) || []), x.note]); } catch { /* a half-written line */ } }
  return out;
}
export const saveNote = (note, file = NOTES, fsLike = fs) => { fsLike.appendFileSync(file, JSON.stringify({ ...note, at: new Date().toISOString() }) + '\n'); };

const timeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out`)), ms))]);
const targets = async (port) => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === 'page');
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

/** open `url` in the app's Browser (read only), return its text once it is loaded */
export async function watch(url, { port = 9333, waitMs = 6000 } = {}) {
  const main = await connect((await targets(port)).find((t) => t.url.includes('/index.html')));
  await main.call('Runtime.enable');
  const ev = async (expression) => (await main.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.result.value;
  await ev(`(async()=>{ await openBrowser(); BZ.command('open', ${JSON.stringify(url)}); })()`);
  await new Promise((r) => setTimeout(r, waitMs));
  const host = url.split('/').slice(0, 3).join('/');
  await ev(`(() => { const t = BZ.state().tabs.find((x) => (x.url || '').startsWith(${JSON.stringify(host)})); if (t) BZ.command('select', t.id); })()`);
  main.ws.close();
  let tab = null;
  for (let t = 0; t < 20 && !tab; t++) { await new Promise((r) => setTimeout(r, 500)); tab = (await targets(port)).find((x) => x.url.startsWith(host)); }
  if (!tab) throw new Error('the page did not open');
  const c = await connect(tab);
  await c.call('Runtime.enable');
  const read = async (expression) => (await c.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.result.value;
  const text = String(await read('document.body.innerText')).slice(0, 20000);
  const els = JSON.parse(await read(`JSON.stringify([...document.querySelectorAll('button,a[href],input,li')].slice(0, 60).map((e) => { const r = e.getBoundingClientRect(); return { tag: e.tagName.toLowerCase(), x: r.x, y: r.y, w: r.width, h: r.height, text: (e.textContent || e.getAttribute('aria-label') || e.type || '').trim().slice(0, 60) }; }))`));
  c.ws.close();
  return { text, els, title: tab.title };
}

export async function study(url, { port = 9333, model = 'gemma2:2b', file = NOTES } = {}) {
  const page = await watch(url, { port });
  const seeing = Alhazen.structuralProposer(page.text, page.els);   // what it is looking at, as structure
  const ask = async (prompt) => { const r = await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, prompt, stream: false, options: { temperature: 0, num_predict: 160 } }) }); return String((await r.json()).response).trim(); };
  const answer = await ask(`A page titled ${JSON.stringify(page.title)} is a lesson. Read it and write up to 3 one-line lessons that would help someone USE it later, each starting with a verb ("open ...", "click ...", "choose ..."). Number them. No other words.\n\nThe page:\n${page.text.slice(0, 6000)}`);
  const lessons = answer.split('\n').map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim()).filter((l) => l.length > 8).slice(0, 3);
  const concept = conceptOf(page.title.replace(/\s*[-|].*$/, ''));
  for (const note of lessons) saveNote({ concept, note, source: url, kind: seeing.kindName }, file);
  return { title: page.title, kind: seeing.kindName, concept, lessons };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const at = process.argv.indexOf('--port'), url = process.argv[2], port = at >= 0 ? Number(process.argv[at + 1]) : 9333;
  if (!url) { console.error('usage: node app/schoolyard/study.mjs <url> [--port 9333]'); process.exit(2); }
  const r = await study(url, { port });
  console.log(`watched ${JSON.stringify(r.title)} (${r.kind}) - kept under ${JSON.stringify(r.concept)}:`);
  for (const l of r.lessons) console.log('  -', l);
}
