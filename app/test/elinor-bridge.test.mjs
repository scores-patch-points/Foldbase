// elinor-bridge.mjs and elinor-worker.mjs: Foldbase asks the Elinor on this computer to read a page. What is held here is what must be true whichever Elinor it is: it is found only where it says it is running, a dictionary that
// is silent, elsewhere or another edition stops the read, one page is read at a time and leaving ends it, a page that is not to be remembered leaves nothing, the worker is given none of this app's own settings and
// can reach nothing but this computer. The reader is stood in for by a small made-up one; nothing here is Elinor's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { findInstance, homesOf, dictionaryGap, makeElinor, slimRead, isHere, elinorRoute, KEEP_PAGES } from '../elinor-bridge.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'elinor-'));
const ENV = { PHAROS_HOME: '/x/pharos', PANINI_HOME: '/x/Panini', KHORA_PRIORS_DIR: '/x/priors', HL_DOOR: 'http://127.0.0.1:1' };
const install = (home, { inst = { schema: 'Instance@1', id: 'i1', parts: { hyperlexicon: 'w1' } }, env = ENV } = {}) => { fs.mkdirSync(path.join(home, 'run'), { recursive: true }); fs.writeFileSync(path.join(home, 'run', 'instance.json'), JSON.stringify(inst)); fs.writeFileSync(path.join(home, 'run', 'env.json'), JSON.stringify(env)); };
const door = (head = 'w1', schema = 'HyperlexiconDoor@1') => async () => ({ ok: true, json: async () => ({ schema, head }) });
const INST = { home: '/x', id: 'i1', env: ENV, words: 'w1' };
const PAGE = { schema: 'ElinorPage@1', capacities: { used: 2, of: 2, missing: [] }, sentences: [], names: [] };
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

