// Who may touch what on a blind relay (box.mjs). Every relay this repo ships (relay.mjs, serve.mjs, the Cloudflare Worker, My cloud) is asked the same things: someone
// with only its address can list, get and put nothing; linked devices, view-only mirrors and file links work; a removed device sees nothing new.
// The Worker is the real cloudflare/src/index.js behind a small HTTP front, with its D1 database played by SQLite.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, sha } from '../engine.mjs';
import { startRelay, relayCalls } from '../relay.mjs';
import { offerCode, takeCode } from '../keys/ins-figure/link.mjs';
import * as N from '../net.mjs';
import * as BX from '../keys/def-ground/box.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as C from '../vendor/pharos/carrier.mjs';
import worker from '../../cloudflare/src/index.js';
import cloud from '../inbox-worker.mjs';

delete process.env.EODB_RELAY_KEY;   // serve.mjs reads it as it loads: these tests set their own
const { server: appServer } = await import('../serve.mjs');

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const cells = JSON.parse(fs.readFileSync(path.join(root, 'app', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], closers = [], temps = [];
after(async () => { for (const s of opened) s.close(); for (const close of closers) await close(); for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

const open = async (o = {}, b = mk()) => { const s = await openSpace({ holdEverything: true, name: 'home', ...b, cells, autosync: false, ...o }); opened.push(s); return s; };
const sync = async (...all) => { for (const s of all) { await s.settle(); await s.syncOnce(); } };
const add = (s, n) => s.append('ws+', { id: n.replaceAll(' ', '-'), name: n });
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const addFile = (s, text, name) => { const bytes = new TextEncoder().encode(text), h = sha(bytes); s.blobs.put(h, bytes, 'text/plain'); s.append('file+', { ws: 'w1', hash: h, name, size: bytes.length, type: 'text/plain', at: 'now' }); return h; };
const textOf = (blob) => blob && new TextDecoder().decode(blob.bytes);
const call = (url, p, { pass, key, method = 'GET', body } = {}) => fetch(url + p, { method, body, headers: { ...(pass ? { [BX.PASS_HEADER]: pass } : {}), ...(key ? { [BX.KEY_HEADER]: key } : {}) } });
const obj = (name) => `/o/${encodeURIComponent(name)}`;
const listed = async (url, pass) => (await call(url, '/o', { pass })).json();
const MADE_UP = 'ab'.repeat(32);
const listen = (server) => new Promise((res) => server.listen(0, '127.0.0.1', () => res(`http://127.0.0.1:${server.address().port}`)));
const stop = (server) => () => new Promise((res) => { server.closeAllConnections(); server.close(res); });

async function memoryRelay({ port = 0, ownerKey } = {}) { const r = await startRelay({ port, ownerKey }); closers.push(() => r.close()); return r; }
let appUrl = null;   // the app is one server: started once, used by every test of it
async function appRelay() { if (!appUrl) { appUrl = await listen(appServer); closers.push(stop(appServer)); } return { url: appUrl }; }

// D1 over SQLite. `upTo` stops at a migration, to play a database that has not had the later ones. D1 also refuses a LIKE or GLOB pattern over 50 bytes,
// which SQLite here does not, so the stand-in refuses it too: a file link on My cloud failed on that while every test passed.
const likeD1 = (sql, args) => { if (/\b(like|glob)\b/i.test(sql) && args.some((v) => typeof v === 'string' && Buffer.byteLength(v) > 50)) throw new Error('D1: LIKE or GLOB pattern too complex'); };   // regex-ok: SQL keyword
function d1(upTo = '9999') {
  const db = new DatabaseSync(':memory:'), dir = path.join(root, 'cloudflare', 'migrations');
  for (const f of fs.readdirSync(dir).sort()) if (f.slice(0, 4) <= upTo) db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  const prepare = (sql, args = []) => ({
    bind: (...a) => prepare(sql, a.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v))),
    first: async () => { likeD1(sql, args); return db.prepare(sql).get(...args) || null; },
    all: async () => { likeD1(sql, args); return { results: db.prepare(sql).all(...args) }; },
    run: async () => { likeD1(sql, args); return { meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
  });
  return { db, prepare, batch: async (list) => { for (const s of list) await s.run(); } };
}
async function workerRelay({ ownerKey, upTo } = {}) {
  const DB = d1(upTo);
  return { url: await front(worker, { DB, ...(ownerKey ? { RELAY_KEY: ownerKey } : {}) }), db: DB.db };
}
// a person's own cloud (app/inbox-worker.mjs) makes its own tables, so it gets a database with none of the migrations above
async function myCloud({ ownerKey } = {}) {
  const DB = d1('0000');
  // a person's cloud takes a new space only from its owner, whose device makes this key from the connection code (box.mjs)
  return { url: await front(cloud, { DB, OPERATOR_TOKEN: 'operator', ...(ownerKey ? { RELAY_KEY: ownerKey } : {}) }), cloudDb: DB.db, ownersKey: await BX.cloudOwnerKey('operator') };
}
async function front(worker, env) {
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const headers = Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length', 'transfer-encoding'].includes(k));
    const answer = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: req.method === 'PUT' ? Buffer.concat(chunks) : undefined }), env);
    res.writeHead(answer.status, Object.fromEntries(answer.headers)); res.end(Buffer.from(await answer.arrayBuffer()));
  });
  const url = await listen(server); closers.push(stop(server));
  return url;
}

