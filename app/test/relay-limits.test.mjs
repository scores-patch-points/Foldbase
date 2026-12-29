// What a blind relay will hold (limits.mjs): one box cannot take everything, boxes cannot be started without end, idle boxes go, and a relay that is full does not stop the space from
// syncing through another route. The same questions go to relay.mjs and to the real Cloudflare Worker (its D1 database played by SQLite), because both must refuse the same things the same way.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import * as L from '../limits.mjs';
import * as BX from '../keys/def-ground/box.mjs';
import * as N from '../net.mjs';
import { startRelay } from '../relay.mjs';
import { openSpace } from '../engine.mjs';
import { paying, MOST_BITS } from '../relay-work.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import worker from '../../cloudflare/src/index.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const cells = JSON.parse(fs.readFileSync(path.join(root, 'app', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const closers = [], opened = [];
after(async () => { for (const s of opened) s.close(); for (const c of closers) await c(); });
const listen = (server) => new Promise((res) => server.listen(0, '127.0.0.1', () => res(`http://127.0.0.1:${server.address().port}`)));
const stop = (server) => () => new Promise((res) => { server.closeAllConnections(); server.close(res); });
const PASS = (c) => c.repeat(64), put = (url, pass, name, n, extra = {}) => fetch(`${url}/o/${encodeURIComponent(name)}`, { method: 'PUT', body: new Uint8Array(n).fill(7), headers: { [BX.PASS_HEADER]: pass, ...extra } });
const listed = async (url, pass) => (await fetch(`${url}/o`, { headers: { [BX.PASS_HEADER]: pass } })).json();
const seg = (i) => `w/${String(i).padStart(6, '0')}-1-aaaaaaaa.seg`;

// D1 over SQLite, with every migration the Worker ships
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
// each relay is made from the same variables (BOX_MB and the rest, limits.mjs) and can be aged: its clock moved on, or its boxes' last-touched times moved back
async function memory(vars = {}) {
  let t = Date.now(); const r = await startRelay({ limits: L.fromVars(vars), now: () => t }); closers.push(() => r.close());
  return { url: r.url, age: (ms) => { t += ms; }, relay: r };
}
async function cloudflare(vars = {}) {
  const DB = d1(), server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const headers = Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length', 'transfer-encoding'].includes(k));
    const a = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: req.method === 'PUT' ? Buffer.concat(chunks) : undefined }), { DB, ...vars });
    res.writeHead(a.status, Object.fromEntries(a.headers)); res.end(Buffer.from(await a.arrayBuffer()));
  });
  const url = await listen(server); closers.push(stop(server));
  return { url, age: (ms) => { DB.db.prepare('UPDATE box_use SET last = last - ?').run(ms); } };
}
const KINDS = { 'relay.mjs': memory, 'Cloudflare Worker': cloudflare };

test('limits.mjs: what is given wins, nonsense is ignored, 0 turns a limit off, and the variables are named plainly', () => {
  assert.equal(L.limits({ boxBytes: 5 }).boxBytes, 5);
  for (const bad of ['x', -1, NaN, null, undefined, '']) assert.equal(L.limits({ boxBytes: bad }).boxBytes, L.DEFAULTS.boxBytes, `${bad} does not switch a limit off or change it`);
  assert.equal(L.limits({ boxBytes: 0 }).boxBytes, 0);
  assert.deepEqual(L.limits(L.fromVars({})), L.DEFAULTS);
  const v = L.fromVars({ EODB_BOX_MB: '2', EODB_IDLE_DAYS: '3', EODB_MAX_BOXES: '7', EODB_RELAY_MB: '1.5', EODB_BOX_OBJECTS: '9', EODB_MAX_PAIRS: '4' }, 'EODB_');
  assert.deepEqual(L.limits(v), { boxBytes: 2 * L.MB, boxObjects: 9, boxes: 7, totalBytes: 1.5 * L.MB, pairs: 4, idleMs: 3 * L.DAY });
  assert.deepEqual(L.limits({ idleMs: 5 }, { ...L.DEFAULTS, idleMs: 9, totalBytes: 100 }), { ...L.DEFAULTS, idleMs: 5, totalBytes: 100 }, 'a relay\'s own defaults sit under what was given');
});

