// A form's reply is sealed to the form's key with X-Wing (X25519 + ML-KEM-768), the same hybrid the device keys use, not with P-256 (PQ-FOLD-2026-12-22.md, F3; the last classical key agreement, named as the one
// exception in no-classical-kex.test.mjs). Written BEFORE the change (red first). EXPLORATORY: one machine. The key is a plain string "xw1." and hex; the private half is 32 bytes of hex; a reply is
// version 2 | KEM ciphertext | iv | AES-GCM, padded up to a standard size first. The page that runs in a visitor's browser holds the key-exchange code itself (vendor/forms/kem.min.js): the inbox servers let a page run only what is written in it.
// What this does NOT show: that X-Wing is secure (it is a published construction, vendored), the cost in a real browser, or anything about the inbox server or the visitor's network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as KEM from '../vendor/pharos/vendor/noble-pq/hybrid.js';
import { newInboxKey, sealReply, openSealed, openReply, buildPage } from '../forms.mjs';

const value = { answers: { q1: 'yes', q2: 'a longer answer '.repeat(20) }, sid: 's1', at: 1 };
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

test('FORM a: a key is a hybrid string and its private half is 32 bytes of hex', async () => {
  const k = await newInboxKey();
  assert.equal(typeof k.pub, 'string'); assert.match(k.pub, /^xw1\.[0-9a-f]{2432}$/); assert.match(k.priv, /^[0-9a-f]{64}$/);
  const k2 = await newInboxKey(); assert.notEqual(k.pub, k2.pub); assert.notEqual(k.priv, k2.priv);
});
test('FORM b: a reply opens with the private key for that form, and with nothing else', async () => {
  const k = await newInboxKey(), other = await newInboxKey();
  const sealed = await sealReply(k.pub, 'form1', value, KEM);
  assert.equal(sealed[0], 2, 'version 2: the hybrid');
  assert.deepEqual((await openReply(k.priv, 'form1', sealed)).answers, value.answers);
  assert.equal(await openSealed(other.priv, 'form1', sealed), null, 'another form\'s key');
  assert.equal(await openSealed(k.priv, 'form2', sealed), null, 'the same key for another form id');
});
test('FORM c: a changed reply, a cut one and one of the old version are refused, and nothing is returned', async () => {
  const k = await newInboxKey(), sealed = await sealReply(k.pub, 'form1', value, KEM);
  for (const at of [0, 1, 500, 1121, 1140, sealed.length - 1]) { const bent = Uint8Array.from(sealed); bent[at] ^= 1; assert.equal(await openSealed(k.priv, 'form1', bent), null, `byte ${at}`); }
  assert.equal(await openSealed(k.priv, 'form1', sealed.slice(0, 700)), null);
  const old = Uint8Array.from(sealed); old[0] = 1; assert.equal(await openSealed(k.priv, 'form1', old), null, 'a version-1 (P-256) reply is not read');
  assert.equal(await openSealed(k.priv, 'form1', new Uint8Array(0)), null);
});
test('FORM d: a P-256 key is refused when sealing, so nothing can be sealed the old way', async () => {
  await assert.rejects(sealReply({ kty: 'EC', crv: 'P-256', x: 'a', y: 'b' }, 'form1', value, KEM), (e) => e.code === 'BAD_KEY');
  await assert.rejects(sealReply('04' + 'ab'.repeat(64), 'form1', value, KEM), (e) => e.code === 'BAD_KEY');
});
test('FORM e: every reply of the same size looks the same size, and two seals of one reply differ', async () => {
  const k = await newInboxKey(), a = await sealReply(k.pub, 'f', { answers: { q: 'x' } }, KEM), b = await sealReply(k.pub, 'f', { answers: { q: 'a different, longer one' } }, KEM), c = await sealReply(k.pub, 'f', { answers: { q: 'x' } }, KEM);
  assert.equal(a.length, b.length, 'padded up to a standard size'); assert.ok(!eq(a, c), 'fresh randomness each time');
});
const KEMJS = fs.readFileSync(new URL('../vendor/forms/kem.min.js', import.meta.url), 'utf8');
const bare = (lib) => ({ id: 'f1', conf: { def: { pages: [] } }, submit: 'https://x.example/in', lib: { css: '', core: '', ui: '', ...lib } });
test('FORM f: the standalone page carries no ECDH and holds its key-exchange code itself, loading nothing', async () => {
  const k = await newInboxKey(), html = buildPage({ ...bare({ kem: KEMJS }), pub: k.pub });
  assert.ok(!/ECDH|namedCurve/.test(html), 'no classical key agreement in the page');   // regex-ok: names in source text
  assert.ok(html.includes(k.pub)); assert.ok(!/import\(|<script[^>]+src=|type="module"/.test(html), 'nothing is fetched: the servers allow only what is written in the page');   // regex-ok: page markup
  assert.throws(() => buildPage({ ...bare({}), pub: k.pub }), /encryption code is missing/);
});
test('FORM g: the standard sizes and the overhead the inbox bands are made from are what sealReply really writes', async () => {
  const { PAD_SIZES, SEALED_OVERHEAD } = await import('../forms.mjs'), k = await newInboxKey();
  for (const [i, n] of PAD_SIZES.entries()) {
    const body = { answers: { q: 'x'.repeat(i === 0 ? 10 : PAD_SIZES[i - 1] + 100) } }, sealed = await sealReply(k.pub, 'f', body, KEM);   // just over the size below, so it pads up to this one
    assert.equal(sealed.length, n + SEALED_OVERHEAD, `a reply that pads to ${n} is ${n + SEALED_OVERHEAD} bytes once sealed`);
  }
});
test('FORM h: with no key-exchange code given or loaded, sealing fails closed, by name, and sends nothing', async () => {
  const k = await newInboxKey(); delete globalThis.FoldbaseKem; delete globalThis.FoldbaseKemReady;
  await assert.rejects(sealReply(k.pub, 'f', value), (e) => e.code === 'NO_KEM' && /nothing was sent/.test(e.message));
});
test('FORM i: the code written into the page is the same key exchange as the module: what it seals, the owner opens', async () => {
  const inPage = new Function(`${KEMJS};return FoldbaseKem`)(), k = await newInboxKey();
  const sealed = await sealReply(k.pub, 'f', value, inPage);
  assert.deepEqual((await openSealed(k.priv, 'f', sealed, KEM)).answers, value.answers);
});
