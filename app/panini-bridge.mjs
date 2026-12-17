// panini-bridge.mjs: Foldbase's way to the best reader the suite has, Panini's canonical read (Zenodotus's readDocument, laid out by layer: words with their roles, clauses with who did what to whom and whether it was
// denied, sentences, the pronouns). It is a LOCAL SERVICE and nothing else: the reader needs the owner's priors (about 500 MB) and checkouts of three repositories, so it cannot run in a page; the page asks this computer.
//
//   NO DEFAULT PATHS. The reader is refused by name until the owner has named where each of its parts is (the same rule Panini's own read.mjs holds). Nothing is guessed. The reader writes its read
//   to a pharos log, so PHAROS (that log's folder) is one of the names; serve.mjs gives it this instance's own log when the owner names no other.
//   EVERY ANSWER IS KEPT. A text read once is read again from here (by the hash of the text and the language), so asking twice costs nothing and a restart loses nothing.
//   ONE AT A TIME. The reader holds one read at a time; requests wait their turn. A read that takes too long ends the reader's process, and the next read starts a new one.
//   WHAT COMES BACK IS SLIMMED. The word parts and the hypercube are left out (the page does not draw them, and they are most of the size); everything else, including every gap the reader names, is kept as it came.
//
// The pieces that decide things (what is missing, the key of a text, what is kept, what is refused) are plain functions given their tools, and are tested without the reader; a test that runs the real reader skips,
// saying so, where it is not set up.
import { spawn as nodeSpawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA = 'PaniniLayers@1';
export const NAMED = ['PANINI', 'ZENODOTUS', 'KHORA_PRIORS_DIR', 'PHAROS_HOME', 'PHAROS'];   // what the owner must name
export const MAX_CHARS = 100_000;     // typed gap: a hand-set size of the text one read may be given
export const READ_MS = 180_000;       // typed gap: a hand-set time a read may take before its process is ended
export const KEEP_MAX = 2_000;        // typed gap: a hand-set number of answers kept in memory (the files on disk are not counted)
const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'panini-worker.mjs');
const LANG = /^[a-z]{3}$/;   // regex-ok: the shape of an ISO 639-3 code

/** what is not set up: [{ name, why }]. A name is missing when it is not given, and also when it points at nothing. */
export function missing(env, exists = (p) => fs.existsSync(p)) {
  const out = [];
  for (const name of NAMED) {
    if (!env[name]) out.push({ name, why: 'not given' });
    else if (name !== 'PHAROS' && !exists(env[name])) out.push({ name, why: 'there is nothing at ' + env[name] });
  }
  // the reader finds Panini BESIDE Zenodotus, under the name Panini: a Panini anywhere else is not the one it reads
  if (env.PANINI && env.ZENODOTUS && !out.some((o) => o.name === 'PANINI' || o.name === 'ZENODOTUS') && path.resolve(env.ZENODOTUS, '..', 'Panini') !== path.resolve(env.PANINI)) out.push({ name: 'PANINI', why: 'the reader finds Panini beside Zenodotus, at ' + path.resolve(env.ZENODOTUS, '..', 'Panini') });
  return out;
}
/** the key a text is kept under: the same text and language give the same key on every device, and a new schema gives new keys */
export const keyOf = (text, language) => createHash('sha256').update(`${SCHEMA}|${language}|${text}`).digest('hex');
/** the answer without what the page does not draw: the word parts (morpheme) and the hypercube. Everything else, gaps included, is as the reader gave it. */
export function slim(layers) {
  const { cube, ...rest } = layers || {};   // eslint-disable-line no-unused-vars
  return { ...rest, sentences: (layers.sentences || []).map(({ morpheme, ...s }) => s) };   // eslint-disable-line no-unused-vars
}

