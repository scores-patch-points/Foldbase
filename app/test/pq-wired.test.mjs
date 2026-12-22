// The device key agreement is post-quantum for a device made now: pq-wrap.mjs, wired into the engine. Before this, pq-wrap.mjs was built and tested and nothing called it, so every key change and every
// sealed invitation was a P-256 key agreement that a recorded copy would hand to a quantum adversary (QUANTUM.md).
// What is attacked: a new device that still publishes a P-256 key; a key change that still wraps to a hybrid device with P-256; a hybrid wrap that opens where it was not made for, or loses its suite and is read
// as the old kind; a store an older build left behind (its P-256 slots are ignored, never loaded); and the framing `reseal.mjs` reads a wrap by (its constants are repeated there, so this fails if they drift). Exploratory sizes are printed, not asserted.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as PQ from '../keys/con-figure/pq-wrap.mjs';
import { deviceWrap } from '../hyphae/reseal.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = []; let base;
const open = async (o = {}, b = mk()) => { const s = await openSpace({ name: 'home', ...b, cells, autosync: false, ...o }); opened.push(s); return s; };
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const sync = async (...all) => { for (const s of all) { await s.settle(); await s.syncOnce(); } };
const add = (s, n) => s.append('ws+', { id: n.replace(/ /g, '-'), name: n });
const unhex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));   // regex-ok: hex
after(() => { for (const s of opened) s.close(); server.closeAllConnections(); server.close(); });

/** a device whose store an OLDER BUILD left a P-256 box key in (its slots hold bytes of the old shapes). Nothing reads them now: the device makes a hybrid key (PQ-FOLD-2026-12-22.md, F3). */
async function oldBuildDevice() {
  const b = mk(), st = await B.openBrowserStore({ name: 'home', backend: b.backend });
  await st.putSecret('box-private', Uint8Array.from({ length: 138 }, (_, i) => (i * 5 + 3) % 256)); await st.putSecret('box-public', Uint8Array.from({ length: 65 }, (_, i) => i + 4));
  return { b };
}
async function network() {
  if (!base) { await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; }   // one relay for the file: a server listens once
  const routes = [`relay:${base}`], F = await open(); add(F, 'start');
  return { F, routes, link: await F.share({ routes }) };
}
const rekeyOf = (F) => core.entries(F._handle).find((e) => e.kind === 'rekey');

test('a device made now publishes a hybrid (X-Wing) box key, and the others see it as one to write to', async () => {
  const { F, link } = await network(), K = await open({ join: link }); await sync(K, F, K, F);
  assert.ok(PQ.isHybridKey(F.boxPublic) && PQ.isHybridKey(K.boxPublic), 'a device made now has a hybrid key (the falsifier: a P-256 point here)');
  const m = F.members(); assert.equal(m.length, 2, 'the founder and the guest, each with a key to be written to');
  assert.ok(m.every((x) => PQ.isHybridKey(x.box)), 'every key a member sees is hybrid');
});

test('a key change reaches a hybrid device as a hybrid wrap, with no P-256 point in the entry, and the device follows it', async () => {
  const { F, link } = await network(), K = await open({ join: link }), L = await open({ join: link }); await sync(K, L, F, K, L, F);
  assert.ok(F.devices().every((d) => d.ready && PQ.isHybridKey(d.box)));
  const out = await F.removeDevices([F.devices().find((d) => d.pub === L.devicePub).pub]); assert.equal(out.removed, 1); assert.equal(out.kept, 1);
  const { body } = rekeyOf(F), wraps = Object.values(body.wraps);
  assert.equal(wraps.length, 1, 'one device stays, one wrap');
  assert.ok(wraps.every((w) => w.s === 'xw1' && w.eph.length === PQ.KEM.cipherText * 2), 'the wrap is hybrid: a KEM ciphertext of 1120 bytes, not a 65-byte P-256 point');
  add(F, 'after removal'); await sync(F); await sync(K, K);
  assert.ok(names(K).includes('after removal'), 'the device that stays opens the hybrid wrap and reads what follows');
  assert.ok(!names(L).includes('after removal'), 'the removed one does not');
});

