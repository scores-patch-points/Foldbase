// Adding a password to a space that has none (the owner asked for it on 2026-12-14). A space saved without a password keeps a random device key in
// the same browser storage as its data, and a probe that day (exploratory, one run) found that key's raw bytes in Chromium's IndexedDB files, so a
// copy of the profile opens it. Until this change a password could only be chosen when a space was made.
// Falsifiers: after the change the store opens neither without the password nor with a wrong one, opens with it to the same streams and secrets,
// and nothing left in the backend opens under the old device key, which is gone; a stop before the switch leaves the space as it was, with nothing
// staged left behind; a stop after the switch is finished by the next open; another tab still holding the old key writes nothing and is told; the
// engine keeps its entries, its device and its files, and refuses a second, different password on a change that stopped halfway.
// Also: a write refused before the switch is undone at once; a tab that was not told cannot set a second password over the first; a secret written
// after a stop is the one kept. Controls: before the change the old key opens every chunk and secret (so the check can fail), and the open store
// keeps reading and writing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { nudge } from '../safety-nudge.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const te = new TextEncoder(), td = new TextDecoder(), subtle = globalThis.crypto.subtle;
const IT = 1000;   // PBKDF2 rounds for these tests only, so they run fast; the stores' default is unchanged
const PW = 'correct horse battery';

// ---- the store --------------------------------------------------------------------------------------------------------------------------------------
const aad = (name, stream, seq) => te.encode(`pharos-store/1|${name}|${stream}|${seq}`);   // browser-store.mjs's own binding
const opensUnder = async (aes, name, stream, seq, rec) => { try { await subtle.decrypt({ name: 'AES-GCM', iv: rec.iv, additionalData: aad(name, stream, seq) }, aes, rec.ct); return true; } catch (e) { return false; } };
/** how many chunks and secrets the backend still holds that this key opens */
const openableUnder = async (b, name, aes) => {
  let n = 0;
  for (const s of b.streamsSync()) for (const c of b.chunksSync(s)) if (await opensUnder(aes, name, s, c.seq, c.record)) n++;
  for (const [k, v] of Object.entries(b.metaSync())) if (k.startsWith('secret:') && v && await opensUnder(aes, name, k, 0, v)) n++;
  return n;
};
const text = (st, n) => td.decode(st.read(n, 0));
const fill = async (backend) => {
  const st = await B.openBrowserStore({ name: 's', backend, iterations: IT });
  st.append('alpha', te.encode('one ')); await st.flush();   // two chunks in one stream
  st.append('alpha', te.encode('two')); st.append('beta', te.encode('three')); await st.flush();
  await st.putSecret('seed', new Uint8Array([1, 2, 3])); await st.putSecret('gone', new Uint8Array(0));   // an empty one is how a destroyed file key is kept
  return st;
};
/** a backend that loses power at the first call `at` names: that call and every one after it fail, as a closed tab or a crash would */
const cutAt = (raw, at) => {
  let dead = false; const b = {};
  for (const [k, f] of Object.entries(raw)) b[k] = typeof f !== 'function' ? f : (...a) => { if (dead || at(k, a)) { dead = true; throw new Error('the power went'); } return f(...a); };
  return b;
};

test('a store with no password gets one: it opens only with it, to the same data, and the old device key opens nothing that is left', async () => {
  const b = B.memoryBackend(), st = await fill(b), old = b.metaSync().devicekeys.aes;
  assert.equal(st.report().keymode, 'device');
  assert.equal(await openableUnder(b, 's', old), 5, 'control: before the change the old key opens all three chunks and both secrets');
  const done = await st.addPassphrase(PW);
  assert.deepEqual(done, { finished: true });
  assert.equal(st.report().keymode, 'passphrase');
  assert.equal(text(st, 'alpha'), 'one two', 'control: the open store still reads');
  st.append('beta', te.encode(' four')); await st.flush();   // and writes, now under the new key
  assert.deepEqual([...await st.getSecret('seed')], [1, 2, 3]);
  st.close();

  assert.equal(b.metaSync().devicekeys, undefined, 'the device key is gone');
  assert.equal(await openableUnder(b, 's', old), 0, 'nothing left opens under the old key');
  assert.ok(!Object.keys(b.metaSync()).some((k) => k.startsWith('rekey')), 'nothing staged is left behind');
  await assert.rejects(B.openBrowserStore({ name: 's', backend: b, iterations: IT }), { code: 'NEEDS_PASSPHRASE' });
  await assert.rejects(B.openBrowserStore({ name: 's', backend: b, passphrase: 'wrong horse battery', iterations: IT }), { code: 'WRONG_PASSPHRASE' });
  const again = await B.openBrowserStore({ name: 's', backend: b, passphrase: PW });
  assert.deepEqual(again.list(), ['alpha', 'beta']);
  assert.equal(text(again, 'alpha'), 'one two'); assert.equal(text(again, 'beta'), 'three four');
  assert.deepEqual([...await again.getSecret('seed')], [1, 2, 3]); assert.equal((await again.getSecret('gone')).length, 0);
  assert.deepEqual(again.report().damaged, []); assert.deepEqual(again.report().gaps, []);
  again.close();
});

