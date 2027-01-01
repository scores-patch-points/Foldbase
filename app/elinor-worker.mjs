// elinor-worker.mjs: one long-lived process that reads a page's text through Elinor's one reading door, for elinor-bridge.mjs. Nothing else starts it.
//
// A line on stdin is { id, text, thread? } (thread: the language of the talk a message is part of); a line on stdout is { id, ok, read } or { id, ok: false, error }.
// The log every read is written to is the one this process was started with (PHAROS), for all its life: the reader keeps hold of the first it opens.
// The read is Elinor's own, whole: readDocument with every capacity on and its dictionary answering. No option here turns anything down; where the reader refuses, the refusal is the answer.
//
// THE LOG IS SEALED before anything is read (pharos's own sealing, under the key this process was given); an Elinor whose pharos cannot seal is refused. With --words it reads nothing: it answers
// { id, words } with what the install's dictionary gives for them, and writes nothing.
//
// THE PAGE'S TEXT CANNOT LEAVE BY THIS PROCESS. Before any of the reader is loaded, every connection to anywhere but this computer is refused (the reader needs only the dictionary's door, which is here).
import fs from 'node:fs';
import net from 'node:net';
import dns from 'node:dns';
import readline from 'node:readline';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isHere, slimRead } from './elinor-bridge.mjs';

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0], given = o && typeof o === 'object' ? o : { host: typeof args[1] === 'string' ? args[1] : 'localhost' };
  if (!given.path && !isHere(given.host || 'localhost')) { const e = new Error(`refused: the reader may not reach ${given.host}`); process.nextTick(() => this.destroy(e)); return this; }
  return connect.apply(this, args);
};
const lookup = dns.lookup;   // a name that is not this computer's is not even asked about
dns.lookup = (name, ...rest) => { const done = rest[rest.length - 1]; if (isHere(name)) return lookup(name, ...rest); process.nextTick(() => done(new Error(`refused: the reader may not look up ${name}`))); };

// what the reader's parts print is theirs, not an answer: only answers go to stdout
const answer = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk, ...rest) => process.stderr.write(chunk, ...rest);
const say = (o) => answer(JSON.stringify(o) + '\n');

const at = (...p) => pathToFileURL(path.join(process.env.PANINI_HOME, 'reader', ...p)).href;
const prior = (name) => { try { return JSON.parse(fs.readFileSync(path.join(process.env.KHORA_PRIORS_DIR, name), 'utf8')); } catch { return null; } };
let door = null;
const open = () => (door ||= (async () => { const [r, g, n] = await Promise.all([import(at('reading.js')), import(at('the-fold', 'pharos-gate.mjs')), import(at('adapters', 'text', 'non-personal.js'))]);
  return { ...r, capacitiesOf: g.capacitiesOf, times: n.timeNamesOf(prior('time-prior.json')) }; })());

if (process.argv.includes('--words')) {
  let dict = null; const openDict = () => (dict ||= import(process.env.WIKTIONARY_READER).then(({ Dictionary }) => { const none = path.join(process.env.WIKTIONARY_PACK, 'none'); return new Dictionary({ pack: process.env.WIKTIONARY_PACK, learned: none, changed: none, delta: none }); }));
  for await (const line of readline.createInterface({ input: process.stdin })) {
    let m; try { m = JSON.parse(line); } catch { continue; }
    try {
      const d = await openDict(), entries = [];
      for (const w of m.words) { const r = d.resolve(String(w), { learn: false }); for (const e of (r.found && r.entries) || []) entries.push({ word: String(e.w || w), language: String(e.n || e.c || ''), code: String(e.c || ''), kind: String(e.p || ''), senses: (e.s || []).map((s) => ({ says: (s.g || []).map(String), of: String(s.of || ''), tags: (s.tags || []).map(String) })).filter((s) => s.says.length || s.of) }); }
      say({ id: m.id, ok: true, entries: entries.filter((e) => e.senses.length) });
    } catch (e) { say({ id: m.id, ok: false, code: 'REFUSED', error: String((e && e.message) || e).slice(0, 300) }); }
  }
  process.exit(0);
}

let sealed = null;
const seal = () => (sealed ||= import(pathToFileURL(path.join(process.env.PHAROS_HOME, 'lib', 'disk.mjs')).href).then((d) => { if (!process.env.FOLDBASE_LOG_KEY || !d.sealDir(process.env.PHAROS)) throw new Error('not sealed'); }));
let chain = Promise.resolve();
for await (const line of readline.createInterface({ input: process.stdin })) {
  chain = chain.then(async () => {
    let m; try { m = JSON.parse(line); } catch { return; }
    try { await seal(); } catch { say({ id: m.id, ok: false, code: 'UNSEALED', error: 'this Elinor cannot keep its working notes sealed, so nothing was read. A newer one can' }); return; }
    try {
      const { readDocument, placeLanguage, capacitiesOf, times } = await open(), text = String(m.text);
      // which language it is, is the reader's own judgement of the text. Only where a message has too little in it to tell is it the talk's (the rule of the reader's own readerFor)
      const placed = await placeLanguage(text), language = placed.language || (typeof m.thread === 'string' && m.thread) || null;
      if (!language) { say({ id: m.id, ok: false, code: 'LANGUAGE', error: String(placed.detail || 'its language could not be told').slice(0, 300) }); return; }
      const began = Date.now(), w = await readDocument(text, language === 'eng' ? {} : { language });
      const cap = capacitiesOf(w);
      say({ id: m.id, ok: true, read: slimRead(w, { text, language, ms: Date.now() - began, used: cap.used, available: cap.available, times: language === 'eng' ? times : new Set() }) });
    } catch (e) { say({ id: m.id, ok: false, code: 'REFUSED', error: String((e && e.message) || e).slice(0, 600) }); }
  });
}
