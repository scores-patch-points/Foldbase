// The large-file lane (bulk-lane.mjs), in real spaces over a local relay, with stand-ins for the clouds: what goes where, what other devices see and fetch, breaks, copies, and what a person is told.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sha } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { LANES, MB } from '../limits.mjs';
import { bigOf, laneFor, bigIndex, connection } from '../bulk-lane.mjs';
import { isShared, isKind, ownStorage } from '../bulk-places.mjs';
import { account, madeFile, makeStores, spaceWith } from './bulk-standins.mjs';

const opened = [], relays = [];
const space = async (...a) => { const s = await spaceWith(...a); opened.push(s); return s; };
const relay = async (o = {}) => { const r = await startRelay(o); relays.push(r); return r; };
test.after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const small = { limits: { piece: 64 * 1024, ownKey: 200 * 1024 } };   // small pieces, so that a file has many
const same = (got, f, from = 0) => got.every((b, i) => b === f.at(from + i));
const rounds = async (...ss) => { for (let i = 0; i < 3; i++) for (const s of ss) await s.syncOnce(); };
const relayBytes = (r) => [...r.store.values()].reduce((n, b) => n + b.length, 0);

test('a file over the size, or past the room files have at the shared places, is a large one', () => {
  assert.equal(laneFor(LANES.sharedFile), 'small'); assert.equal(laneFor(LANES.sharedFile + 1), 'big');
  assert.equal(laneFor(1000, LANES.sharedSpace - 1000), 'small'); assert.equal(laneFor(1001, LANES.sharedSpace - 1000), 'big', 'a million small files are as large as one');
});

test('no shared place is a place for a large file, and the person\'s own storage is', () => {
  for (const uri of ['relay:https://a.example', 'http:https://a.example', 'mailbox:https://a.example#tok', 'nostr:wss://a.example', 'matrix:a.example', 'reticulum:x', 'lora:http://x', 'ap:x', 'atproto:x']) { assert.ok(isShared(uri), uri); assert.equal(ownStorage(uri, { dav: {} }), null, uri); assert.ok(!isKind(uri.split(':')[0])); }
  assert.equal(ownStorage('gdrive:1-a.apps.googleusercontent.com').kind, 'gdrive');
  assert.ok(!isShared('mailbox:http://127.0.0.1:9#t'), 'a bridge on this computer to the person\'s own cloud');
});

