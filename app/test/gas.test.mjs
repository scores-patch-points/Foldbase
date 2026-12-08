// the real gas/foldbase.gs, run against a pretend Google (shaped from Apps Script's documentation, NOT Google itself)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scriptStore, scriptAddress, newKey } from '../gas.mjs';
import { pretendGoogle } from './gas-standin.mjs';
import { setUpGoogle, deploymentId } from '../setup/google.mjs';
import { scriptRoute, scriptSession } from '../gas.mjs';
import { openSpace } from '../engine.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { prepare, openStorage, checkStorage } from '../inbox-storage.mjs';
import { vetRoute } from '../route-policy.mjs';

test('pairing, writing, reading, listing and deleting; a stranger with the link is refused', async () => {
  const g = pretendGoogle(), key = newKey(), store = scriptStore({ url: 'x', key }, { fetcher: g.fetcher });
  await assert.rejects(store.list(), /another Foldbase/, 'nothing before pairing');
  await store.pair();
  const bytes = new Uint8Array(70000).map((_, i) => i % 251);
  await store.put('route-space%2F1.seg', bytes);
  assert.deepEqual(await store.get('route-space%2F1.seg'), bytes);
  assert.deepEqual(await store.list(), ['route-space%2F1.seg']);
  await store.put('route-space%2F1.seg', new Uint8Array([7]));
  assert.deepEqual(await store.get('route-space%2F1.seg'), new Uint8Array([7]));
  await store.del('route-space%2F1.seg');
  assert.equal(await store.get('route-space%2F1.seg'), null);
  assert.equal(g.folders().length, 1, 'one folder, made once');
  await store.put("it's", new Uint8Array([1, 2])); assert.deepEqual(await store.get("it's"), new Uint8Array([1, 2]));
  const stranger = scriptStore({ url: 'x', key: newKey() }, { fetcher: g.fetcher });
  await assert.rejects(stranger.pair(), /another Foldbase/); await assert.rejects(stranger.list(), /another Foldbase/);
  await assert.rejects(store.put('../etc', bytes), /bad name/);
});

test('a wrong link says what to do', () => {
  assert.equal(scriptAddress('https://script.google.com/macros/s/ABC/exec?x=1'), 'https://script.google.com/macros/s/ABC/exec');
  assert.throws(() => scriptAddress('https://script.google.com/macros/s/ABC/dev'), /test link/);
  assert.throws(() => scriptAddress('https://script.google.com/home/projects/ABC/edit'), /not a script link/);
  assert.throws(() => scriptAddress('http://localhost:1/exec'), /not a script link/);
});

test('it asks Google only for files it makes, and uses nothing that would need more', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../gas/appsscript.json', import.meta.url), 'utf8')), code = fs.readFileSync(new URL('../gas/foldbase.gs', import.meta.url), 'utf8');
  assert.deepEqual(manifest.oauthScopes, ['https://www.googleapis.com/auth/drive.file']);
  for (const broad of ['DriveApp', 'UrlFetchApp', 'ScriptApp', 'GmailApp', 'SpreadsheetApp']) assert.ok(!code.includes(broad), broad);
});

test('the terminal route: our files go up after the blank ones, the link comes from the deployment, and it signs out even when a step fails', async () => {
  const id = `AKfycb${'x'.repeat(40)}`, ran = [];
  let pushed = null;
  const clasp = async (args, { cwd }) => {
    ran.push(args[0]);
    if (args[0] === 'create-script') fs.writeFileSync(`${cwd}/appsscript.json`, '{}');
    if (args[0] === 'push') pushed = { code: fs.readFileSync(`${cwd}/Code.gs`, 'utf8'), manifest: JSON.parse(fs.readFileSync(`${cwd}/appsscript.json`, 'utf8')) };
    return args[0] === 'create-deployment' ? JSON.stringify({ deploymentId: id }) : '';
  };
  const opened = [];
  const out = await setUpGoogle({ clasp, ask: async () => 'y', say: () => {}, open: (u) => opened.push(u), reach: async () => 'This is your Foldbase storage.' });
  assert.deepEqual(out, { url: `https://script.google.com/macros/s/${id}/exec`, answering: true });
  assert.deepEqual(opened, ['https://script.google.com/home/usersettings'], 'the settings page opens by itself');
  assert.deepEqual(ran, ['login', 'create-script', 'push', 'create-deployment', 'open-script', 'logout']);
  assert.deepEqual(pushed.manifest.oauthScopes, ['https://www.googleapis.com/auth/drive.file']);
  assert.ok(pushed.code.includes('function doPost'));
  ran.length = 0;
  await assert.rejects(setUpGoogle({ clasp: async (a) => { ran.push(a[0]); if (a[0] === 'push') throw new Error('stand-in failure'); return ''; }, ask: async () => 'y', say: () => {}, open: () => {} }), /stand-in failure/);
  assert.equal(ran.at(-1), 'logout');
  assert.equal(await setUpGoogle({ clasp: () => assert.fail('nothing runs without a yes'), ask: async () => 'n', say: () => {} }), null);
  assert.equal(deploymentId(`Deployed ${id} @1`), id);
});