for (const [kind, start] of Object.entries({ 'relay.mjs': memoryRelay, 'serve.mjs': appRelay, 'Cloudflare Worker': workerRelay, 'My cloud': myCloud })) {
  test(`${kind}: a content key can be removed, by the space's own devices, and nothing else can`, async () => {
    const { url, ownersKey } = await start(), spaceKey = N.newSpaceKey(), key = `key/${'a'.repeat(64)}`, blob = `blob/${'b'.repeat(64)}`;
    const mine = N.httpCarrier(url, { spaceKey, ownerKey: () => ownersKey }), stranger = N.httpCarrier(url);
    await mine.putNew(key, new Uint8Array([1, 2, 3])); await mine.putNew(blob, new Uint8Array([4]));
    await assert.rejects(stranger.del(key), 'someone with only the address removes nothing');
    await assert.rejects(mine.del(blob), 'a file stays as it was put');
    assert.deepEqual(await mine.get(key), new Uint8Array([1, 2, 3]));
    await mine.del(key); assert.equal(await mine.get(key), null); assert.deepEqual(await mine.get(blob), new Uint8Array([4]));
    await mine.del(key);   // again is no error
  });
  test(`${kind}: someone with only the address can list, get and put nothing; a linked device, a mirror and a file link work`, async () => {
    const { url, db, ownersKey } = await start(); const routes = [`relay:${url}`];
    const F = await open(); add(F, 'start'); const h = addFile(F, 'quarterly figures', 'figures.txt');
    if (ownersKey) await F.setRelayKey(routes[0], ownersKey);   // the owner's device only: the linked device and the mirror below get none
    const link = await F.share({ routes }), G = await open({ join: link }), M = await open({ join: await F.mirrorLink({ routes }) });
    add(F, 'from founder'); await sync(F, G, M); add(G, 'from guest'); await sync(G, F, M);
    for (const s of [F, G, M]) for (const n of ['start', 'from founder', 'from guest']) assert.ok(names(s).includes(n), n);
    assert.equal(M.mirror, true);
    assert.equal(textOf(G.blobs.get(h)), 'quarterly figures'); assert.equal(textOf(M.blobs.get(h)), 'quarterly figures');
    const fileLink = await F.shareFile(h);
    assert.equal(textOf(await N.fetchSharedFile(fileLink)), 'quarterly figures', 'a file link needs no pass');

    const pass = await BX.passFor(parseJoin(link).key, url), held = await listed(url, pass), segment = held.find((n) => n.endsWith('.seg') || n.startsWith('s1/'));   // a segment's name is sealed on the relay now
    assert.ok(segment, 'the space has its segments there');
    assert.equal((await call(url, '/o')).status, 401, 'no listing');
    assert.equal((await call(url, obj(segment))).status, 401, 'no download');
    assert.equal((await call(url, obj('x/000001-1-aaaaaaaa.seg'), { method: 'PUT', body: 'junk' })).status, 401, 'no adding');
    assert.equal((await call(url, obj(`blob/${'0'.repeat(64)}`), { method: 'PUT', body: 'junk' })).status, 401, 'not even under a file name');
    for (const bad of ['x', MADE_UP.toUpperCase()]) assert.equal((await call(url, '/o', { pass: bad })).status, 401, 'not a pass');
    assert.deepEqual(await listed(url, pass), held, 'nothing was added');

    // a made-up pass opens a box of its own, empty, and nothing done there reaches the space. On a person's own cloud it cannot even put anything there.
    assert.deepEqual(await listed(url, MADE_UP), []);
    assert.equal((await call(url, obj(segment), { pass: MADE_UP })).status, 404);
    assert.equal((await call(url, obj(segment), { pass: MADE_UP, method: 'PUT', body: 'junk' })).status, ownersKey ? 403 : 201);
    assert.equal((await call(url, obj(await F.blobName(h)), { pass: MADE_UP, method: 'PUT', body: 'not the file' })).status, ownersKey ? 403 : 201);
    assert.deepEqual(await listed(url, pass), held, 'the space\'s box is untouched');
    assert.equal(textOf(await N.fetchSharedFile(fileLink)), 'quarterly figures', 'a later put under the file\'s name does not take its place');
    add(F, 'after the junk'); await sync(F, G); assert.ok(names(G).includes('after the junk'));

    if (db) {
      const boxes = db.prepare('SELECT DISTINCT box FROM boxed').all().map((r) => r.box);
      assert.ok(boxes.includes(await BX.boxOf(pass)) && !boxes.includes(pass), 'the relay keeps a fingerprint of the pass, never the pass');
    }
  });
}

