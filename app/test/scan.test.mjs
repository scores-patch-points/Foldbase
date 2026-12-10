// The loop that reads a QR code with the camera, without a camera: a stand-in stream and a stand-in decoder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickDecoder, canScan, startScan } from '../scan.mjs';

const fakeMedia = () => { const made = { stopped: 0, asked: [] }; return { made, getUserMedia: async (c) => { made.asked.push(c); return { getTracks: () => [{ stop: () => { made.stopped++; } }] }; } }; };
const fakeVideo = () => ({ srcObject: null, muted: false, setAttribute() {}, play: async () => {} });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('which decoder: the browser’s own first, then the library, and none says so', async () => {
  assert.equal(pickDecoder({}), null);
  assert.equal(pickDecoder({ BarcodeDetector: class { async detect() { return [{ rawValue: 'x' }]; } } }).kind, 'native');
  assert.equal(pickDecoder({ jsQR: () => null }).kind, 'jsqr');
  assert.equal(pickDecoder({ BarcodeDetector: class {}, jsQR: () => null }).kind, 'native', 'the browser’s own is the one with no code to load');
  assert.equal(canScan({ navigator: { mediaDevices: { getUserMedia() {} } } }), false, 'a camera and no decoder');
  assert.equal(canScan({ BarcodeDetector: class {}, navigator: {} }), false, 'a decoder and no camera');
  assert.equal(canScan({ BarcodeDetector: class {}, navigator: { mediaDevices: { getUserMedia() {} } } }), true);
  const d = pickDecoder({ BarcodeDetector: class { async detect() { return [{ rawValue: 'hello' }]; } } }); assert.equal(await d.read({}), 'hello');
  const none = pickDecoder({ BarcodeDetector: class { async detect() { return []; } } }); assert.equal(await none.read({}), null);
});

test('it reads until a code is taken, then lets the camera go, and does not read again', async () => {
  const media = fakeMedia(), video = fakeVideo(), seen = []; let n = 0;
  const decoder = { read: async () => ['', null, 'stray', 'stray', 'FBQ1.good'][Math.min(n++, 4)] };
  const s = await startScan(video, (t) => { seen.push(t); return t.startsWith('FBQ1.'); }, { decoder, media, everyMs: 1 });
  assert.deepEqual(media.made.asked[0].video.facingMode, { ideal: 'environment' }); assert.equal(media.made.asked[0].audio, false, 'no sound is asked for');
  await sleep(120);
  assert.deepEqual(seen, ['stray', 'FBQ1.good'], 'the same thing read twice in a row is told once');
  assert.equal(media.made.stopped, 1, 'the camera was let go when the code was taken'); assert.equal(video.srcObject, null);
  const reads = n; await sleep(40); assert.equal(n, reads, 'and nothing is read after');
  s.stop(); assert.equal(media.made.stopped, 1, 'stopping twice lets go once');
});

test('closing the sheet stops it; a frame that cannot be read does not; a refused camera says so', async () => {
  const media = fakeMedia(), video = fakeVideo(); let n = 0;
  const s = await startScan(video, () => false, { decoder: { read: async () => { if (n++ % 2) throw new Error('bad frame'); return null; } }, media, everyMs: 1 });
  await sleep(40); assert.ok(n > 3, 'it kept reading past the frame that failed'); s.stop(); const at = n; await sleep(30); assert.equal(n, at); assert.equal(media.made.stopped, 1);
  await assert.rejects(startScan(fakeVideo(), () => true, { decoder: { read: async () => null }, media: { getUserMedia: async () => { throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }); } } }), /Permission denied/);
  await assert.rejects(startScan(fakeVideo(), () => true, { decoder: null, media }), /cannot read a code/);
});
