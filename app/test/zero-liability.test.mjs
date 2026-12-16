// Zero liability for pooled storage: a holder without the space keys cannot open, identify, or link what it holds.
// Falsifiers: sealed bytes from two spaces do not open without their keys; no owner string (pub, space name, file name) is in the bytes or the HMAC names;
// the two spaces' objects are indistinguishable in form (same envelope, same name shape, different values); sizes ARE visible (pinned, not a violation).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../keys/ins-figure/envelope.mjs';
import { sha256 } from '../vendor/pharos/core.mjs';

const te = new TextEncoder();
const hex = (u) => [...new Uint8Array(u)].map((b) => b.toString(16).padStart(2, '0')).join('');
const rand = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const has = (hay, needle) => { outer: for (let i = 0; i + needle.length <= hay.length; i++) { for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer; return true; } return false; };

// the blob name exactly as the engine makes it: HMAC keyed per-space, so two spaces name differently and neither reverses without its key
async function blobName(spaceKeyHex, hash) {
  const raw = sha256(te.encode(`eodb-blob-name/1|${spaceKeyHex}`));
  const k = await globalThis.crypto.subtle.importKey('raw', new Uint8Array(raw), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return 'blob/' + hex(new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', k, te.encode(`blob|${hash}`))));
}
async function sealFor(spaceKeyHex, hash, bytes, name) {
  const fileKeyHex = hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', te.encode(`${spaceKeyHex}|${hash}`)))).slice(0, 64);
  const key = await globalThis.crypto.subtle.importKey('raw', Uint8Array.from(fileKeyHex.match(/../g).map((x) => parseInt(x, 16))), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return E.seal(bytes, { key, tag: E.tagKeyOf(fileKeyHex), aad: 'eodb-file/1', name });
}

test('1. sealed bytes do not open without the key, and hold no owner string', async () => {
  const spaceA = hex(rand(32)), spaceB = hex(rand(32));
  const ownerA = 'alice-pub-9f2c', ownerB = 'bob-pub-71de', file = 'payroll-2026.csv';
  const bytesA = te.encode(`salary,row\n${ownerA},100\n`);
  const objA = await sealFor(spaceA, 'h1', bytesA, 'blob/0001');
  assert.equal(objA.length, bytesA.length + E.OVERHEAD, 'control: it is an envelope');
  const wrong = await globalThis.crypto.subtle.importKey('raw', rand(32), 'AES-GCM', false, ['decrypt']);
  assert.equal(await E.open(objA, { key: wrong, aad: 'eodb-file/1', name: 'blob/0001' }), null, 'a wrong key opens nothing');
  assert.equal(await E.open(objA, { ring: [], aad: 'eodb-file/1', name: 'blob/0001' }), null, 'no key at all opens nothing');
  for (const needle of [te.encode(ownerA), te.encode(ownerB), te.encode(file), te.encode(spaceA), te.encode(spaceB)]) {
    assert.equal(has(objA, needle), false, 'no owner, file, or key string in the sealed bytes');
  }
});

test('2. HMAC names from two spaces are unlinkable without the keys, and the two holdings are indistinguishable in form', async () => {
  const spaceA = hex(rand(32)), spaceB = hex(rand(32));
  const nA = await blobName(spaceA, 'h1'), nB = await blobName(spaceB, 'h1');
  assert.ok(/^blob\/[0-9a-f]{64}$/.test(nA) && /^blob\/[0-9a-f]{64}$/.test(nB), 'control: both are blob/<64 hex>');
  assert.notEqual(nA, nB, 'same hash, different spaces: different names (no cross-space link without keys)');
  assert.equal(has(te.encode(nA), te.encode('h1')) && nA.includes('h1'), false, 'the hash is not in the name');
  const objA = await sealFor(spaceA, 'h1', te.encode('x'.repeat(100)), nA);
  const objB = await sealFor(spaceB, 'h2', te.encode('y'.repeat(100)), nB);
  assert.equal(objA.length, objB.length, 'control: same plaintext size means same sealed size (form reveals nothing)');
  assert.equal(objA.length > 100, true, 'and a holder CAN see sizes (pinned, acknowledged: size, not whose or what)');
});