test('it is refused where it does not belong, and nothing changes: no password, a store that has one, a backend that cannot remove', async () => {
  const b = B.memoryBackend(), st = await fill(b);
  await assert.rejects(st.addPassphrase(''), { code: 'NEEDS_PASSPHRASE' });
  st.close();
  const { deleteStream, deleteMeta, metaKeys, ...cannot } = b;   // a backend written before this change
  assert.equal(typeof deleteStream, 'function', 'control: the memory backend can');
  const old = await B.openBrowserStore({ name: 's', backend: cannot, iterations: IT });
  await assert.rejects(old.addPassphrase(PW), { code: 'NO_REKEY' });
  assert.equal(old.report().keymode, 'device'); assert.ok(b.metaSync().devicekeys, 'the device key is still there'); old.close();
  const p = await B.openBrowserStore({ name: 'p', backend: B.memoryBackend(), passphrase: PW, iterations: IT });
  await assert.rejects(p.addPassphrase('another horse battery'), { code: 'HAS_PASSPHRASE' });
  p.close();
});

test('a stop before the switch leaves the space as it was, with nothing staged left behind', async () => {
  const raw = B.memoryBackend(); (await fill(raw)).close();
  const before = { streams: raw.streamsSync().sort(), meta: Object.keys(raw.metaSync()).sort() };
  const st = await B.openBrowserStore({ name: 's', backend: cutAt(raw, (k, a) => k === 'putMeta' && a[0] === 'keymode'), iterations: IT });
  await assert.rejects(st.addPassphrase(PW), /the power went/);
  assert.equal(st.report().keymode, 'device', 'the open store did not switch');
  st.close();
  assert.ok(raw.streamsSync().length > before.streams.length, 'control: the copies under the new key were staged when the power went');
  const again = await B.openBrowserStore({ name: 's', backend: raw, iterations: IT });   // the power is back: it opens as before, with no password
  assert.equal(again.report().keymode, 'device');
  assert.equal(text(again, 'alpha'), 'one two'); assert.deepEqual([...await again.getSecret('seed')], [1, 2, 3]);
  assert.deepEqual(raw.streamsSync().sort(), before.streams, 'the staged copies are gone');
  assert.deepEqual(Object.keys(raw.metaSync()).sort(), before.meta, 'and so is everything staged beside the data');
  assert.deepEqual(again.report().damaged, []);
  again.close();
});

test('a stop after the switch is finished by the next open: the password holds, the old key and the old copies go', async () => {
  const raw = B.memoryBackend(); (await fill(raw)).close();
  const old = raw.metaSync().devicekeys.aes;
  const st = await B.openBrowserStore({ name: 's', backend: cutAt(raw, (k) => k === 'deleteStream'), iterations: IT });
  const done = await st.addPassphrase(PW);
  assert.deepEqual(done, { finished: false }, 'the password is set; clearing the old copies did not finish');
  assert.equal(st.report().keymode, 'passphrase');
  st.close();
  assert.ok(await openableUnder(raw, 's', old) > 0, 'control: the old copies were still there when the power went');
  await assert.rejects(B.openBrowserStore({ name: 's', backend: raw, iterations: IT }), { code: 'NEEDS_PASSPHRASE' });
  const again = await B.openBrowserStore({ name: 's', backend: raw, passphrase: PW });
  assert.equal(text(again, 'alpha'), 'one two'); assert.deepEqual([...await again.getSecret('seed')], [1, 2, 3]);
  assert.equal(raw.metaSync().devicekeys, undefined);
  assert.equal(await openableUnder(raw, 's', old), 0, 'the next open removed what the old key opens');
  assert.ok(!Object.keys(raw.metaSync()).some((k) => k.startsWith('rekey')));
  assert.deepEqual(again.report().damaged, []);
  again.close();
});

test('another tab that still holds the old key writes nothing once the password is set, and is told', async () => {
  const b = B.memoryBackend(), one = await fill(b), two = await B.openBrowserStore({ name: 's', backend: b, iterations: IT });
  let told = 0; two.onRekeyed(() => told++);
  await one.addPassphrase(PW);
  const streams = b.streamsSync().length;
  two.append('gamma', te.encode('late'));
  await assert.rejects(two.flush(), { code: 'REKEYED' });
  assert.equal(b.streamsSync().length, streams, 'nothing was written under the old key');
  assert.equal(told, 1); assert.equal(two.report().retired, true);
  await two.refresh(); assert.equal(told, 1, 'told once');
  one.close(); two.close();
});

