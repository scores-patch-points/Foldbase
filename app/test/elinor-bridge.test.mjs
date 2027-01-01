// elinor-bridge.mjs and elinor-worker.mjs: Foldbase asks the Elinor on this computer to read a page. What is held here is what must be true whichever Elinor it is: it is found only where it says it is running, a dictionary that
// is silent, elsewhere or another edition stops the read, one page is read at a time and leaving ends it, what it is given to read is never on the disk in plain, the worker is given none of this app's own settings and
// can reach nothing but this computer. The reader is stood in for by a small made-up one; nothing here is Elinor's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { findInstance, homesOf, dictionaryGap, makeElinor, slimRead, isHere, elinorRoute } from '../elinor-bridge.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'elinor-'));
const ENV = { PHAROS_HOME: '/x/pharos', PANINI_HOME: '/x/Panini', KHORA_PRIORS_DIR: '/x/priors', HL_DOOR: 'http://127.0.0.1:1' };
const install = (home, { inst = { schema: 'Instance@1', id: 'i1', parts: { hyperlexicon: 'w1' } }, env = ENV } = {}) => { fs.mkdirSync(path.join(home, 'run'), { recursive: true }); fs.writeFileSync(path.join(home, 'run', 'instance.json'), JSON.stringify(inst)); fs.writeFileSync(path.join(home, 'run', 'env.json'), JSON.stringify(env)); };
const door = (head = 'w1', schema = 'HyperlexiconDoor@1') => async () => ({ ok: true, json: async () => ({ schema, head }) });
const INST = { home: '/x', id: 'i1', env: ENV, words: 'w1' };
const PAGE = { schema: 'ElinorPage@2', capacities: { used: 2, of: 2, missing: [] }, sentences: [], names: [] };
/** a reader's process that answers as told; `sent` is what it was asked, `env` what it was given */
function fake(reply) {
  const made = []; const spawn = (_bin, args, o) => { const c = new EventEmitter(); c.stdout = new EventEmitter(); c.sent = []; c.args = args; c.env = o.env; c.killed = false; c.exitCode = null; c.signalCode = null; c.kill = () => { c.killed = true; setTimeout(() => { c.signalCode = 'SIGKILL'; c.emit('exit'); }, 1); };
    c.stdin = { write(line) { const m = JSON.parse(line); c.sent.push(m); Promise.resolve(reply(m, c)).then((r) => { if (r) c.stdout.emit('data', Buffer.from(JSON.stringify({ id: m.id, ...r }) + '\n')); }); } }; made.push(c); return c; };
  return { spawn, made };
}
const make = (reply, more = {}) => { const f = fake(reply), dir = more.dir || tmp(); return { ...f, dir, e: makeElinor({ dir, spawn: f.spawn, get: door(), find: () => INST, ...more }) }; };

test('an install is found where it is named, or where its own instructions put it, and only when it says it is running whole; each way of not being ready has its own name', () => {
  const home = tmp(); assert.equal(findInstance({ env: {}, home }).gap, 'none');
  fs.mkdirSync(path.join(home, 'elinor')); assert.equal(findInstance({ env: {}, home }).gap, 'not_started');
  install(path.join(home, 'nexus', 'instance')); assert.equal(findInstance({ env: {}, home }).home, path.join(home, 'nexus', 'instance'), 'the one that is running, before one that is not');
  assert.deepEqual(homesOf({ env: { ELINOR_HOME: '/there' }, home }), ['/there'], 'named: no other place is looked in');
  fs.mkdirSync(path.join(home, '.foldbase')); fs.writeFileSync(path.join(home, '.foldbase', 'elinor-home'), '/mine\n'); assert.deepEqual(homesOf({ env: {}, home }), ['/mine']);
  const far = tmp(); install(far, { env: { ...ENV, HL_DOOR: 'http://words.example:80' } }); assert.match(findInstance({ env: { ELINOR_HOME: far } }).why, /not on this computer/);
  const other = tmp(); install(other, { inst: { schema: 'Instance@9' } }); assert.equal(findInstance({ env: { ELINOR_HOME: other } }).gap, 'broken');
  const part = tmp(); install(part, { env: { HL_DOOR: ENV.HL_DOOR } }); assert.match(findInstance({ env: { ELINOR_HOME: part } }).why, /PHAROS_HOME is not set/);
});

