// A link that ends, on real devices and a real relay: the engine, its admission, its signing and what each device shows. The rule itself is in grant-dates.test.mjs.
// The person who was let in for an hour needs no special software for the first attack: they set their clock back and type. For the second they run a modified client.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as C from '../vendor/pharos/carrier.mjs';
import * as N from '../net.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));

// one clock for every device here, which the test moves. `at(ms, what)` runs `what` with the clock showing something else, as on a device whose owner changed it.
const RealDate = Date, MIN = 60e3, HOUR = 3600e3; let offset = 0;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
const at = async (ms, what) => { const was = offset; offset = ms; try { return await what(); } finally { offset = was; } };
beforeEach(() => { offset = 0; });

const opened = [], relays = [];
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); globalThis.Date = RealDate; });
const open = async (x = {}, b = {}) => { const s = await openSpace({ name: 'x', backend: b.backend || B.memoryBackend(), blobBackend: b.blobBackend || B.memoryBackend(), cells, autosync: false, ...x }); opened.push(s); return s; };
const sync = async (...s) => { for (let i = 0; i < 3; i++)   // a signature the maker's device makes in one pass goes out in its next
  for (const x of s) await x.syncOnce(); };
const rows = (s) => s.viewAll().filter((e) => e.op === 'row+').map((e) => e.body.id).sort();
const write = async (s, id) => { s.append('row+', { tb: 't1', id }); await s.settle(); };
const entryOf = (s, id) => s.raw().find((e) => e.kind === 'row' && e.body && e.body.id === id);
const relayOf = (j) => j.routes[0].slice('relay:'.length);
const signers = (s, id) => s.raw().filter((e) => e.kind === 'signature' && e.body.ids.includes(id)).map((e) => e.body.key);