test('a pass is made for one relay address: it opens nothing at another', async () => {
  const a = await memoryRelay(), b = await memoryRelay();
  const F = await open(); add(F, 'start'); const key = parseJoin(await F.share({ routes: [`relay:${a.url}`, `relay:${b.url}`] })).key;
  const pa = await BX.passFor(key, a.url), pb = await BX.passFor(key, b.url);
  assert.notEqual(pa, pb); assert.notEqual(pa, key);
  assert.deepEqual(await listed(b.url, pa), []); assert.ok((await listed(b.url, pb)).length > 0);
});

test('a removed device sees nothing written afterwards; those who stay follow into the new box', async () => {
  const r = await memoryRelay(), routes = [`relay:${r.url}`];
  const F = await open(); add(F, 'start'); const link = await F.share({ routes }), K = await open({ join: link }), L = await open({ join: link });
  await sync(K, L, F, K, L, F);
  const oldKey = parseJoin(link).key, oldPass = await BX.passFor(oldKey, r.url), before = await listed(r.url, oldPass);
  await F.removeDevices([L.devicePub]);
  add(F, 'after removal'); const h = addFile(F, 'a file added after removal', 'later.txt'); await sync(F); await sync(K, K);
  assert.ok(names(K).includes('after removal')); assert.equal(textOf(K.blobs.get(h)), 'a file added after removal');
  add(K, 'the stayer still writes'); await sync(K, F); assert.ok(names(F).includes('the stayer still writes'));

  const newKey = parseJoin(await F.share({ routes })).key, newPass = await BX.passFor(newKey, r.url), old = await listed(r.url, oldPass), now = await listed(r.url, newPass);
  assert.notEqual(newPass, oldPass);
  const reader = N.segmentCarrier(Object.assign(N.httpCarrier(r.url, { spaceKey: oldKey }), { routeUri: r.url }), await N.importKey(oldKey), 'reader', N.nameSealer(oldKey));   // opens names as well as contents: with sealed names a bare sealedCarrier would read nothing and this would pass for nothing
  let seen = ''; for (const n of await reader.list()) { const bytes = await reader.get(n); if (bytes) seen += Buffer.from(bytes).toString('utf8'); }
  assert.ok(!seen.includes('after removal') && !seen.includes('the stayer still writes'), 'the old box holds nothing written since');
  assert.ok(!old.includes(await F.blobName(h)));
  for (const n of now) if (!old.includes(n)) assert.equal((await call(r.url, obj(n), { pass: oldPass })).status, 404, 'the new box is shut to the old pass');
  // segment numbers carry on into the new box: a name used again would be taken for the old one and never read
  const number = (n) => Number(n.split('/').at(-1).split('-')[0]), writer = (n) => n.slice(0, n.lastIndexOf('/'));
  const real = async (list, key) => (await Promise.all(list.map((n) => (n.startsWith('s1/') ? N.nameSealer(key).open('seg', N.routeSalt(r.url), n) : n)))).filter(Boolean), was = await real(before, oldKey), is = (await real(now, newKey)).filter((x) => x.endsWith('.seg'));
  assert.ok(is.length > 0 && was.some((x) => x.endsWith('.seg')), 'the names were opened: there are segments to count');
  for (const n of is) assert.ok(number(n) > Math.max(0, ...was.filter((o) => writer(o) === writer(n)).map(number)), `${n} is a new number`);
  await sync(L, L); assert.equal(L.report().share.removed, true, 'it still learns that it is out');
});

