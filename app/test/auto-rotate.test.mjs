// The key changes by itself, and nobody is locked out by it: a device that cannot be given the new key holds the change back and is named; one that was
// away catches up; a saved way back in is refreshed or holds the change; a change cut off part way is finished with the same key.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import * as Turn from '../keys/sig-pattern/auto-rotate.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as A from '../vendor/pharos/access.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const RealDate = Date, DAY = 86400e3; let offset = 0;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
beforeEach(() => { offset = 0; });

const opened = [], relays = [];
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* closed */ } } for (const r of relays) await r.close(); globalThis.Date = RealDate; });
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...x }); opened.push(s); return s; };
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) { await x.settle(); await x.syncOnce(); } };
const say = async (s, id) => { s.append('row+', { tb: 't1', id }); await s.settle(); };
const sees = (s, id) => s.view().some((e) => e.op === 'row+' && e.body.id === id && e.ok);
const shareOf = async (s) => JSON.parse(new TextDecoder().decode(await s._store.getSecret('share')));
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');

async function room(makerOpts = {}) {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`];
  const back = B.memoryBackend(), blobs = B.memoryBackend();
  const maker = await open({ backend: back, blobBackend: blobs, ...makerOpts });
  maker.append('ws+', { id: 'w1', name: 'First' }); maker.append('tb+', { id: 't1', ws: 'w1', name: 'T1' }); await maker.settle();
  const link = await maker.share({ routes, until: null });   // no end date: a link that ends changes the key by itself (link-expiry.test.mjs), and these tests are about the change on a schedule
  const memberBack = B.memoryBackend(), memberBlobs = B.memoryBackend();
  const member = await open({ join: link, backend: memberBack, blobBackend: memberBlobs });
  await sync(maker, member, maker);
  return { relay, routes, maker, member, link, back, blobs, memberBack, memberBlobs };
}
const due = async (maker) => { await maker.maybeRotate(); offset += 31 * DAY; return maker.maybeRotate(); };

test('1. a key that is old enough is changed by itself; the other device follows and keeps reading', async () => {
  const { maker, member } = await room();
  const before = (await shareOf(maker)).key;
  assert.equal((await maker.maybeRotate()).rotated, false, 'control: a new key is not changed');
  const r = await due(maker);
  assert.equal(r.rotated, true);
  assert.notEqual((await shareOf(maker)).key, before);
  await say(maker, 'after'); await sync(maker, member, maker, member);
  assert.ok(sees(member, 'after'));
});

test('2. a device that cannot be given the new key holds the change, is named, and is not dropped', async () => {
  const { maker } = await room();
  const stranger = I.generateKey(), root = I.keyFromSeed(hex(await maker._store.getSecret('root-seed')));
  A.grantCap(maker._handle, root, { subject: stranger.pub, writer: `guest.${stranger.pub.slice(0, 8)}.*`, scope: '*', rights: ['read'] }); await maker.settle(); await maker.syncOnce();
  const before = (await shareOf(maker)).key;
  const r = await due(maker);
  assert.equal(r.rotated, false); assert.equal(r.held, 'not-ready'); assert.equal(r.who.length, 1); assert.equal(r.who[0].pub, stranger.pub);
  await assert.rejects(maker.rotateKeys(), (e) => e.code === 'HELD' && e.who.length === 1);
  assert.equal((await shareOf(maker)).key, before);
});

test('3. a device away over two changes comes back, follows both, and what it wrote meanwhile arrives', async () => {
  const { maker, member, memberBack, memberBlobs } = await room();
  await say(member, 'written while away'); member.close();
  assert.equal((await due(maker)).rotated, true);
  offset += 31 * DAY; assert.equal((await maker.maybeRotate()).rotated, true);
  await say(maker, 'later'); await sync(maker);
  const back = await open({ backend: memberBack, blobBackend: memberBlobs });
  await sync(back, maker, back, maker);
  assert.ok(sees(back, 'later'), 'it reads what was written after both changes');
  assert.ok(sees(maker, 'written while away'));
  assert.equal((await shareOf(back)).key, (await shareOf(maker)).key);
});

test('4. a saved way back in that cannot be renewed holds the change; one that can is renewed and opens the space', async () => {
  const held = await room();
  await held.maker.ownLink({ routes: held.routes });
  offset += 8 * DAY;
  const r = await due(held.maker);
  assert.equal(r.rotated, false); assert.equal(r.held, 'saved-link');

  const { maker, routes } = await room();
  await maker.ownLink({ routes, refreshable: true });
  await maker.rememberKept({ seed: 'aa', lock: 'KL1:bb', label: 'mine', role: 'Administrator' });
  offset += 8 * DAY;
  assert.equal((await due(maker)).rotated, true);
  const state = await maker.rotationState();
  assert.equal(state.refresh.length, 1, 'the saved entries are waiting to be written again');
  const link = await maker.ownLink({ routes, refreshable: true });
  assert.equal(parseJoin(link).key, (await shareOf(maker)).key);
  const fresh = await open({ join: link });
  await say(maker, 'readable'); await sync(maker, fresh, maker, fresh);
  assert.ok(sees(fresh, 'readable'));
  await maker.keptRefreshed();
  assert.equal((await maker.rotationState()).refresh.length, 0);
});

test('5. a link made lately holds the change, so that whoever was just invited is not turned away', async () => {
  const { maker, routes } = await room();
  await maker.maybeRotate(); offset += 29 * DAY; await maker.share({ routes, until: null }); offset += 2 * DAY;
  const r = await maker.maybeRotate();
  assert.equal(r.held, 'recent-link');
  offset += 6 * DAY; assert.equal((await maker.maybeRotate()).rotated, true);
});

test('6. a change cut off after it was told and before this device moved is finished with the same key', async () => {
  const { maker, member, back, blobs } = await room();
  const before = (await shareOf(maker)).key;
  const put = back.putMeta.bind(back); let n = 0;
  back.putMeta = async (k, v) => { if (k === 'secret:share' && ++n === 2) throw new Error('power cut'); return put(k, v); };   // 1st: the key to come is kept; 2nd: the move
  await assert.rejects(maker.rotateKeys(), /power cut/);
  back.putMeta = put; maker.close();
  const again = await open({ backend: back, blobBackend: blobs });
  assert.notEqual((await shareOf(again)).key, before, 'finished at open');
  await say(again, 'after the cut'); await sync(again, member, again, member);
  assert.ok(sees(member, 'after the cut'), 'and the other device is on the same key');
});

test('7. a removal cut off the same way is finished: the device that stays follows, the removed one does not, and new links work', async () => {
  const { maker, member, routes, link, back, blobs } = await room();
  const other = await open({ join: link }); await sync(maker, member, other, maker);
  const put = back.putMeta.bind(back); let n = 0;
  back.putMeta = async (k, v) => { if (k === 'secret:share' && ++n === 2) throw new Error('power cut'); return put(k, v); };
  await assert.rejects(maker.removeDevices([other.devicePub]), /power cut/);
  back.putMeta = put; maker.close();
  const again = await open({ backend: back, blobBackend: blobs });
  await say(again, 'after removal'); await sync(again, member, other, again, member);
  assert.ok(sees(member, 'after removal')); assert.ok(!sees(other, 'after removal'));
  const fresh = await open({ join: await again.share({ routes }) }); await sync(again, fresh, again, fresh);
  assert.ok(sees(fresh, 'after removal'));
});

test('8. devices that share no place that keeps things are not moved to a key they could not be told of', () => {
  const now = 100 * DAY;
  assert.equal(Turn.judge({ keyAt: 0, now, stranded: true }).held, 'no-place');
  assert.equal(Turn.judge({ keyAt: 0, now }).held, null);
});

test('9. a link made only for the screen does not hold the change; one copied or sent does', async () => {
  const { maker, routes } = await room();
  await maker.maybeRotate(); offset += 31 * DAY;
  await maker.share({ routes, quiet: true });
  assert.equal((await maker.rotationState()).held, null);
  maker.linkHandedOut();
  assert.equal((await maker.rotationState()).held, 'recent-link');
});
