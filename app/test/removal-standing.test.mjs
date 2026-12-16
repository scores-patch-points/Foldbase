// What a removal does to the people who STAY, on real devices and a real relay: nothing. Each keeps the grants it had, with the same scope, the same rights and the same end date.
// A device that came in by a link holds a grant the link's key signed, and a removal ends every link, so what it held is signed again by the account. These tests hold that it is signed again as it was.
// The founder's own engine is the judge. What a person does with a modified client (write outside the database they were given, or after their time) is done here with the engine's own handle and the device's own key.
// Every "does not count" comes with a control: the same device's write inside what it was given did count, and the refused entry did arrive.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as RS from '../rules-space.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));

// one clock for every device here, which the test moves. `at(ms, what)` runs `what` with the clock showing something else, as on a device whose owner changed it.
const RealDate = Date, MIN = 60e3, HOUR = 3600e3; let offset = 0;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
const at = async (ms, what) => { const was = offset; offset = ms; try { return await what(); } finally { offset = was; } };
beforeEach(() => { offset = 0; });

const opened = [], relays = [];
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* already closed */ } } for (const r of relays) await r.close(); globalThis.Date = RealDate; });
const open = async (x = {}, b = {}) => { const s = await openSpace({ name: 'x', backend: b.backend || B.memoryBackend(), blobBackend: b.blobBackend || B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...x }); opened.push(s); return s; };
const sync = async (...s) => { for (let i = 0; i < 4; i++)   // a signature the maker's device makes in one pass goes out in its next
  for (const x of s) { await x.settle(); await x.syncOnce(); } };
const rows = (s) => s.viewAll().filter((e) => e.op === 'row+' && e.ok).map((e) => e.body.id).sort();
const write = async (s, tb, id) => { s.append('row+', { tb, id }); await s.settle(); };
const entryOf = (s, id) => s.raw().find((e) => e.kind === 'row' && e.body && e.body.id === id);
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const keyOf = async (s) => I.keyFromSeed(hex(await s._store.getSecret('device-seed')));
/** a row in table `tb` as a MODIFIED CLIENT writes it: woven under the device's own name whatever the app would allow, signed with the device's own key, and sent by the device's own sync */
async function forge(s, tb, id, model) {
  const e = s.weaveRaw({ cell: model.cell, kind: model.kind, addr: model.addr.split(model.body.tb).join(tb).split(model.body.id).join(id), body: { tb, id } });
  I.signIds(s._handle, await keyOf(s), [e.id]); await s.settle(); return e;
}
/** the grants in force for a device, as `who` judges them, without what names the signer: what the device may do */
const held = (who, s) => A.verifyAccess(who._handle, { roots: { [who.rootPub]: true } }).caps.filter((c) => c.subject === s.devicePub)
  .map((c) => JSON.stringify({ writer: c.writer, scope: [...c.scope].sort(), rights: [...c.rights].sort(), from: c.from || null, until: c.until || null })).sort();
const whyNot = (s, id) => (s.verify().uncounted.find((u) => u.id === id) || {}).why;