test('junk in the old box, under anyone\'s name and put there before or after the removal, does not keep those who stay from the new key', async () => {
  const r = await memoryRelay(), routes = [`relay:${r.url}`];
  const F = await open(); add(F, 'start'); const link = await F.share({ routes }), K = await open({ join: link }), L = await open({ join: link });
  await sync(K, L, F, K, L, F);
  const key = parseJoin(link).key, raw = Object.assign(N.httpCarrier(r.url, { spaceKey: key }), { routeUri: r.url }), aes = await N.importKey(key), sealed = N.sealedCarrier(raw, aes), seg = N.segmentCarrier(raw, aes, 'junk', N.nameSealer(key));
  const writers = [...new Set((await seg.list()).filter((n) => n.endsWith('.seg')).map((n) => n.split('/')[0]))];   // the names are read with the key, as the one holding it can
  assert.ok(writers.some((w) => !w.startsWith('guest.')), 'the founder\'s name is among them');
  // what a removed device can do with the old key it keeps: junk not sealed at all, and sealed junk named exactly as its bytes say
  const junk = async (from, count) => {
    for (const w of writers) {
      for (let i = 0; i < count; i++) await raw.putNew(`${w}/${from - i}-1-deadbeef.seg`, new Uint8Array([i]));
      const bytes = new TextEncoder().encode(`not a segment ${from}`);
      await sealed.putNew(`${w}/${from - count}-1-${C.hash8(bytes)}.seg`, bytes);   // named plainly, as before names were sealed
      await seg.putNew(`${w}/${from - count - 1}-1-${C.hash8(bytes)}.seg`, bytes);   // and sealed as it is now
    }
  };
  await junk(999999, 40);   // before the removal, the highest number a name can carry
  await F.removeDevices([L.devicePub]);
  await junk(500000, 40);   // and after it
  add(F, 'after removal'); await sync(F); await sync(K, K);
  assert.ok(names(K).includes('after removal'));
  assert.equal(K.report().share.removed, false);
  add(K, 'still writing'); await sync(K, F); assert.ok(names(F).includes('still writing'));
  // a view-only mirror holds the current key: the highest number under the maker's name, sealed and named as its bytes say, must not push the maker past it
  const now = parseJoin(await F.mirrorLink({ routes })).key, bytes = new TextEncoder().encode('junk');
  await N.sealedCarrier(N.httpCarrier(r.url, { spaceKey: now }), await N.importKey(now)).putNew(`${F.writer}/999999-1-${C.hash8(bytes)}.seg`, bytes);
  add(F, 'after the planted number'); await sync(F, K); assert.ok(names(K).includes('after the planted number'));
});

// an address that answers as the old Worker did (one open store, no passes) until `upgrade()`, and as the new relay from then on
async function relayToUpgrade() {
  const old = new Map(), calls = relayCalls(); let upgraded = false;
  const server = http.createServer(async (req, res) => {
    const send = (code, body, type = 'text/plain') => { res.writeHead(code, { 'content-type': type }); res.end(body); };
    if (upgraded) { if (!calls.handle(req, res, new URL(req.url, 'http://x'), send)) send(404, ''); return; }
    const chunks = []; for await (const c of req) chunks.push(c);
    if (req.url === '/o') return send(200, JSON.stringify([...old.keys()]), 'application/json');
    const name = decodeURIComponent(req.url.slice(3)), have = old.get(name), body = Buffer.concat(chunks);
    if (req.method === 'GET') return have ? send(200, have) : send(404, '');
    if (!have) old.set(name, body);
    send(!have ? 201 : have.equals(body) ? 200 : 409, '');
  });
  const url = await listen(server); closers.push(stop(server));
  return { url, upgrade: () => { upgraded = true; } };
}

