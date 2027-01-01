// Short messages packed small (few-bytes.mjs) and sent between two Foldbases over a mesh radio (mesh-chat.mjs). What is attacked: a text that comes back changed; a
// packed message the radio's firmware would throw away; a change here that an older copy could no longer read; a packed message sent to someone who cannot read it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import * as F from '../few-bytes.mjs';
import { openModel, kernel, exp, MODEL } from '../small-lm.mjs';
import * as R from '../mesh-referents.mjs';
import { meshChat, onAir, horizon, locks } from '../mesh-chat.mjs';
import { bytesOf, roomFor } from '../meshcore.mjs';
import { SEAL, open as unseal } from '../mesh-seal.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const raw = fs.readFileSync(new URL(`../${F.LESSONS}`, import.meta.url)), r = F.taught(JSON.parse(raw)), wordsOf = (q) => ({ pack: async (x, l, m) => q.pack(x, l, m), read: async (x, h) => q.read(x, h), level: async () => q.level }), words = wordsOf(r);
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), stops = []; after(() => { for (const s of stops) s(); });
const open = async () => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); stops.push(() => s.close()); return s; };
/** MeshCore companion v1.19.0, src/helpers/UTF8Helpers.h isValidUtf8TextAndPadding, step for step */
function firmwareTakes(d) { for (let i = 0; i < d.length;) { const c = d[i]; let n; if (c < 0x20 && ![9, 10, 13].includes(c)) return false; if (c <= 0x7f) n = 1; else if (c >= 0xc2 && c <= 0xdf) n = 2; else if (c >= 0xe0 && c <= 0xef) n = 3; else if (c >= 0xf0 && c <= 0xf4) n = 4; else return false; if (i + n > d.length) return false; for (let k = 1; k < n; k++) if ((d[i + k] & 0xc0) !== 0x80) return false; i += n; } return true; }
let seed = 5; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };

test('any bytes go as well-formed text and come back, and 160 bytes of text carry 138, or 136 with what a message says of itself', () => {
  for (let i = 0; i < 400; i++) { const b = Uint8Array.from({ length: rnd(145) }, () => (i % 7 ? rnd(256) : i % 2 ? 0 : 255)), t = F.toText(b), e = Buffer.from(t); assert.ok(firmwareTakes(e)); assert.equal(e.toString(), t, 'no half letters'); assert.deepEqual(F.fromText(t).bytes(), b); const f = F.fromText(F.toText(b, [[i % 4, 4], [i, 500]])); assert.deepEqual([f.take(4), f.take(500), f.bytes()], [i % 4, i, b]); }
  const full = (n, first) => bytesOf(F.toText(new Uint8Array(n).fill(255), first)); assert.ok(full(138) <= 160); assert.ok(full(136, [[3, 5]]) <= 159 && full(137, [[3, 5]]) === 160, 'with the first letter and who packed it, 136 go in one message'); assert.equal(F.toText(new Uint8Array()), '');
});

test('every text comes back exactly, whatever it is, and one message leaves nothing behind for the next', () => {
  const say = ['a', 'On my way', 'WHERE R U???', 'line one\nline two', '  spaces  ', 'Quedamos a las 8 en casa de Ana', '我 也 是', '👍🏽 ok', 'x'.repeat(900), '\u2063\ufeff', '\r', 'https://example.org/a?b=1&c=2'], first = say.map((x) => r.pack(x));
  for (let i = 0; i < 60; i++) say.push(String.fromCodePoint(...Array.from({ length: 1 + rnd(60) }, () => 1 + rnd(i % 2 ? 0x7e : 0x2fff))));
  for (const x of say) { const z = r.pack(x); assert.ok(firmwareTakes(Buffer.from(z)), JSON.stringify(x)); assert.equal(r.open(z), x); }
  assert.deepEqual(say.slice(0, first.length).map((x) => r.pack(x)), first);
});

