// One person, one room at a relay, however many spaces and devices they have (relay-pools.mjs, pool.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRelay } from '../relay.mjs';
import * as BX from '../keys/def-ground/box.mjs';
import { httpCarrier } from '../net.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { settlePool } from '../pool.mjs';
import * as M from '../maker.mjs';

const closers = []; after(async () => { for (const c of closers.reverse()) await c(); });
const relay = async (limits, more = {}) => { const r = await startRelay({ port: 0, limits, ...more }); closers.push(() => r.close()); return r; };
const hex = (n) => Buffer.from(crypto.getRandomValues(new Uint8Array(n))).toString('hex'), KB = 1024, bytes = (n) => crypto.getRandomValues(new Uint8Array(n));
/** one space of somebody's on one of their devices: its carrier at the relay */
const space = (r, pool, key = hex(32), root = BX.newPool()) => { const box = (async () => BX.boxOf(await BX.passFor(key, r.url)))(); return { key, root, box, c: httpCarrier(r.url, { spaceKey: key, keeper: async () => BX.claimFor(root.priv, root.pub, await box), pool: async () => pool && BX.poolFor(pool, await box) }) }; };
const full = (e) => e.status === 507;
const used = async (r, s, pool) => { const res = await fetch(`${r.url}/o?for=pool`, { headers: { [BX.PASS_HEADER]: await BX.passFor(s.key, r.url), [BX.POOL_HEADER]: BX.poolFor(pool, await s.box) } }); return res.ok ? res.json() : res.status; };

