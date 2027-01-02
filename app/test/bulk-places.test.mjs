// Each kind of storage a large file can live in (bulk-places.mjs), against a stand-in on this computer (NOT the real services), and the shared places that must take no large file whatever a sender says.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { openPlace as openReal, runs, pickedFolder, checkPlace, KINDS } from '../bulk-places.mjs';
import * as SEAL from '../keys/seg-figure/sealed.mjs';
import { SERVICES } from '../storage-services.mjs';
import { prepare } from '../inbox-storage.mjs';
import { driveCarrier, BIG } from '../gdrive.mjs';
import { serve } from '../mailbox/mailbox.mjs';
import { diskStore } from '../bulk-store.mjs';
import { startRelay } from '../relay.mjs';
import { mayPut, limits, isFileObject, LANES, DEFAULTS, MB } from '../limits.mjs';
import * as N from '../net.mjs';
import * as BX from '../keys/def-ground/box.mjs';

const closers = [], tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-big-'));
after(async () => { for (const c of closers) await c(); fs.rmSync(tmp, { recursive: true, force: true }); });
const listen = async (handler) => { const s = http.createServer(async (req, res) => { const c = []; for await (const x of req) c.push(x); handler(req, res, Buffer.concat(c)); }); await new Promise((r) => s.listen(0, '127.0.0.1', r)); closers.push(() => new Promise((r) => { s.close(r); s.closeAllConnections(); })); return `http://127.0.0.1:${s.address().port}`; };
const TAG = 'ab'.repeat(16), OTHER = 'cd'.repeat(16), bytes = (n, k = 1) => Uint8Array.from({ length: n }, (_, i) => (i * k) & 255);

// these tests put plain numbers and look at what lies there, so they lock each piece on the way in and open it on the way out; that a place takes nothing else is tested at the end
const KEY = new Uint8Array(32).fill(7);
const openPlace = (...a) => { const at = openReal(...a); return { ...at, put: async (tag, i, b, how) => at.put(tag, i, await SEAL.seal(b, KEY, `${tag}/${i}`), how), get: async (tag, i) => { const b = await at.get(tag, i); return b && SEAL.open(b, KEY, `${tag}/${i}`); } }; };

/** what every kind must do */
async function holds(at, { lists = true } = {}) {
  assert.equal(await at.get(TAG, 0), null, 'what is not there is null');
  for (const i of [0, 1, 2, 5]) await at.put(TAG, i, bytes(300, i + 1), {}); await at.put(OTHER, 0, bytes(10), {}); await at.put(TAG, 1, bytes(300, 2), {});   // again: fine
  assert.deepEqual([...await at.get(TAG, 5)], [...bytes(300, 6)]); assert.deepEqual(await at.have(TAG), lists ? [[0, 2], [5, 5]] : null);
  await at.drop(TAG, 6); assert.equal(await at.get(TAG, 1), null); assert.equal((await at.get(OTHER, 0)).length, 10, 'another file is untouched');
}

