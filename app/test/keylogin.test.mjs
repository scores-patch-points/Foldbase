// Sign in with a key: a passkey's secret or a recovery key's, where the list of spaces is kept, and what a new device can do with only that. Stand-ins for the relay (an
// in-memory carrier) and the authenticator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as K from '../keys/ins-pattern/keylogin.mjs';
import * as R from '../keys/ins-figure/recovery.mjs';
const buf = (u) => new Uint8Array(u).buffer;   // a browser gives an ArrayBuffer here, which cannot be walked through as a Uint8Array can

const relay = () => { const boxes = new Map(); return { boxes, at: (seed) => { const m = boxes.get(seed) || boxes.set(seed, new Map()).get(seed); return { list: async () => [...m.keys()], get: async (n) => m.get(n) || null, putNew: async (n, b) => { if (m.has(n)) throw Object.assign(new Error('taken'), { status: 409 }); m.set(n, b); } }; } }; };
const entry = { link: 'eodb-join:1:SECRETLINKSECRETLINK', label: 'Grants', role: 'Administrator' };
// a passkey holder: each credential has its own secret; the "prf" answer is a function of that and the salt, as a real one's is. `get` with no list of credentials offers the one it holds.
function authenticator({ prf = true, refuse = false } = {}) {
  let cred = null; const answer = (secret, salt) => crypto.createHmac('sha256', secret).update(salt).digest(), results = (c, salt) => (prf ? { results: { first: answer(c.secret, salt) } } : {});
  return {
    create: async ({ publicKey }) => { assert.equal(publicKey.authenticatorSelection.residentKey, 'required'); cred = { raw: crypto.randomBytes(16), secret: crypto.randomBytes(32) }; return { rawId: buf(cred.raw), getClientExtensionResults: () => ({ prf: prf ? { enabled: true, ...results(cred, publicKey.extensions.prf.eval.first) } : { enabled: false } }) }; },
    get: async ({ publicKey }) => { if (refuse || !cred) throw Object.assign(new Error('none'), { name: 'NotAllowedError' }); assert.equal(publicKey.allowCredentials, undefined, 'a discoverable passkey is asked for without being named'); return { rawId: buf(cred.raw), getClientExtensionResults: () => ({ prf: results(cred, publicKey.extensions.prf.eval.first) }) }; },
  };
}
const cfg = (a) => ({ credentials: a, rpId: 'app.example' });

test('a recovery key gives one secret; an account is made from a secret in two separate steps, and nothing of the secret shows', async () => {
  const key = R.newRecoveryKey(), s1 = await K.secretFromKey(key), s2 = await K.secretFromKey(key.toLowerCase().replaceAll('-', ' '));
  assert.deepEqual([...s1], [...s2]); assert.equal(s1.length, 32); assert.equal(await K.secretFromKey('not a key'), null);
  const a = await K.accountOf(s1), b = await K.accountOf(await K.secretFromKey(R.newRecoveryKey()));
  assert.match(a.seedHex, /^[0-9a-f]{64}$/); assert.ok(a.lock.startsWith('KL1:')); assert.notEqual(a.seedHex, b.seedHex); assert.notEqual(a.lock, b.lock);
  assert.ok(!a.seedHex.includes(Buffer.from(s1).toString('hex')) && !a.lock.includes(Buffer.from(s1).toString('hex')), 'the secret is not in either');
  assert.notEqual(a.seedHex, a.lock.slice(4), 'the box and the lock are not the same thing');
  await assert.rejects(K.accountOf(new Uint8Array(4)), /not a secret/);
});

test('a space kept under a recovery key is found and opened with only that key, on a relay that sees nothing readable', async () => {
  const r = relay(), key = R.newRecoveryKey(), a = await K.accountOf(await K.secretFromKey(key));
  await K.saveSpace(r.at(a.seedHex), entry, a.lock);
  const seen = Buffer.concat([...r.boxes.values()].flatMap((m) => [...m.entries()].flatMap(([n, b]) => [Buffer.from(n), Buffer.from(b)]))).toString('latin1');
  assert.ok(!seen.includes('SECRETLINK') && !seen.includes('Grants') && !seen.includes(a.lock.slice(4)), 'nothing readable, no lock');
  assert.equal(r.boxes.size, 1);
  const b = await K.accountOf(await K.secretFromKey(key)), got = await K.openSpaces(r.at(b.seedHex), b.lock);   // a new device: only the key
  assert.deepEqual([got.entries.length, got.locked, got.entries[0].link, got.entries[0].label, got.entries[0].role], [1, 0, entry.link, 'Grants', 'Administrator']);
  const other = await K.accountOf(await K.secretFromKey(R.newRecoveryKey())); assert.equal((await K.openSpaces(r.at(other.seedHex), other.lock)).entries.length, 0, 'another key finds an empty box');
  const wrong = await K.openSpaces(r.at(a.seedHex), other.lock); assert.deepEqual([wrong.entries.length, wrong.locked], [0, 1], 'the right box with the wrong lock opens nothing');
});

