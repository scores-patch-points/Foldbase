// A public Nostr relay as a place for sealed changes (nostr-shelf.mjs). EXPLORATORY: one machine, loopback, a stand-in relay (nostr-standin.mjs), invented data. It says nothing about what a real relay keeps.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nostrShelf, refusal, MAX_OBJECT, MAX_FILE } from '../nostr-shelf.mjs';
import * as Nostr from '../nostr.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { vetRoute } from '../route-policy.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { startNostrRelay } from './nostr-standin.mjs';

const K = 'ab'.repeat(32), K2 = 'cd'.repeat(32), te = new TextEncoder(), text = (b) => b && new TextDecoder().decode(b);
const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const bye = []; after(async () => { for (const f of bye.reverse()) { try { await f(); } catch { /* closed */ } } });
const standin = async (o) => { const r = await startNostrRelay(o); bye.push(() => r.close()); return r; };
const shelf = (r, o = {}) => { const s = nostrShelf(r.url, { spaceKey: K, lookMs: 0, ...o }); bye.push(() => s.close()); return s; };
const open = async (extra = {}) => { const s = await openSpace({ name: 'shelf', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, holdEverything: true, shelf: { lookMs: 0 }, ...extra }); bye.push(() => s.close()); return s; };
const say = (s, name) => s.append('ws+', { id: name, name }), has = (s, name) => s.viewAll().some((e) => e.op === 'ws+' && e.body.id === name);
const pass = async (s, n = 3) => { for (let i = 0; i < n; i++) { await s.settle(); await s.syncOnce(); } };

