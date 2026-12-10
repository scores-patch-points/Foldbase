// A network's ID and each device's, what each place and device is for, who the network is for, and the verdict: through the real engine, a real relay, and two devices that only meet there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { serveCarrier } from '../carrier-http.mjs';
import { isId } from '../network-id.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], closers = [];
test.after(async () => { for (const s of opened) s.close(); for (const c of closers) await c(); });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const rounds = async (...sp) => { for (let i = 0; i < 4; i++) for (const s of sp) await s.syncOnce(); };
const relay = async () => { const r = await startRelay(); closers.push(() => r.close()); return r; };
async function pair() { const r = await relay(), A = await open(), link = await A.share({ routes: [`relay:${r.url}`] }); const J = await open({ join: link }); await rounds(A, J); return { r, A, J, uri: `relay:${r.url}` }; }
const localBridge = async () => { const m = new Map(), b = await serveCarrier({ carrier: { list: async () => [...m.keys()], get: async (n) => m.get(n) ?? null, put: async (n, x) => { if (m.has(n)) return 'exists'; m.set(n, Buffer.from(x)); return 'created'; } }, token: 't-' + Math.random().toString(36).slice(2) }); closers.push(() => b.close()); return b; };
const addFile = (sp, name, size) => { const bytes = new Uint8Array(size).map((_, i) => (i * 13 + name.length) & 255), hash = sp.sha(bytes); sp.blobs.put(hash, bytes, 'application/octet-stream'); sp.append('file+', { ws: 'w1', hash, name, size, type: 'application/octet-stream' }); return hash; };

test('everyone in a network sees the same network ID; each device has its own node ID, and the one another member works out for a device is the one it shows itself', async () => {
  const { A, J } = await pair(), a = A.ids(), j = J.ids();
  assert.ok(isId(a.network) && isId(a.node) && isId(j.node)); assert.equal(a.network, j.network, 'one network, one ID'); assert.notEqual(a.node, j.node);
  const jSelf = J.nodeRoles().find((n) => n.self), seenByA = A.nodeRoles().find((n) => n.id === jSelf.id);
  assert.ok(seenByA, 'the founder lists the joiner'); assert.equal(seenByA.nodeId, j.node, 'the founder works out the joiner\'s node ID from its key alone, and it matches'); assert.equal(jSelf.nodeId, j.node);
  assert.ok(J.nodeRoles().some((n) => n.nodeId === a.node && !n.self), 'and the joiner works out the founder\'s');
  const other = await open(); assert.notEqual(other.ids().network, a.network, 'a different network has a different ID'); assert.notEqual(other.ids().node, a.node);
});

test('the IDs are the same each time the device opens the network, and a device\'s role survives a restart', async () => {
  const bk = mk(), pw = { passphrase: 'a long enough pass', iterations: 1000 };
  const A = await openSpace({ name: 'eodb', ...bk, cells, ...pw, autosync: false }), before = A.ids();
  assert.equal(A.nodeRole(), 'node'); await A.setNodeRole('server'); A.close();
  const again = await openSpace({ name: 'eodb', ...bk, cells, ...pw, autosync: false }); opened.push(again);
  assert.deepEqual(again.ids(), before, 'the same IDs'); assert.equal(again.nodeRole(), 'server', 'and still a server');
  assert.equal(again.nodeRoles().find((n) => n.self).role, 'server');
});

test('a server keeps a full copy: a device that is not one fetches a file only when asked, and once it is a server it fetches everything, until it stops being one', async () => {
  const { A, J } = await pair(); const h1 = addFile(A, 'one.bin', 40_000); await A.settle(); await A.blobs.settled(); await rounds(A, J);
  assert.equal(J.blobs.has(h1), false, 'an ordinary device does not fetch what it was not asked for');
  const r = await J.setNodeRole('server'); assert.deepEqual(r, { role: 'server', announced: true }); await rounds(A, J);
  assert.equal(J.blobs.has(h1), true, 'a server fetches it');
  await J.setNodeRole('node'); const h2 = addFile(A, 'two.bin', 30_000); await A.settle(); await A.blobs.settled(); await rounds(A, J);
  assert.equal(J.blobs.has(h2), false, 'and stops fetching new files once it is not a server'); assert.equal(J.blobs.has(h1), true, 'what it already holds stays');
});

