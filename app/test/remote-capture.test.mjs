// Remote capture, falsified with mock platforms: no media devices, no Electron, just the choose-call-switch policy.
// What the real shims do (10 lines each, in the page/shell, not here): browser = getDisplayMedia→video→canvas→JPEG;
// desktop app = desktopCapturer.getSources→nativeImage.toJPEG.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserSource, electronSource, firstWorking, makeCapturer } from '../remote-capture.mjs';

const enc = (s) => new TextEncoder().encode(s);
const stops = () => { const n = { calls: 0 }; return { track: { stop() { n.calls++; } }, get n() { return n.calls; } }; };

test('1. browser source asks video-only, grabs, and always stops the stream — even on failure', async () => {
  let seenOpts = null; const st = stops();
  const src = browserSource({
    getDisplayMedia: async (o) => { seenOpts = o; return { getTracks: () => [st.track] }; },
    attachVideo: async () => ({ mock: 'video' }),
    grabFrame: async () => enc('jpeg-bytes'),
  });
  assert.deepEqual(await src(), enc('jpeg-bytes'));
  assert.deepEqual(seenOpts, { video: true, audio: false });
  assert.equal(st.n, 1, 'stream stopped after a good capture');
  const failing = browserSource({
    getDisplayMedia: async () => ({ getTracks: () => [st.track] }),
    attachVideo: async () => ({}),
    grabFrame: async () => new Uint8Array(0),
  });
  await assert.rejects(() => failing(), /no pixels/);
  assert.equal(st.n, 2, 'stream stopped after a failed capture too');
});

test('2. desktop-app source takes the first screen; no screens or no pixels throws', async () => {
  let grabbed = null;
  const src = electronSource({ getSources: async () => [{ id: 's1' }, { id: 's2' }], grabSource: async (s) => { grabbed = s.id; return enc('screen-jpeg'); } });
  assert.deepEqual(await src(), enc('screen-jpeg'));
  assert.equal(grabbed, 's1');
  await assert.rejects(() => electronSource({ getSources: async () => [], grabSource: async () => enc('x') })(), /no screens/);
  await assert.rejects(() => electronSource({ getSources: async () => [{ id: 's1' }], grabSource: async () => new Uint8Array(0) })(), /no pixels/);
});

test('3. firstWorking skips throwers, sync-throwers, and empties; none working is ok:false, never a throw', async () => {
  const good = async () => enc('g');
  assert.deepEqual((await firstWorking([async () => { throw new Error('denied'); }, async () => new Uint8Array(0), () => { throw new Error('sync'); }, good ])).index, 3);
  assert.deepEqual(await firstWorking([]), { ok: false, why: 'no-capture' });
  assert.deepEqual(await firstWorking([async () => { throw new Error('x'); }]), { ok: false, why: 'no-capture' });
});

test('4. sticky capturer stays put while it works, re-scans from the top when it dies, reports the switch', async () => {
  let aliveA = true;
  const A = async () => { if (!aliveA) throw new Error('dead'); return enc('a'); };
  const B = async () => enc('b');
  const switches = [];
  const cap = makeCapturer([A, B], { onSwitch: (f, t) => switches.push([f, t]) });
  assert.equal((await cap.capture()).bytes[0], enc('a')[0]); assert.equal(cap.index, 0);
  assert.equal((await cap.capture()).index, 0, 'stays on A while A works');
  aliveA = false;
  const sw = await cap.capture();
  assert.equal(sw.index, 1); assert.deepEqual(switches, [[0, 1]]);
  assert.equal((await cap.capture()).index, 1, 'stays on B (tries sticky first)');
  aliveA = true;
  assert.equal((await cap.capture()).index, 1, 'does not flap back to A on its own');
});
