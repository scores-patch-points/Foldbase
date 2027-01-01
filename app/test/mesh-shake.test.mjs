// mesh-shake.mjs: the handshake over the radio, the number that is not sent, and the startle. What is attacked: engines that differ and say they do not, messages lost, doubled and played again,
// a lost device, an older Foldbase, a stranger with the radio. Two real spaces and two real readers; only the air is made up.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as F from '../few-bytes.mjs';
import * as H from '../mesh-shake.mjs';
import { SEAL, AHEAD } from '../mesh-seal.mjs';
import { meshChat, isWhose, dressed, locks } from '../mesh-chat.mjs';
import { isData } from '../mesh-data.mjs';
import { bytesOf, roomFor } from '../meshcore.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), LES = JSON.parse(fs.readFileSync(new URL(`../${F.LESSONS}`, import.meta.url)));
const wordsOf = (r, says = null) => ({ pack: async (...x) => r.pack(...x), read: async (...x) => r.read(...x), level: async () => r.level, engines: async () => says || r.engines() });
const one = F.taught(LES), other = F.taught(LES.slice(0, Math.floor(LES.length * 0.9))), GOOD = wordsOf(one), LIES = wordsOf(other, one.engines()), NEWER = wordsOf(other), OLD = { ...GOOD, engines: undefined };
const stops = []; after(async () => { for (const s of stops) await s(); });
const open = async () => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); stops.push(() => s.close()); return s; };
const ANN = 'n:' + 'a1'.repeat(32), BOB = 'n:' + 'b2'.repeat(32), Q = '5a'.repeat(32), A = { pair: 'p1', q: Q, side: 'a' }, Z = { pair: 'p1', q: Q, side: 'b' };
/** words: each side's own. lose(text): this one does not arrive */
async function pair({ a = GOOD, b = GOOD, known = false } = {}) {
  const w = { t: 1767000000_000, air: [] }; let n = 0;
  const side = async (me, words) => {
    const o = { box: [], words, lose: () => false, people: [] }; o.start = () => { o.chat = meshChat(o.s, o.radio, { words: o.words, people: async () => o.people, now: () => (w.t += 1000) }); }; o.fresh = async () => { o.s = await open(); o.start(); };
    o.radio = { info: { name: 'R' }, closed: false, next: async () => o.box.shift() || null, sendNode: async (key, text, at) => { assert.ok(bytesOf(text) <= roomFor(BOB)); const lost = o.lose(text); w.air.push({ me, text, shake: !!H.shakeIn(text), lost }); if (!lost) o.to.box.push({ peer: me, who: '', text, hops: 0, sentAt: at * 1000 }); return { got: !lost }; } };
    o.write = async (x) => { o.s.append('mesh-out+', { id: `m${n++}`, peer: o.peer, x }); await o.s.settle(); await o.chat.flush(); }; await o.fresh(); return o;
  };
  const ann = await side(ANN, a), bob = await side(BOB, b); Object.assign(ann, { to: bob, peer: BOB }); Object.assign(bob, { to: ann, peer: ANN }); w.ann = ann; w.bob = bob;
  /** both look at their radios until nothing more goes */
  w.rest = async () => { for (let i = 0, had = -1; i < 12 && had !== w.air.length; i++) { had = w.air.length; for (const o of [ann, bob]) { await o.chat.take(); await o.chat.flush(); } } };
  w.say = async (o, x) => { await o.write(x); await w.rest(); };
  if (known) { ann.people = [A]; bob.people = [Z]; await isWhose(ann.s, BOB, A); }
  w.met = async () => { await w.say(ann, 'Hi'); await w.say(bob, 'Hi you'); await w.say(ann, 'How are you'); await w.say(bob, 'All well'); await w.say(ann, 'Good'); }; return w;
}
const ops = (o, op) => o.s.view().filter((e) => e.op === op).map((e) => e.body), came = (o) => ops(o, 'mesh+'), last = (o) => came(o).at(-1), done = (o) => ops(o, 'mesh-done+').at(-1), shakes = (w) => w.air.filter((x) => x.shake).length, texts = (o) => came(o).map((e) => e.x);