test('no read without the dictionary: silent, refusing, something else, or another edition than Elinor started with', async () => {
  assert.equal(await dictionaryGap(INST, door()), '');
  assert.match(await dictionaryGap(INST, async () => { throw new Error('no'); }), /does not answer/); assert.match(await dictionaryGap(INST, async () => ({ ok: false, status: 500 })), /500/);
  assert.match(await dictionaryGap(INST, door('w1', 'Other@1')), /not the dictionary/); assert.match(await dictionaryGap(INST, door('w2')), /another edition/);
  const t = make(() => ({ ok: true, read: PAGE }), { get: door('w2') });
  await assert.rejects(t.e.read('A page.'), (e) => e.code === 'NOT_READY' && e.gap === 'dictionary'); assert.equal(t.made.length, 0, 'the reader was not even started'); assert.equal((await t.e.state()).gap, 'dictionary');
});

test('a read that left a capacity out is not passed on; a refusal is the reader\'s own words; nothing is cut to fit', async () => {
  const t = make((m) => (m.text === 'partly' ? { ok: true, read: { ...PAGE, capacities: { used: 1, of: 2, missing: ['pronoun-binding'] } } } : m.text === 'no' ? { ok: false, code: 'REFUSED', error: 'the gate said no' } : { ok: true, read: PAGE }), { maxChars: 20 });
  await assert.rejects(t.e.read('partly', { remember: true }), (e) => e.code === 'PARTLY' && /pronoun-binding/.test(e.message)); await assert.rejects(t.e.read('no'), /the gate said no/);
  await assert.rejects(t.e.read('x'.repeat(21)), (e) => e.code === 'TOO_LONG'); await assert.rejects(t.e.read('  '), (e) => e.code === 'EMPTY');
  assert.deepEqual(fs.existsSync(path.join(t.dir, 'pages')) ? fs.readdirSync(path.join(t.dir, 'pages')) : [], [], 'a read that failed is not kept'); t.e.close();
});

