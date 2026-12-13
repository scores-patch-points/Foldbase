// Screen share, falsified without a browser: versioned sealed frames go up, the newest comes back, damaged newest falls through, old versions prune.
// Capture is injected (bytes in), so no display or media APIs are needed here; the browser wires getDisplayMedia to putFrame, a test hands bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameName, parseFrameName, putFrame, latestFrame, pruneFrames } from '../screen-share.mjs';

const enc = (s) => new TextEncoder().encode(s);
const mockCarrier = () => {
  const m = new Map();
  return {
    store: m,
    putNew: async (n, b) => { if (m.has(n)) { const e = new Error('taken'); e.status = 409; throw e; } m.set(n, b); return { ok: true }; },
    get: async (n) => { const b = m.get(n); if (!b) { const e = new Error('gone'); e.status = 404; throw e; } return b; },
    list: async () => [...m.keys()],
    del: async (n) => { m.delete(n); return { ok: true }; },
  };
};

test('1. names round-trip; malformed names are null, not throws', () => {
  assert.equal(frameName('desk1', 7), 'screen/desk1/7');
  assert.deepEqual(parseFrameName('screen/desk1/7'), { deviceId: 'desk1', seq: 7 });
  assert.equal(frameName('', 1), null);
  assert.equal(frameName('d', -1), null);
  assert.equal(frameName('d', 1.5), null);
  assert.equal(parseFrameName('screen/desk1'), null);
  assert.equal(parseFrameName('blob/abc'), null);
  assert.equal(parseFrameName(null), null);
});

test('2. put then latest returns identical bytes; newest of several wins', async () => {
  const c = mockCarrier();
  const name = await putFrame(c, 'desk1', enc('frame-one'), 1);
  assert.equal(name, 'screen/desk1/1');
  await putFrame(c, 'desk1', enc('frame-two'), 2);
  const got = await latestFrame(c, 'desk1');
  assert.equal(got.seq, 2);
  assert.equal(new TextDecoder().decode(got.bytes), 'frame-two');
});

test('3. damaged newest falls through to the one before; empty device is null; dead carrier is null', async () => {
  const c = mockCarrier();
  await putFrame(c, 'desk1', enc('good-old'), 1);
  await putFrame(c, 'desk1', enc(''), 2).catch(() => null);
  c.store.set('screen/desk1/2', new Uint8Array(0));
  const got = await latestFrame(c, 'desk1');
  assert.equal(got.seq, 1, 'empty newest skipped, older returned');
  assert.equal(await latestFrame(c, 'nodesk'), null);
  assert.equal(await latestFrame({ list: async () => { throw new Error('down'); } }, 'desk1'), null);
  const falling = await latestFrame(c, 'desk1', { open: async (b) => { if (new TextDecoder().decode(b) === 'good-old') throw new Error('cannot open'); return b; } });
  assert.equal(falling, null, 'unopenable only version is null, not a throw');
});

test('4. prune keeps the newest K and removes older; put rejects bad inputs', async () => {
  const c = mockCarrier();
  for (let s = 1; s <= 5; s++) await putFrame(c, 'desk1', enc(`f${s}`), s);
  const removed = await pruneFrames(c, 'desk1', 2);
  assert.equal(removed, 3);
  const left = (await c.list()).sort();
  assert.deepEqual(left, ['screen/desk1/4', 'screen/desk1/5']);
  await assert.rejects(() => putFrame(c, 'desk1', new Uint8Array(0), 6), /bytes/);
  await assert.rejects(() => putFrame(c, '', enc('x'), 6), /device/);
});
