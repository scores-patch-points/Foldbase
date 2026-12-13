// Taking a device out of a network whose route is an account (a mailbox: whoever reaches the account reaches the route). A key change makes a new epoch key; the devices that stay keep the old ones, and a link made
// afterwards carries them, so the history already on the route is read under its own epoch and is NOT sent again. What is attacked: what the removal costs, whether the removed device can read what comes after,
// whether a device that joins afterwards gets the history, and whether a removed device can still get anything into the network by writing under the old key.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, joinLink } from '../engine.mjs';
import * as Outlook from '../outlook.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as S from './mail-standins.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const ID = 'tenant1.example/11111111-2222-3333-4444-555555555555', opened = [], servers = [];
after(() => { for (const s of opened) s.close(); for (const s of servers) { s.closeAllConnections(); s.close(); } });
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => { servers.push(s); r(`http://127.0.0.1:${s.address().port}`); }));
const names = (sp) => sp.view().filter((e) => e.op === 'ws+').map((e) => e.body.name).sort();
const sync = async (...s) => { for (let i = 0; i < 3; i++) for (const x of s) await x.syncOnce(); };

/** one mailbox, the account of one person, and any number of that person's devices on it */
async function account() {
  const g = S.graph(), api = await listen(g.server), carrier = () => Outlook.outlookCarrier(ID, { token: () => 'ok', api: api + '/v1.0', fresh: 0, shard: 8000 });
  const open = async (x = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, adapters: { outlook: carrier }, ...x }); opened.push(s); return s; };
  return { g, open, carrier };
}
const idOf = (a, b) => a.devices().find((d) => d.id === b.writer.split('.')[1]).pub;
async function history(n = 30, size = 0) { const W = await account(), a = await W.open(), link = await a.share({ routes: [`outlook:${ID}`] }); for (let i = 1; i <= n; i++) { a.append('ws+', { id: `h${i}`, name: `HISTORY-${i}`, ...(size ? { pad: 'x'.repeat(size) } : {}) }); await a.settle(); await a.syncOnce(); } return { W, a, link }; }
const sizeOf = (g, from = 0) => g.messages.slice(from).reduce((n, m) => n + (m.text || '').length + (m.bytes || '').length, 0);

test('removing a device does not send the history again: the devices that stay read it under the epoch it was sealed under', async () => {
  const { W, a, link } = await history(20, 15_000), b = await W.open({ join: link }), c = await W.open({ join: link }); await sync(a, b, c, a, b, c); assert.equal(names(c).length, 20);
  const held = sizeOf(W.g), before = W.g.messages.length; await a.removeDevices([idOf(a, b)]); await sync(a, c, a, c); const wrote = sizeOf(W.g, before);
  if (process.env.SHOW_COST) console.log(`COST history ${held} bytes, removal wrote ${wrote} bytes in ${W.g.messages.length - before} messages`);
  assert.ok(wrote < held * 0.1, `the removal wrote ${wrote} bytes against a history of ${held}: not the history again`);
  a.append('ws+', { id: 'after', name: 'AFTER-REMOVAL' }); await a.settle(); await sync(a, c, a, c);
  assert.equal(names(c).length, 21, 'the device that stayed has the history and what came after'); assert.ok(names(c).includes('AFTER-REMOVAL')); assert.equal(names(a).length, 21);
});

test('the removed device keeps what it had and reads nothing written after', async () => {
  const { W, a, link } = await history(10), b = await W.open({ join: link }), c = await W.open({ join: link }); await sync(a, b, c, a, b, c); assert.equal(names(b).length, 10);
  await a.removeDevices([idOf(a, b)]); a.append('ws+', { id: 'after', name: 'AFTER-REMOVAL' }); await a.settle(); await sync(a, c, a, c); await b.syncOnce().catch(() => {});
  assert.equal(names(b).length, 10, 'what it held is still there'); assert.ok(!names(b).includes('AFTER-REMOVAL'), 'and nothing newer'); assert.ok(names(c).includes('AFTER-REMOVAL'));
});

test('a device added after the removal gets the whole history from the route alone, because its link carries the earlier key', async () => {
  const { W, a, link } = await history(20, 6_000), b = await W.open({ join: link }); await sync(a, b, a, b); const held = sizeOf(W.g), start = W.g.messages.length;
  await a.removeDevices([idOf(a, b)]); await a.syncOnce(); const fresh = await a.share(); assert.equal(parseJoin(fresh).keys.length, 1, 'the link carries the one earlier key');
  const d = await W.open({ join: fresh }); await sync(d, a, d); assert.equal(names(d).length, 20, 'all twenty, written before the device existed');
  assert.ok(sizeOf(W.g, start) < held * 0.2, `and the founder did not send them again: the removal and the new device together wrote ${sizeOf(W.g, start)} bytes against a history of ${held}`);
  a.append('ws+', { id: 'x', name: 'NEW-EPOCH' }); await a.settle(); await sync(a, d, a, d); assert.ok(names(d).includes('NEW-EPOCH'), 'and it reads what is written under the new epoch too');
  await a.removeDevices([idOf(a, d)]); const third = await a.share(); assert.equal(parseJoin(third).keys.length, 2, 'two rotations, two earlier keys');
  const e = await W.open({ join: third }); await sync(e, a, e); assert.equal(names(e).length, 21, 'and a device that joins after both reads what was written under all three epochs');
});

test('a link from before this change (no earlier keys) still joins, in the short and the long form', async () => {
  const { W, a, link } = await history(3); const p = parseJoin(link); assert.equal(p.keys, undefined, 'none to carry yet');
  const short = joinLink({ space: p.space, routes: p.routes, key: p.key, root: p.root, invite: p.invite }), long = `eodb-join:1:${Buffer.from(JSON.stringify({ v: 1, ...p })).toString('base64url')}`;
  for (const l of [short, long]) { const x = await W.open({ join: l }); await sync(x, a); assert.equal(names(x).length, 3); }
  assert.throws(() => parseJoin(joinLink({ space: p.space, routes: p.routes, key: p.key, root: p.root, invite: p.invite, keys: ['nothex'] })), /earlier keys are malformed/);
  assert.throws(() => parseJoin(joinLink({ space: p.space, routes: p.routes, key: p.key, root: p.root, invite: p.invite, keys: Array(33).fill('a'.repeat(64)) })), /earlier keys/, 'and a link cannot carry a hundred of them');
});

test('a removed device that writes under the old key before it learns it was removed gets nothing into the network: what it wrote is read, and refused', async () => {
  const { W, a, link } = await history(5), b = await W.open({ join: link }), c = await W.open({ join: link }); await sync(a, b, c, a, b, c);
  await a.removeDevices([idOf(a, b)]); await a.syncOnce();
  b.append('ws+', { id: 'forged', name: 'FROM-THE-REMOVED-DEVICE' }); await b.settle(); await b.syncOnce().catch(() => {});   // it still has the old key, and writes before it has read the news
  await sync(a, c, a, c); assert.ok(!names(a).includes('FROM-THE-REMOVED-DEVICE')); assert.ok(!names(c).includes('FROM-THE-REMOVED-DEVICE'), 'refused by the ones who stayed, though the ring lets them read the old epoch');
  assert.ok(W.g.messages.length > 0);
});
