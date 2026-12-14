// The device key agreement (pq-wrap.mjs): the one place a long-term secret is established, so the one place a quantum adversary could reach the
// whole archive from. What is attacked: every byte of a wrap, the wrong private key, a wrap moved to another purpose, a suite relabelled away,
// a device still on the old shape. What it costs: the bytes the new shape adds, and the reads an old wrap still gets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBox, wrapKey, unwrapKey, newLegacyBox, legacyWrapKey, isWrapKey, isLegacyKey, isHybridKey, isHybridWrap, rekeyFields, KEM, HYBRID_PREFIX } from '../keys/con-figure/pq-wrap.mjs';

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const spaceKey = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const AAD = 'eodb-rekey/1|a-log|0123456789abcdef';

test('a new box key is a 1216-byte X-Wing public key, and the space key sealed to it comes back whole', async () => {
  const b = newBox(), key = spaceKey();
  assert.ok(b.pub.startsWith(HYBRID_PREFIX)); assert.equal(b.pub.length, HYBRID_PREFIX.length + 2 * KEM.publicKey);
  assert.equal(b.secret.length, KEM.secret); assert.ok(isHybridKey(b.pub));
  const w = await wrapKey(b.pub, key, { aad: AAD });
  assert.equal(w.s, 'xw1'); assert.ok(isHybridWrap(w));
  assert.equal(w.eph.length, 2 * KEM.cipherText); assert.equal(w.iv.length, 24); assert.equal(w.ct.length, 96);
  assert.equal(await unwrapKey(b.secret, w, { aad: AAD }), key);
});

test('no byte of a wrap can be changed: every byte of the ciphertext, the iv and the wrapped key, flipped one at a time, does not open', async () => {
  const b = newBox(), key = spaceKey(), w = await wrapKey(b.pub, key, { aad: AAD });
  let opened = 0, tried = 0;
  for (const field of ['eph', 'iv', 'ct']) {
    for (let i = 0; i < w[field].length; i += 2) {   // one hex digit at a time is a byte flip with a low nibble change; step by two bytes for speed
      const x = { ...w, [field]: w[field].slice(0, i) + (w[field][i] === '0' ? '1' : '0') + w[field].slice(i + 1) };
      tried++; if (await unwrapKey(b.secret, x, { aad: AAD })) opened++;
    }
  }
  assert.ok(tried > 500); assert.equal(opened, 0, tried + ' single-byte changes, none opened');
  assert.equal(await unwrapKey(b.secret, { ...w, eph: w.eph.slice(0, -2) }, { aad: AAD }), null, 'cut short');
  assert.equal(await unwrapKey(b.secret, { ...w, ct: w.ct + '00' }, { aad: AAD }), null, 'with a byte added');
});

test('a wrap opens only for the device it was sealed to: another device key does not open it', async () => {
  const a = newBox(), b = newBox(), key = spaceKey(), w = await wrapKey(a.pub, key, { aad: AAD });
  assert.equal(await unwrapKey(b.secret, w, { aad: AAD }), null);
});

test('a wrap made for one purpose does not open for another: the space key cannot be handed out as a sealed message', async () => {
  const b = newBox(), key = spaceKey();
  const forRekey = await wrapKey(b.pub, key, { aad: 'eodb-rekey/1|a-log|0123456789abcdef' });
  const forSeal = await wrapKey(b.pub, key, { aad: 'eodb-seal/1|a-log|' + b.pub });
  assert.equal(await unwrapKey(b.secret, forRekey, { aad: 'eodb-seal/1|a-log|' + b.pub }), null, 'rekey wrap read as a sealed message');
  assert.equal(await unwrapKey(b.secret, forSeal, { aad: 'eodb-rekey/1|a-log|0123456789abcdef' }), null, 'sealed message read as a rekey wrap');
  assert.equal(await unwrapKey(b.secret, forRekey, { aad: 'eodb-rekey/1|b-log|0123456789abcdef' }), null, 'another log');
  assert.equal(await unwrapKey(b.secret, forRekey, { aad: 'eodb-rekey/1|a-log|fedcba9876543210' }), null, 'another key change');
});

test('a suite cannot be relabelled away: a hybrid wrap with s removed is not read as the old shape', async () => {
  const b = newBox(), key = spaceKey(), w = await wrapKey(b.pub, key, { aad: AAD });
  const { s, ...bare } = w;
  assert.equal(await unwrapKey(b.secret, bare, { aad: AAD }), null);
  assert.equal(await unwrapKey(b.secret, { ...w, s: 'xw0' }, { aad: AAD }), null);
});

test('a wrap recorded before this change still opens: the old shape is read, and a legacy box key is still a box key', async () => {
  const old = await newLegacyBox(), key = spaceKey();
  assert.ok(isLegacyKey(old.pub)); assert.ok(isWrapKey(old.pub)); assert.ok(!isHybridKey(old.pub));
  const w = await legacyWrapKey(old.pub, key);
  assert.ok(!isHybridWrap(w));
  assert.equal(await unwrapKey(old.privateKey, w), key);
  assert.equal(await unwrapKey(await (await import('../keys/con-figure/pq-wrap.mjs')).importBoxPrivate(old.pkcs8), w), key, 'imported from what a device stored');
  assert.equal(await unwrapKey(newBox().secret, w), null, 'the new private key does not open the old wrap');
});

test('every wrap is its own: fifty seals of one key share no ciphertext, iv or wrapped key', async () => {
  const b = newBox(), key = spaceKey(), ws = [];
  for (let i = 0; i < 50; i++) ws.push(await wrapKey(b.pub, key, { aad: AAD }));
  for (const f of ['eph', 'iv', 'ct']) assert.equal(new Set(ws.map((w) => w[f])).size, ws.length, f);
});

test('what it costs: a box key is 2.4 KB of entry, a wrap is 1.2 KB, and the signed fields gain the suite only when it is there', async () => {
  const b = newBox(), wrap = await wrapKey(b.pub, spaceKey(), { aad: AAD });
  assert.equal(b.pub.length, 4 + 2 * KEM.publicKey);   // "xw1." and 1216 bytes of hex
  assert.equal(wrap.eph.length + wrap.iv.length + wrap.ct.length, 2 * (KEM.cipherText + 12 + 48));
  assert.deepEqual(rekeyFields({ eph: 'aa', iv: 'bb', ct: 'cc' }), ['aa', 'bb', 'cc'], 'an entry signed before this change keeps its exact bytes');
  assert.deepEqual(rekeyFields(wrap), [wrap.eph, wrap.iv, wrap.ct, 'xw1']);
});

test('a box key that is not the right shape is refused, so nothing is sealed to a truncated or relabelled key', () => {
  assert.ok(!isWrapKey('')); assert.ok(!isWrapKey(null)); assert.ok(!isWrapKey('xw1.')); assert.ok(!isWrapKey('xw1.zz'));
  assert.ok(!isWrapKey(HYBRID_PREFIX + 'ab'.repeat(KEM.publicKey - 1)));
  assert.ok(!isWrapKey('ab'.repeat(64)));
});