test('a page that may be remembered is read once and kept in Foldbase\'s own folder; one that may not has a process and a log of its own, both gone when the read ends, and leaves nothing', async () => {
  // the reader keeps hold of the log it opened first: whatever it is told later, it writes there (found 2026-12-23 with the real one)
  const t = make((m, c) => { c.log ||= c.env.PHAROS; fs.appendFileSync(path.join(c.log, 'entry'), m.text); return { ok: true, read: PAGE }; });
  assert.equal((await t.e.read('Public.', { remember: true })).from, 'reader'); assert.equal((await t.e.read('Public.', { remember: true })).from, 'kept'); assert.equal(t.made[0].sent.length, 1);
  await t.e.read('My bank.'); await t.e.read('My mail.'); await t.e.read('Public too.', { remember: true }); assert.equal(t.made.length, 4, 'a process for each page not to be kept, and none of them read anything else');
  for (const c of t.made.slice(1, 3)) { assert.equal(c.killed, true); assert.equal(c.sent.length, 1); assert.ok(c.log.startsWith(path.join(t.dir, 'passing'))); assert.equal(fs.existsSync(c.log), false); }
  const all = () => fs.readdirSync(t.dir, { recursive: true }).map((f) => path.join(t.dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8')).join('\n'); assert.ok(all().includes('Public.') && !all().includes('My '));
  await t.e.forget(); assert.equal(all(), '', 'forget takes the readings and the log'); assert.equal(t.made[3].killed, true, 'and the process that held them'); assert.ok(KEEP_PAGES > 0);
});

test('what a stopped app left of a page that was not to be kept is removed at the next start', () => {
  const dir = tmp(); fs.mkdirSync(path.join(dir, 'passing', 'x'), { recursive: true }); makeElinor({ dir, find: () => INST }); assert.equal(fs.existsSync(path.join(dir, 'passing')), false);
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
  assert.equal(JSON.stringify(env).includes('secret'), false); assert.deepEqual(Object.keys(env).filter((k) => !['PATH', 'HOME', 'TMPDIR', 'LANG', 'USER', ...Object.keys(ENV), 'PHAROS', 'PHAROS_CHATTER', 'WIKTIONARY_NO_FETCH', 'ELECTRON_RUN_AS_NODE'].includes(k)), []);
  assert.ok(env.PHAROS.startsWith(t.dir), 'its log is Foldbase\'s folder, not the install\'s'); t.e.close();
});

test('the worker itself, run for real over a made-up reader: it reads through readDocument, writes to the log it is given, and can reach nothing but this computer', async () => {
  const home = tmp(), r = path.join(home, 'reader'); fs.mkdirSync(path.join(r, 'the-fold'), { recursive: true }); fs.mkdirSync(path.join(r, 'adapters', 'text'), { recursive: true }); fs.writeFileSync(path.join(home, 'package.json'), '{"type":"module"}');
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
      return { sentences: [{ text, offset: 0 }], cast: [], eot: [], clauses: [], pronounsPresence: [], gaps: [{ gap: 'tried', detail: tried.join(' | ') + ' ' + JSON.stringify(o) }] };
    }`);
  const dir = tmp(), e = makeElinor({ dir, get: door(), find: () => ({ ...INST, env: { ...ENV, PANINI_HOME: home } }) });
  const { read } = await e.read('June was warm.', { remember: true }); assert.equal(read.sentences.length, 1); assert.match(read.gaps[0].detail, /refused: the reader may not (look up|reach) example\.com/); assert.match(read.gaps[0].detail, /refused: the reader may not reach 93\.184\.216\.34/); assert.ok(!/got out/.test(read.gaps[0].detail)); // regex-ok: reading our own test's note
  assert.match(read.gaps[0].detail, /\{\}$/, 'no option of the reader is set: nothing is turned down'); // regex-ok: the same
  assert.ok(fs.readdirSync(path.join(dir, 'pages')).length === 1); await assert.rejects(e.read('???'), (x) => x.code === 'LANGUAGE'); e.close();
  for (const h of ['localhost', '127.0.0.1', '::1']) assert.equal(isHere(h), true); for (const h of ['127.0.0.1.example.com', 'example.com', '', '10.0.0.2']) assert.equal(isHere(h), false, h);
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
  assert.deepEqual(r.pronouns, [{ ref: 'a', at: at('She') }]); assert.deepEqual(r.does, [{ ref: 'a', to: 'b', at: [32, 49], not: false }], 'Byron\'s friend is not Byron'); assert.deepEqual(r.capacities.missing, ['z']); assert.deepEqual(r.gaps.map((g) => g.gap), ['one', 'two']);
});

test('the routes: state, read and forget, each only by its own method; what is missing keeps its name', async () => {
  const said = [], say = (_r, code, body) => said.push([code, body]), req = (method, body) => Object.assign((async function* () { if (body !== undefined) yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)); })(), { method }), go = (m, p, b, e) => elinorRoute(req(m, b), new EventEmitter(), new URL(p, 'http://x'), e, say);
  const t = make(() => ({ ok: true, read: PAGE })), off = makeElinor({ dir: tmp(), find: () => ({ gap: 'none', why: 'it is not on this computer' }) });
  assert.equal(await go('GET', '/elinor/state', undefined, t.e), true); assert.equal(said.at(-1)[1].ready, true); await go('GET', '/elinor/state', undefined, off); assert.equal(said.at(-1)[1].gap, 'none'); assert.equal('get' in said.at(-1)[1], false, 'no download is named: there is none for other people yet');
  await go('POST', '/elinor/read', { text: 'Héllo.' }, t.e); assert.equal(said.at(-1)[0], 200); assert.equal(t.made[0].sent[0].text, 'Héllo.'); await go('POST', '/elinor/read', { text: 'a' }, off); assert.deepEqual([said.at(-1)[0], said.at(-1)[1].gap], [503, 'none']);
  await go('GET', '/elinor/read', undefined, t.e); assert.equal(said.at(-1)[0], 405); await go('POST', '/elinor/read', 'not json', t.e); assert.equal(said.at(-1)[0], 400); await go('POST', '/elinor/forget', {}, t.e); assert.equal(said.at(-1)[0], 200); assert.equal(await go('GET', '/elinor/x', undefined, t.e), false);
});
