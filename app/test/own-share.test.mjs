// own-share.mjs: the person's own devices share compute and space by themselves. Real engines over a real relay; the model is a stand-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { ask, serving, read, deviceOf, recordAsks } from '../infer.mjs';
import * as N from '../net.mjs';
import { serveModels, resourcesIn } from '../resources.mjs';
import { makeOwnShare, shareLine, filesToKeep, ownRootKey, OFF, GPU } from '../own-share.mjs';

recordAsks(async () => {});   // a question to a model is written down first; the page and the keeper each set their own
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const opened = [], relays = [], shares = [];
const open = async (o = {}) => { const s = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, ...o }); opened.push(s); return s; };
test.after(async () => { for (const s of shares) await s.close(); for (const s of opened) s.close(); for (const r of relays) await r.close(); });

const GB = 1024 ** 3;
const settings = (o = {}) => { const m = new Map(Object.entries(o)); return { get: (k) => m.get(k) ?? null, set: (k, v) => (v == null ? m.delete(k) : m.set(k, v)), m }; };
function runtime() { const calls = []; return { calls, def: 'tiny:1b', async models() { return ['tiny:1b']; }, async generate(r) { calls.push(r); return { text: `answered ${r.prompt}`, model: r.model }; } }; }
const waitFor = async (f, ms = 20_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 40)); } return false; };
const share = (space, o = {}) => { const s = makeOwnShare(space, { settings: settings(), serveMs: 50, ...o }); shares.push(s); return s; };
const sync = async (...all) => { for (let i = 0; i < 2; i++) for (const s of all) await s.syncOnce(); };
const addFile = async (space, name, size = 2000) => { const bytes = new Uint8Array(size).map((_, i) => (i * 31 + name.length) & 255); const hash = await sha(bytes); await space.blobs.put(hash, bytes, 'application/octet-stream'); space.append('file+', { ws: 'w1', name, hash, size, type: 'application/octet-stream' }); await space.settle(); await space.syncOnce(); return hash; };
const sha = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');

/** a desktop that made the Foldbase, and a phone it added by a one-device code */
async function home() {
  const relay = await startRelay({ port: 0 }); relays.push(relay);
  const R = [`relay:${relay.url}`];
  const desk = await open(); await desk.share({ routes: R }); desk.append('ws+', { id: 'w1', name: 'db' }); await desk.settle(); await desk.syncOnce();
  const phone = await open({ join: await desk.deviceLink({ routes: R, name: 'My phone' }) }); await phone.settle(); await sync(phone, desk);
  return { desk, phone, R };
}

test('own devices share with no setup: the desktop answers the phone, and keeps its files', async () => {
  const { desk, phone } = await home();
  assert.deepEqual(desk.ownDevices().others, []);
  assert.equal(desk.ownDevices().own.length, 1);
  const rt = runtime(), d = share(desk, { full: true, generate: rt }), p = share(phone, { room: async () => ({ total: 64 * GB, free: 60 * GB }) });
  const state = await d.pass();
  assert.deepEqual(state, { why: 'on', compute: true, keeping: true });
  assert.equal(shareLine(state, true), 'Sharing AI models and keeping files');
  await sync(phone);
  const got = await ask(phone, { prompt: 'hello', waitMs: 20_000, pollMs: 50 });
  assert.equal(got.text, 'answered hello');
  assert.equal(got.node, deviceOf(desk.writer));
  // a file added on the phone is held on the desktop, with nothing asked of anyone
  const hash = await addFile(phone, 'from-phone.bin');
  await desk.syncOnce(); await d.pass();
  assert.ok(await waitFor(async () => { await desk.syncOnce(); return desk.blobs.has(hash); }), 'the desktop holds it');
  // nothing about the hardware is said
  assert.equal(resourcesIn(desk.view()).size, 0);
  assert.equal(desk.nodeRole(), 'node');
  // the phone joined by a link: until it knows the Foldbase is the person's, it keeps nothing for the desktop
  assert.equal((await p.pass()).why, 'ask');
});