test('a maker updated before its relay still fills the boxes once the relay is updated', async () => {
  const r = await relayToUpgrade(), routes = [`relay:${r.url}`], fb = mk();
  const F = await open({}, fb); add(F, 'start'); const L = await open({ join: await F.share({ routes }) });
  add(L, 'from a device now gone'); await sync(L, F); L.close(); F.close();
  const store = await B.openBrowserStore({ name: 'home', backend: fb.backend });
  const saved = JSON.parse(new TextDecoder().decode(await store.getSecret('share'))); delete saved.box;
  await store.putSecret('share', new TextEncoder().encode(JSON.stringify(saved))); store.close();
  const F2 = await open({ tab: 'after' }, fb); await sync(F2);   // the app is new, the relay is not yet
  r.upgrade(); await sync(F2, F2);
  const N2 = await open({ join: await F2.share({ routes }) }); await sync(N2);
  assert.ok(names(N2).includes('from a device now gone'));
});

test('a device that missed a removal made before the switch is told nothing from the maker has arrived, not left looking in step', async () => {
  const r = await relayToUpgrade(), routes = [`relay:${r.url}`], kb = mk();
  const F = await open(); add(F, 'start'); const link = await F.share({ routes }), K = await open({ join: link }, kb), L = await open({ join: link });
  await sync(K, L, F, K, L, F); K.close();
  await F.removeDevices([L.devicePub]); await sync(F);
  r.upgrade(); await sync(F);
  const K2 = await open({ tab: 'back' }, kb); add(K2, 'written on its return'); await sync(K2, F);
  assert.equal(K2.report().share.alone, true);
  const N2 = await open({ join: await F.share({ routes }) }); await sync(N2);
  assert.equal(N2.report().share.alone, undefined, 'a device that does hear the maker is not told so');
});

test('a relay still on the old code (one open store, no passes) goes on working, through a device removal too', async () => {
  const store = new Map();
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const name = req.url.startsWith('/o/') ? decodeURIComponent(req.url.slice(3)) : null, have = name && store.get(name), body = Buffer.concat(chunks);
    if (req.url === '/o') return res.end(JSON.stringify([...store.keys()]));
    if (req.method === 'GET') { res.statusCode = have ? 200 : 404; return res.end(have || ''); }
    res.statusCode = !have ? 201 : have.equals(body) ? 200 : 409; if (!have) store.set(name, body); res.end();
  });
  const url = await listen(server); closers.push(stop(server)); const routes = [`relay:${url}`];
  const F = await open(); add(F, 'start'); const link = await F.share({ routes }), K = await open({ join: link }), L = await open({ join: link });
  await sync(K, L, F);
  await F.removeDevices([L.devicePub]); add(F, 'after removal'); await sync(F); await sync(K, K);
  assert.ok(names(K).includes('after removal'));
});

test('a space shared before boxes carries on: its maker sends all it holds, what a departed device wrote included', async () => {
  const first = await memoryRelay(), url = first.url, routes = [`relay:${url}`], fb = mk();
  const F = await open({}, fb); add(F, 'start'); const L = await open({ join: await F.share({ routes }) });
  add(L, 'from a device now gone'); await sync(L, F); L.close(); F.close();
  // as it was before this change: the saved share has no box mark, and no box holds anything
  const store = await B.openBrowserStore({ name: 'home', backend: fb.backend });
  const saved = JSON.parse(new TextDecoder().decode(await store.getSecret('share'))); assert.equal(saved.box, 1); delete saved.box;
  await store.putSecret('share', new TextEncoder().encode(JSON.stringify(saved))); store.close();
  await first.close(); await memoryRelay({ port: Number(new URL(url).port) });
  const F2 = await open({ tab: 'after' }, fb); await sync(F2);
  const N2 = await open({ join: await F2.share({ routes }) }); await sync(N2);
  for (const n of ['start', 'from a device now gone']) assert.ok(names(N2).includes(n), n);
});

