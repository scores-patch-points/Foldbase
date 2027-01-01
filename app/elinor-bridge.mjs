// elinor-bridge.mjs: Foldbase's way to Elinor, the reader installed on this computer. It reads one page's text, whole, and answers with what a page can be made clickable from: the sentences, the names and where
// each stands, what the page has them doing, and what the reader could not do. Used by the desktop app's Browse ("Interactive"), over /elinor/state, /elinor/read, /elinor/word and /elinor/forget.
//
//   ELINOR IS NOT IN HERE. This file knows where an install says it is running (run/instance.json and run/env.json, which its own start writes when it is whole) and asks it to read. Nothing of the reader, its
//   dictionary or its library is part of Foldbase. Where there is no install, or it is not running, or its dictionary does not answer, or it answers with another edition, that is said and nothing is read.
//   ONE DOOR, NOTHING TURNED DOWN. The worker calls the reader's own readDocument with every capacity on. A read that used fewer capacities than the language has is not passed on.
//   NOTHING LEAVES. The dictionary must be on this computer; the worker refuses every connection elsewhere; it is given the install's settings and not this app's own (no keys, no tokens).
//   ONE AT A TIME, AND IT GOES AWAY. One process, one read at a time; asking for another page or leaving ends the read; after a while with nothing to do the process ends and its memory is given back.
//   NOTHING IS KEPT HERE. The reader writes each read to a log by its own rule. That log is a folder of Foldbase's own, never the install's, sealed (pharos's own sealing) under a key made for that one process and
//   held only in its memory, and deleted when the process ends. A reading worth keeping is kept by the page, sealed in the Foldbase's own store (readings.mjs). What is not to be remembered gets a process of its own,
//   ended when its read ends. What versions before this one kept as plain files (pages/, log/) is deleted at the start.
//   WORDS. The dictionary the install reads with (Wiktionary, on this computer) can be asked for a word's senses: a second small process, which writes nothing.
import { spawn as nodeSpawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import nodeFs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA = 'ElinorPage@2';
export const MAX_CHARS = 120_000;      // typed gap: a hand-set size of the text one read may be given; a longer page is refused, never cut
export const READ_MS = 15 * 60_000;    // typed gap: a hand-set time a read may take before its process is ended
export const WORD_MS = 60_000;         // typed gap: a hand-set time one word may take
export const IDLE_MS = 3 * 60_000;     // typed gap: a hand-set time the reader's process is kept with nothing to do
export const LOG_MAX = 300e6;           // typed gap: a hand-set size of the reader's log, past which it is begun again
const COULD = 3;                       // typed gap: a hand-set number of the likeliest shown for a pointing word that is not settled
const NAMED = ['PHAROS_HOME', 'PANINI_HOME', 'KHORA_PRIORS_DIR', 'HL_DOOR'];   // what a running install must have said
const PASSED = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'USER'];                      // all the worker gets of this process's own settings
const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'elinor-worker.mjs');

/** whether a host name is this computer */
export const isHere = (host) => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(String(host || '').toLowerCase());
const doorHere = (url) => { try { const u = new URL(url); return u.protocol === 'http:' && isHere(u.hostname); } catch { return false; } };

/** where an install may be: the one named (ELINOR_HOME, or the line in ~/.foldbase/elinor-home), else the places its own instructions put it */
export function homesOf({ env = process.env, files = nodeFs, home = os.homedir() } = {}) {
  if (env.ELINOR_HOME) return [env.ELINOR_HOME];
  try { const named = files.readFileSync(path.join(home, '.foldbase', 'elinor-home'), 'utf8').trim(); if (named) return [named]; } catch { /* none named */ }
  return ['elinor', 'nexus/elinor', 'nexus/instance'].map((p) => path.join(home, ...p.split('/')));
}
/** the running install: { home, id, env, words } or { gap: 'none' | 'not_started' | 'broken', home?, why } */
export function findInstance(opts = {}) {
  const files = opts.files || nodeFs, homes = homesOf(opts); let seen = '';
  for (const home of homes) {
    if (!files.existsSync(home)) continue; seen ||= home;
    let inst, env; try { inst = JSON.parse(files.readFileSync(path.join(home, 'run', 'instance.json'), 'utf8')); env = JSON.parse(files.readFileSync(path.join(home, 'run', 'env.json'), 'utf8')); } catch { continue; }
    const bad = inst.schema !== 'Instance@1' ? `it says it is ${String(inst.schema).slice(0, 40)}, which this app does not know` : NAMED.filter((k) => typeof env[k] !== 'string' || !env[k]).map((k) => `${k} is not set`)[0] || (doorHere(env.HL_DOOR) ? '' : 'its dictionary is not on this computer');
    if (bad) return { gap: 'broken', home, why: bad };
    return { home, id: String(inst.id || ''), env, words: String((inst.parts || {}).hyperlexicon || ''), dated: String((inst.words || {}).through || '') };
  }
  return seen ? { gap: 'not_started', home: seen, why: 'it is installed and has not been started' } : { gap: 'none', why: 'it is not on this computer' };
}
/** does its dictionary answer, and with the edition the install started with? '' when it does, else why not */
export async function dictionaryGap(inst, get = fetch) {
  let d; try { const r = await get(`${inst.env.HL_DOOR}/v1/hyperlexicon`, { signal: AbortSignal.timeout(10_000) }); if (!r.ok) return `it answered ${r.status}`; d = await r.json(); } catch { return 'it does not answer'; }
  if (!d || d.schema !== 'HyperlexiconDoor@1') return 'what answers there is not the dictionary';
  if (inst.words && d.head !== inst.words) return 'it is another edition than the one Elinor started with';
  return '';
}

