// Passing bytes in a window (hyphae/pass.mjs), over the real relay and mailbox on loopback, with the relay's price in work on.
// What would show it wrong: the sender says "done" when the receiver does not hold every byte; a relay that loses, hides, repeats or forges things gets a transfer called done; a box that passes its free room;
// anything left at a mailbox that does not let us remove it; a confirmed piece sent twice; looking that never slows down or never ends.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { startRelay } from '../relay.mjs';
import { serve as startMailbox } from '../mailbox/mailbox.mjs';
import { DEFAULTS as PRICE } from '../relay-work.mjs';
import { httpCarrier, mailboxCarrier } from '../net.mjs';
import { claimFor, boxOf, passFor, PASS_HEADER } from '../keys/def-ground/box.mjs';
import { newBox } from '../keys/con-figure/pq-wrap.mjs';
import { usePure, generateKey } from '../vendor/pharos/identity-pure.mjs';
import * as P from '../hyphae/pass.mjs';
import { diskJournals } from '../hyphae/pass-disk.mjs';
usePure();

const KB = 1024, closers = []; after(async () => { for (const c of closers) await c(); });
const set = { look: 10, every: 60, slowest: 200, grace: 250, stall: 500, idle: 4000, linger: 1500 };
const device = () => { const k = generateKey(), b = newBox(); return { pub: k.pub, priv: k.priv, box: b.pub, secret: b.secret }; };
const A = device(), B = device(), key = crypto.randomBytes(32).toString('hex'), keeper = generateKey();
const relay = async (o = {}) => { const r = await startRelay({ work: { ...PRICE, boxBits: 4 }, ...o }); closers.push(() => r.close()); return r; };
const via = (url) => httpCarrier(url, { spaceKey: key, keeper: async () => claimFor(keeper.priv, keeper.pub, await boxOf(await passFor(key, url))) });
const route = (url, id = 'r', more = {}) => ({ id, carrier: { ...via(url), ...more }, every: 60 });
const offerOf = (bytes, more = {}) => P.makeOffer(bytes, { from: A.pub, to: B.pub, piece: 20 * KB, until: Date.now() + 60_000, ...more });
const held = (r) => [...r.boxes.values()].flatMap((m) => [...m.keys()]).length;
const give = (offer, bytes, routes, more = {}) => P.send({ offer, bytes, me: A, them: B, routes, set, ...more });
const get = (offer, routes, more = {}) => P.take({ offer, me: B, them: A, routes, set, ...more });
/** both ends at once; the receiver finishes as a caller should */
const both = async (offer, bytes, from, to, s = {}, t = {}) => { const got = get(offer, to, t).then(async (r) => { await r.finish?.(); return r; }); const sent = await give(offer, bytes, from, s); return [sent, await got]; };
const right = ([sent, got], bytes) => { assert.equal(sent.done, true, sent.why); assert.equal(got.done, true, got.why); assert.ok(Buffer.from(got.data).equals(bytes)); };

test('6 MB through a relay that charges: no work is asked once the box is started, the box never passes 1 MB, and nothing is left', async () => {
  const r = await relay({ work: { ...PRICE, boxBits: 4, warnFill: 0 } }), bytes = crypto.randomBytes(6 * 1024 * KB), offer = offerOf(bytes, { piece: P.PASS.piece });
  let most = 0, asked = 0; const real = globalThis.fetch;
  globalThis.fetch = async (...a) => { const x = await real(...a); most = Math.max(most, r.sweep && [...r.boxes.values()].reduce((n, m) => n + [...m.values()].reduce((k, b) => k + b.length, 0), 0)); if (x.status === 428) asked++; return x; };
  try { right(await both(offer, bytes, [route(r.url)], [route(r.url)]), bytes); } finally { globalThis.fetch = real; }
  assert.equal(asked, 1, 'only to start the box'); assert.ok(most <= 1024 * KB, `${most}`); assert.ok(most > 900 * KB, 'the window was used'); assert.equal(held(r), 0);
});

test('nothing, one byte, one piece exactly, one byte more', async () => {
  const r = await relay();
  for (const size of [0, 1, 20 * KB, 20 * KB + 1]) { const b = crypto.randomBytes(size); right(await both(offerOf(b), b, [route(r.url)], [route(r.url)]), b); }
  assert.equal(held(r), 0);
});

