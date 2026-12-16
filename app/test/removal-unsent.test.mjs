// When a member may seal and send. After a device is removed, nothing a remaining member has yet to send goes out under the key the removed device still holds: not what it writes before it has heard of
// the removal, not what it had written and not sent when the removal happened, not over a connection still open to that device. The same at a scheduled change of era: what a member sends afterwards is
// not left readable by the space key alone. Real engines over a real relay, and what is judged is what the old key opens there.
// What would show it wrong: anything new in the old box after the member syncs; the writing not arriving for those who stay. Every negative assertion has a positive control.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { install } from './rtc-standin.mjs';
import { openSpace, parseJoin, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import * as BX from '../keys/def-ground/box.mjs';

install();
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const relays = [], spaces = [];
const closeAll = async () => { for (const s of spaces.splice(0)) s.close(); for (const r of relays.splice(0)) await r.close(); };
test.after(closeAll);
test.afterEach(closeAll);
const open = async (extra = {}) => { const s = await openSpace({ name: 'Foldbase', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, passphrase: 'pw', iterations: 1000, ...extra }); spaces.push(s); return s; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const write = (s, n) => s.append('ws+', { id: n.split(' ').join('-'), name: n });
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const sync = async (list, rounds = 3) => { for (let r = 0; r < rounds; r++) for (const s of list) { await s.settle(); await s.syncOnce(); } };

/** a space with its founder and `n` members, all in step over a relay; `key` is the key they all hold now */
async function network(n, extra = {}) {
  const relay = await startRelay({ port: 0 }); relays.push(relay);
  const F = await open(extra), link = await F.share({ routes: [`relay:${relay.url}`] }); await F.settle();
  const members = []; for (let i = 0; i < n; i++) members.push(await open({ join: link, ...extra }));
  await sync([F, ...members]);
  return { relay, F, members, link, key: parseJoin(link).key };
}
/** the names in the box a key opens, as the relay holds them */
const boxOf = async (relay, key) => [...(relay.boxes.get(await BX.boxOf(await BX.passFor(key, relay.url)))?.keys() || [])].sort();
/** everything on the relay that somebody can read who holds this key and nothing else, as text */
async function readWith(relay, key) {
  const raw = Object.assign(N.httpCarrier(relay.url, { spaceKey: key }), { routeUri: relay.url });
  const c = N.segmentCarrier(raw, await N.importKey(key), 'test', N.nameSealer(key));
  let out = '';
  for (const n of await c.list()) { const b = await c.get(n); if (b) out += Buffer.from(b).toString('utf8'); }
  return out;
}

test('control: with no key change, what a member writes is on the relay after one pass, and a holder of the key can read it there', async () => {
  const { relay, F, members: [G], key } = await network(1);
  write(G, 'an ordinary change'); await G.settle(); await G.syncOnce();
  assert.ok((await readWith(relay, key)).includes('an ordinary change'));
  await F.syncOnce();
  assert.ok(names(F).includes('an ordinary change'));
});

test('written while the member was offline: the removed device cannot read it, and those who stay get it', async () => {
  const { relay, F, members: [G, L], key } = await network(2);
  write(G, 'before the removal'); await sync([G, F, L]);
  assert.ok((await readWith(relay, key)).includes('before the removal'), 'control: the old key reads what was written while everyone belonged');
  assert.equal((await F.removeDevices([L.devicePub])).removed, 1);
  await sync([F], 1);
  const old = await boxOf(relay, key);
  assert.ok(old.length > 0, 'control: there is an old box');
  // G has not synced since, and knows of no removal
  write(G, 'written while offline'); await G.settle();
  await G.syncOnce();
  assert.ok(!(await readWith(relay, key)).includes('written while offline'), 'the first pass back put none of it where the old key opens it');
  assert.deepEqual(await boxOf(relay, key), old, 'nor anything else');
  await sync([G, F]);
  assert.ok(names(F).includes('written while offline'), 'it arrives for those who stay');
  assert.deepEqual(await boxOf(relay, key), old);
  await L.syncOnce();
  assert.ok(!names(L).includes('written while offline'), 'and the removed device, reading with what it has, has none of it');
});

test('written before the removal and not yet sent when it happened: the same', async () => {
  const { relay, F, members: [G, L], key } = await network(2);
  write(G, 'written and not sent'); await G.settle();
  assert.ok(!(await readWith(relay, key)).includes('written and not sent'), 'control: it has not left this device');
  assert.equal((await F.removeDevices([L.devicePub])).removed, 1);
  await sync([F], 1);
  const old = await boxOf(relay, key);
  await G.syncOnce();
  assert.ok(!(await readWith(relay, key)).includes('written and not sent'));
  assert.deepEqual(await boxOf(relay, key), old);
  await sync([G, F]);
  assert.ok(names(F).includes('written and not sent'), 'it arrives for those who stay');
  await L.syncOnce();
  assert.ok(!names(L).includes('written and not sent'));
});

test('a file added and not yet sent: its bytes do not go out under the old key either', async () => {
  const { relay, F, members: [G, L], key } = await network(2);
  const bytes = new TextEncoder().encode('the contents of a file '.repeat(200)), hash = sha(bytes);
  G.blobs.put(hash, bytes, 'text/plain');
  G.append('file+', { ws: 'w1', hash, name: 'unsent.txt', size: bytes.length, type: 'text/plain', at: 'now' });
  await G.settle();
  assert.equal((await F.removeDevices([L.devicePub])).removed, 1);
  await sync([F], 1);
  const old = await boxOf(relay, key);
  await G.syncOnce();
  assert.deepEqual(await boxOf(relay, key), old, 'no object of any kind: not the entry, not the bytes');
  await sync([G, F]);
  assert.deepEqual(await boxOf(relay, key), old);
  assert.ok(await F.fetchFile(hash), 'control: the bytes did go out, and those who stay can have them');
});

test('a member that missed two key changes writes under neither of the old keys', async () => {
  const { relay, F, members: [G, L, M], key } = await network(3);
  assert.equal((await F.removeDevices([L.devicePub])).removed, 1);
  await sync([F], 1);
  await sync([M]);   // M stays in step, G is away
  const between = parseJoin(await F.share()).key;
  assert.notEqual(between, key, 'control: the key has changed once');
  assert.equal((await F.removeDevices([M.devicePub])).removed, 1);
  await sync([F], 1);
  const first = await boxOf(relay, key);
  write(G, 'after two removals'); await G.settle();
  for (let i = 0; i < 6 && !names(F).includes('after two removals'); i++) { await G.syncOnce(); await F.syncOnce(); }
  assert.ok(names(F).includes('after two removals'), 'it arrives');
  assert.ok(!(await readWith(relay, key)).includes('after two removals'), 'not under the first key');
  assert.ok(!(await readWith(relay, between)).includes('after two removals'), 'nor under the one between');
  assert.deepEqual(await boxOf(relay, key), first);
});

test('a connection still open to the removed device is not sent the writing either', async () => {
  const rtc = { pollMs: 30, listenMs: 0, answerMs: 3000, callMs: 1500, waits: [0, 100, 300] };
  const { F, members: [G, L] } = await network(2, { rtc, peersFirst: false });
  const id = (s) => s.devicePub.slice(0, 8), linked = () => G.directPeers().includes(id(L)) && L.directPeers().includes(id(G));
  await G.setDirect(true); await L.setDirect(true);
  for (let i = 0; i < 200 && !linked(); i++) { await sync([G, L], 1); await sleep(40); }
  assert.ok(linked(), 'control: the two members are connected straight to each other');
  write(G, 'while still friends'); await G.settle(); await G.syncOnce(); await L.syncOnce();
  assert.ok(names(L).includes('while still friends'), 'control: they were in step');
  assert.equal((await F.removeDevices([L.devicePub])).removed, 1);
  await sync([F], 1);
  assert.ok(linked(), 'control: neither has heard yet, so the connection is still open');
  write(G, 'after the removal'); await G.settle();
  await G.syncOnce();
  await L.syncOnce();
  assert.ok(!names(L).includes('after the removal'));
  for (let i = 0; i < 6 && !names(F).includes('after the removal'); i++) { await G.syncOnce(); await F.syncOnce(); }
  assert.ok(names(F).includes('after the removal'), 'it arrives for those who stay');
});

// ---- the same hole at a scheduled change of era (keys/rec-pattern/eras.mjs): the space key stays, and what new pieces are sealed under changes ------------------------------------------------------------
const DAY = 86400e3;
async function eraNetwork() {
  const t = { now: Date.parse('2026-01-01T00:00:00Z') };
  const net = await network(1, { eras: { everyMs: 7 * DAY, now: () => t.now } });
  assert.ok(net.F.devices().every((d) => d.ready), 'control: the member has a key to be left the new era under');
  return { ...net, G: net.members[0], t };
}
/** the era ends and the founder's device sees that it has, with the member away */
async function eraEnds({ F, relay, key, t }) {
  t.now += 8 * DAY;
  await F.settle(); await F.syncOnce();
  write(F, 'the founder after the era ended'); await F.settle(); await F.syncOnce();
  assert.ok(!(await readWith(relay, key)).includes('the founder after the era ended'), 'control: the era has changed, and what the founder writes is shut to the space key alone');
}

test('era, written while the member was offline: the first pass back seals under the new era', async () => {
  const net = await eraNetwork(), { relay, F, G, key, t } = net;
  t.now += 6 * DAY;
  write(G, 'six days in'); await sync([G, F], 2);
  assert.ok((await readWith(relay, key)).includes('six days in'), 'control: before the era ends the space key alone reads what a member writes');
  await eraEnds(net);
  write(G, 'the member after the era ended'); await G.settle();
  await G.syncOnce();
  assert.ok(!(await readWith(relay, key)).includes('the member after the era ended'));
  await sync([G, F]);
  assert.ok(names(F).includes('the member after the era ended'), 'it arrives');
  assert.ok(!(await readWith(relay, key)).includes('the member after the era ended'));
});

test('era, written before it ended and not yet sent when it did: the same', async () => {
  const net = await eraNetwork(), { relay, F, G, key } = net;
  write(G, 'written before, sent after'); await G.settle();
  assert.ok(!(await readWith(relay, key)).includes('written before, sent after'), 'control: it has not left this device');
  await eraEnds(net);
  await G.syncOnce();
  assert.ok(!(await readWith(relay, key)).includes('written before, sent after'));
  await sync([G, F]);
  assert.ok(names(F).includes('written before, sent after'), 'it arrives');
  assert.ok(!(await readWith(relay, key)).includes('written before, sent after'));
});
