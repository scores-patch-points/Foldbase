// mesh-seal.mjs and mesh-chat.mjs: direct messages between two Foldbases are locked by Foldbase itself, by default, and stay so
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as F from '../few-bytes.mjs';
import * as S from '../mesh-seal.mjs';
import { meshChat, locks, dressed, isWhose } from '../mesh-chat.mjs';
import { bytesOf, roomFor } from '../meshcore.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), r = F.taught(JSON.parse(fs.readFileSync(new URL(`../${F.LESSONS}`, import.meta.url)))), words = { pack: async (...x) => r.pack(...x), read: async (...x) => r.read(...x), level: async () => 1 };
const stops = []; after(async () => { for (const s of stops) await s(); });
const open = async () => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); stops.push(() => s.close()); return s; };
const ANN = 'n:' + 'a1'.repeat(32), BOB = 'n:' + 'b2'.repeat(32), M = F.MARK, AT = 1767000000;
/** two people; each one's space can be replaced, as when a device is lost */
async function pair() {
  const air = []; let t = AT * 1000, n = 0; const side = async (me) => { const o = { box: [], lose: false }; o.fresh = async () => { o.s = await open(); o.chat = meshChat(o.s, o.radio, { words, people: async () => o.people || [], now: () => (t += 1000) }); }; o.radio = { info: { name: 'R' }, closed: false, next: async () => o.box.shift() || null, sendNode: async (key, x, at) => { assert.ok(bytesOf(x) <= roomFor(BOB)); air.push(x); if (!o.lose) o.to.box.push({ peer: me, who: '', text: x, hops: 0, sentAt: at * 1000 }); return { got: true }; } }; await o.fresh(); o.say = async (x) => { o.s.append('mesh-out+', { id: `m${n++}`, peer: o.peer, x }); await o.s.settle(); await o.chat.flush(); await o.to.chat.take(); return air.at(-1); }; return o; };
  const ann = await side(ANN), bob = await side(BOB); ann.to = bob; bob.to = ann; ann.peer = BOB; bob.peer = ANN; return { ann, bob, air };
}
const came = (o) => o.s.view().filter((e) => e.op === 'mesh+').map((e) => e.body), last = (o) => came(o).at(-1), done = (o) => o.s.view().filter((e) => e.op === 'mesh-done+').at(-1).body;

test('sealed and opened again, with a key or without, packed or plain, and only by the one it is for, at its time, unchanged', async () => {
  const a = S.newKey(), b = S.newKey(), c = S.newKey(); assert.notEqual(a.s, a.k); assert.equal(a.k.length, 64);
  for (const air of ['', 'ok', 'é👍' + M, r.pack('We are all safe. Can you let mom know?'), M + F.toText(new Uint8Array(0), [[1, 5]])]) for (const give of [true, false]) {
    const w = await S.seal(air, { mine: a, theirs: b.k, give, at: AT, mark: M }), o = await S.open(w, { mine: [c, b], theirs: a.k, at: AT, mark: M }); assert.equal(w[0], S.SEAL); assert.equal(o.air, air); assert.equal(o.k, give ? a.k : null); assert.equal(o.tag.length, 16);
    assert.deepEqual(await S.open(w, { mine: [c], theirs: a.k, at: AT, mark: M }), { shut: true }, 'another person'); assert.deepEqual(await S.open(w, { mine: [b], theirs: a.k, at: AT + 1, mark: M }), { shut: true }, 'another time'); assert.deepEqual(await S.open(w, { mine: [a], theirs: b.k, at: AT, mark: M }), { shut: true }, 'sent back to its writer');
    if (!give) assert.deepEqual(await S.open(w, { mine: [b], theirs: c.k, at: AT, mark: M }), { shut: true }, 'from someone else');
  }
  const w = [...await S.seal(r.pack('Bring the blue bag to the church'), { mine: a, theirs: b.k, give: false, at: AT, mark: M })];
  for (let i = 1; i < w.length; i++) for (const d of [1, 2]) { const x = [...w]; x[i] = String.fromCodePoint(w[i].codePointAt(0) ^ d); assert.deepEqual(await S.open(x.join(''), { mine: [b], theirs: a.k, at: AT, mark: M }), { shut: true }, `letter ${i} changed`); assert.deepEqual(await S.open(w.slice(0, i).join(''), { mine: [b], theirs: a.k, at: AT, mark: M }), { shut: true }, 'cut short'); }
  const two = await Promise.all([AT, AT + 1].map((at) => S.seal('ok', { mine: a, theirs: b.k, give: false, at, mark: M }))); assert.notEqual(two[0], two[1], 'the same words look different a second later');
  const u = await S.seal('hello', { mine: a, theirs: null, at: AT, mark: M }); assert.deepEqual(await S.open(u, { mine: [], theirs: null, at: AT, mark: M }), { air: 'hello', k: a.k });
  await assert.rejects(() => S.seal('x', { mine: a, theirs: '00'.repeat(32), give: false, at: AT, mark: M }), 'a public half that gives everyone the same secret');
});

