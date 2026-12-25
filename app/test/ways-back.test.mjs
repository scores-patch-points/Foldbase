// A way back in that a person saved goes on working through what they do every day: a device taken off, sharing stopped, a backup place changed. The copies this app can write again it is told to;
// one it cannot, it says so.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const opened = [], relays = []; after(async () => { for (const s of opened) try { s.close(); } catch (e) { /* closed */ } for (const r of relays) await r.close(); });
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...x }); opened.push(s); return s; };
const relay = async () => { const r = await startRelay({ port: 0 }); relays.push(r); return `relay:${r.url}`; };
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) { await x.settle(); await x.syncOnce(); } };
const write = async (s, id) => { s.append('row+', { tb: 't1', id }); await s.settle(); };
const sees = (s, id) => s.view().some((e) => e.op === 'row+' && e.body.id === id && e.ok);
async function kept() {
  const routes = [await relay()], maker = await open(); maker.append('ws+', { id: 'w1', name: 'F' }); maker.append('tb+', { id: 't1', ws: 'w1', name: 'T' }); await write(maker, 'old');
  const other = await open({ join: await maker.ownLink({ routes, refreshable: true }) }); await sync(maker, other, maker);
  await maker.rememberKept({ seed: 'aa', lock: 'KL1:bb', label: 'mine', role: 'Administrator' }); await maker.keptRefreshed();
  assert.equal((await maker.rotationState()).refresh.length, 0, 'control: nothing to write again yet');
  return { routes, maker, other };
}
/** what turnCheck does with what it is told, and then a new device with only that */
async function comesBack(maker, routes) {
  const s = await maker.rotationState(); assert.equal(s.refresh.length, 1, 'the saved way in is to be written again');
  const link = await maker.ownLink({ routes, refreshable: true }); await maker.keptRefreshed(); await write(maker, 'new'); await sync(maker);
  const back = await open({ join: link }); await sync(back); assert.ok(sees(back, 'old') && sees(back, 'new'), 'it opens what was there and what is new'); back.append('row+', { tb: 't1', id: 'mine' }); await back.settle(); await sync(back, maker); assert.ok(sees(maker, 'mine'), 'and it may write');
}
test('a device is taken off', async () => { const { maker, other, routes } = await kept(); await maker.removeDevices([other.devicePub]); await comesBack(maker, routes); });
test('sharing is stopped', async () => { const { maker, routes } = await kept(); await maker.stopSharing(); await comesBack(maker, routes); });
test('the backup place is changed, and the old one asked to forget', async () => {
  const { maker, routes } = await kept(), next = await relay(); await maker.addRoute(next, routes); await sync(maker); await maker.removeRoute(routes[0], { erase: true }); await comesBack(maker, [next]);
});
test('a copy saved where it cannot be written again is told of, until it is saved again', async () => {
  const { maker, other, routes } = await kept(); await maker.ownLink({ routes }); assert.equal((await maker.rotationState()).copyOld, false);
  await maker.removeDevices([other.devicePub]); assert.equal((await maker.rotationState()).copyOld, true);
  await maker.ownLink({ routes, refreshable: true }); assert.equal((await maker.rotationState()).copyOld, true, 'another way in does not mend that copy');
  await maker.ownLink({ routes }); assert.equal((await maker.rotationState()).copyOld, false);
});