/** where each word of a sentence's record stands in the text: [{ start, end, upos }], found in order; a word not found is left out */
function wordsOf(record, text) {
  const out = []; let at = Number(record.offset) || 0;
  for (const line of (record.surface && record.surface.lines) || []) {
    const c = String(line).split('\t'); if (c.length < 4 || String(Number(c[0])) !== c[0]) continue;
    const i = text.indexOf(c[1], at); if (i < 0 || i - at > 40) continue;   // typed gap: a hand-set distance past which a word found is another one
    out.push({ start: i, end: i + c[1].length, upos: c[3], lemma: c[2] || '', feats: String(c[5] || '').split('|'), id: c[0], head: c[6] || '', rel: String(c[7] || '').split(':')[0], sub: String(c[7] || '').split(':')[1] || '', row: record }); at = i + c[1].length;
  }
  return out;
}
const over = (a, b) => a[0] < b[1] && b[0] < a[1];
/** what the page needs of a read, by place in the text and nothing else. Every judgement is the reader's: which spans are one referent, which it only heard and did not settle, who a pronoun stands for (only those it
 *  settled, never its guesses), who does what in a clause, which words are names (its own part of speech for them, never their capitals), and which are only the names of months and weekdays (`times`, its own list). */
export function slimRead(w, { text = '', language = '', ms = 0, used = [], available = [], times = new Set() } = {}) {
  const records = Array.isArray(w.eot) ? w.eot : Object.values(w.eot || {}), words = records.flatMap((r) => wordsOf(r, text)), proper = words.filter((x) => x.upos === 'PROPN');
  let from = 0; const sentences = [];
  for (const s of w.sentences || []) { let i = text.indexOf(s.text, Math.max(from, (Number(s.offset) || 0) - 2)); if (i < 0) i = text.indexOf(s.text, from); if (i < 0) continue; sentences.push([i, i + s.text.length]); from = i + s.text.length; }
  // a mention is where the reader says it is, less the full stop that ends its sentence when the same name also stands without one
  const spansOf = (c) => { const raw = (c.mentionSpans || []).map(([a, b]) => [a, b]), faces = new Set(raw.map(([a, b]) => text.slice(a, b))); return raw.map(([a, b]) => (text[b - 1] === '.' && (faces.has(text.slice(a, b - 1)) || sentences.some((s) => s[1] === b)) ? [a, b - 1] : [a, b])).filter(([a, b]) => b > a && text.slice(a, b).split('\n').length === 1).sort((x, y) => x[0] - y[0]); };
  const names = [];
  for (const [list, settled] of [[w.cast, true], [w.heard, false]]) for (const c of list || []) {
    const all = spansOf(c), own = String(c.surface || '').toLowerCase();
    // the reader ties loose words to a name ("notes" to "Lovelace Notes"): a place is marked where it holds a word the reader calls a name, or is the whole of what the referent is called
    const spans = all.filter((s) => proper.some((x) => over(s, [x.start, x.end])) || (settled && text.slice(s[0], s[1]).toLowerCase() === own)); if (!spans.some((s) => /\p{L}/u.test(text.slice(s[0], s[1])))) continue;   // regex-ok: a letter of any script: a footnote's number is not a name
    if (spans.every((s) => times.has(text.slice(s[0], s[1]).toLowerCase()))) continue;
    const count = new Map(); for (const s of spans) { const f = text.slice(s[0], s[1]); count.set(f, (count.get(f) || 0) + 1); }
    const name = [...count].sort((a, b) => (b[0].toLowerCase() === own) - (a[0].toLowerCase() === own) || b[1] - a[1])[0][0];   // what it is called on the page: the reader's own name for it where the page has that, else the commonest
    names.push({ ref: c.ref, name, spans, settled });
  }
  const known = new Set(names.map((n) => n.ref)), pronouns = (w.pronounsPresence || []).filter((p) => known.has(p.ref) && Array.isArray(p.at)).map((p) => ({ ref: p.ref, at: [p.at[0], p.at[1]] }));
  // who a clause's subject is: the referent whose own place reaches to the end of it ("Lord Byron", but not "Byron's friend"), the longest where there are several
  const spots = [...names.flatMap((n) => n.spans.map((s) => ({ ref: n.ref, s }))), ...pronouns.map((p) => ({ ref: p.ref, s: p.at }))].sort((a, b) => (b.s[1] - b.s[0]) - (a.s[1] - a.s[0]));
  const whose = (part) => { const hit = part && typeof part.start === 'number' && spots.find((x) => x.s[0] >= part.start && x.s[1] === part.end); return hit ? hit.ref : null; };
  const does = [];
  for (const c of w.clauses || []) { const ref = whose(c.subject), to = whose(c.object); if (ref && c.own && c.own.end > c.own.start) does.push({ ref, to: to !== ref ? to : null, at: [c.own.start, c.own.end], not: c.polarity === '-' }); }
  // every other thing the text speaks of (its own `someones`: a being is born at its first mention), by the places the reader joined; a named one is already in `names`
  const things = [], taken = new Set(names.flatMap((n) => n.spans.map((s) => s.join())));
  for (const o of w.someones || []) { const spans = (o.at || []).map(([a, b]) => [a, b]).filter((s) => s[1] > s[0] && !names.some((n) => n.spans.some((x) => over(x, s)))); if (spans.length && !spans.every((s) => taken.has(s.join()))) things.push({ id: String(o.id), word: String(o.word || ''), spans }); }
  // what is said, clause by clause: where the clause stands, and the word it is said of and the word it is done to (each the head the reader gave)
  const headAt = (part) => { if (!part || typeof part.start !== 'number') return null; const h = String(part.head || ''), i = h ? text.indexOf(h, part.start) : -1; return i >= 0 && i < part.end ? [i, i + h.length] : [part.start, part.end]; };
  const says = (w.clauses || []).filter((c) => c.own && c.own.end > c.own.start).map((c) => ({ at: [c.own.start, c.own.end], of: headAt(c.subject), to: headAt(c.object), not: c.polarity === '-' }));
  // a pointing word nobody is settled for: whom it may point at, likeliest first, and how likely the reader finds that it points at nobody it knows
  const settledAt = new Set(pronouns.map((p) => p.at[0]));
  const maybe = (w.wordLinks || []).filter((l) => Array.isArray(l.at) && !settledAt.has(l.at[0])).map((l) => ({ at: [l.at[0], l.at[1]], none: Number(l.nothing) || 0, could: (l.possible || []).slice(0, COULD).map((x) => ({ at: [x.to[0], x.to[1]], belief: Number(x.belief) || 0 })) }));
  // what the text asks its reader to do: a main verb whose own form names nobody who does it. Grammar has three such forms, and the reader marks each: a command, a bare infinitive that is the whole saying (French and
  // German steps), and an impersonal or passive made with a pronoun that stands for no one (Spanish and Italian "se parte"; where it could be the verb's own, "se retira", only with no subject). What is told of the past asks for nothing.
  const kids = (x, ...rels) => words.some((y) => y.row === x.row && y.head === x.id && rels.includes(y.rel)), nobody = (x) => words.some((y) => y.row === x.row && y.head === x.id && y.rel === 'expl' && (['pass', 'impers'].includes(y.sub) || (y.sub === 'pv' && !kids(x, 'nsubj', 'csubj'))));
  const asks = words.filter((x) => x.upos === 'VERB' && (x.rel === 'root' || x.rel === 'conj') && !x.feats.includes('Tense=Past') && (x.feats.includes('Mood=Imp') || nobody(x) || (x.rel === 'root' && x.feats.includes('VerbForm=Inf') && !kids(x, 'nsubj', 'csubj', 'aux', 'cop', 'mark')))).map((x) => [x.start, x.end]);
  // what a number counts: the noun it stands on, and the noun that one only measures, which stands over it ("200 g butter") or under it ("1 cup of sugar", "1 kg de patatas")
  const counted = (x) => { const out = []; for (let y = x, n = 0; n < 4; n++) { y = words.find((z) => z.row === y.row && z.id === y.head); if (!y || !['NOUN', 'PROPN'].includes(y.upos)) break; out.push(y.lemma); if (y.rel !== 'compound') { out.push(...words.filter((z) => z.row === y.row && z.head === y.id && z.rel === 'nmod' && ['NOUN', 'PROPN'].includes(z.upos)).map((z) => z.lemma)); break; } } return out; };
  const amounts = words.filter((x) => x.upos === 'NUM' && x.rel === 'nummod').map((x) => [x.start, x.end, counted(x)]);
  return { schema: SCHEMA, asks, amounts, things, says, maybe, words: words.map((x) => [x.start, x.end, x.upos, x.lemma]), language, languageName: (w.language && w.language.autonym) || language, ms, short: w.skipped === 'too_short', capacities: { used: used.length, of: available.length, missing: available.filter((x) => !used.includes(x)) },
    sentences, names, pronouns, does, gaps: (w.gaps || []).map((g) => (typeof g === 'string' ? { gap: g, detail: '' } : { gap: String(g.gap || ''), detail: String(g.detail || '').slice(0, 300) })) };
}