test('what is put is listed and read by another holder of the key, and by nobody else', async () => {
  const r = await standin(), a = shelf(r), b = shelf(r), other = shelf(r, { spaceKey: K2 });
  await a.putNew('w/000001-1-aa.seg', te.encode('sealed one'));
  assert.deepEqual(await b.list(), ['w/000001-1-aa.seg']); assert.equal(text(await b.get('w/000001-1-aa.seg')), 'sealed one');
  assert.deepEqual(await other.list(), []); assert.equal(await other.get('w/000001-1-aa.seg'), null);
  const seen = JSON.stringify(r.stored()); assert.ok(!seen.includes('000001') && !seen.includes('sealed one'), 'neither the name nor the contents are shown');
  assert.notEqual(shelf({ url: 'wss://one.example' }).author, shelf({ url: 'wss://two.example' }).author, 'two relays cannot match one space by its key');
});
test('create-only: the same bytes again is nothing, other bytes are refused, too much is refused', async () => {
  const r = await standin(), a = shelf(r), b = shelf(r);
  await a.putNew('n', te.encode('1')); await b.putNew('n', te.encode('1')); assert.equal(r.stored().length, 1);
  await assert.rejects(b.putNew('n', te.encode('2')), (e) => e.status === 409);
  await assert.rejects(a.putNew('big', new Uint8Array(MAX_OBJECT + 1)), (e) => e.status === 413);
  const most = Nostr.makeEvent({ sk: Nostr.newKey(), kind: 1, content: 'x'.repeat(Math.ceil((MAX_OBJECT + 1100) / 3) * 4) }); assert.ok(JSON.stringify(most).length < 65536, 'the largest object fits a common relay limit');
  assert.equal(a.del, undefined, 'nothing may claim to delete from a public relay'); assert.equal(a.maxFile, MAX_FILE);
});
test('more than one page is read whole, many in one second included', async () => {
  const r = await standin(), a = shelf(r, { page: 7 });
  for (let i = 0; i < 40; i++) await a.putNew(`n${i}`, te.encode(String(i)));
  assert.equal((await shelf(r, { page: 7 }).list()).length, 40);
});
test('what a relay dropped is no longer listed at the next whole look, and a relay that is away is an error and not an empty list', async () => {
  const r = await standin(); let t = Date.now(); const a = shelf(r, { now: () => t });
  await a.putNew('kept', te.encode('1')); assert.deepEqual(await a.list(), ['kept']);
  r.clear(); t += 11 * 60_000; assert.deepEqual(await a.list(), []);
  r.away(); t += 11 * 60_000; await assert.rejects(a.list(), (e) => e.status === 503);
});
test('a piece near its end is left again by any device that looks, and one never renewed ends', async () => {
  let t = 1_900_000_000_000; const r = await standin({ now: () => Math.floor(t / 1000) }), a = shelf(r, { now: () => t }), b = shelf(r, { now: () => t }), DAY = 86_400_000;
  await a.putNew('n', te.encode('1')); t += 70 * DAY; assert.deepEqual(await b.list(), ['n']);
  t += 40 * DAY; assert.deepEqual(await shelf(r, { now: () => t }).list(), ['n'], 'day 110: it was renewed on day 70');
  t += 100 * DAY; assert.deepEqual(await shelf(r, { now: () => t }).list(), []);
});
test('a refusal is told as what it is, and a relay that asks for fewer messages is left alone for a while', async () => {
  const say = (w) => refusal(`the relay would not take it: ${w}`).status;
  assert.deepEqual([say('rate-limited: slow down'), say('blocked: no'), say('auth-required: sign in'), say('invalid: event too large: 70000'), say('error: disk')], [429, 403, 403, 413, 503]);
  let sent = 0, t = 1e12; const s = nostrShelf('wss://x.example', { spaceKey: K, now: () => t, connect: () => ({ query: async () => [], publish: async () => { sent++; throw new Error('the relay would not take it: rate-limited: slow'); }, close() {} }) });
  await assert.rejects(s.putNew('a', te.encode('1')), (e) => e.status === 429); await assert.rejects(s.putNew('b', te.encode('1')), (e) => e.status === 429); assert.equal(sent, 1);
  t += 61_000; await assert.rejects(s.putNew('b', te.encode('1'))); assert.equal(sent, 2);
});
test('a log entry may name one, but not one on this device\u2019s own network or without encryption', () => {
  assert.equal(vetRoute('nostrbox:wss://relay.example').ok, true);
  for (const u of ['nostrbox:ws://relay.example', 'nostrbox:wss://127.0.0.1', 'nostrbox:wss://10.0.0.4', 'nostrbox:wss://a:b@relay.example']) assert.equal(vetRoute(u).ok, false, u);
});
test('THE BLACKOUT: every relay of ours is gone, the devices are never on together, and changes and a new device still arrive', async () => {
  const ours = await startRelay({ port: 0 }), n1 = await standin(), n2 = await standin(); let A = await open();
  say(A, 'before'); const link = await A.share({ routes: [`relay:${ours.url}`, `nostrbox:${n1.url}`, `nostrbox:${n2.url}`] }); await pass(A);
  await ours.close();
  say(A, 'after'); await pass(A);
  const G = await open({ join: link }); await pass(G); assert.ok(has(G, 'before') && has(G, 'after'), 'a device that joins later, with only public relays up');
  await pass(A); await pass(G);   // the joining device is let in and says so
  n1.away(); say(G, 'from the other'); await pass(G); await pass(A); assert.ok(has(A, 'from the other'), 'one public relay away: the other carries it');
  const seen = JSON.stringify([...n1.stored(), ...n2.stored()]); assert.ok(!seen.includes('before') && !seen.includes('from the other'));
});
test('a long change is cut to fit, and a large file is not sent there', async () => {
  const n = await standin(), A = await open(), link = await A.share({ routes: [`nostrbox:${n.url}`] });
  A.append('ws+', { id: 'long', name: Array.from({ length: 9000 }, (_, i) => (i * 7919).toString(36)).join('-').slice(0, 60_000) }); await pass(A);
  const G = await open({ join: link }); await pass(G); assert.ok(has(G, 'long'));
  const before = n.stored().length, bytes = new Uint8Array(MAX_FILE + 5000).map((_, i) => i * 31);
  A.blobs.put(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join(''), bytes, 'application/octet-stream'); await pass(A);
  assert.ok(n.stored().length - before < 3, 'no pieces of the file went to the public relay');
});
test('after a device is removed, those who stay move on under a new name there, and the removed one reads nothing new', async () => {
  const n = await standin(), A = await open(), link = await A.share({ routes: [`nostrbox:${n.url}`] }); await pass(A);
  const G = await open({ join: link }), H = await open({ join: link }); for (let i = 0; i < 3; i++) for (const s of [A, G, H]) await pass(s, 1);
  await A.removeDevices([H.devicePub]); say(A, 'only for who stayed'); for (let i = 0; i < 4; i++) for (const s of [A, G, H]) { try { await pass(s, 1); } catch { /* the removed one */ } }
  assert.ok(has(G, 'only for who stayed')); assert.ok(!has(H, 'only for who stayed'));
  assert.equal(new Set(n.stored().map((e) => e.pubkey)).size >= 2, true, 'a new key, a new name');
});