// The three below were added after a mutation check (2026-12-14) in which the tests above stayed green with each of these parts of the change taken
// out: the undo at the moment a write fails before the switch, the check that another tab has not already set a password, and the removal of a
// staged secret that a newer write replaces after a stop. cutAt cannot show them, because it fails every call after the cut, so the undo and the
// newer write never reach the backend; failOnce fails one call only, as a full disk or a refused write would, and the backend goes on working.
/** a backend that refuses one call, the first that `at` names, and works before and after it */
const failOnce = (raw, at) => {
  let spent = false; const b = {};
  for (const [k, f] of Object.entries(raw)) b[k] = typeof f !== 'function' ? f : (...a) => { if (!spent && at(k, a)) { spent = true; throw new Error('the disk is full'); } return f(...a); };
  return b;
};

test('a write refused before the switch is undone at once, and the same open store can try again without leaving anything behind', async () => {
  const raw = B.memoryBackend(); (await fill(raw)).close();
  const before = { streams: raw.streamsSync().sort(), meta: Object.keys(raw.metaSync()).sort() };
  const st = await B.openBrowserStore({ name: 's', backend: failOnce(raw, (k, a) => k === 'putMeta' && a[0] === 'keymode'), iterations: IT });
  await assert.rejects(st.addPassphrase(PW), /the disk is full/);
  assert.deepEqual(raw.streamsSync().sort(), before.streams, 'the staged copies are gone before the store is closed or opened again');
  assert.deepEqual(Object.keys(raw.metaSync()).sort(), before.meta, 'and so is everything staged beside the data');
  assert.equal(text(st, 'alpha'), 'one two', 'control: the open store still reads');
  assert.deepEqual(await st.addPassphrase(PW), { finished: true }, 'the same store tries again');
  assert.equal(raw.streamsSync().length, 2, 'one stream for each of alpha and beta, nothing orphaned by the first try');
  st.close();
  const again = await B.openBrowserStore({ name: 's', backend: raw, passphrase: PW });
  assert.equal(text(again, 'alpha'), 'one two'); assert.equal(text(again, 'beta'), 'three');
  assert.deepEqual(again.report().damaged, []);
  again.close();
});

test('another tab that has not heard of the password cannot set its own over it: refused, and the first password and what was written under it hold', async () => {
  const b = B.memoryBackend(), one = await fill(b), two = await B.openBrowserStore({ name: 's', backend: b, iterations: IT });
  await one.addPassphrase(PW);
  one.append('beta', te.encode(' four')); await one.flush();   // written under the new key after the change
  assert.equal(two.report().retired, false, 'control: the second tab has not been told (no channel in this test)');
  await assert.rejects(two.addPassphrase('another horse battery'), { code: 'REKEYED' });
  one.close(); two.close();
  await assert.rejects(B.openBrowserStore({ name: 's', backend: b, passphrase: 'another horse battery', iterations: IT }), { code: 'WRONG_PASSPHRASE' });
  const again = await B.openBrowserStore({ name: 's', backend: b, passphrase: PW });
  assert.equal(text(again, 'beta'), 'three four', 'what the first tab wrote after the change is still there');
  again.close();
});

test('a secret written after a stop is the one kept: the staged older copy neither answers for it nor replaces it on the next open', async () => {
  const raw = B.memoryBackend(); (await fill(raw)).close();
  const st = await B.openBrowserStore({ name: 's', backend: failOnce(raw, (k, a) => k === 'putMeta' && a[0] === 'secret:seed'), iterations: IT });
  assert.deepEqual(await st.addPassphrase(PW), { finished: false }, 'moving the staged secret into place was refused');
  assert.ok(raw.metaSync()['rekey:secret:seed'], 'control: the staged copy of the secret is still there');
  assert.deepEqual([...await st.getSecret('seed')], [1, 2, 3], 'the staged copy answers until it is replaced');
  await st.putSecret('seed', new Uint8Array([9]));
  assert.deepEqual([...await st.getSecret('seed')], [9]);
  st.close();
  const again = await B.openBrowserStore({ name: 's', backend: raw, passphrase: PW });
  assert.deepEqual([...await again.getSecret('seed')], [9], 'the next open finished the change without putting the older copy back');
  assert.ok(!Object.keys(raw.metaSync()).some((k) => k.startsWith('rekey')));
  again.close();
});