// The device that made the Foldbase is gone and the person came back by their own way in. Nobody can make a new grant or a new key then, but the way in they used can be passed on: the next loss is not the end.
test('a device opened by a recovery key can save another, and a backup, with the first device gone', async () => {
  const { routes, maker, other } = await kept(); assert.equal(maker.ownWay, false); maker.close();
  assert.equal(other.ownWay, true); await write(other, 'since');
  const link = await other.ownLink({ routes, refreshable: true }); await sync(other);
  const file = await other.exportFile({ password: 'a long enough one', own: true, routes }); assert.equal(file.forNew, true); other.close();
  const third = await open({ join: link }); await sync(third); assert.ok(sees(third, 'old') && sees(third, 'since')); assert.equal(third.ownWay, true);
  await write(third, 'third'); await sync(third); const fourth = await open({ join: await third.ownLink({ routes }) }); await sync(fourth); assert.ok(sees(fourth, 'third'), 'and what it writes counts');
});
test('a backup such a device made is told of once the maker changes the key, until it is made again', async () => {
  const { routes, maker, other } = await kept(), file = () => other.exportFile({ password: 'a long enough one', own: true, routes }); await file(); assert.equal(await other.rotationState(), null);
  await maker.rotateKeys(); await sync(maker, other); assert.equal(other.ownWay, true); assert.equal((await other.rotationState()).copyOld, true);
  await file(); assert.equal(await other.rotationState(), null);
});
test('Back up now still makes a file after the key has changed, from the page that made one before', async () => {
  const { maker } = await kept(), el = () => ({ setAttribute() {}, append() {}, click() {}, remove() {} }), had = globalThis.document, url = URL.createObjectURL; globalThis.document = { createElement: el, body: { append() {} } }; URL.createObjectURL = () => 'blob:x';
  try {
    const { save } = await import('../portable/open.mjs'), one = await save(maker); await maker.rotateKeys(); const two = await save(maker);
    assert.equal(two.key, one.key); assert.equal(two.fresh, true);
  } finally { globalThis.document = had; URL.createObjectURL = url; }
});
test('someone let in by a share link, or a ten-minute code, has no way in to pass on', async () => {
  const { routes, maker } = await kept(), guest = await open({ join: await maker.share({ routes, edit: true }) }), phone = await open({ join: await maker.deviceLink({ routes, name: 'Phone' }) }); await sync(guest, phone, maker, guest, phone);
  for (const s of [guest, phone]) { assert.equal(s.ownWay, false); await assert.rejects(s.ownLink({ routes }), /made this Foldbase/); await assert.rejects(s.exportFile({ password: 'a long enough one', own: true }), /made the space/); }
});
test('a way in saved by such a device is written again after the maker changes the key, and said to be dead once the maker takes it back', async () => {
  const { routes, maker, other } = await kept(); await other.ownLink({ routes, refreshable: true }); await other.rememberKept({ seed: 'cc', lock: 'KL1:dd' });
  const third = await open({ join: await maker.ownLink({ routes, refreshable: true }) }); await sync(third, maker, third);
  await maker.rotateKeys(); await sync(maker, other); assert.equal((await other.rotationState()).refresh.length, 1);
  const link = await other.ownLink({ routes, refreshable: true }); await other.keptRefreshed(); assert.equal((await other.rotationState()).refresh.length, 0);
  const next = await open({ join: link }); await sync(next); assert.ok(sees(next, 'old')); await sync(maker, next, maker);
  await maker.removeDevices([third.devicePub]); await sync(maker, other, maker, other);
  assert.equal(other.ownWay, false); const s = await other.rotationState(); assert.deepEqual([s.copyOld, s.refresh.length], [true, 0]);
});
test('a box a relay let go of is written again; one that cannot be read is left as it is, and one not written stays due', async () => {
  const { maker } = await kept(), due = async () => (await maker.rotationState()).refresh.length; let asked = 0;
  await maker.lookAtKept(async () => { asked++; return false; }); assert.deepEqual([asked, await due()], [0, 0], 'just written: not asked yet');
  await maker.lookAtKept(async () => { throw new Error('no answer'); }, 0); assert.equal(await due(), 0);
  await maker.lookAtKept(async () => true, 0); assert.equal(await due(), 0);
  await maker.lookAtKept(async () => false, 0); assert.equal(await due(), 1); assert.equal((await maker.rotationState()).waysBack, 0, 'and it does not count meanwhile');
  await maker.keptRefreshed((await maker.rotationState()).refresh); assert.equal(await due(), 1);
  await maker.keptRefreshed(); assert.deepEqual([await due(), (await maker.rotationState()).waysBack], [0, 1]);
});