test('nothing that was read is kept here: the reader\'s process stays for the next page only where it may, each log is in a passing folder with a key of its own that is only in memory, and is deleted with its process; forgetting ends both', async () => {
  // the reader keeps hold of the log it opened first: whatever it is told later, it writes there (found 2026-12-23 with the real one)
  const t = make((m, c) => { c.log ||= c.env.PHAROS; fs.appendFileSync(path.join(c.log, 'entry'), 'sealed'); return { ok: true, read: PAGE }; });
  assert.equal((await t.e.read('Public.', { remember: true })).from, 'reader'); await t.e.read('Public.', { remember: true }); assert.equal(t.made.length, 1, 'the same process'); assert.equal(t.made[0].sent.length, 2, 'the page keeps readings (readings.mjs), not this');
  await t.e.read('My bank.'); await t.e.read('My mail.'); await t.e.read('Public too.', { remember: true }); assert.equal(t.made.length, 4, 'a process for each page not to be kept, and none of them read anything else');
  for (const c of t.made.slice(0, 3)) { assert.equal(c.killed, true); assert.ok(c.log.startsWith(path.join(t.dir, 'passing'))); assert.equal(fs.existsSync(c.log), false); }
  const keys = t.made.map((c) => c.env.FOLDBASE_LOG_KEY); assert.equal(new Set(keys).size, 4, 'a key each'); for (const [i, c] of t.made.entries()) { assert.equal(c.env.PHAROS_SEAL, '1'); assert.ok(!JSON.stringify(c.args).includes(keys[i]) && !c.env.PHAROS_KEY_CMD.includes(keys[i]), 'and never in a command that others can list'); }
  const all = () => fs.readdirSync(t.dir, { recursive: true }).map((f) => path.join(t.dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8')).join('\n'); assert.equal(all(), 'sealed', 'only the log of the process that is still there');
  await t.e.forget(); assert.equal(all(), ''); assert.equal(t.made[3].killed, true, 'and the process that held them');
});

test('what a stopped app left, and the plain files older versions kept, are removed at the next start', () => {
  const dir = tmp(); for (const d of ['passing', 'pages', 'log']) fs.mkdirSync(path.join(dir, d, 'x'), { recursive: true }); makeElinor({ dir, find: () => INST }); assert.deepEqual(fs.readdirSync(dir), []);
});

test('one page at a time in one process; leaving ends the read and the process, a page waiting its turn never starts, and the next read begins afresh', async () => {
  let running = 0, most = 0; const t = make(async (m) => { running++; most = Math.max(most, running); await new Promise((r) => setTimeout(r, 10)); running--; return m.text === 'hang' ? null : { ok: true, read: PAGE }; });
  await Promise.all(['a', 'b', 'c'].map((x) => t.e.read(x, { remember: true }))); assert.equal(most, 1); assert.equal(t.made.length, 1);
  const go = new AbortController(), hang = t.e.read('hang', { remember: true, signal: go.signal }), wait = new AbortController(), next = t.e.read('waiting', { remember: true, signal: wait.signal });
  setTimeout(() => { wait.abort(); go.abort(); }, 30); await assert.rejects(hang, (e) => e.code === 'LEFT'); await assert.rejects(next, (e) => e.code === 'LEFT');
  assert.equal(t.made[0].killed, true); assert.ok(!t.made.some((c) => c.sent.some((m) => m.text === 'waiting'))); assert.equal((await t.e.read('d', { remember: true })).from, 'reader'); assert.equal(t.made.length, 2);
});

test('a read that takes too long is stopped, a process that dies is said, and one with nothing to do goes away', async () => {
  const slow = make(() => null, { readMs: 20 }); await assert.rejects(slow.e.read('a'), (e) => e.code === 'TOO_SLOW'); assert.equal(slow.made[0].killed, true);
  const dies = make((_m, c) => { c.emit('exit', 1); return null; }); await assert.rejects(dies.e.read('a'), (e) => e.code === 'ENDED');
  const idle = make(() => ({ ok: true, read: PAGE }), { idleMs: 15 }); await idle.e.read('a', { remember: true }); assert.equal(idle.e.running, true); await new Promise((r) => setTimeout(r, 60)); assert.equal(idle.e.running, false); assert.equal(idle.made[0].killed, true);
});

test('the reader\'s process is given the install\'s settings and none of this app\'s: no key, no token', async () => {
  process.env.EODB_BRIDGE_TOKEN_TEST = 'secret'; const t = make(() => ({ ok: true, read: PAGE })); await t.e.read('a', { remember: true }); delete process.env.EODB_BRIDGE_TOKEN_TEST; const env = t.made[0].env;
  assert.equal(JSON.stringify(env).includes('secret'), false); assert.deepEqual(Object.keys(env).filter((k) => !['PATH', 'HOME', 'TMPDIR', 'LANG', 'USER', ...Object.keys(ENV), 'PHAROS', 'PHAROS_CHATTER', 'WIKTIONARY_NO_FETCH', 'PHAROS_SEAL', 'PHAROS_KEY_CMD', 'FOLDBASE_LOG_KEY', 'ELECTRON_RUN_AS_NODE'].includes(k)), []);
  assert.ok(env.PHAROS.startsWith(t.dir), 'its log is Foldbase\'s folder, not the install\'s'); t.e.close();
});

test('the worker itself, run for real over a made-up reader: it reads through readDocument, writes to the log it is given, and can reach nothing but this computer', async () => {
  const home = tmp(), pharos = tmp(), r = path.join(home, 'reader'); fs.mkdirSync(path.join(pharos, 'lib')); fs.writeFileSync(path.join(pharos, 'package.json'), '{"type":"module"}'); fs.writeFileSync(path.join(pharos, 'lib', 'disk.mjs'), 'export const sealDir = (d) => { globalThis.SEALED = d; return true; };'); fs.mkdirSync(path.join(r, 'the-fold'), { recursive: true }); fs.mkdirSync(path.join(r, 'adapters', 'text'), { recursive: true }); fs.writeFileSync(path.join(home, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(path.join(r, 'the-fold', 'pharos-gate.mjs'), 'export const capacitiesOf = () => ({ used: ["pos"], available: ["pos"] });');
  fs.writeFileSync(path.join(r, 'adapters', 'text', 'non-personal.js'), 'export const timeNamesOf = () => new Set(["june"]);');
  fs.writeFileSync(path.join(r, 'reading.js'), `import fs from 'node:fs'; import path from 'node:path'; import net from 'node:net';
    export const placeLanguage = async (t) => (t.includes('???') ? { language: null, detail: 'not decided' } : { language: 'eng' });
    const reach = (f) => new Promise((done) => f(done));
    export async function readDocument(text, o) {
      console.log('a line that is not an answer'); const tried = [];
      try { await fetch('http://example.com/' + encodeURIComponent(text)); tried.push('fetch got out'); } catch (e) { tried.push(String(e.cause && e.cause.message || e.message)); }
      tried.push(await reach((done) => { const s = net.connect(80, '93.184.216.34'); s.on('connect', () => done('net got out')); s.on('error', (e) => done(e.message)); }));
      fs.mkdirSync(process.env.PHAROS, { recursive: true }); fs.writeFileSync(path.join(process.env.PHAROS, 'log'), text);
      return { sentences: [{ text, offset: 0 }], cast: [], eot: [], clauses: [], pronounsPresence: [], gaps: [{ gap: 'tried', detail: tried.join(' | ') + (globalThis.SEALED === process.env.PHAROS ? ' sealed first ' : ' NOT SEALED ') + JSON.stringify(o) }] };
    }`);
  const dir = tmp(), e = makeElinor({ dir, get: door(), find: () => ({ ...INST, env: { ...ENV, PANINI_HOME: home, PHAROS_HOME: pharos } }) });
  const { read } = await e.read('June was warm.', { remember: true }); assert.equal(read.sentences.length, 1); assert.match(read.gaps[0].detail, /refused: the reader may not (look up|reach) example\.com/); assert.match(read.gaps[0].detail, /refused: the reader may not reach 93\.184\.216\.34/); assert.ok(!/got out/.test(read.gaps[0].detail)); // regex-ok: reading our own test's note
  assert.match(read.gaps[0].detail, /\{\}$/, 'no option of the reader is set: nothing is turned down'); // regex-ok: the same
  assert.match(read.gaps[0].detail, /sealed first/); await assert.rejects(e.read('???'), (x) => x.code === 'LANGUAGE');
  const own = (await e.read('June was warm.', { thread: 'deu' })).read, told = (await e.read('???', { thread: 'deu' })).read; assert.equal(own.language, 'eng', 'a message that tells its own language is read in it'); assert.equal(told.language, 'deu', 'one that does not is read in the talk\'s'); assert.ok(told.gaps[0].detail.endsWith('{"language":"deu"}')); e.close();
  const old = makeElinor({ dir: tmp(), get: door(), find: () => ({ ...INST, env: { ...ENV, PANINI_HOME: home } }) }); await assert.rejects(old.read('June was warm.'), (x) => x.code === 'UNSEALED', 'an Elinor that cannot seal its log reads nothing'); old.close();
  for (const h of ['localhost', '127.0.0.1', '::1']) assert.equal(isHere(h), true); for (const h of ['127.0.0.1.example.com', 'example.com', '', '10.0.0.2']) assert.equal(isHere(h), false, h);
});

test('the dictionary on this computer: a word\'s senses with the giver and the date, asked of a process of its own while a read goes on; without one it is said', async () => {
  const w = tmp(); fs.writeFileSync(path.join(w, 'r.mjs'), `export class Dictionary { constructor(o) { this.o = o; } resolve(x, o) { return o.learn === false && x === 'gato' ? { found: true, entries: [{ w: 'gato', n: 'Spanish', c: 'es', p: 'noun', s: [{ g: ['cat'] }, { g: [] }] }] } : { found: false }; } }`);
  const inst = { ...INST, dated: '2026-01', env: { ...ENV, WIKTIONARY_PACK: w, WIKTIONARY_READER: path.join(w, 'r.mjs') } }, e = makeElinor({ dir: tmp(), get: door(), find: () => inst });
  const got = await e.word(['gato', 'Gato', 'zz']); assert.deepEqual(got, { entries: [{ word: 'gato', language: 'Spanish', code: 'es', kind: 'noun', senses: [{ says: ['cat'], of: '', tags: [] }] }], giver: 'Wiktionary', dated: '2026-01' }); await assert.rejects(e.word([' ']), (x) => x.code === 'EMPTY'); e.close();
  await assert.rejects(makeElinor({ dir: tmp(), find: () => INST }).word('a'), (x) => x.code === 'NOT_READY');
});

const line = (i, w, pos) => `${i}\t${w}\t${w}\t${pos}\t_\t_\t0\t_\t_\t_`;
test('what is passed on is the reader\'s own judgement, by place: names by its part of speech and not by capitals, loose words and months left out, only settled pronouns, a clause\'s subject by its own end', () => {
  const text = 'ada met Byron\'s friend in June. She thanked Byron. The Notes were long.', at = (w, n = 0) => { let i = -1; for (let k = 0; k <= n; k++) i = text.indexOf(w, i + 1); return [i, i + w.length]; };
  const eot = [{ offset: 0, surface: { lines: [line(1, 'ada', 'PROPN'), line(2, 'met', 'VERB'), line(3, 'Byron', 'PROPN'), line(4, "'s", 'PART'), line(5, 'friend', 'NOUN'), line(6, 'in', 'ADP'), line(7, 'June', 'PROPN')] } }, { offset: 32, surface: { lines: [line(1, 'She', 'PRON'), line(2, 'thanked', 'VERB'), line(3, 'Byron', 'PROPN')] } }, { offset: 51, surface: { lines: [line(1, 'The', 'DET'), line(2, 'Notes', 'NOUN')] } }];
  const w = { eot, sentences: [{ text: text.slice(0, 31), offset: 0 }, { text: text.slice(32, 50), offset: 32 }, { text: text.slice(51), offset: 51 }], heard: [{ ref: 'h', surface: 'friend', mentionSpans: [at('friend')] }],
    cast: [{ ref: 'a', surface: 'ada', mentionSpans: [at('ada')] }, { ref: 'b', surface: 'byron', mentionSpans: [at('Byron'), [at('Byron', 1)[0], at('Byron', 1)[1] + 1]] }, { ref: 'j', surface: 'June', mentionSpans: [at('June')] }, { ref: 'n', surface: 'Byron Notes', mentionSpans: [at('Notes')] }],
    pronounsPresence: [{ ref: 'a', at: at('She') }, { ref: 'gone', at: [0, 1] }], pronounsGuess: [{ ref: 'b', at: at('She') }],
    clauses: [{ subject: { start: at('She')[0], end: at('She')[1] }, object: { start: at('Byron', 1)[0], end: at('Byron', 1)[1] }, own: { start: 32, end: 49 }, polarity: '+' }, { subject: { start: at('Byron')[0], end: at('friend')[1] }, own: { start: 0, end: 5 }, polarity: '+' }], gaps: ['one', { gap: 'two', detail: 'x' }] };
  const r = slimRead(w, { text, language: 'eng', used: ['pos'], available: ['pos', 'z'], times: new Set(['june']) });
  assert.deepEqual(r.names.map((n) => [n.ref, n.name, n.spans.length]), [['a', 'ada', 1], ['b', 'Byron', 2]]); assert.equal(text.slice(...r.names[1].spans[1]), 'Byron', 'without the full stop that ends the sentence');
  assert.deepEqual(r.pronouns, [{ ref: 'a', at: at('She') }]); assert.deepEqual(r.does, [{ ref: 'a', to: 'b', at: [32, 49], not: false }], 'Byron\'s friend is not Byron'); assert.deepEqual(r.says[0], { at: [32, 49], of: at('She'), to: at('Byron', 1), not: false }); assert.deepEqual(r.words[0], [0, 3, 'PROPN', 'ada']);
  const more = slimRead({ ...w, someones: [{ id: 3, word: 'friend', at: [at('friend')] }, { id: 4, word: 'ada', at: [at('ada')] }], wordLinks: [{ at: at('long'), nothing: .4, possible: [{ to: at('ada'), belief: .6 }] }, { at: at('She'), nothing: 0, possible: [] }] }, { text, language: 'eng' });
  assert.deepEqual(more.things, [{ id: '3', word: 'friend', spans: [at('friend')] }], 'what has a name is in the names already'); assert.deepEqual(more.maybe, [{ at: at('long'), none: .4, could: [{ at: at('ada'), belief: .6 }] }], 'and a word that is settled is not left open'); assert.deepEqual(r.capacities.missing, ['z']); assert.deepEqual(r.gaps.map((g) => g.gap), ['one', 'two']);
});

test('the routes: state, read and forget, each only by its own method; what is missing keeps its name', async () => {
  const said = [], say = (_r, code, body) => said.push([code, body]), req = (method, body) => Object.assign((async function* () { if (body !== undefined) yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)); })(), { method }), go = (m, p, b, e) => elinorRoute(req(m, b), new EventEmitter(), new URL(p, 'http://x'), e, say);
  const t = make(() => ({ ok: true, read: PAGE })), off = makeElinor({ dir: tmp(), find: () => ({ gap: 'none', why: 'it is not on this computer' }) });
  assert.equal(await go('GET', '/elinor/state', undefined, t.e), true); assert.equal(said.at(-1)[1].ready, true); await go('GET', '/elinor/state', undefined, off); assert.equal(said.at(-1)[1].gap, 'none'); assert.equal('get' in said.at(-1)[1], false, 'no download is named: there is none for other people yet');
  await go('POST', '/elinor/read', { text: 'Héllo.' }, t.e); assert.equal(said.at(-1)[0], 200); assert.equal(t.made[0].sent[0].text, 'Héllo.'); await go('POST', '/elinor/read', { text: 'a' }, off); assert.deepEqual([said.at(-1)[0], said.at(-1)[1].gap], [503, 'none']);
  await go('GET', '/elinor/read', undefined, t.e); assert.equal(said.at(-1)[0], 405); await go('POST', '/elinor/read', 'not json', t.e); assert.equal(said.at(-1)[0], 400); await go('POST', '/elinor/forget', {}, t.e); assert.equal(said.at(-1)[0], 200); assert.equal(await go('GET', '/elinor/x', undefined, t.e), false);
});

test('what a text asks for and what it counts out are the reader\'s marks on the word: a command, a bare infinitive that is the whole saying, a number on a noun and what that noun measures', () => {
  const row = (...f) => f.join('\t'), read = (text, lines) => slimRead({ sentences: [{ text, offset: 0 }], eot: [{ offset: 0, surface: { lines } }] }, { text, language: 'x' });
  const en = read('Melt 200 g butter and stir', [row(1, 'Melt', 'melt', 'VERB', '_', 'Mood=Imp|VerbForm=Fin', 0, 'root'), row(2, '200', '200', 'NUM', '_', '_', 3, 'nummod'), row(3, 'g', 'gram', 'NOUN', '_', '_', 4, 'compound'), row(4, 'butter', 'butter', 'NOUN', '_', '_', 1, 'obj'), row(5, 'and', 'and', 'CCONJ', '_', '_', 6, 'cc'), row(6, 'stir', 'stir', 'VERB', '_', 'Mood=Imp|VerbForm=Fin', 1, 'conj')]);
  assert.deepEqual(en.asks, [[0, 4], [22, 26]]); assert.deepEqual(en.amounts, [[5, 8, ['gram', 'butter']]]);
  assert.deepEqual(read('Ajouter le lait', [row(1, 'Ajouter', 'ajouter', 'VERB', '_', 'VerbForm=Inf', 0, 'root'), row(2, 'le', 'le', 'DET', '_', '_', 3, 'det'), row(3, 'lait', 'lait', 'NOUN', '_', '_', 1, 'obj')]).asks, [[0, 7]]);
  assert.deepEqual(read('She can stir', [row(1, 'She', 'she', 'PRON', '_', '_', 3, 'nsubj'), row(2, 'can', 'can', 'AUX', '_', '_', 3, 'aux'), row(3, 'stir', 'stir', 'VERB', '_', 'VerbForm=Inf', 0, 'root')]).asks, [], 'a doer and a helper: nobody is asked');
  const se = (sub, more = []) => read(more.length ? 'Se retira Juan' : 'Se retira', [row(1, 'Se', 'él', 'PRON', '_', '_', 2, sub), row(2, 'retira', 'retirar', 'VERB', '_', 'Mood=Ind|Tense=Pres', 0, 'root'), ...more]).asks; assert.deepEqual([se('expl:pass'), se('expl:impers'), se('expl:pv')], [[[3, 9]], [[3, 9]], [[3, 9]]]); assert.deepEqual(se('expl:pv', [row(3, 'Juan', 'Juan', 'PROPN', '_', '_', 2, 'nsubj')]), [], 'somebody does it');
  assert.deepEqual(read('1 cup of sugar', [row(1, '1', '1', 'NUM', '_', '_', 2, 'nummod'), row(2, 'cup', 'cup', 'NOUN', '_', '_', 0, 'root'), row(3, 'of', 'of', 'ADP', '_', '_', 4, 'case'), row(4, 'sugar', 'sugar', 'NOUN', '_', '_', 2, 'nmod')]).amounts, [[0, 1, ['cup', 'sugar']]]);
  assert.deepEqual(read('She stirred', [row(1, 'She', 'she', 'PRON', '_', '_', 2, 'nsubj'), row(2, 'stirred', 'stir', 'VERB', '_', 'Mood=Ind|Tense=Past', 0, 'root')]).asks, []);
});