test('a relay restarted with a piece on it: gone is not arrived, and it is sent again', async () => {
  let r = await relay(); const { port } = new URL(r.url), url = r.url, bytes = crypto.randomBytes(70 * KB), offer = offerOf(bytes);
  const sending = give(offer, bytes, [route(url)]); while (held(r) < 3) await new Promise((s) => setTimeout(s, 5));
  await r.close(); r = await relay({ port: Number(port) });
  let over = false; sending.then(() => { over = true; }); await new Promise((s) => setTimeout(s, 500)); assert.equal(over, false, 'nobody has received anything');
  const got = await get(offer, [route(url)]); got.finish(); const sent = await sending;
  right([sent, got], bytes); assert.ok(sent.sent > 4, 'some were sent twice');
});

test('a relay that takes everything and shows nothing, or says 404: never called done; another route carries it', async () => {
  const bad = await relay(), good = await relay(), bytes = crypto.randomBytes(50 * KB);
  for (const lie of [{ list: async () => [] }, { list: async () => { throw Object.assign(new Error('no'), { status: 404 }); } }]) {
    const offer = offerOf(bytes), liar = () => route(bad.url, 'liar', lie), alone = await give(offer, bytes, [liar()], { set: { ...set, idle: 1500 } });
    assert.equal(alone.done, false); assert.ok(['no-route', 'quiet'].includes(alone.why), alone.why);
    const two = await both(offer, bytes, [liar(), route(good.url, 'good')], [liar(), route(good.url, 'good')]); right(two, bytes); assert.ok(two[0].by.good >= 3);
  }
});

test('a relay that shows pieces but keeps the acknowledgements back: not done there, done by the other route', async () => {
  const bad = await relay(), good = await relay(), bytes = crypto.randomBytes(30 * KB), offer = offerOf(bytes), mine = new Set();
  const c = via(bad.url), hides = { id: 'hides', every: 60, carrier: { ...c, putNew: async (n, b) => { mine.add(n); return c.putNew(n, b); }, list: async () => (await c.list()).filter((n) => mine.has(n)) } };
  right(await both(offer, bytes, [hides, route(good.url, 'good')], [route(bad.url), route(good.url, 'good')]), bytes);
});

test('an acknowledgement replayed, moved, forged, or from another device counts for nothing', async () => {
  const r = await relay(), c = via(r.url), bytes = crypto.randomBytes(60 * KB), offer = offerOf(bytes), C = device(), seen = new Map();
  const watch = { ...c, get: async (n) => { const b = await c.get(n); if (b) seen.set(n, b); return b; } };   // keeps every acknowledgement of a whole transfer
  right(await both(offer, bytes, [{ id: 'r', carrier: watch, every: 60 }], [route(r.url)]), bytes); assert.equal(seen.size, 3); const all = [...seen], [name, blob] = all[0];
  const fresh = offerOf(bytes); const at = name.slice(0, name.lastIndexOf('/'));
  assert.equal(await P.openFrom(blob, { me: A, them: B, name: `${at}/0000000000000000`, context: offer.id }), null, 'under another name');
  assert.equal(await P.openFrom(blob, { me: A, them: B, name, context: fresh.id }), null, 'in another transfer');
  assert.equal(await P.openFrom(blob, { me: A, them: C, name, context: offer.id }), null, 'said to be from another device');
  assert.ok(await P.openFrom(blob, { me: A, them: B, name, context: offer.id }), 'and it does open where it belongs');
  const forged = await P.sealTo(new TextEncoder().encode('{"i":0}'), { me: C, them: A, name, context: offer.id });
  assert.equal(await P.openFrom(forged, { me: A, them: B, name, context: offer.id }), null, 'signed by a stranger');
  // the same true acknowledgements, each shown in the place of the next: a sender with a fresh journal believes none
  const names = all.map(([n]) => `${n.slice(0, -1)}${n.endsWith('0') ? '1' : '0'}`), replay = { ...c, list: async () => [...await c.list(), ...names], get: async (n) => all[(names.indexOf(n) + 1) % 3][1] };
  const probed = { ...replay, get: async (n) => (names.includes(n) ? replay.get(n) : c.get(n)) }, s = await give(offer, bytes, [{ id: 'r', carrier: probed, every: 60 }], { set: { ...set, idle: 700 } });
  assert.equal(s.done, false);
  // the right device, the right names, but not the bytes that were sent
  const other = new Map(); for (const [n, i] of all.map(([n], i) => [n, i])) { const at = `${n.slice(0, -4)}ffff`; other.set(at, await P.sealTo(new TextEncoder().encode(JSON.stringify({ i, sha: '0'.repeat(64), all: offer.sha })), { me: B, them: A, name: at, context: offer.id })); }
  const w = await give(offer, bytes, [{ id: 'r', every: 60, carrier: { ...c, list: async () => [...await c.list(), ...other.keys()], get: async (n) => other.get(n) || c.get(n) } }], { set: { ...set, idle: 700 } });
  assert.equal(w.done, false);
});

