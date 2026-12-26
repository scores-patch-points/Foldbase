// Files through relays: one that a relay will not take must not hold up the others and the person is told which and why; large files go in
// pieces; and a file is stored only on the nodes chosen for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace, parseJoin, sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
const relay = async (opts = {}) => { const r = await startRelay(opts); relays.push(r); return r; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });

const bytesOf = (length, seed) => { const out = new Uint8Array(length); for (let i = 0; i < length; i++) out[i] = (i * 31 + (i >> 11) + seed) & 255; return out; };
const add = (sp, name, bytes) => { const hash = sha(bytes); sp.blobs.put(hash, bytes, 'application/octet-stream'); sp.append('file+', { ws: 'w1', hash, name, size: bytes.length, type: 'application/octet-stream', at: 'now' }); return hash; };
const same = (sp, hash) => sp.blobs.has(hash) && sha(sp.blobs.get(hash).bytes) === hash;
const fileObjects = (r) => [...r.store.entries()].filter(([n]) => n.startsWith('blob/'));
const rounds = async (...spaces) => { const seen = []; for (let i = 0; i < 3; i++) { seen.length = 0; for (const sp of spaces) seen.push(await sp.syncOnce()); } return seen; };
// a relay route with a rule in front of it: `put(name, bytes)` or `get(name)` throws to refuse
const ruled = (rule) => ({ relay: (uri, spaceKey) => { const c = N.httpCarrier(uri.slice('relay:'.length), { spaceKey }); return { list: () => c.list(), get: async (n) => { rule.get?.(n); return c.get(n); }, putNew: async (n, b) => { rule.put?.(n, b); return c.putNew(n, b); } }; } });
const refusal = (status) => Object.assign(new Error(`relay put failed: ${status}`), { status });

test('1. a relay that takes 5 MB: a 6 MB file and the 1 KB file after it both arrive, the large one in pieces', async () => {
  const r = await relay({ maxBytes: 5 * 1024 * 1024 });
  const A = await open(); const J = await open({ join: await A.share({ routes: [`relay:${r.url}`] }) });
  const big = add(A, 'big.bin', bytesOf(6 * 1024 * 1024, 1)), small = add(A, 'small.bin', bytesOf(1024, 2));
  const [a, j] = await rounds(A, J);
  assert.ok(same(J, big), 'the large file arrived'); assert.ok(same(J, small), 'the small file arrived');
  assert.equal(J.blobs.get(big).type, 'application/octet-stream');
  assert.equal(a.unsynced, undefined); assert.equal(j.unsynced, undefined); assert.equal(A.report().share.unsynced, 0);
  assert.ok(fileObjects(r).every(([, v]) => v.length < 2_000_000), 'no object is larger than a D1 row holds');
});

test('2. a relay that holds 2,000,000 bytes an object takes a large file, and a link to that file opens it', async () => {
  const r = await relay({ maxBytes: 2_000_000 });
  const A = await open(); await A.share({ routes: [`relay:${r.url}`] });
  const bytes = bytesOf(6 * 1024 * 1024, 3), hash = add(A, 'film.bin', bytes);
  const got = await N.fetchSharedFile(await A.shareFile(hash));
  assert.equal(sha(got.bytes), hash); assert.equal(got.name, 'film.bin'); assert.equal(got.type, 'application/octet-stream');
});

test('3. a file the relay will not take does not stop the others, and says which file and why', async () => {
  const r = await relay(); let tried = 0;
  const A = await open({ pieces: false, adapters: ruled({ put: (n, b) => { if (n.startsWith('blob/') && b.length > 4096) { tried++; throw refusal(413); } } }) });
  const J = await open({ join: await A.share({ routes: [`relay:${r.url}`] }) });
  const big = add(A, 'too-big.bin', bytesOf(6 * 1024 * 1024, 4)), small = add(A, 'small.bin', bytesOf(1024, 5));
  const [a] = await rounds(A, J);
  assert.ok(same(J, small), 'the other file arrived'); assert.ok(!J.blobs.has(big));
  assert.deepEqual(a.unsynced.map((p) => [p.name, p.to, p.where]), [['too-big.bin', 'send', new URL(r.url).host]]);
  assert.match(a.unsynced[0].why, /too large, or it is full/);
  assert.equal(a.error, undefined, 'the route itself is fine'); assert.equal(A.routeList()[0].ok, true);
  assert.equal(A.report().share.unsynced, 1); assert.deepEqual(A.fileProblems(), a.unsynced);
  const before = tried; await A.syncOnce(); assert.equal(tried, before, 'a file refused twice is not sent again every few seconds');
  await assert.rejects(A.shareFile(big), /could not be stored on .*: it says this is too large/); assert.ok(tried > before, 'asking to share it tries at once');
});

