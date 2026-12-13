// Vault math, falsified without a network: any k of n open; fewer learn nothing (per byte, every value stays
// possible); tampering past k is caught, at exactly k it fails downstream at authenticated decryption instead;
// k = 1 is the identity, which is why everyday opens never change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { split, combine, VaultError } from '../vault.mjs';

const rnd = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const combos = (xs, k) => { const out = []; const walk = (at, got) => { if (got.length === k) return out.push(got); for (let i = at; i < xs.length; i++) walk(i + 1, [...got, xs[i]]); }; walk(0, []); return out; };
const throwsCode = (f, code) => assert.throws(f, (e) => e instanceof VaultError && e.code === code, code);

test('1. any k of n open it, including every subset; k = 1 is the identity', () => {
  const secret = rnd(32);
  for (const [n, k] of [[1, 1], [3, 1], [3, 2], [5, 3], [5, 5]]) {
    const shares = split(secret, n, k);
    assert.equal(shares.length, n);
    for (const c of combos(shares, k)) assert.deepEqual(combine(c), secret, `n=${n} k=${k}`);
  }
  const one = split(secret, 3, 1);
  for (const s of one) assert.deepEqual(s.y, secret, 'k=1: the share IS the secret — everyday opens change nothing');
});

test('2. fewer than k learn nothing: with k-1 shares every value of every byte stays possible', () => {
  const secret = rnd(16), k = 3, [a, b] = split(secret, 5, k);
  for (const byte of [0, 7, 15]) {
    const seen = new Set();
    for (let v = 0; v < 256; v++) {
      const c = new Uint8Array(16); c.set(b.y); c[byte] = v;
      seen.add(combine([a, b, { v: 1, k, x: 9, y: c }])[byte]);
    }
    assert.equal(seen.size, 256, `byte ${byte}: all 256 values still possible — the shares said nothing`);
  }
  throwsCode(() => combine([a]), 'NEED_MORE');
  throwsCode(() => combine([]), 'NEED_SHARES');
});

test('3. more than k that disagree are caught; at exactly k a forgery fails downstream, not here', () => {
  const secret = rnd(32), shares = split(secret, 4, 2);
  assert.deepEqual(combine(shares), secret, 'control: all four agree');
  const bad = shares.map((s) => ({ ...s, y: Uint8Array.from(s.y) })); bad[2].y[0] ^= 1;
  throwsCode(() => combine(bad), 'TAMPERED');
  const alone = shares.slice(0, 2).map((s) => ({ ...s, y: Uint8Array.from(s.y) })); alone[0].y[0] ^= 1;
  assert.notDeepEqual(combine(alone), secret, 'exactly k cannot check itself: the wrong key comes out and authenticated decryption refuses it');
});

test('4. deterministic with injected randomness; bad parameters fail before any math', () => {
  const fixed = (b) => { b.fill(7); return b; };
  assert.deepEqual(split(new Uint8Array([1, 2, 3]), 3, 2, fixed), split(new Uint8Array([1, 2, 3]), 3, 2, fixed));
  assert.notDeepEqual(split(new Uint8Array([1, 2, 3]), 3, 2, fixed), split(new Uint8Array([1, 2, 3]), 3, 2, rnd));
  for (const bad of [[new Uint8Array(0), 3, 2], [new Uint8Array([1]), 0, 1], [new Uint8Array([1]), 3, 4], [new Uint8Array([1]), 256, 2], [new Uint8Array([1]), 2, 0]]) throwsCode(() => split(...bad), 'BAD_SPLIT');
  throwsCode(() => combine([{ v: 1, k: 2, x: 1, y: new Uint8Array([1]) }, { v: 1, k: 2, x: 1, y: new Uint8Array([2]) }]), 'BAD_SHARE');
  throwsCode(() => combine([{ v: 1, k: 2, x: 1, y: new Uint8Array([1]) }, { v: 1, k: 3, x: 2, y: new Uint8Array([1]) }]), 'BAD_SHARE');
});
