// Whoever made a space can have a relay forget it: with that box's claim they erase that box and nobody else's. A pass is what everybody who can READ the space holds, so a pass alone erases nothing,
// and neither does a claim signed by any other key, however validly signed it is: a key that never made the space can sign all day and it proves nothing but that it signed it. Asked of relay.mjs and
// the real Cloudflare Worker alike (its D1 database played by SQLite), and then through the engine: leaving a relay can ask it to forget the space, and the space carries on everywhere else.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import * as L from '../limits.mjs';
import * as BX from '../keys/def-ground/box.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as N from '../net.mjs';
import { startRelay } from '../relay.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import worker from '../../cloudflare/src/index.js';
import cloud from '../inbox-worker.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const cells = JSON.parse(fs.readFileSync(path.join(root, 'app', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const closers = [], opened = [];
after(async () => { for (const s of opened) s.close(); for (const c of closers) await c(); });
const listen = (server) => new Promise((res) => server.listen(0, '127.0.0.1', () => res(`http://127.0.0.1:${server.address().port}`)));
const stop = (server) => () => new Promise((res) => { server.closeAllConnections(); server.close(res); });
const PASS = (c) => c.repeat(64), seg = (i) => `w/${String(i).padStart(6, '0')}-1-aaaaaaaa.seg`;
// two stable keypairs so runs are reproducible: `founder` is who made the space in these tests, `stranger` is anybody else — a real, working key that just never made this space
const founder = I.provider.fromSeed('f'.repeat(64)), stranger = I.provider.fromSeed('9'.repeat(64));
const claiming = async (pass, key = founder) => { const c = BX.claimFor(key.priv, key.pub, await BX.boxOf(pass)); return { [BX.KEEPER_PUB_HEADER]: c.pub, [BX.KEEPER_SIG_HEADER]: c.sig }; };
const put = async (url, pass, name, n, headers) => fetch(`${url}/o/${encodeURIComponent(name)}`, { method: 'PUT', body: new Uint8Array(n).fill(7), headers: { [BX.PASS_HEADER]: pass, ...(headers ?? await claiming(pass)) } });
const erase = (url, pass, headers = {}) => fetch(`${url}/o`, { method: 'DELETE', headers: pass ? { [BX.PASS_HEADER]: pass, ...headers } : {} });
const eraseAs = async (url, pass, key = founder) => erase(url, pass, await claiming(pass, key));
const unkey = (url, pass, name, headers = {}) => fetch(`${url}/o/${encodeURIComponent(name)}`, { method: 'DELETE', headers: { [BX.PASS_HEADER]: pass, ...headers } });
const unkeyAs = async (url, pass, name, key = founder) => unkey(url, pass, name, await claiming(pass, key));
const listed = async (url, pass) => (await fetch(`${url}/o`, { headers: { [BX.PASS_HEADER]: pass } })).json();

function d1() {
  const db = new DatabaseSync(':memory:'), dir = path.join(root, 'cloudflare', 'migrations');
  for (const f of fs.readdirSync(dir).sort()) db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  const prepare = (sql, args = []) => ({
    bind: (...a) => prepare(sql, a.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v))),
    first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { db, prepare, batch: async (list) => { for (const s of list) await s.run(); } };
}
async function memory(vars = {}) { const r = await startRelay({ limits: L.fromVars(vars) }); closers.push(() => r.close()); return { url: r.url, held: () => [...r.boxes.values()].reduce((n, m) => n + m.size, 0) }; }   // objects in all boxes (r.store merges names, so two spaces using one name count once)
async function cloudflare(vars = {}) {
  const DB = d1(), server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const headers = Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length', 'transfer-encoding'].includes(k));
    const a = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: req.method === 'PUT' ? Buffer.concat(chunks) : undefined }), { DB, ...vars });
    res.writeHead(a.status, Object.fromEntries(a.headers)); res.end(Buffer.from(await a.arrayBuffer()));
  });
  const url = await listen(server); closers.push(stop(server));
  return { url, held: () => DB.db.prepare('SELECT COUNT(*) AS n FROM boxed').get().n };
}
// a person's own cloud (inbox-worker.mjs): its own tables, nothing from cloudflare/migrations, and a new box only from its owner (box.mjs cloudOwnerKey) — so every put here
// also carries that key, same as the engine does. It never removes a whole box (no DELETE route for bare /o at all): only a file's key, so that is all the battery below asks of it.
async function myCloud() {
  const db = new DatabaseSync(':memory:');
  const prepare = (sql, args = []) => ({
    bind: (...a) => prepare(sql, a.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v))),
    first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  const DB = { db, prepare, batch: async (list) => { for (const s of list) await s.run(); } };
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const headers = Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length', 'transfer-encoding'].includes(k));
    const a = await cloud.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: req.method === 'PUT' ? Buffer.concat(chunks) : undefined }), { DB, OPERATOR_TOKEN: 'operator' });
    res.writeHead(a.status, Object.fromEntries(a.headers)); res.end(Buffer.from(await a.arrayBuffer()));
  });
  const url = await listen(server); closers.push(stop(server));
  return { url, ownersKey: await BX.cloudOwnerKey('operator'), held: () => DB.db.prepare('SELECT COUNT(*) AS n FROM objects').get().n };
}
const putMine = async (url, ownersKey, pass, name, n, headers) => fetch(`${url}/o/${encodeURIComponent(name)}`, { method: 'PUT', body: new Uint8Array(n).fill(7), headers: { [BX.PASS_HEADER]: pass, [BX.KEY_HEADER]: ownersKey, ...(headers ?? await claiming(pass)) } });

