// Live notes over a direct channel are sealed above the transport's own encryption, so a recorded session is ciphertext under the space key (symmetric, not opened by a quantum computer),
// not plain JSON under DTLS alone. Written before the code (PRIVATE-RATCHET.md, "Networking"); every test here fails against the tree before this change. EXPLORATORY: fake channels, one machine.
// The 2048-byte limit is the existing typed gap (direct.mjs LIVE_MAX); the wire limit for a sealed note is a second typed-in line, declared there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bothWays, LIVE_MAX } from '../direct.mjs';
import { importKey, liveSealer } from '../net.mjs';

const hexKey = (n) => n.toString(16).padStart(2, '0').repeat(32);
/** two ends of a channel; `seen` keeps every wire frame, `tap` may change one in flight */
function pair({ tap = (t) => t } = {}) {
  const seen = []; let ha = null, hb = null;
  const a = { send: (t) => { seen.push(t); const u = tap(t); if (u !== null) queueMicrotask(() => hb && hb(u)); }, onMessage: (f) => { ha = f; }, close() {} };
  const b = { send: (t) => { seen.push(t); const u = tap(t); if (u !== null) queueMicrotask(() => ha && ha(u)); }, onMessage: (f) => { hb = f; }, close() {} };
  return { a, b, seen, inject: (toB, text) => (toB ? hb : ha)(text) };
}
const listen = (live) => { const got = []; live.onMessage((n) => got.push(n)); return got; };
const settle = () => new Promise((r) => setTimeout(r, 40));
const sealerFor = async (n) => liveSealer(await importKey(hexKey(n)));

test('a sealed note arrives intact and no wire frame holds its words', async () => {
  const p = pair(), s = await sealerFor(1);
  const A = bothWays(p.a, { sealer: s }), B = bothWays(p.b, { sealer: s }), got = listen(B.live);
  A.live.send({ doc: 'quarterly-budget', cursor: 7 });
  await settle();
  assert.deepEqual(got, [{ doc: 'quarterly-budget', cursor: 7 }]);
  assert.equal(p.seen.length, 1);
  for (const frame of p.seen) { assert.ok(!frame.includes('quarterly-budget'), 'the frame holds the plain words'); assert.ok(!frame.includes('cursor'), 'the frame holds a field name'); }
});
test('a frame changed in flight is not delivered', async () => {
  const s = await sealerFor(2);
  const p = pair({ tap: (t) => { const m = JSON.parse(t); m.s = (m.s[10] === 'A' ? 'B' : 'A').padStart(1) + m.s.slice(1, 10) + (m.s[10] === 'A' ? 'B' : 'A') + m.s.slice(11); return JSON.stringify(m); } });
  const A = bothWays(p.a, { sealer: s }), B = bothWays(p.b, { sealer: s }), got = listen(B.live);
  A.live.send({ x: 1 }); await settle();
  assert.deepEqual(got, []);
});
test('a note sealed under another key is not delivered', async () => {
  const p = pair();
  const A = bothWays(p.a, { sealer: await sealerFor(3) }), B = bothWays(p.b, { sealer: await sealerFor(4) }), got = listen(B.live);
  A.live.send({ x: 1 }); await settle();
  assert.deepEqual(got, []);
});
test('a plain live note is refused by an end that has a sealer (no downgrade)', async () => {
  const p = pair(), s = await sealerFor(5);
  const B = bothWays(p.b, { sealer: s }), got = listen(B.live);
  p.inject(true, JSON.stringify({ t: 'live', who: 'a stranger' })); await settle();
  assert.deepEqual(got, []);
});
test('control: with no sealer a note travels as before (this is the state of the tree today, and the reason the sealer is passed in)', async () => {
  const p = pair();
  const A = bothWays(p.a), B = bothWays(p.b), got = listen(B.live);
  A.live.send({ y: 2 }); await settle();
  assert.deepEqual(got, [{ y: 2 }]);
  assert.ok(p.seen[0].includes('"y"'), 'unsealed: the field is on the wire');
});
test('a note over the plain limit is still refused when sent, sealed or not', async () => {
  const s = await sealerFor(6), p = pair();
  const A = bothWays(p.a, { sealer: s });
  assert.throws(() => A.live.send({ big: 'x'.repeat(LIVE_MAX) }), /too long/);
});
test('liveSealer round trips bytes and refuses a different key and an empty input', async () => {
  const s1 = await sealerFor(7), s2 = await sealerFor(8), bytes = new TextEncoder().encode('hello');
  assert.deepEqual([...await s1.open(await s1.seal(bytes))], [...bytes]);
  assert.equal(await s2.open(await s1.seal(bytes)), null);
  assert.equal(await s1.open(new Uint8Array(0)), null);
});
test('liveSealer given a function asks it at each note, so a key change is followed', async () => {
  let n = 9; const s = liveSealer(async () => importKey(hexKey(n))), bytes = new TextEncoder().encode('x');
  const first = await s.seal(bytes);
  assert.deepEqual([...await s.open(first)], [...bytes]);
  n = 10;
  assert.equal(await s.open(first), null, 'after the key moved, a note sealed under the old one does not open');
});
// Found by the falsification run (2026-12-21): the size limit counts UTF-16 characters, sealing works on UTF-8 bytes, so a note of 4-byte characters at the limit was accepted by the sender and silently dropped by the receiver.
for (const [label, body] of [['ascii', 'y'.repeat(2000)], ['4-byte characters', '😀'.repeat(1000)], ['control characters', '\u0001'.repeat(300)]]) {
  test(`a sealed note near the limit (${label}) is either refused when sent or delivered, never accepted and lost`, async () => {
    const p = pair(), s = await sealerFor(11);
    const A = bothWays(p.a, { sealer: s }), B = bothWays(p.b, { sealer: s }), got = listen(B.live);
    let refused = false; try { A.live.send({ x: body }); } catch (e) { refused = /too long/.test(e.message); }
    await settle();
    assert.ok(refused || got.length === 1, `accepted by the sender but ${got.length} delivered`);
  });
}
