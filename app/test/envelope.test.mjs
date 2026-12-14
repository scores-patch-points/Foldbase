// The envelope every sealed object is sealed in (envelope.mjs): a new random content key per object, wrapped under the epoch key. What is attacked: every byte of an object, a move to another name, a wrong epoch,
// a wrap taken from another object, a key change; and what it costs (the bytes added to an object, and the bytes a key change has to write).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seal, open, rewrap, openWith, exportKey, openWithKey, isEnvelope, isRecord, epochOf, recordEpoch, HEAD, RECORD, OVERHEAD, ZERO_EPOCH } from '../keys/ins-figure/envelope.mjs';

const aesKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const random = (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536))); return b; }, same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const epochId = (n) => new Uint8Array(16).fill(n);   // a stand-in epoch id
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const ctx = (extra = {}) => ({ aad: 'eodb-seg/1', name: 'w1/000001-3-abcd1234.seg', ...extra });

test('an object opens with the epoch key, and costs 108 bytes over its payload: an 80-byte wrap, 12 bytes of IV, 4 of magic, 16 of epoch id and the tag', async () => {
  const k = await aesKey(), data = random(5000), o = await seal(data, { key: k, epoch: epochId(1), ...ctx() });
  assert.ok(isEnvelope(o)); assert.equal(o.length, data.length + OVERHEAD); assert.equal(OVERHEAD, 108); assert.equal(HEAD, 92); assert.equal(RECORD, 80);
  assert.ok(same(await open(o, { key: k, ...ctx() }), data)); assert.equal(epochOf(o), hex(epochId(1)));
  assert.ok(same(await open(await seal(new Uint8Array(0), { key: k, ...ctx() }), { key: k, ...ctx() }), new Uint8Array(0)), 'an empty payload too');
});

test('every object has a content key of its own: the same payload sealed again gives a different wrap, IV and ciphertext each time', async () => {
  const k = await aesKey(), data = random(300), objs = await Promise.all(Array.from({ length: 300 }, () => seal(data, { key: k, epoch: epochId(1), ...ctx() })));
  for (const [label, from, to] of [['wrapped content key', 32, 80], ['wrap IV', 20, 32], ['payload IV', 80, 92], ['ciphertext', 92, 400]]) assert.equal(new Set(objs.map((o) => hex(o.subarray(from, Math.min(to, o.length))))).size, objs.length, `${label}: no two the same in 300`);
});

test('no byte of an object can be changed: every one of them, flipped one at a time, makes it unreadable', async () => {
  const k = await aesKey(), o = await seal(random(64), { key: k, epoch: epochId(1), ...ctx() }); let opened = 0;
  for (let i = 0; i < o.length; i++) { const x = new Uint8Array(o); x[i] ^= 1; if (await open(x, { key: k, ...ctx() })) opened++; }
  assert.equal(opened, 0, `${o.length} bytes, each flipped: none opened`);
  assert.equal(await open(o.subarray(0, o.length - 1), { key: k, ...ctx() }), null, 'cut short'); assert.equal(await open(new Uint8Array([...o, 0]), { key: k, ...ctx() }), null, 'with a byte added');
});

test('an object is bound to its kind and its name: moved to another name, or read as another kind, it does not open', async () => {
  const k = await aesKey(), o = await seal(random(100), { key: k, epoch: epochId(1), ...ctx() });
  assert.equal(await open(o, { key: k, ...ctx({ name: 'w1/000002-3-abcd1234.seg' }) }), null); assert.equal(await open(o, { key: k, ...ctx({ aad: 'eodb-file/1' }) }), null);
});

test('the wrong key, or a key from another epoch, does not open it; a ring of keys opens it by the epoch its wrap names', async () => {
  const k1 = await aesKey(), k2 = await aesKey(), o = await seal(random(100), { key: k1, epoch: epochId(1), ...ctx() });
  assert.equal(await open(o, { key: k2, ...ctx() }), null); assert.equal(await open(o, { key: null, ...ctx() }), null);
  const ring = (e) => ({ [hex(epochId(1))]: k1, [hex(epochId(2))]: k2 })[e] || null;
  assert.ok(await open(o, { key: k2, ring, ...ctx() }), 'the ring has the epoch it is under'); assert.equal(await open(o, { ring: (e) => (e === hex(epochId(2)) ? k2 : null), ...ctx() }), null, 'a ring without that epoch does not');
  const lied = new Uint8Array(o); lied.set(epochId(2), 4); assert.equal(await open(lied, { key: k1, ring, ...ctx() }), null, 'saying it is another epoch does not make it open: the id is part of what the wrap proves');
});

