// Big folders (big-folder.mjs), in real spaces over a local relay with stand-ins for the storage: one entry whatever is in it, the list beside the data, two devices at once, breaks, damage, a further copy, and
// what somebody pays who never opens it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startRelay } from '../relay.mjs';
import { folderIndex, walkFolder } from '../big-folder.mjs';
import { account, madeFile, makeStores, spaceWith } from './bulk-standins.mjs';

const opened = [], relays = [];
const space = async (...a) => { const s = await spaceWith(...a); opened.push(s); return s; };
const relay = async (o = {}) => { const r = await startRelay(o); relays.push(r); return r; };
test.after(async () => { for (const s of opened) s.close(); for (const r of relays) await r.close(); });
const small = { limits: { piece: 4096, pageFiles: 10, commitFiles: 7, volume: 16, reserve: 4, heldPages: 4, padIndex: 1024, retry: [5, 5, 5, 5] } };
const rounds = async (...ss) => { for (let i = 0; i < 3; i++) for (const s of ss) await s.syncOnce(); };
const file = (path, size = 100, seed = 1) => ({ path, file: Object.assign(madeFile(path, size, seed, ''), { lastModified: 5 }) });
const many = (n, dir = 'a', size = 100) => Array.from({ length: n }, (_, i) => file(`${dir}/f${String(i).padStart(4, '0')}`, size, i));
const every = async (s, id, dir = '') => { const out = []; let from = null; do { const r = await s.bigFolders.list(id, dir, { from, limit: 9 }); out.push(...r.rows); from = r.next; } while (from); return out; };
const setUp = async (accounts = { one: account() }, more = {}) => { const A = await space(accounts, more, small), at = await A.big.addPlace({ kind: 'dropbox', config: { account: 'one' } }), id = await A.bigFolders.create({ name: 'Photos', ws: 'w', at }); return { A, at, id, one: accounts.one }; };
/** which stored objects are of which kind, by asking the space's own naming: the stand-in only sees hashed names */
const objects = async (S, id, at, kind, shelf) => { const { gear } = S.big; return gear.ask(at, 'have', `${id}|${shelf}|${kind}`); };
const shelves = (S, id) => [...folderIndex(() => S.viewAll()).all.get(id).shelves];

test('one entry whatever is in it: files are listed in parts, opened in ranges, and the log does not grow with them', async () => {
  const { A, id, one } = await setUp(), before = A.viewAll().length;
  assert.deepEqual(await A.bigFolders.add(id, many(95)), { files: 95, skipped: [], skippedCount: 0, stopped: false });
  const said = A.viewAll().length - before; assert.ok(said <= 2, `a device that writes, and how much there is: ${said} entries for 95 files`);
  await A.bigFolders.add(id, many(120, 'b', 9000)); assert.equal(A.viewAll().length - before, said, 'and none for 120 more, within the hour');
  assert.deepEqual((await A.bigFolders.list(id)).rows.map((x) => x.dir), ['a', 'b']); const b = await every(A, id, 'b'); assert.equal(b.length, 120); assert.equal(b[7].name, 'f0007'); assert.equal(b[7].size, 9000);
  const f = madeFile('x', 9000, 7), o = await A.bigFolders.open(id, b[7]), part = await o.read(4000, 5000); assert.equal(part.length, 1000); assert.ok(part.every((v, i) => v === f.at(4000 + i)), 'across two pieces');
  assert.equal(A.bigFolders.info(id).files, 215); assert.ok(A.bigFolders.held().parts <= 4); A.bigFolders.forget(); assert.equal(A.bigFolders.held().parts, 0);
  assert.equal(A.fileProblems().length, 0); assert.equal(Object.keys(A.fileStates()).length, 0); assert.ok(![...one.held.values()].some((x) => Buffer.from(x).includes('f0007')), 'the place sees no name');
  assert.ok(!JSON.stringify(A.viewAll()).includes('f0007'), 'and neither does the log');
});