test('a large file: one piece in memory, the pieces only at the person\'s storage, seen at once by another device, read in ranges', async () => {
  const dropbox = account(), r = await relay();
  const A = await space({ dropbox }, {}, small), size = 40 * 64 * 1024 + 123, f = madeFile('film.mp4', size, 3, 'video/mp4');
  const J = await space({ dropbox }, { join: await A.share({ routes: [`relay:${r.url}`] }) }, small);
  const id = await A.big.addPlace({ kind: 'dropbox', config: { account: 'dropbox' } });
  let go; const gate = new Promise((ok) => { go = ok; }); dropbox.rule.put = (t, i) => (i === 10 ? gate : null);   // held at a quarter until the other device has looked
  const { hash, finished } = await A.big.add(f, { ws: 'w', to: id });
  await rounds(A, J);
  assert.equal(J.big.info(hash).name, 'film.mp4', 'the other device sees it while it is still being stored'); assert.match(J.big.standing(hash).line, /Not stored yet/);
  assert.match(A.big.standing(hash).line, /Not stored yet\. \d+% copied to Dropbox\. Keep the original/);
  go(); await finished; const before = relayBytes(r); await rounds(A, J);
  assert.equal(f.most, 64 * 1024, 'never more than a piece of it (or its two ends) was read at once'); assert.equal(dropbox.held.size, 41); assert.ok(!A.blobs.has(hash));
  assert.ok(![...r.store.keys()].some((n) => n.startsWith('blob/')), 'nothing of the file is at the relay'); assert.ok(Math.max(before, relayBytes(r)) < size / 20, `only the index: ${relayBytes(r)} bytes for a file of ${size}`);
  assert.deepEqual(J.fileProblems(), []); assert.deepEqual(A.fileProblems(), []);
  // the other device: told where it lives, then signs in to the same account, which is known for the same place
  await assert.rejects(J.openRemoteFile(hash), /It lives in Dropbox\. Sign in there on this device/);
  assert.equal(await J.big.addPlace({ kind: 'dropbox', config: { account: 'dropbox' } }), id);
  dropbox.gets = 0; const o = await J.openRemoteFile(hash), at = 20 * 64 * 1024 - 50, part = await o.read(at, at + 100);
  assert.equal(o.size, size); assert.equal(o.type, 'video/mp4'); assert.ok(o.live()); assert.ok(same(part, f, at)); assert.equal(part.length, 100); assert.equal(dropbox.gets, 2, 'the two pieces it crosses, and no more');
  assert.ok(same(await o.read(size - 10, size + 10), f, size - 10)); assert.ok(!J.blobs.has(hash), 'opening it did not fill this device');
  // the account sees neither the words nor the name
  assert.ok([...dropbox.held.keys()].every((k) => /^[0-9a-f]{32}\/\d+$/.test(k))); assert.ok(![...dropbox.held.values()].some((b) => Buffer.from(b).includes(Buffer.from([f.at(0), f.at(1), f.at(2), f.at(3), f.at(4), f.at(5), f.at(6), f.at(7), f.at(8), f.at(9)]))));
  assert.ok(!JSON.stringify(A.viewAll()).includes('"account"'), 'a sign-in is never in the log');
});

test('files are counted together: past the room at the shared places a small one is asked about too, and what is there already does not go on', async () => {
  const r = await relay(); const A = await space({}); await A.share({ routes: [`relay:${r.url}`] });
  const bytes = new Uint8Array(LANES.sharedFile + 1), h = sha(bytes); A.blobs.put(h, bytes, ''); A.append('file+', { ws: 'w', hash: h, name: 'old.bin', size: bytes.length, type: '', at: 'x' });
  await A.syncOnce(); assert.match(A.fileProblems()[0].why, /too big for the shared network: choose where it should live/); assert.ok(relayBytes(r) < bytes.length / 20, `nothing of it was sent: ${relayBytes(r)} bytes went, for a file of ${bytes.length}`);   // what goes is the log, which grows with the kinds an app declares, and the file's recipe of pieces
  for (let i = 0; i < 10; i++) A.append('file+', { ws: 'w', hash: sha(new Uint8Array([i])), name: `p${i}`, size: LANES.sharedFile, type: '', at: 'x' });
  assert.equal(A.big.laneFor(1000), 'big');
});

test('one copy is said to be one copy, never backed up; a second is one act, and two of one company are one', async () => {
  const dropbox = account(), drive = account(), A = await space({ dropbox, drive }, {}, small), f = madeFile('tape.wav', 5 * 64 * 1024);
  const d = await A.big.addPlace({ kind: 'dropbox', config: { account: 'dropbox' } }), g = await A.big.addPlace({ kind: 'gdrive', config: { account: 'drive' } });
  const { hash, finished } = await A.big.add(f, { ws: 'w', to: d }); await finished;
  assert.deepEqual(A.big.standing(hash), { state: 'one', copies: 1, line: 'One copy, in one place: Dropbox. If that is lost, so is the file.', action: 'second-copy' });
  await assert.rejects(A.big.leave(hash, d), /only copy/);
  const reads = f.reads; await (await A.big.copy(hash, g)).finished; assert.equal(f.reads, reads, 'the copy was made from the first, not the original');
  assert.deepEqual(A.big.standing(hash), { state: 'more', copies: 2, line: '2 copies: Dropbox and Google Drive.' });
  assert.ok(![...drive.held.keys()].some((k) => dropbox.held.has(k)), 'the two places cannot be matched by a name');
  dropbox.held.clear(); assert.ok(same(await (await A.big.open(hash)).read(1000, 2000), f, 1000), 'read from the second when the first has lost it');
  await A.big.leave(hash, d); assert.equal(A.big.standing(hash).copies, 1);
  const g2 = await A.big.addPlace({ kind: 'gdrive', config: { account: 'dropbox' } }); await (await A.big.copy(hash, g2)).finished; assert.match(A.big.standing(hash).line, /^One copy, at one company/);
  for (const w of ['storing', 'one', 'more']) assert.ok(!/backed up|backup/i.test(JSON.stringify(A.big.standing(hash))), w);
});