test('limits.mjs: a put is refused for the box, for the relay, or not at all; a limit of 0 asks nothing', () => {
  const lim = L.limits({ boxBytes: 100, boxObjects: 3, boxes: 2, totalBytes: 250 }), ok = { size: 10, use: { bytes: 0, objects: 0 }, isNew: true, boxes: 0, total: 0 };
  assert.equal(L.mayPut(lim, ok), null);
  assert.equal(L.mayPut(lim, { ...ok, use: { bytes: 95, objects: 1 }, isNew: false }).why, L.FULL_BOX);
  assert.equal(L.mayPut(lim, { ...ok, use: { bytes: 10, objects: 3 }, isNew: false }).why, L.FULL_BOX);
  assert.equal(L.mayPut(lim, { ...ok, boxes: 2 }).why, L.FULL_RELAY);
  assert.equal(L.mayPut(lim, { ...ok, boxes: 2, isNew: false }), null, 'the box count asks only of a new box');
  assert.equal(L.mayPut(lim, { ...ok, total: 245 }).why, L.FULL_RELAY);
  assert.ok([...[L.mayPut(lim, { ...ok, boxes: 2 }), L.mayPut(lim, { ...ok, total: 245 })]].every((no) => no.status === 507), '507, never 413: a client reads 413 as "send smaller pieces"');
  assert.equal(L.mayPut(L.limits({ boxBytes: 0, boxObjects: 0, boxes: 0, totalBytes: 0 }), { ...ok, size: 1e12, use: { bytes: 1e12, objects: 1e9 }, boxes: 1e9, total: 1e12 }), null);
  assert.equal(L.mayPair(L.limits({ pairs: 2 }), 1), null); assert.equal(L.mayPair(L.limits({ pairs: 2 }), 2).status, 507);
  assert.equal(L.expired(L.limits({ idleMs: 100 }), 0, 100), false); assert.equal(L.expired(L.limits({ idleMs: 100 }), 0, 101), true); assert.equal(L.expired(L.limits({ idleMs: 0 }), 0, 1e12), false);
});