test('somebody else in the space: one line, nothing fetched and nothing asked until it is opened, and nothing of it at the relay', async () => {
  const r = await relay(), one = account(), { A, id } = await setUp({ one }); const link = await A.share({ routes: [`relay:${r.url}`] }), J = await space({ one }, { join: link }, small);
  await A.bigFolders.add(id, many(60, 'a', 5000)); one.gets = 0; await rounds(A, J);
  const line = J.bigFolders.all()[0]; assert.equal(line.name, 'Photos'); assert.equal(line.files, 60); assert.equal(line.size, 300000); assert.deepEqual(line.places, ['Dropbox']); assert.equal(line.here, false); assert.equal(line.by, A.viewAll().find((e) => e.op === 'bigfolder+').writer);
  assert.equal(one.gets, 0); assert.equal([...J.blobs.keys?.() || []].length, 0); assert.equal(J.holdings().files, 0); assert.deepEqual(J.fileStates(), {}); assert.deepEqual(J.bigFolders.held(), { parts: 0, tables: 0 });
  assert.ok(![...r.store.keys()].some((n) => n.startsWith('blob/')), 'no relay has any of it'); assert.deepEqual(J.big.places().filter((p) => p.kind !== 'device'), []);
  await assert.rejects(J.bigFolders.list(id), /It lives in Dropbox, which is not connected on this device/);
  await J.big.addPlace({ kind: 'dropbox', config: { account: 'one' } }); assert.equal((await J.bigFolders.list(id)).rows.length, 1, 'the same account is known for the same place'); assert.equal((await every(J, id, 'a')).length, 60);
});

test('after somebody is removed and the space has a new key, a device that joins only then opens the folder and adds to it', async () => {
  const r = await relay(), one = account(), { A, id } = await setUp({ one }), routes = [`relay:${r.url}`], J = await space({ one }, { join: await A.share({ routes }) }, small);
  await A.bigFolders.add(id, many(12)); await rounds(A, J); const before = new Set([...r.store.keys()].filter((n) => n.startsWith('key/'))); assert.ok(before.size >= 1, 'its key is at the relay');
  assert.equal((await A.removeDevices([J.devicePub])).removed, 1); await rounds(A); assert.ok([...r.store.keys()].some((n) => n.startsWith('key/') && !before.has(n)), 'and is there again under the new one');
  const N = await space({ one }, { join: await A.share({ routes }) }, small); await rounds(A, N); await N.big.addPlace({ kind: 'dropbox', config: { account: 'one' } });
  assert.equal((await every(N, id, 'a')).length, 12); await N.bigFolders.add(id, [file('b/new')]); await rounds(N, A); assert.equal((await every(A, id, 'b')).length, 1);
});
test('a screen of directories comes from the table of parts alone, and is the same as from the files', async () => {
  const { A, id, one } = await setUp(), dirs = ['a', 'a b', 'a!', 'a/deep', 'b', 'c', 'd']; for (const d of dirs) await A.bigFolders.add(id, many(30, `x/${d}`)); await A.bigFolders.add(id, [file('x/b.txt'), file('top')]);
  A.bigFolders.forget(); one.gets = 0; assert.deepEqual((await A.bigFolders.list(id)).rows.map((x) => x.name), ['top', 'x']); assert.ok(one.gets <= 3, `${one.gets} fetched`);
  assert.deepEqual((await every(A, id, 'x')).map((x) => x.dir || x.path), ['x/a b', 'x/a!', 'x/a', 'x/b.txt', 'x/b', 'x/c', 'x/d']); assert.equal((await every(A, id, 'x/a')).length, 31); assert.equal((await every(A, id, 'x/a/deep')).length, 30);
});

test('two devices change it at once: both are kept, two files of one name are both shown, and one deletes what the other added', async () => {
  const r = await relay(), one = account(), { A, id } = await setUp({ one }), J = await space({ one }, { join: await A.share({ routes: [`relay:${r.url}`] }) }, small);
  await A.bigFolders.add(id, many(12)); await rounds(A, J); await J.big.addPlace({ kind: 'dropbox', config: { account: 'one' } });
  await Promise.all([A.bigFolders.add(id, [...many(15, 'b'), file('same.txt', 50)]), J.bigFolders.add(id, [...many(15, 'c'), file('same.txt', 70)])]); await rounds(A, J);
  for (const S of [A, J]) { assert.deepEqual((await S.bigFolders.list(id)).rows.map((x) => x.dir || `${x.name} ${x.size}`), ['a', 'b', 'c', 'same.txt 50', 'same.txt 70']); assert.equal((await every(S, id, 'c')).length, 15); }
  const a = await every(J, id, 'a'); await J.bigFolders.remove(id, a.slice(0, 3)); assert.equal((await every(A, id, 'a')).length, 9); await assert.rejects((await A.bigFolders.open(id, a[0])).read(0, 10), /missing/);
  await J.bigFolders.remove(id, { dir: 'b' }); await A.bigFolders.add(id, [file('b/new', 5)]); assert.deepEqual((await every(J, id, 'b')).map((x) => x.name), ['new']);
  const c = await A.bigFolders.check(id); assert.equal(c.files, 9 + 1 + 15 + 2); assert.equal(c.missing, 0);
});