/** the maker, a person let in for good, and a person let in to one database for an hour */
async function room() {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`];
  const kept = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }, maker = await open({}, kept);
  maker.append('ws+', { id: 'w1', name: 'First' }); maker.append('tb+', { id: 't1', ws: 'w1', name: 'T1' }); await maker.settle();
  const link = await maker.share({ routes }), hourLink = await maker.share({ routes, scope: { dbs: ['w1'] }, readsAll: true, until: new Date(Date.now() + HOUR).toISOString() });
  const member = await open({ join: link }), guest = await open({ join: hourLink });
  await sync(maker, member, guest, maker);
  return { relay, routes, kept, maker, member, guest, link, hourLink };
}

test('1. while the hour lasts, what the guest writes reaches the maker and the other people, as it always did', async () => {
  const { maker, member, guest } = await room();
  await write(guest, 'in-time'); await sync(guest, maker, member);
  assert.deepEqual(rows(maker), ['in-time'], 'the maker sees it');
  assert.deepEqual(rows(member), ['in-time'], 'and so does the other person');
  const e = entryOf(maker, 'in-time');
  assert.ok(signers(member, e.id).includes(maker.devicePub), 'because the maker\'s device signed for it, and that signature travelled');
  assert.ok(!signers(member, e.id).includes(member.devicePub), 'the other person\'s device signed nothing for it');
});

test('2. THE BUG: the hour is over. The guest sets their clock back and writes. Nobody else gets the row, however often they sync, reopen or join', async () => {
  const r = await room(), { member, guest, link } = r;
  let { maker } = r;
  await write(guest, 'in-time'); await sync(guest, maker, member);
  offset = 2 * HOUR;
  await at(10 * MIN, () => write(guest, 'backdated'));
  const lie = entryOf(guest, 'backdated');
  assert.ok(Date.parse(lie.at) < Date.now() - HOUR, 'control: the entry says it was written inside the hour');
  await sync(guest, maker, member, guest, maker, member);
  assert.ok(rows(guest).includes('backdated'), 'control: it was really written, and is on the guest\'s own screen');
  assert.ok(entryOf(maker, 'backdated'), 'control: and it really reached the maker\'s device');
  assert.deepEqual(rows(maker), ['in-time'], 'the maker does not get it');
  assert.deepEqual(rows(member), ['in-time'], 'nor does the other person');
  assert.equal((maker.verify().uncounted.find((u) => u.id === lie.id) || {}).why, A.NOT_SEEN);
  assert.ok(!signers(maker, lie.id).includes(maker.devicePub), 'and the maker\'s device did not sign for it');

  maker.close(); maker = await open({}, r.kept);
  assert.deepEqual(rows(maker), ['in-time'], 'still not after the maker reopens the app');
  const newcomer = await open({ join: link });
  await sync(newcomer, maker, newcomer);
  assert.deepEqual(rows(newcomer), ['in-time'], 'and someone who joins afterwards gets what was written in time, and not the rest');
});

test('3. a modified client writes in the OTHER person\'s name, with the key from its ended link. Their app does not sign it for them', async () => {
  const { maker, member, guest, hourLink } = await room();
  await write(guest, 'in-time'); await sync(guest, maker, member);
  offset = 2 * HOUR;
  const j = parseJoin(hourLink), linkKey = I.keyFromSeed(A.parseInvite(j.invite).seed), model = entryOf(guest, 'in-time');
  const forged = { ...model, body: { tb: 't1', id: 'forged' }, addr: model.addr.split('in-time').join('forged'), by: member._handle.writer, at: new Date(Date.now() - 110 * MIN).toISOString() };
  forged.id = core.entryId(forged);
  const scratch = core.open(member.logName, { writer: 'guest.deadbeef.t1', store: core.memoryStore(), frame: false });
  core.appendTo(scratch, 's.phr', member.raw());
  const signature = I.signIds(scratch, linkKey, [forged.id]).entry, bytes = core.recordBytes([forged, signature]);
  await N.sealedCarrier(N.httpCarrier(relayOf(j), { spaceKey: j.key }), await N.importKey(j.key)).putNew(`guest.deadbeef.t1/000001-2-${C.hash8(bytes)}.seg`, bytes);
  await sync(member, maker, member, maker);
  assert.ok(!entryOf(member, 'forged') && !entryOf(maker, 'forged'), 'it is not let in: that device did not sign it');
  core.appendTo(member._handle, member._handle.writer + '.phr', [forged, signature]); member.verify(); await member.settle();   // and if a build from before had let it in
  assert.ok(entryOf(member, 'forged'), 'control: it is in the log of the device it names as its writer');
  assert.ok(signers(member, forged.id).includes(linkKey.pub), 'control: with the link key\'s signature on it');
  assert.ok(!signers(member, forged.id).includes(member.devicePub), 'that device does not add its own');
  assert.deepEqual(rows(member), ['in-time']);
  assert.deepEqual(rows(maker), ['in-time']);
  await write(member, 'mine'); await sync(member, maker);
  assert.deepEqual(rows(maker), ['in-time', 'mine'], 'control: what that person really writes is still signed and still arrives');
});
test('4. written in time on a device that was offline, and delivered after the end: it looks exactly like case 2, so it does not arrive', async () => {
  const { maker, member, guest } = await room();
  await write(guest, 'offline');
  offset = 2 * HOUR;
  await sync(guest, maker, member);
  assert.ok(rows(guest).includes('offline'), 'it is still on the guest\'s own device');
  assert.ok(entryOf(maker, 'offline'), 'and held on the maker\'s');
  assert.deepEqual(rows(maker), []);
  assert.deepEqual(rows(member), []);
});

test('5. written in time and seen by another person\'s device first: it waits there until the maker\'s device has seen it, and then shows', async () => {
  const { maker, member, guest } = await room();
  maker.setGate(async () => false); await maker.syncOnce();   // sharing started the maker's own sync loop: the maker is away for now
  await write(guest, 'early'); await sync(guest, member);
  assert.ok(entryOf(member, 'early'), 'control: the other person\'s device holds it');
  assert.deepEqual(rows(member), [], 'and does not show it yet');
  maker.setGate(null); await sync(maker, member);
  assert.deepEqual(rows(maker), ['early']);
  assert.deepEqual(rows(member), ['early']);
});

test('6. a link with no end is untouched: what comes in on it counts with no help, and the maker\'s device adds no signature of its own', async () => {
  const { maker, member } = await room();
  await write(member, 'ordinary'); await sync(member, maker);
  assert.deepEqual(rows(maker), ['ordinary']);
  const e = entryOf(maker, 'ordinary');
  assert.deepEqual(signers(maker, e.id), [member.devicePub]);
  offset = 3 * 365 * 24 * HOUR;
  await write(member, 'years later'); await sync(member, maker);
  assert.deepEqual(rows(maker), ['ordinary', 'years later']);
});