test('ten spaces of one person share one room, and another person has their own', async () => {
  const r = await relay({ poolBytes: 100 * KB }), me = BX.newPool(), you = BX.newPool(); let held = 0;
  for (let i = 0; i < 10; i++) { const s = space(r, me); try { await s.c.putNew('op/1', bytes(20 * KB)); held++; } catch (e) { assert.ok(full(e)); assert.match(e.message, /storage of your own/); } }
  assert.equal(held, 5, '5 of 10 fit'); await space(r, you).c.putNew('op/1', bytes(20 * KB));
});
test('merged devices, on one key and one space, get nothing extra', async () => {
  const r = await relay({ poolBytes: 100 * KB }), me = BX.newPool(), a = space(r, me), b = space(r, me, a.key, a.root);
  await a.c.putNew('op/1', bytes(60 * KB)); await assert.rejects(b.c.putNew('op/2', bytes(60 * KB)), full); await b.c.putNew('op/3', bytes(40 * KB));
  assert.deepEqual(await used(r, a, me), { used: 100 * KB, most: 100 * KB, files: 50 * KB });
});
test('leaving the proof out, or a stranger\u2019s, does not take a box out of the count', async () => {
  const r = await relay({ poolBytes: 50 * KB }), me = BX.newPool(), other = BX.newPool(), a = space(r, me);
  await a.c.putNew('op/1', bytes(40 * KB));
  await assert.rejects(space(r, null, a.key, a.root).c.putNew('op/2', bytes(20 * KB)), full, 'said nothing');
  await assert.rejects(space(r, other, a.key).c.putNew('op/2', bytes(20 * KB)), full, 'not the keeper');
  assert.equal((await used(r, a, other)).used, 0, 'another key is told of its own, which is nothing');
  const wrong = await fetch(`${r.url}/o?for=pool`, { headers: { [BX.PASS_HEADER]: await BX.passFor(a.key, r.url), [BX.POOL_HEADER]: BX.poolFor(me, hex(32)) } }); assert.equal(wrong.status, 401, 'a proof made for another box');
});
test('what is taken away gives its room back, and the count outlives a restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pools-')), opts = { claimsFile: path.join(dir, 'c.log'), dir: path.join(dir, 'held') }; closers.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const me = BX.newPool(), one = await startRelay({ port: 0, limits: { poolBytes: 50 * KB }, ...opts }), port = Number(new URL(one.url).port), a = space(one, me), b = space(one, me);
  await a.c.putNew('op/1', bytes(40 * KB)); await one.close(); const two = await startRelay({ port, limits: { poolBytes: 50 * KB }, ...opts }); closers.push(() => two.close());
  await assert.rejects(b.c.putNew('op/1', bytes(40 * KB)), full); await a.c.erase(); await b.c.putNew('op/1', bytes(40 * KB));
});
test('a box in nobody\u2019s pool is as before, unless the relay gives such boxes less; a relay of one\u2019s own has no limit by person', async () => {
  const r = await relay({ poolBytes: 10 * KB }), s = space(r, null); await s.c.putNew('op/1', bytes(40 * KB));
  const l = await relay({ looseBytes: 10 * KB }); await assert.rejects(space(l, null).c.putNew('op/1', bytes(20 * KB)), full); await space(l, BX.newPool()).c.putNew('op/1', bytes(20 * KB));
  assert.equal((await relay({}, { ownerKey: 'k' })).limits.poolBytes, 0); assert.equal((await relay({})).limits.poolBytes, 0);
});
test('an app somebody makes is counted with the rest', async () => {
  const r = await relay({ poolBytes: 60 * KB }), me = BX.newPool(), keys = await M.newKeys(r.url), fetcher = BX.pooled((...a) => fetch(...a), () => me);
  await space(r, me).c.putNew('op/1', bytes(20 * KB)); await assert.rejects(M.publish(keys, { name: 'x', html: 'y'.repeat(20 * KB) }, { fetcher }), (e) => e.code === 'full' && /storage of your own/.test(e.message)); await M.publish(keys, { name: 'x', html: 'y' }, { fetcher });
});
test('a person\u2019s spaces and devices come to one key by themselves, sealed in the log', async () => {
  const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')); let n = 0;
  const make = async () => { const s = await openSpace({ name: `p-${++n}`, backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); closers.push(() => s.close()); return s; };
  const shelf = () => { let v = null; return { get: () => v, set: (x) => { v = x; } }; }, a = await make(), b = await make(), c = await make(), laptop = shelf(), phone = shelf();
  const k1 = await settlePool(a, laptop), k2 = await settlePool(b, laptop); assert.equal(k1.pub, k2.pub, 'two spaces on one device');
  const k3 = await settlePool(c, phone); assert.notEqual(k3.pub, k1.pub, 'two devices that never met');
  await settlePool(a, phone); const end = [await settlePool(a, laptop), await settlePool(b, laptop), await settlePool(c, phone)].map((k) => k.pub); assert.equal(new Set(end).size, 1, 'after the phone opened a space of the laptop\u2019s'); assert.equal(end[0], [k1.pub, k3.pub].sort()[0]);
  const before = a.view().length; await settlePool(a, laptop); assert.equal(a.view().length, before, 'and then nothing more is written');
  assert.ok(!JSON.stringify(a.view()).includes(JSON.parse(laptop.get()).priv));
});

test('a device that becomes the owner\u2019s later, and made a key meanwhile, is brought to the one key, whatever order the log is in, and nobody goes on answering', async () => {
  for (const order of [(l) => l, (l) => [...l].reverse()]) for (const apart of [true, false]) {
    const low = { pub: '0'.repeat(64), priv: 'a' }, high = { pub: 'f'.repeat(64), priv: 'b' }, log = []; let both = false;
    const device = (who, mine) => { let v = JSON.stringify(mine), key = null; const now = () => (both ? ['a', 'b'] : [who]); return { get key() { return key; }, store: { get: () => v, set: (x) => { v = x; } }, space: { owner: () => ({ here: true, owns: () => true }), view: () => order(log), setPool: (k) => { key = k; },
      ownerReaders: now, sealReaders: async (s) => { const x = JSON.parse(s); return x.to.includes(who) ? x.to : []; }, sealForOwners: async (t) => JSON.stringify({ to: now(), t }), openForMe: async (s) => { const x = JSON.parse(s); return x.to.includes(who) ? x.t : null; }, append: (op, body) => log.push({ op, body }) } }; };
    const a = device('a', low), b = device('b', high), turn = async (d) => settlePool(d.space, d.store);
    await turn(a); await turn(b); assert.notEqual(a.key.pub, b.key.pub); for (let i = 0; i < 6; i++) { await turn(a); await turn(b); } assert.equal(log.length, 2);
    both = true; for (let i = 0; i < 6; i++) for (const d of apart ? [a, b] : [b, a]) await turn(d);
    assert.equal(a.key.pub, low.pub); assert.equal(b.key.pub, low.pub); assert.ok(log.length <= 4, String(log.length));
  }
});

test('an entry that is signed while the key is being settled still counts (owner() is how things stood when it was asked)', async () => {
  const low = { pub: '0'.repeat(64), priv: 'a' }, high = { pub: 'f'.repeat(64), priv: 'b' }; let signedNow = false, key = null, written = 0;
  const log = [high, low].map((k) => ({ op: 'pool=', body: { pub: k.pub, seal: JSON.stringify(k) } })), v = JSON.stringify(high);
  const space = { owner: () => ({ here: true, owns: () => !signedNow }), view: () => log, openForMe: async (s) => { signedNow = true; return s; }, sealReaders: async () => ['a'], ownerReaders: () => ['a'], sealForOwners: async (t) => t, append: () => { written++; }, setPool: (k) => { key = k; } };
  await settlePool(space, { get: () => v, set() {} }); assert.equal(key.pub, low.pub); assert.equal(written, 0);
});