test('a phone that knows the Foldbase is the person\'s keeps the desktop\'s files, and lends nothing', async () => {
  const { desk, phone } = await home();
  const d = share(desk, { full: true, generate: runtime() });
  await d.pass();   // the desktop writes down which devices are its own
  await sync(desk, phone);
  const st = settings({ [ownRootKey(phone.rootPub)]: '1' }), rt = runtime();
  const p = share(phone, { settings: st, generate: rt, room: async () => ({ total: 64 * GB, free: 60 * GB }) });
  const hash = await addFile(desk, 'from-desk.bin');
  await phone.syncOnce();
  const state = await p.pass();
  assert.deepEqual(state, { why: 'on', compute: false, keeping: true });
  assert.ok(await waitFor(async () => { await phone.syncOnce(); return phone.blobs.has(hash); }), 'the phone holds it');
  assert.ok(!(read(phone).nodes.get(deviceOf(phone.writer))?.models || []).length);
});

test('a device that only the maker\'s list names (not the same code) is known to the other by the sealed list', async () => {
  const { desk, phone, R } = await home();
  const lap = await open({ join: await desk.deviceLink({ routes: R, name: 'Laptop' }) }); await lap.settle(); await sync(lap, desk, phone);
  const st = settings({ [ownRootKey(phone.rootPub)]: '1' }), p = share(phone, { settings: st });
  const d = share(desk, { full: true, generate: runtime() }); await d.pass(); await sync(desk, lap, phone);
  assert.ok(!desk.raw().some((e) => e.kind === 'device-set'), 'nothing that others could read says whose they are');
  assert.equal(phone.ownDevices().others.length, 0);
  assert.equal((await p.pass()).why, 'on');
});

test('a battery that is running lends nothing; a device lends only on power', async () => {
  const { desk } = await home();
  let charging = false; const d = share(desk, { full: true, generate: runtime(), battery: async () => ({ charging }) });
  assert.equal((await d.pass()).compute, false);
  charging = true; assert.equal((await d.pass()).compute, true);
  charging = false; assert.equal((await d.pass()).compute, false);
  assert.equal(serving(desk).length, 0, 'the offer is taken back');
});

test('someone else\'s device gets neither, whatever it says of itself or is marked', async () => {
  const { desk, phone, R } = await home();
  const rt = runtime(), d = share(desk, { full: true, generate: rt });
  assert.equal((await d.pass()).compute, true);
  // a friend, by the link for other people
  const friend = await open({ join: await desk.share({ routes: R }) }); await friend.settle();
  friend.append('dev=', { device: friend.devicePub, mine: true, ours: true }); friend.append('node-res=', { device: deviceOf(friend.writer), shares: ['storage'], mine: true }); await friend.settle(); await sync(friend, desk);
  assert.ok(desk.ownDevices().others.includes(friend.devicePub));
  // asked before the desktop has looked again: the request is not taken
  await assert.rejects(ask(friend, { prompt: 'mine now', waitMs: 1500, pollMs: 50 }), (e) => e.code === 'TIMEOUT' || e.code === 'NO_NODE');
  assert.equal(rt.calls.length, 0);
  assert.equal((await d.pass()).why, 'others');
  assert.equal(serving(desk).length, 0);
  assert.ok(desk.ownDevices().others.includes(friend.devicePub));
  const hash = await addFile(desk, 'private.bin'); await friend.syncOnce();
  const f = share(friend, { full: true, generate: runtime() });
  assert.equal((await f.pass()).why, 'ask');
  assert.ok(!friend.blobs.has(hash));
  assert.equal(resourcesIn(desk.view()).size, 1, 'only what the friend said of itself: nothing of the desktop');
});

test('a link whose sender makes it say "your own" shares nothing from the device that opened it', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay);
  const them = await open(); await them.share({ routes: [`relay:${relay.url}`] }); await them.settle(); await them.syncOnce();
  const mine = await open({ join: await them.ownLink() }); await mine.settle(); await sync(mine, them);
  assert.equal(mine.ownWay, true);
  const rt = runtime(), s = share(mine, { full: true, generate: rt });
  assert.equal((await s.pass()).why, 'ask');
  assert.equal(serving(mine).length, 0);
});