test('the form is fixed: what this copy packs, every other copy reads. If this fails, the change needs a new first letter, not a new number here', () => {
  assert.equal(createHash('sha256').update(raw).digest('hex'), '97aab44f9417b702eab7490eeab06612fcbb22045b1d865a2044148c2784aab6');
  assert.equal(createHash('sha256').update(['On my way', 'We are all safe. Can you let mom know?', 'é👍', 'y'.repeat(300)].map((x) => r.pack(x)).join('|')).digest('hex'), 'a0407d9ac39f529e50bd6818b02dc35b1cf229fdce9cfabda7d2234b75c8b030');
  assert.equal(createHash('sha256').update([r.pack('We are at 4127 Old Tasker Mill Road tonight', 1, { shared: SAID }), r.pack('Tell Priyanka Deshmukh: 4127 Old Tasker Mill Road.', 1, { shared: SAID, name: SAID[0] }), r.pack('ok', 1, { name: SAID[1] }), r.pack('ok', 1, { lost: true })].join('|')).digest('hex'), '6484f82a87f1f1e2fa950643222807cb9597d82a33ea7aafe3c97f6337456994');
});

test('ordinary words get small', () => { for (const [x, most] of [['Are you home? Call me when you get this.', 15], ['We are all safe. Power is out but we have water and food for a few days. Can you let mom know?', 35]]) assert.ok(bytesOf(r.pack(x)) <= most, `${x}: ${bytesOf(r.pack(x))}`); });

test('a broken or made-up packed message is refused or is some text; it never hangs and never throws anything but an error', () => {
  for (let i = 0; i < 60; i++) { const z = F.MARK + F.toText(Uint8Array.from({ length: rnd(138) }, () => rnd(256))); try { assert.equal(typeof r.open(z), 'string'); } catch (e) { assert.ok(e instanceof Error); } }
  assert.throws(() => r.open('hello')); assert.throws(() => F.fromText('\u0001'));
});

const SAID = ['It is 4127 Old Tasker Mill Road I think', 'I talked to Priyanka Deshmukh, she says yes', 'The list is https://example.org/tn/shelters?id=48213 now', '我们在老教堂门口见面吧'];
const ANN = 'n:' + 'a1'.repeat(32), BOB = 'n:' + 'b2'.repeat(32);
/** two Foldbases, each with a radio that hands the other what it is given */
async function pair({ annWords = words } = {}) {
  const air = [], side = async (me, w) => { const s = await open(), box = [], radio = { info: { name: 'R' }, closed: false, next: async () => box.shift() || null, sendNode: async (key, x, at) => { assert.ok(bytesOf(x) <= roomFor(BOB)); assert.ok(firmwareTakes(Buffer.from(x))); const l = locks(radio.other().s.view(), me); air.push(x[0] === SEAL ? (await unseal(x, { mine: l.mine, theirs: l.theirs, at, mark: F.MARK })).air : x);      // what is inside Foldbase's lock (mesh-seal.test.mjs tests the lock)
    radio.to.push({ peer: me, who: '', text: x, hops: 0, sentAt: at * 1000 }); return { got: true }; }, sendChannel: async (n, x) => { air.push(x); return { got: null }; } }; return { s, box, radio, chat: meshChat(s, radio, { words: w }), say: async (peer, x) => { s.append('mesh-out+', { id: String(rnd(1e9)), peer, x }); await s.settle(); } }; };
  const ann = await side(ANN, annWords), bob = await side(BOB, words); ann.radio.other = () => bob; bob.radio.other = () => ann; ann.radio.to = bob.box; bob.radio.to = ann.box; return { ann, bob, air };
}
const got = (x) => x.s.view().filter((e) => e.op === 'mesh+').map((e) => e.body.x);

test('two Foldbases find out about each other by themselves, then pack; the person sees only the words', async () => {
  const { ann, bob, air } = await pair(), long = 'I am at the church on Main Street with the kids. The road by the river is closed, so come the other way. '.repeat(3).trim(); assert.ok(long.length > 300);
  await ann.say(BOB, 'Are you there?'); await ann.chat.flush(); await bob.chat.take(); assert.equal(air[0], 'Are you there?' + F.MARK, 'the first is plain: Bob may have only the phone app');
  await bob.say(ANN, 'Yes. Where are you now?'); await bob.chat.flush(); await ann.chat.take(); assert.equal(air[1][0], F.MARK);
  await ann.say(BOB, long); await ann.chat.flush(); await bob.chat.take(); assert.equal(air[2][0], F.MARK);
  assert.deepEqual(got(bob), ['Are you there?', long]); assert.deepEqual(got(ann), ['Yes. Where are you now?']);
  assert.ok(ann.s.view().filter((e) => e.op === 'mesh-done+').at(-1).body.b <= roomFor(BOB));
});

