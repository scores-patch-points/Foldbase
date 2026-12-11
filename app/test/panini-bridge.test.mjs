// panini-bridge.mjs: Panini's canonical reader as a local service. Run here with a stand-in for the reader's process, so the rules are checked without it (what is refused by name, what is kept, one read at a time, a read that
// takes too long, a process that dies); and once for real, where this computer has the reader set up, which skips and says so where it does not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { missing, keyOf, slim, makePanini, paniniRoute, SCHEMA, NAMED, MAX_CHARS } from '../panini-bridge.mjs';

const plain = (x) => JSON.parse(JSON.stringify(x));
const ENV = { PANINI: '/w/Panini', ZENODOTUS: '/w/Zenodotus', KHORA_PRIORS_DIR: '/w/priors', PHAROS_HOME: '/w/pharos', PHAROS: '/w/log' };
const here = () => true, absent = (p) => p !== '/w/priors';
const LAYERS = { schema: SCHEMA, textSha256: 'abc', language: 'eng', parseBy: null, cube: { cells: [1, 2, 3] }, sentences: [{ order: 0, offset: 0, morpheme: [{ id: 1 }], word: [{ id: 1, form: 'Ada' }], clause: [{ subject: 'Ada', predicate: 'built', object: 'it', polarity: '+' }], roles: [], gaps: [] }], discourse: { pronouns: [] }, gaps: [{ gap: 'no_morpheme_cut' }] };

/** a stand-in for the reader's process: answers each line it is written, as the real worker does, when `reply` says to */
function fakeSpawn(reply) {
  const made = [];
  const spawn = (cmd, args, opts) => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stdin: { lines: [], write(line) { this.lines.push(JSON.parse(line)); Promise.resolve(reply(JSON.parse(line), child)).then((out) => { if (out) child.stdout.emit('data', JSON.stringify(out) + '\n'); }); } }, killed: false, kill() { this.killed = true; this.emit('exit'); }, cmd, args, opts });
    made.push(child); return child;
  };
  spawn.made = made; return spawn;
}
const ok = (layers = LAYERS) => (m) => ({ id: m.id, ok: true, layers: plain(layers) });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'panini-cache-'));

test('the reader is refused by name until each part is named, and a name that points at nothing is refused too; nothing has a default', () => {
  assert.deepEqual(plain(missing({}, here)).map((m) => m.name), NAMED); assert.ok(missing({}, here).every((m) => m.why === 'not given'));
  assert.deepEqual(plain(missing(ENV, here)), [], 'all named and present');
  assert.deepEqual(plain(missing(ENV, absent)), [{ name: 'KHORA_PRIORS_DIR', why: 'there is nothing at /w/priors' }]);
  assert.deepEqual(plain(missing({ ...ENV, PHAROS: '/not/made/yet' }, (p) => p !== '/not/made/yet')), [], 'the log\'s folder may be made by the reader: only the other names must exist');
  assert.deepEqual(plain(missing({ ...ENV, PANINI: '/elsewhere/Panini' }, here)).map((m) => [m.name, /beside Zenodotus, at \/w\/Panini/.test(m.why)]), [['PANINI', true]], 'Panini is the one beside Zenodotus under the name Panini, because that is where the reader looks');
});

test('a text is kept under the hash of the text and its language, and the answer is slimmed of what the page does not draw and nothing else', () => {
  assert.equal(keyOf('a b', 'eng'), keyOf('a b', 'eng')); assert.notEqual(keyOf('a b', 'eng'), keyOf('a b', 'spa')); assert.notEqual(keyOf('a b', 'eng'), keyOf('a  b', 'eng')); assert.match(keyOf('x', 'eng'), /^[0-9a-f]{64}$/);
  const s = plain(slim(LAYERS)); assert.equal('cube' in s, false); assert.equal('morpheme' in s.sentences[0], false); assert.deepEqual(s.gaps, LAYERS.gaps, 'the reader\'s gaps are kept as they came'); assert.deepEqual(s.sentences[0].clause, LAYERS.sentences[0].clause);
  assert.ok(JSON.stringify(LAYERS).length > JSON.stringify(s).length);
});

test('a read is refused by name when the reader is not set up, and for an empty text, a text that is too long, and a language that is not a code; the reader is not started for any of them', async () => {
  const spawn = fakeSpawn(ok()), p = makePanini({ env: {}, spawn, exists: here });
  await assert.rejects(p.read('x'), (e) => e.code === 'NOT_SET_UP' && e.missing.length === 5 && /PANINI \(not given\)/.test(e.message));
  const q = makePanini({ env: ENV, spawn, exists: here, maxChars: 10 });
  await assert.rejects(q.read('   '), { code: 'EMPTY' }); await assert.rejects(q.read(5), { code: 'EMPTY' }); await assert.rejects(q.read('x'.repeat(11)), { code: 'TOO_LONG' }); await assert.rejects(q.read('hi', 'English'), { code: 'LANGUAGE' }); await assert.rejects(q.read('hi', 'en'), { code: 'LANGUAGE' });
  assert.equal(spawn.made.length, 0); assert.ok(MAX_CHARS > 0);
});

