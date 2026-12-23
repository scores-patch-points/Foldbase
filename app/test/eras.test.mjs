// The epoch key changes on a schedule (keys/rec-pattern/eras.mjs), and not only when a device is removed: what is written afterwards is wrapped under a key the space key does not give, and nothing already
// stored is sealed again or sent again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, joinLink, sha } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import { spaceIdOf, recordName, readEras, keepEras } from '../keys/rec-pattern/eras.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [];
test.after(() => { for (const sp of opened) sp.close(); });
const DAY = 86400e3;
function place() {
  const store = new Map();
  return { store, written: 0,
    list: async () => [...store.keys()], get: async (n) => store.get(n) || null,
    async putNew(n, b) { if (store.has(n)) throw Object.assign(new Error('taken'), { status: 409 }); store.set(n, Uint8Array.from(b)); this.written += b.length; },
    async del(n) { store.delete(n); },
  };
}
/** a world: one place, one clock, devices that open on it */
function world() {
  const shelf = place(), t = { now: Date.parse('2026-01-01T00:00:00Z') };
  const open = async (extra = {}) => { const sp = await openSpace({ name: 'eras', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, adapters: { gdrive: () => shelf }, eras: { everyMs: 7 * DAY, now: () => t.now }, ...extra }); opened.push(sp); return sp; };
  return { shelf, t, open };
}
const rounds = async (n, ...spaces) => { for (let i = 0; i < n; i++) for (const s of spaces) { await s.settle(); await s.syncOnce(); } };
const add = (sp, name) => sp.append('ws+', { id: name, name });
const names = (sp) => sp.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
/** of the log pieces at the place that `known` does not list, how many the space key alone opens */
async function withSpaceKey(shelf, keyHex, known = new Set()) {
  const sealer = N.nameSealer(keyHex), key = await N.importKey(keyHex), out = { opens: 0, shut: 0 };
  for (const [wire, bytes] of shelf.store) {
    if (known.has(wire) || !wire.startsWith('s1/')) continue;
    const name = await sealer.open('seg', N.routeSalt('gdrive:one'), wire); if (!name || !name.endsWith('.seg')) continue;
    if (await N.openBytes(key, 'eodb-seg/1', name, bytes)) out.opens++; else out.shut++;
  }
  return out;
}

test('before the era is over nothing changes; once it is, what is written is shut to the space key alone, and a device that was in reads it', async () => {
  const { shelf, t, open } = world();
  const A = await open(); add(A, 'first');
  const link = await A.share({ routes: ['gdrive:one'] }), key = parseJoin(link).key;
  const G = await open({ join: link });
  await rounds(3, A, G);
  assert.ok(A.devices().every((d) => d.ready), 'control: the other device has a key to be written to with');

  t.now += 6 * DAY; add(A, 'six days in'); await rounds(2, A, G);
  assert.deepEqual(await withSpaceKey(shelf, key).then((x) => x.shut), 0, 'six days in, the space key opens every piece');
  assert.ok(names(G).includes('six days in'));

  t.now += 2 * DAY;
  await A.settle(); await A.syncOnce();
  const before = new Set(shelf.store.keys());
  add(A, 'eight days in'); await A.settle(); await A.syncOnce();
  const after = await withSpaceKey(shelf, key, before);
  assert.ok(after.shut > 0 && after.opens === 0, `what was written after the era ended is shut to the space key (${JSON.stringify(after)})`);
  await rounds(3, G);
  assert.ok(names(G).includes('eight days in'), 'the device that was in reads it');
  add(G, 'and answers'); await rounds(3, G, A);
  assert.ok(names(A).includes('and answers'));
  const theirs = await withSpaceKey(shelf, key, before);
  assert.equal(theirs.opens, 0, 'and it writes under the new era too');
});