test('someone who never said they have Foldbase, and every channel, gets plain words', async () => {
  const { ann, air } = await pair(); await ann.say(BOB, 'hello out there'); await ann.say('c:#test', 'hello all of you'); await ann.chat.flush(); assert.deepEqual(air, ['hello out there' + F.MARK, 'hello all of you']);
  assert.equal(await onAir(BOB, 'x'.repeat(roomFor(BOB)), { words, level: 0 }), 'x'.repeat(roomFor(BOB)), 'a full message has no room for the mark, and goes without');
  assert.equal(await onAir(BOB, 'plain then', { words: { pack: async () => { throw new Error(); }, level: async () => 1 }, level: 1 }), 'plain then' + F.MARK);
});

test('a packed message that cannot be read here is kept as it came, not lost', async () => {
  const { ann, bob } = await pair({ annWords: null }), z = r.pack('see you at noon'); ann.box.push({ peer: BOB, who: '', text: z, hops: 0 }); await ann.chat.take();
  const b = ann.s.view().find((e) => e.op === 'mesh+').body; assert.match(b.x, /cannot read/); assert.equal(r.open(b.wire), 'see you at noon'); void bob;
});

/* ---- with the model (small-lm.mjs) ---- */
const lessons = JSON.parse(raw), pretend = { pack: (t) => { if (t.length > 40) throw new Error('too long'); return Buffer.from(t.slice(0, 1)); }, open: (z) => ({ h: 'hello Bob, are you there', n: 'no' })[String.fromCharCode(z[0])] };
const withModel = (() => { const q = F.taught(lessons); q.use(pretend); return q; })(), w2 = wordsOf(withModel), byOf = (z) => F.saysOf(z).by;

test('the model is used only when both sides have it, and each says so in what it sends', async () => {
  const said = 'hello Bob, are you there', one = withModel.pack(said, 1), two = withModel.pack(said, 2);
  assert.equal(r.open(one), said, 'to someone without the model: packed so that they can read it'); assert.equal(F.levelOf(one), 2, 'and told that we have it');
  assert.ok(bytesOf(two) < bytesOf(one)); assert.equal(withModel.open(two), said); assert.throws(() => r.open(two), /model is not here/); assert.equal(F.levelOf(two), 2); assert.equal(F.levelOf(r.pack(said)), 1);
  assert.equal(withModel.open(withModel.pack('x'.repeat(200), 2)), 'x'.repeat(200), 'what the model does not take, the reader packs');
  assert.deepEqual(['hi', 'hi\r', 'hi\t'].map(F.levelOf), [0, 1, 2]); assert.equal(await onAir(BOB, 'hi', { words: w2 }), 'hi\t');
});

test('two with the model find out, one who loses it is written to as before, and a message that came too early is kept', async () => {
  const { ann, bob, air } = await pair({ annWords: w2 }), chat2 = meshChat(bob.s, bob.radio, { words: w2 });
  await ann.say(BOB, 'hi Bob'); await ann.chat.flush(); assert.equal(air[0], 'hi Bob\t'); await bob.chat.take(); assert.equal(got(bob)[0], 'hi Bob');
  await bob.say(ANN, 'hello Bob, are you there'); await chat2.flush(); assert.equal(byOf(air[1]), 2, 'Bob has it now too'); await ann.chat.take(); assert.equal(got(ann)[0], 'hello Bob, are you there');
  bob.box.push({ peer: ANN, who: '', text: air[1], hops: 0 }); await bob.chat.take(); const late = bob.s.view().filter((e) => e.op === 'mesh+').at(-1).body; assert.match(late.x, /needs the download/); assert.equal(withModel.open(late.wire), 'hello Bob, are you there');
  ann.box.push({ peer: BOB, who: '', text: r.pack('back on my old phone now'), hops: 0 }); await ann.chat.take(); await ann.say(BOB, 'hello Bob, are you there'); await ann.chat.flush(); assert.equal(byOf(air.at(-1)), 1);
});