test('a break: what was sent is not sent again when the app is opened again and the file chosen again', async () => {
  const dropbox = account(), stores = makeStores(), f = madeFile('a.iso', 60 * 64 * 1024, 9); let A = await space({ dropbox }, stores, small);
  const d = await A.big.addPlace({ kind: 'dropbox', config: { account: 'dropbox' } });
  dropbox.rule.put = (t, i) => { if (i === 30) throw Object.assign(new Error('gone'), { status: undefined }); };
  const { hash } = await A.big.add(f, { ws: 'w', to: d });
  for (let i = 0; i < 200 && !A.big.jobs()[0].why; i++) await new Promise((r) => setTimeout(r, 10));
  assert.match(A.big.jobs()[0].why, /Dropbox is not answering\. It will carry on by itself/); await A.settle(); A.close();
  dropbox.rule = {}; const sent = dropbox.puts; A = await space({ dropbox }, stores, small); await A.big.ready; await new Promise((r) => setTimeout(r, 20));
  assert.match(A.big.standing(hash).line, /Not stored yet\. \d+% copied to Dropbox\. Choose the file again to carry on/);
  const again = await A.big.add(madeFile('a.iso', 60 * 64 * 1024, 9), { ws: 'w', to: d }); assert.equal(again.hash, hash); assert.ok(again.resumed >= 24, `carried on from ${again.resumed}`); await again.finished;
  assert.ok(dropbox.puts - sent <= 60 - 24, `${dropbox.puts - sent} sent after the break`); assert.ok(same(await (await A.big.open(hash)).read(25 * 65536, 40 * 65536), f, 25 * 65536));
  assert.equal((await A.big.add(madeFile('a.iso', 60 * 64 * 1024, 9), { ws: 'w', to: d })).same, true, 'the same file again is not kept twice');
  assert.equal(A.big.files().length, 1);
});

test('not stored until the place has it: a piece it lost is sent again, and one it gives back wrong is not taken for the file', async () => {
  const dropbox = account(), A = await space({ dropbox }, {}, small), f = madeFile('b', 20 * 65536), d = await A.big.addPlace({ kind: 'dropbox', config: { account: 'dropbox' } });
  dropbox.rule.put = (t, i) => { if (i === 19 && !dropbox.lost) { dropbox.lost = true; dropbox.held.delete(`${t}/7`); } };
  const { hash, finished } = await A.big.add(f, { ws: 'w', to: d }); await finished; assert.equal(dropbox.held.size, 20);
  for (const [k, b] of dropbox.held) if (k.endsWith('/5')) b[40] ^= 1;
  await assert.rejects((await A.big.open(hash)).read(5 * 65536, 5 * 65536 + 5), /not answering/);
});