test('Cloudflare Worker: a file link made before boxes still opens, the rest of what was stored then is shut, and a skipped migration does no harm', async () => {
  const w = await workerRelay({ upTo: '0002' }), routes = [`relay:${w.url}`];
  const F = await open(); add(F, 'start'); const h = addFile(F, 'an old shared file', 'old.txt');
  const link = await F.share({ routes }); const fileLink = await F.shareFile(h), pass = await BX.passFor(parseJoin(link).key, w.url);
  w.db.exec('INSERT INTO objects (name, value) SELECT name, value FROM boxed'); w.db.exec('DELETE FROM boxed');   // where the old Worker kept things
  assert.equal(textOf(await N.fetchSharedFile(fileLink)), 'an old shared file');
  const segment = w.db.prepare("SELECT name FROM objects WHERE name LIKE '%.seg' OR name LIKE 's1/%' LIMIT 1").get().name;
  assert.equal((await call(w.url, obj(segment))).status, 401);
  assert.equal((await call(w.url, obj(segment), { pass })).status, 404);
  await sync(F);
  const G = await open({ join: link }); await sync(G); assert.ok(names(G).includes('start'), 'sent again, into the space\'s box');
  assert.equal(textOf(G.blobs.get(h)), 'an old shared file');
});

for (const [kind, start] of Object.entries({ 'relay.mjs': memoryRelay, 'Cloudflare Worker': workerRelay, 'My cloud': myCloud })) {
  test(`${kind} with an owner key: only its holder starts a space there; what exists carries on`, async () => {
    const OWNER = 'a-test-owner-key-0123456789';
    const { url } = await start({ ownerKey: OWNER }), routes = [`relay:${url}`], fb = mk();
    const F = await open({}, fb); add(F, 'start'); const link = await F.share({ routes });
    assert.deepEqual(await listed(url, await BX.passFor(parseJoin(link).key, url)), [], 'nothing was taken without the key');
    assert.equal(F.routeList()[0].needsKey, true);
    await assert.rejects(offerCode(link, url, await F.relayHeaders(url)), /only from its owner/);
    assert.equal(await F.setRelayKey(routes[0], OWNER), true);
    assert.equal(F.routeList()[0].needsKey, undefined);

    const G = await open({ join: link }); add(G, 'from guest'); await sync(G, F);
    assert.ok(names(F).includes('from guest'), 'a linked device needs no key');
    assert.equal(await takeCode(await offerCode(link, url, await G.relayHeaders(url)), url), link, 'a member leaves a pairing code; it is collected with nothing');
    await assert.rejects(offerCode(link, url), /only from its owner/);
    await assert.rejects(offerCode(link, url, { [BX.PASS_HEADER]: MADE_UP }), /only from its owner/);
    for (const key of [undefined, 'wrong']) assert.equal((await call(url, obj('x/000001-1-aaaaaaaa.seg'), { pass: MADE_UP, key, method: 'PUT', body: 'junk' })).status, 403);

    // a device removal makes a new box: the owner key kept on the device starts it, after a restart too
    const L = await open({ join: link }); await sync(L, F);
    F.close(); const F2 = await open({ tab: 'again' }, fb);
    await F2.removeDevices([L.devicePub]); add(F2, 'after removal'); await sync(F2); await sync(G, G);
    assert.ok(names(G).includes('after removal'));
    const link2 = await F2.share({ routes });
    assert.ok(!JSON.stringify([parseJoin(link2), core.entries(F2._handle)]).includes(OWNER), 'the owner key is in no link and not in the log');
  });
}

test('headless.mjs and server.mjs take the owner key from --relay-key or EODB_RELAY_KEY, and give it to the first relay only', async () => {
  const OWNER = 'a-test-owner-key-9876543210';
  const run = (script, args, env = {}) => new Promise((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eodb-relay-key-')); temps.push(dir);
    const child = spawn(process.execPath, [path.join(root, 'app', script), '--dir', dir, '--passphrase', 'test-passphrase', ...args], { env: { ...process.env, ...env } });
    let out = '', done = false;
    const finish = (err) => { if (done) return; done = true; clearTimeout(timer); child.kill(); if (err) reject(err); else resolve(out); };
    const timer = setTimeout(() => finish(new Error(`${script} did not share in time: ${out}`)), 60_000);
    child.stdout.on('data', (d) => { out += d; if (out.includes('"link"')) finish(); });
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', (code) => finish(new Error(`${script} stopped (${code}): ${out}`)));
  });
  for (const [script, args, env] of [['headless.mjs', ['--relay-key', OWNER]], ['server.mjs', ['--port', '0'], { EODB_RELAY_KEY: OWNER }]]) {
    const mine = await memoryRelay({ ownerKey: OWNER }), friend = await memoryRelay(); let leaked = 0;
    friend.server.on('request', (req) => { if (req.headers[BX.KEY_HEADER]) leaked++; });
    await run(script, ['--routes', `relay:${mine.url},relay:${friend.url}`, ...args], env);
    assert.ok(mine.store.size > 0, `${script} started its box`);
    assert.ok(friend.store.size > 0 && leaked === 0, `${script} gave the key to the first relay only`);
  }
  const F = await open();
  assert.equal(await F.setRelayKey('relay:not an address', OWNER), false);
});