test('the hand-written WebAssembly adds as plain arithmetic does, bit for bit', () => {
  const memory = new WebAssembly.Memory({ initial: 2 }), i8 = new Int8Array(memory.buffer), f = new Float32Array(memory.buffer), run = kernel(memory), B = 6, rows = 7; for (let i = 0; i < B * 32 * (rows + 1); i++) i8[i] = i < 64 ? -128 : rnd(256) - 128; const W = 4096, S = 8192, O = 12288; for (let i = 0; i < B * (rows + 1); i++) f[W / 4 + i] = Math.fround((rnd(2000) - 900) / 7001);
  for (let i = 0; i < B; i++) f[S / 4 + i] = Math.fround(rnd(900) / 333); run(0, W, B * 32 * rows, S, B, rows, O);
  for (let q = 0; q < rows; q++) { let t = 0; for (let i = 0; i < B; i++) { let a = 0; for (let j = 0; j < 32; j++) a += i8[(q * B + i) * 32 + j] * i8[(rows * B + i) * 32 + j]; t = Math.fround(t + Math.fround(a * Math.fround(f[W / 4 + q * B + i] * f[S / 4 + i]))); } assert.equal(f[O / 4 + q], t); }
  for (const x of [-79, -10.5, -1, -0.001, 0, 0.5, 3]) assert.ok(Math.abs(exp(Math.fround(x)) / Math.exp(Math.fround(x)) - 1) < 1e-5);
});

test('the real model: every text comes back, packing as one types gives the same, and the form is fixed', { skip: process.env.MESH_MODEL ? false : 'MESH_MODEL=<the file small-lm.mjs names> runs it' }, async () => {
  assert.equal(fs.statSync(process.env.MESH_MODEL).size, MODEL.size); const m = await openModel(await fs.openAsBlob(process.env.MESH_MODEL)), says = ['', 'ok', 'On my way', 'We are all safe. Can you let mom know?', 'one\ntwo\n\n three', '  é👍🏽 我也是 <|endoftext|>', '\u2063\ufeff\u0000x'], z = says.map((x) => m.pack(x));
  says.forEach((x, i) => assert.equal(m.open(z[i]), x, JSON.stringify(x))); for (const x of ['We', 'We are all sa', 'We are all safe. Can you let mom know?', 'We are not', 'We are all safe. Can you let mom know?']) { const got = m.pack(x); if (x === says[3]) assert.deepEqual(got, z[3]); }
  assert.ok(z[3].length <= 9, `${z[3].length} bytes`); assert.throws(() => m.pack('word '.repeat(900))); assert.throws(() => m.pack('a\rb'), /not for the model/, 'the reader packs it'); for (let i = 0; i < 4; i++) { try { assert.equal(typeof m.open(Uint8Array.from({ length: 12 }, () => rnd(256))), 'string'); } catch (e) { assert.ok(e instanceof Error); } }
  assert.equal(createHash('sha256').update(Buffer.concat(z)).digest('hex'), '613dcbdba25768903f46fae8c64ac75fea6bc989df89732745ee81b9f5222803');
});

/* ---- pointing at what was said (mesh-referents.mjs) ---- */
test('what both hold is pointed at, not spelled, and comes back to the letter; what costs less spelled is spelled', () => {
  for (const x of ['We are at 4127 Old Tasker Mill Road tonight', '4127 Old Tasker Mill Road', 'Look at https://example.org/tn/shelters?id=48213', 'Tell Priyanka Deshmukh to go to 4127 Old Tasker Mill Road.', '(4127 Old Tasker Mill Road)', '老教堂门口有人吗']) {
    const z = r.pack(x, 1, { shared: SAID }); assert.ok(bytesOf(z) < bytesOf(r.pack(x)), x); assert.ok(firmwareTakes(Buffer.from(z))); assert.equal(r.read(z, { theirs: SAID }).text, x); assert.equal(r.read(z, { mine: ['other', ...SAID] }).text, x, 'wherever it lies in what they hold'); assert.throws(() => r.read(z, { theirs: ['Something else'] }), /not here/); }
  assert.equal(r.pack('ok I think yes', 1, { shared: SAID }), r.pack('ok I think yes'));
  for (let i = 0; i < 150; i++) { const w = ['the', 'Oak', 'Mill,', '(12)', ' ', '\n', 'é', '👍🏽', '我', '...', 'x-9', 'Tasker'], make = () => Array.from({ length: 1 + rnd(14) }, () => w[rnd(w.length)]).join(rnd(4) ? ' ' : ''), held = [make(), make(), make()], x = `${held[rnd(3)]}${rnd(2) ? ' ' : ''}${make()}`; assert.equal(r.read(r.pack(x, 1, { shared: held }), { theirs: held }).text, x, JSON.stringify([x, held])); }
});