test('the same again is passed over; another file of the same name is kept beside it', async () => {
  const { A, id, one } = await setUp(); await A.bigFolders.add(id, many(25)); const puts = one.puts; await A.bigFolders.add(id, many(25)); assert.equal(one.puts, puts, 'nothing was sent');
  await A.bigFolders.add(id, [file('a/f0003', 500)]); await A.bigFolders.add(id, [file('a/f0003', 500)]); assert.deepEqual((await every(A, id, 'a')).slice(3, 5).map((x) => `${x.name} ${x.size}`), ['f0003 100', 'f0003 (2) 500']);
  assert.equal((await A.bigFolders.find(id, '(2)')).rows[0].path, 'a/f0003 (2)');
  const r = await A.bigFolders.add(id, [file('../../etc/x', 5), file('bad\u0001name', 5), { path: 'gone', open: async () => { throw new Error('no'); } }]); assert.equal(r.files, 1); assert.deepEqual(r.skipped, ['bad\u0001name', 'gone']); assert.ok((await every(A, id, 'etc')).length);
});

test('a break anywhere: what was written stays, nothing is listed twice, no number is used twice, and what was half done is taken away', async () => {
  for (const stopAt of [5, 9, 10, 11, 12, 13, 20, 27, 31, 40]) {
    const one = account(), stores = makeStores(), name = 'eodb'; let A = await space({ one }, { ...stores, name }, small); const at = await A.big.addPlace({ kind: 'dropbox', config: { account: 'one' } }), id = await A.bigFolders.create({ name: 'P', ws: 'w', at });
    let hang; const hung = new Promise((r) => { hang = r; }); one.rule.put = () => { if (one.puts === stopAt) { hang(); return new Promise(() => {}); } return null; };
    A.bigFolders.add(id, many(30)).catch(() => {}); await hung; await A.settle(); const seen = new Map(one.held);
    const B = await space({ one }, { backend: stores.backend, blobBackend: stores.blobBackend, name }, small); one.rule.put = (t, i, b) => { const was = seen.get(`${t}/${i}`); assert.ok(!was || Buffer.from(was).equals(Buffer.from(b)), 'nothing is written over'); };
    const f = await B.bigFolders.add(id, many(30)); assert.equal(f.files, 30, `stopped at ${stopAt}`); const l = await every(B, id, 'a'); assert.deepEqual(l.map((x) => x.name), many(30).map((x) => x.path.slice(2)));
    assert.equal(B.bigFolders.info(id).files, 30); const c = await B.bigFolders.check(id); assert.deepEqual([c.files, c.missing, c.unnamed, c.lost], [30, 0, 0, 0], `stopped at ${stopAt}`);
  }
});

test('a place that fails now and then, and one that refuses the sign-in: it waits, says why, and goes nowhere else', async () => {
  const one = account(), other = account(), { A, id } = await setUp({ one, other }); await A.big.addPlace({ kind: 'gdrive', config: { account: 'other' } }); let n = 0; one.rule.put = () => { if (n++ % 5 === 3) throw new Error('hiccup'); };
  assert.equal((await A.bigFolders.add(id, many(40))).files, 40); assert.equal((await every(A, id, 'a')).length, 40); const c = await A.bigFolders.check(id); assert.deepEqual([c.files, c.missing, c.lost], [40, 0, 0]);
  one.rule.put = () => { throw Object.assign(new Error('no'), { status: 401 }); }; const p = A.bigFolders.add(id, [file('z')]); while (!A.bigFolders.jobs()[0]?.held) await new Promise((r) => setTimeout(r, 5));
  assert.match(A.bigFolders.jobs()[0].why, /Sign in to Dropbox again/); one.rule = {}; A.bigFolders.carryOn(); await p; assert.equal(other.puts, 0);
});

