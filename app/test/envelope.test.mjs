// The envelope every sealed object is sealed in (envelope.mjs): a new random content key per object, wrapped under the epoch key, behind a tag only a holder of the key can tell from noise. What is attacked: every
// byte of an object, a move to another name, a wrong epoch, a wrap taken from another object, a key change; and what it costs (the bytes added to an object, and the bytes a key change has to write).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seal, open, rewrap, openWith, exportKey, openWithKey, fits, tagKeyOf, HEAD, RECORD, OVERHEAD } from '../keys/ins-figure/envelope.mjs';

const random = (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536))); return b; }, same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
/** an epoch key as the envelope takes it: the AES key and its tag key */
const handle = async (raw = random(32)) => ({ key: await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']), tag: tagKeyOf(hex(raw)) });
const ctx = (extra = {}) => ({ aad: 'eodb-seg/1', name: 'w1/000001-3-abcd1234.seg', ...extra });

test('an object opens with the epoch key, and costs 96 bytes over its payload: an 8-byte tag, a 12-byte wrap IV, a 48-byte wrap, 12 bytes of IV and the authentication tag', async () => {
  const k = await handle(), data = random(5000), o = await seal(data, { ...k, ...ctx() });
  assert.equal(o.length, data.length + OVERHEAD); assert.equal(OVERHEAD, 96); assert.equal(HEAD, 80); assert.equal(RECORD, 68);
  assert.ok(same(await open(o, { ...k, ...ctx() }), data));
  assert.ok(same(await open(await seal(new Uint8Array(0), { ...k, ...ctx() }), { ...k, ...ctx() }), new Uint8Array(0)), 'an empty payload too');
});

test('every object has a content key of its own: the same payload sealed again gives a different tag, wrap, IV and ciphertext each time', async () => {
  const k = await handle(), data = random(300), objs = await Promise.all(Array.from({ length: 300 }, () => seal(data, { ...k, ...ctx() })));
  for (const [label, from, to] of [['tag', 0, 8], ['wrap IV', 8, 20], ['wrapped content key', 20, 68], ['payload IV', 68, 80], ['ciphertext', 80, 400]]) assert.equal(new Set(objs.map((o) => hex(o.subarray(from, Math.min(to, o.length))))).size, objs.length, `${label}: no two the same in 300`);
});

test('nothing in front of an object says what it is or under which key: no byte position is the same across objects of one key, and each bit is set about half the time', async () => {
  const k = await handle(), n = 600, objs = await Promise.all(Array.from({ length: n }, () => seal(random(40), { ...k, ...ctx() })));
  for (let i = 0; i < HEAD; i++) {
    assert.ok(new Set(objs.map((o) => o[i])).size > 100, `byte ${i} takes many values`);
    for (let b = 0; b < 8; b++) { const set = objs.filter((o) => (o[i] >> b) & 1).length; assert.ok(Math.abs(set - n / 2) < 6 * Math.sqrt(n) / 2, `byte ${i}, bit ${b}: set ${set} times of ${n}`); }   // six standard deviations of a fair coin
  }
});

test('a member tells its own objects from another key\'s by the tag alone, and an object under a key it does not hold is not tried', async () => {
  const mine = await handle(), theirs = await handle(), o = await seal(random(100), { ...mine, ...ctx() });
  assert.ok(fits(o, mine.tag)); assert.ok(!fits(o, theirs.tag));
  let tried = 0; const watched = { key: new Proxy({}, { get: () => { tried++; return undefined; } }), tag: theirs.tag };
  assert.equal(await open(o, { ring: [watched], ...ctx() }), null); assert.equal(tried, 0, 'its key was never touched');
});

test('no byte of an object can be changed: every one of them, flipped one at a time, makes it unreadable, with the tag key and without', async () => {
  const k = await handle(), o = await seal(random(64), { ...k, ...ctx() }); let opened = 0;
  for (let i = 0; i < o.length; i++) { const x = new Uint8Array(o); x[i] ^= 1; if (await open(x, { ...k, ...ctx() }) || await open(x, { key: k.key, ...ctx() })) opened++; }
  assert.equal(opened, 0, `${o.length} bytes, each flipped: none opened`);
  assert.equal(await open(o.subarray(0, o.length - 1), { ...k, ...ctx() }), null, 'cut short'); assert.equal(await open(new Uint8Array([...o, 0]), { ...k, ...ctx() }), null, 'with a byte added');
});

test('an object is bound to its kind and its name: moved to another name, or read as another kind, it does not open', async () => {
  const k = await handle(), o = await seal(random(100), { ...k, ...ctx() });
  assert.equal(await open(o, { ...k, ...ctx({ name: 'w1/000002-3-abcd1234.seg' }) }), null); assert.equal(await open(o, { ...k, ...ctx({ aad: 'eodb-file/1' }) }), null);
});

test('the wrong key, or a key from another epoch, does not open it; a ring of keys opens it under the one it was sealed with', async () => {
  const k1 = await handle(), k2 = await handle(), o = await seal(random(100), { ...k1, ...ctx() });
  assert.equal(await open(o, { ...k2, ...ctx() }), null); assert.equal(await open(o, { key: null, ...ctx() }), null);
  assert.ok(await open(o, { ring: [k2, k1], ...ctx() }), 'the ring has the key it is under'); assert.equal(await open(o, { ring: [k2], ...ctx() }), null, 'a ring without that key does not');
  const untagged = await seal(random(100), { key: k1.key, ...ctx() });
  assert.ok(await open(untagged, { ring: [{ key: k2.key }, { key: k1.key }], ...ctx() }), 'keys given without tag keys are simply tried');
});

test('a wrap taken from one object and put on another opens neither', async () => {
  const k = await handle(), a = await seal(random(100), { ...k, ...ctx() }), b = await seal(random(100), { ...k, ...ctx() });
  const spliced = new Uint8Array(b); spliced.set(a.subarray(0, 68), 0); assert.equal(await open(spliced, { ...k, ...ctx() }), null); assert.ok(await open(a, { ...k, ...ctx() }) && await open(b, { ...k, ...ctx() }));
});

test('a key change writes 68 bytes an object, not the object: after it, someone with only the new key opens the old object, someone with only the old key does not open a new one, and the bytes of the object are untouched', async () => {
  const old = await handle(), next = await handle(), data = random(250_000), o = await seal(data, { ...old, ...ctx() });
  const rec = await rewrap(o, { ...old, to: next, ...ctx() }); assert.equal(rec.length, 68); assert.ok(fits(rec, next.tag) && !fits(rec, old.tag), 'the record is marked for the new key');
  assert.ok(same(await openWith(o, rec, { ...next, ...ctx() }), data), 'with the record and the new key');
  assert.equal(await openWith(o, rec, { ...old, ...ctx() }), null, 'the old key does not open the record'); assert.equal(await open(o, { ...next, ...ctx() }), null, 'the new key alone does not open the object');
  assert.ok(rec.length / o.length < 0.001, `${rec.length} bytes for a ${o.length}-byte object`);
  const fresh = await seal(random(100), { ...next, ...ctx({ name: 'w1/000009-1-ffff0000.seg' }) });
  assert.equal(await open(fresh, { ...old, ...ctx({ name: 'w1/000009-1-ffff0000.seg' }) }), null, 'someone who was removed, with the old key, cannot open what is sealed after');
  assert.equal(await rewrap(fresh, { ...old, to: next, ...ctx({ name: 'w1/000009-1-ffff0000.seg' }) }), null, 'nor can they make a record for it');
  assert.ok(same(await open(o, { ...old, ...ctx() }), data), 'and what they held stays readable to them: a key change protects what comes next, not what they have');
});

test('a rewrap record belongs to one object: it does not open another, and it cannot be made without a key that opens the object', async () => {
  const old = await handle(), next = await handle(), other = await handle(), a = await seal(random(100), { ...old, ...ctx() }), b = await seal(random(100), { ...old, ...ctx() });
  const rec = await rewrap(a, { ...old, to: next, ...ctx() }); assert.equal(await openWith(b, rec, { ...next, ...ctx() }), null);
  assert.equal(await openWith(a, rec, { ...next, ...ctx({ name: 'other.seg' }) }), null, 'nor under another name'); assert.equal(await rewrap(a, { ...other, to: next, ...ctx() }), null);
  for (let i = 0; i < rec.length; i++) { const x = new Uint8Array(rec); x[i] ^= 1; assert.equal(await openWith(a, x, { ...next, ...ctx() }), null, `record byte ${i}`); }
});

test('one object’s content key can be handed over: it opens that object and nothing else, whatever the epoch', async () => {
  const k = await handle(), a = await seal(random(100), { ...k, ...ctx() }), b = await seal(random(100), { ...k, ...ctx({ name: 'w1/000002-1-bbbb0000.seg' }) });
  const cek = await exportKey(a, { ...k, ...ctx() }); assert.equal(cek.length, 32); assert.ok(await openWithKey(a, cek, ctx()));
  assert.equal(await openWithKey(b, cek, ctx({ name: 'w1/000002-1-bbbb0000.seg' })), null, 'not the next object'); assert.equal(await openWithKey(a, cek, ctx({ name: 'elsewhere' })), null, 'not under another name');
  assert.equal(await exportKey(a, { ...(await handle()), ...ctx() }), null, 'and it cannot be taken out without the epoch key');
});

test('an object from before the tag (the marker FBE2 and the epoch id in front) still opens, and so does a rewrap record from then', async () => {
  const k = await handle(), epoch = random(16), te = new TextEncoder(), cek = random(32), iv = random(12), wiv = random(12), data = random(400), { name, aad } = ctx();
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(`${aad}|${name}`) }, await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']), data));
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: wiv, additionalData: te.encode(`eodb-wrap/2|${aad}|${name}|${hex(epoch)}`) }, k.key, cek));
  const o = new Uint8Array([...te.encode('FBE2'), ...epoch, ...wiv, ...wrapped, ...iv, ...ct]);
  assert.ok(same(await open(o, { ...k, epoch, ...ctx() }), data)); assert.ok(same(await open(o, { key: k.key, ...ctx() }), data));
  assert.equal(await open(o, { ...k, epoch: random(16), ...ctx() }), null, 'a key known to be of another epoch is not tried');
  const rec = new Uint8Array([...te.encode('FBK2'), ...epoch, ...wiv, ...wrapped]);
  assert.ok(same(await openWith(o, rec, { key: k.key, ...ctx() }), data));
  const next = await handle(), again = await rewrap(o, { key: k.key, to: next, ...ctx() });
  assert.ok(same(await openWith(o, again, { ...next, ...ctx() }), data), 'and it can be rewrapped in the new form');
});

test('an old-style object (a bare IV and ciphertext) is not opened here: that is left to the reader of the old way', async () => {
  const k = await handle(), iv = random(12), legacy = new Uint8Array([...iv, ...new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('eodb-seg/1|x') }, k.key, random(150)))]);
  assert.equal(await open(legacy, { ...k, aad: 'eodb-seg/1', name: 'x' }), null); assert.ok(!fits(legacy, k.tag)); assert.equal(await open(random(20), { ...k, ...ctx() }), null);
});
