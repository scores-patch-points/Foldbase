// Filen as storage and as a route, against a stand-in (NOT the real service). The formats themselves were compared once with Filen's own SDK.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { filenLogin, filenFolder, filenCarrier, filenSession, filenRoute } from '../filen.mjs';
import { prepare, openStorage, checkStorage } from '../inbox-storage.mjs';
import { vetRoute } from '../route-policy.mjs';
import { filen } from './filen-standin.mjs';

const login = (s, extra = {}) => filenLogin({ email: 'me@x.org', password: 'correct horse', ...extra }, { fetcher: s.fetcher });
const text = new TextDecoder(), bytes = (t) => new TextEncoder().encode(t);

test('signing in keeps a session, never the password; a wrong one and a missing code are said plainly', async () => {
  const s = filen({ code: '123456' });
  await assert.rejects(login(s), /6-digit code/);
  const session = await login(s, { code: '123456' });
  assert.equal(session.apiKey, 'API-1'); assert.equal(session.masterKeys.at(-1).length, 64);
  assert.ok(!JSON.stringify(session).includes('correct horse'));
  assert.ok(!s.seen.some((r) => String(r.url).includes('correct') || (typeof r.body === 'string' && r.body.includes('correct horse'))), 'the password never leaves');
  await assert.rejects(login(s, { password: 'wrong', code: '123456' }), /refused that email and password/);
});

test('objects go in sealed, in several pieces when large, and come back; another device finds them; delete removes only that one', async () => {
  const s = filen(), session = await login(s), a = filenFolder(session, { fetcher: s.fetcher, fresh: 0 });
  const big = new Uint8Array(2_500_000).map((_, i) => i % 251);
  await a.put('big', big); await a.put('note', bytes('PLAINTEXT-MARKER')); await a.put('nothing', new Uint8Array(0));
  assert.equal([...s.chunks.keys()].length, 4);
  assert.ok([...s.chunks.values()].every((c) => !text.decode(c).includes('PLAINTEXT-MARKER')), 'only ciphertext reaches Filen');
  assert.ok(![...s.files.values()].some((f) => f.metadata.includes('note')), 'names are sealed too');
  const b = filenFolder(session, { fetcher: s.fetcher, fresh: 0 });
  assert.deepEqual(await b.get('big'), big); assert.equal(text.decode(await b.get('note')), 'PLAINTEXT-MARKER'); assert.equal((await b.get('nothing')).length, 0);
  assert.deepEqual((await b.list()).sort(), ['big', 'note', 'nothing']);
  await b.del('note');
  assert.equal(await filenFolder(session, { fetcher: s.fetcher }).get('note'), null);
  assert.equal(s.files.size, 2);
});

test('as a route: create-only, its own names, and the sign-in comes from the space', async () => {
  const s = filen(), session = await login(s), entries = [];
  const route = filenRoute(() => entries, { fetcher: s.fetcher, fresh: 0 });
  await assert.rejects(route.list(), /connect Filen again/);
  entries.push({ op: 'filen=', body: { json: JSON.stringify(session) } });
  await route.putNew('space/1.seg', bytes('one')); await route.putNew('space/1.seg', bytes('one'));
  await assert.rejects(route.putNew('space/1.seg', bytes('two')), /never overwrite/);
  await filenFolder(session, { fetcher: s.fetcher }).put('sync-from-the-cloud', bytes('x'));
  assert.deepEqual(await route.list(), ['space/1.seg']);
  assert.equal(text.decode(await filenCarrier(session, { fetcher: s.fetcher }).get('space/1.seg')), 'one');
  entries.push({ op: 'filen=', body: { json: '' } });
  assert.equal(filenSession(entries), null);
  assert.deepEqual(vetRoute('filen:foldbase'), { ok: true }); assert.equal(vetRoute('filen:other').ok, false);
});

test('as the cloud’s extra storage: the same check as the others, and a signed-out session is said', async () => {
  const s = filen(), session = await login(s);
  const config = await prepare({ kind: 'filen', ...session, email: 'me@x.org', password: 'ignored' }, s.fetcher);
  assert.deepEqual(Object.keys(config).sort(), ['apiKey', 'kind', 'masterKeys']);
  await checkStorage(openStorage(config, s.fetcher));
  assert.equal(s.files.size, 0);
  s.state.signedOut = true;
  await assert.rejects(checkStorage(openStorage(config, s.fetcher)), /Connect Filen again/);
  await assert.rejects(prepare({ kind: 'filen' }), /Sign in to Filen again/);
});

test('connected on one device, another of the owner\'s devices gets the sign-in with the space and syncs through Filen when the relay is gone', async (t) => {
  const s = filen(), real = globalThis.fetch, opened = [];
  globalThis.fetch = (url, init) => (new URL(url).hostname.endsWith('.filen.io') ? s.fetcher(url, init) : real(url, init));
  t.after(() => { globalThis.fetch = real; for (const x of opened) x.close(); server.closeAllConnections(); server.close(); });
  const relay = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
  const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
  const open = async (o = {}) => { const x = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }); opened.push(x); return x; };
  const F = await open(); F.append('ws+', { id: 'a', name: 'SECRET-NAME one' });
  const link = await F.share({ routes: [`relay:${relay}`] }), G = await open({ join: link });
  for (let i = 0; i < 2; i++) { await G.syncOnce(); await F.syncOnce(); }
  assert.equal(await F.verifyMember(G.devicePub, await G.myCode()), true); F.markMine(G.devicePub);
  await F.settle(); await F.syncOnce(); await G.syncOnce();
  const session = await filenLogin({ email: 'me@x.org', password: 'correct horse' });
  await F.appendSealed('filen=', { json: JSON.stringify(session) }); await F.settle();
  await F.addRoute('filen:foldbase'); await G.syncOnce();
  assert.ok(G.routeList().some((r) => r.uri === 'filen:foldbase'), 'the second device learns the route');
  assert.ok(!link.includes(session.apiKey), 'the share link carries no sign-in');
  server.closeAllConnections(); await new Promise((r) => server.close(r));
  F.append('ws+', { id: 'b', name: 'SECRET-NAME two' }); await F.settle(); await F.syncOnce();
  await new Promise((r) => setTimeout(r, 15100));   // the route looks again after its short rest
  await G.syncOnce();
  assert.ok(G.view().some((e) => e.body?.name === 'SECRET-NAME two'), 'arrived through Filen alone');
  assert.ok(s.files.size > 0 && ![...s.chunks.values()].some((c) => Buffer.from(c).includes('SECRET-NAME')), 'Filen holds ciphertext only');
});
