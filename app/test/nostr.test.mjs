// The vendored secp256k1 and BIP-340 Schnorr code (vendor/noble-secp256k1, noble-curves 2.5.0): what Nostr signs with, which a browser does not have. Known-answer tests from the BIP's own vectors, a changed
// digit refused, and every vendored file still matching the checksum recorded when it was fetched. The Nostr route itself is not built yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { schnorr } from '../vendor/noble-secp256k1/curves/secp256k1.js';

const here = path.dirname(fileURLToPath(import.meta.url)), vendor = path.join(here, '..', 'vendor', 'noble-secp256k1');
const hex = (u) => Buffer.from(u).toString('hex'), unhex = (h) => Uint8Array.from(Buffer.from(h, 'hex'));
// BIP-340 test vectors 0 and 1, from the BIP's own table
const VECTORS = [
  { sk: '0000000000000000000000000000000000000000000000000000000000000003', pk: 'f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9', aux: '00'.repeat(32), msg: '00'.repeat(32), sig: 'e907831f80848d1069a5371b402410364bdf1c5f8307b0084c55f1ce2dca821525f66a4a85ea8b71e482a74f382d2ce5ebeee8fdb2172f477df4900d310536c0' },
  { sk: 'b7e151628aed2a6abf7158809cf4f3c762e7160f38b4da56a784d9045190cfef', pk: 'dff1d77f2a671c5f36183726db2341be58feae1da2deced843240f7b502ba659', aux: '00'.repeat(31) + '01', msg: '243f6a8885a308d313198a2e03707344a4093822299f31d0082efa98ec4e6c89', sig: '6896bd60eeae296db48a229ff71dfe071bde413e6d43f917dc8dcf8c78de33418906d11ac976abccb20b091292bff4ea897efcb639ea871cfa95f6de339e4b0a' },
];

for (const [i, v] of VECTORS.entries()) {
  test(`BIP-340 vector ${i}: the public key and the signature are the published ones, and the published signature verifies`, () => {
    assert.equal(hex(schnorr.getPublicKey(unhex(v.sk))), v.pk);
    assert.equal(hex(schnorr.sign(unhex(v.msg), unhex(v.sk), unhex(v.aux))), v.sig);
    assert.equal(schnorr.verify(unhex(v.sig), unhex(v.msg), unhex(v.pk)), true);
  });
}

test('a signature with one digit changed, another message, or another key does not verify', () => {
  const v = VECTORS[1], flip = (s) => s.slice(0, -1) + (s.endsWith('0') ? '1' : '0');
  assert.equal(schnorr.verify(unhex(flip(v.sig)), unhex(v.msg), unhex(v.pk)), false);
  assert.equal(schnorr.verify(unhex(v.sig), unhex(VECTORS[0].msg), unhex(v.pk)), false);
  assert.equal(schnorr.verify(unhex(v.sig), unhex(v.msg), unhex(VECTORS[0].pk)), false);
});

test('a throwaway key made here signs and verifies, and two throwaway keys are different keys', () => {
  const a = schnorr.utils.randomSecretKey(), b = schnorr.utils.randomSecretKey(), msg = crypto.randomBytes(32);
  assert.notEqual(hex(a), hex(b));
  assert.equal(schnorr.verify(schnorr.sign(msg, a), msg, schnorr.getPublicKey(a)), true);
  assert.equal(schnorr.verify(schnorr.sign(msg, a), msg, schnorr.getPublicKey(b)), false);
});

test('every vendored file still matches the checksum recorded when it was fetched, and nothing else is in the folder', () => {
  const listed = new Map(fs.readFileSync(path.join(vendor, 'VENDOR.sha256'), 'utf8').trim().split('\n').map((l) => { const [h, f] = l.split(/\s{2}/); return [f, h]; }));   // regex-ok: checksum list format
  assert.ok(listed.size >= 14, 'the code files are listed');
  for (const [f, h] of listed) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(vendor, f))).digest('hex'), h, `${f} is as it was fetched`);
  const present = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else present.push(path.relative(vendor, p)); } }; walk(vendor);
  const extra = present.filter((f) => !listed.has(f) && !['VENDOR.sha256', 'README.md'].includes(f));
  assert.deepEqual(extra, [], 'no file here that was not recorded');
});