for (const [kind, start] of Object.entries({ 'relay.mjs': memory, 'Cloudflare Worker': cloudflare })) {
  test(`${kind}: everybody who can read a space holds its pass, and a pass removes nothing`, async () => {
    const { url, held } = await start(), A = PASS('a'), key = `key/${'d'.repeat(64)}`;
    assert.equal((await put(url, A, seg(1), 20)).status, 201); assert.equal((await put(url, A, key, 20)).status, 201);
    assert.equal((await erase(url, A, {})).status, 403, 'the pass alone does not erase the space');
    assert.equal((await unkey(url, A, key, {})).status, 403, "nor a file's key");
    assert.equal((await eraseAs(url, A, stranger)).status, 403, 'nor a stranger\'s own, validly signed, claim');
    assert.equal((await erase(url, A, { [BX.KEEPER_PUB_HEADER]: founder.pub, [BX.KEEPER_SIG_HEADER]: 'aa'.repeat(64) })).status, 403, 'nor the right key with a signature that does not match it');
    assert.equal((await unkeyAs(url, A, key, stranger)).status, 403);
    assert.equal(held(), 2);
    assert.equal((await unkeyAs(url, A, key)).status, 200, 'the founder\'s real claim removes a file\'s key'); assert.equal(held(), 1);
  });
  test(`${kind}: the claim is the one the box was started with, and a later put cannot change it`, async () => {
    const { url, held } = await start(), A = PASS('a');
    assert.equal((await put(url, A, seg(1), 20)).status, 201);
    assert.equal((await put(url, A, seg(2), 20, await claiming(A, stranger))).status, 201, 'a guest can add, naming a claim of its own');
    assert.equal((await eraseAs(url, A, stranger)).status, 403, 'and it opens nothing');
    assert.equal(held(), 2);
    assert.equal((await eraseAs(url, A)).status, 200);
  });
  test(`${kind}: once a key's claim lands first, no other key, however many it tries, ever takes it over`, async () => {
    const { url, held } = await start(), A = PASS('a');
    assert.equal((await put(url, A, seg(1), 20, await claiming(A, founder))).status, 201, 'the founder claims it first');
    for (let i = 0; i < 3; i++) assert.equal((await eraseAs(url, A, I.provider.generate())).status, 403, `a fresh forged key, attempt ${i + 1}`);
    assert.equal(held(), 1);
    assert.equal((await eraseAs(url, A)).status, 200, 'only the founder\'s own key ever opens it');
  });
  test(`${kind}: a known, open limit — whichever key claims a box FIRST is the one the relay trusts from then on`, async () => {
    const { url } = await start(), A = PASS('a'), forger = I.provider.generate();
    assert.equal((await put(url, A, seg(1), 20, await claiming(A, forger))).status, 201, 'an attacker who reaches the relay before the founder does claims it instead');
    assert.equal((await eraseAs(url, A)).status, 403, 'now even the real founder cannot remove it from here');
    assert.equal((await eraseAs(url, A, forger)).status, 200, 'only the attacker can — until the founder sees a different key holds it and moves to a fresh relay');
  });
  test(`${kind}: a box that was there before claims existed is kept from the first put that names one`, async () => {
    const { url, held } = await start(), A = PASS('a');
    assert.equal((await put(url, A, seg(1), 20, {})).status, 201);
    assert.equal((await put(url, A, seg(2), 20)).status, 201, 'the maker syncs once more, naming its claim');
    assert.equal((await erase(url, A, {})).status, 403, 'and the pass alone no longer erases it');
    assert.equal(held(), 2);
    assert.equal((await eraseAs(url, A)).status, 200);
  });
  test(`${kind}: the keeper erases that box and nothing else; no pass, or someone else's, erases nothing of it`, async () => {
    const { url, held } = await start(), A = PASS('a'), B = PASS('b'), file = `blob/${'e'.repeat(64)}`;
    assert.equal((await put(url, A, seg(1), 20)).status, 201); assert.equal((await put(url, A, file, 20)).status, 201); assert.equal((await put(url, B, seg(1), 20)).status, 201);
    assert.equal((await fetch(`${url}/o/${encodeURIComponent(file)}`)).status, 200, 'a file link opens with no pass');
    assert.equal((await erase(url)).status, 401, 'with no pass nothing is erased'); assert.equal(held(), 3);
    assert.equal((await erase(url, 'not-a-pass')).status, 401);
    assert.equal((await erase(url, PASS('c'), {})).status, 200, 'a pass that opens no box has nothing to erase'); assert.equal(held(), 3, 'and touches nobody else\'s');
    const r = await eraseAs(url, A); assert.equal(r.status, 200); assert.equal(await r.text(), 'erased');
    assert.deepEqual(await listed(url, A), [], 'the box is empty'); assert.equal(held(), 1, 'only the other space is left');
    assert.equal((await fetch(`${url}/o/${encodeURIComponent(file)}`)).status, 404, 'and a file link made from it is gone');
    assert.deepEqual(await listed(url, B), [seg(1)], 'the other space is untouched');
    assert.equal((await eraseAs(url, A)).status, 200, 'again is no error');
    assert.equal((await put(url, A, seg(1), 20)).status, 201, 'and the box can be started again');
  });
  test(`${kind}: erasing gives back the room the space took`, async () => {
    const { url } = await start({ BOX_MB: String(100 / L.MB), MAX_BOXES: '1' }), A = PASS('a'), B = PASS('b');
    assert.equal((await put(url, A, seg(1), 90)).status, 201); assert.equal((await put(url, A, seg(2), 90)).status, 507, 'the box is full');
    assert.equal((await put(url, B, seg(1), 10)).status, 507, 'and the relay is full of boxes');
    await eraseAs(url, A);
    assert.equal((await put(url, B, seg(1), 10)).status, 201, 'room for another space'); assert.equal((await put(url, A, seg(1), 90)).status, 507, 'only one box allowed here: the first to ask has it');
  });
}

