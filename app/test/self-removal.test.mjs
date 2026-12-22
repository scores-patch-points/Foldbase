// Self-removal, from ants: a node that judges ITSELF compromised withdraws (stops syncing/serving, keeps secrets, reversible) or kills itself
// (destroys its keys, irreversible). No one decides about another; the trigger is local (selfTest fails, or a contradiction proves the key is stolen).
// Falsifiers: a withdrawn node sends nothing and receives nothing, and resumes when told; a killed node cannot sign or sync, and reopening makes a stranger;
// a healthy node is unaffected, and no entry is woven by any of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as PQ from '../keys/con-figure/pq-wrap.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (extra = {}, b = mk()) => { const sp = await openSpace({ name: 'eodb', ...b, cells, autosync: false, ...extra }); opened.push(sp); return sp; };
const sync = async (...s) => { for (const x of s) { await x.settle(); await x.syncOnce(); } };

async function pair() {
  const r = await startRelay({ port: 0 }); relays.push(r);
  const A = await open(); A.append('ws+', { id: 'w1', name: 'W' }); await A.settle();
  const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); await A.syncOnce();
  const G = await open({ join: link }); await sync(A, G);
  return { A, G };
}
const has = (sp, id) => sp.viewAll().some((e) => e.op === 'ws+' && e.body.id === id);
const ws = (sp, id, name = id) => sp.append('ws+', { id, name });

test('1. a withdrawn node sends nothing: it appends, withdraws, syncs to no effect, and the peer does not get it until it resumes', async () => {
  const { A, G } = await pair();
  ws(A, 'before'); await sync(A, G);
  assert.ok(has(G, 'before'), 'control: sync works before withdrawal');
  ws(A, 'held'); await A.settle();
  const w = A.withdrawSelf('sick'); assert.equal(w.ok, true);
  const r = await A.syncOnce();
  assert.equal(r.withdrawn, true, 'a withdrawn sync is a no-op that says so');
  assert.equal(r.published, 0); assert.equal(r.fetched, 0);
  await G.syncOnce();
  assert.equal(has(G, 'held'), false, 'the peer does not get what the withdrawn node never sent');
  const back = A.resumeSelf(); assert.equal(back.ok, true); assert.equal(back.resumed, true);
  await sync(A, G);
  assert.ok(has(G, 'held'), 'resumed: the held entry syncs');
});

test('2. a withdrawn node receives nothing: the peer writes and shares it, the withdrawn node syncs to no effect, and gets it after resume', async () => {
  const { A, G } = await pair();
  ws(G, 'later'); await G.settle(); await G.syncOnce();
  A.withdrawSelf('sick'); await A.syncOnce();
  assert.equal(has(A, 'later'), false, 'a withdrawn sync takes nothing in');
  A.resumeSelf(); await sync(A, G);
  assert.ok(has(A, 'later'), 'resumed: it catches up');
});

test('3. a killed node cannot sign, sync or unseal, and reopening the same store makes a stranger', async () => {
  const bA = mk();
  const r = await startRelay({ port: 0 }); relays.push(r);
  const A = await open({}, bA); A.append('ws+', { id: 'w1', name: 'W' }); await A.settle();
  const link = await A.share({ routes: [`relay:${r.url}`] }); await A.settle(); await A.syncOnce();
  const G = await open({ join: link }); await sync(A, G);
  const oldPub = A.devicePub;
  ws(A, 'mine'); await sync(A, G);
  assert.ok(has(G, 'mine'));
  const k = await A.killSelf('key stolen');
  assert.equal(k.ok, true);
  assert.throws(() => A.append('ws+', { id: 'after', name: 'x' }), (e) => e && e.code === 'DEAD', 'append refuses: a dead device writes nothing as itself');
  const s = await A.syncOnce();
  assert.equal(s.withdrawn, true, 'sync is a no-op');
  await assert.rejects(A.openSealed({ eph: '00'.repeat(65), iv: '00'.repeat(12), ct: '00' }), (e) => e && e.code === 'DEAD', 'sealed messages do not open');
  A.close(); opened.splice(opened.indexOf(A), 1);
  const A2 = await open({}, bA);
  assert.notEqual(A2.devicePub, oldPub, 'reopening the same store makes a stranger: the old keys were shredded');
  assert.ok(!A2.viewAll().some((e) => e.by === oldPub && e.op === 'ws+' && e.body.id === 'after'), 'and nothing new was written as the old identity');
});

