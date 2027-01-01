// A log entry too large for a relay (a big table import, a long paste) must not stop every later change from reaching it. The segment that
// carries it goes in pieces; one the relay takes whole still goes whole, so that devices not yet updated go on reading it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';
import { PASS_HEADER, passFor } from '../keys/def-ground/box.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(sp); return sp; };
const relay = async (opts = {}) => { const r = await startRelay(opts); relays.push(r); return r; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });

const text = (length, tag) => (tag + ' ').repeat(Math.ceil(length / (tag.length + 1))).slice(0, length);
const imported = (sp, id, length) => sp.append('rows+', { tb: 't1', rows: [{ id, v: { f1: text(length, id) } }] });
const later = (sp, id) => sp.append('ws+', { id, name: `written ${id}` });
const hasRows = (sp, id, length) => sp.view().some((e) => e.op === 'rows+' && e.body.rows[0].id === id && e.body.rows[0].v.f1 === text(length, id));
const has = (sp, id) => sp.view().some((e) => e.op === 'ws+' && e.body.id === id);
const rounds = async (...spaces) => { const seen = []; for (let i = 0; i < 3; i++) { seen.length = 0; for (const sp of spaces) seen.push(await sp.syncOnce()); } return seen; };
const pieces = (r) => [...r.store.keys()].filter((n) => n.startsWith('blob/'));
const ruled = (rule) => ({ relay: (uri, spaceKey) => { const c = N.httpCarrier(uri.slice('relay:'.length), { spaceKey }); return { list: () => c.list(), get: async (n) => { rule.get?.(n); return c.get(n); }, putNew: async (n, b) => { rule.put?.(n, b); return c.putNew(n, b); } }; } });
const pair = async (r, extra = {}) => { const A = await open(extra); const J = await open({ join: await A.share({ routes: [`relay:${r.url}`] }) }); return [A, J]; };

test('1. an entry larger than the relay takes arrives, and so does what was written after it', async () => {
  const r = await relay({ maxBytes: 600 * 1024 });
  const [A, J] = await pair(r);
  imported(A, 'big', 900 * 1024); later(A, 'after');
  const [a] = await rounds(A, J);
  assert.ok(hasRows(J, 'big', 900 * 1024), 'the large entry arrived'); assert.ok(has(J, 'after'), 'and the one after it');
  assert.equal(a.error, undefined); assert.equal(A.report().share.pending, 0); assert.equal(A.routeList()[0].ok, true);
  assert.ok(pieces(r).length > 1, 'it went in pieces');
  // the other way round: a linked device's large entry reaches the one that made the space
  imported(J, 'theirs', 700 * 1024); later(J, 'theirs-after');
  await rounds(J, A); assert.ok(hasRows(A, 'theirs', 700 * 1024) && has(A, 'theirs-after'));
});

// a relay that takes up to 5 MB, with a store behind it that fails above 2,000,000: a 500 to a headless node, a bare network failure to a browser
for (const [who, failure] of [['a headless node', () => Object.assign(new Error('relay put failed: 500'), { status: 500 })], ['a browser', () => new TypeError('Failed to fetch')]]) {
  test(`2. a relay that fails above 2,000,000 bytes without saying why (${who}) still gets large entries of any kind`, async () => {
    const r = await relay();
    const [A, J] = await pair(r, { adapters: ruled({ put: (n, b) => { if (b.length > 2_000_000) throw failure(); } }) });
    imported(A, 'table', 3 * 1024 * 1024);
    A.append('doc+', { id: 'd1', ws: 'w1', title: 'Long paste', kind: 'doc' }); A.append('blk+', { doc: 'd1', id: 'b1', t: 'p', x: text(2_500_000, 'paste') });
    later(A, 'after');
    const [a] = await rounds(A, J);
    assert.ok(hasRows(J, 'table', 3 * 1024 * 1024)); assert.equal(J.view().find((e) => e.op === 'blk+').body.x, text(2_500_000, 'paste')); assert.ok(has(J, 'after'));
    assert.equal(a.error, undefined);
    assert.ok([...r.store.values()].every((v) => v.length <= 2_000_000));
  });
}