for (const [kind, start] of Object.entries(KINDS)) {
  test(`${kind}: one box stops at its bytes, and what it holds stays; the same object again is never refused; another box is not affected`, async () => {
    const { url } = await start({ BOX_MB: String(500 / L.MB) }), A = PASS('a'), B = PASS('b');
    assert.equal((await put(url, A, seg(1), 200)).status, 201); assert.equal((await put(url, A, seg(2), 200)).status, 201);
    const no = await put(url, A, seg(3), 200);
    assert.equal(no.status, 507, '507, not 413'); assert.equal(await no.text(), L.FULL_BOX);
    assert.deepEqual(await listed(url, A), [seg(1), seg(2)], 'what it holds stays');
    assert.equal((await put(url, A, seg(1), 200)).status, 200, 'the same object again is no put');
    assert.equal((await put(url, A, seg(1), 150)).status, 409, 'different bytes under a name are still refused as ever');
    assert.equal((await put(url, B, seg(1), 200)).status, 201, 'another space has its own room');
  });
  test(`${kind}: one box stops at its number of objects`, async () => {
    const { url } = await start({ BOX_OBJECTS: '2' }), A = PASS('a');
    assert.equal((await put(url, A, seg(1), 5)).status, 201); assert.equal((await put(url, A, seg(2), 5)).status, 201);
    assert.equal((await put(url, A, seg(3), 5)).status, 507);
    assert.equal((await fetch(`${url}/o/${encodeURIComponent(seg(2))}`, { method: 'DELETE', headers: { [BX.PASS_HEADER]: A } })).status, 405, 'only keys are ever removed, so nothing else gives room back');
  });
  test(`${kind}: a content key removed (box.mjs) gives its room back`, async () => {
    const { url } = await start({ BOX_OBJECTS: '2' }), A = PASS('a'), key = `key/${'c'.repeat(64)}`;
    assert.equal((await put(url, A, seg(1), 5)).status, 201); assert.equal((await put(url, A, key, 5)).status, 201);
    assert.equal((await put(url, A, seg(2), 5)).status, 507, 'full');
    assert.equal((await fetch(`${url}/o/${encodeURIComponent(key)}`, { method: 'DELETE', headers: { [BX.PASS_HEADER]: A } })).status, 200);
    assert.equal((await put(url, A, seg(2), 5)).status, 201, 'the key\'s room is free again');
  });
  test(`${kind}: the relay stops taking new boxes at its number of boxes, and boxes that exist carry on`, async () => {
    const { url } = await start({ MAX_BOXES: '2' }), A = PASS('a'), B = PASS('b'), C = PASS('c');
    assert.equal((await put(url, A, seg(1), 5)).status, 201); assert.equal((await put(url, B, seg(1), 5)).status, 201);
    const no = await put(url, C, seg(1), 5); assert.equal(no.status, 507); assert.equal(await no.text(), L.FULL_RELAY);
    assert.equal((await put(url, A, seg(2), 5)).status, 201, 'a box that exists carries on');
    assert.deepEqual(await listed(url, C), [], 'the refused box was never made');
  });
  test(`${kind}: the relay stops at what it holds in all`, async () => {
    const { url } = await start({ RELAY_MB: String(500 / L.MB) }), A = PASS('a'), B = PASS('b');
    assert.equal((await put(url, A, seg(1), 300)).status, 201);
    const no = await put(url, B, seg(1), 300); assert.equal(no.status, 507); assert.equal(await no.text(), L.FULL_RELAY);
    assert.equal((await put(url, B, seg(1), 150)).status, 201, 'what fits still goes in');
  });
  test(`${kind}: only so many pairing drops wait at once; a full relay makes room instead of refusing`, async () => {
    const { url } = await start({ MAX_PAIRS: '2' });
    const drop = (id) => { const body = new Uint8Array(20), name = id.repeat(32); return paying((headers) => fetch(`${url}/pair/${name}`, { method: 'PUT', body, headers }), async () => ({ box: 'pair', name, size: body.length })); };
    assert.equal((await drop('1')).status, 201); assert.equal((await drop('2')).status, 201);
    assert.equal((await drop('3')).status, 201, 'never "full" to a sender that pays what is asked');
    assert.equal((await fetch(`${url}/pair/${'1'.repeat(32)}`)).status, 404, 'the oldest made room');
    assert.equal((await fetch(`${url}/pair/${'2'.repeat(32)}`)).status, 200);
    assert.equal((await fetch(`${url}/pair/${'3'.repeat(32)}`)).status, 200);
  });
  test(`${kind}: a box nothing is put into for the idle time goes, with its file links, and makes room; one that is still used stays`, async () => {
    const { url, age } = await start({ IDLE_DAYS: '1', MAX_BOXES: '3' }), A = PASS('a'), B = PASS('b'), C = PASS('c'), D = PASS('d'), file = `blob/${'e'.repeat(64)}`;
    assert.equal((await put(url, A, seg(1), 5)).status, 201); assert.equal((await put(url, A, file, 5)).status, 201);
    assert.equal((await fetch(`${url}/o/${encodeURIComponent(file)}`)).status, 200, 'a file link opens with no pass');
    assert.equal((await put(url, B, seg(1), 5)).status, 201); assert.equal((await put(url, C, seg(1), 5)).status, 201);
    assert.equal((await put(url, D, seg(1), 5)).status, 507, 'full of boxes');
    age(0.6 * L.DAY); assert.equal((await put(url, B, seg(2), 5)).status, 201, 'B is used again');
    age(0.6 * L.DAY);   // A and C untouched for 1.2 days, B for 0.6
    assert.equal((await put(url, D, seg(1), 5)).status, 201, 'idle boxes made room');
    assert.deepEqual(await listed(url, A), [], 'A went');
    assert.equal((await fetch(`${url}/o/${encodeURIComponent(file)}`)).status, 404, 'and its file link with it');
    assert.deepEqual(await listed(url, B), [seg(1), seg(2)], 'B stays');
  });
  test(`${kind}: with nothing set, an idle box is kept: nothing is let go that the operator did not ask for`, async () => {
    if (kind === 'relay.mjs') return;   // relay.mjs lets go of a box idle for 90 days, being memory only (relay.mjs): tested below
    const { url, age } = await start(), A = PASS('a');
    assert.equal((await put(url, A, seg(1), 5)).status, 201); age(1000 * L.DAY);
    assert.equal((await put(url, PASS('b'), seg(1), 5)).status, 201); assert.deepEqual(await listed(url, A), [seg(1)]);
  });
}