test('a passkey is the same secret every time and on every device it is synced to, and a different passkey is a different account', async () => {
  const a = authenticator(), s1 = await K.passkeyCreate({ ...cfg(a), label: 'Work' }), s2 = await K.passkeyGet(cfg(a));
  assert.deepEqual([...s1], [...s2]); assert.equal(s1.length, 32);
  const b = authenticator(), t = await K.passkeyCreate(cfg(b)); assert.notDeepEqual([...t], [...s1]);
  assert.notEqual((await K.accountOf(s1)).seedHex, (await K.accountOf(t)).seedHex);
});

test('one entry kept under a passkey and under a recovery key: either opens it, and losing one is not the end', async () => {
  const r = relay(), pk = authenticator(), secretP = await K.passkeyCreate(cfg(pk)), key = R.newRecoveryKey(), secretK = await K.secretFromKey(key);
  for (const s of [secretP, secretK]) { const a = await K.accountOf(s); await K.saveSpace(r.at(a.seedHex), entry, a.lock); }
  assert.equal(r.boxes.size, 2);
  const viaPasskey = await K.accountOf(await K.passkeyGet(cfg(pk))), viaKey = await K.accountOf(await K.secretFromKey(key));
  for (const a of [viaPasskey, viaKey]) assert.equal((await K.openSpaces(r.at(a.seedHex), a.lock)).entries[0].link, entry.link);
});

const storage = () => { const m = new Map(); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

test('a passkey without PRF signs in on the device it was set up on, and one that can carry a blob signs in anywhere', async () => {
  const a = authenticator({ prf: false }), s1 = storage(), s2 = storage();
  const made = await K.passkeyCreate({ ...cfg(a), storage: s1 });
  assert.equal(made.length, 32);
  assert.deepEqual([...await K.passkeyGet({ ...cfg(a), storage: s1 })], [...made]);
  await assert.rejects(K.passkeyGet({ ...cfg(a), storage: s2 }), (e) => e.code === 'NO_PRF', 'the secret is not on another device');

  let cred = null;
  const b = {
    create: async () => { cred = { raw: crypto.randomBytes(16), blob: null }; return { rawId: buf(cred.raw), getClientExtensionResults: () => ({ prf: { enabled: false }, largeBlob: { supported: true } }) }; },
    get: async ({ publicKey }) => { const lb = publicKey.extensions.largeBlob; if (lb?.write) cred.blob = Buffer.from(lb.write); return { rawId: buf(cred.raw), getClientExtensionResults: () => ({ prf: { enabled: false }, largeBlob: { ...(lb?.write ? { written: true } : {}), ...(lb?.read ? { blob: cred.blob } : {}) } }) }; },
  };
  const secret = await K.passkeyCreate({ ...cfg(b), storage: s1 });
  assert.equal(secret.length, 32);
  assert.deepEqual([...await K.passkeyGet({ ...cfg(b), storage: s2 })], [...secret], 'the blob travels with the passkey, not the device');
});

test('a cancelled passkey says nothing was chosen; an address is never a place for a passkey', async () => {
  await assert.rejects(K.passkeyGet(cfg(authenticator({ prf: false, refuse: false }))), (e) => e.name === 'NotAllowedError' || e.code === 'NO_PRF');
  await assert.rejects(K.passkeyGet(cfg(authenticator({ refuse: true }))), (e) => e.name === 'NotAllowedError');
  const here = (hostname) => ({ PublicKeyCredential: {}, navigator: { credentials: {} }, isSecureContext: true, location: { hostname } });
  assert.equal(K.supported(here('app.example')), true); assert.equal(K.supported(here('localhost')), true);
  for (const bad of ['127.0.0.1', '192.168.1.5', '::1', '[::1]']) assert.equal(K.supported(here(bad)), false, bad);
  assert.equal(K.supported({ ...here('app.example'), isSecureContext: false }), false); assert.equal(K.supported({}), false);
});