test('small changes go first: a long piece is stopped for one, once, and nothing goes while the small lane is busy or the connection is paid for by use', async () => {
  const dropbox = account(), tries = []; dropbox.slow = 400; dropbox.rule.put = (t, i) => { tries[i] = (tries[i] || 0) + 1; }; let busy = false, net = {}, waits = 0;
  const A = await space({ dropbox }, {}, { limits: { ...small.limits, worthStopping: 100, quietWait: 5000 }, quiet: () => !busy, net: () => net, sleep: async () => { waits++; await new Promise((r) => setTimeout(r, 1)); } });
  const d = await A.big.addPlace({ kind: 'dropbox', config: { account: 'dropbox' } }); const { hash, finished } = await A.big.add(madeFile('c', 4 * 65536), { ws: 'w', to: d });
  while (dropbox.held.size < 1) await new Promise((r) => setTimeout(r, 10));
  while (dropbox.puts < 2) await new Promise((r) => setTimeout(r, 1));
  busy = true; A.append('ws+', { id: 'x', name: 'n' }); await new Promise((r) => setTimeout(r, 60));
  assert.equal(dropbox.puts, 2); assert.equal(dropbox.held.size, 1, 'the piece under way gave way'); busy = false;
  while (dropbox.held.size < 2) { A.append('ws+', { id: `y${dropbox.puts}${Math.random()}`, name: 'n' }); await new Promise((r) => setTimeout(r, 20)); }
  assert.equal(tries[1], 2, 'and the second time it went to the end, though the person kept typing'); assert.ok(waits > 0);
  net = { metered: true }; while (!A.big.jobs()[0]?.metered) await new Promise((r) => setTimeout(r, 10));
  const n = dropbox.puts; await new Promise((r) => setTimeout(r, 50)); assert.equal(dropbox.puts, n); assert.match(A.big.standing(hash).line, /Waiting for Wi-Fi/);
  dropbox.slow = 0; await A.big.carryOn({ anyConnection: true }); await finished;
  assert.deepEqual(connection({ type: 'cellular', effectiveType: '3g' }), { metered: true, slow: true }); assert.deepEqual(connection(undefined), {});
});

test('a full place says so and holds on; a refused sign-in waits for the person', async () => {
  const dropbox = account(), A = await space({ dropbox }, {}, small), d = await A.big.addPlace({ kind: 'dropbox', config: { account: 'dropbox' } });
  const said = async (status, words) => { dropbox.rule.put = () => { throw Object.assign(new Error('no'), { status }); }; const { hash } = await A.big.add(madeFile(`f${status}`, 3 * 65536), { ws: 'w', to: d }); while (!A.big.jobs()[0].why) await new Promise((r) => setTimeout(r, 10)); assert.match(A.big.standing(hash).line, words); await A.big.cancel(hash); };
  await said(507, /Dropbox is full/); await said(401, /Sign in to Dropbox again/); assert.equal(A.big.jobs().length, 0);
});

test('keep on this device: on its disk, apart from the space\'s own files, and read from there', async () => {
  const dropbox = account(), here = account(), A = await space({ dropbox }, {}, { ...small, device: { id: 'd:0011aabb', label: 'Laptop', folder: here } }), f = madeFile('k', 6 * 65536), d = await A.big.addPlace({ kind: 'dropbox', config: { account: 'dropbox' } });
  const { hash, finished } = await A.big.add(f, { ws: 'w', to: d }); await finished; await (await A.big.keepHere(hash)).finished;
  assert.equal(here.held.size, 6); assert.ok(!A.blobs.has(hash)); assert.equal(A.big.standing(hash).line, '2 copies: Dropbox and this device.');
  dropbox.gets = 0; assert.ok(same(await (await A.big.open(hash)).read(0, 200000), f)); assert.equal(dropbox.gets, 0);
});

test('deleting for good takes its pieces away and its key', async () => {
  const dropbox = account(), A = await space({ dropbox }, {}, small), d = await A.big.addPlace({ kind: 'dropbox', config: { account: 'dropbox' } }), r = await relay(); await A.share({ routes: [`relay:${r.url}`] });
  const { hash, finished } = await A.big.add(madeFile('gone', 5 * 65536), { ws: 'w', to: d }); await finished; await rounds(A);
  const eid = A.big.info(hash).eid; assert.ok([...r.store.keys()].some((n) => n.startsWith('key/')), 'its key was on the relay, sealed');
  A.append('tomb+', { of: eid }); await A.settle(); const { lines } = await A.deleteAtPlaces([eid]); await rounds(A);
  assert.equal(dropbox.held.size, 0); assert.equal(A.big.info(hash), null); assert.ok(!lines.some((l) => /could not be removed/.test(l))); assert.ok(![...r.store.keys()].some((n) => n.startsWith('key/')));
});