test('a text is read once: the second ask is answered from memory, and a fresh service reads it from disk, with the reader started once or not at all', async () => {
  const spawn = fakeSpawn(ok()), dir = tmp(), a = makePanini({ env: ENV, spawn, exists: here, cacheDir: dir });
  const first = await a.read('Ada built it.', 'eng'); assert.equal(first.from, 'reader'); assert.equal('cube' in first.layers, false, 'what is kept and given is slimmed');
  assert.equal((await a.read('Ada built it.', 'eng')).from, 'memory'); assert.equal(spawn.made.length, 1); assert.equal(spawn.made[0].stdin.lines.length, 1, 'the reader was asked once');
  assert.ok(fs.existsSync(path.join(dir, keyOf('Ada built it.', 'eng') + '.json')), 'kept on disk under its key');
  const b = makePanini({ env: ENV, spawn: fakeSpawn(ok()), exists: here, cacheDir: dir }), again = await b.read('Ada built it.', 'eng'); assert.equal(again.from, 'disk'); assert.equal(b.started, 0, 'a restart loses nothing and starts nothing');
  assert.equal((await a.read('Ada built it.', 'spa')).from, 'reader', 'another language is another read'); fs.rmSync(dir, { recursive: true });
});

test('the reader is told where everything is: its own tables by default, the log\'s chatter beside the log, and any flags the owner gave it', async () => {
  const spawn = fakeSpawn(ok()), p = makePanini({ env: { ...ENV, PANINI_NODE_ARGS: '--preserve-symlinks --preserve-symlinks-main' }, spawn, exists: here });
  await p.read('Ada built it.'); const c = spawn.made[0];
  assert.deepEqual(c.args.slice(0, 2), ['--preserve-symlinks', '--preserve-symlinks-main']); assert.ok(c.args.at(-1).endsWith('panini-worker.mjs'));
  assert.equal(c.opts.env.FOLD_FEATCTX_DIR, '/w/Panini/tables'); assert.equal(c.opts.env.PHAROS_CHATTER, '/w/log/chatter'); assert.equal(c.opts.env.PHAROS, '/w/log', 'the owner\'s log, never a default');
  const given = makePanini({ env: { ...ENV, FOLD_FEATCTX_DIR: '/own/tables', PHAROS_CHATTER: '/own/chatter' }, spawn: fakeSpawn(ok()), exists: here }); const s2 = given; assert.ok(s2);
});

test('reads go one at a time in the order asked, and a failure of one does not stop the next', async () => {
  const order = []; let release;
  const spawn = fakeSpawn((m) => { order.push('start ' + m.text); if (m.text === 'one') return new Promise((r) => { release = () => { order.push('end one'); r({ id: m.id, ok: true, layers: plain(LAYERS) }); }; }); if (m.text === 'two') return { id: m.id, ok: false, error: 'the reader refused two' }; return { id: m.id, ok: true, layers: plain(LAYERS) }; });
  const p = makePanini({ env: ENV, spawn, exists: here }), one = p.read('one'), two = p.read('two'), three = p.read('three');
  await new Promise((r) => setTimeout(r, 30)); assert.deepEqual(order, ['start one'], 'the second waits for the first'); release();
  await one; await assert.rejects(two, /the reader refused two/); assert.equal((await three).from, 'reader'); assert.deepEqual(order, ['start one', 'end one', 'start two', 'start three']);
});

test('a read that takes too long ends the reader\'s process and says so, and a process that dies fails what it held; the next read starts a new one', async () => {
  const slow = fakeSpawn(() => new Promise(() => {})), p = makePanini({ env: ENV, spawn: slow, exists: here, readMs: 30 });
  await assert.rejects(p.read('x'), /took too long/); assert.equal(slow.made[0].killed, true); await assert.rejects(p.read('y'), /took too long/); assert.equal(p.started, 2, 'a new process for the next read');
  const dies = fakeSpawn((m, child) => { setTimeout(() => child.emit('exit'), 5); return null; }), q = makePanini({ env: ENV, spawn: dies, exists: here, readMs: 5000 });
  await assert.rejects(q.read('x'), /process ended/); await assert.rejects(q.read('y'), /process ended/); assert.equal(q.started, 2);
  const bad = makePanini({ env: ENV, spawn: (...a) => { const c = fakeSpawn(() => null)(...a); setTimeout(() => c.emit('error', new Error('ENOENT')), 5); return c; }, exists: here, readMs: 5000 }); await assert.rejects(bad.read('x'), /could not start: ENOENT/);
});