test('a change of era seals nothing again: the log and the files at the place are untouched, and what it writes is a record for each other device and one for each file', async () => {
  const { shelf, t, open } = world();
  const A = await open();
  const link = await A.share({ routes: ['gdrive:one'] });
  const G = await open({ join: link });
  for (let i = 0; i < 12; i++) { add(A, `row ${i} ${'x'.repeat(400)}`); await A.settle(); await A.syncOnce(); }
  const file = new Uint8Array(120_000).map((_, i) => (i * 31) & 255);
  A.blobs.put(sha(file), file, 'application/octet-stream'); A.append('file+', { ws: 'w', hash: sha(file), name: 'f.bin', size: file.length, type: 'application/octet-stream', at: 'now' });
  await rounds(3, A, G); await rounds(2, A);
  const was = new Map([...shelf.store].map(([n, b]) => [n, sha(b)])), wrote = shelf.written;
  t.now += 8 * DAY;
  await A.syncOnce();
  for (const [n, h] of was) if (!n.startsWith('key/')) assert.equal(sha(shelf.store.get(n)), h, `${n} is as it was`);
  const fresh = [...shelf.store.keys()].filter((n) => !was.has(n)), byEra = shelf.written - wrote;
  assert.equal(fresh.length, 2, `two small objects: the other device's record, and the file's made again (${fresh.join(', ')})`);
  assert.ok(fresh.every((n) => n.startsWith('key/')));
  assert.ok(byEra < 8_000, `${byEra} bytes`);

  // beside it, what a change of the SPACE key writes on the same place (the older way to rotate)
  const at = shelf.written;
  await A.rotateKeys();
  await rounds(2, A);
  const bySpaceKey = shelf.written - at;
  console.log(`# a change of era wrote ${byEra} bytes; a change of the space key wrote ${bySpaceKey} bytes (12 rows and one 120,000-byte file, one other device)`);
  assert.ok(bySpaceKey > file.length, 'control: a change of the space key sends the file again');
});

test('a link from before the change gives the space key and no more: who joins on it reads the past, and reads on only once the founder has seen them', async () => {
  const { t, open } = world();
  const A = await open(); add(A, 'the past');
  const old = await A.share({ routes: ['gdrive:one'], until: null });   // as links were before they ended
  await rounds(2, A);
  assert.equal(parseJoin(old).eras, undefined);
  t.now += 1; await rounds(1, A);
  t.now += 8 * DAY;
  await A.settle(); await A.syncOnce();
  add(A, 'after the change'); await A.settle(); await A.syncOnce();

  const late = await open({ join: old });
  await rounds(2, late);
  assert.ok(names(late).includes('the past'));
  assert.ok(!names(late).includes('after the change'), 'the founder has not seen this device: the space key alone does not open what came after');
  await rounds(3, A, late);
  assert.ok(names(late).includes('after the change'), 'once the founder has left it a record, it reads on');
});

test('a link made after the change carries the eras, so who joins on it reads everything with nobody else awake', async () => {
  const { t, open } = world();
  const A = await open(); add(A, 'the past');
  await A.share({ routes: ['gdrive:one'] });
  await rounds(2, A);
  t.now += 8 * DAY;
  await A.settle(); await A.syncOnce();
  add(A, 'after the change'); await A.settle(); await A.syncOnce();
  const fresh = await A.share({ routes: ['gdrive:one'] });
  assert.equal(readEras(parseJoin(fresh).eras).length, 1);
  const late = await open({ join: fresh });
  await rounds(2, late);
  assert.ok(names(late).includes('the past') && names(late).includes('after the change'));
});

test('after a device is removed nothing is wrapped under an era it holds', async () => {
  const { shelf, t, open } = world();
  const A = await open();
  const link = await A.share({ routes: ['gdrive:one'] });
  const G = await open({ join: link }), H = await open({ join: link });
  await rounds(3, A, G, H);
  t.now += 8 * DAY;
  await rounds(1, A); add(A, 'while both were in'); await rounds(3, A, G, H);
  assert.ok(names(G).includes('while both were in') && names(H).includes('while both were in'));
  const held = (await A.share({ routes: ['gdrive:one'] })), eras = readEras(parseJoin(held).eras);
  assert.equal(eras.length, 1);
  await A.removeDevices([H.devicePub]);
  await rounds(3, A, G);
  const before = new Set(shelf.store.keys());
  add(A, 'after the removal'); await rounds(3, A, G);
  assert.ok(names(G).includes('after the removal'), 'the device that stayed reads on');
  assert.ok(names(G).includes('while both were in'), 'and keeps what was wrapped under the old era');
  const now = parseJoin(await A.share({ routes: ['gdrive:one'] })).key, sealer = N.nameSealer(now), eraKey = await N.importKey(eras[0][2]);
  let seen = 0;
  for (const [wire, bytes] of shelf.store) {
    if (before.has(wire) || !wire.startsWith('s1/')) continue;
    const name = await sealer.open('seg', N.routeSalt('gdrive:one'), wire); if (!name || !name.endsWith('.seg')) continue;
    seen++; assert.equal(await N.openBytes(eraKey, 'eodb-seg/1', name, bytes), null, `${name} is not under the era the removed device holds`);
  }
  assert.ok(seen > 0, 'control: something was written after the removal');
});