test('a pointer that could mean the wrong thing is refused, not guessed', () => {
  const x = 'We are at 4127 Old Tasker Mill Road tonight', z = r.pack(x, 1, { shared: [SAID[0]] }), tag = R.tagOf(SAID[0]), twins = []; let wrong = 0; for (let i = 0; twins.length < 300; i++) { const t = `It is ${i} North Hollow Creek Lane I think`; if (R.tagOf(t) === tag) twins.push(t); }
  assert.equal(R.whole('We are at tonight', { check: 999, points: [{ tag, k: 2, n: 5, at: 3, tight: 0 }] }, twins), null);
  for (const t of twins) try { if (r.read(z, { theirs: [t] }).text !== x) wrong++; } catch { /* refused */ } assert.ok(wrong <= 6, `${wrong} of 300 other messages with the same tag passed the check: 1 in 256 is what the sum gives`);
});

test('the horizon: theirs can be pointed at once it came, mine only once they named it; a lost message is never pointed at', async () => {
  const { ann, bob, air } = await pair(), road = 'We are staying at 4127 Old Tasker Mill Road until Sunday', boat = 'Priyanka Deshmukh has the keys to the Harpeth Knoll boat ramp', shared = (a, p) => horizon(a.s.view(), p).more.shared;
  await ann.say(BOB, 'hi Bob'); await ann.chat.flush(); await bob.chat.take(); await bob.say(ANN, 'hi Ann'); await bob.chat.flush(); await ann.chat.take();
  await ann.say(BOB, road); await ann.chat.flush(); await ann.say(BOB, boat); await ann.chat.flush(); assert.ok(!shared(ann, BOB).includes(road), 'a radio said it came; that is not enough'); bob.box.splice(1, 1); await bob.chat.take(); assert.ok(shared(bob, ANN).includes(road));
  await bob.say(ANN, 'I can be at 4127 Old Tasker Mill Road by six'); await bob.chat.flush(); assert.ok(bytesOf(air.at(-1)) < bytesOf(r.pack('I can be at 4127 Old Tasker Mill Road by six'))); await ann.chat.take(); assert.equal(got(ann).at(-1), 'I can be at 4127 Old Tasker Mill Road by six');
  assert.ok(shared(ann, BOB).includes(road), 'Bob pointed at it, so he has it'); assert.ok(!shared(ann, BOB).includes(boat), 'this one never came');
  await ann.say(BOB, 'Ask Priyanka Deshmukh about the Harpeth Knoll boat ramp'); await ann.chat.flush(); await bob.chat.take(); assert.equal(got(bob).at(-1), 'Ask Priyanka Deshmukh about the Harpeth Knoll boat ramp');
});

test('one who no longer has what is pointed at keeps the message, says so once, and is not pointed there again', async () => {
  const { ann, bob } = await pair(), road = 'We are staying at 4127 Old Tasker Mill Road until Sunday', say = 'Is 4127 Old Tasker Mill Road still dry?';
  await ann.say(BOB, 'hi Bob'); await ann.chat.flush(); await bob.chat.take(); await bob.say(ANN, 'hi Ann'); await bob.chat.flush(); await ann.chat.take(); await ann.say(BOB, road); await ann.chat.flush(); await bob.chat.take();
  const out = ann.s.view().find((e) => e.op === 'mesh-out+' && e.body.x === road); ann.s.append('retract', { of: out.id }); await ann.s.settle(); await bob.say(ANN, say); await bob.chat.flush(); await ann.chat.take();
  const b = ann.s.view().filter((e) => e.op === 'mesh+').at(-1).body; assert.match(b.x, /no longer has/); assert.ok(b.gone && b.wire); assert.equal(r.read(b.wire, { mine: [road] }).text, say);
  await ann.say(BOB, 'Say that again please'); await ann.chat.flush(); await bob.chat.take(); assert.equal(got(bob).at(-1), 'Say that again please'); assert.deepEqual(horizon(bob.s.view(), ANN).more.shared, ['Say that again please']); assert.equal(horizon(ann.s.view(), BOB).more.lost, false, 'said once');
  await bob.say(ANN, say); await bob.chat.flush(); await ann.chat.take(); assert.equal(got(ann).at(-1), say);
});