test('4. one refused small file does not stop a larger one behind it; one failed download does not stop the others', async () => {
  const r = await relay(); let badName = '', badGet = '';
  const A = await open({ adapters: ruled({ put: (n) => { if (n === badName) throw refusal(500); } }) });
  const link = await A.share({ routes: [`relay:${r.url}`] }), at = N.placeNames(N.nameSealer(parseJoin(link).key).placeKey(N.routeSalt(r.url)));   // the relay's own names for files
  const J = await open({ join: link, adapters: ruled({ get: (n) => { if (n === badGet) throw refusal(502); } }) });
  const refused = bytesOf(500, 6), unreadable = bytesOf(700, 7), fine = bytesOf(900, 8);
  badName = at.wire(await A.blobName(sha(refused))); badGet = at.wire(await A.blobName(sha(unreadable)));
  const h1 = add(A, 'refused.bin', refused), h2 = add(A, 'unreadable.bin', unreadable), h3 = add(A, 'fine.bin', fine);
  const [a, j] = await rounds(A, J);
  assert.ok(same(J, h3)); assert.ok(!J.blobs.has(h1) && !J.blobs.has(h2));
  assert.deepEqual(a.unsynced.map((p) => [p.name, p.why]), [['refused.bin', 'it answered with error 500']]);
  assert.deepEqual(j.unsynced.map((p) => [p.name, p.to, p.why]), [['unreadable.bin', 'get', 'it answered with error 502']]);
  // once it works it is fetched and no longer listed
  badGet = ''; assert.equal(await J.fetchFile(h2), true); assert.deepEqual(J.fileProblems(), []);
});

test('5. a relay that takes only smaller pieces is given smaller pieces', async () => {
  const r = await relay();
  const A = await open({ adapters: ruled({ put: (n, b) => { if (n.startsWith('blob/') && b.length > 300 * 1024) throw refusal(413); } }) });
  const J = await open({ join: await A.share({ routes: [`relay:${r.url}`] }) });
  const mid = add(A, 'mid.bin', bytesOf(800 * 1024, 9)), big = add(A, 'big.bin', bytesOf(2 * 1024 * 1024, 10));
  const [a] = await rounds(A, J);
  assert.ok(same(J, mid) && same(J, big)); assert.equal(a.unsynced, undefined);
});

test('6. a large file cut off part way carries on from the pieces already there', async () => {
  const r = await relay(); const puts = []; let cut = true;
  const A = await open({ pieces: false, adapters: ruled({ put: (n) => { if (!n.startsWith('blob/')) return; if (cut && puts.length === 2) { cut = false; throw new TypeError('fetch failed'); } puts.push(n); } }) });
  await A.share({ routes: [`relay:${r.url}`] });
  add(A, 'big.bin', bytesOf(4 * 1024 * 1024, 11));
  const first = await A.syncOnce(); assert.deepEqual(first.unsynced.map((p) => p.why), ['the connection to it failed']);
  const second = await A.syncOnce(); assert.equal(second.unsynced, undefined);
  assert.equal(new Set(puts).size, puts.length, 'no piece was sent twice'); assert.equal(puts.length, 6, 'five pieces and the list of them');
});

test('7. a file kept on this device only is never sent, and neither is the text read from it', async () => {
  const r = await relay();
  const A = await open(); const J = await open({ join: await A.share({ routes: [`relay:${r.url}`] }) });
  const bytes = bytesOf(3000, 12), text = new TextEncoder().encode('what the file says'), hash = sha(bytes), textHash = sha(text);
  A.keepAt(hash, [A.nodeId]); add(A, 'private.bin', bytes);
  const fe = A.view().find((e) => e.op === 'file+');
  A.append('read', { ws: 'w1', hash, of: fe.id, kind: 'text', textHash }); A.blobs.put(textHash, text, 'text/plain');
  const [a, j] = await rounds(A, J);
  assert.deepEqual(fileObjects(r), [], 'no file object reached the relay');
  assert.ok(!J.blobs.has(hash) && !J.blobs.has(textHash)); assert.equal(a.unsynced, undefined); assert.equal(j.unsynced, undefined);
  await assert.rejects(A.shareFile(hash), /not stored on any relay/);
  assert.ok(J.view().some((e) => e.op === 'file+' && e.body.hash === hash), 'the other device still knows the file exists');
});

test('8. a file goes only to the relays and devices chosen; a device left out can still ask for it', async () => {
  const one = await relay(), two = await relay();
  const A = await open(); const link = await A.share({ routes: [`relay:${one.url}`, `relay:${two.url}`] });
  const J = await open({ join: link }); const M = await open({ join: await A.mirrorLink() });
  await rounds(A, J, M);
  const nodes = A.nodes(), placeOne = nodes.find((n) => n.uri === `relay:${one.url}`), joined = nodes.find((n) => n.kind === 'device' && !n.mirror), mirror = nodes.find((n) => n.kind === 'device' && n.mirror);
  assert.equal(nodes.filter((n) => n.kind === 'place').length, 2); assert.equal(joined.id, J.nodeId); assert.equal(mirror.id, M.nodeId);
  assert.ok(J.nodes().some((n) => n.id === A.nodeId) && J.nodes().some((n) => n.id === M.nodeId) && !J.nodes().some((n) => n.id === J.nodeId), 'a linked device sees the others too');

  const bytes = bytesOf(2 * 1024 * 1024, 13), hash = sha(bytes);
  A.keepAt(hash, [A.nodeId, placeOne.id, joined.id]); add(A, 'chosen.bin', bytes);
  await rounds(A, J, M);
  assert.ok(fileObjects(one).length > 1, 'on the chosen relay, in pieces');
  assert.deepEqual(fileObjects(two), [], 'not on the other relay, though two devices now hold it and use both');
  assert.ok(same(J, hash), 'the chosen device has it'); assert.ok(!M.blobs.has(hash), 'the other does not fetch it');
  assert.equal(await M.fetchFile(hash), true); assert.ok(same(M, hash), 'until asked, even on a view-only mirror');
  await rounds(M); assert.deepEqual(fileObjects(two), []);

  // choosing everywhere again sends it everywhere
  A.keepAt(hash, null); await rounds(A);
  assert.ok(fileObjects(two).length > 1); assert.equal(A.keptAt(hash), null);
});