test('a handshake by itself, once; then each message has its number, and the number is not on the air', async (t) => {
  for (const known of [false, true]) {
    const w = await pair({ known }); await w.met(); assert.ok(shakes(w) >= 2 && shakes(w) <= 3, `${shakes(w)} handshakes`); const n = shakes(w), x = 'Is the road by the river open?';
    await w.say(w.bob, 'ok'); await w.say(w.ann, x); assert.equal(last(w.bob).x, x); assert.ok(done(w.ann).no >= 1); assert.equal(last(w.bob).no, done(w.ann).no); assert.equal(last(w.bob).missed, undefined);
    const o = await pair({ a: OLD, b: OLD, known }); await o.met(); await o.say(o.bob, 'ok'); await o.say(o.ann, x); assert.equal(shakes(o), 0); const now = bytesOf(w.air.at(-1).text), was = bytesOf(o.air.at(-1).text); t.diagnostic(`${known ? 'known' : 'by radio'}: ${now} bytes with the handshake, ${was} before it; a handshake is ${bytesOf(w.air.find((y) => y.shake).text)}`); assert.ok(now <= was + 1, `${now} ${was}`);
    for (let i = 0; i < 5; i++) { await w.say(w.ann, `number ${i}`); assert.equal(last(w.bob).x, `number ${i}`); } assert.equal(shakes(w), n, 'not said again');
    const size = (await dressed(w.ann.s.view(), BOB, x, { words: GOOD })).bytes; await w.say(w.ann, x); assert.ok(bytesOf(w.air.at(-1).text) <= size);
  }
});
test('an update on either side is said again by itself, and nothing is misread before, during or after', async () => {
  for (const who of ['ann', 'bob']) {
    const w = await pair(); await w.met(); const n = shakes(w), o = w[who], p = o.to; o.words = NEWER; o.start(); await w.rest(); assert.equal(shakes(w), n + 1, 'one is enough: the other has not changed'); const k = came(o).length;
    await w.say(p, 'Can you bring the ladder?'); await w.say(o, 'Yes, on Sunday'); assert.equal(last(o).x, 'Can you bring the ladder?'); assert.equal(last(p).x, 'Yes, on Sunday'); assert.equal(came(o).length, k + 1); assert.ok(![...came(o), ...came(p)].some((e) => e.noise)); assert.equal(done(p).b <= 60, true);
    p.words = NEWER; p.start(); await w.rest(); await w.say(p, 'Now we are the same again'); assert.equal(last(o).x, 'Now we are the same again'); const b = bytesOf(w.air.at(-1).text); assert.ok(b < 'Now we are the same again'.length + 10, `packed again: ${b}`);
  }
});
test('engines that say they are the same and are not: startle, handshake, the message again plain; the second time all goes plain; a new engine ends that', async (t) => {
  const bad = one.pack('The bridge is closed, go round by the mill'); let got; try { got = other.read(bad).text; } catch { got = null; } t.diagnostic(`what the other engine makes of it: ${JSON.stringify(got)}`); assert.notEqual(got, 'The bridge is closed, go round by the mill');
  const w = await pair({ b: LIES }); w.ann.s; const x = 'The bridge is closed, go round by the mill';
  for (const [o, y] of [[w.ann, 'x'], [w.bob, 'y'], [w.ann, 'z'], [w.bob, 'q'], [w.ann, 'u']]) await w.say(o, y); const n = shakes(w);
  const k = came(w.bob).length; await w.ann.write(x); await w.bob.chat.take(); assert.equal(last(w.bob).noise, true); assert.ok(!texts(w.bob).includes(got)); await w.rest();
  assert.equal(shakes(w), n + 1); assert.equal(last(w.bob).x, x); assert.equal(came(w.bob).length, k + 2); assert.ok(ops(w.ann, 'mesh-done+').some((d) => d.again));
  await w.say(w.ann, 'Take the lantern from the barn with you'); assert.equal(last(w.bob).x, 'Take the lantern from the barn with you'); const s = shakes(w);
  for (const y of ['The ferry goes at four in the afternoon', 'We wait for you there with the horses']) { await w.say(w.ann, y); assert.equal(last(w.bob).x, y); await w.say(w.bob, y + ' too'); assert.equal(last(w.ann).x, y + ' too'); } assert.equal(shakes(w), s, 'plain now: nothing startles any more');
  w.bob.words = GOOD; w.bob.start(); w.ann.words = GOOD; assert.equal(came(w.bob).filter((e) => e.noise).length + came(w.ann).filter((e) => e.noise).length, 2);
  w.ann.words = NEWER; w.ann.start(); w.bob.words = NEWER; w.bob.start(); await w.rest(); await w.say(w.ann, 'We are all safe and at home now'); assert.equal(last(w.bob).x, 'We are all safe and at home now'); assert.ok(bytesOf(w.air.at(-1).text) < 30, 'packed again');
});
test('lost, late, doubled and played again: each is shown once, what is missing is counted, and the next one always opens', async () => {
  const w = await pair(); await w.met(); w.ann.lose = () => true; for (let i = 0; i < 3; i++) await w.ann.write(`lost ${i}`); w.ann.lose = () => false; await w.say(w.ann, 'this one comes'); assert.equal(last(w.bob).x, 'this one comes'); assert.equal(last(w.bob).missed, 3);
  await w.ann.write('first'); const late = w.bob.box.pop(); await w.say(w.ann, 'second'); assert.equal(last(w.bob).missed, 1); w.bob.box.push(late, { ...late }); const k = came(w.bob).length; await w.rest(); assert.equal(last(w.bob).x, 'first'); assert.equal(last(w.bob).missed, undefined); assert.equal(came(w.bob).length, k + 1);
  w.bob.box.push({ ...late, sentAt: late.sentAt + 5000 }); await w.bob.chat.take(); assert.equal(last(w.bob).shut, true, 'at another time it does not open');
  await w.rest(); w.ann.lose = (x) => !H.shakeIn(x); for (let i = 0; i < AHEAD + 2; i++) await w.ann.write(`gone ${i}`); w.ann.lose = () => false; await w.say(w.ann, 'after very many'); assert.equal(last(w.bob).x, 'after very many', 'too far ahead to find: a startle brings it');
});
test('the radio closes in the middle of sending: the same message with the same number is shown once', async () => {
  const w = await pair(); await w.met(); const send = w.ann.radio.sendNode; w.ann.radio.sendNode = async (...x) => { await send(...x); w.ann.radio.closed = true; throw new Error('gone'); }; await w.ann.write('only once please'); w.ann.radio.sendNode = send; w.ann.radio.closed = false; await w.rest(); assert.equal(texts(w.bob).filter((x) => x === 'only once please').length, 1); await w.say(w.ann, 'next'); assert.equal(last(w.bob).x, 'next');
});
test('handshakes that are lost: messages go as before, it is tried again ever more rarely, and it ends', async () => {
  const w = await pair(); for (const o of [w.ann, w.bob]) o.lose = (x) => !!H.shakeIn(x); await w.met(); for (let i = 0; i < 30; i++) { w.t += 3_600_000; await w.say(w.ann, `hour ${i}`); assert.equal(last(w.bob).x, `hour ${i}`); } for (const me of [ANN, BOB]) assert.ok(w.air.filter((x) => x.shake && x.me === me).length <= H.TRIES);
});
test('a lost device: it is asked for and comes again, or the old way of mending works', async () => {
  const k = await pair({ known: true }); await k.met(); await k.bob.fresh(); await k.say(k.ann, 'Are you still there?'); assert.equal(last(k.bob).x, 'Are you still there?'); assert.equal(last(k.bob).known, true); await k.say(k.bob, 'Yes, a new phone'); assert.equal(last(k.ann).x, 'Yes, a new phone'); await k.say(k.ann, 'Good'); await k.say(k.bob, 'And now?'); assert.ok(last(k.ann).no);
  const w = await pair(); await w.met(); await w.bob.fresh(); await w.say(w.ann, 'where did you go'); assert.equal(last(w.bob).shut, true); await w.say(w.bob, 'New phone'); await w.say(w.ann, 'where did you go'); assert.equal(last(w.bob).x, 'where did you go'); await w.say(w.bob, 'home'); await w.say(w.ann, 'good'); await w.say(w.bob, 'yes'); assert.equal(last(w.ann).x, 'yes'); assert.ok(last(w.ann).no); assert.notEqual(locks(w.ann.s.view(), BOB).theirs, null);
});
test('an older Foldbase is written to as before, and a handshake is nothing to it', async () => {
  const w = await pair({ b: OLD }); await w.met(); for (let i = 0; i < 4; i++) { await w.say(w.ann, `line ${i}`); assert.equal(last(w.bob).x, `line ${i}`); await w.say(w.bob, `back ${i}`); assert.equal(last(w.ann).x, `back ${i}`); }
  const s = w.air.find((x) => x.shake).text; assert.equal(isData(s), true, 'an older one takes it for a piece of changes, which it drops'); assert.ok(shakes(w) <= H.TRIES); assert.ok(!came(w.bob).some((e) => e.shut || e.noise));
});
test('a stranger with the radio makes it say nothing in the open, believe nothing and not talk without end', async () => {
  const w = await pair(); await w.met(); const n = w.air.length, k = ops(w.ann, 'mesh-shake+').length; const from = async (text, i = 0) => { w.ann.box.push({ peer: BOB, who: '', text, hops: 0, sentAt: w.t + i * 1000 }); await w.ann.chat.take(); await w.ann.chat.flush(); };
  await from(H.frame(new Uint8Array(19).fill(7))); await from(H.frame(new Uint8Array(0))); await from(H.frame(Uint8Array.from([0, 9]))); assert.equal(ops(w.ann, 'mesh-shake+').length, k); assert.equal(w.air.length, n);
  const real = w.air.find((x) => x.shake && x.me === BOB).text; await from(real); assert.equal(ops(w.ann, 'mesh-shake+').length, k, 'an old handshake played again at another time');
  for (let i = 0; i < 30; i++) await from(SEAL + F.toText(Uint8Array.from({ length: 20 }, (_, j) => (i * 31 + j * 7) & 255), [[0, 9]]), i); assert.ok(w.air.length - n <= H.HOURLY, `${w.air.length - n}`); for (const x of w.air.slice(n)) assert.equal(x.text[0], SEAL);
  w.ann.box.length = w.bob.box.length = 0; await w.say(w.ann, 'still here'); assert.equal(last(w.bob).x, 'still here');
});