test('junk under a real name is left alone, and the good copy still arrives', async () => {
  const r = await relay(), other = await relay(), bytes = crypto.randomBytes(50 * KB), offer = offerOf(bytes), c = via(r.url), junk = [];
  const planted = { ...c, list: async () => { const l = await c.list(); for (const n of l) if (!junk.includes(n) && junk.length < 3) { const j = `${n.slice(0, n.lastIndexOf('/'))}/${crypto.randomBytes(8).toString('hex')}`; junk.push(j); await c.putNew(j, crypto.randomBytes(500)).catch(() => {}); } return c.list(); } };
  right(await both(offer, bytes, [route(r.url), route(other.url, 'o')], [{ id: 'r', carrier: planted, every: 60 }, route(other.url, 'o')]), bytes); assert.ok(junk.length);
});

test('receiver stopped before the piece is safe: no acknowledgement. Stopped after removing it: said again next time', async () => {
  const r = await relay(), bytes = crypto.randomBytes(50 * KB), offer = offerOf(bytes), kept = new Map(), full = P.memoryJournal(kept);
  const sending = give(offer, bytes, [route(r.url)], { set: { ...set, idle: 30_000 } });
  await assert.rejects(get(offer, [route(r.url)], { journal: { ...full, put: async () => { throw new Error('disk full'); } } }), /disk full/); assert.ok(held(r) >= 1, 'the piece is still there');
  const c = via(r.url); await get(offer, [{ id: 'r', carrier: { ...c, putNew: async () => { throw new Error('stopped'); } }, every: 60 }], { journal: full, set: { ...set, idle: 4000 } });
  assert.ok(kept.size >= 1); 
  const got = await get(offer, [route(r.url)], { journal: full }); assert.ok(got.done); const done = got.finish(); right([await sending, got], bytes); await done;
});

test('one acknowledgement that says the whole is held is enough: the receiver may be gone before it could give another', async () => {
  const r = await relay(), bytes = crypto.randomBytes(50 * KB), offer = offerOf(bytes), journal = P.memoryJournal(), c = via(r.url); let said = 0;
  const answering = (may) => [{ id: 'r', every: 60, carrier: { ...c, putNew: async (n, b) => { if (!may()) throw new Error('stopped'); return c.putNew(n, b); } } }];
  const sending = give(offer, bytes, [route(r.url)], { set: { ...set, idle: 8000 } });
  assert.equal((await get(offer, answering(() => false), { journal, set: { ...set, idle: 4000 } })).done, true);   // every piece kept, not one answer out
  const got = await get(offer, answering(() => !said++), { journal }); assert.ok(got.done); await got.finish();
  right([await sending, got], bytes);
});

test('a reply cut off half way is a broken line, never a refusal: nothing is asked again without the pass, and a put that was answered counts', async () => {
  const asked = [], server = http.createServer((req, res) => { req.resume(); req.on('end', () => {
    asked.push(req.headers[PASS_HEADER] ? 'pass' : 'bare'); if (!req.headers[PASS_HEADER]) { res.writeHead(401); return res.end('{}'); }
    res.writeHead(req.method === 'PUT' ? 201 : 200, { 'content-length': 1000 }); res.write('x'.repeat(10)); setTimeout(() => res.destroy(), 30);
  }); });
  await new Promise((q) => server.listen(0, '127.0.0.1', q)); closers.push(() => { server.closeAllConnections(); server.close(); });
  const c = httpCarrier(`http://127.0.0.1:${server.address().port}`, { spaceKey: key });
  for (const ask of [() => c.get('a'), () => c.list()]) await assert.rejects(ask(), (e) => e.name === 'TypeError' && e.status === undefined);
  await c.putNew('a', new Uint8Array(3));
  assert.deepEqual(asked, ['pass', 'pass', 'pass']);
});