test('the list damaged: a part is read from the record and put right; what the record lost too is counted and said, and a missing list is never replaced by an empty one', async () => {
  const { A, id, at, one } = await setUp(); await A.bigFolders.add(id, many(60)); const [shelf] = shelves(A, id), tag = async (kind) => { const before = new Set(one.held.keys()); await A.big.gear.put(at, `${id}|${shelf}|${kind}`, 999999, new Uint8Array(40)); const k = [...one.held.keys()].find((x) => !before.has(x)); one.held.delete(k); return k.split('/')[0]; };
  const p = await tag('p'), h = await tag('h'), j = await tag('j'), of = (t) => [...one.held.keys()].filter((k) => k.startsWith(`${t}/`)).sort((a, b) => a.split('/')[1] - b.split('/')[1]);
  const spoil = (k) => { const b = Uint8Array.from(one.held.get(k)); b[50] ^= 1; one.held.set(k, b); }; const fresh = () => { A.bigFolders.forget(); };
  spoil(of(p)[2]); one.held.delete(of(p)[3]); fresh(); let r = await A.bigFolders.list(id, 'a', { limit: 500 }); assert.equal(r.rows.length, 60); assert.equal(r.mended, true); assert.equal(r.lost, 0);
  await A.bigFolders.check(id); fresh(); r = await A.bigFolders.list(id, 'a', { limit: 500 }); assert.equal(r.rows.length, 60); assert.equal(r.mended, false, 'put right');
  const reader = await space({ one }, {}, small); void reader;
  // the newest table spoiled, seen by a device that did not write it
  const rel = await relay(), J = await space({ one }, { join: await A.share({ routes: [`relay:${rel.url}`] }) }, small); await rounds(A, J); await J.big.addPlace({ kind: 'dropbox', config: { account: 'one' } });
  const tables = of(h).map((k) => [k, one.held.get(k)]); spoil(tables.at(-1)[0]); assert.equal((await every(J, id, 'a')).length, 60);
  for (const [k] of tables) one.held.delete(k); assert.equal((await every(J, id, 'a')).length, 60, 'and with no table at all, from the record alone');
  one.held.delete(of(j)[2]); r = await J.bigFolders.list(id, 'a', { limit: 500 }); assert.equal(r.rows.length, 53); assert.ok(r.lost >= 7 && r.about, 'the seven of that write cannot be named, and it says so');
  for (const [k, v] of tables) one.held.set(k, v); r = await J.bigFolders.list(id, 'a', { limit: 500 }); assert.equal(r.rows.length, 60, 'the parts still name them');
  for (const k of [...of(h), ...of(p), ...of(j)]) one.held.delete(k); r = await J.bigFolders.list(id); assert.equal(r.none, true); assert.equal(r.rows.length, 0);
});
test('opened again where its list has gone, nothing is written over it', async () => {
  const one = account(), stores = makeStores(), A = await space({ one }, stores, small), at = await A.big.addPlace({ kind: 'dropbox', config: { account: 'one' } }), id = await A.bigFolders.create({ name: 'P', ws: 'w', at });
  await A.bigFolders.add(id, many(10)); await A.settle(); const kept = new Map(one.held); one.held.clear(); const B = await space({ one }, stores, small); await assert.rejects(B.bigFolders.add(id, many(3, 'n')), /cannot be found in Dropbox. Nothing is written until it is back/); assert.equal(one.held.size, 0);
  for (const [k, v] of kept) one.held.set(k, v); await B.bigFolders.add(id, many(3, 'n')); assert.equal((await B.bigFolders.list(id)).rows.length, 2);
});

