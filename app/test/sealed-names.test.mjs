// Names on a route are sealed (net.mjs: nameSealer, segmentCarrier, sealedBlobNames): the writer, the counter and the fingerprint in a segment's name are not readable by whoever
// runs the route, and the same name is different in every account, so two accounts that hold the same space cannot be joined by their names. Everything else still works as it did.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { gmailCarrier } from '../gmail.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import * as S from './mail-standins.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const KEY = 'a'.repeat(64), OTHER = 'b'.repeat(64), NAME = 'c2f1a9d3.7b44/000012-17-9f3a0c11.seg', BLOB = 'blob/' + 'd'.repeat(64);
const random = (n) => { const o = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(o.subarray(i, Math.min(n, i + 65536))); return o; };
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
const aesKey = (hex) => N.importKey(hex);

/** an in-memory route that is create-only, as a real one is. `account` makes it a route one person owns; `maxObject` is the most one object may hold. */
const route = ({ account, maxObject = Infinity } = {}) => {
  const store = new Map();
  const r = {
    store,
    async list() { return [...store.keys()]; },
    async get(n) { return store.get(n) || null; },
    async putNew(n, b) { if (b.length > maxObject) throw Object.assign(new Error('too big'), { status: 413 }); if (store.has(n)) throw Object.assign(new Error('taken'), { status: 409 }); store.set(n, b); },
    async del(n) { store.delete(n); },
  };
  if (account !== undefined) r.account = async () => account;
  return r;
};
const segs = async (raw, hex = KEY) => N.segmentCarrier(raw, await aesKey(hex), 'tag-' + hex.slice(0, 4), N.nameSealer(hex));

test('a sealed name is the same each time within an account, differs across accounts and keys, and only its space can open it', async () => {
  const s = N.nameSealer(KEY), t = N.nameSealer(OTHER);
  const w1 = await s.seal('seg', 'a@example.com', NAME), w2 = await s.seal('seg', 'a@example.com', NAME);
  assert.equal(w1, w2, 'made the same way each time: a name already taken is still refused by the route');
  assert.notEqual(w1, await s.seal('seg', 'b@example.com', NAME), 'another account has another name for it');
  assert.notEqual(w1, await t.seal('seg', 'a@example.com', NAME), 'and another space too');
  assert.equal(await s.open('seg', 'a@example.com', w1), NAME);
  assert.equal(await s.open('seg', 'b@example.com', w1), null, 'copied into another account it does not open');
  assert.equal(await t.open('seg', 'a@example.com', w1), null, 'and not with another key');
  assert.equal(await s.open('blob', 'a@example.com', w1), null, 'and not as another kind of name');
  assert.equal(await s.open('seg', 'a@example.com', w1.slice(0, -2) + (w1.endsWith('AA') ? 'BB' : 'AA')), null, 'a changed one does not open');
  assert.ok(w1.startsWith('s1/') && w1.length < 90, `${w1.length} characters: short enough for a mailbox preview`);
  assert.ok([...w1.slice(3)].every((c) => /[A-Za-z0-9_-]/.test(c)), 'only characters every route accepts');   // regex-ok: characters of an encoding
  assert.ok(!w1.includes('c2f1a9d3') && !w1.includes('.seg') && !w1.includes('000012'), 'nothing of the name shows');
});

test('segments: sealed on the route, real names above it, a name taken is refused, and what another key sealed is not listed', async () => {
  const raw = route({ account: 'a@example.com' }), c = await segs(raw), bytes = random(900);
  await c.putNew(NAME, bytes);
  assert.deepEqual([...raw.store.keys()].every((n) => n.startsWith('s1/')), true, 'the route holds only sealed names');
  assert.deepEqual(await c.list(), [NAME]); assert.ok(same(await c.get(NAME), bytes));
  await assert.rejects(c.putNew(NAME, random(900)), (e) => e.status === 409, 'the route itself refuses a name that is taken');
  const foreign = await segs(raw, OTHER); await foreign.putNew('x1.y2/000001-1-aaaaaaaa.seg', random(50));
  assert.deepEqual(await c.list(), [NAME], 'another space\'s object in the same folder is not listed'); assert.equal(await c.get('x1.y2/000001-1-aaaaaaaa.seg'), null);
});