test('off stays off: the switch, and an earlier off on the Storage screen', async () => {
  const { desk, phone } = await home();
  const st = settings(), d = share(desk, { full: true, settings: st, generate: runtime() });
  assert.equal((await d.pass()).compute, true);
  assert.equal((await d.set(false)).why, 'off');
  assert.equal(serving(desk).length, 0);
  const hash = await addFile(phone, 'later.bin'); await desk.syncOnce(); await d.pass(); await desk.syncOnce();
  assert.ok(!desk.blobs.has(hash));
  // a new start of the app reads the same settings
  assert.equal((await share(desk, { full: true, settings: st, generate: runtime() }).pass()).why, 'off');
  assert.equal(st.get(OFF), 'off');
  // earlier offs: the storage switch (the engine's), and the GPU switch
  await desk.setNodeRole('server'); await desk.setNodeRole('node');
  const e = share(desk, { full: true, settings: settings({ [GPU]: 'off' }), generate: runtime() });
  assert.deepEqual(await e.pass(), { why: 'on', compute: false, keeping: false });
  // a lending taken back before this existed shows in the log
  desk.append('node-res=', { device: deviceOf(desk.writer), shares: ['gpu'] }); desk.append('node-res=', { device: deviceOf(desk.writer), off: true }); await desk.settle();
  assert.equal((await share(desk, { full: true, generate: runtime() }).pass()).compute, false);
});

test('a small device does not fill: only what leaves its room generous', async () => {
  const { desk, phone } = await home();
  await share(desk, { full: true, generate: runtime() }).pass();
  const small = await addFile(desk, 'small.bin', 1000), big = await addFile(desk, 'bigger.bin', 9000);
  await sync(desk, phone);
  const room = { total: 10 * GB, free: 5 * GB + 5000 };
  assert.deepEqual(filesToKeep(phone, { full: false, room }), [small]);
  assert.deepEqual(filesToKeep(phone, { full: false, room: { total: 10 * GB, free: 2 * GB } }), [], 'already short: nothing');
  assert.deepEqual(filesToKeep(phone, { full: false, room: null }), [], 'it will not say: nothing');
  const p = share(phone, { settings: settings({ [ownRootKey(phone.rootPub)]: '1' }), room: async () => room });
  await p.pass();
  assert.ok(await waitFor(async () => { await phone.syncOnce(); return phone.blobs.has(small); }));
  assert.ok(!phone.blobs.has(big));
});

test('the models switch and this never both serve', async () => {
  const { desk } = await home();
  let on = false; const rt = runtime(), d = share(desk, { full: true, generate: rt, lending: () => on });
  assert.equal((await d.pass()).compute, true);
  on = true; assert.equal((await d.pass()).compute, false);
  const stop = serveModels(desk, { generate: rt, passMs: 50 });
  assert.ok(await waitFor(async () => serving(desk).length === 1));
  await stop();
});

test('an own device stays own after its ten-minute code has run out, and leaves with its removal', async (t) => {
  const { desk, phone } = await home();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3 * 3600_000 });
  desk.append('ws+', { id: 'w2', name: 'later' }); await desk.settle(); await sync(desk, phone);
  assert.deepEqual(desk.ownDevices(), { maker: true, own: [phone.devicePub], others: [] });
  await desk.removeDevices([phone.devicePub]);
  assert.deepEqual(desk.ownDevices(), { maker: true, own: [], others: [] });
});

test('a Foldbase that added a device by code opens again, and still knows it', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay);
  const R = [`relay:${relay.url}`], disk = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() };
  const desk = await open(disk); await desk.share({ routes: R }); await desk.syncOnce();
  const phone = await open({ join: await desk.deviceLink({ routes: R, name: 'My phone' }) }); await phone.settle(); await sync(phone, desk);
  await desk._store.flush(); desk.close();
  const again = await open(disk);
  assert.deepEqual(again.ownDevices().own, [phone.devicePub]);
});