test('a device\'s role reaches the others through the log, and a device can say only what it is itself', async () => {
  const { A, J } = await pair(), jid = J.nodeRoles().find((n) => n.self).id;
  assert.equal(A.nodeRoles().find((n) => n.id === jid).role, 'node', 'a device that has not said is a node');
  await J.setNodeRole('server'); await rounds(A, J);
  assert.equal(A.nodeRoles().find((n) => n.id === jid).role, 'server', 'the founder hears that the joiner is a server'); assert.equal(A.nodeRoles().find((n) => n.self).role, 'node');
  await A.setNodeRole('server'); await rounds(A, J); assert.equal(J.nodeRoles().find((n) => n.id !== jid && !n.self).role, 'server', 'and the joiner hears that the founder is');
  await J.setNodeRole('node'); await rounds(A, J); assert.equal(A.nodeRoles().find((n) => n.id === jid).role, 'node', 'the newest word counts');
  await assert.rejects(J.setNodeRole('boss'), (e) => e.code === 'BAD_ROLE');
});

test('what a place is for: the founder says it and every device sees it; a joined device cannot say it for a shared place, only for a route of its own', async () => {
  const { A, J, uri } = await pair();
  assert.deepEqual(A.placeRoles(), {}, 'nothing said yet: a place starts as its kind says');
  assert.deepEqual(await A.setPlaceRole(uri, 'personal'), { role: 'personal', shared: true }); await rounds(A, J);
  assert.equal(A.placeRoles()[uri], 'personal'); assert.equal(J.placeRoles()[uri], 'personal', 'the joiner sees it');
  await A.setPlaceRole(uri, 'dead-drop'); await rounds(A, J); assert.equal(J.placeRoles()[uri], 'dead-drop', 'the newest word counts');
  await assert.rejects(J.setPlaceRole(uri, 'personal'), (e) => e.code === 'NOT_FOUNDER'); assert.equal(A.placeRoles()[uri], 'dead-drop', 'and it changed nothing');
  await assert.rejects(A.setPlaceRole('relay:https://nowhere.example', 'personal'), (e) => e.code === 'NO_SUCH_PLACE'); await assert.rejects(A.setPlaceRole(uri, 'server'), (e) => e.code === 'BAD_ROLE');
  const mine = await localBridge(); await J.addLocalRoute(mine.route); assert.deepEqual(await J.setPlaceRole(mine.route, 'dead-drop'), { role: 'dead-drop', shared: false });
  await rounds(A, J); assert.equal(J.placeRoles()[mine.route], 'dead-drop'); assert.equal(A.placeRoles()[mine.route], undefined, 'a route of its own, and its role, are only this device\'s');
});

test('a place\'s role on a route only this device has is kept across a restart', async () => {
  const bk = mk(), pw = { passphrase: 'a long enough pass', iterations: 1000 }, lc = await localBridge(), r = await relay();
  const A = await openSpace({ name: 'eodb', ...bk, cells, ...pw, autosync: false }); await A.share({ routes: [`relay:${r.url}`] }); await A.addLocalRoute(lc.route); await A.setPlaceRole(lc.route, 'dead-drop'); A.close();
  const again = await openSpace({ name: 'eodb', ...bk, cells, ...pw, autosync: false }); opened.push(again);
  assert.equal(again.placeRoles()[lc.route], 'dead-drop');
});

