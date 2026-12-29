// What a put into a box nobody owns costs the sender (relay-work.mjs): one flooder cannot fill a relay for everyone, and an ordinary device does not notice. The same questions go to relay.mjs and to the
// real Cloudflare Worker (its D1 database played by SQLite); the ordinary device is the real engine with its real client, and the flooder does real work against a fixed budget of hashes.
// What would show it wrong: a flooder filling the pool, or storing anything without paying; an ordinary space asked for work to sync its changes, or turned away; a proof that buys a second put, another box,
// another size or another day; a relay with an owner key asking anybody for work. Every bound has a control: the same flooder against the same relay without the price.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import * as L from '../limits.mjs';
import * as W from '../relay-work.mjs';
import * as BX from '../keys/def-ground/box.mjs';
import * as N from '../net.mjs';
import { startRelay } from '../relay.mjs';
import { serve as startMailbox } from '../mailbox/mailbox.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import worker from '../../cloudflare/src/index.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const cells = JSON.parse(fs.readFileSync(path.join(root, 'app', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const closers = [], opened = [];
after(async () => { for (const s of opened) s.close(); for (const c of closers) await c(); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...extra }); opened.push(s); return s; };
const add = (s, name) => s.append('ws+', { id: name.split(' ').join('-'), name });
const names = (s) => s.view().filter((e) => e.op === 'ws+').map((e) => e.body.name);
const seg = (i) => `w/${String(i).padStart(6, '0')}-1-aaaaaaaa.seg`;
const KB = 1024, MB = 1024 * KB;
// a small relay and a small price, so that the whole story runs in seconds: a 3 MB pool, 256 KB free in each box
const POOL = 3 * MB;
const PRICE = { freeBytes: 256 * KB, boxBits: 13, unitBytes: 16 * KB, unitBits: 11, pressureBits: 10, reserve: 0.25, warnFill: 0 };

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
/** each kind of relay, with the price on or off, what it holds in all, and every put it answered */
const KINDS = {
  'relay.mjs': async (priced) => {
    const r = await startRelay({ limits: { totalBytes: POOL, boxBytes: POOL, idleMs: 0 }, ...(priced ? { work: PRICE } : {}) }); closers.push(() => r.close());
    return { url: r.url, server: r.server, held: () => [...r.boxes.values()].reduce((n, m) => n + [...m.values()].reduce((k, b) => k + b.length, 0), 0) };
  },
  'Cloudflare Worker': async (priced) => {
    const DB = d1(), vars = { RELAY_MB: String(POOL / MB), BOX_MB: String(POOL / MB), ...(priced ? { WORK: '1', WORK_WARN_FILL: '0', WORK_FREE_KB: String(PRICE.freeBytes / KB), WORK_BOX_BITS: String(PRICE.boxBits), WORK_UNIT_BITS: String(PRICE.unitBits), WORK_PRESSURE_BITS: String(PRICE.pressureBits) } : {}) };
    const server = http.createServer(async (req, res) => {
      const chunks = []; for await (const c of req) chunks.push(c);
      const headers = Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length', 'transfer-encoding'].includes(k));
      const a = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: req.method === 'PUT' ? Buffer.concat(chunks) : undefined }), { DB, ...vars });
      res.writeHead(a.status, Object.fromEntries(a.headers)); res.end(Buffer.from(await a.arrayBuffer()));
    });
    const url = await new Promise((res) => server.listen(0, '127.0.0.1', () => res(`http://127.0.0.1:${server.address().port}`)));
    closers.push(() => new Promise((res) => { server.closeAllConnections(); server.close(res); }));
    return { url, server, held: () => Number(DB.db.prepare('SELECT COALESCE(SUM(LENGTH(value)), 0) AS n FROM boxed').get().n) };
  },
};
/** every put a relay answers: with which pass, and with what status */
function watchPuts(relay) {
  const puts = [];
  relay.server.prependListener('request', (req, res) => { if (req.method === 'PUT') { const pass = req.headers[BX.PASS_HEADER]; res.on('finish', () => puts.push({ pass, status: res.statusCode })); } });
  return puts;
}

/**
 * someone who wants the relay full: new boxes, as large a put as it can, doing whatever work it is asked for until its budget of hashes is gone. It is a willing and well-written client: it starts another box
 * whenever that is cheaper than filling the one it has.
 */
