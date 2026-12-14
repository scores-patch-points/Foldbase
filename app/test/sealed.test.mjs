// A stored file sealed under a key of its own: it opens only with that key, under that name, unaltered; and a destroyed key opens nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seal, open, pack, unpack, newKey, destroyedKey, isLive, VERSION } from '../keys/seg-figure/sealed.mjs';

const bytes = new TextEncoder().encode('the contract, in full');

test('the type and bytes survive being packed and unpacked', () => {
  const { type, bytes: back } = unpack(pack('application/pdf', bytes));
  assert.equal(type, 'application/pdf');
  assert.deepEqual(back, bytes);
  assert.deepEqual(unpack(pack('', new Uint8Array([1, 2]))).bytes, new Uint8Array([1, 2]));
});

test('a sealed file opens with its key and name, and what is stored does not contain the bytes', async () => {
  const key = newKey(), sealed = await seal(pack('text/plain', bytes), key, 'abc');
  assert.equal(sealed[0], VERSION);
  assert.equal(Buffer.from(sealed).includes(Buffer.from('the contract')), false, 'no plaintext in what is stored');
  assert.deepEqual(unpack(await open(sealed, key, 'abc')).bytes, bytes);
});

test('every file gets a key of its own, and sealing the same bytes twice differs', async () => {
  const a = newKey(), b = newKey();
  assert.notDeepEqual(a, b);
  assert.notDeepEqual(await seal(pack('', bytes), a, 'abc'), await seal(pack('', bytes), a, 'abc'), 'a fresh nonce each time');
});

const refused = [
  ['another key', async (s) => open(s, newKey(), 'abc')],
  ['another name (a sealed file moved under a different name)', async (s, k) => open(s, k, 'abd')],
  ['altered ciphertext', async (s, k) => { const x = s.slice(); x[x.length - 1] ^= 1; return open(x, k, 'abc'); }],
  ['a truncated file', async (s, k) => open(s.subarray(0, 20), k, 'abc')],
  ['an unknown version', async (s, k) => { const x = s.slice(); x[0] = 9; return open(x, k, 'abc'); }],
  ['a destroyed key', async (s) => open(s, destroyedKey, 'abc')],
  ['no key at all', async (s) => open(s, null, 'abc')],
];
for (const [name, attempt] of refused) {
  test(`refuses to open with ${name}`, async () => {
    const key = newKey();
    assert.equal(await attempt(await seal(pack('', bytes), key, 'abc'), key), null);
  });
}

test('only a 32-byte key counts as a key', () => {
  assert.equal(isLive(newKey()), true);
  assert.equal(isLive(destroyedKey), false);
  assert.equal(isLive(new Uint8Array(16)), false);
  assert.equal(isLive(null), false);
});