test('as the cloud storage and as a route: a round trip, create-only, and the link comes from the space, never the route', async () => {
  const g = pretendGoogle(), url = 'https://script.google.com/macros/s/ABC/exec', key = newKey();
  await scriptStore({ url, key }, { fetcher: g.fetcher }).pair();
  const config = await prepare({ kind: 'gscript', url, key });
  await checkStorage(openStorage(config, g.fetcher));
  await assert.rejects(prepare({ kind: 'gscript', url: 'https://evil.example/exec', key }), /not a script link/);
  const entries = [], route = scriptRoute(() => entries, { fetcher: g.fetcher, fresh: 0 });
  await assert.rejects(route.list(), /connect Google Drive again/);
  entries.push({ op: 'gscript=', body: { json: JSON.stringify({ url, key }) } });
  await route.putNew('space/1.seg', new Uint8Array([1])); await route.putNew('space/1.seg', new Uint8Array([1]));
  await assert.rejects(route.putNew('space/1.seg', new Uint8Array([2])), /never overwrite/);
  assert.deepEqual(await route.list(), ['space/1.seg']);
  assert.deepEqual(await route.get('space/1.seg'), new Uint8Array([1]));
  assert.deepEqual(vetRoute('gscript:foldbase'), { ok: true }); assert.equal(vetRoute('gscript:other').ok, false);
});

test('a log entry cannot send a device elsewhere: only the maker’s verified entry, and only a Google script link', async () => {
  const good = JSON.stringify({ url: 'https://script.google.com/macros/s/ABC/exec', key: 'k' }), entry = (json, extra = {}) => ({ op: 'gscript=', writer: 'maker', ok: true, body: { json }, ...extra });
  assert.ok(scriptSession([entry(good)]));
  const asked = [], route = scriptRoute(() => [entry(JSON.stringify({ url: 'http://192.168.1.1/admin', key: 'k' }))], { fetcher: async (u) => { asked.push(u); return new Response('{}'); } });
  await assert.rejects(route.list(), /connect Google Drive again/);
  assert.deepEqual(asked, [], 'nothing was sent anywhere');
  for (const url of ['http://192.168.1.1/admin', 'https://evil.example/macros/s/A/exec', 'https://script.google.com/macros/s/A/exec?x=1', 'http://localhost/exec']) assert.equal(scriptSession([entry(JSON.stringify({ url, key: 'k' }))]), null, url);
  const other = JSON.stringify({ url: 'https://script.google.com/macros/s/THEIRS/exec', key: 'k' });
  for (const extra of [{ writer: 'guest.abc.x' }, { ok: false }]) assert.equal(scriptSession([entry(good), entry(other, extra)]).url.includes('THEIRS'), false);
});

test('a linked device’s connection entry is not taken into the maker’s log', async (t) => {
  const opened = [];
  t.after(() => { for (const x of opened) x.close(); server.closeAllConnections(); server.close(); });
  const relay = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
  const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
  const open = async (o = {}) => { const x = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }); opened.push(x); return x; };
  const F = await open(); F.append('ws+', { id: 'a', name: 'one' });
  const G = await open({ join: await F.share({ routes: [`relay:${relay}`] }) });
  const json = JSON.stringify({ url: 'https://script.google.com/macros/s/ABC/exec', key: 'k' });
  F.append('gscript=', { json }); await F.settle(); await F.syncOnce(); await G.syncOnce();
  assert.equal(scriptSession(G.view())?.key, 'k', 'a linked device receives the maker’s connection');
  G.append('gscript=', { json: JSON.stringify({ url: 'https://script.google.com/macros/s/THEIRS/exec', key: 'g' }) }); G.append('filen=', { json: '{"apiKey":"g","masterKeys":["x"]}' });
  G.append('ws+', { id: 'g', name: 'from the guest' }); await G.settle(); await G.syncOnce(); await F.syncOnce();
  assert.ok(F.view().some((e) => e.body?.name === 'from the guest'), 'the guest’s ordinary work still arrives');
  assert.ok(!F.view().some((e) => e.op === 'filen=' || (e.op === 'gscript=' && e.body.json.includes('THEIRS'))));
  assert.equal(scriptSession(F.view()).key, 'k');
});