/** two databases; a person let in for good, another the maker will remove later, and a person let in to the FIRST database only, for one hour */
async function room() {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`];
  const kept = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }, maker = await open({}, kept);
  maker.append('ws+', { id: 'w1', name: 'First' }); maker.append('tb+', { id: 't1', ws: 'w1', name: 'T1' });
  maker.append('ws+', { id: 'w2', name: 'Second' }); maker.append('tb+', { id: 't2', ws: 'w2', name: 'T2' }); await maker.settle();
  const link = await maker.share({ routes }), until = new Date(Date.now() + HOUR).toISOString();
  const hourLink = await maker.share({ routes, scope: { dbs: ['w1'] }, readsAll: true, until });
  const member = await open({ join: link }), other = await open({ join: link }), guest = await open({ join: hourLink });
  await sync(maker, member, other, guest, maker);
  await write(guest, 't1', 'in-time'); await sync(guest, maker, member);
  return { relay, routes, kept, maker, member, other, guest, link, hourLink, until, model: entryOf(guest, 'in-time') };
}

test('1. a person let in to one database for an hour still has that, and only that, after the maker removes somebody else', async () => {
  const { maker, member, other, guest, until } = await room();
  const before = held(maker, guest);
  assert.equal(before.length, 1, 'control: one grant');
  assert.equal(JSON.parse(before[0]).until, until, 'control: it ends in an hour');
  assert.ok(!JSON.parse(before[0]).scope.includes('*'), 'control: it is for part of the space');
  assert.deepEqual(rows(maker), ['in-time'], 'control: what it wrote in its database counts');
  const out = await maker.removeDevices([other.devicePub]);
  assert.deepEqual([out.removed, out.kept], [1, 2]);
  assert.deepEqual(held(maker, guest), before, 'the same writer, scope, rights and end date');
  await sync(maker, member, guest, maker, member, guest);
  assert.deepEqual(held(member, guest), before, 'and the other person\'s device reads it the same way');
  assert.equal(guest.report().share.removed, false, 'it stays: it has the new key');
  await write(guest, 't1', 'still'); await sync(guest, maker, member);
  assert.deepEqual(rows(maker), ['in-time', 'still'], 'what it writes in its database, inside its hour, still counts');
  assert.deepEqual(rows(member), ['in-time', 'still']);
});

test('2. the other database is still not theirs after the removal', async () => {
  const { maker, member, other, guest, model } = await room();
  await forge(guest, 't2', 'outside before', model); await sync(guest, maker, member);
  assert.ok(!rows(maker).includes('outside before'), 'control: outside its database it did not count before the removal either');
  await maker.removeDevices([other.devicePub]); await sync(maker, member, guest, maker, member, guest);
  const e = await forge(guest, 't2', 'outside after', model);
  await sync(guest, maker, member, guest, maker, member);
  assert.ok(!rows(maker).includes('outside after'), 'the maker does not count it');
  assert.ok(!rows(member).includes('outside after'), 'nor does the other person');
  if (entryOf(maker, 'outside after')) assert.equal(whyNot(maker, e.id), "outside the key's scope");
  assert.ok(!rows(maker).includes('outside before'), 'and what it tried before did not start counting');
  await write(guest, 't1', 'inside after'); await sync(guest, maker);
  assert.ok(rows(maker).includes('inside after'), 'control: the same device\'s write in its own database counts, so the refusal is about the database');
});

test('3. the hour still ends after the removal, whatever date the person writes on their rows, and what they wrote in time stays', async () => {
  const { maker, member, other, guest, routes } = await room();
  await maker.removeDevices([other.devicePub]); await sync(maker, member, guest, maker, member, guest);
  await write(guest, 't1', 'in-time after'); await sync(guest, maker, member);
  assert.deepEqual(rows(maker), ['in-time', 'in-time after'], 'control: inside the hour it counts');
  offset = 2 * HOUR;
  await write(guest, 't1', 'late');
  await at(10 * MIN, () => write(guest, 't1', 'backdated'));
  await sync(guest, maker, member, guest, maker, member);
  assert.deepEqual(rows(maker), ['in-time', 'in-time after'], 'neither the late row nor the backdated one counts at the maker');
  assert.deepEqual(rows(member), ['in-time', 'in-time after'], 'nor for the other person');
  const newcomer = await open({ join: await maker.share({ routes }) });
  await sync(newcomer, maker, newcomer);
  assert.deepEqual(rows(newcomer), ['in-time', 'in-time after'], 'and someone who joins now gets what was written in time, and not the rest');
});

test('4. a second removal and a restart of the maker\'s app change nothing for them', async () => {
  const r = await room(), { member, other, guest, until } = r;
  let { maker } = r;
  const before = held(maker, guest);
  await maker.removeDevices([other.devicePub]); await sync(maker, member, guest, maker, member, guest);
  maker.close(); maker = await open({}, r.kept);
  assert.deepEqual(held(maker, guest), before);
  await maker.removeDevices([member.devicePub]); await sync(maker, guest, maker, guest);
  assert.deepEqual(held(maker, guest), before, 'the same after a second removal');
  assert.equal(JSON.parse(held(maker, guest)[0]).until, until);
});

test('5. whoever had no end and the whole space still has no end and the whole space (the honest case beside it)', async () => {
  const { maker, member, other, guest } = await room();
  const before = held(maker, member);
  assert.deepEqual(before.map((c) => JSON.parse(c)).map((c) => [c.scope, c.rights, c.until]), [[['*'], ['read', 'write'], null]], 'control');
  await maker.removeDevices([other.devicePub]); await sync(maker, member, guest, maker, member, guest);
  assert.deepEqual(held(maker, member), before);
  offset = 3 * 365 * 24 * HOUR;
  await write(member, 't2', 'years later'); await sync(member, maker);
  assert.ok(rows(maker).includes('years later'));
});

test('6. a device that may only look, at one database, stays a device that may only look, at that database', async () => {
  const { maker, member, other, routes } = await room();
  const look = await open({ join: await maker.mirrorLink({ routes, scope: { dbs: ['w1'] }, readsAll: true }) });
  await sync(look, maker, look, maker);
  const before = held(maker, look);
  assert.deepEqual(before.map((c) => JSON.parse(c).rights), [['read']], 'control: read only');
  assert.ok(!JSON.parse(before[0]).scope.includes('*'), 'control: one database');
  await maker.removeDevices([other.devicePub]); await sync(maker, member, look, maker, member, look);
  assert.deepEqual(held(maker, look), before);
  assert.equal(maker.devices().find((d) => d.pub === look.devicePub).mirror, true);
});

test('7. a device with two grants, the link\'s and one the maker gave it by hand for a while, keeps both and gains no third', async () => {
  const { maker, member, other, guest } = await room();
  assert.equal(await maker.verifyMember(guest.devicePub, await guest.myCode()), true, 'control: the code checks out');
  const leaseEnd = new Date(Date.now() + 3 * HOUR).toISOString();
  await maker.leaseTo(guest.devicePub, { scope: ['row:t2:'], rights: ['read'], until: leaseEnd });
  const before = held(maker, guest);
  assert.equal(before.length, 2);
  await maker.removeDevices([other.devicePub]); await sync(maker, member, guest, maker, member, guest);
  assert.deepEqual(held(maker, guest), before, 'write for an hour in the first database, read for three hours in the second, and nothing made of the two together');
});

test('8. a change to what links give, which ends the links and keeps the people, keeps them as they were too: someone who may look at everything and write one table for an hour does not come out a writer of everything', async () => {
  const { maker, member, routes } = await room();
  assert.equal((await RS.setRule(maker, 'add', 'founder')).renewed, true, 'from now on a link gives looking only');
  const newcomer = await open({ join: await maker.share({ routes }) });
  await sync(newcomer, maker, newcomer, maker);
  assert.equal(await maker.verifyMember(newcomer.devicePub, await newcomer.myCode()), true, 'control: the code checks out');
  const end = new Date(Date.now() + HOUR).toISOString();
  await maker.leaseTo(newcomer.devicePub, { scope: ['row:t1:'], rights: ['read', 'write'], until: end });
  const before = { newcomer: held(maker, newcomer), member: held(maker, member) };
  assert.deepEqual(before.newcomer.map((c) => JSON.parse(c)).map((c) => [c.scope, c.rights, c.until]).sort(), [[['*'], ['read'], null], [['row:t1:'], ['read', 'write'], end]].sort(), 'control: look at everything, write one table for an hour');
  assert.equal((await RS.setRule(maker, 'add', 'approve')).renewed, true, 'control: the links were ended');
  assert.deepEqual({ newcomer: held(maker, newcomer), member: held(maker, member) }, before);
});

test('9. a grant for a part of the space that the link\'s key had signed for a device, beside its ordinary one, is kept as that part', async () => {
  const { maker, member, other, link } = await room();
  // a person who came in for good, who was also given (by the key of their own link, with dates) a narrower grant
  const extra = await open({ join: link }); await sync(extra, maker, extra, maker);
  const share = JSON.parse(new TextDecoder().decode(await maker._store.getSecret('share')));
  const linkKey = I.keyFromSeed(A.parseInvite(share.invite).seed), end = new Date(Date.now() + 2 * HOUR).toISOString();
  A.grantCap(extra._handle, linkKey, { subject: extra.devicePub, writer: `guest.${extra.devicePub.slice(0, 8)}.*`, scope: ['row:t1:'], rights: ['read'], until: end });
  I.signNew(extra._handle, await keyOf(extra), { writer: extra._handle.writer }); await sync(extra, maker);
  const before = held(maker, extra);
  assert.equal(before.length, 2, 'control: both grants reached the maker');
  await maker.removeDevices([other.devicePub]); await sync(maker, member, extra, maker, member, extra);
  assert.deepEqual(held(maker, extra), before);
});

test('10. the right to let others in is kept where members may add people, and is not signed again where the maker has said only they do', async () => {
  for (const [rule, kept] of [[null, true], ['founder', false]]) {
    const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`], maker = await open();
    if (rule) await RS.setRule(maker, 'add', rule);
    const link = await maker.share({ routes }), member = await open({ join: link }), other = await open({ join: link });
    await sync(maker, member, other, maker);
    const share = JSON.parse(new TextDecoder().decode(await maker._store.getSecret('share'))), linkKey = I.keyFromSeed(A.parseInvite(share.invite).seed);
    A.grantCap(member._handle, linkKey, { subject: member.devicePub, writer: `guest.${member.devicePub.slice(0, 8)}.*`, scope: '*', rights: ['read', 'grant'] });
    I.signNew(member._handle, await keyOf(member), { writer: member._handle.writer }); await sync(member, maker);
    const mayGrant = () => A.verifyAccess(maker._handle, { roots: { [maker.rootPub]: true } }).caps.some((c) => c.subject === member.devicePub && c.rights.includes('grant'));
    assert.equal(mayGrant(), true, `control (${rule || 'no rule'}): before the removal the member holds the right`);
    await maker.removeDevices([other.devicePub]);
    assert.equal(mayGrant(), kept, rule ? 'the maker said only they add people: it does not come back' : 'nobody said otherwise: it stays');
  }
});