test('My cloud: everybody who can read a space holds its pass, and a pass removes no file key', async () => {
  const { url, ownersKey, held } = await myCloud(), A = PASS('a'), key = `key/${'d'.repeat(64)}`;
  assert.equal((await putMine(url, ownersKey, A, key, 20)).status, 201);
  assert.equal((await unkey(url, A, key, {})).status, 403, 'the pass alone does not remove it');
  assert.equal((await unkeyAs(url, A, key, stranger)).status, 403, "nor a stranger's own, validly signed, claim");
  assert.equal((await unkey(url, A, key, { [BX.KEEPER_PUB_HEADER]: founder.pub, [BX.KEEPER_SIG_HEADER]: 'aa'.repeat(64) })).status, 403, 'nor the right key with a signature that does not match it');
  assert.equal(held(), 1);
  assert.equal((await unkeyAs(url, A, key)).status, 200, 'the founder\'s real claim removes it'); assert.equal(held(), 0);
});
test('My cloud: once a key\'s claim lands first, no other key, however many it tries, ever takes it over', async () => {
  const { url, ownersKey, held } = await myCloud(), A = PASS('a'), key = `key/${'d'.repeat(64)}`;
  assert.equal((await putMine(url, ownersKey, A, key, 20, await claiming(A, founder))).status, 201);
  for (let i = 0; i < 3; i++) assert.equal((await unkeyAs(url, A, key, I.provider.generate())).status, 403, `a fresh forged key, attempt ${i + 1}`);
  assert.equal(held(), 1);
  assert.equal((await unkeyAs(url, A, key)).status, 200, 'only the founder\'s own key ever opens it');
});
test('My cloud: a key that was there before claims existed is kept from the first put that names one', async () => {
  const { url, ownersKey, held } = await myCloud(), A = PASS('a'), key = `key/${'d'.repeat(64)}`, other = `key/${'c'.repeat(64)}`;
  assert.equal((await putMine(url, ownersKey, A, key, 20, {})).status, 201, 'the first put in this box names no claim');
  assert.equal((await putMine(url, ownersKey, A, other, 20)).status, 201, 'a second put to the same box names one');
  assert.equal((await unkey(url, A, key, {})).status, 403, 'and the pass alone no longer removes the first key either');
  assert.equal(held(), 2);
  assert.equal((await unkeyAs(url, A, key)).status, 200);
});

