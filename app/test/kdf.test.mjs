// The shared HKDF/HMAC helper against published vectors, so nothing that moves onto it is checked only against itself. Vectors: RFC 5869 appendix A.1, RFC 4231 section 4.2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hkdf, hmac, concat } from '../keys/kdf.mjs';
const unhex = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));   // regex-ok: a hex string, not language
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');

test('HKDF-SHA-256 gives the RFC 5869 A.1 output', async () => {
  const okm = await hkdf(new Uint8Array(22).fill(0x0b), unhex('000102030405060708090a0b0c'), unhex('f0f1f2f3f4f5f6f7f8f9'), 42 * 8);
  assert.equal(hex(okm), '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865');
});
test('HMAC-SHA-256 gives the RFC 4231 case 1 tag', async () => {
  assert.equal(hex(await hmac(new Uint8Array(20).fill(0x0b), new TextEncoder().encode('Hi There'))), 'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7');
});
test('concat joins in order and copes with empty parts', () => {
  assert.deepEqual([...concat(Uint8Array.of(1, 2), new Uint8Array(0), Uint8Array.of(3))], [1, 2, 3]);
  assert.equal(concat().length, 0);
});