test('sender stopped and started again: what was confirmed is not sent twice', async () => {
  const r = await relay(), bytes = crypto.randomBytes(200 * KB), offer = offerOf(bytes), journal = P.memoryJournal(), c = via(r.url); let puts = 0;
  const receiving = get(offer, [route(r.url)], { set: { ...set, idle: 30_000 } }).then(async (g) => { await g.finish?.(); return g; });   // it waits through the sender's stop
  const small = { ...set, idle: 4000 };   // long enough for a slow machine to hear an acknowledgement
  const first = await give(offer, bytes, [{ id: 'r', every: 60, carrier: { ...c, putNew: async (n, b) => { if (b.length > 1000 && ++puts > 4) throw new Error('cut'); return c.putNew(n, b); } } }], { journal, set: small });
  assert.equal(first.done, false); const known = JSON.parse(new TextDecoder().decode(await journal.get('acked'))).length; assert.ok(known >= 1 && known < 10, `${known}`);
  const second = await give(offer, bytes, [route(r.url)], { journal, set: { ...set, grace: 5000 } }); right([second, await receiving], bytes); assert.ok(second.sent <= 10 - known, `${second.sent} of ${10 - known}`);
});

test('a journal on disk that was spoiled: the piece is asked for again, though it was acknowledged', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pass-')); closers.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const r = await relay(), bytes = crypto.randomBytes(50 * KB), offer = offerOf(bytes), journal = diskJournals(root).of(offer.id), sj = P.memoryJournal();
  const lost = { ...via(r.url) }; let n = 0;   // the sender hears two acknowledgements of three
  const first = give(offer, bytes, [{ id: 'r', every: 60, carrier: { ...lost, putNew: async (m, b) => { if (b.length > 5000 && ++n > 2) throw new Error('cut'); return lost.putNew(m, b); } } }], { journal: sj, set: { ...set, idle: 700 } });
  assert.equal((await get(offer, [route(r.url)], { journal, set: { ...set, idle: 900 } })).done, false); await first;
  const at = path.join(root, offer.id, 'piece-0'); assert.ok(fs.existsSync(at)); fs.writeFileSync(at, fs.readFileSync(at).subarray(0, 900));
  right(await both(offer, bytes, [route(r.url)], [route(r.url)], { journal: sj }, { journal }), bytes);
  assert.deepEqual(fs.readdirSync(path.join(root, offer.id)), ['taken']);
  assert.equal((await get(offer, [route(r.url)], { journal, set: { ...set, linger: 100 } })).why, 'taken', 'never taken twice');
  await diskJournals(root).sweep({ now: Date.now() + 9 * 86_400_000 }); assert.deepEqual(fs.readdirSync(root), []);
});

test('a mailbox that does not let a guest remove is never used, and nothing is left on it; one that does carries it', async () => {
  const start = async () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-')), m = await startMailbox({ datadir: dir, open: true, token: 'x'.repeat(30), work: { boxBits: 2, unitBits: 2 } }); closers.push(async () => { await m.close(); fs.rmSync(dir, { recursive: true, force: true }); }); return { url: `http://127.0.0.1:${m.port}`, left: () => fs.readdirSync(path.join(dir, 'objects'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length }; };
  const m = await start(), bytes = crypto.randomBytes(50 * KB), c = () => mailboxCarrier(m.url, '', { spaceKey: key });
  const today = () => { const { releases, release, ...rest } = c(); return { id: 'm', carrier: rest, every: 60 }; };   // the carrier as it is without the new calls: the live mailbox answers 401
  const silent = () => ({ id: 'm', carrier: { ...c(), releases: async () => false }, every: 60 });   // the new carrier, an old mailbox
  for (const old of [today, silent]) { const s = await give(offerOf(bytes), bytes, [old()]); assert.equal(s.why, 'no-route'); assert.equal(m.left(), 0); }
  const now = () => ({ id: 'm', carrier: c(), every: 60 }); right(await both(offerOf(bytes), bytes, [now()], [now()]), bytes); assert.equal(m.left(), 0);
});

test('a dead route does not hold the others up', async () => {
  const r = await relay(), dead = () => route('http://127.0.0.1:9', 'dead'), bytes = crypto.randomBytes(100 * KB), t = Date.now();
  right(await both(offerOf(bytes), bytes, [dead(), route(r.url)], [dead(), route(r.url)]), bytes); assert.ok(Date.now() - t < 4000);
});

test('a route that dies half way: the rest goes by another', async () => {
  const a = await relay(), b = await relay(), bytes = crypto.randomBytes(200 * KB); let n = 0;
  const c = via(a.url), dying = { id: 'a', every: 60, carrier: { ...c, putNew: async (m, x) => { if (x.length > 5000 && ++n > 3) throw new Error('down'); return c.putNew(m, x); }, list: async () => { if (n > 3) throw new Error('down'); return c.list(); } } };
  const two = await both(offerOf(bytes), bytes, [dying, route(b.url, 'b')], [route(a.url), route(b.url, 'b')]); right(two, bytes); assert.ok(two[0].by.b >= 5);
});