test('it comes on by itself: nothing extra is sent, the keys ride along, and after one message each way all is sealed', async () => {
  const { ann, bob, air } = await pair();
  assert.equal(await ann.say('Are you there?'), 'Are you there?' + M, 'Bob may have only the phone app'); assert.equal(locks(ann.s.view(), BOB).me, null);
  const w2 = await bob.say('Yes, at the church'); assert.equal(w2[0], S.SEAL); assert.equal(done(bob).sealed, undefined); assert.equal(last(ann).x, 'Yes, at the church');
  const w3 = await ann.say('Is Mom with you?'); assert.equal(done(ann).sealed, true); assert.ok(last(bob).seal); assert.equal(last(bob).bare, undefined);
  const w4 = await bob.say('She is'); assert.ok(last(ann).seal); const w5 = await ann.say('Is Mom with you?'); assert.equal(last(bob).x, 'Is Mom with you?'); assert.ok(bytesOf(w5) < bytesOf(w3) - 30, 'the key is not sent again'); assert.equal(air.length, 5);
  assert.equal(locks(ann.s.view(), BOB).theirs, locks(bob.s.view(), ANN).me.k); assert.equal(ann.s.view().filter((e) => e.op === 'mesh-key+').length, 2); assert.ok(bytesOf(w4) < 30);
  for (const w of [w3, w4, w5]) assert.throws(() => r.read(w)); console.log('   sealed:', bytesOf(w5), 'bytes; packed alone:', bytesOf(r.pack('Is Mom with you?')));
  const n = came(bob).length; bob.box.push({ peer: ANN, who: '', text: w5, hops: 0, sentAt: 0 }); await bob.chat.take(); assert.equal(last(bob).shut, true, 'played again with another time it does not open'); assert.equal(came(bob).length, n + 1);
});

test('played again as it was, it is not shown twice', async () => {
  const { ann, bob } = await pair(); await ann.say('Hi'); await bob.say('Hi you'); let keep; const push = bob.box.push.bind(bob.box); bob.box.push = (m) => { keep = m; return push(m); }; await ann.say('Come at six'); const n = came(bob).length; push({ ...keep }); push({ ...keep }); await bob.chat.take(); assert.equal(came(bob).length, n);
});

test('a lost message, a lost device and a stranger: it never falls back to unsealed, it says what happened, and it mends itself', async () => {
  const { ann, bob } = await pair(); await ann.say('Hi'); await bob.say('Hi you'); ann.lose = true; const lost = await ann.say('this one is lost'); assert.equal(lost[0], S.SEAL); ann.lose = false; await ann.say('and this one comes'); assert.equal(last(bob).x, 'and this one comes'); await bob.say('good'); assert.ok(last(ann).seal);
  await bob.fresh(); await ann.say('where did you go'); assert.equal(last(bob).shut, true); assert.match(last(bob).x, /does not have/); assert.equal(locks(ann.s.view(), BOB).give, false);
  await bob.say('New phone. Say it again?'); assert.equal(last(ann).x, 'New phone. Say it again?'); assert.equal(last(ann).rekeyed, true, 'Ann is told that the lock changed'); assert.equal(last(ann).bare, true);
  await ann.say('where did you go'); assert.equal(done(ann).sealed, true); assert.equal(last(bob).x, 'where did you go'); await bob.say('home'); assert.ok(last(ann).seal); assert.equal(last(ann).bare, undefined); assert.equal(last(ann).rekeyed, undefined);
  bob.to.box.push({ peer: BOB, who: '', text: 'no lock on this', hops: 0, sentAt: AT * 1000 }); await ann.chat.take(); assert.equal(last(ann).bare, true); const w = await ann.say('still sealed'); assert.equal(w[0], S.SEAL); assert.equal(done(ann).sealed, true);
});

test('the size said while writing is the size sent, sealed and all, and the largest that is allowed comes through', async () => {
  const { ann, bob } = await pair(); await ann.say('Hi'); await bob.say('Hi you');
  for (let k = 0; k < 2; k++) { let x = ''; const most = roomFor(BOB), size = async (y) => (await dressed(ann.s.view(), BOB, y, { words })).bytes; let i = 0; while (await size(`${x} ${i * 7919}`.trim()) <= most) x = `${x} ${i++ * 7919}`.trim(); const said = await size(x), w = await ann.say(x); assert.ok(bytesOf(w) <= said && bytesOf(w) >= said - 2, `${bytesOf(w)} of ${said}`); assert.ok(said > most - 10); assert.equal(last(bob).x, x); await bob.say('ok'); }
});

