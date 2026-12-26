// What a device that joins AFTER a removal is given. It has no memory of the person who was removed: an entry of theirs reaches it only if the account signed for that entry when they went.
// So the removal signs for what they wrote while they belonged: their rows, what their app wrote beside them, and what they had deleted (a deletion can be undone). It signs for nothing that would lend a deletion of theirs the account's authority.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, admission } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as A from '../vendor/pharos/access.mjs';
import { gate } from '../vendor/pharos/gate.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* already closed */ } } for (const r of relays) await r.close(); });
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...x }); opened.push(s); return s; };
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) { await x.settle(); await x.syncOnce(); } };
const rows = (s) => s.view().filter((e) => e.op === 'row+' && e.ok).map((e) => e.body.id);
const say = async (s, id) => { const e = s.append('row+', { tb: 't1', id }); await s.settle(); return e; };
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const keyOf = async (s) => I.keyFromSeed(hex(await s._store.getSecret('device-seed')));
const rootOf = (s) => ({ [s.rootPub]: true });

async function room() {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`];
  const maker = await open(), link = await maker.share({ routes });
  const stays = await open({ join: link }), goes = await open({ join: link });
  await sync(maker, stays, goes);
  await say(goes, 'theirs'); await sync(goes, maker, stays);
  await say(stays, 'kept'); await sync(stays, maker, goes);
  return { relay, routes, maker, stays, goes, link };
}
/** what `of` holds and `has` does not, in words */
const lacking = (of, has) => { const ids = new Set(has.raw().map((e) => e.id)); return of.raw().filter((e) => !ids.has(e.id)).map((e) => `${e.kind} by ${e.by}`); };

test('1. a device that joins after a removal is given everything the maker holds, with no gap in it', async () => {
  const { routes, maker, stays, goes } = await room();
  const beside = maker.raw().filter((e) => e.kind === 'ack' && e.by.startsWith(`guest.${goes.devicePub.slice(0, 8)}.`));
  assert.ok(beside.length, 'control: the person\'s app wrote entries of its own beside their row (the head of what it sent)');
  assert.equal(maker.networkSummary().missing, 0, 'control: nothing is missing before');
  await maker.removeDevices([goes.devicePub]);
  await say(maker, 'after'); await sync(maker, stays, maker);
  const late = await open({ join: await maker.share({ routes }) });
  await sync(late, maker, stays, late);
  for (const id of ['theirs', 'kept', 'after']) assert.ok(rows(late).includes(id), id);
  assert.deepEqual(lacking(maker, late), [], 'nothing the maker holds is kept from it');
  assert.equal(late.networkSummary().missing, 0, 'and nothing it holds points at something it does not');
});

test('2. something the person had deleted before they were removed can be brought back, and is there on a device that joins afterwards', async () => {
  const { routes, maker, stays, goes } = await room();
  const e = await say(goes, 'second thoughts'); await sync(goes, maker, stays);
  goes.append('retract', { of: e.id }); await goes.settle(); await sync(goes, maker, stays);
  const taken = maker.raw().find((x) => x.kind === 'retract' && (x.of || []).includes(e.id));
  assert.ok(taken && !rows(maker).includes('second thoughts'), 'control: it is deleted');
  await maker.removeDevices([goes.devicePub]);
  maker.append('retract', { of: taken.id }); await maker.settle(); await sync(maker, stays, maker);
  assert.ok(rows(maker).includes('second thoughts'), 'it comes back on the maker\'s device');
  assert.ok(rows(stays).includes('second thoughts'), 'and for the person who stayed');
  const late = await open({ join: await maker.share({ routes }) });
  await sync(late, maker, stays, late);
  assert.ok(rows(late).includes('second thoughts'), 'and on a device that joined after all of it');
});

test('3. a person who wrote more than one signature can name is removed, and another device still takes all of it', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay);
  const maker = await open(), link = await maker.share({ routes: [`relay:${relay.url}`] }), goes = await open({ join: link });
  await sync(maker, goes, maker);
  await say(goes, 'first'); await sync(goes, maker);
  maker.setGate(async () => false); await maker.syncOnce();   // no relay needed for the rest: what matters is what the maker signs
  // a long history of theirs, signed by them as it was written, in pieces
  const key = await keyOf(goes), N = 5100, made = [];
  const h = core.open(maker.logName, { writer: goes._handle.writer, store: core.memoryStore(), frame: false });
  core.appendTo(h, 'seed.phr', goes.raw());
  for (let i = 0; i < N; i++) made.push(core.weave(h, { cell: goes.raw().find((x) => x.kind === 'row').cell, kind: 'row', addr: goes.raw().find((x) => x.kind === 'row').addr.split('first').join(`r${i}`), body: { tb: 't1', id: `r${i}` } }));
  const sigs = [];
  for (let i = 0; i < N; i += 2000) sigs.push(I.signIds(h, key, made.slice(i, i + 2000).map((x) => x.id)).entry);
  core.appendTo(maker._handle, maker._handle.writer + '.phr', [...made, ...sigs]);
  const before = A.verifyAccess(maker._handle, { roots: rootOf(maker) }).counted;
  assert.equal(made.filter((x) => before.has(x.id)).length, N, 'control: all of it counts while they belong');
  await maker.removeDevices([goes.devicePub]);
  const replica = core.open(maker.logName, { writer: 'another', store: core.memoryStore(), frame: false });
  const all = maker.raw(), r = admission(gate(replica, { roots: rootOf(maker) }), replica).filter(replica, all);
  assert.equal(made.filter((x) => r.ok.has(x.id)).length, N, 'a device that is handed the maker\'s log takes every one of their rows');
  assert.deepEqual(all.filter((x) => x.kind === 'signature' && !r.ok.has(x.id)).map((x) => `${x.body.ids.length} names: ${r.why.get(x.id)}`), [], 'and every signature');
});

test('4. a deletion of theirs that was not of anything of the kind a person writes is not signed for, so it gains nothing by their removal', async () => {
  const { maker, stays, goes } = await room();
  // the person who stays may let others in, and has let a friend in; the friend's grant has not reached the maker yet
  const share = JSON.parse(new TextDecoder().decode(await maker._store.getSecret('share'))), linkKey = I.keyFromSeed(A.parseInvite(share.invite).seed);
  const sid = stays.devicePub.slice(0, 8), skey = await keyOf(stays);
  A.grantCap(stays._handle, linkKey, { subject: stays.devicePub, writer: `guest.${sid}.*`, scope: '*', rights: ['read', 'write', 'grant'] });
  I.signNew(stays._handle, skey, { writer: stays._handle.writer }); await sync(stays, maker, goes);
  const friend = I.generateKey();
  const s1 = core.open(maker.logName, { writer: stays._handle.writer, store: core.memoryStore(), frame: false }); core.appendTo(s1, 'seed.phr', stays.raw());
  const grant = A.grantCap(s1, skey, { subject: friend.pub, writer: `guest.${sid}.c1`, scope: '*', rights: ['read', 'write'] });
  // the one who will be removed names that grant in a deletion of their own, which gets to the maker first
  const s2 = core.open(maker.logName, { writer: goes._handle.writer, store: core.memoryStore(), frame: false }); core.appendTo(s2, 'seed.phr', [...goes.raw(), grant]);
  const word = core.weave(s2, { cell: 'NUL·Figure', kind: 'retract', addr: `retract:${grant.id.slice(0, 12)}`, of: [grant.id], body: { why: 'retract' } });
  const sig = I.signIds(s2, await keyOf(goes), [word.id]).entry;
  core.appendTo(goes._handle, goes._handle.writer + '.phr', [word, sig]);
  await sync(goes, maker);
  assert.equal(maker.raw().some((x) => x.id === word.id), false, 'what it names is not here, so it waits');
  core.appendTo(maker._handle, 'old.phr', [word, sig]); assert.ok(maker.raw().some((x) => x.id === word.id), 'control: a log from before that holds the deletion');
  core.appendTo(stays._handle, stays._handle.writer + '.phr', [grant]);
  await sync(stays, maker);
  const friendIn = () => A.verifyAccess(maker._handle, { roots: rootOf(maker) }).caps.some((c) => c.subject === friend.pub);
  assert.equal(friendIn(), true, 'control: the friend\'s grant stands: that deletion was never theirs to make');
  await maker.removeDevices([goes.devicePub]);
  const byAccount = maker.raw().filter((x) => x.kind === 'signature' && x.body.key === maker.rootPub && x.body.ids.includes(word.id));
  assert.equal(byAccount.length, 0, 'the account did not sign for it');
  assert.equal(friendIn(), true, 'and the friend\'s grant stands as it did');
});
