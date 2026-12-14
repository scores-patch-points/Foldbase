// Attacks that worked once, kept as tests.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin } from '../engine.mjs';
import { server } from '../serve.mjs';
import { smtpSend } from '../mail.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as C from '../vendor/pharos/carrier.mjs';
import * as N from '../net.mjs';
import { PASS_HEADER, passFor } from '../keys/def-ground/box.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = []; let base;
const open = async (o = {}, b = mk()) => { const s = await openSpace({ name: 'home', ...b, cells, autosync: false, ...o }); opened.push(s); return s; };
const routes = async () => { if (!base) { await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; } return [`relay:${base}`]; };
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
after(() => { for (const s of opened) s.close(); server.closeAllConnections(); server.close(); });

test('a link cannot be opened over a space that already holds data', async () => {
  const A = await open(); const link = await A.share({ routes: await routes() });
  const mine = mk(); const V = await open({}, mine); V.append('ws+', { id: 'w1', name: 'private' }); await V.settle();
  await assert.rejects(open({ join: link }, mine), /already holds your data/);
  assert.equal((await open({}, mine)).role, 'solo');
});

test('malformed entries from a mirror neither stop syncing nor stop the space opening', async () => {
  const fb = mk(); const F = await open({}, fb); F.append('ws+', { id: 'w1', name: 'a' });
  const link = await F.mirrorLink({ routes: await routes() }); const M = await open({ join: link });
  core.weave(M._handle, { cell: 'EVA·Pattern', kind: 'signature', addr: 'signature:bad', body: { key: '00', ids: 5, sig: '00' } });
  core.weave(M._handle, { cell: 'DEF·Pattern', kind: 'capability', addr: 'capability:bad', body: { subject: 's', writer: 'w', scope: [5, 'a'], rights: ['read'], grantedBy: 'x', sig: '00' } });
  await C.publish(M._handle, N.sealedCarrier(N.httpCarrier(base, { spaceKey: parseJoin(link).key }), await N.importKey(parseJoin(link).key)));
  assert.equal((await F.syncOnce()).error, undefined); await F.settle();
  assert.deepEqual(names(await open({}, fb)), ['a']);
});

test('a name planted in a writer lane does not stop that writer publishing', async () => {
  const F = await open(); F.append('ws+', { id: 'w1', name: 'a' }); const link = await F.share({ routes: await routes() }); await F.settle(); await F.syncOnce();
  const planted = await fetch(`${base}/o/${encodeURIComponent(`${F.writer}/999999-999999-00000000.seg`)}`, { method: 'PUT', body: 'junk', headers: { [PASS_HEADER]: await passFor(parseJoin(link).key, base) } });   // by a member: the box takes nothing from anyone else
  assert.equal(planted.status, 201);
  F.append('ws+', { id: 'w2', name: 'b' }); await F.settle();
  assert.ok((await F.syncOnce()).published > 0);
  assert.deepEqual(names(await open({ join: link })), ['a', 'b']);
});

test('the bridges refuse another web page, and a bad address does not stop the server', async () => {
  await routes();
  for (const p of ['/oc/session', '/mail/fetch']) assert.equal((await fetch(base + p, { headers: { origin: 'https://evil.example' } })).status, 403, p);
  assert.equal((await fetch(`${base}/o/%`)).status, 400);
  assert.equal((await fetch(`${base}/health`)).status, 200);
});

test('mail fields cannot smuggle extra recipients or headers', async () => {
  await assert.rejects(smtpSend({ host: 'smtp.example.org', user: 'u', pass: 'p', to: 'a@x>\r\nRCPT TO:<b@y' }), /line breaks/);
});

// Found by resilience testing: an edit made while the relay was unreachable, followed by a reload, was never delivered.
test('what a device wrote before a reload is still delivered afterwards, and is counted as waiting until it is', async () => {
  const route = (await routes())[0], fb = mk(), F = await open({}, fb);
  F.append('ws+', { id: 'w1', name: 'first' }); const link = await F.share({ routes: [route] }); await F.settle(); await F.syncOnce();
  const G = await open({ join: link });
  const real = globalThis.fetch; globalThis.fetch = async () => { throw new Error('offline'); };
  try { F.append('ws+', { id: 'w2', name: 'written offline' }); await F.settle(); assert.ok((await F.syncOnce()).error); assert.ok(F.report().share.pending > 0); F.close(); } finally { globalThis.fetch = real; }
  const again = await open({ tab: 'later' }, fb); await again.syncOnce(); await G.syncOnce();
  assert.deepEqual(names(G), ['first', 'written offline']);
  assert.equal(again.report().share.pending, 0);
});

test('a send that fails does not stop this device receiving, and a relay that lost its data is refilled', async () => {
  const route = (await routes())[0], F = await open(); F.append('ws+', { id: 'w1', name: 'a' });
  const link = await F.share({ routes: [route] }); await F.settle(); await F.syncOnce(); const G = await open({ join: link });
  F.append('ws+', { id: 'w2', name: 'from founder' }); await F.settle(); await F.syncOnce();
  G.append('ws+', { id: 'w3', name: 'from guest' }); await G.settle();
  const real = globalThis.fetch; globalThis.fetch = async (u, o = {}) => (o.method === 'PUT' ? new Response('busy', { status: 429 }) : real(u, o));
  try { const r = await G.syncOnce(); assert.match(r.error, /could not send/); assert.ok(names(G).includes('from founder')); assert.ok(G.report().share.pending > 0); } finally { globalThis.fetch = real; }
  assert.equal((await G.syncOnce()).error, undefined); await F.syncOnce(); assert.ok(names(F).includes('from guest'));
});