test('your own server: pieces on its disk, only with its token, and only when it was told to keep large files', async () => {
  const dir = path.join(tmp, 'nas'), on = await serve({ datadir: path.join(tmp, 'm1'), token: 'secret-token', big: dir, keepFree: 0, open: true }), off = await serve({ datadir: path.join(tmp, 'm2'), token: 'secret-token', open: true }); closers.push(on.close, off.close);
  const at = openPlace('server', { url: `http://127.0.0.1:${on.port}`, token: 'secret-token' }); await holds(at); assert.ok(await at.free() > 0);
  await at.put(TAG, 1500, bytes(50), {}); assert.equal(fs.statSync(path.join(dir, 'ab', TAG, '1', '1500')).size, 50 + 29, 'as it is, not in hex: the 50 and what locks them');
  const list = await (await fetch(`http://127.0.0.1:${on.port}/v1/list`, { headers: { authorization: 'Bearer secret-token' } })).json(); assert.deepEqual(list.objects, [], 'and never in the list a sync asks for');
  // a stranger, with work and a pass or without, is refused; so is the token's holder at a place that was not set up for it
  const pass = await BX.passFor(N.newSpaceKey(), `http://127.0.0.1:${on.port}`);
  for (const headers of [{}, { authorization: 'Bearer wrong' }, { [BX.PASS_HEADER]: pass }]) for (const method of ['PUT', 'GET', 'DELETE']) assert.equal((await fetch(`http://127.0.0.1:${on.port}/v1/big/${TAG}/3`, { method, headers, ...(method === 'PUT' ? { body: bytes(9) } : {}) })).status, 401);
  await assert.rejects(openPlace('server', { url: `http://127.0.0.1:${off.port}`, token: 'secret-token' }).put(TAG, 0, bytes(9)), /does not keep large files/);
  for (const bad of ['..%2f..', `${TAG}/-1`, `${TAG}/01`, `${TAG}/1/2`, 'zz']) assert.ok([400, 404].includes((await fetch(`http://127.0.0.1:${on.port}/v1/big/${bad}`, { headers: { authorization: 'Bearer secret-token' } })).status), bad);
});
test('a disk down to what is kept free takes no more, and says it is full', async () => {
  const s = diskStore(path.join(tmp, 'full'), { keepFree: 1000, statfs: () => ({ bavail: 1, bsize: 1200 }) }); assert.equal(await s.put(TAG, 0, bytes(150)), true); assert.equal(await s.put(TAG, 0, bytes(150)), false, 'never written over');
  await assert.rejects(s.put(TAG, 1, bytes(250)), (e) => e.status === 507); assert.deepEqual(await s.have(TAG), [[0, 0]], 'and leaves no half of it');
});
test('Dropbox: a folder of its own, a permission that runs out in the middle, and full', async () => {
  const files = new Map(); let good = 0, uses = 0, full = false;
  const url = await listen((req, res, body) => {
    const say = (c, b = '{}') => { res.writeHead(c); res.end(b); };
    if (req.url === '/token') return say(200, JSON.stringify({ access_token: `A${++good}` }));
    if (req.headers.authorization !== `Bearer A${good}` || ++uses % 4 === 0) { if (uses % 4 === 0) uses++; return say(401); }
    const arg = JSON.parse(req.headers['dropbox-api-arg'] || body.toString());
    if (req.url === '/files/upload') { if (full) return say(409, '{"error_summary":"path/insufficient_space/.."}'); files.set(arg.path, body); return say(200); }
    if (req.url === '/files/list_folder') { const all = [...files.keys()].filter((k) => k.startsWith(`${arg.path}/`)); return all.length ? say(200, JSON.stringify({ entries: all.map((k) => ({ '.tag': 'file', name: k.split('/').at(-1) })), has_more: false })) : say(409); }
    if (req.url === '/files/delete_v2') { for (const k of [...files.keys()]) if (k === arg.path || k.startsWith(`${arg.path}/`)) files.delete(k); return say(200); }
    return files.has(arg.path) ? say(200, files.get(arg.path)) : say(409);
  });
  const at = openPlace('dropbox', { appKey: 'k', refreshToken: 'r' }, { urls: { token: `${url}/token`, api: url, content: url } }); await holds(at); assert.ok(good > 1, 'the permission was asked for again');
  assert.deepEqual([...files.keys()], [`/foldbase-big/${OTHER}/0`]); full = true; await assert.rejects(at.put(TAG, 9, bytes(5)), (e) => e.status === 507 && /full/.test(e.message));
});
test('a bucket', async () => {
  const files = new Map(), url = await listen((req, res, body) => {
    const u = new URL(req.url, 'http://x'), say = (c, b = '') => { res.writeHead(c); res.end(b); };
    if (u.searchParams.has('list-type')) return say(200, `<R>${[...files.keys()].filter((k) => k.startsWith(`/b/${u.searchParams.get('prefix')}`)).map((k) => `<Contents><Key>${k.slice(3)}</Key></Contents>`).join('')}</R>`);
    if (req.method === 'PUT') { files.set(u.pathname, body); return say(200); } if (req.method === 'DELETE') { files.delete(u.pathname); return say(204); }
    return files.has(u.pathname) ? say(200, files.get(u.pathname)) : say(404);
  });
  await holds(openPlace('s3', { endpoint: url, bucket: 'b', region: 'r', accessKey: 'a', secretKey: 's' }));
});
test('a network folder (WebDAV)', async () => {
  const files = new Map(), dirs = new Set(['/dav/']), auth = `Basic ${Buffer.from('me:pw').toString('base64')}`;
  const url = await listen((req, res, body) => {
    const say = (c, b = '') => { res.writeHead(c); res.end(b); }, p = req.url, parent = p.replace(/[^/]+\/?$/, ''); if (req.headers.authorization !== auth) return say(401);
    if (req.method === 'PROPFIND') return dirs.has(p) ? say(207, `<d:m xmlns:d="DAV:">${[...files.keys()].filter((k) => k.startsWith(p)).map((k) => `<d:href>${k}</d:href>`).join('')}</d:m>`) : say(404);
    if (req.method === 'MKCOL') { if (dirs.has(p)) return say(405); if (!dirs.has(parent)) return say(409); dirs.add(p); return say(201); }
    if (req.method === 'PUT') { if (!dirs.has(parent)) return say(409); if (files.has(p) && req.headers['if-none-match']) return say(412); files.set(p, body); return say(201); }
    if (req.method === 'DELETE') { for (const k of [...files.keys()]) if (k.startsWith(p)) files.delete(k); dirs.delete(p); return say(204); }
    return files.has(p) ? say(200, files.get(p)) : say(404);
  });
  await holds(openPlace('webdav', { url: `${url}/dav`, user: 'me', password: 'pw' })); assert.throws(() => openPlace('webdav', { url: 'http://nas.example/dav', user: 'me', password: 'pw' }), /https/);
});
test('Google Drive: found by name, and not in the list the small lane asks for', async () => {
  const files = []; let n = 0; const queries = [];
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
  const fetcher = async (url, init = {}) => {
    const u = new URL(url), method = init.method || 'GET', id = u.pathname.split('/').at(-1);
    if (method === 'POST') { const all = Buffer.from(await new Response(init.body).arrayBuffer()), a = all.indexOf('\r\n\r\n') + 4, e = all.indexOf('\r\n--', a), b = all.indexOf('\r\n\r\n', e) + 4; files.push({ id: `f${++n}`, name: JSON.parse(all.subarray(a, e)).name, createdTime: String(n).padStart(4, '0'), body: all.subarray(b, all.lastIndexOf('\r\n--')) }); return json({ id: `f${n}` }); }
    if (id === 'files') { const q = u.searchParams.get('q'); queries.push(q); const [, not, op, v] = /^(not )?name (contains|=) '([^']*)'$/.exec(q); return json({ files: files.filter((f) => !!not !== (op === '=' ? f.name === v : f.name.startsWith(v))).map(({ id: i, name, createdTime }) => ({ id: i, name, createdTime })) }); }
    const f = files.find((x) => x.id === id); if (method === 'DELETE') { files.splice(files.indexOf(f), 1); return new Response(null, { status: 204 }); } return new Response(f.body);
  };
  const drive = driveCarrier('1-a.apps.googleusercontent.com', { token: () => 't', fetcher, fresh: 0 }), at = openPlace('gdrive', {}, { drive }); await holds(at);
  await drive.putNew('s1/x', bytes(4)); assert.deepEqual(await drive.list(), ['s1/x'], 'the space\'s own list'); assert.ok(files.some((f) => f.name.startsWith(BIG)));
});
test('this device: files on its own disk, in folders of a thousand', async () => {
  const none = () => { throw Object.assign(new Error('none'), { name: 'NotFoundError' }); };
  const dir = () => { const d = new Map(); return { d, async getDirectoryHandle(n, { create } = {}) { return d.get(n) || (create ? (d.set(n, dir()), d.get(n)) : none()); }, async getFileHandle(n, { create } = {}) { if (!d.has(n)) { if (!create) none(); d.set(n, { bytes: new Uint8Array(0), async getFile() { return new Blob([this.bytes]); }, async createWritable() { const f = this; return { async write(b) { f.next = Uint8Array.from(b); }, async close() { f.bytes = f.next; } }; } }); } return d.get(n); }, async removeEntry(n) { if (!d.delete(n)) none(); }, async* entries() { yield* d.entries(); } }; };
  const root = dir(), at = openPlace('device', {}, { folder: async () => root }); await holds(at); await at.put(TAG, 1000, bytes(3)); assert.deepEqual([...root.d.get(TAG).d.keys()], ['1']);
});
/** folders as a browser gives them, in memory */
const none = () => { throw Object.assign(new Error('none'), { name: 'NotFoundError' }); };
const dir = () => { const d = new Map(); return { d, queryPermission: async () => 'granted', async getDirectoryHandle(n, { create } = {}) { return d.get(n) || (create ? (d.set(n, dir()), d.get(n)) : none()); }, async getFileHandle(n, { create } = {}) { if (!d.has(n)) { if (!create) none(); d.set(n, { bytes: new Uint8Array(0), async getFile() { return { arrayBuffer: async () => this.bytes.slice().buffer }; }, async createWritable() { const f = this; let b; return { write: async (x) => { b = Uint8Array.from(x); }, close: async () => { f.bytes = b; }, abort: async () => {} }; } }); } return d.get(n); }, async removeEntry(n) { if (!d.delete(n)) none(); }, entries: () => d.entries() }; };
test('a folder the person picked: one folder of ours in it, however often it is asked for, and found again when the app is opened again', async () => {
  const picked = dir(), opened = () => openPlace('folder', { ref: 'x' }, { picked: pickedFolder('x', async () => picked) }), a = opened(), tags = ['a', 'b', 'c'].map((x) => x.repeat(32));
  for (const t of tags) { await a.put(t, 0, bytes(4)); await a.put(t, 1, bytes(5)); assert.deepEqual(await a.have(t), [[0, 1]]); }
  assert.deepEqual([...picked.d.keys()], ['foldbase-big']); assert.deepEqual([...picked.d.get('foldbase-big').d.keys()], tags); const b = opened(); for (const t of tags) assert.deepEqual(await b.have(t), [[0, 1]]);
});
test('pieces a release put too deep are found, listed and deleted where they lie, and what is written now goes to the one folder', async () => {
  const picked = dir(), tags = ['a', 'b', 'c'].map((x) => x.repeat(32)); let kept = null;
  const bad = async () => (kept = await (kept || picked).getDirectoryHandle('foldbase-big', { create: true }));   // what 0d75b91 did: every look-up one level further down
  const old = openPlace('folder', { ref: 'x' }, { picked: bad }); for (const t of tags) for (const i of [0, 1, 1000, 2000]) await old.put(t, i, bytes(20, i + 1));
  let levels = 0; for (let d = picked; (d = d.d.get('foldbase-big'));) levels++; assert.ok(levels > 5, `${levels} levels`);
  const now = openPlace('folder', { ref: 'x' }, { picked: pickedFolder('x', async () => picked) });
  for (const t of tags) { assert.deepEqual(await now.have(t), [[0, 1], [1000, 1000], [2000, 2000]]); for (const i of [0, 1, 1000, 2000]) assert.deepEqual([...await now.get(t, i)], [...bytes(20, i + 1)]); }
  await now.cut(tags[0], 1000); assert.equal(await now.get(tags[0], 1000), null); await now.drop(tags[1]); assert.deepEqual(await now.have(tags[1]), []);
  await now.put(tags[1], 7, bytes(3)); assert.ok(picked.d.get('foldbase-big').d.has(tags[1])); assert.deepEqual(await now.have(tags[2]), [[0, 1], [1000, 1000], [2000, 2000]]);
});
test('one piece can be taken away and the rest stays, at a server and a folder', async () => {
  const on = await serve({ datadir: path.join(tmp, 'm9'), token: 'secret-token', big: path.join(tmp, 'nas9'), keepFree: 0, open: true }); closers.push(on.close); const picked = dir();
  for (const at of [openPlace('server', { url: `http://127.0.0.1:${on.port}`, token: 'secret-token' }), openPlace('folder', {}, { picked: pickedFolder('y', async () => picked) })]) {
    for (const i of [0, 1, 2]) await at.put(TAG, i, bytes(9, i + 1)); await at.cut(TAG, 1); await at.cut(TAG, 77); assert.deepEqual(await at.have(TAG), [[0, 0], [2, 2]]); assert.equal(await at.get(TAG, 1), null);
  }
  assert.equal((await fetch(`http://127.0.0.1:${on.port}/v1/big/${TAG}/0`, { method: 'DELETE' })).status, 401);
});
test('runs', () => { assert.deepEqual(runs([]), []); assert.deepEqual(runs([3, 1, 2, 2, 9]), [[1, 3], [9, 9]]); });