test('3. a relay that takes only 64 KB gets ordinary batches of small entries too', async () => {
  const r = await relay({ maxBytes: 64 * 1024 });
  const [A, J] = await pair(r);
  for (let i = 0; i < 300; i++) imported(A, `row${i}`, 1500);
  await rounds(A, J);
  for (const i of [0, 150, 299]) assert.ok(hasRows(J, `row${i}`, 1500), `row ${i}`);
  assert.ok([...r.store.values()].every((v) => v.length <= 64 * 1024));
});

test('4. what the relay takes whole still goes whole, large or not', async () => {
  const r = await relay({ maxBytes: 8 * 1024 * 1024 });
  const [A, J] = await pair(r);
  imported(A, 'big', 3 * 1024 * 1024); later(A, 'after');
  await rounds(A, J);
  assert.ok(hasRows(J, 'big', 3 * 1024 * 1024) && has(J, 'after'));
  assert.deepEqual(pieces(r), [], 'no pieces, so an older device can read it');
});

test('5. a large entry cut off part way carries on from the pieces already there', async () => {
  const r = await relay({ maxBytes: 600 * 1024 }); const puts = []; let cut = false;
  // (only pieces this relay can take are counted: a larger size is offered and refused before a smaller one)
  const [A, J] = await pair(r, { adapters: ruled({ put: (n, b) => { if (!n.startsWith('blob/') || b.length > 600 * 1024) return; if (cut && puts.length === 1) { cut = false; throw new TypeError('fetch failed'); } puts.push(n); } }) });
  imported(A, 'big', 2 * 1024 * 1024); later(A, 'after'); cut = true;
  const first = await A.syncOnce(); assert.match(first.error, /could not send/); assert.equal(puts.length, 1);
  await rounds(A, J);
  assert.ok(hasRows(J, 'big', 2 * 1024 * 1024) && has(J, 'after'));
  assert.ok(puts.length > 3); assert.equal(new Set(puts).size, puts.length, 'no piece was sent twice');
});

test('6. after a device is removed, a later one still gets the large entry, sent again under the new key', async () => {
  const r = await relay({ maxBytes: 600 * 1024 });
  const [A, J] = await pair(r);
  imported(A, 'big', 900 * 1024); later(A, 'after'); await rounds(A, J);
  const before = pieces(r).length;
  await A.removeDevices([J.devicePub]);
  const K = await open({ join: await A.share({ routes: [`relay:${r.url}`] }) });
  await rounds(A, K);
  assert.ok(hasRows(K, 'big', 900 * 1024) && has(K, 'after'));
  assert.ok(pieces(r).length > before, 'new pieces: ones sealed under the old key are not reused');
});

test('7. the carrier itself: a taken name is still refused, and a missing piece reads as not there yet', async () => {
  const held = new Map(); const raw = { list: async () => [...held.keys()], get: async (n) => held.get(n) || null, putNew: async (n, b) => { if (b.length > 100_000) throw Object.assign(new Error('413'), { status: 413 }); if (held.has(n)) throw Object.assign(new Error('409'), { status: 409 }); held.set(n, b); } };
  const c = N.segmentCarrier(raw, await N.importKey(N.newSpaceKey()), 'tag');
  const small = new Uint8Array(500).fill(1), big = new Uint8Array(200_000).fill(2);
  await c.putNew('w/000001-1-aaaaaaaa.seg', small); await c.putNew('w/000002-1-bbbbbbbb.seg', big);
  assert.deepEqual(await c.get('w/000001-1-aaaaaaaa.seg'), small); assert.deepEqual(await c.get('w/000002-1-bbbbbbbb.seg'), big);
  await assert.rejects(c.putNew('w/000001-1-aaaaaaaa.seg', small), { status: 409 });
  await assert.rejects(c.putNew('w/000002-1-bbbbbbbb.seg', big), { status: 409 });
  const piece = [...held.keys()].find((n) => n.startsWith('blob/')), kept = held.get(piece); held.delete(piece);
  assert.equal(await c.get('w/000002-1-bbbbbbbb.seg'), null);
  held.set(piece, kept); assert.deepEqual(await c.get('w/000002-1-bbbbbbbb.seg'), big);
});