test('a further copy: counted only when whole, kept up, follows deletions, and a loss at the first place is not copied', async () => {
  const one = account(), two = account(), { A, id, at } = await setUp({ one, two }), g = await A.big.addPlace({ kind: 'gdrive', config: { account: 'two' } }); await A.bigFolders.add(id, many(40, 'a', 6000));
  let u = await A.bigFolders.upkeep(id); assert.equal(u.line, 'One copy: Dropbox. If that is lost, so is everything in it.'); assert.equal(u.action, 'second-copy');
  await A.bigFolders.copyTo(id, g); u = await A.bigFolders.upkeep(id); assert.equal(u.line, '2 copies: Dropbox and Google Drive.');
  await A.bigFolders.remove(id, (await every(A, id, 'a')).slice(0, 5)); await A.bigFolders.add(id, many(5, 'b')); while (A.bigFolders.jobs().length) await new Promise((r) => setTimeout(r, 5));
  u = await A.bigFolders.upkeep(id); assert.equal(u.places[1].behind, false); assert.ok(two.held.size <= one.held.size + 2, `${two.held.size} there, ${one.held.size} here: deletions reached it`);
  one.held.clear(); assert.equal((await every(A, id, 'a')).length, 35, 'read from the copy'); const row = (await every(A, id, 'a'))[0]; assert.equal((await (await A.bigFolders.open(id, row)).read(0, 6000)).length, 6000);
  assert.equal((await A.bigFolders.check(id)).missing, 0); void at;
});
test('deleting it takes everything away, everywhere this device reaches, and its key', async () => {
  const { A, id, one } = await setUp(); await A.bigFolders.add(id, many(50, 'a', 9000)); assert.deepEqual(await A.bigFolders.erase(id), [{ name: 'Dropbox', state: 'removed' }]); assert.equal(one.held.size, 0); assert.deepEqual(A.bigFolders.all(), []);
});
test('a file of many pieces goes on from where it was after a break', async () => {
  const one = account(), stores = makeStores(), A = await space({ one }, stores, small), at = await A.big.addPlace({ kind: 'dropbox', config: { account: 'one' } }), id = await A.bigFolders.create({ name: 'P', ws: 'w', at }), film = () => [file('film', 4096 * 50, 3)];
  let hang; const hung = new Promise((r) => { hang = r; }); one.rule.put = () => (one.puts === 30 ? (hang(), new Promise(() => {})) : null); A.bigFolders.add(id, film()).catch(() => {}); await hung; await A.settle();
  one.rule = {}; one.puts = 0; const B = await space({ one }, stores, small); await B.bigFolders.add(id, film()); assert.ok(one.puts <= 50 - 24 + 4, `${one.puts} puts`); const c = await B.bigFolders.check(id); assert.deepEqual([c.files, c.missing, c.unnamed], [1, 0, 0]);
  const [row] = await every(B, id), f = madeFile('film', 4096 * 50, 3), got = await (await B.bigFolders.open(id, row)).read(0, row.size); assert.ok(got.every((v, i) => v === f.at(i)));
});
test('what an entry says is not believed when it could not be true, and a folder is walked in the order of the list', async () => {
  const ix = folderIndex(() => [{ op: 'bigfolder+', id: 'e', body: { id: '../x', k: 'a'.repeat(64), step: 4096 } }, { op: 'bigfolder+', id: 'f', body: { id: 'a'.repeat(32), k: 'b'.repeat(64), step: 4096, at: [{ id: 'http://x', kind: 'relay' }] } }, { op: 'bigfolder=', body: { id: 'a'.repeat(32), files: -5, size: 'x', shelf: '..' } }]).all;
  assert.equal(ix.size, 1); const f = [...ix.values()][0]; assert.deepEqual([f.files, f.size, f.places.size, f.shelves.size], [0, 0, 0, 0]);
  const dir = (o) => ({ kind: 'directory', async *entries() { for (const [k, v] of Object.entries(o)) yield [k, v]; } }), fl = { kind: 'file', getFile: async () => 1 }, out = [];
  for await (const x of walkFolder(dir({ z: fl, a: dir({ x: fl }), 'a!': fl }))) out.push(x.path); assert.deepEqual(out, ['a!', 'a/x', 'z']);
});
test('it is offered only past a limit, so nobody with a few files is asked', async () => {
  const A = await space({}, {}); assert.equal(A.bigFolders.offer(40, 300), false); assert.equal(A.bigFolders.offer(1, 9000), false, 'one file is one file'); assert.equal(A.bigFolders.offer(1000, 0), true); assert.equal(A.bigFolders.offer(200, 4900), true);
});
