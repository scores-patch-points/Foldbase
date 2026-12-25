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