test('receiver asleep: looking slows down and stops; "quiet", never "not arrived"', async () => {
  const r = await relay(), bytes = crypto.randomBytes(30 * KB), c = via(r.url); let looks = 0;
  const s = await give(offerOf(bytes), bytes, [{ id: 'r', every: 400, carrier: { ...c, list: () => { looks++; return c.list(); } } }], { set: { ...set, idle: 2000 } });
  assert.equal(s.why, 'quiet'); assert.ok(looks < 16, `${looks} looks in 2 s; 200 at the quick pace`);
  const g = await get(offerOf(bytes), [route(r.url)], { set: { ...set, idle: 500 } }); assert.equal(g.why, 'quiet');
});

test('over 25 MB: refused where any but the person\'s own places would carry it', async () => {
  const bytes = new Uint8Array(26 * 1024 * KB), offer = offerOf(bytes, { piece: P.PASS.piece });
  assert.equal((await give(offer, bytes, [route('http://127.0.0.1:9')])).why, 'too-large'); assert.equal((await get(offer, [route('http://127.0.0.1:9')])).why, 'too-large');
  assert.notEqual((await give(offer, bytes, [{ ...route('http://127.0.0.1:9'), shared: false }], { set: { ...set, idle: 100 } })).why, 'too-large');
});

test('the daily allowance is over all transfers, and starts again the next day', async () => {
  const r = await relay(), bytes = crypto.randomBytes(40 * KB); let day = 0; const allowance = P.dailyAllowance({ most: 100 * KB, now: () => day * 86_400_000 });
  const go = () => { const o = offerOf(bytes); return Promise.all([give(o, bytes, [route(r.url)], { allowance }), get(o, [route(r.url)], { set: { ...set, idle: 600 } }).then(async (g) => { await g.finish?.(); return g; })]); };
  right(await go(), bytes); right(await go(), bytes); assert.equal((await go())[0].why, 'allowance'); day = 1; right(await go(), bytes);
});

test('an offer without an end, past it, or for other devices or bytes is not used', async () => {
  const b = crypto.randomBytes(10), o = offerOf(b), r = [route('http://127.0.0.1:9')];
  for (const [bad, why] of [[{ ...o, until: undefined }, 'it does not say when it ends'], [{ ...o, until: Date.now() - 1 }, 'expired'], [{ ...o, until: Date.now() + 30 * 86_400_000 }, 'it does not say when it ends'], [{ ...o, size: 1e15 }, 'not an offer'], [{ ...o, piece: 0 }, 'not an offer'], [null, 'not an offer']]) { assert.equal((await give(bad, b, r)).why, why); assert.equal((await get(bad, r)).why, why); }
  assert.equal((await give(o, crypto.randomBytes(10), r)).done, false); assert.equal((await P.take({ offer: o, me: A, them: B, routes: r, set })).done, false);
});

test('a relay is shown no id, no release secret and no lasting key of either device', async () => {
  const r = await relay(), bytes = crypto.randomBytes(30 * KB), offer = offerOf(bytes), c = via(r.url), seen = [];
  const watched = { id: 'r', every: 60, carrier: { ...c, putNew: async (n, b) => { seen.push(Buffer.from(n), Buffer.from(b)); return c.putNew(n, b); } } };
  right(await both(offer, bytes, [watched], [watched]), bytes);
  const all = Buffer.concat(seen);
  for (const [what, v] of [['id', offer.id], ['release', offer.release], ['sender', A.pub], ['receiver', B.pub], ['whole hash', offer.sha]]) for (const form of [Buffer.from(v), Buffer.from(v, 'hex'), Buffer.from(Buffer.from(v, 'hex').toString('base64'))]) assert.ok(!all.includes(form), what);
  assert.notEqual(offer.release, offer.id);
});