test('a wrap taken from one object and put on another opens neither', async () => {
  const k = await aesKey(), a = await seal(random(100), { key: k, epoch: epochId(1), ...ctx() }), b = await seal(random(100), { key: k, epoch: epochId(1), ...ctx() });
  const spliced = new Uint8Array(b); spliced.set(a.subarray(20, 80), 20); assert.equal(await open(spliced, { key: k, ...ctx() }), null); assert.ok(await open(a, { key: k, ...ctx() }) && await open(b, { key: k, ...ctx() }));
});

test('a key change writes 80 bytes an object, not the object: after it, someone with only the new key opens the old object, someone with only the old key does not open a new one, and the bytes of the object are untouched', async () => {
  const old = await aesKey(), next = await aesKey(), data = random(250_000), o = await seal(data, { key: old, epoch: epochId(1), ...ctx() });
  const rec = await rewrap(o, { from: old, to: next, toEpoch: epochId(2), ...ctx() }); assert.ok(isRecord(rec)); assert.equal(rec.length, 80); assert.equal(recordEpoch(rec), hex(epochId(2)));
  assert.ok(same(await openWith(o, rec, { key: next, ...ctx() }), data), 'with the record and the new key');
  assert.equal(await openWith(o, rec, { key: old, ...ctx() }), null, 'the old key does not open the record'); assert.equal(await open(o, { key: next, ...ctx() }), null, 'the new key alone does not open the object');
  assert.ok(rec.length / o.length < 0.001, `${rec.length} bytes for a ${o.length}-byte object`);
  const fresh = await seal(random(100), { key: next, epoch: epochId(2), ...ctx({ name: 'w1/000009-1-ffff0000.seg' }) });
  assert.equal(await open(fresh, { key: old, ...ctx({ name: 'w1/000009-1-ffff0000.seg' }) }), null, 'someone who was removed, with the old key, cannot open what is sealed after');
  assert.equal(await rewrap(fresh, { from: old, to: next, toEpoch: epochId(2), ...ctx({ name: 'w1/000009-1-ffff0000.seg' }) }), null, 'nor can they make a record for it');
  assert.ok(same(await open(o, { key: old, ...ctx() }), data), 'and what they held stays readable to them: a key change protects what comes next, not what they have');
});

test('a rewrap record belongs to one object: it does not open another, and it cannot be made without a key that opens the object', async () => {
  const old = await aesKey(), next = await aesKey(), other = await aesKey(), a = await seal(random(100), { key: old, epoch: epochId(1), ...ctx() }), b = await seal(random(100), { key: old, epoch: epochId(1), ...ctx() });
  const rec = await rewrap(a, { from: old, to: next, toEpoch: epochId(2), ...ctx() }); assert.equal(await openWith(b, rec, { key: next, ...ctx() }), null);
  assert.equal(await openWith(a, rec, { key: next, ...ctx({ name: 'other.seg' }) }), null, 'nor under another name'); assert.equal(await rewrap(a, { from: other, to: next, toEpoch: epochId(2), ...ctx() }), null);
  const bent = new Uint8Array(rec); for (let i = 0; i < bent.length; i++) { const x = new Uint8Array(rec); x[i] ^= 1; assert.equal(await openWith(a, x, { key: next, ...ctx() }), null, `record byte ${i}`); void bent; }
});

test('one object’s content key can be handed over: it opens that object and nothing else, whatever the epoch', async () => {
  const k = await aesKey(), a = await seal(random(100), { key: k, epoch: epochId(1), ...ctx() }), b = await seal(random(100), { key: k, epoch: epochId(1), ...ctx({ name: 'w1/000002-1-bbbb0000.seg' }) });
  const cek = await exportKey(a, { key: k, ...ctx() }); assert.equal(cek.length, 32); assert.ok(await openWithKey(a, cek, ctx()));
  assert.equal(await openWithKey(b, cek, ctx({ name: 'w1/000002-1-bbbb0000.seg' })), null, 'not the next object'); assert.equal(await openWithKey(a, cek, ctx({ name: 'elsewhere' })), null, 'not under another name');
  assert.equal(await exportKey(a, { key: await aesKey(), ...ctx() }), null, 'and it cannot be taken out without the epoch key');
});

test('an old-style object (a bare IV and ciphertext) is not an envelope, and an envelope is not mistaken for one', async () => {
  const k = await aesKey(), iv = random(12), legacy = new Uint8Array([...iv, ...new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('eodb-seg/1|x') }, k, random(50)))]);
  assert.equal(isEnvelope(legacy), false); assert.equal(await open(legacy, { key: k, aad: 'eodb-seg/1', name: 'x' }), null, 'envelope.open leaves it to the reader of the old way');
  assert.equal(isEnvelope(await seal(random(5), { key: k, ...ctx() })), true); assert.equal(isEnvelope(random(20)), false); assert.ok(ZERO_EPOCH.every((x) => x === 0));
});
