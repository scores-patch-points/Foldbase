// Leases with teeth, on real devices and a real relay: a removal re-locks what the removed device could open;
// an expired lease is swept (the member goes, the key changes, the locks are re-done); a narrowed scope re-locks
// only its area, and only where the leasee lost coverage. Unlocked originals stay readable to members throughout:
// the sweep closes what locks cover and says so.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as S from '../hyphae/reseal.mjs';
import * as N from '../net.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], relays = [];
after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...x }); opened.push(s); return s; };
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) await x.syncOnce(); };
const rnd = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(String(h).match(/../g) || [], (x) => parseInt(x, 16));
const AAD = 'eodb-file/1', ctx = { aad: AAD };
const NOW = () => new Date().toISOString();
const FUTURE = (ms) => new Date(Date.now() + ms).toISOString();

async function network(n = 3) {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const routes = [`relay:${relay.url}`];
  const dana = await open(), link = await dana.share({ routes });
  const all = { dana };
  for (const name of ['alice', 'bob', 'carol'].slice(0, n - 1)) all[name] = await open({ join: link });
  const spaces = Object.values(all);
  await until(() => spaces.every((s) => Object.values(all).every((o) => s.members().some((m) => m.pub === o.devicePub))), [...spaces, ...spaces], 'every device names every device');
  await until(() => spaces.every((s) => Object.values(all).every((o) => { try { return !!boxOf(s, o); } catch (e) { return false; } })), [...spaces, ...spaces], 'every box key arrived');
  return { relay, routes, link, key: parseJoin(link).key, ...all, all: spaces };
}
const boxOf = (who, s) => who.members().find((m) => m.pub === s.devicePub).box;
const wrapTo = (by, s) => S.deviceWrap(by).to(boxOf(by, s));
const unwrapOf = (s) => S.deviceWrap(s).unwrap;
const locksOf = (s) => s.view().filter((e) => e.op === 'lock=').map((e) => e.body);
const putObj = async (relay, key, name, bytes) => N.httpCarrier(relay.url, { spaceKey: key }).putNew(name, bytes);
const getObj = async (relay, key, name) => N.httpCarrier(relay.url, { spaceKey: key }).get(name);
const until = async (what, spaces, label, ms = 30000) => {
  const t0 = Date.now();
  for (;;) { try { if (what()) return; } catch (e) { /* not yet */ } if (Date.now() - t0 > ms) assert.fail(`did not happen: ${label}`); for (const s of spaces) await s.syncOnce(); await new Promise((r) => setTimeout(r, 200)); }
};

test('1. ON REAL DEVICES: removing a device re-locks what it could open, without it, and changes nothing else', async () => {
  const { dana, alice, carol, relay, key } = await network(4), plain = rnd(400);
  const bad = await S.lockObject(plain, { space: 'net', addr: 'docs/plan', name: 'blob/0002', from: null, ...ctx, readers: [dana, alice, carol].map((s) => wrapTo(dana, s)), sign: { pub: '00'.repeat(32), statement: async () => '' }, at: NOW() });
  assert.notEqual(S.cardWhy(bad.card, { space: 'net', may: () => true }), null, 'control: a statement no device key signed is not a lock at all');
  const g = await S.lockObject(plain, { space: 'net', addr: 'docs/plan', name: 'blob/0002', from: null, ...ctx, readers: [dana, alice, carol].map((s) => wrapTo(dana, s)), sign: { pub: dana.devicePub, statement: async (t) => dana.signStatement(t) }, at: NOW() });
  await putObj(relay, key, g.card.name, g.object);
  dana.append('lock=', g.card); await dana.settle();
  await until(() => carol.view().some((e) => e.op === 'lock='), [dana, carol, alice], 'the card travelled');
  assert.ok(await carol.readLocked(g.card.name), 'control: the member to remove opens the lock today');
  const had = await getObj(relay, key, g.card.name);   // the bytes the device had while it was a member
  const r = await dana.removeDevices([carol.devicePub]);
  assert.deepEqual([r.removed, r.kept], [1, 2]);
  assert.equal(r.relocked.length, 1, 'one head, one new lock');
  await dana.settle(); await sync(alice, dana, alice);
  const cards = locksOf(alice);
  assert.equal(cards.length, 2, 'the new card cites the old head; history is kept');
  const g2 = cards.find((c) => c.gen === 2);
  assert.ok(g2 && g2.prev === g.card.lock, 'gen 2 cites gen 1');
  assert.ok(await alice.readLocked(g2.name), 'a stayer opens the new lock off the route (which proves the object is where stayers look)');
  for (const w of S.wrapsOf(g2)) assert.equal(await unwrapOf(carol)(w), null, 'no wrap of the new lock opens for the removed device: even holding the card and the bytes, it has nothing to unwrap with');
  assert.equal(await carol.readLocked(g2.name), null, 'and nothing new reaches it');
  assert.ok(await S.openLocked(had, g.card, { unwrap: unwrapOf(carol), ...ctx, name: g.card.name }), 'what it opened before still opens: taking it away takes nothing back');
});

