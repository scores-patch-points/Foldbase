// opening a space with a passkey, against a stand-in authenticator (NOT a real one: it shows what is stored and when it opens)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as P from '../keys/con-figure/passkey.mjs';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const storage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
// each passkey has its own secret; the "prf" answer is an HMAC of the salt with it, as a real one's is a fixed function of both
function authenticator({ prf = true, prfOnCreate = true, refuse = false, blob = false } = {}) {
  const keys = new Map(), blobs = new Map();
  const answer = (secret, salt) => crypto.createHmac('sha256', secret).update(salt).digest();
  const cred = (raw, results, largeBlob) => ({ rawId: raw, getClientExtensionResults: () => ({ prf: results, ...(largeBlob ? { largeBlob } : {}) }) });
  const a = {
    keys, blobs, asked: 0, pick: null,
    create: async ({ publicKey }) => {
      assert.equal(publicKey.authenticatorSelection.userVerification, 'required');
      const raw = crypto.randomBytes(16), secret = crypto.randomBytes(32); keys.set(raw.toString('base64'), secret);
      const prfResults = prf ? { enabled: true, ...(prfOnCreate ? { results: { first: answer(secret, publicKey.extensions.prf.eval.first) } } : {}) } : { enabled: false };
      return cred(raw, prfResults, blob ? { supported: true } : undefined);
    },
    get: async ({ publicKey }) => {
      if (refuse) throw Object.assign(new Error('no'), { name: 'NotAllowedError' });
      a.asked++;
      assert.equal(publicKey.userVerification, 'required');
      const id = a.pick || Buffer.from(publicKey.allowCredentials.at(-1).id).toString('base64');
      const lb = publicKey.extensions?.largeBlob;
      if (lb?.write) blobs.set(id, Buffer.from(lb.write));
      const prfResults = prf ? { results: { first: answer(keys.get(id), publicKey.extensions.prf.eval.first) } } : { enabled: false };
      const largeBlob = lb?.write ? { written: true } : lb?.read ? { blob: blobs.get(id) } : (blob ? { supported: true } : undefined);
      return cred(Buffer.from(id, 'base64'), prfResults, largeBlob);
    },
  };
  return a;
}
const base = (a, s) => ({ space: 'Work', rpId: 'app.example', credentials: a, storage: s });

test('a passkey gives the password back, and what is stored does not contain it', async () => {
  const a = authenticator(), s = storage();
  await P.add({ ...base(a, s), password: 'SECRET-PASSWORD' });
  assert.equal(await P.open(base(a, s)), 'SECRET-PASSWORD');
  assert.ok(!JSON.stringify([...s.m]).includes('SECRET-PASSWORD'));
  assert.equal(P.record('Other', s), null, 'a record belongs to one space');
});

test('some passkeys give the key only on a second touch', async () => {
  const a = authenticator({ prfOnCreate: false }), s = storage();
  await P.add({ ...base(a, s), password: 'pw' });
  assert.equal(a.asked, 1);
  assert.equal(await P.open(base(a, s)), 'pw');
});

test('a passkey without PRF opens the space on this device; a passkey-only space still needs one that can make a key', async () => {
  const s = storage(), a = authenticator({ prf: false });
  const id = await P.add({ ...base(a, s), password: 'pw' });
  assert.equal(P.record('Work', s).keys[0].mode, 'device');
  assert.equal(await P.open(base(a, s)), 'pw');
  await P.prove({ ...base(a, s), password: 'pw', id });
  assert.equal(P.locks('Work', s), false, 'this device keeps a copy of the key, so it is not passkey-locked');

  const only = storage();
  await assert.rejects(P.add({ ...base(authenticator({ prf: false }), only), password: 'pw', only: true }), (e) => e.code === 'NO_PRF');
  assert.equal(P.record('Work', only), null);
  assert.equal(only.m.size, 0);
});

test('a passkey without PRF that carries a blob opens the space on another device too', async () => {
  const s1 = storage(), s2 = storage(), a = authenticator({ prf: false, blob: true });
  await P.add({ ...base(a, s1), password: 'pw' });
  assert.equal(P.record('Work', s1).keys[0].mode, 'blob');
  const imported = P.importRecord('Work', P.exportRecord('Work', s1), s2);
  assert.equal(imported, 1);
  assert.equal(await P.open(base(a, s2)), 'pw');
});

test('two passkeys each open it; a removed one no longer does', async () => {
  const a = authenticator(), s = storage();
  const first = await P.add({ ...base(a, s), password: 'pw' }), second = await P.add({ ...base(a, s), password: 'pw', label: 'Key 2' });
  for (const id of [first, second]) { a.pick = id; assert.equal(await P.open(base(a, s)), 'pw'); }
  P.remove('Work', first, s); a.pick = first;
  await assert.rejects(P.open(base(a, s)), /does not belong/);
  P.remove('Work', second, s);
  assert.equal(P.record('Work', s), null); assert.equal(s.m.size, 0);
});

test('a record that was altered, or moved to another space, opens nothing', async () => {
  const a = authenticator(), s = storage();
  await P.add({ ...base(a, s), password: 'pw' });
  s.setItem('eodb-passkey:Other', s.getItem('eodb-passkey:Work'));
  await assert.rejects(P.open({ ...base(a, s), space: 'Other' }), (e) => e.code === 'WRONG_PASSKEY');
});

test('saying no at the prompt gives nothing', async () => {
  const s = storage();
  await P.add({ ...base(authenticator(), s), password: 'pw' });
  await assert.rejects(P.open(base(authenticator({ refuse: true }), s)), (e) => e.name === 'NotAllowedError');
});

// the page offers passkeys, and "Lock when I step away", only for a space that has a password: the engine has to say which it is
test('an open space says whether it has a password', async () => {
  const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
  for (const [passphrase, mode] of [['a long test password', 'passphrase'], [undefined, 'device']]) {
    const backend = B.memoryBackend(), blobBackend = B.memoryBackend();
    for (let i = 0; i < 2; i++) {   // when made, and when opened again
      const space = await openSpace({ name: 'eodb', backend, blobBackend, cells, passphrase, iterations: 1000, autosync: false });
      assert.equal(space.report().keymode, mode);
      await space.settle(); space.close();
    }
  }
});

// A passkey that has opened the space is what locks it: only then is the device's kept copy thrown away, so nobody is left with a passkey that was never tried.
test('a passkey locks a space only once it has opened it; one that cannot give the key back is removed', async () => {
  const a = authenticator(), s = storage();
  const id = await P.add({ ...base(a, s), password: 'pw' });
  assert.equal(P.locks('Work', s), false, 'made, not yet tried');
  await P.prove({ ...base(a, s), password: 'pw', id });
  assert.equal(P.locks('Work', s), true);
  P.remove('Work', id, s); assert.equal(P.locks('Work', s), false);

  const bad = storage(), made = await P.add({ ...base(a, bad), password: 'pw' });
  await assert.rejects(P.prove({ ...base(authenticator({ refuse: true }), bad), password: 'pw', id: made }), (e) => e.name === 'NotAllowedError');
  assert.equal(P.record('Work', bad), null);
});
