// A route for this device only: an address only this computer can reach (a bridge on 127.0.0.1, with its own token). It is used for syncing like any route, but it is never announced in the log,
// put in a link or shown to another member: they could not use it, and the token is nobody else's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { serveCarrier } from '../carrier-http.mjs';
import { isLoopbackRoute } from '../route-policy.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [], closers = [];
test.after(async () => { for (const s of opened) s.close(); for (const c of closers) await c(); });
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
function memory() { const m = new Map(); return { m, async list() { return [...m.keys()]; }, async get(n) { return m.has(n) ? m.get(n) : null; }, async put(n, b) { if (m.has(n)) return 'exists'; m.set(n, Buffer.from(b)); return 'created'; } }; }
async function local(token = 'local-secret-token') { const c = memory(), b = await serveCarrier({ carrier: c, name: 'local', token }); closers.push(() => b.close()); return { ...b, c }; }
const rounds = async (...sp) => { for (let i = 0; i < 3; i++) for (const s of sp) await s.syncOnce(); };

test('which routes may be for this device only: an address on this computer, and nothing a person could be tricked into', () => {
  for (const ok of ['mailbox:http://127.0.0.1:8854#tok', 'mailbox:http://localhost:8854#tok', 'mailbox:http://[::1]:8854#tok', 'relay:http://127.0.0.1:8853', 'mailbox:https://localhost:8443#t']) assert.equal(isLoopbackRoute(ok), true, ok);
  for (const bad of ['mailbox:http://192.168.1.5:8854#tok', 'mailbox:http://example.org#tok', 'mailbox:http://127.0.0.1.evil.example#tok', 'mailbox:http://localhost.evil.example#tok', 'mailbox:http://127.0.0.1@evil.example#tok',
    'mailbox:http://user:pw@127.0.0.1:8854', 'mailbox:http://0.0.0.0:8854', 'mailbox:ftp://127.0.0.1', 'webrtc:peers', 'reticulum:' + 'ab'.repeat(16), 'file:///etc/passwd', 'mailbox:', '', 'nonsense', null, undefined]) assert.equal(isLoopbackRoute(bad), false, String(bad));
});

test('it syncs like any route, shows in the route list as this device\'s own, and is kept out of the log, the link and every other member', async () => {
  const relay = await startRelay(); closers.push(() => relay.close());
  const lc = await local(), A = await open();
  A.append('ws+', { id: 'w1', name: 'SECRET-WORKSPACE-NAME' });
  const link = await A.share({ routes: [`relay:${relay.url}`] }); await A.settle();
  await A.addLocalRoute(lc.route); await rounds(A);
  assert.ok(lc.c.m.size > 0, 'what the space holds reached the local bridge');
  assert.ok(![...lc.c.m.values()].some((v) => v.toString('latin1').includes('SECRET-WORKSPACE-NAME')), 'and only sealed');
  assert.deepEqual(A.localRoutes(), [lc.route]);
  const mine = A.routeList().find((r) => r.uri === lc.route); assert.ok(mine && mine.local === true, 'listed, and marked as this device\'s own'); assert.equal(mine.ok, true);
  const everything = JSON.stringify(A.view()) + await A.share({ routes: [] }) + link;
  assert.ok(!everything.includes('local-secret-token') && !everything.includes(String(lc.port)), 'neither the token nor the address is in the log or in any link');
  const J = await open({ join: link }); await rounds(A, J);
  assert.ok(J.view().some((e) => e.op === 'ws+' && e.body.name === 'SECRET-WORKSPACE-NAME'), 'another member still gets the space, through the relay');
  assert.equal(J.routeList().some((r) => r.uri === lc.route), false, 'and never hears of the local route'); assert.deepEqual(J.localRoutes(), []);
});

test('it is still there after the device restarts, and it is only for this device: a second device of the same person is not given it', async () => {
  const bk = mk(), lc = await local(), relay = await startRelay(); closers.push(() => relay.close());
  const A = await openSpace({ name: 'eodb', ...bk, cells, passphrase: 'a long enough pass', iterations: 1000, autosync: false }); await A.share({ routes: [`relay:${relay.url}`] });
  await A.addLocalRoute(lc.route); assert.deepEqual(A.localRoutes(), [lc.route]); A.close();
  const again = await openSpace({ name: 'eodb', ...bk, cells, passphrase: 'a long enough pass', iterations: 1000, autosync: false }); opened.push(again);
  assert.deepEqual(again.localRoutes(), [lc.route], 'kept with this device\'s secrets');
  again.append('ws+', { id: 'w2', name: 'after the restart' }); await again.settle(); const before = lc.c.m.size; await rounds(again);
  assert.ok(lc.c.m.size > before, 'and it is used again at once');
});

test('a member who joined by a link may have a route of their own, and it announces nothing to anyone', async () => {
  const relay = await startRelay(); closers.push(() => relay.close());
  const A = await open(), link = await A.share({ routes: [`relay:${relay.url}`] }); A.append('ws+', { id: 'w1', name: 'shared' }); await A.settle();
  const J = await open({ join: link }), mine = await local('joiner-own-token'); await rounds(A, J);
  const heard = JSON.stringify(A.view()).length, aRoutes = A.routeList().length;
  await J.addLocalRoute(mine.route); await rounds(A, J);
  assert.ok(mine.c.m.size > 0, 'the guest\'s own bridge holds the space');
  assert.equal(JSON.stringify(A.view()).length, heard, 'nothing was written to the log for it'); assert.equal(A.routeList().length, aRoutes, 'and the founder is not told');
  assert.equal(A.routeList().some((r) => r.uri === mine.route), false);
});

test('an address that is not on this computer is refused, whatever it looks like', async () => {
  const A = await open(); await A.share({ routes: ['relay:http://127.0.0.1:9'] });
  for (const bad of ['mailbox:http://example.org#tok', 'mailbox:http://192.168.0.9:8854#tok', 'webrtc:peers', 'reticulum:' + 'ab'.repeat(16), '']) await assert.rejects(A.addLocalRoute(bad), (e) => e.code === 'BAD_ROUTE' && /this computer/.test(e.message), JSON.stringify(bad));
  assert.deepEqual(A.localRoutes(), []);
});

test('removing it stops the syncing to it; a bridge that is down is shrugged off and shows as not answering, and the other routes go on', async () => {
  const relay = await startRelay(); closers.push(() => relay.close());
  const down = await serveCarrier({ carrier: memory(), token: 'x' }), lc = await local(), A = await open();
  await A.share({ routes: [`relay:${relay.url}`] }); A.append('ws+', { id: 'w1', name: 'one' }); await A.settle();
  await A.addLocalRoute(down.route); await A.addLocalRoute(lc.route); await down.close(); await rounds(A);
  const dead = A.routeList().find((r) => r.uri === down.route); assert.ok(dead && dead.ok === false && dead.error, 'the bridge that is down says so: ' + JSON.stringify(dead));
  assert.equal(A.routeList().find((r) => r.uri === lc.route).ok, true, 'the one that is up carries on'); assert.equal(A.routeList().find((r) => r.uri === `relay:${relay.url}`).ok, true, 'and so does the relay');
  assert.equal(await A.removeLocalRoute(lc.route), true); assert.equal(await A.removeLocalRoute(lc.route), false, 'there was no such route the second time');
  const held = lc.c.m.size; A.append('ws+', { id: 'w2', name: 'two' }); await A.settle(); await rounds(A);
  assert.equal(lc.c.m.size, held, 'nothing more goes to a route that was removed'); assert.equal(A.routeList().some((r) => r.uri === lc.route), false);
});