// ---- the engine -------------------------------------------------------------------------------------------------------------------------------------
const opened = [];
test.after(() => { for (const sp of opened) { try { sp.close(); } catch (e) { /* closed by the test */ } } });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (b, extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...b, cells, autosync: false, iterations: IT, ...extra }); opened.push(sp); return sp; };
const add = (s, name) => s.append('ws+', { id: name.replace(/ /g, '-'), name });
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);

test('a space with no password gets one: the same entries, the same device and files, and it opens only with the password', async () => {
  const b = mk(), a = await open(b);
  add(a, 'before'); const bytes = te.encode('a file kept before the password'), h = a.sha(bytes); a.blobs.put(h, bytes, 'text/plain'); await a.settle();
  const pub = a.devicePub;
  assert.equal(a.report().keymode, 'device'); assert.equal(a.report().blobKeymode, 'device');
  assert.deepEqual(await a.addPassword(PW), { finished: true });
  assert.equal(a.report().keymode, 'passphrase'); assert.equal(a.report().blobKeymode, 'passphrase');
  add(a, 'after'); await a.settle();
  const entries = a.report().entries; a.close();
  await assert.rejects(open(b), { code: 'NEEDS_PASSPHRASE' });
  const c = await open(b, { passphrase: PW });
  assert.equal(c.devicePub, pub, 'the same device');
  assert.equal(c.report().entries, entries); assert.deepEqual(names(c), ['before', 'after']);
  assert.equal(td.decode(c.blobs.get(h).bytes), 'a file kept before the password');
  assert.equal(c.report().damaged, 0);
});

test('a change that stopped halfway is finished with the same password and never with another; a destroyed device is refused', async () => {
  const raw = mk(); (await open(raw)).close();
  const b = { backend: raw.backend, blobBackend: cutAt(raw.blobBackend, (k, a) => k === 'putMeta' && a[0] === 'keymode') };
  const a = await open(b);
  await assert.rejects(a.addPassword(PW), /the power went/);
  assert.equal(a.report().keymode, 'passphrase', 'the log took the password'); assert.equal(a.report().blobKeymode, 'device', 'the files did not');
  a.close();
  const c = await open(raw, { passphrase: PW });   // the power is back
  await assert.rejects(c.addPassword('another horse battery'), { code: 'WRONG_PASSPHRASE' });
  assert.equal(c.report().blobKeymode, 'device', 'control: nothing changed');
  assert.deepEqual(await c.addPassword(PW), { finished: true });
  assert.equal(c.report().blobKeymode, 'passphrase'); c.close();
  const d = await open(raw, { passphrase: PW }); assert.equal(d.report().blobKeymode, 'passphrase'); d.close();
  const e = await open(mk()); await e.killSelf('key stolen');
  await assert.rejects(e.addPassword(PW), { code: 'DEAD' });
});

// ---- the nudge --------------------------------------------------------------------------------------------------------------------------------------
test('the nudge asks only for what is missing, and not where another notice already speaks', () => {
  const alone = { keymode: 'device', blobKeymode: 'device', routes: [], devices: 0 };
  assert.deepEqual(nudge(alone), { password: true, backup: true, key: false, copy: false });
  assert.deepEqual(nudge({ ...alone, keymode: 'passphrase', blobKeymode: 'passphrase' }), { password: false, backup: true, key: false, copy: false });
  assert.deepEqual(nudge({ ...alone, blobKeymode: 'device', keymode: 'passphrase' }), { password: true, backup: true, key: false, copy: false }, 'a change that stopped halfway still asks');
  assert.deepEqual(nudge({ ...alone, routes: [{ uri: 'relay:https://r.example' }] }), { password: true, backup: false, key: false, copy: false });
  assert.deepEqual(nudge({ ...alone, devices: 1 }), { password: true, backup: false, key: false, copy: false }, 'another device holds a copy');
  assert.deepEqual(nudge({ ...alone, routes: [{ uri: 'webrtc:x' }, { uri: 'relay:http://localhost', local: true }] }), { password: true, backup: true, key: false, copy: false }, 'a direct link or a local bridge is not a backup');
  const away = { ...alone, routes: [{ uri: 'relay:https://r.example' }] };
  assert.equal(nudge({ ...away, waysBack: 0 }).key, true, 'a locked copy nobody else can open brings nothing back');
  assert.equal(nudge({ ...away, waysBack: 1 }).key, false); assert.equal(nudge({ ...away, waysBack: 0, devices: 1 }).key, false); assert.equal(nudge({ ...alone, waysBack: 0 }).key, false, 'a place first');
  assert.equal(nudge({ ...away, waysBack: 1, copyOld: true }).copy, true);
  for (const quiet of [{ unsaved: true }, { cantSave: true }, { temporary: true }, { mirror: true }, { notNow: true }]) assert.deepEqual(nudge({ ...alone, ...quiet }), { password: false, backup: false, key: false, copy: false }, JSON.stringify(quiet));
});