test('a device with no key to be written to holds the change back', async () => {
  const kept = [], t = { now: 1000 }, share = { key: 'ab'.repeat(32) };
  let ready = false;
  const e = keepEras({
    log: 'x', me: 'f'.repeat(64), share: () => share, keep: async (f) => { Object.assign(share, f); kept.push(f); }, everyMs: 10, now: () => t.now,
    founder: { secret: () => 'seed', sign: () => 'sig', devices: () => [{ pub: 'a'.repeat(64), box: null, ready }] },
    verify: () => true, openWrap: async () => '', wrapTo: async () => ({}), wrapFields: (w) => w, importKey: N.importKey, sealed: N.sealedCarrier,
  });
  await e.before([]); t.now += 100; await e.before([]);
  assert.deepEqual(e.forLink(), []);
  ready = true; await e.before([]);
  assert.equal(e.forLink().length, 1);
  assert.equal(e.forLink()[0][0], spaceIdOf(share.key));
});

test('a record that the account key did not sign gives a device nothing', async () => {
  const shelf = place(), key = 'ab'.repeat(32), me = 'c'.repeat(64), share = { key }, carrier = N.sealedCarrier(shelf, await N.importKey(key), { aad: 'eodb-era/1' });
  const forged = [[spaceIdOf(key), 1, 'dd'.repeat(32), 1]], body = Buffer.from(JSON.stringify(forged)).toString('hex');
  await carrier.putNew(recordName(key, me, 1), new TextEncoder().encode(JSON.stringify({ v: 1, wrap: { ct: body }, sig: 'not it' })));
  for (const signed of [false, true]) {
    const e = keepEras({ log: 'x', me, share: () => share, keep: async (f) => { Object.assign(share, f); }, verify: () => signed, openWrap: async (w) => w.ct, wrapTo: async () => ({}), wrapFields: (w) => w, importKey: N.importKey, sealed: N.sealedCarrier });
    assert.equal(await e.after([{ uri: 'u', raw: shelf }], null), signed);
    assert.equal(e.forLink().length, signed ? 1 : 0, signed ? 'control: with the signature it is taken' : 'without it nothing is kept');
  }
});

test('a link carries eras in both of its forms and an older reading of it still parses', () => {
  const eras = [['ab'.repeat(16), 1, 'cd'.repeat(32), 5]], base = { space: 's', routes: ['relay:http://x'], key: 'ab'.repeat(32), root: 'cd'.repeat(32), keys: [] };
  const odd = JSON.parse(Buffer.from(joinLink({ ...base, invite: `pharos-invite:1:${Buffer.from(JSON.stringify({ log: 'other', seed: 'ab'.repeat(32), pub: 'cd'.repeat(32), writer: 'guest.*', scope: ['*'], rights: ['read'], until: null })).toString('base64url')}`, eras }).slice(12), 'base64url').toString());
  assert.deepEqual(odd.eras, eras);
  const usual = joinLink({ ...base, invite: `pharos-invite:1:${Buffer.from(JSON.stringify({ log: 's', seed: 'ab'.repeat(32), pub: 'cd'.repeat(32), writer: 'guest.*', scope: ['*'], rights: ['read', 'write'], until: null })).toString('base64url')}`, eras });
  assert.ok(usual.startsWith('eodb-join:2:'));
  assert.deepEqual(parseJoin(usual).eras, eras); assert.deepEqual(parseJoin(usual).keys, []);
});