test('2. ON REAL DEVICES: an expired lease is swept — the member goes, the key changes, its locks are re-done', async () => {
  const { dana, relay, key } = await network(1), plain = rnd(300);
  dana.append('ws+', { id: 'w1', name: 'W' }); await dana.settle();
  const link = await dana.share({ routes: [`relay:${relay.url}`], scope: { dbs: ['w1'] }, readsAll: true, until: FUTURE(3600e3) });
  const guest = await open({ join: link });
  await until(() => { try { return !!boxOf(dana, guest); } catch (e) { return false; } }, [dana, guest], 'the leaseholder\u2019s box key arrived');
  await sync(dana, guest, dana);
  assert.ok(dana.devices().some((d) => d.pub === guest.devicePub), 'control: the leaseholder is listed while its lease lives');
  const g = await S.lockObject(plain, { space: 'net', addr: 'ws:w1/plan', name: 'blob/0009', from: null, ...ctx, readers: [dana, guest].map((s) => wrapTo(dana, s)), sign: { pub: dana.devicePub, statement: async (t) => dana.signStatement(t) }, at: NOW() });
  await putObj(relay, key, g.card.name, g.object);
  dana.append('lock=', g.card); await dana.settle(); await sync(guest, dana, guest);
  assert.ok(await S.openLocked(g.object, g.card, { unwrap: unwrapOf(guest), ...ctx, name: g.card.name }), 'control: it opens the lock while covered');
  const idle = await dana.sweepLeases();
  assert.deepEqual(idle.swept, [], 'control: nothing expired yet, nothing moves');
  const done = await dana.sweepLeases(FUTURE(7200e3));
  assert.deepEqual(done.swept, [guest.devicePub], 'the expired lease is swept');
  assert.equal(done.relocked.length, 1, 'and what it could open is locked again without it');
  await dana.settle();
  assert.ok(!dana.devices().some((d) => d.pub === guest.devicePub), 'the leaseholder is gone from the members');
  const g2 = locksOf(dana).find((c) => c.gen === 2);
  assert.ok(g2, 'a new head cites the old');
  assert.ok(await dana.readLocked(g2.name), 'the founder opens the new lock');
  for (const w of S.wrapsOf(g2)) assert.equal(await unwrapOf(guest)(w), null, 'no wrap of the new lock opens for the swept device');
  assert.equal(await guest.readLocked(g2.name), null, 'and nothing new reaches it');
});

test('4. leasing and sweeping refuse what they must: non-founders, strangers, and unverified devices', async () => {
  const { dana, relay } = await network(1), outsider = await open();
  await assert.rejects(dana.leaseTo('00'.repeat(32), { scope: ['ws:w1'], until: FUTURE(1) }), /has not published a key/, 'no lease to a stranger');
  const guest = await open({ join: await dana.share({ routes: [`relay:${relay.url}`] }) });
  await until(() => { try { return !!boxOf(dana, guest); } catch (e) { return false; } }, [dana, guest], 'the guest arrived');
  await assert.rejects(dana.leaseTo(guest.devicePub, { scope: ['ws:w1'], until: FUTURE(1) }), /compare.*code/, 'no lease before codes are compared');
  await assert.rejects(guest.leaseTo(dana.devicePub, { scope: ['ws:w1'], until: FUTURE(1) }), /only the device that made the space/, 'a member cannot lease: only the founder grants');
  assert.deepEqual((await guest.sweepLeases()).swept, [], 'and a member cannot sweep: the founder removes, no error, nothing done');
});

test('3. ON REAL DEVICES: a narrowed scope re-locks only its area, and only where coverage was lost', async () => {
  const { dana, carol, relay, key } = await network(2), plain = rnd(300);
  dana.append('ws+', { id: 'w1', name: 'W' }); dana.append('ws+', { id: 'w2', name: 'V' }); await dana.settle();
  const link = await dana.share({ routes: [`relay:${relay.url}`], scope: { dbs: ['w2'] }, readsAll: true });
  const m = await open({ join: link });
  await until(() => { try { return !!boxOf(dana, m); } catch (e) { return false; } }, [dana, m], 'the member\u2019s box key arrived');
  await sync(dana, m, dana);
  const code = await m.myCode(); assert.equal(await dana.verifyMember(m.devicePub, code), true, 'control: the code checks out');
  await dana.leaseTo(m.devicePub, { scope: ['ws:w1'], rights: ['read'], until: FUTURE(3600e3) });
  await dana.settle(); await sync(m, dana, m);
  const mk = async (addr, name, readers) => {
    const g = await S.lockObject(plain, { space: 'net', addr, name, from: null, ...ctx, readers: readers.map((s) => wrapTo(dana, s)), sign: { pub: dana.devicePub, statement: async (t) => dana.signStatement(t) }, at: NOW() });
    await putObj(relay, key, g.card.name, g.object);
    dana.append('lock=', g.card); await dana.settle(); await sync(m, dana, m);
    return g;
  };
  const g1 = await mk('ws:w1/plan', 'blob/0021', [dana, m]);
  const g2 = await mk('ws:w2/other', 'blob/0022', [dana, m]);
  const mUw = unwrapOf(m);
  assert.ok(await S.openLocked(g1.object, g1.card, { unwrap: mUw, ...ctx, name: g1.card.name }) && await S.openLocked(g2.object, g2.card, { unwrap: mUw, ...ctx, name: g2.card.name }), 'control: covered twice, opens twice');
  const done = await dana.sweepLeases(FUTURE(7200e3));
  assert.deepEqual(done.swept, [], 'the member stays: a live grant still covers it');
  assert.deepEqual(done.scopeRelocked.length, 1, 'one area re-locked, not everything');
  await dana.settle();
  assert.ok(!locksOf(dana).some((c) => c.gen === 2 && c.addr === 'ws:w2/other'), 'outside the narrowed area nothing moved');
  const next = locksOf(dana).find((c) => c.gen === 2 && c.addr === 'ws:w1/plan');
  assert.ok(next, 'inside it the head moved on');
  assert.ok(await dana.readLocked(next.name), 'the founder opens the new one');
  const obj = await getObj(relay, key, next.name);
  assert.equal(await S.openLocked(obj, next, { unwrap: mUw, ...ctx, name: next.name }), null, 'the leasee does not');
  assert.ok(await S.openLocked(g2.object, g2.card, { unwrap: mUw, ...ctx, name: g2.card.name }), 'and what its live grant still covers still opens');
});