// ---- the shared places, spoken to by a sender that ignores every rule of ours ----
test('files take half of a box and half of a relay, and leave the rest to records', () => {
  const L = limits({ boxBytes: 100, totalBytes: 1000, boxObjects: 10 }), use = (bytes, objects = 1) => ({ L, bytes, objects });
  const ask = (size, u, more = {}) => mayPut(L, { size, use: u, isNew: false, boxes: 1, total: 0, ...more });
  assert.equal(ask(10, use(41), { file: true }).status, 507); assert.equal(ask(10, use(40), { file: true }), null); assert.equal(ask(10, use(90)), null, 'a record still goes in');
  assert.equal(ask(1, use(1, 5), { file: true }).status, 507, 'and by number: a million tiny pieces'); assert.equal(ask(1, use(1, 5)), null);
  assert.equal(ask(10, use(0), { file: true, total: 495 }).status, 507, 'and many boxes together'); assert.equal(ask(10, use(0), { total: 495 }), null);
  assert.ok(isFileObject(`blob/${'a'.repeat(64)}`) && isFileObject('b1/x') && !isFileObject('s1/x')); assert.equal(LANES.sharedSpace, DEFAULTS.boxBytes * LANES.fileShare, 'the sender stops where the relay does');
});
test('a relay: a sender that ignores the rules is refused at half a box, in pieces of any size, and its records still go', async () => {
  const r = await startRelay({ limits: { boxBytes: 2 * MB, boxObjects: 60 } }); closers.push(r.close); const c = N.httpCarrier(r.url, { spaceKey: N.newSpaceKey() }), name = (i) => `blob/${String(i).padStart(64, '0')}`;
  let took = 0; await assert.rejects((async () => { for (let i = 0; ; i++) { await c.putNew(name(i), new Uint8Array(100_000)); took += 100_000; } })(), (e) => e.status === 507); assert.ok(took <= MB && took > MB - 100_000);
  await c.putNew('s1/rec', new Uint8Array(1000));
  const c2 = N.httpCarrier(r.url, { spaceKey: N.newSpaceKey() }); let n = 0; await assert.rejects((async () => { for (;;) { await c2.putNew(name(1000 + n), new Uint8Array(10)); n++; } })(), (e) => e.status === 507); assert.equal(n, 30); await c2.putNew('s1/rec', new Uint8Array(1000));
});
test('an open mailbox holds a stranger to the same', async () => {
  const m = await serve({ datadir: path.join(tmp, 'm3'), token: 'owner', open: true, quota: 400_000, work: { boxBits: 1, unitBits: 1, pressureBits: 0, reserve: 0 } }); closers.push(m.close);
  const c = N.mailboxCarrier(`http://127.0.0.1:${m.port}`, '', { spaceKey: N.newSpaceKey() }), name = (i) => `blob/${String(i).padStart(64, '0')}`; let took = 0;
  await assert.rejects((async () => { for (let i = 0; i < 20; i++) { await c.putNew(name(i), new Uint8Array(20_000)); took += 20_000; } })(), (e) => e.status === 507); assert.ok(took <= 100_000 && took >= 60_000, `${took}: half of the whole, counted as it is stored`);
  await c.putNew('s1/rec', new Uint8Array(1000));
});