/** the reader as a service. `spawn` and `fs` are given in tests; `cacheDir` is where answers are kept (nothing is written there until a read is made). */
export function makePanini({ env = process.env, spawn = nodeSpawn, files = fs, cacheDir = null, now = () => Date.now(), maxChars = MAX_CHARS, readMs = READ_MS, exists } = {}) {
  const kept = new Map();   // key -> layers, most recent last
  let child = null, buf = '', wait = new Map(), seq = 0, turn = Promise.resolve(), starts = 0;
  const status = () => { const m = missing(env, exists); return { configured: m.length === 0, missing: m, schema: SCHEMA, maxChars }; };
  const remember = (k, v) => { kept.delete(k); kept.set(k, v); while (kept.size > KEEP_MAX) kept.delete(kept.keys().next().value); };
  const fromDisk = (k) => { if (!cacheDir) return null; try { return JSON.parse(files.readFileSync(path.join(cacheDir, k + '.json'), 'utf8')); } catch (e) { return null; } };
  const toDisk = (k, v) => { if (!cacheDir) return; try { files.mkdirSync(cacheDir, { recursive: true }); files.writeFileSync(path.join(cacheDir, k + '.json'), JSON.stringify(v)); } catch (e) { /* kept in memory only */ } };
  function end(why) { const w = wait; wait = new Map(); for (const [, p] of w) { clearTimeout(p.timer); p.reject(new Error(why)); } child = null; buf = ''; }
  function start() {
    starts++;
    const args = [...String(env.PANINI_NODE_ARGS || '').split(' ').filter(Boolean), WORKER];
    const c = spawn(process.execPath, args, { env: { ...env, FOLD_FEATCTX_DIR: env.FOLD_FEATCTX_DIR || path.join(env.PANINI, 'tables'), PHAROS_CHATTER: env.PHAROS_CHATTER || path.join(env.PHAROS, 'chatter') }, stdio: ['pipe', 'pipe', 'inherit'] });
    c.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(line); } catch (e) { continue; } const p = wait.get(m.id); if (!p) continue; wait.delete(m.id); clearTimeout(p.timer); if (m.ok) p.resolve(m.layers); else p.reject(new Error(m.error || 'the reader refused')); }
    });
    c.on('exit', () => { if (child === c) end('the reader\'s process ended'); });
    c.on('error', (e) => { if (child === c) end('the reader could not start: ' + e.message); });
    child = c; return c;
  }
  const ask = (text, language) => new Promise((resolve, reject) => {
    const c = child || start(), id = ++seq, timer = setTimeout(() => { wait.delete(id); reject(new Error('the read took too long')); try { c.kill(); } catch (e) { /* gone */ } }, readMs);
    wait.set(id, { resolve, reject, timer }); c.stdin.write(JSON.stringify({ id, text, language }) + '\n');
  });
  /** read a text: { layers, from: 'memory' | 'disk' | 'reader' }. Refused by name when the reader is not set up. */
  async function read(text, language = 'eng') {
    const s = status(); if (!s.configured) throw Object.assign(new Error('the reader is not set up: ' + s.missing.map((m) => m.name + ' (' + m.why + ')').join(', ')), { code: 'NOT_SET_UP', missing: s.missing });
    if (typeof text !== 'string' || !text.trim()) throw Object.assign(new Error('there is no text to read'), { code: 'EMPTY' });
    if (text.length > maxChars) throw Object.assign(new Error('the text is longer than ' + maxChars + ' characters'), { code: 'TOO_LONG' });
    if (!LANG.test(String(language))) throw Object.assign(new Error('the language is a three-letter code'), { code: 'LANGUAGE' });
    const k = keyOf(text, language); if (kept.has(k)) { const v = kept.get(k); remember(k, v); return { layers: v, from: 'memory' }; }
    const d = fromDisk(k); if (d) { remember(k, d); return { layers: d, from: 'disk' }; }
    const run = turn.then(() => ask(text, language)); turn = run.catch(() => {});
    const layers = slim(await run); remember(k, layers); toDisk(k, layers); return { layers, from: 'reader' };
  }
  return { status, read, close() { if (child) { try { child.kill(); } catch (e) { /* gone */ } } end('closed'); }, get started() { return starts; }, get keptCount() { return kept.size; } };
}

/** the two routes of the bridge, for serve.mjs: GET /panini/state and POST /panini/read ({ text, language }). Returns true when the request was one of them. `say(res, code, body)` is the server's own answer. */
export async function paniniRoute(req, res, u, panini, say, { bodyMax = 400_000 } = {}) {
  if (u.pathname === '/panini/state' && req.method === 'GET') { say(res, 200, panini.status()); return true; }
  if (u.pathname !== '/panini/read') return false;
  if (req.method !== 'POST') { say(res, 405, { error: 'method' }); return true; }
  let body = ''; for await (const chunk of req) { body += chunk; if (body.length > bodyMax) { say(res, 413, { error: 'too large' }); return true; } }
  let m; try { m = JSON.parse(body); } catch (e) { say(res, 400, { error: 'not JSON' }); return true; }
  try { const r = await panini.read(m && m.text, m && m.language); say(res, 200, r); }
  catch (e) { say(res, { NOT_SET_UP: 501, EMPTY: 400, TOO_LONG: 413, LANGUAGE: 400 }[e.code] || 502, { error: String(e.message), ...(e.missing ? { missing: e.missing } : {}) }); }
  return true;
}