/** bytes with no pattern in them, so that they are cut as a real file is */
const noise = (n) => { const out = new Uint8Array(n); for (let at = 0; at < n; at += 65536) crypto.getRandomValues(out.subarray(at, Math.min(n, at + 65536))); return out; };
const addBig = async (space, name) => { const bytes = noise(1_500_000), hash = await sha(bytes); await space.blobs.put(hash, bytes, 'application/octet-stream'); space.append('file+', { ws: 'w1', name, hash, size: bytes.length, type: 'application/octet-stream' }); await space.settle(); await space.syncOnce(); return { hash, bytes }; };

test('a large file, kept as pieces, is held whole by the other device, and a piece that failed is asked for again', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const R = [`relay:${relay.url}`]; let bad = '', at = null;
  const adapters = { relay: (uri, spaceKey) => { const c = N.httpCarrier(uri.slice('relay:'.length), { spaceKey }); return { list: () => c.list(), get: async (n) => { if (n === bad) throw Object.assign(new Error('relay get failed: 502'), { status: 502 }); return c.get(n); }, putNew: (n, b) => c.putNew(n, b) }; } };
  const phone = await open(), link = await phone.share({ routes: R }); phone.append('ws+', { id: 'w1', name: 'db' }); await phone.settle(); await phone.syncOnce();
  const own = await phone.deviceLink({ routes: R, name: 'My computer' }), desk = await open({ join: own, adapters }); await desk.settle(); await sync(desk, phone);
  const { hash, bytes } = await addBig(phone, 'film.bin'), pieces = [...phone.view()].find((e) => e.op === 'file+').body.parts[hash].map((x) => x[0]);
  assert.ok(pieces.length > 1, 'it is in pieces');
  at = N.placeNames(N.nameSealer((await import('../engine.mjs')).parseJoin(link).key).placeKey(N.routeSalt(relay.url))); bad = at.wire(await phone.blobName(pieces[1]));
  const d = share(desk, { full: true, settings: settings({ [ownRootKey(desk.rootPub)]: '1' }), generate: runtime() });
  await desk.syncOnce(); assert.equal((await d.pass()).why, 'on'); await d.pass(); assert.ok(!desk.blobs.has(hash), 'a piece could not be read, twice');
  bad = ''; await d.pass();
  assert.ok(desk.blobs.has(hash), 'the next pass asks for that piece again, without waiting');
  assert.deepEqual(Buffer.from(desk.blobs.get(hash).bytes), Buffer.from(bytes));
  assert.deepEqual(filesToKeep(desk, { full: true }), [], 'and then there is nothing left to ask for');
});

test('a person who is connected is never one of the own devices: no large file, no model', async () => {
  const { desk, phone, R } = await home(), { hash } = await addBig(phone, 'private.bin');
  const friend = await open({ join: await desk.share({ routes: R }) }); await friend.settle(); await sync(friend, desk);
  const f = share(friend, { full: true, settings: settings({ [ownRootKey(friend.rootPub)]: '1' }), generate: runtime() });   // whatever their own copy of Foldbase is told
assert.notEqual((await f.pass()).why, 'on'); assert.equal(friend.onOwnList(), false); assert.ok(!friend.blobs.has(hash));
  const rt = runtime(), d = share(desk, { full: true, generate: rt }); assert.equal((await d.pass()).why, 'others'); assert.ok(!desk.blobs.has(hash));
});

test('a link given to one other person, who says it is theirs: still nothing, for no list names them', async () => {
  const relay = await startRelay({ port: 0 }); relays.push(relay); const R = [`relay:${relay.url}`];
  const maker = await open(), link = await maker.share({ routes: R }); maker.append('ws+', { id: 'w1', name: 'db' }); await maker.settle(); await maker.syncOnce();
  const friend = await open({ join: link }); await friend.settle(); await sync(friend, maker, friend);
  const { hash } = await addBig(maker, 'private.bin'); await friend.syncOnce();
  const f = share(friend, { full: true, settings: settings({ [ownRootKey(friend.rootPub)]: '1' }), generate: runtime() }), state = await f.pass();
  assert.equal(state.why, 'unlisted'); assert.equal(serving(friend).length, 0); assert.ok(!friend.blobs.has(hash));
  assert.match(shareLine(state, true), /Waiting/);
});
