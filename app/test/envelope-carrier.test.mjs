// The envelope at the carrier (net.mjs sealedCarrier): everything written is an envelope, what was written before envelopes is still read, and a reader that holds several epochs' keys opens each object under the
// epoch its wrap names. The one-way cost is said in the last test: an older build cannot read what this one writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sealedCarrier, importKey, epochIdOf, newSpaceKey, sealBytes, openBytes, handleOf } from '../net.mjs';
import { fits, OVERHEAD } from '../keys/ins-figure/envelope.mjs';
const isEnvelope = (bytes, key) => fits(bytes, handleOf(key).tag);   // marked for this key

const memory = () => { const m = new Map(); return { m, list: async () => [...m.keys()], get: async (n) => m.get(n) || null, async putNew(n, b) { if (m.has(n)) throw Object.assign(new Error('exists'), { status: 409 }); m.set(n, b); } }; };
const random = (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536))); return b; };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
/** what an older build wrote: a bare IV and ciphertext under the network key, bound to kind and name */
async function legacyPut(inner, key, aad, name, bytes) { const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`${aad}|${name}`) }, key, bytes)); const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); await inner.putNew(name, out); }

test('everything a sealed carrier writes is an envelope under this network’s epoch, and reads back', async () => {
  const hexKey = newSpaceKey(), key = await importKey(hexKey), inner = memory(), c = sealedCarrier(inner, key), data = random(3000);
  await c.putNew('w1/000001-1-aaaa1111.seg', data); const stored = inner.m.get('w1/000001-1-aaaa1111.seg');
  assert.ok(isEnvelope(stored, key)); assert.equal(stored.length, data.length + OVERHEAD);
  const all = hex(stored); assert.ok(!all.includes(hex(epochIdOf(hexKey))) && !all.startsWith('46424532'), 'neither the epoch id nor a marker is on it');
  assert.ok(same(await c.get('w1/000001-1-aaaa1111.seg'), data)); assert.equal(await c.get('missing'), null);
  assert.equal(await sealedCarrier(inner, await importKey(newSpaceKey())).get('w1/000001-1-aaaa1111.seg'), null, 'another network’s key does not open it');
  await assert.rejects(() => c.putNew('w1/000001-1-aaaa1111.seg', data), (e) => e.status === 409, 'and a name is still never written twice');
});

test('an object written before envelopes is still read, next to the new ones, and nothing is written the old way any more', async () => {
  const key = await importKey(newSpaceKey()), inner = memory(), c = sealedCarrier(inner, key), old = random(500);
  await legacyPut(inner, key, 'eodb-seg/1', 'w1/000001-1-old00000.seg', old); await c.putNew('w1/000002-1-new00000.seg', random(500));
  assert.ok(same(await c.get('w1/000001-1-old00000.seg'), old), 'the old object opens'); assert.equal(isEnvelope(inner.m.get('w1/000001-1-old00000.seg'), key), false); assert.equal(isEnvelope(inner.m.get('w1/000002-1-new00000.seg'), key), true);
  const bent = new Uint8Array(inner.m.get('w1/000001-1-old00000.seg')); bent[20] ^= 1; inner.m.set('w1/000001-1-old00000.seg', bent); assert.equal(await c.get('w1/000001-1-old00000.seg'), null, 'and a changed one of the old kind is still refused');
});

test('a reader that holds the keys of earlier epochs opens each object under the epoch it names; one that holds only the newest opens only the newest', async () => {
  const h1 = newSpaceKey(), h2 = newSpaceKey(), k1 = await importKey(h1), k2 = await importKey(h2), inner = memory();
  await sealedCarrier(inner, k1).putNew('a.seg', random(100)); await sealedCarrier(inner, k2).putNew('b.seg', random(100));
  const both = sealedCarrier(inner, k2, { ring: [k1] }), newest = sealedCarrier(inner, k2);
  assert.ok(await both.get('a.seg') && await both.get('b.seg')); assert.equal(await newest.get('a.seg'), null); assert.ok(await newest.get('b.seg'));
});

test('anything else sealed under the network key (an introduction, a code carried by hand) is an envelope bound to its kind and label, and reads either kind', async () => {
  const key = await importKey(newSpaceKey()), data = random(200), sealed = await sealBytes(key, 'eodb-hand/1', 'offer', data);
  assert.ok(isEnvelope(sealed, key)); assert.ok(same(await openBytes(key, 'eodb-hand/1', 'offer', sealed), data)); assert.equal(await openBytes(key, 'eodb-hand/1', 'answer', sealed), null, 'an offer cannot pass for an answer');
  const inner = memory(); await legacyPut(inner, key, 'eodb-hand/1', 'offer', data); assert.ok(same(await openBytes(key, 'eodb-hand/1', 'offer', inner.m.get('offer')), data), 'a code made by an older build opens');
});

test('typed cost, said so it is not found out later: an older build cannot read what this one writes, so every device has to be updated before the first one writes', async () => {
  const key = await importKey(newSpaceKey()), inner = memory(); await sealedCarrier(inner, key).putNew('x', random(100));
  const stored = inner.m.get('x'); let olderBuildOpens = true; try { await crypto.subtle.decrypt({ name: 'AES-GCM', iv: stored.slice(0, 12), additionalData: new TextEncoder().encode('eodb-seg/1|x') }, key, stored.slice(12)); } catch (e) { olderBuildOpens = false; }
  assert.equal(olderBuildOpens, false);
});