test('My cloud: a file link made before boxes still opens, the rest of what was stored then is shut', async () => {
  const w = await myCloud(), routes = [`relay:${w.url}`];
  const F = await open(); await F.setRelayKey(routes[0], w.ownersKey); add(F, 'start'); const h = addFile(F, 'an old shared file', 'old.txt');
  const link = await F.share({ routes }), fileLink = await F.shareFile(h), pass = await BX.passFor(parseJoin(link).key, w.url);
  // as the cloud kept things before boxes: under the bare name
  w.cloudDb.exec("UPDATE objects SET name = substr(name, 66)"); w.cloudDb.exec("UPDATE pieces SET owner = 'o:' || substr(owner, 68) WHERE owner LIKE 'o:%'");
  assert.equal(textOf(await N.fetchSharedFile(fileLink)), 'an old shared file');
  const segment = w.cloudDb.prepare("SELECT name FROM objects WHERE name LIKE '%.seg' OR name LIKE 's1/%' LIMIT 1").get().name;
  assert.equal((await call(w.url, obj(segment))).status, 401);
  assert.equal((await call(w.url, obj(segment), { pass })).status, 404);
  assert.deepEqual(await listed(w.url, pass), []);
  await sync(F);
  const G = await open({ join: link }); await sync(G); assert.ok(names(G).includes('start'), 'sent again, into the space\'s box');
  assert.equal(textOf(G.blobs.get(h)), 'an old shared file');
});

test('My cloud takes a new space, and a pairing drop, only from its owner: with nothing set by hand', async () => {
  const w = await myCloud(), routes = [`relay:${w.url}`], put = (key) => call(w.url, obj('x/000001-1-aaaaaaaa.seg'), { pass: MADE_UP, key, method: 'PUT', body: 'junk' });
  for (const key of [undefined, 'operator?', await BX.cloudOwnerKey('another cloud\'s secret')]) assert.equal((await put(key)).status, 403);
  await assert.rejects(offerCode('eodb-join:2:x', w.url), /only from its owner/);
  await assert.rejects(offerCode('eodb-join:2:x', w.url, { [BX.PASS_HEADER]: MADE_UP }), /only from its owner/);
  // what the page does when the cloud is connected: the key made from the code, kept inside that space
  const F = await open(); add(F, 'start'); assert.equal(await F.setRelayKey(routes[0], w.ownersKey), true);
  const link = await F.share({ routes });
  assert.equal(F.routeList()[0].needsKey, undefined);
  assert.equal(await takeCode(await offerCode(link, w.url, await F.relayHeaders(w.url)), w.url), link);
  const G = await open({ join: link }); add(G, 'from a linked device'); await sync(G, F);
  assert.ok(names(F).includes('from a linked device'), 'a shared space works for those it is shared with, who hold no owner key');
  assert.equal((await put('operator')).status, 201, 'the secret from setup itself also does, for a node started by hand');
});

test('My cloud lets a browser on another address send the pass', async () => {
  const w = await myCloud();
  const allowed = (await fetch(`${w.url}/o`, { method: 'OPTIONS' })).headers.get('access-control-allow-headers').toLowerCase();
  for (const header of [BX.PASS_HEADER, BX.KEY_HEADER]) assert.ok(allowed.includes(header), header);
});