test('segments: a route that holds many spaces in one account and a second account see different names for the same segment', async () => {
  const a = route({ account: 'a@example.com' }), b = route({ account: 'b@example.com' }), bytes = random(300);
  await (await segs(a)).putNew(NAME, bytes); await (await segs(b)).putNew(NAME, bytes);
  assert.deepEqual([...a.store.keys()].filter((n) => b.store.has(n)), [], 'no name is in both');
  assert.ok(same(await (await segs(b)).get(NAME), bytes));
});

test('segments: a shared route (a relay) has no account, so every member makes the same name and finds the others', async () => {
  const shared = route(); await (await segs(shared)).putNew(NAME, random(100));
  assert.deepEqual(await (await segs(shared)).list(), [NAME], 'a second device of the space, with its own carrier object, reads it');
});

test('segments: a space written before names were sealed is still listed and read, and what is written now sits beside it', async () => {
  const raw = route({ account: 'a@example.com' }), key = await aesKey(KEY), old = N.segmentCarrier(raw, key, 'tag-aaaa'), bytes = random(400), fresh = random(400);
  await old.putNew(NAME, bytes);   // the way it was done before
  const c = await segs(raw); await c.putNew('c2f1a9d3.7b44/000013-2-0a0a0a0a.seg', fresh);
  assert.deepEqual((await c.list()).sort(), [NAME, 'c2f1a9d3.7b44/000013-2-0a0a0a0a.seg'].sort());
  assert.ok(same(await c.get(NAME), bytes), 'the old one by its plain name'); assert.ok(same(await c.get('c2f1a9d3.7b44/000013-2-0a0a0a0a.seg'), fresh));
  assert.ok(raw.store.has(NAME), 'the old one was not touched');
});

test('segments: one too large for the route is cut into pieces whose names differ by account, and reads back whole', async () => {
  const big = random(300_000), mk = (account) => route({ account, maxObject: 100_000 });
  const a = mk('a@example.com'), b = mk('b@example.com'); await (await segs(a)).putNew(NAME, big); await (await segs(b)).putNew(NAME, big);
  assert.ok([...a.store.keys()].filter((n) => n.startsWith('blob/')).length >= 3, 'cut into pieces');
  assert.deepEqual([...a.store.keys()].filter((n) => b.store.has(n)), [], 'no piece has the same name in the other account');
  assert.ok(same(await (await segs(a)).get(NAME), big)); assert.deepEqual(await (await segs(a)).list().then((l) => l.filter((n) => n.endsWith('.seg'))), [NAME]);
});

test('files: on a route with an account their names are sealed too, and every call still takes the plain name', async () => {
  const raw = route({ account: 'a@example.com' }), w = N.sealedBlobNames(raw, N.nameSealer(KEY)), bytes = random(500);
  assert.notEqual(w, raw); await w.putNew(BLOB, bytes);
  assert.ok([...raw.store.keys()].every((n) => n.startsWith('b1/') && !n.includes('dddd')), 'the route holds a sealed name');
  assert.deepEqual(await w.list(), [BLOB]); assert.ok(same(await w.get(BLOB), bytes));
  await assert.rejects(w.putNew(BLOB, random(500)), (e) => e.status === 409);
  await w.putNew('plain-name.seg', random(5)); assert.ok(raw.store.has('plain-name.seg'), 'a name that is not a file\'s passes through');
  await w.del(BLOB); assert.equal(await w.get(BLOB), null); assert.deepEqual([...raw.store.keys()], ['plain-name.seg']);
});

test('files: one written before is still found and can still be deleted; a route with no account is left as it was', async () => {
  const raw = route({ account: 'a@example.com' }), w = N.sealedBlobNames(raw, N.nameSealer(KEY)), bytes = random(100);
  raw.store.set(BLOB, bytes);   // the old way
  assert.deepEqual(await w.list(), [BLOB]); assert.ok(same(await w.get(BLOB), bytes));
  await w.del(BLOB); assert.equal(raw.store.size, 0, 'the key of a file deleted for good is not left behind');
  const shared = route(); assert.equal(N.sealedBlobNames(shared, N.nameSealer(KEY)), shared, 'a relay must keep a shared file\'s plain name: a link names it');
});

