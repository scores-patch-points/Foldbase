// The difference that makes a difference, on the shapes a route produces. Exploratory: invented series, seeded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dmdWindow, dmdValue, depthsFor, beatsShuffleNull, derivedEqual, p95, mulberry32 } from '../commons-dmd.mjs';

const R = mulberry32(7);
const bern = (n, p) => Array.from({ length: n }, () => (R() < p ? 1 : 0));
const majority = (o) => (o.reduce((s, x) => s + x, 0) / o.length >= 0.5 ? 'answers' : 'silent');

test('1. the ladder stops at half the material, and fewer than eight observations leave nothing to test', () => {
  assert.deepEqual(depthsFor(7), []); assert.deepEqual(depthsFor(8), [4]); assert.deepEqual(depthsFor(16), [4, 8]); assert.deepEqual(depthsFor(100), [4, 8, 16, 32]);
});

test('2. a steady route has a window; the answer carries its frame', () => {
  const w = dmdWindow(bern(128, 0.9), majority, { candidates: depthsFor(128), stable: true, frame: { route: 'r', conclusion: 'answers' } });
  assert.ok(w.window >= 4 && w.window <= 64); assert.equal(w.frame.conclusion, 'answers');
});

test('3. a route that went dark after a long good run has NO window: a change of regime is a typed gap, never the widest depth', () => {
  const obs = [...bern(96, 0.95), ...bern(32, 0.02)];
  const w = dmdWindow(obs, majority, { candidates: depthsFor(obs.length), stable: true });
  assert.equal(w.window, null); assert.equal(w.gap, 'reach_exceeds_candidates');
});

test('4. `stable` refuses a window that agreed by luck and then disagreed deeper', () => {
  const obs = [...Array(22).fill(1), ...Array(6).fill(0), ...Array(4).fill(1)];   // whole: 1; last 4: 1; last 10: 0; last 16: 1
  const loose = dmdWindow(obs, majority, { candidates: [4, 10, 16] }), strict = dmdWindow(obs, majority, { candidates: [4, 10, 16], stable: true });
  assert.equal(loose.window, 4); assert.equal(strict.window, 16);
});

test('5. a continuous conclusion: exact equality never agrees, a tolerance derived from the material does', () => {
  const ln = () => Math.exp(Math.log(200) + 0.6 * Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R()));
  const rtt = Array.from({ length: 256 }, ln);
  assert.equal(dmdWindow(rtt, p95, { candidates: depthsFor(256) }).window, null);
  const v = dmdValue(rtt, p95, { frame: { conclusion: 'timeout' } });
  assert.ok(v.window && v.window <= 128); assert.ok(Math.abs(v.value - v.whole) <= v.tolerance + 1e-9);
  assert.ok(derivedEqual(rtt, p95).tolerance > 0);
});

test('6. too little material is a typed gap, not a guess', () => {
  assert.equal(dmdValue([1, 2, 3], p95).gap, 'insufficient_history');
});

test('7. a conclusion owes a null: alternation beats every shuffle, a random sequence almost never does', () => {
  const alt = Array.from({ length: 32 }, (_, i) => i % 2), tr = (xs) => { let n = 0; for (let i = 1; i < xs.length; i++) if (xs[i] !== xs[i - 1]) n++; return n; };
  assert.equal(beatsShuffleNull(alt, tr).beats, true);
  let hits = 0; for (let k = 0; k < 40; k++) if (beatsShuffleNull(bern(32, 0.5), tr, { seed: 1000 + k }).beats) hits++;
  assert.ok(hits <= 3, `chance sequences beat the null ${hits} of 40 times`);
});

test('8. the same material and the same seed give the same verdict', () => {
  const o = bern(64, 0.8); const a = dmdWindow(o, majority, { candidates: depthsFor(64), stable: true }), b = dmdWindow(o, majority, { candidates: depthsFor(64), stable: true });
  assert.deepEqual(a, b);
  assert.deepEqual(beatsShuffleNull(o, (x) => x.length), beatsShuffleNull(o, (x) => x.length));
});

// the port must give the same window as the original wherever the original is checked out beside this repository
const here = path.dirname(fileURLToPath(import.meta.url));
const home = process.env.ZENODOTUS_HOME || path.join(here, '..', '..', '..', 'Zenodotus');
const orig = path.join(home, 'native', 'kernel', 'activation.js');
test('9. the port agrees with Zenodotus kernel/activation.js dmdWindow (skipped if it is not checked out)', { skip: !fs.existsSync(orig) && 'Zenodotus is not beside this repository' }, async () => {
  const { dmdWindow: theirs } = await import(pathToFileURL(orig).href);
  for (let k = 0; k < 20; k++) {
    const o = bern(64, 0.3 + 0.03 * k), c = [4, 8, 16, 32];
    assert.equal(dmdWindow(o, majority, { candidates: c }).window, theirs(o, majority, { candidates: c }).window);
  }
});