test('an older cloud of your own, to which a browser will not send the pass, still syncs', async () => {
  const store = new Map();
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const name = req.url.startsWith('/o/') ? decodeURIComponent(req.url.slice(3)) : null, have = name && store.get(name), body = Buffer.concat(chunks);
    if (req.url === '/o') return res.end(JSON.stringify([...store.keys()]));
    if (req.method === 'GET') { res.statusCode = have ? 200 : 404; return res.end(have || ''); }
    res.statusCode = !have ? 201 : have.equals(body) ? 200 : 409; if (!have) store.set(name, body); res.end();
  });
  const url = await listen(server); closers.push(stop(server)); const routes = [`relay:${url}`];
  // what a browser does when the other address does not allow a header: the request is never sent, and fetch fails with a TypeError
  const real = globalThis.fetch; let stopped = 0;
  globalThis.fetch = (u, o = {}) => (String(u).startsWith(url) && o.headers && o.headers[BX.PASS_HEADER] ? (stopped++, Promise.reject(new TypeError('Failed to fetch'))) : real(u, o));
  try {
    const F = await open(); add(F, 'start'); const G = await open({ join: await F.share({ routes }) }); await sync(G);
    add(F, 'later'); await sync(F, G);
    assert.ok(stopped > 0 && names(G).includes('start') && names(G).includes('later'));
  } finally { globalThis.fetch = real; }
});

test('every relay a browser may use allows each header the app sends, so none is dropped on the way', async () => {
  const worker = (await import('../../cloudflare/src/index.js')).default, own = (await import('../inbox-worker.mjs')).default, box = await import('../keys/def-ground/box.mjs');
  const sent = [box.PASS_HEADER, box.KEY_HEADER, box.KEEPER_PUB_HEADER, box.KEEPER_SIG_HEADER];
  const r = await startRelay({}); const answers = { relay: await fetch(`${r.url}/o`, { method: 'OPTIONS' }) }; await r.close();
  for (const [name, w] of Object.entries({ cloudflare: worker, 'own cloud': own })) answers[name] = await w.fetch(new Request('https://relay.test/o', { method: 'OPTIONS' }), { DB: null, APP_COMMIT: '0'.repeat(40) }, {});
  for (const [name, a] of Object.entries(answers)) { const said = String(a.headers.get('access-control-allow-headers')).toLowerCase().split(/,\s*/); for (const h of sent) assert.ok(said.includes('*') || said.includes(h), `${name} does not allow ${h}`); }   // regex-ok: a header's list
});

test('a cloud of your own counts an IPv6 line as one visitor, whichever of its addresses it uses', async () => {
  const own = (await import('../inbox-worker.mjs')).default, env = { DB: d1('0000'), OPERATOR_TOKEN: 'op' }, owner = await BX.cloudOwnerKey('op');
  const ask = async (i, line) => (await own.fetch(new Request(`https://cloud.test/pair/${i.toString(16).padStart(32, '0')}`, { method: 'PUT', body: 'x', headers: { [BX.KEY_HEADER]: owner, 'cf-connecting-ip': `2001:db8:1:${line}::${i.toString(16)}` } }), env, {})).status;
  const said = []; for (let i = 1; i <= 32; i++) said.push(await ask(i, 2)); assert.equal(said.at(-1), 429); assert.notEqual(said[0], 429); assert.notEqual(await ask(99, 3), 429);
});

test('a cloud of your own keeps its last fifth for the device that made the space, not for whoever holds its link', async () => {
  const { url, cloudDb, ownersKey } = await myCloud(), pass = 'e'.repeat(64), box = await BX.boxOf(pass), key = await (await import('../vendor/pharos/identity-pure.mjs')).provider.generate(), claim = BX.claimFor(key.priv, key.pub, box);
  const save = async (n, h) => (await fetch(`${url}/o/w${n}`, { method: 'PUT', body: 'x', headers: { [BX.PASS_HEADER]: pass, ...h } })).status, mine = { [BX.KEEPER_PUB_HEADER]: claim.pub, [BX.KEEPER_SIG_HEADER]: claim.sig };
  assert.equal(await save(1, { ...mine, [BX.KEY_HEADER]: ownersKey }), 201); assert.equal(await save(2), 201);
  const { LIMITS } = await import('../inbox-worker.mjs'); cloudDb.prepare("UPDATE objects SET size = ? WHERE name LIKE '%w1'").run(Math.floor(LIMITS.relayBytes * 0.85));
  assert.equal(await save(3), 413); assert.equal(await save(4, mine), 201);
});