const fail = (code, message, more = {}) => Object.assign(new Error(message), { code, ...more });

/** Elinor as a service. `spawn`, `files`, `get` and `find` are given in tests; `dir` is Foldbase's own folder for the logs of reads under way. */
export function makeElinor({ dir = path.join(os.homedir(), '.foldbase', 'elinor'), spawn = nodeSpawn, files = nodeFs, get = fetch, find = () => findInstance(), readMs = READ_MS, idleMs = IDLE_MS, maxChars = MAX_CHARS } = {}) {
  let child = null, childOf = '', childLog = '', buf = '', wait = null, seq = 0, idle = null, turn = Promise.resolve(), rate = null, starts = 0;
  const passing = path.join(dir, 'passing');
  /** { ready, home, why, gap, perK }: perK is what the last read cost, in ms for each thousand characters */
  async function state() {
    const inst = find(); if (inst.gap) return { ready: false, gap: inst.gap, home: inst.home || '', why: inst.why, maxChars };
    const no = await dictionaryGap(inst, get);
    return no ? { ready: false, gap: 'dictionary', home: inst.home, why: no, maxChars } : { ready: true, gap: '', home: inst.home, why: '', perK: rate, maxChars };
  }
  function end(code, why) { clearTimeout(idle); const c = child, w = wait; child = null; wait = null; buf = ''; if (c) { try { c.kill('SIGKILL'); } catch { /* gone */ } } if (w) { clearTimeout(w.timer); w.reject(fail(code, why)); } }
  const rest = () => { clearTimeout(idle); idle = setTimeout(() => { if (!wait) goneThen(child, childLog); }, idleMs); if (idle.unref) idle.unref(); };
  const settings = (inst) => ({ ...Object.fromEntries(PASSED.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), ...inst.env, WIKTIONARY_NO_FETCH: '1', ELECTRON_RUN_AS_NODE: '1' });
  function start(inst, log) {
    starts++; files.mkdirSync(log, { recursive: true, mode: 0o700 }); const env = { ...settings(inst), PHAROS: log, PHAROS_CHATTER: path.join(log, 'chatter'),
      PHAROS_SEAL: '1', FOLDBASE_LOG_KEY: randomBytes(32).toString('hex'), PHAROS_KEY_CMD: `"${process.execPath}" -p process.env.FOLDBASE_LOG_KEY` };   // the log is sealed under a key that is only ever in this process's memory and its own
    const c = spawn(process.execPath, [WORKER], { env, stdio: ['pipe', 'pipe', 'ignore'] });
    c.stdout.on('data', (d) => {
      if (c !== child) return; buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(line); } catch { continue; }
        if (!wait || wait.id !== m.id) continue; const w = wait; wait = null; clearTimeout(w.timer);
        if (m.ok) w.resolve(m.read); else w.reject(fail(m.code || 'REFUSED', m.error || 'the reader refused'));
      }
    });
    if (c.stdin.on) c.stdin.on('error', () => { /* said by exit */ });
    c.on('exit', () => { if (c === child) end('ENDED', 'the reader stopped before it finished'); rm(log); });
    c.on('error', (e) => { if (c === child) end('ENDED', `the reader could not be started: ${e.message}`); });
    child = c; childOf = inst.id; childLog = log; return c;
  }
  const ask = (inst, text, log, thread) => new Promise((resolve, reject) => {
    if (child && (childOf !== inst.id || childLog !== log)) end('ENDED', 'another reader is begun');
    clearTimeout(idle); const c = child || start(inst, log), id = ++seq;
    wait = { id, resolve, reject, timer: setTimeout(() => end('TOO_SLOW', 'the read took too long and was stopped'), readMs) };
    c.stdin.write(JSON.stringify(thread ? { id, text, thread } : { id, text }) + '\n');
  });
  const rm = (p) => { try { files.rmSync(p, { recursive: true, force: true }); } catch { /* nothing there */ } };
  const sizeOf = (d) => { try { return files.readdirSync(d).reduce((n, f) => n + files.statSync(path.join(d, f)).size, 0); } catch { return 0; } };
  /** end the process and wait until it is gone, so that it writes nothing more, then delete its log */
  async function goneThen(c, log) { if (c && c.exitCode === null && c.signalCode === null) { const gone = new Promise((r) => { c.once('exit', r); setTimeout(r, 5000); }); if (c === child) end('LEFT', 'stopped'); await gone; } else if (c && c === child) end('LEFT', 'stopped'); if (log) rm(log); }
  /** read a text: { read, from: 'reader' }. `remember` false: its process and log are its own and end with it; true: the process stays a while for the next one. `signal` ends the read when the person leaves. `thread`: the language of the talk a short message is part of, used only when the message itself does not tell. */
  async function read(text, { remember = false, signal = null, thread = '' } = {}) {
    if (typeof text !== 'string' || !text.trim()) throw fail('EMPTY', 'there is no text to read');
    if (text.length > maxChars) throw fail('TOO_LONG', `the page has ${text.length} characters, and one reading takes at most ${maxChars}`);
    const first = find(); if (first.gap) throw fail('NOT_READY', first.why, { gap: first.gap });
    const go = turn.then(async () => {
      if (signal && signal.aborted) throw fail('LEFT', 'stopped');
      const inst = find(); if (inst.gap) throw fail('NOT_READY', inst.why, { gap: inst.gap });
      const no = await dictionaryGap(inst, get); if (no) throw fail('NOT_READY', `its dictionary: ${no}`, { gap: 'dictionary' });
      if (signal && signal.aborted) throw fail('LEFT', 'stopped');
      const warm = remember && child && childOf === inst.id && child.warm && sizeOf(childLog) <= LOG_MAX;
      if (child && !warm) await goneThen(child, childLog);
      const log = warm ? childLog : path.join(passing, `${process.pid}-${Date.now()}-${seq + 1}`);
      let c = null; const left = () => end('LEFT', 'stopped'); if (signal) signal.addEventListener('abort', left, { once: true });
      try {
        const began = Date.now(), asked = ask(inst, text, log, thread); c = child; if (c) c.warm = remember; const out = await asked;
        if (out.capacities.missing.length) throw fail('PARTLY', `the reader left out ${out.capacities.missing.join(', ')}`);
        rate = Math.round((Date.now() - began) / Math.max(1, text.length / 1000));
        return out;
      } finally { if (signal) signal.removeEventListener('abort', left); if (remember && c === child) rest(); else await goneThen(c, log); }
    });
    turn = go.catch(() => {});
    return { read: await go, from: 'reader' };
  }
  /** what the dictionary on this computer gives for a word, in any of its written `forms`: { entries: [{ word, language, code, kind, senses: [{ says, of, tags }] }], giver, dated }. Asked of a process of its own, so a read under way does not hold it up. */
  let words = null, wordsRest = null, wordsBuf = ''; const wordsWait = new Map();
  const wordsEnd = () => { clearTimeout(wordsRest); const c = words; words = null; wordsBuf = ''; if (c) { try { c.kill('SIGKILL'); } catch { /* gone */ } } for (const [, w] of wordsWait) { clearTimeout(w.timer); w.reject(fail('ENDED', 'the dictionary stopped')); } wordsWait.clear(); };
  async function word(forms) {
    const list = [...new Set((Array.isArray(forms) ? forms : [forms]).map((f) => String(f || '').trim()).filter(Boolean))].slice(0, 6); if (!list.length || list.some((f) => f.length > 200)) throw fail('EMPTY', 'there is no word to look up');
    const inst = find(); if (inst.gap) throw fail('NOT_READY', inst.why, { gap: inst.gap });
    if (!inst.env.WIKTIONARY_PACK || !inst.env.WIKTIONARY_READER) throw fail('NOT_READY', 'this Elinor has no dictionary that gives meanings', { gap: 'broken' });
    if (words && words.of !== inst.id) wordsEnd();
    if (!words) {
      const c = spawn(process.execPath, [WORKER, '--words'], { env: settings(inst), stdio: ['pipe', 'pipe', 'ignore'] }); c.of = inst.id; words = c;
      c.stdout.on('data', (d) => { if (c !== words) return; wordsBuf += d; let i; while ((i = wordsBuf.indexOf('\n')) >= 0) { const line = wordsBuf.slice(0, i); wordsBuf = wordsBuf.slice(i + 1); let m; try { m = JSON.parse(line); } catch { continue; } const w = wordsWait.get(m.id); if (!w) continue; wordsWait.delete(m.id); clearTimeout(w.timer); if (m.ok) w.resolve(m.entries); else w.reject(fail(m.code || 'REFUSED', m.error || 'the dictionary refused')); } });
      if (c.stdin.on) c.stdin.on('error', () => { /* said by exit */ }); for (const e of ['exit', 'error']) c.on(e, () => { if (c === words) wordsEnd(); });
    }
    clearTimeout(wordsRest); wordsRest = setTimeout(wordsEnd, idleMs); if (wordsRest.unref) wordsRest.unref();
    const id = ++seq, entries = await new Promise((resolve, reject) => { wordsWait.set(id, { resolve, reject, timer: setTimeout(() => { wordsWait.delete(id); reject(fail('TOO_SLOW', 'the dictionary took too long')); }, WORD_MS) }); words.stdin.write(JSON.stringify({ id, words: list }) + '\n'); });
    return { entries, giver: 'Wiktionary', dated: inst.dated || '' };
  }
  /** forget what was read: the process that may still hold it, and its log */
  async function forget() { const c = child, log = childLog; end('LEFT', 'forgotten'); await goneThen(c, log); rm(passing); }
  for (const old of ['pages', 'log']) rm(path.join(dir, old));   // plain files of versions before this one
  rm(passing);   // what a stopped app left behind
  return { state, read, word, forget, close() { end('LEFT', 'closed'); wordsEnd(); rm(passing); }, get started() { return starts; }, get running() { return !!child; } };
}