// Found 2026-12-14 (exploratory, one run): a kill overwrote the P-256 box slots, and wrote them where there had been none, but left the X-Wing secret
// ('box-xw1') as it was. A restart then read the decoys and had no box at all; with the decoys cleared, it read the old X-Wing secret and opened what had
// been sealed to the dead device. And a dead founder's key rotation ran, reported success, and forked the founder onto a key nobody followed.
test('3b. a kill destroys the hybrid box key too: what was sealed to the device stays shut after a restart, even with the P-256 slots cleared', async () => {
  const bA = mk();
  const A = await open({}, bA), oldBox = A.boxPublic;
  assert.ok(PQ.isHybridKey(oldBox), 'control: a device made now has a hybrid box key');
  const sealed = await A.sealFor(oldBox, 'for this device only');
  assert.equal(await A.openSealed(sealed), 'for this device only', 'control: the live device opens what was sealed to it');
  await A.killSelf('key stolen');
  A.close(); opened.splice(opened.indexOf(A), 1);
  await bA.backend.putMeta('secret:box-private', undefined); await bA.backend.putMeta('secret:box-public', undefined);   // whoever holds the store clears the P-256 slots
  const A2 = await open({}, bA);
  assert.notEqual(A2.boxPublic, oldBox, 'the restarted device has another box key');
  await assert.rejects(A2.openSealed(sealed), 'what was sealed to the killed device does not open');
});

test('3c. a device restarted after a kill has a box key of its own, a new device made now and a store an older build left P-256 slots in alike', async () => {
  const fresh = mk(), leftover = mk();
  const st = await B.openBrowserStore({ name: 'eodb', backend: leftover.backend });   // slots an older build used for a P-256 key: nothing reads them now (PQ-FOLD-2026-12-22.md, F3), and a kill still empties them
  await st.putSecret('box-private', Uint8Array.from({ length: 138 }, (_, i) => (i * 5 + 3) % 256)); await st.putSecret('box-public', Uint8Array.from({ length: 65 }, (_, i) => i + 4));
  for (const [b, kind] of [[fresh, 'fresh'], [leftover, 'leftover-slots']]) {
    const A = await open({}, b), was = A.boxPublic;
    assert.ok(PQ.isHybridKey(was), `control: the ${kind} device has a hybrid box key (the old slots were not loaded)`);
    const sealed = await A.sealFor(was, 'before the kill');
    await A.killSelf('key stolen'); A.close(); opened.splice(opened.indexOf(A), 1);
    const A2 = await open({}, b);
    assert.ok(PQ.isHybridKey(A2.boxPublic), `the ${kind} device, restarted, can be written to again: a fresh hybrid box key`);
    assert.notEqual(A2.boxPublic, was);
    await assert.rejects(A2.openSealed(sealed), `and what was sealed to the dead ${kind} device does not open`);
  }
  assert.equal((await st.getSecret('box-private'))?.length || 0, 0, 'the old slots are emptied by the kill, not left behind');
});

test('3d. a killed founder signs nothing: key rotation and removal refuse, and so does every other act signed with its keys; the log does not grow', async () => {
  const { A, G } = await pair();
  assert.equal(await A.verifyMember(G.devicePub, await A.memberCode(G.devicePub)), true, 'control: the member is compared, so a lease would reach its grant');
  await sync(A, G, A, G);
  const key = A.keyRing().current, n = A.raw().length;
  assert.equal(G.keyRing().current, key, 'control: both hold the same key');
  await A.killSelf('key stolen');
  const refusal = async (f) => { try { await f(); return 'ran'; } catch (e) { return (e && e.code) || String(e); } };
  assert.equal(await refusal(() => A.rotateKeys()), 'DEAD', 'a dead founder does not move everyone to a new key');
  assert.equal(await refusal(() => A.removeDevices([G.devicePub])), 'DEAD', 'nor remove a device');
  // not what the fix was built from: the other acts that sign with the root key or the device key
  assert.equal(await refusal(() => A.leaseTo(G.devicePub, { scope: '*', rights: ['read'] })), 'DEAD', 'a lease');
  assert.equal(await refusal(() => A.letIn(G.devicePub, ['read'])), 'DEAD', 'letting a device in');
  assert.equal(await refusal(() => A.renewLinks()), 'DEAD', 'ending the links');
  assert.equal(await refusal(() => A.unshare()), 'DEAD', 'unsharing');
  assert.equal(await refusal(() => A.signStatement(`hyphae-ask/1\n${A.devicePub}\n${'ab'.repeat(32)}`)), 'DEAD', 'a statement signed with the device key');
  assert.equal(A.raw().length, n, 'nothing was woven');
  assert.equal(A.keyRing().current, key, 'the dead founder did not move to a key of its own');
  await G.syncOnce(); assert.equal(G.keyRing().current, key, 'the member holds the key it held');
});

test('4. positive control: a healthy node that never withdraws syncs both ways', async () => {
  const { A, G } = await pair();
  ws(A, 'a1'); ws(G, 'g1'); await sync(A, G); await sync(G, A);
  assert.ok(has(G, 'a1') && has(A, 'g1'));
});