/* ---- after a talk both hold ---- */
/** a model that stands in: what it packed after a talk opens after that very talk; after another it gives other words that read well, as a real one would */
const booked = []; const minds = { pack: (t, talk) => { if (!talk) throw new Error('by itself: the reader'); const k = t + '|' + talk.join('|'); if (!booked.includes(k)) booked.push(k); return Uint8Array.of(1 + booked.indexOf(k)); }, open: (z, talk) => { const k = booked[z[0] - 1], t = k.slice(0, k.indexOf('|')); return k === t + '|' + talk.join('|') ? t : 'Do not come, all is lost'; } };
const wm = () => { const q = F.taught(lessons); q.use(minds); return wordsOf(q); };
async function talkers() { const p = await pair({ annWords: wm() }); let t = Date.now(); const now = () => (t += 4000); for (const x of [p.ann, p.bob]) x.chat = meshChat(x.s, x.radio, { words: wm(), now }); p.go = async (who, x, lose) => { const [me, to, peer] = who === 'ann' ? [p.ann, p.bob, BOB] : [p.bob, p.ann, ANN]; await me.say(peer, x); await me.chat.flush(); if (lose) to.box.pop(); else if (lose !== null) await to.chat.take(); return p.air.at(-1); }; await p.go('ann', 'hi Bob'); await p.go('bob', 'hi Ann, how is it there'); return p; }
const talked = (z) => F.saysOf(z).talk !== undefined;

test('messages come after the talk both hold; one that is lost or crosses another breaks nothing', async () => {
  const p = await talkers(); assert.ok(talked(await p.go('ann', 'The creek is up but we are fine'))); assert.ok(talked(await p.go('bob', 'Good. Do you have water?')));
  await p.go('ann', 'This one is never heard by Bob', true); assert.ok(talked(await p.go('ann', 'Yes, enough for three days'))); assert.ok(talked(await p.go('bob', 'I will bring more on Friday')));
  await p.go('ann', 'Crossing one from Ann', null); await p.go('bob', 'Crossing one from Bob', null); await p.ann.chat.take(); await p.bob.chat.take(); assert.ok(talked(await p.go('ann', 'So we both wrote at once'))); assert.ok(talked(await p.go('bob', 'We did')));
  assert.deepEqual(got(p.bob), ['hi Bob', 'The creek is up but we are fine', 'Yes, enough for three days', 'Crossing one from Ann', 'So we both wrote at once']); assert.deepEqual(got(p.ann), ['hi Ann, how is it there', 'Good. Do you have water?', 'I will bring more on Friday', 'Crossing one from Bob', 'We did']);
});

test('a talk that broke: refused and never misread, said once, and both begin again from there', async () => {
  const p = await talkers(); await p.go('ann', 'The creek is up but we are fine'); await p.go('bob', 'Good. Do you have water?');
  const mine = p.ann.s.view().find((e) => e.op === 'mesh+' && e.body.x.startsWith('Good')); p.ann.s.append('retract', { of: mine.id }); await p.ann.s.settle(); const own = p.ann.s.view().find((e) => e.op === 'mesh-out+' && e.body.x.startsWith('The creek')); p.ann.s.append('retract', { of: own.id }); await p.ann.s.settle();
  assert.ok(talked(await p.go('bob', 'Shall I come over with some?'))); const b = p.ann.s.view().filter((e) => e.op === 'mesh+').at(-1).body; assert.ok(b.gone && b.wire, 'kept, not guessed'); assert.match(b.x, /no longer has/);
  assert.equal(F.saysOf(await p.go('ann', 'Say that again please')).lost, true); assert.deepEqual(horizon(p.bob.s.view(), ANN).more.talk, ['Say that again please'], 'a new talk, from here on');
  assert.ok(talked(await p.go('bob', 'Shall I come over with some?'))); assert.equal(got(p.ann).at(-1), 'Shall I come over with some?'); assert.ok(talked(await p.go('ann', 'Yes please'))); assert.equal(got(p.bob).at(-1), 'Yes please'); assert.ok(!got(p.ann).concat(got(p.bob)).includes('Do not come, all is lost'));
});