const CODES = { EMPTY: 400, TOO_LONG: 413, NOT_READY: 503, LANGUAGE: 422, PARTLY: 422, UNSEALED: 503, REFUSED: 422, LEFT: 499, TOO_SLOW: 504, ENDED: 502 };
/** the routes, for serve.mjs: GET /elinor/state, POST /elinor/read ({ text, remember }), POST /elinor/word ({ forms }), POST /elinor/forget. True when the request was one of them. A page that goes away stops its read. */
export async function elinorRoute(req, res, u, elinor, say, { bodyMax = 1_000_000 } = {}) {
  if (u.pathname === '/elinor/state' && req.method === 'GET') { say(res, 200, await elinor.state()); return true; }
  if (!['/elinor/read', '/elinor/word', '/elinor/forget'].includes(u.pathname)) return false;
  if (req.method !== 'POST') { say(res, 405, { error: 'method' }); return true; }
  if (u.pathname === '/elinor/forget') { await elinor.forget(); say(res, 200, { ok: true }); return true; }
  const parts = []; let n = 0; for await (const chunk of req) { const c = Buffer.from(chunk); n += c.length; if (n > bodyMax) { say(res, 413, { error: 'the page is too long', code: 'TOO_LONG' }); return true; } parts.push(c); }
  let m; try { m = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { say(res, 400, { error: 'not JSON' }); return true; }
  if (u.pathname === '/elinor/word') { try { say(res, 200, await elinor.word(m && m.forms)); } catch (e) { say(res, CODES[e.code] || 502, { error: String(e.message), code: e.code || '', ...(e.gap ? { gap: e.gap } : {}) }); } return true; }
  const gone = new AbortController(); if (res.on) res.on('close', () => { if (!res.writableEnded) gone.abort(); });
  try { say(res, 200, await elinor.read(m && m.text, { remember: (m && m.remember) === true, signal: gone.signal })); }
  catch (e) { if (!gone.signal.aborted) say(res, CODES[e.code] || 502, { error: String(e.message), code: e.code || '', ...(e.gap ? { gap: e.gap } : {}) }); }
  return true;
}
