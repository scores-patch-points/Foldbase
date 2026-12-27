// The moving code for a phone when there is no relay and no network: a real Foldbase goes through the frames, with some lost and out of order, and a
// second device opens it. Size is checked on both sides of the cap. No camera and no screen: frames are handed over as bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import { openFileLink } from '../space-file.mjs';
import * as V from '../video-link.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [];
const open = async (extra = {}) => { const s = await openSpace({ holdEverything: true, name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
test.after(() => { for (const s of opened) s.close(); });
const PW = 'seven quiet herons';
const noise = (n, seed = 1) => { const out = new Uint8Array(n); let x = seed; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) % 2147483648; out[i] = x >> 16; } return out; };
const putFile = (s, name, bytes) => { const h = sha(bytes); s.blobs.put(h, bytes, 'application/octet-stream'); s.append('file+', { ws: 'w1', hash: h, name, size: bytes.length, type: 'application/octet-stream', at: 'now' }); return h; };
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);

/** frames to the other side: every `lose`th is lost and each run of seven arrives backwards */
function carry(v, lose = 3) {
  const got = V.collector(v.key); let i = 0, seen = 0, p;
  while (!got.done && i < v.K * 6 + 200) {
    for (let j = 6; j >= 0; j--) { const n = i + j; if (lose && n % lose === 0) continue; p = got.add(v.frame(n)); seen++; }
    i += 7;
  }
  return { got, seen, p };
}

test('with no network at all the frames carry the Foldbase to a new device, lost and out of order', async (t) => {
  const real = globalThis.fetch; globalThis.fetch = async () => { throw new TypeError('no network'); }; t.after(() => { globalThis.fetch = real; });
  const A = await open(); A.append('ws+', { id: 'a', name: 'from the computer' }); const h = putFile(A, 'photo.bin', noise(40_000)); await A.settle();
  await assert.rejects(V.makeVideo(A, { base: 'https://foldbase.org/' }), (e) => e.code === 'NO_PASSWORD');
  const v = await V.makeVideo(A, { password: PW, base: 'https://foldbase.org/' });
  assert.equal(V.readVideoLink(v.url), v.key); assert.deepEqual(v.leftOut, []);
  assert.ok(!Buffer.from(v.frame(0)).includes('from the computer'), 'sealed');
  const { got, seen } = carry(v); assert.ok(got.done, `rebuilt from ${seen} frames of ${v.K} blocks`);
  const file = await got.file(), B2 = await open({ join: await openFileLink(file, PW), file });
  await assert.rejects(openFileLink(file, v.key), undefined, 'the code on the screen does not open what the screen carried');
  assert.ok(names(B2).includes('from the computer')); assert.equal(B2.blobs.get(h).bytes.length, 40_000);
  const wrong = V.collector('0'.repeat(64)); for (let i = 0; i < v.K; i++) wrong.add(v.frame(i));
  await assert.rejects(wrong.file(), /not sealed with this code/);
});

test('either side of the size cap: it all goes, or files are left out and named, or nothing is sent and it says so', async () => {
  const A = await open(); A.append('ws+', { id: 'a', name: 'kept' }); putFile(A, 'big.bin', noise(200_000, 7)); await A.settle();
  const all = await V.makeVideo(A, { password: PW, base: 'https://foldbase.org/' });
  const fits = await V.makeVideo(A, { password: PW, base: 'https://foldbase.org/', max: all.bytes + 200 });
  assert.deepEqual(fits.leftOut, []);
  const less = await V.makeVideo(A, { password: PW, base: 'https://foldbase.org/', max: all.bytes - 1000 });
  assert.deepEqual(less.leftOut, ['big.bin']); assert.ok(less.bytes < all.bytes - 150_000);
  await assert.rejects(V.makeVideo(A, { password: PW, base: 'https://foldbase.org/', max: 100 }), (e) => e.code === 'TOO_BIG' && /Nothing was sent/.test(e.message));
});

test('the still code comes first, is held, and comes back for a camera that missed it', () => {
  assert.ok(V.stillAt(0) && V.stillAt(V.HOLD_MS - 1)); assert.ok(!V.stillAt(V.HOLD_MS));
  assert.ok(V.stillAt(V.HOLD_MS + V.CYCLE_MS - 1)); assert.ok(!V.stillAt(V.HOLD_MS + V.CYCLE_MS));
  assert.equal(V.readVideoLink('https://foldbase.org/#p=abc'), null);
});