/** a stand-in for Azure: one container, opened by the signature in its link. It gives its list in two parts */
const azureHere = async () => {
  const files = new Map(), url = await listen((req, res, body) => {
    const u = new URL(req.url, 'http://x'), say = (c, b = '') => { res.writeHead(c); res.end(b); }; if (u.searchParams.get('sig') !== 'S+/=' || !req.headers['x-ms-version']) return say(403);
    if (u.searchParams.get('comp') === 'list') { if (u.pathname !== '/box') return say(400); const all = [...files.keys()].filter((k) => k.startsWith(u.searchParams.get('prefix'))).sort(), m = u.searchParams.get('marker'), half = m ? all.slice(2) : all.slice(0, 2); return say(200, `<R><Blobs>${half.map((k) => `<Blob><Name>${k}</Name></Blob>`).join('')}</Blobs>${!m && all.length > 2 ? '<NextMarker>2</NextMarker>' : '<NextMarker />'}</R>`); }
    const k = u.pathname.slice('/box/'.length);
    if (req.method === 'PUT') { if (req.headers['x-ms-blob-type'] !== 'BlockBlob') return say(400); files.set(k, body); return say(201); } if (req.method === 'DELETE') return say(files.delete(k) ? 202 : 404);
    return files.has(k) ? say(200, files.get(k)) : say(404);
  });
  return { files, link: `${url}/box?sp=racwdl&sig=S%2B%2F%3D` };
};
test('Azure: a container opened by its own link, listed in parts', async () => {
  const z = await azureHere(), c = await prepare({ kind: 'azure', link: z.link }); await holds(openPlace('azure', c)); assert.deepEqual([...z.files.keys()], [`foldbase-big/${OTHER}/0`]);
  for (const [link, why] of [['https://a.blob.core.windows.net/box', /whole SAS link/], ['https://a.blob.core.windows.net/?sig=x', /whole SAS link/], ['http://a.blob.core.windows.net/box?sig=x', /https/], ['https://a.blob.core.windows.net/box?sp=r&sig=x', /must allow/]]) await assert.rejects(prepare({ kind: 'azure', link }), why);
});
test('no kind of place takes what is not locked, and the one who runs it can read nothing: not the bytes, not a name', async () => {
  const z = await azureHere(), at = openReal('azure', await prepare({ kind: 'azure', link: z.link })), words = new TextEncoder().encode('my private words '.repeat(20)), key = SEAL.newKey(), good = await SEAL.seal(words, key, 'a diary.txt');
  for (const bad of [words, good.slice(), new Uint8Array(good), good.subarray(0), new Uint8Array(0)]) await assert.rejects(at.put(TAG, 0, bad), (e) => e.code === 'not-sealed', 'not even a copy of what was locked'); assert.equal(z.files.size, 0);
  await at.put(TAG, 0, good); const held = Buffer.concat([...z.files].flatMap(([k, b]) => [Buffer.from(k), b])).toString('latin1'); assert.ok(!held.includes('private') && !held.includes('diary'));
  const back = new Uint8Array(good); await assert.rejects(at.put(TAG, 1, back)); assert.ok(await SEAL.open(back, key, 'a diary.txt')); await at.put(TAG, 1, back);   // opened with its key: it is locked
  const wrong = new Uint8Array(good); assert.equal(await SEAL.open(wrong, SEAL.newKey(), 'a diary.txt'), null); await assert.rejects(at.put(TAG, 2, wrong));
  let sent = 0; const fetcher = async () => { sent++; return new Response(null, { status: 200 }); }, config = { url: 'https://x.example', token: 't', user: 'u', password: 'p', endpoint: 'https://x.example', bucket: 'b', region: 'r', accessKey: 'a', secretKey: 's', appKey: 'k', refreshToken: 'r', link: z.link, client: '1-a.apps.googleusercontent.com' };
  for (const kind of Object.keys(KINDS)) { const p = openReal(kind, config, { fetcher, picked: async () => { sent++; throw new Error('looked'); }, folder: async () => { sent++; throw new Error('looked'); } }); await assert.rejects(p.put(TAG, 0, words), (e) => e.code === 'not-sealed', kind); } assert.equal(sent, 0, 'nothing was asked of anyone');
});
test('a place is tried before it is kept: put, read back, taken away', async () => {
  const z = await azureHere(), c = await prepare({ kind: 'azure', link: z.link }); await checkPlace(openReal('azure', c)); assert.equal(z.files.size, 0);
  await assert.rejects(checkPlace(openReal('azure', { link: z.link.replace('sig=S', 'sig=T') })), /refused/);
  const at = openReal('azure', c), swapped = { ...at, get: async (...a) => { const b = await at.get(...a); b[20] ^= 1; return b; } }; await assert.rejects(checkPlace(swapped), /not what was put/);
});
test('every service on the list makes a place, over https, and its commands hold nothing that was typed but plain names', async () => {
  const sane = { region: 'eu-1', bucket: 'my-b', accessKey: 'AK', secretKey: 'SECRET!', account: 'abc', endpoint: 'https://s3.example.com', link: 'https://a.blob.core.windows.net/box?sp=racwdl&sig=x', url: 'https://nas.example/dav/', user: 'me', password: 'SECRET!' };
  for (const s of SERVICES.filter((x) => x.fields)) {
    const { kind, config } = s.place(sane); assert.equal(kind, s.kind, s.id); if (kind !== 'webdav') { const c = await prepare(config); assert.match(c.endpoint || c.link, /^https:/); } openReal(kind, config);
    if (!s.setup) continue; const said = s.setup(sane, 'https://foldbase.org'); assert.ok(said.includes('https://foldbase.org') && !said.includes('SECRET!'), s.id); s.setup({}, 'https://foldbase.org');
    assert.ok(!s.setup({ ...sane, bucket: "x'; rm -rf ~ #", region: '$(id)', user: '`id`' }, 'https://foldbase.org').match(/rm -rf|\$\(id\)|`id`/), s.id);
  }
  for (const s of SERVICES.filter((x) => x.fields && x.fields.some(([n]) => n === 'region') && x.id !== 's3')) assert.throws(() => s.place({ ...sane, region: 'evil.example/x?' }), /region/);
});