test('Cloudflare Worker: a box from before box_use is counted when next put into, and a refusal then holds', async () => {
  const DB = d1(), server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const a = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length', 'transfer-encoding'].includes(k)), body: req.method === 'PUT' ? Buffer.concat(chunks) : undefined }), { DB, BOX_MB: String(500 / L.MB) });
    res.writeHead(a.status, Object.fromEntries(a.headers)); res.end(Buffer.from(await a.arrayBuffer()));
  });
  const url = await listen(server); closers.push(stop(server)); const A = PASS('a'), box = await BX.boxOf(A);
  DB.db.prepare('INSERT INTO boxed (box, name, value) VALUES (?, ?, ?)').run(box, seg(1), new Uint8Array(400));   // put by the Worker before box_use existed
  assert.equal(DB.db.prepare('SELECT COUNT(*) AS n FROM box_use').get().n, 0);
  assert.equal((await put(url, A, seg(2), 200)).status, 507, '400 already there and 200 more is over 500');
  assert.equal((await put(url, A, seg(2), 50)).status, 201);
  assert.deepEqual({ ...DB.db.prepare('SELECT bytes, objects FROM box_use WHERE box = ?').get(box) }, { bytes: 450, objects: 2 }, 'counted once, then kept');
  await fetch(`${url}/o/${encodeURIComponent('key/' + 'f'.repeat(64))}`, { method: 'PUT', body: new Uint8Array(40), headers: { [BX.PASS_HEADER]: A } });
  assert.deepEqual({ ...DB.db.prepare('SELECT bytes, objects FROM box_use WHERE box = ?').get(box) }, { bytes: 490, objects: 3 });
  await fetch(`${url}/o/${encodeURIComponent('key/' + 'f'.repeat(64))}`, { method: 'DELETE', headers: { [BX.PASS_HEADER]: A } });
  assert.deepEqual({ ...DB.db.prepare('SELECT bytes, objects FROM box_use WHERE box = ?').get(box) }, { bytes: 450, objects: 2 }, 'a key removed gives its room back');
});

test('relay.mjs: unset, it lets go of a box nobody touched for 90 days and holds at most a quarter of the machine\'s memory', async () => {
  const { url, age, relay } = await memory(), A = PASS('a');
  assert.equal(relay.limits.idleMs, 90 * L.DAY); assert.ok(relay.limits.totalBytes > 0 && relay.limits.totalBytes <= (await import('node:os')).totalmem() / 4);
  assert.equal((await put(url, A, seg(1), 5)).status, 201);
  age(89 * L.DAY); relay.sweep(); assert.equal(relay.boxes.size, 1, 'not yet at 89 days');
  age(2 * L.DAY); relay.sweep(); assert.equal(relay.boxes.size, 0, 'gone after 91 (a call to a box, even a list, counts as a touch, so this does not ask in between)');
  assert.deepEqual(await listed(url, A), []);
});

test('the carrier says a relay is full, in the relay\'s words, and does not split the piece or ask again', async () => {
  const { url } = await memory({ BOX_MB: String(100 / L.MB) }), key = N.newSpaceKey(), c = N.httpCarrier(url, { spaceKey: key });
  await assert.rejects(c.putNew(seg(1), new Uint8Array(200)), (e) => e.status === 507 && e.message === L.FULL_BOX);
  await c.putNew(seg(2), new Uint8Array(50));
});