// ---- through the engine ----
test('a view-only link and an edit link both leave the relay copy where it is; the device that made the space can remove it', async () => {
  const r = await startRelay(); closers.push(() => r.close());
  const O = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000 }); opened.push(O);
  O.append('ws+', { id: 'w1', name: 'everything' }); await O.settle();
  const routes = [`relay:${r.url}`], view = await O.mirrorLink({ routes }); await O.syncOnce();
  const held = r.store.size; assert.ok(held > 0);
  const V = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, join: view }); opened.push(V);
  const E = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, join: await O.share({ routes }) }); opened.push(E);
  for (const [who, s] of [['view-only', V], ['edit', E]]) {
    await s.syncOnce();
    const before = r.store.size, out = await s.eraseFrom(routes[0]);
    assert.equal(out.erased, false, who); assert.match(out.why, /only the device that made this space/, who);
    assert.equal(r.store.size, before, who);
  }
  assert.deepEqual(await O.eraseFrom(routes[0]), { erased: true }); assert.equal(r.store.size, 0);
});

const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (o = {}) => { const s = await openSpace({ holdEverything: true, name: 'home', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...o }); opened.push(s); return s; };
const relay = async () => { const r = await startRelay(); closers.push(() => r.close()); return r; };
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);

test('leaving a relay can ask it to forget the space: it holds nothing of it, and the space carries on through the other', async () => {
  const r1 = await relay(), r2 = await relay(), A = await open();
  const link = await A.share({ routes: [`relay:${r1.url}`, `relay:${r2.url}`] }); A.append('ws+', { id: 'w1', name: 'mine' }); await A.syncOnce(); await A.syncOnce();
  const J = await open({ join: link }); await J.syncOnce();
  assert.ok(r1.store.size > 0 && r2.store.size > 0, 'both relays hold it');
  const out = await A.removeRoute(`relay:${r1.url}`, { erase: true });
  assert.deepEqual(out, { erased: true }); assert.equal(r1.store.size, 0, 'the relay it left holds nothing of the space');
  assert.deepEqual(A.routeList().map((x) => x.uri), [`relay:${r2.url}`], 'and it is not used any more');
  A.append('ws+', { id: 'w2', name: 'after leaving' }); await A.syncOnce(); await A.syncOnce(); assert.equal(r1.store.size, 0, 'nothing went back');
  await J.syncOnce(); await J.syncOnce(); assert.deepEqual(names(J), ['mine', 'after leaving'], 'the other device carries on through the other relay'); assert.deepEqual(names(A), ['mine', 'after leaving'], 'and the data never left the person');
});

test('leaving without asking it to forget keeps nothing from the person: it only stops using the relay', async () => {
  const r1 = await relay(), r2 = await relay(), A = await open();
  await A.share({ routes: [`relay:${r1.url}`, `relay:${r2.url}`] }); A.append('ws+', { id: 'w1', name: 'x' }); await A.syncOnce();
  const held = r1.store.size; assert.equal(await A.removeRoute(`relay:${r1.url}`), undefined); assert.equal(r1.store.size, held, 'it keeps what it had: it was not asked');
});

test('erasing a relay that is still in use is undone by the next sync, and a place that cannot be asked says so', async () => {
  const r1 = await relay(), A = await open({ adapters: { odd: () => ({ list: async () => [], get: async () => null, putNew: async () => {} }), old: (uri, key) => { const c = N.httpCarrier(uri.slice(4), { spaceKey: key }); return { list: () => c.list(), get: (n) => c.get(n), putNew: (n, b) => c.putNew(n, b), erase: async () => { throw Object.assign(new Error('relay erase failed: 405'), { status: 405 }); } }; } } });
  await A.share({ routes: [`relay:${r1.url}`, 'odd:somewhere', `old:${r1.url}`] }); A.append('ws+', { id: 'w1', name: 'x' }); await A.syncOnce();
  assert.deepEqual(await A.eraseFrom(`relay:${r1.url}`), { erased: true }); assert.equal(r1.store.size, 0);
  await A.syncOnce(); assert.ok(r1.store.size > 0, 'still a route, so it was filled again: to leave, remove the route');
  const odd = await A.eraseFrom('odd:somewhere'); assert.equal(odd.erased, false); assert.match(odd.why, /cannot be asked to forget/);
  const old = await A.eraseFrom(`old:${r1.url}`); assert.equal(old.erased, false); assert.match(old.why, /older code/);
  assert.equal((await A.eraseFrom('relay:http://127.0.0.1:1')).erased, false, 'a route this space does not have');
  const out = await A.removeRoute('odd:somewhere', { erase: true }); assert.equal(out.erased, false, 'the route is dropped even when it could not be asked: leaving is the person\'s call');
  assert.ok(!A.routeList().some((x) => x.uri === 'odd:somewhere'));
});