test('a wrap made for a key change does not open as a sealed message, and a sealed message of any length opens only for its device', async () => {
  const { F, link } = await network(), K = await open({ join: link }), L = await open({ join: link }); await sync(K, L, F, K, L, F);
  await F.removeDevices([L.devicePub]);
  const wrap = Object.values(rekeyOf(F).body.wraps)[0];
  await assert.rejects(() => K.openSealed(wrap), 'a rekey wrap fed to openSealed is refused: it is bound to what it is for (the space key would otherwise be handed out as a message)');
  const long = 'a link or a mail key is longer than a space key: ' + 'x'.repeat(5000);
  const sealed = await F.sealFor(K.boxPublic, long);
  assert.equal(sealed.s, 'xw1'); assert.equal(await K.openSealed(sealed), long, 'a payload of 5 kB round-trips (pq-wrap used to take 32 bytes and nothing else)');
  await assert.rejects(() => F.openSealed(sealed), 'sealed to K, it does not open for F');
  const flipped = { ...sealed, ct: (sealed.ct[0] === '0' ? '1' : '0') + sealed.ct.slice(1) };
  await assert.rejects(() => K.openSealed(flipped), 'one changed digit and it does not open');
});

test('a hybrid wrap that loses its suite is not read as the old kind: it fails closed', async () => {
  const { F, link } = await network(), K = await open({ join: link }); await sync(K, F, K, F);
  const sealed = await F.sealFor(K.boxPublic, 'hello'), relabelled = { eph: sealed.eph, iv: sealed.iv, ct: sealed.ct };
  await assert.rejects(() => K.openSealed(relabelled), 'without its suite a hybrid wrap is a malformed old one: refused, never opened some other way');
});

test('a device whose store an older build left a P-256 key in makes a hybrid key and is wrapped to like any other: the old slots are never loaded', async () => {
  const { F, link } = await network(), old = await oldBuildDevice();
  const K = await open({ join: link }, old.b), M = await open({ join: link }), L = await open({ join: link }); await sync(K, M, L, F, K, M, L, F);
  assert.ok(PQ.isHybridKey(K.boxPublic) && PQ.isHybridKey(M.boxPublic), 'the device with the old slots published a hybrid key');
  assert.ok(F.devices().every((d) => d.ready), 'every device is ready to receive a key');
  assert.equal((await F.removeDevices([L.devicePub])).removed, 1);
  const wraps = rekeyOf(F).body.wraps;
  assert.equal(wraps[M.devicePub].s, 'xw1'); assert.equal(wraps[K.devicePub].s, 'xw1', 'every wrap is hybrid: there is no older way to write one');
  add(F, 'after removal'); await sync(F); await sync(K, M, K, M);
  assert.ok(names(K).includes('after removal') && names(M).includes('after removal'), 'both read what follows');
});

test('the framing reseal.mjs reads a device wrap by: a hybrid wrap is 1215 bytes and round-trips, and a frame in any other shape (a 157-byte P-256 one) is refused', async () => {
  const { F, link } = await network(), K = await open({ join: link }), M = await open({ join: link }); await sync(K, M, F, K, M, F);
  const secret = Uint8Array.from({ length: 32 }, (_, i) => i * 7 + 1);
  const toHybrid = await deviceWrap(F).to(M.boxPublic)(secret);
  assert.equal(toHybrid.length, 3 + PQ.KEM.cipherText + 12 + 80, '"XW1", the KEM ciphertext, an IV, and 64 characters of key with a 16-byte tag');
  assert.deepEqual(await deviceWrap(M).unwrap(toHybrid), secret);
  assert.equal(await deviceWrap(K).unwrap(toHybrid), null, 'a device that cannot open it says so, and nothing else');
  assert.equal(await deviceWrap(M).unwrap(toHybrid.subarray(0, 600)), null, 'a cut wrap is refused');
  assert.equal(await deviceWrap(M).unwrap(Uint8Array.from({ length: 157 }, (_, i) => (i === 0 ? 4 : i))), null, 'a frame of the old 157-byte shape is refused, not read');
});

test('cost, exploratory (one run, this machine): what a key change writes for a hybrid device', async (t) => {
  const { F, link } = await network(), K = await open({ join: link }), M = await open({ join: link }), L = await open({ join: link }); await sync(K, M, L, F, K, M, L, F);
  await F.removeDevices([L.devicePub]);
  const w = rekeyOf(F).body.wraps, size = (x) => JSON.stringify(x).length;
  t.diagnostic(`rekey wrap as stored (JSON): ${size(w[M.devicePub])} bytes; a hybrid box-key entry carries ${M.boxPublic.length} characters`);
  assert.ok(size(w[M.devicePub]) > 2000, 'the price of the one suite, said and not hidden');
});