test('a space whose first relay is full still syncs through the second: no loop, the full one is just a route that fails', async () => {
  const full = await memory({ BOX_MB: String(100 / L.MB) }), fine = await memory();
  let puts = 0; full.relay.server.on('request', (req) => { if (req.method === 'PUT') puts++; });
  const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
  const open = async (o = {}) => { const s = await openSpace({ holdEverything: true, name: 'home', ...mk(), cells, autosync: false, ...o }); opened.push(s); return s; };
  const F = await open(); for (let i = 0; i < 6; i++) F.append('ws+', { id: `w${i}`, name: `workspace ${i} ${'x'.repeat(60)}` });
  const link = await F.share({ routes: [`relay:${full.url}`, `relay:${fine.url}`] });
  await F.settle(); await F.syncOnce(); await F.syncOnce();
  const G = await open({ join: link }); await G.settle(); await G.syncOnce();
  assert.equal(G.view().filter((e) => e.op === 'ws+').length, 6, 'a device joining sees everything, from the relay that has room');
  assert.ok(puts > 0 && puts < 30, `the full relay was tried ${puts} times: a handful, not a loop`);   // 13 measured before the Witness's head; 21 after: the head is one more name beside each piece for a full relay to refuse at each pass. The bound was 20; a loop would be many times this
  assert.ok([...full.relay.boxes.values()].every((m) => [...m.values()].reduce((n, b) => n + b.length, 0) <= 100), 'and it never held more than its limit');
});

test('no relay asks more work for a box than a device will pay: a price of 30 bits is asked at MOST_BITS (22)', async () => {
  const cf = await cloudflare({ WORK: '1', WORK_BOX_BITS: '30', WORK_PRESSURE_BITS: '0', WORK_WARN_FILL: '0' });
  const r = await put(cf.url, PASS('a'), seg(1), 1, { 'cf-connecting-ip': '192.0.2.9' });
  assert.equal(r.status, 428); assert.equal(JSON.parse(await r.text()).work.bits, MOST_BITS);
  const m = await startRelay({ work: { boxBits: 30, unitBits: 30, pressureBits: 0, freeBytes: 0, unitBytes: 1, warnFill: 0 } }); closers.push(() => m.close());
  const r2 = await put(m.url, PASS('b'), seg(1), 1);
  assert.equal(r2.status, 428); assert.equal(JSON.parse(await r2.text()).work.bits, MOST_BITS);
});

