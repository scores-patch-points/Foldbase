// podcast.mjs: places from several devices, what comes next, chapters, and an episode sealed on a device
import { test, after as finish } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as P from '../podcast.mjs';
import { readFeed, secretAddress, seconds, podcastShows } from '../feeds.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { APP_KINDS } from '../kinds.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const min = 60000, place = (t, from, at, more = {}) => ({ t, len: 3600, from: from * min, at: at * min, done: false, ...more });
const both = (...p) => { const a = P.placeOf(p); assert.deepEqual(P.placeOf([...p].reverse()), a, 'whatever order they come in'); return a; };

test('two devices never drag each other back, and going back on purpose holds', () => {
  assert.equal(P.placeOf([]), null);
  assert.equal(both(place(600, 0, 10), place(2400, 100, 130)).t, 2400, 'the later listening counts');
  assert.equal(both(place(2400, 0, 40), place(60, 100, 101)).t, 60, 'a later start from the beginning counts');
  assert.equal(both(place(2400, 5, 40), place(600, 0, 45)).t, 2400, 'played at the same time: the furthest, though the one behind spoke last');
  assert.equal(both(place(0, 0, 45, { done: true }), place(600, 0, 46)).done, true, 'heard to the end on one, left playing on the other');
  assert.equal(both(place(600, 0, 10), place(2400, 5, 40), place(30, 50, 51)).t, 30);
  assert.equal(P.after(500, 400), 501, 'a slow clock still comes after what it has seen'); assert.equal(P.after(500, 900), 900);
  assert.equal(P.startAt(place(120, 0, 1)), 120); assert.equal(P.startAt(place(3599, 0, 1)), 0); assert.equal(P.startAt(null), 0);
});

test('what is said holds no address, and what is heard is held to its shape', () => {
  const secret = 'https://pay.test/rss/show?auth=SECRETSECRET1', id = P.episodeId('f1|' + secret);
  const text = P.sayPlace(id, place(75.9, 0, 1)); assert.ok(!text.includes('SECRET') && !text.includes('http'));
  assert.deepEqual(P.heard(text), { k: 'p', id, t: 75, len: 3600, from: 0, at: min, done: false });
  for (const bad of ['', 'null', '[]', '{"k":"p","id":"<img>"}', '{"k":"p"}', '{"k":"q"}', '{"k":"x"}']) assert.equal(P.heard(bad), null, bad);
  assert.deepEqual(P.heard(`{"k":"p","id":"${id}","t":"9","len":-1,"from":99,"at":5}`), { k: 'p', id, t: 0, len: 0, from: 5, at: 5, done: false });
  const g = P.gather([text, P.sayNext({ q: [id], at: 5 }), P.sayNext({ q: [], at: 9 }), P.sayNext({ q: [id, id], at: 7 }), 'junk']);
  assert.deepEqual(g.next, { q: [], at: 9 }, 'the newest list'); assert.equal(g.places.get(id).length, 1);
});

