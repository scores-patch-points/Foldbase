// A link that has ended, on real devices and a real relay. A link carries the space's key, so its end has to be a key change: the person's grant running out stops what they WRITE from counting, and does nothing about what they READ.
// The maker's device makes that change by itself, on its first pass after the end, before it sends anything. "Reads nothing" is asked of the relay with the key the link carries, not of the person's app, which could be any app at all.
// Every "does not read" comes with its controls: the same key read what was written before the end, and a person who stays reads what was written after it.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as C from '../vendor/pharos/carrier.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as N from '../net.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));

// one clock for every device here, which the test moves
const RealDate = Date, HOUR = 3600e3; let offset = 0;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
beforeEach(() => { offset = 0; });

const opened = [], relays = [];
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* already closed */ } } for (const r of relays) await r.close(); globalThis.Date = RealDate; });
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...x }); opened.push(s); return s; };
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) { await x.settle(); await x.syncOnce(); } };
// what is written here is rows of one table, in the database the hour's link is for, so that the person on that link holds and may write the same things
const say = async (s, id) => { s.append('row+', { tb: 't1', id }); await s.settle(); };
const sees = (s, id) => s.view().some((e) => e.op === 'row+' && e.body.id === id && e.ok);
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const keyId = (k) => hex(core.sha256(new TextEncoder().encode(`eodb-keyid/1|${k}`))).slice(0, 32);   // engine.mjs keyId
const keyNow = async (s) => JSON.parse(new TextDecoder().decode(await s._store.getSecret('share'))).key;
const erasOf = async (s) => JSON.parse(new TextDecoder().decode(await s._store.getSecret('share'))).eras || [];
/** every name anyone holding `key` and nothing else (and, if given, some era keys) can read at the relay. A place's names are sealed under its address. */
async function readable(relay, key, eras = []) {
  const sealer = N.nameSealer(key), raw = Object.assign(N.httpCarrier(relay.url, { spaceKey: key }), { routeUri: relay.url }), c = N.segmentCarrier(N.sealedBlobNames(raw, sealer), await N.importKey(key), keyId(key), sealer, { ring: () => Promise.all(eras.map((e) => N.importKey(e[2]))) }), out = new Set();
  for (const n of await c.list()) { if (!C.parseName(n)) continue; const b = await c.get(n).catch(() => null); if (b) for (const e of C.segmentEntries(n, b).ents) if (e.kind === 'row' && e.body) out.add(e.body.id); }
  return out;
}
const anywhere = async (relay, keys, name) => { for (const k of keys) if ((await readable(relay, k)).has(name)) return true; return false; };