async function flood(relay, budget) {
  let spent = 0, stored = 0, asked = 0, boxes = 0, refused = 0;
  const spend = (n) => { spent += n; return spent < budget; };
  for (let i = 0; i < 400 && spent < budget && refused < 3; i++) {
    const pass = [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
    const box = await BX.boxOf(pass), name = seg(i), size = 256 * KB, body = new Uint8Array(size).fill(i + 1);
    const send = (more) => fetch(`${relay.url}/o/${encodeURIComponent(name)}`, { method: 'PUT', body, headers: { [BX.PASS_HEADER]: pass, ...more } });
    let r = await send({});
    if (r.status === 428) {
      asked++;
      const ask = W.readAsk(await r.text()), header = await W.solve({ box, name, size, ...ask, most: 40, spend });
      if (!header) break;   // the budget is gone
      r = await send({ [W.WORK_HEADER]: header });
    }
    await r.arrayBuffer();
    if (r.status === 201) { stored += size; boxes++; refused = 0; } else if (r.status === 507) refused++;
    else assert.fail(`the flooder was answered ${r.status}`);
  }
  return { spent, stored, asked, boxes, refused };
}

for (const [kind, make] of Object.entries(KINDS)) {
  test(`${kind}: a flooder is bounded, and an ordinary device goes on syncing without being asked for anything`, async () => {
    const relay = await make(true), puts = watchPuts(relay);
    const A = await open(); add(A, 'before the flood');
    const link = await A.share({ routes: [`relay:${relay.url}`] }); await A.settle(); await A.syncOnce();
    const G = await open({ join: link });
    for (let i = 0; i < 3; i++) { await A.syncOnce(); await G.syncOnce(); }
    assert.ok(names(G).includes('before the flood'), 'control: two ordinary devices sync through a relay that has a price');
    const theirs = puts[0].pass;
    assert.ok(puts.filter((p) => p.pass === theirs && p.status === 428).length >= 1, 'control: starting the box cost them something, once');

    const f = await flood(relay, 400_000);
    assert.ok(f.asked > 0 && f.boxes > 0, 'control: the flooder did pay for boxes and did store');
    assert.ok(f.stored <= POOL * (1 - PRICE.reserve), `it took ${f.stored} of ${POOL} bytes for ${f.spent} hashes`);
    assert.ok(relay.held() < POOL * 0.9, 'and the pool is not full');

    puts.length = 0;
    add(A, 'after the flood'); await A.settle();
    const sent = await A.syncOnce();
    assert.ok(!sent.error, sent.error);
    for (let i = 0; i < 3; i++) { await G.syncOnce(); if (names(G).includes('after the flood')) break; }
    assert.ok(names(G).includes('after the flood'), 'the ordinary change arrived');
    const mine = puts.filter((p) => p.pass === theirs);
    assert.ok(mine.length > 0, 'control: it was put on this relay');
    assert.deepEqual(mine.filter((p) => p.status >= 400), [], 'and not one of its puts was refused or asked for work');
  });

  test(`${kind}, the control: the same flooder against the same relay without the price fills it, and the ordinary device is turned away`, async () => {
    const relay = await make(false), puts = watchPuts(relay);
    const A = await open(); add(A, 'before the flood');
    await A.share({ routes: [`relay:${relay.url}`] }); await A.settle(); await A.syncOnce();
    const theirs = puts[0].pass;
    const f = await flood(relay, 400_000);
    assert.equal(f.spent, 0, 'it paid nothing');
    assert.ok(relay.held() > POOL - 256 * KB, `it filled the pool (${relay.held()} of ${POOL})`);
    puts.length = 0;
    A.append('rows+', { tb: 't1', rows: [{ id: 'big', v: { f1: 'an ordinary paste '.repeat(16000) } }] }); await A.settle(); await A.syncOnce();
    assert.ok(puts.some((p) => p.pass === theirs && p.status === 507), 'the relay is full for them');
  });

  test(`${kind}: a proof buys the one put it was made for`, async () => {
    const relay = await make(true);
    const pass = 'a'.repeat(64), other = 'b'.repeat(64), size = 2000, body = new Uint8Array(size).fill(7);
    const send = (p, name, b, header) => fetch(`${relay.url}/o/${encodeURIComponent(name)}`, { method: 'PUT', body: b, headers: { [BX.PASS_HEADER]: p, ...(header ? { [W.WORK_HEADER]: header } : {}) } }).then(async (r) => ({ status: r.status, text: await r.text() }));
    const bare = await send(pass, seg(1), body);
    assert.equal(bare.status, 428, 'a new box with no proof');
    const ask = W.readAsk(bare.text); assert.ok(ask.bits >= PRICE.boxBits);
    const box = await BX.boxOf(pass), good = await W.solve({ box, name: seg(1), size, ...ask });
    assert.equal((await send(other, seg(1), body, good)).status, 428, 'not for another box');
    assert.equal((await send(pass, seg(2), body, good)).status, 428, 'not for another object');
    assert.equal((await send(pass, seg(1), new Uint8Array(size + 1), good)).status, 428, 'not for another size');
    assert.equal((await send(pass, seg(1), body, `${ask.hour}.`)).status, 428, 'not for nothing');
    const stale = await W.solve({ box, name: seg(1), size, bits: ask.bits, hour: ask.hour - 30 });
    assert.equal((await send(pass, seg(1), body, stale)).status, 428, 'not one made yesterday');
    assert.equal((await send(pass, seg(1), body, good)).status, 201, 'control: for the put it was made for');
    assert.equal((await send(pass, seg(1), body)).status, 200, 'the same object again is no put, and costs nothing');
    assert.equal((await send(pass, seg(2), body)).status, 201, 'and the next small put into the box is free');
  });
}

test('the price: free inside the allowance, more for a larger put, more as the pool fills, and the last of the pool is not sold', () => {
  const S = W.settings(PRICE), lim = L.limits({ totalBytes: POOL, boxes: 0 }), at = (o) => W.price(S, lim, { isNew: false, used: 0, total: 0, size: 1000, ...o });
  assert.equal(at({}), 0, 'a small put into a box that is here');
  assert.equal(at({ total: POOL }), 0, 'however full the pool is');
  assert.equal(at({ isNew: true }), PRICE.boxBits, 'a new box');
  assert.ok(at({ isNew: true, total: POOL / 2 }) > at({ isNew: true }), 'a new box in a half-full pool costs more');
  assert.ok(at({ isNew: true, total: POOL }) === PRICE.boxBits + PRICE.pressureBits);
  const past = at({ used: PRICE.freeBytes, size: 16 * KB });
  assert.equal(past, PRICE.unitBits, 'past the allowance');
  assert.equal(at({ used: PRICE.freeBytes, size: 128 * KB }), past + 3, 'one bit more each time the put doubles');
  assert.equal(at({ used: PRICE.freeBytes - 500, size: 1000 }), PRICE.unitBits, 'only the part past the allowance counts');
  assert.equal(W.room(S, lim, { size: 1, total: POOL * 0.75, paid: true }).status, 507);
  assert.equal(W.room(S, lim, { size: 1, total: POOL * 0.75, paid: false }), null, 'a free put may still have it');
  assert.equal(W.room(S, lim, { size: 1, total: POOL / 2, paid: true }), null);
  assert.deepEqual(W.settings({ boxBits: 'lots', unitBits: -3 }), W.DEFAULTS, 'nonsense changes nothing');
});

test('no relay ever asks more work than a device will compute (askFor caps at MOST_BITS)', () => {
  assert.equal(W.askFor(19), 19); assert.equal(W.askFor(W.MOST_BITS), W.MOST_BITS); assert.equal(W.askFor(99), W.MOST_BITS); assert.equal(W.askFor(-1), 0); assert.equal(W.askFor('x'), 0);
});

test('the dearest a new box can be is what a device will pay: the defaults and the shipped Worker agree with MOST_BITS', () => {
  assert.ok(W.DEFAULTS.boxBits + W.DEFAULTS.pressureBits <= W.MOST_BITS, `defaults ask ${W.DEFAULTS.boxBits} + ${W.DEFAULTS.pressureBits} bits, more than MOST_BITS ${W.MOST_BITS}`);
  const toml = fs.readFileSync(path.join(root, 'cloudflare', 'wrangler.toml'), 'utf8'), vars = Object.fromEntries([...toml.split('[vars]')[1].matchAll(/^(\w+) = "([^"]*)"$/gm)].map((m) => [m[1], m[2]]));
  const S = W.settings(W.fromVars(vars, ''));
  assert.ok(S.boxBits + S.pressureBits <= W.MOST_BITS, `the shipped Worker asks ${S.boxBits} + ${S.pressureBits} bits, more than MOST_BITS ${W.MOST_BITS}`);
});

test('a relay with an owner key asks nobody for work', async () => {
  const r = await startRelay({ ownerKey: 'mine', work: PRICE }); closers.push(() => r.close());
  const res = await fetch(`${r.url}/o/${encodeURIComponent(seg(1))}`, { method: 'PUT', body: new Uint8Array(10), headers: { [BX.PASS_HEADER]: 'c'.repeat(64), [BX.KEY_HEADER]: 'mine' } });
  assert.equal(res.status, 201);
});

test('a device will not compute without end: a price past what it will pay is a place that is full', async () => {
  const server = http.createServer((req, res) => { req.resume(); res.writeHead(428); res.end(W.ask(40, Date.now())); });
  const url = await new Promise((res) => server.listen(0, '127.0.0.1', () => res(`http://127.0.0.1:${server.address().port}`)));
  closers.push(() => new Promise((res) => { server.closeAllConnections(); server.close(res); }));
  const c = N.httpCarrier(url, { spaceKey: 'd'.repeat(64) }), t = Date.now();
  await assert.rejects(() => c.putNew(seg(1), new Uint8Array(10)), (e) => e.status === 507 && e.message.includes('more work than this device will do'));
  assert.ok(Date.now() - t < 5000, 'it said so at once');
});

test('a mailbox nobody owns: a put with no token is paid for, the holder of the token pays nothing, and the reserve is theirs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mailbox-work-'));
  const quota = 120 * KB;
  const m = await startMailbox({ datadir: dir, token: 'sesame', open: true, quota, work: { unitBits: 8, unitBytes: 16 * KB, pressureBits: 4, reserve: 0.5, warnFill: 0 } });
  closers.push(async () => { await m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${m.port}`, body = new Uint8Array(8 * KB).fill(3);
  assert.equal((await fetch(`${base}/v1/objects/unpaid`, { method: 'PUT', body })).status, 401, 'no token and no pass');
  assert.equal((await fetch(`${base}/v1/objects/unpaid`, { method: 'PUT', headers: { 'x-relay-pass': 'cd'.repeat(32) }, body })).status, 428, 'no token and no work');
  const anyone = N.mailboxCarrier(base, '', { spaceKey: 'ab'.repeat(32) });
  await anyone.putNew('paid', body);
  assert.deepEqual(await anyone.get('paid'), body, 'no token, and the work done');
  let took = 1, last = null;
  for (let i = 0; i < 40 && !last; i++) { try { await anyone.putNew(`more-${i}`, body); took++; } catch (e) { last = e; } }
  assert.ok(last && last.status === 413, 'it stops');
  assert.ok(took * 2 * body.length < quota * 0.75, `at about half the quota, not at all of it (${took} puts)`);
  await N.mailboxCarrier(base, 'sesame').putNew('owners', body);
  const health = await (await fetch(`${base}/health`, { headers: { authorization: 'Bearer sesame' } })).json();
  assert.ok(health.used > quota * 0.5, 'the holder of the token put into what was kept for them');
  const shut = await startMailbox({ datadir: path.join(dir, 'shut'), token: 'sesame' });
  closers.push(() => shut.close());
  assert.equal((await fetch(`http://127.0.0.1:${shut.port}/v1/objects/x`, { method: 'PUT', body })).status, 401, 'and a mailbox that was not opened takes nothing without its token, as before');
});

test('a browser does the work with its built-in hash, many at a time, and it pays the same', async () => {
  const W = await import('node:fs').then((fs) => fs.readFileSync(new URL('../relay-work.mjs', import.meta.url), 'utf8'));
  // the same module as a browser loads it: with no Node hash to reach for
  const src = W.replace("globalThis.process?.getBuiltinModule?.('node:crypto')", 'undefined').replaceAll(/from '\.\//g, `from '${new URL('..', import.meta.url).href}`);
  const M = await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`), put = { box: 'b'.repeat(64), name: 'key/offer', size: 500, hour: M.hourOf(Date.now()) };
  let spent = 0; const header = await M.solve({ ...put, bits: 12, spend: (n) => { spent += n; return true; } });
  assert.ok(M.paysFor(header, { ...put, bits: 12, now: Date.now() })); assert.ok(spent >= 1);
  assert.equal(await M.solve({ ...put, bits: 22, spend: () => false }), null, 'told to stop, it stops');
});