// ---- the app's own shelves: on by default, so a share link must not be enough to read them
const wss = 'wss://relay.example', via = (r) => ({ shelf: { lookMs: 0, connect: () => Nostr.relay(r.url) } });
test('the secret of the app\u2019s own shelves is in the log and in no link: whoever has the link and the relay finds nothing', async () => {
  const pub = await standin(), home = await startRelay({ port: 0 }); bye.push(() => home.close());
  const A = await open(via(pub)), link = await A.share({ routes: [`relay:${home.url}`] }); await pass(A); assert.deepEqual(A.shelves(), { on: [], ever: false }); await A.setShelves([wss]); await A.setShelves([wss]); say(A, 'locked away'); await pass(A);
  const uri = A.shelves().on[0]; assert.equal(A.shelves().on.length, 1); assert.match(uri, /^nostrbox:wss:\/\/relay\.example#[0-9a-f]{64}$/); assert.ok(pub.stored().length > 0);
  const secret = uri.split('#')[1], later = await A.share({}); assert.ok(!later.includes('relay.example') && !later.includes(secret) && !Buffer.from(later.split('=').pop(), 'base64').includes(secret)); assert.ok(!JSON.stringify(pub.stored()).includes(secret));
  const G = await open({ ...via(pub), join: link }); await pass(G); await pass(A); assert.deepEqual(G.shelves().on, [uri], 'a device that was let in learns it');
  const authors = new Set(pub.stored().map((e) => e.pubkey)); assert.equal(authors.size, 1);
  for (const at of [wss, `${wss}#`, `${wss}#${'0'.repeat(64)}`]) assert.ok(!authors.has(nostrShelf(at, { spaceKey: K }).author));
  const key = A.keyRing && [...new Set(pub.stored().map((e) => e.pubkey))][0]; assert.ok(key);
  await home.close(); say(A, 'after the crash'); await pass(A).catch(() => {}); await pass(G).catch(() => {}); assert.ok(has(G, 'after the crash'), 'and with our relay gone the two go on through it');
  await A.setShelves([]); assert.ok(pub.stored().every((e) => e.content === ''), 'turned off: every piece was replaced by an empty one'); assert.deepEqual(A.shelves(), { on: [], ever: true });
});
test('wipe: what is emptied is not listed, not even by a relay that shows the old piece again, and the name can be used again', async () => {
  const r = await standin(), a = shelf(r), b = shelf(r); await a.putNew('one', te.encode('1')); await a.putNew('two', te.encode('2')); const old = r.stored();
  assert.equal(await a.wipe(), 2); assert.equal(await a.wipe(), 0); assert.deepEqual(await b.list(), []); assert.equal(await b.get('one'), null); assert.ok(r.stored().every((e) => e.content === ''));
  const lax = nostrShelf(r.url, { spaceKey: K, lookMs: 0, connect: () => ({ query: async (f) => (f.until === undefined ? [...old, ...r.stored()] : []), publish: async () => {}, close() {} }) }); assert.deepEqual(await lax.list(), []);
  await a.putNew('one', te.encode('again')); assert.equal(text(await shelf(r).get('one')), 'again');
});
test('after a device is removed, what the public relay held under the old key is emptied', async () => {
  const pub = await standin(), home = await startRelay({ port: 0 }); bye.push(() => home.close()); const A = await open(via(pub)); const link = await A.share({ routes: [`relay:${home.url}`] }); await A.setShelves([wss]); say(A, 'before'); await pass(A); const H = await open({ ...via(pub), join: link }); await pass(H); await pass(A);
  const before = new Set(pub.stored().map((e) => e.id)), was = pub.stored().find((e) => e.content).pubkey; assert.ok(before.size > 5); await A.removeDevices([H.devicePub]); await pass(A); await pass(A);
  const left = pub.stored().filter((e) => before.has(e.id)); assert.equal(left.length, 0, 'nothing that was there is there now; what is under the old name is the notice of the change'); assert.ok(pub.stored().some((e) => e.pubkey !== was && e.content), 'and the space is there under the new one');
});
test('a relay that sends without end is given up on, and one that sends what is not this space\u2019s is not believed', async () => {
  let n = 0; const flood = nostrShelf(wss, { spaceKey: K, lookMs: 0, connect: () => ({ query: async () => Array.from({ length: 100 }, () => ({ id: `e${n++}`, created_at: 1e9 - n, tags: [['d', String(n)]], content: 'x'.repeat(64 * 1024) })), publish: async () => {}, close() {} }) });
  await assert.rejects(flood.list(), /more on this relay than can be read/); assert.ok(n < 2000, `${n} taken`);
});
test('turned off at a relay that only takes a few at a time: it is asked again until everything is empty', async () => {
  const pub = await standin(), home = await startRelay({ port: 0 }); bye.push(() => home.close()); let left = Infinity;
  const A = await open({ shelf: { lookMs: 0, emptyMs: 0, connect: () => { const c = Nostr.relay(pub.url); return { ...c, publish: async (e) => { if (left-- <= 0) throw new Error('the relay would not take it: rate-limited: slow down'); return c.publish(e); } }; } } });
  await A.share({ routes: [`relay:${home.url}`] }); await A.setShelves([wss]); for (let i = 0; i < 6; i++) { say(A, `n${i}`); await pass(A, 1); } const full = () => pub.stored().filter((e) => e.content).length, had = full(); assert.ok(had > 6);
  left = 3; assert.deepEqual(await A.setShelves([]), [wss]); assert.ok(full() > 0); for (let i = 0; i < 12 && full(); i++) { left = 3; await pass(A, 1); await new Promise((r) => setTimeout(r, 60)); } assert.equal(full(), 0);
});