// A refusal can be lost: the other end answers and hangs up while the body is still being sent, and the sender sees only a broken line.
// `keyed`: only what carries the pass is cut off, so the same request sent again without it does get an answer (401).
const hangsUp = async (most, keyed = false) => {
  const r = await relay(), at = new URL(r.url);
  const door = http.createServer((req, res) => {
    if (Number(req.headers['content-length'] || 0) > most && (!keyed || req.headers[PASS_HEADER])) return req.socket.destroy();   // no answer at all
    const on = http.request({ host: at.hostname, port: at.port, path: req.url, method: req.method, headers: req.headers }, (a) => { res.writeHead(a.statusCode, a.headers); a.pipe(res); });
    req.pipe(on);
  });
  await new Promise((ok) => door.listen(0, '127.0.0.1', ok)); relays.push({ close: () => { door.closeAllConnections(); return new Promise((ok) => door.close(ok)); } });
  return { url: `http://127.0.0.1:${door.address().port}`, store: r.store };
};

for (const keyed of [false, true]) test(`8. a relay whose refusal never arrives still gets a large entry, in smaller pieces${keyed ? ' (asked again without the pass, it says 401)' : ''}`, async () => {
  const r = await hangsUp(600 * 1024, keyed);
  const [A, J] = await pair(r);
  imported(A, 'big', 2 * 1024 * 1024); later(A, 'after');
  const [a] = await rounds(A, J);
  assert.equal(a.error, undefined); assert.ok(hasRows(J, 'big', 2 * 1024 * 1024) && has(J, 'after'));
});

test('9. a put whose answer is lost is told as a broken line, never as a wrong key', async () => {
  const r = await hangsUp(600 * 1024, true), c = N.httpCarrier(r.url, { spaceKey: '11'.repeat(32) });
  await assert.rejects(c.putNew('blob/' + 'a'.repeat(64), new Uint8Array(700 * 1024)), (e) => e.name === 'TypeError' && e.status === undefined);
});

test('10. the relay reads a little past its limit, so the sender hears that it was too large; one that goes on and on is cut off', async () => {
  const r = await relay({ maxBytes: 64 * 1024 }), at = new URL(r.url), pass = await passFor('11'.repeat(32), r.url);
  // sent a part at a time with no length given, and never finished by itself: what is counted is what the relay took before it hung up
  const send = (total) => new Promise((ok) => {
    let status = null, sent = 0, over = false; const part = Buffer.alloc(16 * 1024);
    const q = http.request({ host: at.hostname, port: at.port, path: '/o/blob%2F' + 'b'.repeat(64), method: 'PUT', headers: { [PASS_HEADER]: pass } }, (a) => { status = a.statusCode; a.resume(); });
    const end = () => { if (!over) { over = true; ok({ status, sent }); } };
    q.on('error', end); q.on('close', end);
    const more = () => { if (over || q.destroyed) return; if (sent >= total) return q.end(); sent += part.length; q.write(part, () => setImmediate(more)); }; more();
  });
  const near = await send(512 * 1024); assert.equal(near.status, 413); assert.equal(near.sent, 512 * 1024, 'all of it was let in');
  const far = await send(64 * 1024 * 1024); assert.ok(far.sent < 16 * 1024 * 1024, `cut off after ${far.sent}`);
  assert.equal(r.store.size, 0);
});