test('many small files past the room: one entry each, a key for hundreds, and the log says where they are', async () => {
  const dropbox = account(), A = await space({ dropbox }), d = await A.big.addPlace({ kind: 'dropbox', config: { account: 'dropbox' } }), n = A.viewAll().length;
  const done = []; for (let i = 0; i < 40; i++) done.push((await A.big.add(madeFile(`IMG_${i}.jpg`, 5000 + i, i, 'image/jpeg'), { ws: 'w', to: d })).finished); await Promise.all(done);
  assert.equal(A.viewAll().length - n, 40); assert.equal(new Set(A.big.files().map((f) => f.k)).size, 1); assert.equal(dropbox.held.size, 40); assert.equal(A.big.smallBytes(), 0);
});

test('an entry that could not be true is not believed, and names no address to go to', () => {
  const hash = 'a'.repeat(64), k = 'b'.repeat(64), ok = { hash, size: 10_000_000, big: { v: 1, step: 4194304, k, at: [] } };
  assert.equal(bigOf(ok).pieces, 3);
  for (const bad of [{ ...ok, size: 1e18 }, { ...ok, size: -1 }, { ...ok, size: '5' }, { ...ok, big: { ...ok.big, step: 1 } }, { ...ok, big: { ...ok.big, step: 1e9 } }, { ...ok, big: { ...ok.big, k: 'x' } }, { ...ok, hash: 'x' }, { ...ok, big: { ...ok.big, v: 2 } }, {}, null]) assert.equal(bigOf(bad), null);
  const at = [{ id: 'b:0123456789abcdef', kind: 'relay', label: 'x' }, { id: 'http://10.0.0.1/', kind: 'dropbox' }, { id: 'b:0123456789abcdef', kind: 'dropbox', label: 'D', url: 'http://10.0.0.1' }];
  const f = bigIndex(() => [{ id: 'e', op: 'file+', body: { ...ok, big: { ...ok.big, at } } }]).files.get(hash); assert.deepEqual([...f.places.values()], [{ id: 'b:0123456789abcdef', kind: 'dropbox', label: 'D' }]);
});

