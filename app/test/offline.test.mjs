// offline: passing sealed content by flashing codes and by sound, with no network. The sound path here is SIMULATED (arithmetic noise, echoes, another sample
// rate); nothing was played through a speaker. The pages themselves are driven by offline-browser.proof.mjs, by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { encoder, decoder } from '../offline/fountain.mjs';
import { rsEncode, rsDecode } from '../offline/rs.mjs';
import * as B45 from '../offline/base45.mjs';
import { pack, unpack, newKey, shortCode, sample } from '../offline/pack.mjs';
import { MODES, modulate, demodulator, frameSeconds } from '../offline/modem.mjs';

let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
const random = (n) => Uint8Array.from({ length: n }, () => rnd() * 256);
const read = (p) => fs.readFileSync(new URL(p, import.meta.url));

test('any K-and-a-few frames rebuild the payload, whatever is lost or repeated; damaged and foreign frames are refused', () => {
  const data = random(30_000), enc = encoder(data, { block: 500 }), dec = decoder();
  let i = 0, used = 0;
  for (; !dec.done && i < 1000; i++) {
    if (rnd() < 0.4) continue;
    const f = enc.frame(i), bad = f.slice(); bad[30] ^= 1;
    assert.equal(dec.add(bad), false); assert.equal(dec.add(f.subarray(0, 100)), false);
    assert.equal(dec.add(f), true); dec.add(f); used++;
  }
  assert.deepEqual(dec.result(), data);
  assert.ok(used <= enc.K + 12, `${used} frames for ${enc.K} blocks`);
  const other = encoder(random(2000), { block: 500 }), d2 = decoder(); d2.add(enc.frame(0));
  assert.equal(d2.add(other.frame(0)), false);
});

test('what is carried is sealed: the wrong key, or one altered byte, opens nothing', async () => {
  const key = newKey(), bytes = sample(), sealed = await pack(key, { name: 'n', bytes });
  assert.ok(!Buffer.from(sealed).includes(Buffer.from(bytes.subarray(0, 32))));
  assert.deepEqual((await unpack(key, sealed)).bytes, bytes);
  assert.equal(await unpack(newKey(), sealed), null);
  for (const at of [5, sealed.length >> 1, sealed.length - 1]) { const bad = sealed.slice(); bad[at] ^= 1; assert.equal(await unpack(key, bad), null); }
  assert.equal(await unpack(key, sealed.subarray(0, sealed.length - 1)), null);
  assert.match(shortCode(bytes), /^([0-9a-f]{4} ){3}[0-9a-f]{4}$/);
});

test('base45 round-trips every length, and Reed-Solomon puts right up to half its parity', () => {
  for (let n = 0; n < 70; n++) { const b = random(n); assert.deepEqual(B45.decode(B45.encode(b)), b); }
  assert.equal(B45.encode(new TextEncoder().encode('AB')), 'BB8');   // the RFC's own example
  for (let trial = 0; trial < 300; trial++) {
    const data = random(1 + Math.floor(rnd() * 150)), code = rsEncode(data, 32), bad = code.slice(), at = new Set();
    while (at.size < trial % 17) at.add(Math.floor(rnd() * code.length));
    for (const p of at) bad[p] ^= 1 + Math.floor(rnd() * 255);
    assert.deepEqual(rsDecode(bad, 32), data);
  }
  assert.equal(rsDecode(random(148), 32), null);
});

function air(x, from, to, { gain = 1, noise = 0, echo = [], ppm = 0 } = {}) {
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) { let v = x[i]; for (const [d, a] of echo) { const j = i - Math.round(d * from); if (j >= 0) v += a * x[j]; } y[i] = v * gain; }
  const r = (from / to) * (1 + ppm * 1e-6), z = new Float32Array(Math.floor((x.length - 1) / r));
  for (let i = 0; i < z.length; i++) { const p = i * r, k = Math.floor(p), f = p - k; z[i] = y[k] * (1 - f) + y[k + 1] * f + noise * gauss(); }
  return z;
}
for (const [mode, label, to, how] of [
  [MODES.audible, 'noise and mild echo, clocks 80 ppm apart', 48000, { gain: 0.3, noise: 0.005, echo: [[0.0017, 0.4], [0.0041, 0.3], [0.011, 0.15]], ppm: 80 }],
  [MODES.audible, 'heard at 44.1 kHz', 44100, { noise: 0.005 }],
  [MODES.ultra, 'quiet and noisy', 48000, { gain: 0.1, noise: 0.01, echo: [[0.003, 0.3]] }],
]) {
  test(`${mode.name} sound, simulated (${label}): the bytes arrive`, (t) => {
    const data = random(500), enc = encoder(data, { block: mode.block }), dec = decoder(), dem = demodulator(mode, to);
    let i = 0;
    for (; i < enc.K * 3 && !dec.done; i++) {
      const x = air(modulate(enc.frame(i), mode, 48000), 48000, to, how);
      for (let p = 0; p < x.length; p += 4096) for (const f of dem.push(x.subarray(p, p + 4096))) dec.add(f);
    }
    assert.ok(dec.done); assert.deepEqual(dec.result(), data);
    t.diagnostic(`simulated: ${(500 / (i * frameSeconds(mode))).toFixed(1)} bytes a second, ${i} frames for ${enc.K}`);
  });
}

test('noise alone is not heard as anything', () => {
  const dem = demodulator(MODES.audible, 48000);
  for (let k = 0; k < 40; k++) assert.deepEqual(dem.push(Float32Array.from({ length: 4096 }, () => 0.2 * gauss())), []);
});

test('the vendored reader is the one named, and the page is forbidden the network', () => {
  assert.equal(createHash('sha256').update(read('../vendor/jsqr/jsQR.js')).digest('hex'), 'bc40c8a15196236b2314db0856f72ca0b49980cd5413b8c852a7349f5fee0859');
  assert.match(read('../offline.html').toString(), /connect-src 'none'/);
});