test('headers and then silence, or a trickle: the route is given up, and another carries it', async () => {
  const good = await relay(), bytes = crypto.randomBytes(40 * KB), timers = [];
  for (const trickle of [false, true]) {
    const srv = http.createServer((q, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.write('['); if (trickle) timers.push(setInterval(() => res.write(' '), 50)); });
    await new Promise((q) => srv.listen(0, '127.0.0.1', q)); const u = `http://127.0.0.1:${srv.address().port}`;
    const bad = () => ({ id: 'bad', every: 60, carrier: httpCarrier(u, { spaceKey: key, waitMs: 300 }) }), t = Date.now();
    await assert.rejects(bad().carrier.list()); assert.ok(Date.now() - t < 3000);
    right(await both(offerOf(bytes), bytes, [bad(), route(good.url, 'good')], [bad(), route(good.url, 'good')]), bytes); assert.ok(Date.now() - t < 8000);
    for (const i of timers.splice(0)) clearInterval(i); srv.closeAllConnections(); srv.close();
  }
});

test('not told of an allowance, transfers still share one: kept by the folder of the journals, else by the program', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'allow-')); closers.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const disk = diskJournals(root), one = disk.of('a'.repeat(64)).allowance;
  assert.equal(disk.of('b'.repeat(64)).allowance, one); assert.equal(diskJournals(root).of('c'.repeat(64)).allowance, one);
  assert.equal(await one.spend(P.PASS.day), true);
  const bytes = crypto.randomBytes(10 * KB), o = offerOf(bytes), r = await relay();
  assert.equal((await give(o, bytes, [route(r.url)], { journal: disk.of(o.id) })).why, 'allowance');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'allowance', 'allowance'))).used, P.PASS.day, 'it is on disk, so a restart does not forget it');
});

test('a body that never ends is given up; an honest slow one is not', async () => {
  const timers = [];
  const serve = async (f) => { const srv = http.createServer(f); await new Promise((q) => srv.listen(0, '127.0.0.1', q)); closers.push(() => { timers.forEach(clearInterval); srv.closeAllConnections(); srv.close(); }); return `http://127.0.0.1:${srv.address().port}`; };
  const endless = await serve((q, res) => { res.writeHead(200); timers.push(setInterval(() => res.write(Buffer.alloc(400, 32)), 100)); });   // 4 KB/s for ever
  const slow = await serve((q, res) => { res.writeHead(200); let n = 0; const i = setInterval(() => { res.write(Buffer.alloc(500, 7)); if (++n === 30) { clearInterval(i); res.end(); } }, 100); timers.push(i); });   // 15 KB at 5 KB/s, much longer than waitMs
  assert.equal((await httpCarrier(slow, { spaceKey: key, waitMs: 500 }).get('key/a')).length, 15_000);
  const t = Date.now(), o = offerOf(crypto.randomBytes(100), { until: Date.now() + 3000 });
  const [s, g] = await Promise.all([give(o, Buffer.alloc(0), []), get(o, [{ id: 'e', every: 60, carrier: httpCarrier(endless, { spaceKey: key, waitMs: 500 }) }], { set: { ...set, idle: 1000 } })]);
  assert.equal(s.done, false); assert.equal(g.done, false); assert.ok(Date.now() - t < 6000, `${Date.now() - t}`);
});

test('junk under the name of a piece already held draws no answer', async () => {
  const r = await relay(), bytes = crypto.randomBytes(100 * KB), offer = offerOf(bytes), c = via(r.url), journal = P.memoryJournal(), first = [];
  let puts = 0;
  const receiving = get(offer, [{ id: 'r', every: 60, carrier: { ...c, putNew: async (n, b) => { puts++; return c.putNew(n, b); }, list: async () => { const l = await c.list(); const at = first[0]; if (at) for (let k = 0; k < 3; k++) await c.putNew(`${at}/${crypto.randomBytes(8).toString('hex')}`, crypto.randomBytes(1)).catch(() => {}); return l; } } }], { journal, set: { ...set, idle: 1500 } });
  const sent = await give(offer, bytes, [{ id: 'r', every: 60, carrier: { ...c, putNew: async (n, b) => { first.push(n.slice(0, n.lastIndexOf('/'))); return c.putNew(n, b); } } }]);
  const got = await receiving; got.finish?.(); assert.equal(sent.done, true, sent.why); assert.equal(got.done, true); assert.ok(puts <= 8, `${puts} acknowledgements for 5 pieces`);
});

// last in this file: it spends the program's whole day
test('not told of an allowance and on no disk: every call spends from the program\'s one day, not from a fresh one', async () => {
  const r = await relay(), bytes = crypto.randomBytes(10 * KB);
  for (let part = P.PASS.day; part >= 1; part = Math.floor(part / 2)) while (await P.programAllowance.spend(part));   // all of it, whatever the tests above took
  assert.equal((await give(offerOf(bytes), bytes, [route(r.url)])).why, 'allowance');
});