test('the whole talk is in the sum, back to its first message, however long', async () => {
  const p = await talkers(), n = 90; for (let i = 0; i < n; i++) assert.ok(talked(await p.go(i % 2 ? 'bob' : 'ann', 'Message number ' + i)), 'after a talk: ' + i);
  const t = horizon(p.ann.s.view(), BOB).more.talk; assert.equal(t[0], 'hi Bob'); assert.equal(t.length, n + 2); assert.equal(got(p.ann).at(-1), 'Message number 89'); assert.equal(got(p.bob).at(-1), 'Message number 88');
  assert.notEqual(R.talkSum(t), R.talkSum(['hi Rob', ...t.slice(1)])); let h = R.START; for (const x of t) h = R.link(h, x); assert.equal(R.sumOf(h), R.talkSum(t));
});

test('an old message removed here: they are told with the next one, and nothing they send is lost for it', async () => {
  const p = await talkers(); for (let i = 0; i < 8; i++) await p.go(i % 2 ? 'bob' : 'ann', 'Message number ' + i);
  p.ann.s.append('retract', { of: p.ann.s.view().find((e) => e.op === 'mesh+').id }); await p.ann.s.settle(); const z = await p.go('ann', 'Are you still there?'); assert.equal(F.saysOf(z).lost, true); assert.ok(!talked(z));
  await p.go('bob', 'Yes I am still here'); assert.equal(got(p.ann).at(-1), 'Yes I am still here'); assert.ok(p.ann.s.view().every((e) => !e.body.gone)); const y = await p.go('ann', 'Good to know'); assert.notEqual(F.saysOf(y).lost, true, 'said once'); assert.equal(got(p.bob).at(-1), 'Good to know');
});

test('a talk whose sum fits another, or fits nothing, is refused', () => {
  const q = F.taught(lessons); q.use(minds); const talk = ['The creek is up but we are fine', 'Good. Do you have water?'], z = q.pack('Yes, enough for three days', 2, { talk }), sum = R.talkSum(talk); assert.ok(talked(z));
  assert.equal(q.read(z, { talks: [{ texts: ['x'], sum: 5000 }, { texts: talk, sum }] }).text, 'Yes, enough for three days');
  for (const talks of [[], [{ texts: null, sum }], [{ texts: talk, sum }, { texts: ['another'], sum }], [{ texts: talk, sum }, { texts: null, sum }]]) assert.throws(() => q.read(z, { talks }), /not here/);
  assert.notEqual(R.talkSum(['ab', 'c']), R.talkSum(['a', 'bc'])); assert.throws(() => r.read(z, { talks: [{ texts: talk, sum }] }), /model is not here/);
});

test('the real model after a talk: smaller, comes back, the same whatever it read before, and only with that talk', { skip: process.env.MESH_MODEL ? false : 'MESH_MODEL=<the file small-lm.mjs names> runs it' }, async () => {
  const m = await openModel(await fs.openAsBlob(process.env.MESH_MODEL)), T1 = ['Is the boat ramp at Harpeth Knoll open?', 'No, it is under water', 'ok', 'Try the one at Bellshire', 'ok'], T2 = [...T1, 'Priyanka says that one is closed too'], x = 'What about Harpeth Knoll tomorrow?';
  const a = m.pack(x, T1); assert.ok(a.length < m.pack(x).length); assert.equal(m.open(a, T1), x); const c = m.pack(x, T2); assert.equal(m.open(c, T2), x); assert.deepEqual(m.pack(x, T1), a); for (const y of ['What', 'What about Har', 'Who', x]) { const z = m.pack(y, T2); if (y === x) assert.deepEqual(z, c); assert.equal(m.open(m.pack(y)), y); } assert.deepEqual(m.pack(x, T2), c);
  assert.equal(createHash('sha256').update(Buffer.concat([a, c])).digest('hex'), '2d2f6d622c48a05d2055f458129191285547b641ed435bf60192895ad94df6f0');
});