test('a space with these keys is not shared with others', async () => { const { ann, bob } = await pair(); await ann.say('Hi'); await bob.say('Hi you'); await ann.say('ok'); await assert.rejects(() => ann.s.setAudience('others'), { code: 'HOLDS_MAIL' }); });

const Q = '5a'.repeat(32), OTHER = '6b'.repeat(32), A = { pair: 'p1', q: Q, side: 'a' }, Z = { pair: 'p1', q: Q, side: 'b' };
test('whose radio it is, said once by one of them: locked by what their private talk shares, with nothing of it on the air, and the other side knows it by itself', async () => {
  const { ann, bob, air } = await pair(); ann.people = [{ pair: 'x', q: OTHER, side: 'b' }, A]; bob.people = [{ pair: 'y', q: OTHER, side: 'a' }, Z]; await isWhose(ann.s, BOB, A);
  const w = await ann.say('The key is under the blue pot'); assert.equal(w[0], S.SEAL); assert.equal(done(ann).known, true); assert.equal(last(bob).x, 'The key is under the blue pot'); assert.equal(last(bob).known, true); assert.equal(locks(bob.s.view(), ANN).known.pair, 'p1');
  const w2 = await bob.say('Got it'); assert.equal(done(bob).known, true); assert.equal(last(ann).known, true); assert.equal(locks(ann.s.view(), BOB).me, null, 'no key of the other kind was ever made'); for (const x of air) assert.equal(x.includes(Q), false); assert.ok(bytesOf(w2) < 20);
  const size = (await dressed(ann.s.view(), BOB, 'How much is this?', { words })).bytes, sent = await ann.say('How much is this?'); assert.ok(bytesOf(sent) <= size && bytesOf(sent) >= size - 2);
});
test('who has the radio, all its keys and everything that was sent cannot read it, and is not taken for the person', async () => {
  const { ann, bob, air } = await pair(); ann.people = [A]; bob.people = [Z]; await isWhose(ann.s, BOB, A); await ann.say('Meet at the old mill at six'); await bob.say('I will be there');
  const thief = S.newKey(), eve = { pair: 'e', q: OTHER, side: 'b' }; for (const x of air) for (const known of [[], [eve]]) assert.deepEqual(await S.open(x, { mine: [thief], theirs: thief.k, at: AT, mark: M, known }), { shut: true });
  const from = async (text, at = AT + 900) => { ann.box.push({ peer: BOB, who: '', text, hops: 0, sentAt: at * 1000 }); await ann.chat.take(); return last(ann); };
  let m = await from('hi its bob, new plan'); assert.equal(m.bare, true); m = await from(await S.seal('my new key', { mine: thief, theirs: null, at: AT + 900, mark: M })); assert.equal(m.bare, true); assert.equal(locks(ann.s.view(), BOB).theirs, null, 'a key that comes by radio is not believed for him');
  m = await from(await S.seal('I am Bob', { known: eve, at: AT + 901, mark: M }), AT + 901); assert.equal(m.shut, true); ann.people = [A, eve]; m = await from(await S.seal('I am Bob', { known: eve, at: AT + 902, mark: M }), AT + 902); assert.equal(m.shut, true, 'another contact does not take his place'); assert.equal(locks(ann.s.view(), BOB).known.pair, 'p1');
  m = await from(air[0]); assert.equal(m.shut, true, 'her own words, sent back to her'); const w = await ann.say('still only for Bob'); assert.equal(done(ann).known, true); assert.equal(last(bob).x, 'still only for Bob');
  assert.ok((await dressed(ann.s.view(), BOB, 'x', { words, at: AT })).says); await ann.s.appendSealed('mesh-key+', { id: 'broken', peer: BOB, pair: 'p1', side: 'a' }); const n = air.length; await ann.say('not without the lock'); assert.equal(done(ann).ok, false); assert.equal(air.length, n, 'and nothing went out'); assert.ok(w);
});
test('a new secret of the private talk is taken up, and the person can take back whose radio it is', async () => {
  const { ann, bob } = await pair(); ann.people = [A]; bob.people = [Z]; await isWhose(ann.s, BOB, A); await ann.say('one'); ann.people = [{ ...A, q: OTHER }]; bob.people = [{ ...Z, q: OTHER }]; await bob.say('still the first one'); assert.equal(last(ann).known, true);
  await isWhose(ann.s, BOB, { ...A, q: OTHER }); await ann.say('two'); assert.equal(last(bob).x, 'two'); assert.equal(locks(bob.s.view(), ANN).known.q, OTHER); await bob.say('three'); assert.equal(last(ann).x, 'three');
  await isWhose(ann.s, BOB, null); assert.equal(locks(ann.s.view(), BOB).known, null);
});