/** the maker (whose app is running: it syncs by itself unless the test says otherwise), a person let in for good, and a person let in to one database for an hour */
async function room({ maker: makerOpts = {}, guest: withGuest = true } = {}) {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`];
  const maker = await open(makerOpts);
  maker.append('ws+', { id: 'w1', name: 'First' }); maker.append('tb+', { id: 't1', ws: 'w1', name: 'T1' }); await maker.settle();
  const link = await maker.share({ routes }), hourLink = await maker.share({ routes, scope: { dbs: ['w1'] }, readsAll: true, until: new Date(Date.now() + HOUR).toISOString() });
  const member = await open({ join: link }), guest = withGuest ? await open({ join: hourLink }) : null;
  const all = [maker, member, ...(guest ? [guest] : [])];
  await sync(...all, maker);
  await say(maker, 'while it lasted'); await sync(maker, ...all);
  return { relay, routes, maker, member, guest, link, hourLink, key: parseJoin(hourLink).key, all };
}

test('1. the hour is over: the maker\'s device changes the key before it sends what was written next, and neither the person nor anyone holding the link reads it', async () => {
  const { relay, maker, member, guest, key } = await room({ maker: { autosync: true } });
  assert.ok((await readable(relay, key)).has('while it lasted'), 'control: the key in the link reads what was written while it lasted');
  assert.ok(sees(guest, 'while it lasted'), 'control: and so does the person');
  assert.equal(await keyNow(maker), key, 'control: nothing has ended yet, so nothing has changed');
  offset = 2 * HOUR;
  await say(maker, 'after the end');
  await sync(maker, member, guest);
  const now = await keyNow(maker);
  assert.notEqual(now, key, 'the key changed, with nobody pressing anything');
  assert.ok((await readable(relay, now)).has('after the end'), 'control: what the maker wrote is at the relay, under the new key');
  assert.ok(sees(member, 'after the end'), 'control: the person who stays reads it');
  assert.equal((await readable(relay, key)).has('after the end'), false, 'the key in the link does not open it: it was never sent under that key');
  assert.equal(sees(guest, 'after the end'), false, 'the person\'s app does not have it');
  assert.equal(guest.report().share.removed, true, 'and knows its time is over');
  assert.ok(!maker.devices().some((d) => d.pub === guest.devicePub), 'the person is not in the list of devices any more');
  assert.ok(maker.devices().some((d) => d.pub === member.devicePub), 'the person who stays is');
});

test('2. a link nobody ever opened still carries the key, so its end changes the key too', async () => {
  const { relay, maker, member, key } = await room({ guest: false });
  offset = 2 * HOUR;
  const done = await maker.sweepLeases();
  assert.deepEqual(done.swept, [], 'there is nobody to take out');
  await say(maker, 'after the end'); await sync(maker, member, maker);
  assert.notEqual(await keyNow(maker), key);
  assert.ok(sees(member, 'after the end'), 'control');
  assert.equal(await anywhere(relay, [key], 'after the end'), false);
});

test('3. nothing has ended: nothing moves, however often it is asked', async () => {
  const { maker, member, guest, key } = await room({ maker: { autosync: true } });
  await maker.sweepLeases(); await sync(maker, member, guest);
  assert.equal(await keyNow(maker), key);
  assert.ok(!maker.raw().some((e) => e.kind === 'rekey'));
});

test('4. it is done once: the passes after it change nothing more', async () => {
  const { maker, member, guest } = await room({ maker: { autosync: true } });
  offset = 2 * HOUR;
  await sync(maker, member, guest);
  const made = maker.raw().filter((e) => e.kind === 'rekey').length;
  assert.equal(made, 1);
  offset = 3 * HOUR;
  await sync(maker, member); await maker.sweepLeases(); await sync(maker, member);
  assert.equal(maker.raw().filter((e) => e.kind === 'rekey').length, 1);
});

test('5. a key change for another reason is not for a person whose time is over: removing somebody else, and changing the key with nobody removed', async () => {
  for (const [what, act] of [['removing somebody else', (maker, other) => maker.removeDevices([other.devicePub])], ['changing the key', (maker) => maker.rotateKeys()]]) {
    const { relay, maker, member, guest, link, key } = await room();
    const other = await open({ join: link }); await sync(other, maker, member, guest, maker);
    offset = 2 * HOUR;
    await act(maker, other);
    const now = await keyNow(maker);
    assert.notEqual(now, key, `${what}: control: the key changed`);
    const change = maker.raw().find((e) => e.kind === 'rekey' && e.body.from === keyId(key));
    assert.ok(change.body.wraps[member.devicePub], `${what}: control: the person who stays is given the new key`);
    assert.equal(change.body.wraps[guest.devicePub], undefined, `${what}: the person whose hour is over is not`);
    await say(maker, 'after the end'); await sync(maker, member, guest, maker);
    assert.ok(sees(member, 'after the end'), `${what}: control: the person who stays reads what comes next`);
    assert.equal(await anywhere(relay, [key], 'after the end'), false, `${what}: and the key in the link does not`);
    offset = 0;
  }
});

test('6. someone let in for an hour and later let in for good is not put out when the hour ends', async () => {
  const { maker, member, guest } = await room();
  await maker.letIn(guest.devicePub);
  const newCaps = maker.standing().filter((c) => c.subject === guest.devicePub && !c.until);
  if (!newCaps.length) { assert.equal(await maker.verifyMember(guest.devicePub, await guest.myCode()), true); await maker.leaseTo(guest.devicePub, { scope: ['*'], rights: ['read', 'write'] }); }
  await sync(maker, member, guest, maker);
  offset = 2 * HOUR;
  await maker.sweepLeases();
  await say(maker, 'after the end'); await sync(maker, member, guest, maker, guest);
  assert.ok(maker.devices().some((d) => d.pub === guest.devicePub), 'they are still in the list');
  assert.equal(guest.report().share.removed, false);
  assert.ok(sees(guest, 'after the end'), 'and read what comes next, under the new key');
});

test('7. what the person wrote while their hour lasted stays after they are put out', async () => {
  const { maker, member, guest } = await room();
  await say(guest, 'theirs, in time'); await sync(guest, maker, member, maker);
  assert.ok(sees(maker, 'theirs, in time'), 'control: it counted');
  offset = 2 * HOUR;
  const done = await maker.sweepLeases();
  assert.deepEqual(done.swept, [guest.devicePub]);
  await sync(maker, member);
  assert.ok(sees(maker, 'theirs, in time') && sees(member, 'theirs, in time'));
});

test('8. only an end the maker set, or the end of someone the maker gave the key to, is acted on: a grant a member makes up, already over, moves nothing', async () => {
  const { maker, member, guest, link, key } = await room({ maker: { autosync: true } });
  const linkKey = I.keyFromSeed(A.parseInvite(parseJoin(link).invite).seed), nobody = I.generateKey();
  A.grantCap(member._handle, linkKey, { subject: nobody.pub, writer: `guest.${nobody.pub.slice(0, 8)}.*`, scope: '*', rights: ['read', 'write'], until: new Date(Date.now() - HOUR).toISOString() });
  I.signNew(member._handle, I.keyFromSeed(hex(await member._store.getSecret('device-seed'))), { writer: member._handle.writer });
  await sync(member, maker, member, maker);
  assert.ok(maker.raw().some((e) => e.kind === 'capability' && e.body.subject === nobody.pub), 'control: the grant reached the maker');
  await maker.sweepLeases(); await sync(maker, member, guest);
  assert.equal(await keyNow(maker), key, 'no new key: otherwise any member could end the maker\'s links as often as they liked');
  assert.ok(maker.sharing, 'and the maker\'s link still stands');
  offset = 2 * HOUR;
  await sync(maker, member, guest);
  assert.notEqual(await keyNow(maker), key, 'control: an end the maker did set is acted on');
});

// The key new writing is wrapped under changes on a schedule too (keys/rec-pattern/eras.mjs), and each person who may read is left the new one. Twenty minutes to an era here, so one ends inside the hour.
const ERAS = { everyMs: 20 * 60e3 };

test('9. an era changed while the hour was still running: what is written after the end is shut to the link\'s key and to every era key the person was given', async () => {
  const { relay, maker, member, guest, key } = await room({ maker: { autosync: true, eras: ERAS } });
  offset = 40 * 60e3;
  await sync(maker, member, guest);
  await say(maker, 'under the new era'); await sync(maker, member, guest);
  const given = await erasOf(guest);
  assert.equal(await keyNow(maker), key, 'control: the space key is still the one in the link');
  assert.ok(given.length, 'control: the person was left the new era\'s key');
  assert.ok(sees(guest, 'under the new era'), 'control: and reads what is written under it');
  assert.ok((await readable(relay, key, given)).has('under the new era'), 'control: with that key and the link\'s, so does anyone');
  assert.equal((await readable(relay, key)).has('under the new era'), false, 'control: the link\'s key alone does not');
  offset = 2 * HOUR;
  await say(maker, 'after the end'); await sync(maker, member, guest);
  assert.notEqual(await keyNow(maker), key);
  assert.ok(sees(member, 'after the end'), 'control: the person who stays reads it');
  assert.equal(sees(guest, 'after the end'), false);
  assert.equal((await readable(relay, key, given)).has('after the end'), false, 'and every key the person was ever given does not open it');
});

test('10. someone whose hour is over is not left the next era\'s key, even while the space key is still to change', async () => {
  const { maker, member, guest, key } = await room({ maker: { eras: ERAS } });   // not running by itself, so nothing changes the space key here
  offset = 2 * HOUR;
  await sync(maker);
  await say(maker, 'a new era, the same space key'); await sync(maker, member, guest);
  assert.equal(await keyNow(maker), key, 'control: the space key has not changed');
  assert.equal((await erasOf(maker)).length, 1, 'control: the era has');
  assert.ok((await erasOf(member)).length && sees(member, 'a new era, the same space key'), 'control: the person who stays is left the key and reads');
  assert.deepEqual(await erasOf(guest), [], 'the person whose hour is over is not');
  assert.equal(sees(guest, 'a new era, the same space key'), false);
});
