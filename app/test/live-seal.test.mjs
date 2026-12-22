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
const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));   // long enough for a short handshake as well as a note
const sealerFor = async (n) => liveSealer(await importKey(hexKey(n)));

test('a sealed note arrives intact and no wire frame holds its words', async () => {
  const p = pair(), s = await sealerFor(1);
  const A = bothWays(p.a, { sealer: s }), B = bothWays(p.b, { sealer: s }), got = listen(B.live);
  A.live.send({ doc: 'quarterly-budget', cursor: 7 });
  await settle();
  assert.deepEqual(got, [{ doc: 'quarterly-budget', cursor: 7 }]);
  assert.ok(p.seen.length >= 1 && p.seen.length <= 6, `${p.seen.length} frames: a short handshake and the note, no more`);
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

// ---- replay: each note is bound to ONE session (a nonce each end chose) and ONE direction, and numbered inside it. Written first; red before the handshake exists.
const slowSealer = (inner) => ({ seal: async (b) => { await new Promise((r) => setTimeout(r, Math.random() * 15)); return inner.seal(b); }, open: async (b) => { await new Promise((r) => setTimeout(r, Math.random() * 15)); return inner.open(b); } });
/** the last frame that carries a note (not a hello): found by opening each with the same sealer, as the other end would */
const lastNote = async (seen, sealer) => { let found = null; for (const t of seen) { try { const m = JSON.parse(t); if (m.t !== 'live' || !m.s) continue; const raw = Uint8Array.from(atob(m.s), (c) => c.charCodeAt(0)); const body = JSON.parse(new TextDecoder().decode(await sealer.open(raw))); if (body && body.d) found = t; } catch { /* not a note */ } } return found; };
const noteFrames = (seen) => seen.filter((t) => { try { return JSON.parse(t).t === 'live'; } catch { return false; } });

test('REPLAY: a recorded frame injected again in the same session is delivered once, not again', async () => {
  const p = pair(), s = await sealerFor(20);
  const A = bothWays(p.a, { sealer: s }), B = bothWays(p.b, { sealer: s }), got = listen(B.live);
  A.live.send({ v: 1 }); await settle(80);
  assert.equal(got.length, 1);
  const last = await lastNote(p.seen, s);
  assert.ok(last, 'a note frame was found on the wire');
  p.inject(true, last); p.inject(true, last); await settle(80);
  assert.equal(got.length, 1, `delivered ${got.length} times`);
});
test('REPLAY: a frame recorded in one session is refused in the next session of the same two devices under the same key', async () => {
  const s = await sealerFor(21);
  const p1 = pair(); const A1 = bothWays(p1.a, { sealer: s }), B1 = bothWays(p1.b, { sealer: s }), got1 = listen(B1.live);
  A1.live.send({ v: 'first' }); await settle(80); assert.equal(got1.length, 1);
  const recorded = await lastNote(p1.seen, s); assert.ok(recorded);
  const p2 = pair(); const A2 = bothWays(p2.a, { sealer: s }), B2 = bothWays(p2.b, { sealer: s }), got2 = listen(B2.live);
  await settle(80); p2.inject(true, recorded); await settle(80);
  assert.deepEqual(got2, [], 'an old session\'s note was delivered in a new one');
  A2.live.send({ v: 'second' }); await settle(80); assert.deepEqual(got2, [{ v: 'second' }], 'and the new session still works');
});
test('REPLAY: a frame sent A to B is not accepted when reflected back to A', async () => {
  const p = pair(), s = await sealerFor(22);
  const A = bothWays(p.a, { sealer: s }), B = bothWays(p.b, { sealer: s }), gotA = listen(A.live); listen(B.live);
  A.live.send({ v: 1 }); await settle(80);
  const note = await lastNote(p.seen, s); assert.ok(note); p.inject(false, note); await settle(80);
  assert.deepEqual(gotA, [], 'a note A sent came back to A as if B had sent it');
});
test('ORDER: twenty notes through a sealer with random delays all arrive, in order, exactly once (the first eight before the ends have met, the rest after)', async () => {
  const p = pair(), s = slowSealer(await sealerFor(23));
  const A = bothWays(p.a, { sealer: s }), B = bothWays(p.b, { sealer: s }), got = listen(B.live);
  for (let i = 0; i < 8; i++) A.live.send({ i });
  await settle(400);
  for (let i = 8; i < 20; i++) A.live.send({ i });
  await settle(900);
  assert.deepEqual(got.map((n) => n.i), Array.from({ length: 20 }, (_, i) => i));
});
test('HOLDING CAP: more than eight notes sent before the other end has said hello lose the surplus (a live note may be lost), and what is kept is the first eight, in order', async () => {
  const p = pair(), s = await sealerFor(25);
  const A = bothWays(p.a, { sealer: s }); // B is not made yet: nobody to say hello
  for (let i = 0; i < 12; i++) A.live.send({ i });
  const B = bothWays(p.b, { sealer: s }), got = listen(B.live);
  await settle(300);
  assert.deepEqual(got.map((n) => n.i), [0, 1, 2, 3, 4, 5, 6, 7]);
});
test('HANDSHAKE: a note sent the instant the link is made is delivered once the two ends have met, and a forged plain hello changes nothing', async () => {
  const p = pair(), s = await sealerFor(24);
  const A = bothWays(p.a, { sealer: s }), B = bothWays(p.b, { sealer: s }), got = listen(B.live);
  A.live.send({ v: 'early' });
  p.inject(true, JSON.stringify({ t: 'live', h: 'AAAAAAAAAAAAAAAAAAAAAA' })); p.inject(false, JSON.stringify({ t: 'live', h: 'AAAAAAAAAAAAAAAAAAAAAA' }));
  await settle(120);
  assert.deepEqual(got, [{ v: 'early' }]);
  A.live.send({ v: 'later' }); await settle(80); assert.deepEqual(got.map((n) => n.v), ['early', 'later']);
});