// ---- through the engine ----------------------------------------------------------------------------------------------------------------
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [], servers = [];
const open = async (extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); for (const s of servers) { s.closeAllConnections(); s.close(); } });
const rounds = async (...spaces) => { for (let i = 0; i < 3; i++) for (const sp of spaces) await sp.syncOnce(); };
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => { servers.push(s); r(`http://127.0.0.1:${s.address().port}`); }));
const addFile = (sp, name, bytes) => { const hash = sha(bytes); sp.blobs.put(hash, bytes, 'application/octet-stream'); sp.append('file+', { ws: 'w1', hash, name, size: bytes.length, type: 'application/octet-stream', at: 'now' }); return hash; };

test('a space over a relay: the relay holds no readable segment name, and a second device still joins and reads', async () => {
  const r = await startRelay(); relays.push(r);
  const A = await open(); const J = await open({ join: await A.share({ routes: [`relay:${r.url}`] }) });
  A.append('ws+', { id: 'a1', name: 'SECRET-NAME one' }); await A.settle(); await rounds(A, J);
  const names = [...r.store.keys()]; assert.ok(names.length > 0);
  assert.deepEqual(names.filter((n) => n.endsWith('.seg')), [], `no segment name is readable: ${names.slice(0, 3).join(' ')}`);
  assert.ok(J.view().some((e) => e.body && e.body.name === 'SECRET-NAME one'), 'the other device read it'); J.append('ws+', { id: 'j1', name: 'from the joiner' }); await J.settle(); await rounds(A, J);
  assert.ok(A.view().some((e) => e.body && e.body.name === 'from the joiner'), 'and what it wrote came back');
});

test('one space on two mailboxes: no name is in both, none is readable, and a new device joins from one of them, files and all', async () => {
  const stand = async (email) => { const g = S.gmail({ email }); return { g, api: await listen(g.server) }; };
  const m1 = await stand('one@example.invalid'), m2 = await stand('two@example.invalid'), by = { '123-abc': m1, '456-def': m2 };
  const adapters = { gmail: (uri) => { const id = uri.slice(6), m = by[id.split('.')[0]]; return gmailCarrier(id, { token: () => 'ok', api: m.api, fresh: 0, shard: 4000 }); } };
  const R1 = 'gmail:123-abc.apps.googleusercontent.com', R2 = 'gmail:456-def.apps.googleusercontent.com';
  const F = await open({ adapters }); await F.addRoute(R1); await F.addRoute(R2);
  const file = random(3000), hash = addFile(F, 'doc.bin', file);
  for (let i = 0; i < 3; i++) { F.append('ws+', { id: `a${i}`, name: `SECRET-NAME ${i}` }); await F.settle(); assert.equal((await F.syncOnce()).error, undefined); }
  await rounds(F);
  const seen = (m) => m.g.messages.map((x) => { const raw = Buffer.from(x.raw, 'base64url').toString('latin1'); return (raw.match(/^X-Foldbase: \d+ (\S+)/m) || [])[1]; }).filter(Boolean);
  const n1 = seen(m1), n2 = seen(m2); assert.ok(n1.length >= 4 && n2.length >= 4, `${n1.length} and ${n2.length} messages`);
  assert.deepEqual(n1.filter((n) => n2.includes(n)), [], 'no name is in both mailboxes');
  for (const n of [...n1, ...n2]) assert.ok(!n.includes('.seg') && !n.includes('/0000'), `a readable name: ${n}`);
  assert.ok(n1.some((n) => n.startsWith('s1/')) && n1.some((n) => n.startsWith('b1/')), 'segments and the file are both sealed');
  assert.ok(!m1.g.plain().includes('SECRET-NAME'));
  const link = await F.share({ routes: [R2] }), G = await open({ join: link, adapters }); await rounds(G);
  for (let i = 0; i < 3; i++) assert.ok(G.view().some((e) => e.body && e.body.name === `SECRET-NAME ${i}`), `entry ${i} came from the second mailbox by its sealed names`);
  const got = await G.blobs.get(hash) || null; assert.ok(got ? same(got.bytes, file) : await (async () => { const f = await G.openRemoteFile?.(hash); return !!f; })(), 'the file came too');
});