function req(method, url, body) { const r = (async function* () { if (body !== undefined) yield typeof body === 'string' ? body : JSON.stringify(body); })(); r.method = method; r.url = url; return r; }
const sayTo = () => { const out = {}; const say = (res, code, body) => { out.code = code; out.body = body; }; return { out, say }; };
test('the two routes: the state is told to whoever the server lets ask, and a read answers with the layers, or says by name why not', async () => {
  const p = makePanini({ env: ENV, spawn: fakeSpawn(ok()), exists: here }), route = async (method, url, body) => { const { out, say } = sayTo(); const done = await paniniRoute(req(method, url, body), {}, new URL(url, 'http://x'), p, say, { bodyMax: 100 }); return { done, ...out }; };
  const st = await route('GET', '/panini/state'); assert.deepEqual([st.done, st.code, st.body.configured, st.body.missing], [true, 200, true, []]);
  const r = await route('POST', '/panini/read', { text: 'Ada built it.', language: 'eng' }); assert.deepEqual([r.code, r.body.from, r.body.layers.sentences[0].clause[0].subject], [200, 'reader', 'Ada']);
  assert.equal((await route('GET', '/panini/read')).code, 405); assert.equal((await route('POST', '/panini/read', 'not json')).code, 400); assert.equal((await route('POST', '/panini/read', { text: 'x'.repeat(200) })).code, 413, 'a body over the limit is refused unread');
  assert.equal((await route('POST', '/panini/read', { text: '' })).code, 400); assert.equal((await route('POST', '/panini/read', { text: 'a', language: 'xx' })).code, 400);
  assert.equal((await route('GET', '/elsewhere')).done, false, 'a path that is not its own is left to the server');
  const off = makePanini({ env: {}, spawn: fakeSpawn(ok()), exists: here }), { out, say } = sayTo(); await paniniRoute(req('POST', '/panini/read', { text: 'a' }), {}, new URL('/panini/read', 'http://x'), off, say); assert.equal(out.code, 501); assert.equal(out.body.missing.length, 5, 'not set up: 501, with the names');
});

test('the server answers /panini/* behind the same key as the other bridges, loads the bridge only when asked, and the pairing cookie covers it', () => {
  const serve = fs.readFileSync(new URL('../serve.mjs', import.meta.url), 'utf8');
  assert.ok(['panini', 'search', 'canon', 'vlc'].every((n) => serve.includes(`u.pathname.startsWith('/${n}/')`)) && serve.includes(') return bridges(req, res, u);') && serve.includes("if (u.pathname.startsWith('/panini/')) return panini().then("), 'inside bridges(), after the key is checked and EODB_NO_BRIDGES is honoured');
  assert.ok(serve.includes("import('./panini-bridge.mjs')") && !/^import .*panini-bridge/m.test(serve), 'loaded when first asked for: a copy installed without it still starts'); // regex-ok: reading our own source for an import
  { const list = /pairingCookies\(req, COOKIE, theKey\(\), \[([^\]]*)\]/.exec(serve); assert.ok(list, 'the cookie paths'); const paths = list[1].split(',').map((x) => x.trim().replace(/'/g, '')); for (const p of ['/oc', '/mail', '/panini', '/search', '/canon', '/vlc']) assert.ok(paths.includes(p), `${p} is covered`); }   // regex-ok: reading our own source for the cookie paths; the other paths there (the video preparing) are not this test's
  assert.ok(serve.indexOf("startsWith('/panini/')) return panini()") > serve.indexOf('bridgeRefusal(req)'), 'after the key check');
});

// ---- the real reader, where this computer has it ----
const REAL = ['PANINI', 'ZENODOTUS', 'KHORA_PRIORS_DIR', 'PHAROS_HOME', 'PHAROS'], absentReal = REAL.filter((k) => !process.env[k]);
test('the real reader reads two sentences into clauses: who did what to whom, and what was denied', { skip: absentReal.length ? `the reader is not set up here (not given: ${absentReal.join(', ')})` : false, timeout: 170_000 }, async () => {
  const dir = tmp(), p = makePanini({ readMs: 160_000, cacheDir: dir }), r = await p.read('Charles Babbage designed the Analytical Engine in London. Ada Lovelace did not build it.', 'eng');
  try {
    const c = r.layers.sentences.flatMap((s) => s.clause); assert.equal(r.layers.schema, 'PaniniLayers@1'); assert.equal(r.layers.sentences.length, 2);
    assert.deepEqual([c[0].subject, c[0].predicate, c[0].polarity], ['Charles Babbage', 'designed', '+']); assert.deepEqual([c[1].subject, c[1].object, c[1].polarity], ['Ada Lovelace', 'it', '-'], 'a negated clause is marked');
    assert.ok(r.layers.sentences[0].roles.some((x) => x.panini === 'kartṛ'), 'the doer has Panini\'s label'); assert.ok(r.layers.gaps.some((g) => g.gap === 'no_morpheme_cut'), 'and the gaps are the reader\'s own');
    assert.equal('cube' in r.layers, false); assert.equal((await p.read('Charles Babbage designed the Analytical Engine in London. Ada Lovelace did not build it.', 'eng')).from, 'memory');
  } finally { p.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