test('who the network is for is said by the founder and seen by everyone, and defaults to me', async () => {
  const { A, J } = await pair();
  assert.equal(A.audience(), 'me'); assert.equal(J.audience(), 'me');
  await A.setAudience('others'); await rounds(A, J); assert.equal(A.audience(), 'others'); assert.equal(J.audience(), 'others');
  await assert.rejects(J.setAudience('me'), (e) => e.code === 'NOT_FOUNDER'); await assert.rejects(A.setAudience('everyone'), (e) => e.code === 'BAD_AUDIENCE'); assert.equal(J.audience(), 'others');
  await A.setAudience('me'); await rounds(A, J); assert.equal(J.audience(), 'me');
});

test('the summary has what the badge and the window show, and its verdict follows what the places and devices are for', async () => {
  const { A, J, uri } = await pair(), s = A.networkSummary();
  assert.deepEqual(Object.keys(s).sort(), ['audience', 'deviceName', 'founder', 'ids', 'members', 'mirror', 'missing', 'nodes', 'places', 'plan', 'role', 'spaceName']);
  assert.ok(Array.isArray(s.members) && s.members.every((m) => !('box' in m) && typeof m.verified === 'boolean'), 'the people the page is told of carry no key to be written to, only whether their code was checked');
  assert.equal(s.founder, true); assert.equal(J.networkSummary().founder, false); assert.equal(s.ids.node, A.ids().node); assert.equal(s.nodes.filter((n) => n.self).length, 1); assert.equal(s.nodes.length, 2);
  assert.equal(s.plan.state, 'needs-meeting-point', 'a relay on 127.0.0.1 can be reached only from this computer, so it starts as a bridge and not a meeting point'); assert.equal(s.places.find((p) => p.uri === uri).label.length > 0, true);
  await A.setPlaceRole(uri, 'dead-drop'); assert.equal(A.networkSummary().plan.state, 'ready', 'until the founder says every device can reach it'); assert.equal(A.networkSummary().plan.dot, 'ok');
  await A.setPlaceRole(uri, 'personal'); assert.equal(A.networkSummary().plan.state, 'needs-meeting-point', 'the same relay as personal storage is not a meeting point');
  await A.setNodeRole('server'); assert.equal(A.networkSummary().plan.state, 'ready', 'but a server is'); assert.equal(A.networkSummary().plan.servers.length, 1);
  await rounds(A, J); assert.equal(J.networkSummary().plan.state, 'ready', 'and the joiner reaches the same verdict from the log');
  await A.setNodeRole('node'); await rounds(A, J); assert.equal(J.networkSummary().plan.state, 'needs-meeting-point');
});

test('a device cannot speak for another, and a joined device cannot speak for the network: entries that say so are ignored', async () => {
  const { A, J, uri } = await pair(), jid = J.nodeRoles().find((n) => n.self).id, Loc = await import('../vendor/pharos/locator.mjs');
  Loc.announce(A._handle, { scope: 'node', uri: `node:${jid}`, caps: { role: 'server' } });
  assert.equal(A.nodeRoles().find((n) => n.id === jid).role, 'node', 'a forged word from the founder about the joiner\'s role is ignored');
  Loc.announce(J._handle, { scope: 'space', uri, caps: { role: 'personal' } }); assert.equal(J.placeRoles()[uri], undefined, 'a joined device\'s own word about a shared place is ignored, even on that device');
  Loc.announce(J._handle, { scope: 'network', uri: 'network:audience', caps: { people: 'others' } }); assert.equal(J.audience(), 'me', 'and so is its word about who the network is for');
  await rounds(A, J); assert.equal(A.placeRoles()[uri], undefined); assert.equal(A.audience(), 'me');
});

test('a device that is not yet shared with anything is only on this device, and says what is missing', async () => {
  const A = await open(), s = A.networkSummary();
  assert.equal(s.plan.state, 'solo'); assert.equal(s.plan.dot, 'solo'); assert.equal(s.places.length, 0); assert.ok(isId(s.ids.network) && isId(s.ids.node));
  await A.setNodeRole('server'); assert.equal(A.networkSummary().plan.state, 'ready', 'a server is a way to stay in sync even before anything else');
});