// the public relay exactly as wrangler.toml ships it
const shipped = () => Object.fromEntries([...fs.readFileSync(path.join(root, 'cloudflare', 'wrangler.toml'), 'utf8').split('[vars]')[1].matchAll(/^(\w+) = "([^"]*)"$/gm)].map((m) => [m[1], m[2]]));   // regex-ok: a settings file
test('the public relay as shipped: one address that starts boxes without end is priced out, a new space from elsewhere still comes in, and nothing is ever let go for being old', async () => {
  const vars = shipped(); assert.equal(vars.WORK, '1'); assert.equal(vars.IDLE_DAYS, undefined);
  const lim = L.limits(L.fromVars(vars)); assert.ok(lim.totalBytes > 0 && lim.totalBytes < 500 * L.MB && lim.boxBytes < lim.totalBytes / 2 && lim.idleMs === 0);
  const { url } = await cloudflare({ ...vars, WORK_BOX_BITS: '1', WORK_WARN_FILL: '0' }), from = (ip) => ({ 'cf-connecting-ip': ip });   // a low starting price, so that the test is quick
  const pass = (n) => n.toString(16).padStart(64, '0'), asked = async (n, ip) => { const r = await put(url, pass(n), seg(1), 1, from(ip)); return r.status === 428 ? JSON.parse(await r.text()).work.bits : r.status; };
  for (let i = 1; i <= 50; i++) assert.equal(await asked(i, '6.6.6.6'), 1, 'asked for work every time');
  for (let i = 1; i <= 60; i++) {
    const c = async (h) => put(url, pass(i), seg(1), 1, { ...from(`2001:db8:1:2::${i.toString(16)}`), ...h });   // one IPv6 line, a new address each time
    assert.equal((await paying(c, async () => ({ box: await BX.boxOf(pass(i)), name: seg(1), size: 1 }))).status, 201);
  }
  const bits = await asked(100, '2001:db8:1:2::ffff'); assert.equal(bits, 1 + 6, `sixty boxes on, ${bits} bits`);
  assert.equal(await asked(101, '9.9.9.9'), 1, 'someone else pays what they always did');
  assert.equal((await put(url, pass(1), seg(2), 1, from('2001:db8:1:2::1'))).status, 201, 'and a space that is here adds to its box for nothing');
});

for (const [kind, start] of Object.entries(KINDS)) test(`${kind}: whoever has only a view-only link cannot fill a space's box; the device that made it still saves`, async () => {
  const { url } = await start({ BOX_OBJECTS: '20' }), pass = PASS('e'), key = await (await import('../vendor/pharos/identity-pure.mjs')).provider.generate(), claim = BX.claimFor(key.priv, key.pub, await BX.boxOf(pass));
  const mine = { [BX.KEEPER_PUB_HEADER]: claim.pub, [BX.KEEPER_SIG_HEADER]: claim.sig };
  assert.equal((await put(url, pass, seg(0), 1, mine)).status, 201);
  let n = 1; while ((await put(url, pass, seg(n), 1)).status === 201) n++;
  assert.equal(n, 16); assert.equal((await put(url, pass, seg(100), 1, { ...mine, [BX.KEEPER_SIG_HEADER]: '0'.repeat(128) })).status, 507, 'a claim that does not check out is none');
  for (let i = 0; i < 4; i++) assert.equal((await put(url, pass, seg(100 + i), 1, mine)).status, 201);
  assert.equal((await put(url, pass, seg(104), 1, mine)).status, 507, 'the box ends for everyone at its limit');
  const free = PASS('f'); for (let i = 0; i < 20; i++) assert.equal((await put(url, free, seg(i), 1)).status, 201, 'a box with no keeper is as it was');
});

test('the public relay: a put does not add up every box there is, and what it keeps count of stays right', async () => {
  const DB = d1(), sums = [], prepare = DB.prepare, vars = { ...shipped(), WORK_BOX_BITS: '1', WORK_WARN_FILL: '0' };
  const seen = { ...DB, prepare: (sql) => { if (/^SELECT .*(SUM|COUNT)\(.*FROM box_use$/.test(sql)) sums.push(sql); return prepare(sql); } };   // regex-ok: SQL
  const ask = (method, pass, at, body, h = {}) => worker.fetch(new Request(`https://relay.test/o${at}`, { method, body, headers: { 'cf-connecting-ip': '192.0.2.1', [BX.PASS_HEADER]: pass, ...h } }), { DB: seen, ...vars });
  const save = (pass, name, n) => paying((h) => ask('PUT', pass, `/${encodeURIComponent(name)}`, new Uint8Array(n), h), async () => ({ box: await BX.boxOf(pass), name, size: n }));
  const right = () => { const real = DB.db.prepare('SELECT COALESCE(SUM(bytes), 0) AS bytes, COUNT(*) AS boxes FROM box_use').get(), kept = DB.db.prepare('SELECT bytes, boxes FROM box_total').get(); assert.deepEqual({ ...kept }, { ...real }); return real; };
  for (const p of ['1', '2', '3']) for (let i = 0; i < 4; i++) assert.equal((await save(PASS(p), i ? seg(i) : `key/${'a'.repeat(64)}`, 100 + i)).status, 201);
  assert.deepEqual({ ...right() }, { bytes: 1218, boxes: 3 }); assert.ok(sums.length <= 1, `added up ${sums.length} times`);
  await ask('DELETE', PASS('1'), `/key%2F${'a'.repeat(64)}`); right();
  await ask('DELETE', PASS('2'), '?files=keep'); right();
  await ask('DELETE', PASS('3'), ''); assert.equal(right().boxes, 2);
  await ask('DELETE', PASS('4'), ''); right(); assert.ok(sums.length <= 1);
});
