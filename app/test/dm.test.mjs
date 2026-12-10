// Conversations between people, and administrators who can read the rest. Real engines and a real relay. What is attacked: whether anyone but the invited devices can open a conversation, what the network's log
// shows of it, what closing it prevents (and what it does not), and whether an administrator can be let into one.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { startDm, acceptDms } from '../dm.mjs';
import { grantOversight, acceptOversight, adminsOf } from '../oversight.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const names = (sp) => sp.view().filter((e) => e.op === 'ws+').map((e) => e.body.name).sort();
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) await x.syncOnce(); };
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...x }); opened.push(s); return s; };

/** a network with an administrator who made it (Dana), and three people on a relay; every device has published its key */
async function network() {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`];
  const dana = await open(), link = await dana.share({ routes }); dana.markAdmin(dana.devicePub); await dana.settle();
  const [alice, bob, carol] = [await open({ join: link }), await open({ join: link }), await open({ join: link })];
  for (const [i, x] of [alice, bob, carol].entries()) x.setProfile({ username: ['Alice', 'Bob', 'Carol'][i] });
  await sync(dana, alice, bob, carol, dana, alice, bob, carol);
  return { relay, routes, dana, alice, bob, carol };
}

test('every member can see who can be written to, the person who made the network included, and which of them is an administrator', async () => {
  const { dana, alice, bob, carol } = await network();
  for (const x of [dana, alice, bob, carol]) { const m = x.members(); assert.equal(m.length, 4, 'four devices, seen from each of them'); assert.deepEqual(m.filter((y) => y.admin).map((y) => y.pub), [dana.devicePub], 'one administrator, and every member can see which'); assert.ok(m.every((y) => /^[0-9a-f]{130}$/.test(y.box))); }
  assert.deepEqual(adminsOf(alice).map((a) => a.pub), [dana.devicePub]); assert.equal(adminsOf(dana).length, 0, 'an administrator is not asked to invite themselves');
});

test('a conversation: made by one person, sealed to one device, joined by it, and then the same two exchange messages that nobody else has', async () => {
  const { routes, dana, alice, bob, carol } = await network();
  const { space: aliceDm, invites } = await startDm({ org: alice, open, to: [bob.devicePub], routes }); assert.equal(invites.length, 1); assert.equal(aliceDm.report().dm.closed, false);
  await alice.settle(); await sync(alice, bob);
  const joined = await acceptDms({ org: bob, open }); assert.equal(joined.length, 1); const bobDm = joined[0].space;
  aliceDm.append('ws+', { id: 'm1', name: 'HELLO-BOB' }); await aliceDm.settle(); await sync(aliceDm, bobDm, aliceDm, bobDm); bobDm.append('ws+', { id: 'm2', name: 'HELLO-ALICE' }); await bobDm.settle(); await sync(bobDm, aliceDm, bobDm, aliceDm);
  assert.deepEqual(names(aliceDm), ['HELLO-ALICE', 'HELLO-BOB']); assert.deepEqual(names(bobDm), names(aliceDm));
  for (const x of [carol, dana]) { assert.deepEqual(await x.invitesForMe().then((l) => l.filter((i) => i.purpose === 'dm')), [], 'nobody else has an invitation they can open'); }
  const net = [...alice.view(), ...dana.view()].filter((e) => e.op === 'sinv+' || e.body && e.body.sealed); assert.ok(net.length > 0);
  assert.ok(!JSON.stringify([...dana.view()]).includes('HELLO'), 'the administrator’s copy of the network holds nothing of it');
});

test('what the administrator and the others CAN see of a conversation is said, and it is only that it exists: who made it, for which device, when, and nothing it says', async () => {
  const { routes, dana, alice, bob } = await network();
  const { space: aliceDm } = await startDm({ org: alice, open, to: [bob.devicePub], routes }); aliceDm.append('ws+', { id: 'm1', name: 'SECRET-TEXT' }); await aliceDm.settle(); await alice.settle(); await sync(alice, dana, bob, alice, dana, bob);
  const seen = dana.view().filter((e) => e.op === 'sinv+'); assert.equal(seen.length, 1, 'the administrator sees that an invitation was made');
  assert.equal(seen[0].body.to, bob.devicePub); assert.equal(seen[0].body.purpose, 'dm'); assert.ok(seen[0].writer && seen[0].ts);
  const all = JSON.stringify(seen) + JSON.stringify(dana.raw()); assert.ok(!all.includes('SECRET-TEXT') && !all.includes('eodb-join'), 'and not the link, not a word of what is said');
  await assert.rejects(() => dana.openSealed(seen[0].body.sealed), 'and the administrator’s own device cannot open it');
});

test('it closes when every device it was made for is in: no further link can be made, and none for viewing', async () => {
  const { routes, alice, bob } = await network();
  const { space: aliceDm } = await startDm({ org: alice, open, to: [bob.devicePub], routes }); await alice.settle(); await sync(alice, bob); const [{ space: bobDm }] = await acceptDms({ org: bob, open });
  await sync(aliceDm, bobDm, aliceDm, bobDm, aliceDm); assert.equal(aliceDm.report().dm.closed, true);
  await assert.rejects(() => aliceDm.share({ routes }), (e) => e.code === 'DM_CLOSED'); await assert.rejects(() => aliceDm.mirrorLink({ routes }), (e) => e.code === 'DM_NO_MIRROR');
});

test('a link that leaked after it closed: whoever has it can READ (it is the key) but cannot write into the conversation, and changing the key locks them out', async () => {
  const { routes, alice, bob } = await network();
  const { space: aliceDm } = await startDm({ org: alice, open, to: [bob.devicePub], routes }); await alice.settle(); await sync(alice, bob);
  const leaked = (await bob.invitesForMe())[0].link;   // Bob, or someone with his device, hands it on
  const [{ space: bobDm }] = await acceptDms({ org: bob, open }); aliceDm.append('ws+', { id: 'm1', name: 'BEFORE' }); await aliceDm.settle(); await sync(aliceDm, bobDm, aliceDm, bobDm, aliceDm); assert.equal(aliceDm.report().dm.closed, true);
  const mallory = await open({ join: leaked }); await sync(mallory, aliceDm, mallory); assert.ok(names(mallory).includes('BEFORE'), 'she reads what is there: the link is the key');
  mallory.append('ws+', { id: 'x', name: 'FROM-MALLORY' }); await mallory.settle(); await sync(mallory, aliceDm, bobDm, aliceDm, bobDm);
  assert.ok(!names(aliceDm).includes('FROM-MALLORY') && !names(bobDm).includes('FROM-MALLORY'), 'but nothing she writes is shown to either of them');
  await aliceDm.removeDevices([]); aliceDm.append('ws+', { id: 'm2', name: 'AFTER-NEW-KEY' }); await aliceDm.settle(); await sync(aliceDm, bobDm, aliceDm, bobDm);
  await sync(mallory); assert.ok(!names(mallory).includes('AFTER-NEW-KEY'), 'after the key changes she reads nothing new'); assert.ok(names(bobDm).includes('AFTER-NEW-KEY'), 'and Bob, who is in, does');
});

test('a person with two devices can have the conversation on both, and it closes only when all of them are in', async () => {
  const { routes, dana, alice, bob } = await network(); const bobPhone = await open({ join: await bobLinkFrom(dana, routes) }); await sync(dana, alice, bob, bobPhone, dana, alice, bob, bobPhone);
  const { space: aliceDm } = await startDm({ org: alice, open, to: [bob.devicePub, bobPhone.devicePub], routes }); await alice.settle(); await sync(alice, bob, bobPhone, alice, bob, bobPhone);
  const [{ space: laptop }] = await acceptDms({ org: bob, open }); await sync(aliceDm, laptop, aliceDm); assert.equal(aliceDm.report().dm.closed, false, 'one of two is in: still open');
  const [{ space: phone }] = await acceptDms({ org: bobPhone, open }); await sync(aliceDm, laptop, phone, aliceDm, laptop, phone, aliceDm); assert.equal(aliceDm.report().dm.closed, true, 'both are in: closed');
  aliceDm.append('ws+', { id: 'm1', name: 'ON-BOTH' }); await aliceDm.settle(); await sync(aliceDm, laptop, phone, aliceDm, laptop, phone); assert.ok(names(laptop).includes('ON-BOTH') && names(phone).includes('ON-BOTH'));
});
async function bobLinkFrom(dana, routes) { return dana.share({ routes }); }

test('administrators read a work space by being let in, visibly, and a conversation refuses them: the setting has no way to reach it', async () => {
  const { routes, dana, alice, bob } = await network();
  const work = await open(), workLink = await work.share({ routes }); work.append('ws+', { id: 'w1', name: 'WORK-NOTES' }); await work.settle();
  const before = work.devices().length; const g = await grantOversight({ work, org: alice, routes }); assert.deepEqual(g.invited, [dana.devicePub]); await alice.settle(); await sync(alice, dana, alice, dana);
  const [{ space: danaView }] = await acceptOversight({ org: dana, open }); await sync(work, danaView, work, danaView); assert.ok(names(danaView).includes('WORK-NOTES'), 'the administrator reads the work space');
  assert.equal(work.devices().length, before + 1, 'and it shows: one more device in the list of the people who are in it'); void workLink;
  const { space: dm } = await startDm({ org: alice, open, to: [bob.devicePub], routes });
  await assert.rejects(() => grantOversight({ work: dm, org: alice, routes }), (e) => e.code === 'DM_NO_OVERSIGHT');
  await alice.settle(); await sync(alice, dana, bob, alice, dana, bob); assert.deepEqual(await acceptOversight({ org: dana, open, taken: new Set([...(await dana.invitesForMe()).map((i) => i.id)]) }), [], 'nor does the administrator’s device pick up a conversation: it is not addressed to it');
  assert.deepEqual((await dana.invitesForMe()).filter((i) => i.purpose === 'dm'), []);
});