test('up next: add once, take out, move past the ones that can be seen', () => {
  assert.deepEqual(P.added(['a'], 'b'), ['a', 'b']); assert.deepEqual(P.added(['a', 'b'], 'a'), ['a', 'b']); assert.deepEqual(P.without(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(P.moved(['a', 'b', 'c'], 'c', -1), ['a', 'c', 'b']); assert.deepEqual(P.moved(['a', 'b', 'c'], 'a', 1), ['b', 'a', 'c']);
  assert.deepEqual(P.moved(['a', 'b'], 'a', -1), ['a', 'b']); assert.deepEqual(P.moved(['a', 'b'], 'x', 1), ['a', 'b']);
  assert.deepEqual(P.moved(['a', '?', 'c'], 'c', -1, ['a', 'c']), ['c', 'a', '?'], 'one this device cannot name is not a step');
});

test('chapters from the feed or from a file, and times as words', () => {
  const x = '<rss xmlns:psc="p" xmlns:podcast="q"><channel><title>S</title><item><title>E</title><guid>1</guid><itunes:duration>1:02:03</itunes:duration><enclosure url="https://a.test/1.mp3" type="audio/mpeg"/><psc:chapters><psc:chapter start="00:00:00.000" title="Hello &amp; welcome"/><psc:chapter start="12:30" title="Middle"/><psc:chapter start="x" title="No time"/></psc:chapters><podcast:chapters url="/c.json" type="application/json+chapters"/></item><item><title>Words</title></item></channel></rss>';
  const [e] = readFeed(x, 'https://a.test/f').items.filter((i) => i.audio);
  assert.equal(e.secs, 3723); assert.equal(e.chapterFile, 'https://a.test/c.json'); assert.deepEqual(e.chapters, [{ t: 0, title: 'Hello & welcome' }, { t: 750, title: 'Middle' }]);
  assert.deepEqual(P.chaptersIn('{"chapters":[{"startTime":60,"title":"B"},{"startTime":0,"title":"A"},{"startTime":9,"title":"ad","toc":false},{"title":"none"},null]}'), [{ t: 0, title: 'A' }, { t: 60, title: 'B' }]);
  assert.deepEqual(P.chaptersIn('<html>'), []); assert.equal(P.chapterAt(e.chapters, 749), 0); assert.equal(P.chapterAt(e.chapters, 750), 1); assert.equal(P.chapterAt([], 5), -1);
  assert.equal(P.clock(3723), '1:02:03'); assert.equal(P.clock(65), '1:05'); assert.equal(P.spoken(3661), '1 hour 1 minute 1 second'); assert.equal(P.spoken(0), '0 seconds');
  assert.equal(seconds('90'), 90); assert.equal(seconds(''), null); assert.equal(seconds('1:2:3:4'), null);
});

test('an address that holds a secret is told by its shape, and never shown as a name', () => {
  for (const u of ['https://www.patreon.com/rss/show?auth=Ab3dEf6hIjK9', 'https://me:pw@a.test/f', 'https://pay.test/feed/4f9a8b7c6d5e4f3a2b1c']) assert.equal(secretAddress(u), true, u);
  for (const u of ['https://a.test/feed.xml', 'https://feeds.simplecast.com/54nAGcIl', 'https://a.test/feed?format=rss', 'https://a.test/2025-the-long-name-of-a-show', 'nonsense']) assert.equal(secretAddress(u), false, u);
  const u = 'https://pay.test/rss?auth=Ab3dEf6hIjK9', s = podcastShows([{ id: 'x', url: u, title: '' }], new Map([['x', { items: [{ id: '1', title: 'E', audio: 'https://a.test/1.mp3' }] }]]), new Set());
  assert.equal(s[0].title, 'pay.test'); assert.ok(!s[0].episodes[0].feed.includes('auth'));
});

test('an episode kept here is sealed: it opens whole, and not when a piece is changed, moved or cut off', async () => {
  const key = P.newKey(), id = P.episodeId('a'), bytes = new Uint8Array(1024 * 1024 * 2 + 77).map((_, i) => (i * 7) & 255);
  const stream = () => new Blob([bytes]).stream(); let came = 0;
  const kept = await P.sealSound(stream(), { key, id, on: (n) => { came = n; } }); assert.equal(came, bytes.length);
  const back = new Uint8Array(await (await P.openSound(kept, { key, id })).arrayBuffer()); assert.ok(Buffer.compare(Buffer.from(back), Buffer.from(bytes)) === 0);
  const raw = Buffer.from(await kept.arrayBuffer()); assert.equal(raw.indexOf(Buffer.from(bytes.subarray(0, 64))), -1, 'not in the clear');
  const step = 1024 * 1024 + 28;
  await assert.rejects(P.openSound(new Blob([raw.subarray(0, step * 2)]), { key, id }), 'cut off'); await assert.rejects(P.openSound(new Blob([raw.subarray(step, step * 2), raw.subarray(0, step), raw.subarray(step * 2)]), { key, id }), 'moved');
  await assert.rejects(P.openSound(kept, { key: P.newKey(), id })); await assert.rejects(P.openSound(kept, { key, id: P.episodeId('b') }));
  const one = new Uint8Array(1024 * 1024); assert.equal((await P.openSound(await P.sealSound(new Blob([one]).stream(), { key, id }), { key, id })).size, one.length, 'a sound of exactly one piece');
  await assert.rejects(P.sealSound(new Blob([]).stream(), { key, id }));
});

/* through the real engine and a real relay */
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), opened = [], relays = [];
finish(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const open = async (extra = {}) => { const s = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, kinds: APP_KINDS, autosync: false, syncMs: 3_600_000, ...extra }); opened.push(s); return s; };
const rounds = async (...ss) => { for (let i = 0; i < 3; i++) for (const s of ss) { await s.syncOnce(); await s.settle(); } };

test('a place reaches the person\u2019s own device sealed, and somebody else in the space holds only the seal; a secret feed likewise', async () => {
  const r = await startRelay(); relays.push(r); const routes = [`relay:${r.url}`], O = await open(), link = await O.share({ routes });
  const mine = await open({ join: link }), other = await open({ join: link }); await rounds(O, mine, other);
  assert.equal(await O.verifyMember(mine.devicePub, await mine.myCode()), true); O.markMine(mine.devicePub); await O.settle(); await rounds(O, mine, other);
  const id = P.episodeId('f|1'), url = 'https://pay.test/rss?auth=Ab3dEf6hIjK9', word = P.sayPlace(id, place(75, 0, 1));
  assert.throws(() => O.append('play=', { slot: 'one', n: 1, s: word }), (x) => x.code === 'SECRET_IN_THE_CLEAR');
  await O.appendSealed('play=', { slot: 'one', n: 1, s: word }); await O.appendSealed('play=', { slot: 'one', n: 2, s: P.sayPlace(id, place(90, 0, 2)) });
  await O.appendSealed('feed+', { id: 'f', own: JSON.stringify({ url, title: 'Paid' }) }); await O.settle(); await rounds(O, mine, other);
  const newest = (s) => s.viewAll().filter((e) => e.op === 'play=').at(-1).body.s;
  assert.equal(P.heard(newest(mine)).t, 90); assert.equal(JSON.parse(mine.viewAll().find((e) => e.op === 'feed+').body.own).url, url);
  const held = JSON.stringify(other.raw()) + JSON.stringify(other.viewAll());
  assert.ok(other.viewAll().some((e) => e.op === 'play=')); for (const s of [id, 'pay.test', 'Ab3dEf6hIjK9', 'Paid']) assert.ok(!held.includes(s), `somebody else holds ${s}`);
  // and the device that is the person's says where it got to; the first reads both
  await mine.appendSealed('play=', { slot: 'two', n: 1, s: P.sayPlace(id, place(200, 3, 5)) }); await mine.settle(); await rounds(mine, O);
  assert.equal(P.placeOf(P.gather(O.viewAll().filter((e) => e.op === 'play=').map((e) => e.body.s)).places.get(id)).t, 200);
});