test('a folder on this computer needs no registration; it waits when the browser asks again, and two of them on one computer are one copy', async () => {
  const one = account(), two = account(), A = await space({ one, two }, {}, small), f = madeFile('scan.tif', 3 * 64 * 1024);
  const a = await A.big.addPlace({ kind: 'folder', label: 'the folder \u201cDropbox\u201d', config: { account: 'one' } }), b = await A.big.addPlace({ kind: 'folder', label: 'the folder \u201cSpare\u201d', config: { account: 'two' } });
  let asks = true; one.rule.put = () => { if (asks) throw Object.assign(new Error('no'), { code: 'needs-permission' }); };
  const { hash, finished } = await A.big.add(f, { ws: 'w', to: a });
  while (!A.big.jobs()[0]?.held) await new Promise((r) => setTimeout(r, 5));
  assert.match(A.big.standing(hash).line, /Press Continue to let Foldbase use the folder \u201cDropbox\u201d again/); assert.equal(two.puts, 0, 'it waits: nothing goes anywhere else');
  asks = false; await A.big.carryOn(); await finished; await (await A.big.copy(hash, b)).finished;
  assert.match(A.big.standing(hash).line, /^One copy, on one computer: /); assert.equal(A.big.standing(hash).copies, 1);
});
test('a sign-in that stopped working is renewed in place, and another account is not taken for it', async () => {
  const accounts = { one: account(), other: account() }, A = await space(accounts, {}, small), id = await A.big.addPlace({ kind: 'dropbox', config: { account: 'one' } });
  await (await A.big.add(madeFile('a.bin', 2 * 64 * 1024), { ws: 'w', to: id })).finished;
  accounts.again = accounts.one; accounts.one.rule.put = () => { throw Object.assign(new Error('old'), { status: 401 }); };
  const { finished } = await A.big.add(madeFile('b.bin', 2 * 64 * 1024, 2), { ws: 'w', to: id }); while (!A.big.jobs()[0]?.signIn) await new Promise((r) => setTimeout(r, 5));
  await assert.rejects(A.big.addPlace({ kind: 'dropbox', config: { account: 'other' }, as: id }), /another place/);
  accounts.one.rule = {}; assert.equal(await A.big.addPlace({ kind: 'dropbox', config: { account: 'again' }, as: id }), id); await finished; assert.equal(A.big.places().filter((p) => p.kind === 'dropbox').length, 1);
});
test('put in the Trash half way, it stops; stopping it for good settles it', async () => {
  const one = account(), A = await space({ one }, {}, small), id = await A.big.addPlace({ kind: 'dropbox', config: { account: 'one' } }); let go; const gate = new Promise((ok) => { go = ok; }); one.rule.put = (t, i) => (i === 1 ? gate : null);
  const { hash, finished } = await A.big.add(madeFile('c.bin', 6 * 64 * 1024), { ws: 'w', to: id }); while (one.puts < 2) await new Promise((r) => setTimeout(r, 5));
  A.append('retract', { of: A.viewAll().find((e) => e.body.hash === hash).id }); go(); while (!A.big.jobs()[0]?.why) await new Promise((r) => setTimeout(r, 5));
  assert.equal(one.puts, 2); await A.big.cancel(hash); assert.equal((await finished).cancelled, true); assert.equal(one.held.size, 0);
});
test('the private folder of this device is given to no other place', async () => {
  const given = [], real = account(), A = await space({}, { }, { ...small, device: { id: 'd:0011aabb', label: 'Laptop', folder: account() }, open: (kind, config, o = {}) => { given.push([kind, !!o.folder]); return { async put(t, i, b) { real.held.set(`${t}/${i}`, b); }, get: async (t, i) => real.held.get(`${t}/${i}`) || null, have: async () => null, async drop() {} }; } });
  const id = await A.big.addPlace({ kind: 'folder', config: { ref: 'x' } }), { finished } = await A.big.add(madeFile('d.bin', 3 * 64 * 1024), { ws: 'w', to: id }); await finished;
  assert.ok(given.length && given.every(([kind, has]) => kind === 'device' || !has), JSON.stringify(given));
});

test('what a person opens goes before what is being copied', async () => {
  const dropbox = account(), A = await space({ dropbox }, {}, { ...small, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))) }), id = await A.big.addPlace({ kind: 'dropbox', config: { account: 'dropbox' } });
  const f = madeFile('film.mp4', 20 * 64 * 1024, 3, 'video/mp4'), first = await A.big.add(f, { ws: 'w', to: id }); await first.finished;
  const order = []; let give; dropbox.rule.get = () => { order.push('asked'); return new Promise((r) => { give = () => { order.push('given'); r(); }; }); }; dropbox.rule.put = () => { order.push('put'); return null; };
  const open = await A.openRemoteFile(first.hash), read = open.read(10 * 64 * 1024, 10 * 64 * 1024 + 100); while (!give) await new Promise((r) => setTimeout(r, 1));
  const second = await A.big.add(madeFile('other.bin', 8 * 64 * 1024, 5), { ws: 'w', to: id }); await new Promise((r) => setTimeout(r, 60)); assert.deepEqual(order, ['asked'], 'the copy waits while somebody waits to read');
  dropbox.rule.get = null; give(); const got = await read; assert.ok(same(got, f, 10 * 64 * 1024)); await second.finished; assert.equal(order[1], 'given'); assert.ok(order.includes('put'));
});
