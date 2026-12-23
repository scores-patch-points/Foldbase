// F4 of PQ-FOLD-2026-12-22.md: the device root split k of n across the account's own devices. Written BEFORE the wrapper (red first). EXPLORATORY: one machine, generated secrets. The information-theoretic claim
// is checked here by EXHAUSTION over one byte with a field multiply written separately in this file (not the module's), so it does not lean on the module being right about itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitRoot, openRoot, encodeShare, decodeShare, RootSplitError } from '../keys/seg-figure/root-split.mjs';
import { split } from '../hyphae/vault.mjs';

const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const combos = (xs, k) => { const out = []; const walk = (at, got) => { if (got.length === k) return out.push(got); for (let i = at; i < xs.length; i++) walk(i + 1, [...got, xs[i]]); }; walk(0, []); return out; };
const code = (c) => (e) => e.code === c;
// GF(2^8) with the AES polynomial, written here on its own (Russian peasant); the module has its own
const mul = (a, b) => { let p = 0; for (let i = 0; i < 8; i++) { if (b & 1) p ^= a; const hi = a & 0x80; a = (a << 1) & 0xff; if (hi) a ^= 0x1b; b >>= 1; } return p; };
const inv = (a) => { for (let b = 1; b < 256; b++) if (mul(a, b) === 1) return b; throw new Error('zero'); };

test('F4a: any k of n shares give the root back, for every subset, and the check value matches', async () => {
  const root = rnd(32), { shares, check } = await splitRoot(root, 5, 3);
  assert.equal(shares.length, 5);
  for (const c of combos(shares, 3)) assert.ok(eq(await openRoot(c, check), root));
  assert.ok(eq(await openRoot(shares, check), root), 'and all five');
});
test('F4b: fewer than k shares are refused by name and the error carries no share bytes', async () => {
  const root = rnd(32), { shares, check } = await splitRoot(root, 5, 3);
  for (const few of [[shares[0]], shares.slice(0, 2)]) await assert.rejects(openRoot(few, check), (e) => e.code === 'NEED_MORE' && !e.message.includes(Buffer.from(few[0]).toString('hex')));
});
test('F4c: below k nothing is learned: for one byte, EVERY candidate secret is consistent with k-1 shares in exactly one way (exhaustive, independent field multiply)', () => {
  const secret = 0x5a, k = 3, [s1, s2] = split(Uint8Array.of(secret), 5, k);   // two shares of a three-share-threshold splitting
  const x1 = s1.x, y1 = s1.y[0], x2 = s2.x, y2 = s2.y[0];
  const counts = new Array(256).fill(0);
  for (let cand = 0; cand < 256; cand++) for (let c1 = 0; c1 < 256; c1++) {
    // y1 = cand ^ c1*x1 ^ c2*x1^2  =>  c2 is forced; then share 2 either agrees or does not
    const c2 = mul(y1 ^ cand ^ mul(c1, x1), inv(mul(x1, x1)));
    if ((cand ^ mul(c1, x2) ^ mul(c2, mul(x2, x2))) === y2) counts[cand]++;
  }
  assert.ok(counts.every((n) => n === 1), `some candidate has ${[...new Set(counts)]} consistent polynomials, not exactly 1`);
});
test('F4d: a tampered share at exactly k is caught by the check value, not returned as a wrong root', async () => {
  const root = rnd(32), { shares, check } = await splitRoot(root, 5, 3);
  const bent = shares.slice(0, 3).map((s) => Uint8Array.from(s)); bent[1][bent[1].length - 1] ^= 1;
  await assert.rejects(openRoot(bent, check), code('WRONG_CHECK'));
});
test('F4e: shares of two different splittings do not combine into a root', async () => {
  const a = await splitRoot(rnd(32), 5, 3), b = await splitRoot(rnd(32), 5, 3);
  await assert.rejects(openRoot([a.shares[0], a.shares[1], b.shares[2]], a.check), code('WRONG_CHECK'));
});
test('F4f: splitting the same root twice gives different shares (fresh blinding), and both open', async () => {
  const root = rnd(32), a = await splitRoot(root, 4, 2), b = await splitRoot(root, 4, 2);
  assert.ok(!eq(a.shares[0], b.shares[0])); assert.ok(eq(await openRoot(a.shares.slice(0, 2), a.check), root)); assert.ok(eq(await openRoot(b.shares.slice(2), b.check), root));
});
test('F4g: it refuses k = 1 (that puts the root on every device), a short root, and n below k, by name', async () => {
  await assert.rejects(splitRoot(rnd(32), 3, 1), code('NOT_A_SPLIT'));
  await assert.rejects(splitRoot(rnd(16), 3, 2), code('SHORT_ROOT'));
  await assert.rejects(splitRoot(rnd(32), 2, 3), code('BAD_SPLIT'));
  await assert.rejects(splitRoot(rnd(32), 300, 2), code('BAD_SPLIT'));
});
test('F4h: no caller can pass a weak random source: a fourth argument is ignored, and a single share is not the root', async () => {
  const root = rnd(32), { shares } = await splitRoot(root, 3, 2, () => new Uint8Array(32));
  for (const s of shares) { const { y } = decodeShare(s); assert.ok(!eq(y, root), 'with zero blinding every share would BE the root'); }
});
test('F4i: a share encodes to bytes and back, and a wrong version or a wrong length is refused', async () => {
  const { shares } = await splitRoot(rnd(32), 3, 2);
  for (const s of shares) assert.ok(eq(encodeShare(decodeShare(s)), s));
  const wrongVersion = Uint8Array.from(shares[0]); wrongVersion[0] = 9;
  assert.throws(() => decodeShare(wrongVersion), code('BAD_SHARE')); assert.throws(() => decodeShare(shares[0].slice(0, 3)), code('BAD_SHARE')); assert.throws(() => decodeShare('not bytes'), code('BAD_SHARE'));
});

// ---- the default k and n (owner delegated the choice, 2026-12-22): the largest k that still survives losing the rest, never fewer than two shares needed, never fewer than three shares made.
import { recommendedSplit } from '../keys/seg-figure/root-split.mjs';
test('F4j: the recommended split is 2 of 3, then 3 of 4, 3 of 5 and 3 of any more; fewer than three devices is refused by name', () => {
  assert.deepEqual([3, 4, 5, 6, 9].map((n) => recommendedSplit(n)), [{ n: 3, k: 2 }, { n: 4, k: 3 }, { n: 5, k: 3 }, { n: 6, k: 3 }, { n: 9, k: 3 }]);
  for (const bad of [0, 1, 2, 2.5, -3, 256, 'five', null]) assert.throws(() => recommendedSplit(bad), code('NEEDS_THREE'), String(bad));
  for (let n = 3; n <= 12; n++) { const { k } = recommendedSplit(n); assert.ok(k >= 2 && k < n, `k=${k} of ${n}: needs at least two, and survives losing at least one`); }
});
