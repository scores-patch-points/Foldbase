// When the sweep runs by itself (app/place-care.mjs), over the REAL engine and stand-in places: in-process shelves that keep to the carrier contract and remember what they were asked.
// Nothing here calls a real provider. A CANARY is told from sync traffic by its shape: one name put, read back, and taken away again (sync never deletes what it put).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { placesOf } from '../place-care.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { BUCKETS } from '../commons-cover.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [];
test.after(() => { for (const sp of opened) { try { sp.close(); } catch (e) { /* already closed */ } } });

function place({ del = true } = {}) {
  const store = new Map(), log = [];
  const carrier = {
    async list() { return [...store.keys()]; },
    async get(n) { log.push(['get', n]); return store.has(n) ? store.get(n).slice() : null; },
    async putNew(n, b) {
      log.push(['put', n, b.length]);
      if (store.has(n)) { const had = store.get(n); if (had.length === b.length && had.every((x, i) => x === b[i])) return; throw Object.assign(new Error('exists'), { status: 409 }); }
      store.set(n, b.slice());
    },
  };
  if (del) carrier.del = async (n) => { log.push(['del', n]); store.delete(n); };
  /** how many round trips this place has seen: a name put, then read, then taken away */
  const canaries = () => log.filter(([op, n], i) => op === 'del' && log.slice(0, i).some(([o, m]) => o === 'get' && m === n) && log.slice(0, i).some(([o, m]) => o === 'put' && m === n)).length;
  return { carrier, store, log, canaries };
}
const U = (name) => `mailbox:https://${name}.example#token-${name}`;
function world(...names) {
  const places = new Map(names.map((n) => [U(n), place()]));
  return { places, at: (n) => places.get(U(n)), adapters: { mailbox: (uri) => places.get(uri)?.carrier || null } };
}
const open = async (b, w, extra = {}) => {
  const sp = await openSpace({ name: 'eodb', ...b, cells, autosync: false, syncMs: 3_600_000, adapters: w.adapters, placeCare: { sleep: async () => {} }, ...extra });
  opened.push(sp); return sp;
};
const quiet = async (sp) => { await sp.placeCare.settled(); };
const counts = (w, ...names) => names.map((n) => w.at(n).canaries());

test('1. at first start every place is swept once, by itself; later passes and a restart sweep nothing', async () => {
  const w = world('one', 'two'), b = mk();
  let A = await open(b, w);
  await A.share({ routes: [U('one'), U('two')] }); await quiet(A);
  assert.deepEqual(counts(w, 'one', 'two'), [1, 1], 'one round trip each, and nobody asked for it');
  const first = w.at('one').log.find(([op, n]) => op === 'del')[1];
  assert.equal(w.at('one').log.find(([op, n]) => op === 'put' && n === first)[2], BUCKETS[0], 'the first is the smallest size');
  assert.ok(!w.at('one').store.has(first), 'and it was taken away again');
  for (let i = 0; i < 3; i++) { await A.syncOnce(); await quiet(A); }
  assert.deepEqual(counts(w, 'one', 'two'), [1, 1], 'a pass is not a reason to sweep');
  await A.settle(); A.close();
  A = await open(b, w);
  for (let i = 0; i < 2; i++) { await A.syncOnce(); await quiet(A); }
  assert.deepEqual(counts(w, 'one', 'two'), [1, 1], 'a restart remembers: first start is once');
  assert.equal(A.placeCare.memory.latest().length, 2);
});

test('2. adding a place sweeps that place, and only that one; adding it again while it is already used sweeps nothing', async () => {
  const w = world('one', 'two', 'three'), A = await open(mk(), w);
  await A.share({ routes: [U('one'), U('two')] }); await quiet(A);
  await A.addRoute(U('three')); await quiet(A);
  assert.deepEqual(counts(w, 'one', 'two', 'three'), [1, 1, 1]);
  await A.addRoute(U('three')); await quiet(A);
  assert.deepEqual(counts(w, 'one', 'two', 'three'), [1, 1, 1], 'it was not added: it was there');
  await A.removeRoute(U('three')); await A.addRoute(U('three')); await quiet(A);
  assert.deepEqual(counts(w, 'one', 'two', 'three'), [1, 1, 2], 'taken off and added again is a person adding it');
});

test('3. signing in to a place sweeps it again, and signing in to an account sweeps the places it reaches', async () => {
  const w = world('one', 'two'), A = await open(mk(), w);
  await A.share({ routes: [U('one'), U('two')] }); await quiet(A);
  A.placeSignedIn(U('two')); await quiet(A);
  assert.deepEqual(counts(w, 'one', 'two'), [1, 2]);
  const mail = place(), drive = place();
  A.placeSignedIn({ places: [{ name: 'Microsoft mail', carrier: mail.carrier }, { name: 'OneDrive', carrier: drive.carrier }] }); await quiet(A);
  assert.deepEqual([mail.canaries(), drive.canaries()], [1, 1]);
  assert.deepEqual(counts(w, 'one', 'two'), [1, 2], 'and nothing else was asked');
});

test('4. a bridge on this computer is a place like any other: swept when it is added', async () => {
  const w = world('one'), bridge = 'mailbox:http://127.0.0.1:8854#local-token';
  w.places.set(bridge, place());
  const A = await open(mk(), w);
  await A.share({ routes: [U('one')] }); await quiet(A);
  await A.addLocalRoute(bridge); await quiet(A);
  assert.equal(w.places.get(bridge).canaries(), 1); assert.equal(w.at('one').canaries(), 1);
});

test('5. a phone nearby that the engine knows is swept once, under the name its link fetches back; a browser connected directly is not', async () => {
  const w = world('one'), phone = place({ del: false });
  const A = await open(mk(), w, { live: async () => [{ uri: 'nearby:aaaa', carrier: phone.carrier }] });
  await A.share({ routes: [U('one')] }); await quiet(A);
  const probes = phone.log.filter(([op, n]) => op === 'put' && n.startsWith('blob/'));
  assert.equal(probes.length, 1, JSON.stringify(phone.log.map((x) => x.slice(0, 2))));
  assert.equal(probes[0][2], BUCKETS[0]);
  assert.ok(phone.log.some(([op, n]) => op === 'get' && n === probes[0][1]), 'and it was read back under that name');
  await A.syncOnce(); await quiet(A);
  assert.equal(phone.log.filter(([op, n]) => op === 'put' && n.startsWith('blob/')).length, 1, 'once');
  assert.equal(A.placeCare.memory.latest().find((r) => r.label.startsWith('nearby')).class, 'fast');
  assert.deepEqual(placesOf([{ uri: 'webrtc:x', raw: phone.carrier, live: true, direct: true }]), []);
});

test('6. a place that appears later, added on another device, is swept once by this device too', async () => {
  const w = world('one', 'two'), A = await open(mk(), w);
  A.append('ws+', { id: 'w1', name: 'Shared' });
  const link = await A.share({ routes: [U('one')] }); await A.settle(); await A.syncOnce(); await quiet(A);
  const G = await open(mk(), w, { join: link });
  await G.syncOnce(); await quiet(G);
  assert.equal(w.at('one').canaries(), 2, 'each device sweeps for itself');
  await A.addRoute(U('two')); await quiet(A); await A.settle(); await A.syncOnce();
  assert.equal(w.at('two').canaries(), 1);
  for (let i = 0; i < 3; i++) { await G.syncOnce(); await quiet(G); }
  assert.equal(w.at('two').canaries(), 2, 'the joined device learned of it and swept it once');
});

test('7. what was found stays on this device: nothing in the log, nothing another device receives, no address or token kept', async () => {
  const w = world('one', 'two'), A = await open(mk(), w);
  A.append('ws+', { id: 'w1', name: 'Shared' });
  const link = await A.share({ routes: [U('one')] }); await A.settle(); await A.syncOnce(); await quiet(A);
  const before = A.raw().length;
  A.placeSignedIn(U('one')); await quiet(A);
  await A.settle();
  assert.equal(A.raw().length, before, 'a sweep weaves nothing');
  const kept = new TextDecoder().decode(await A._store.getSecret('sweep'));
  assert.ok(kept.includes('"fast"'), 'the readings are a secret of this device\'s store');
  assert.ok(!kept.includes('token-one'), 'and hold no token');
  assert.ok(!JSON.stringify(A.raw()).includes('"fast"'));
  const silent = world('one'); silent.places.set(U('one'), w.at('one'));
  const G = await open(mk(), silent, { join: link, placeCare: false });
  await G.syncOnce();
  assert.equal(await G._store.getSecret('sweep'), null, 'another device has none of it');
});

test('8. off unless asked for: a space opened without placeCare sweeps nothing', async () => {
  const w = world('one'), A = await open(mk(), w, { placeCare: false });
  await A.share({ routes: [U('one')] }); await A.syncOnce();
  assert.equal(A.placeCare, null); assert.equal(w.at('one').canaries(), 0);
  A.placeSignedIn(U('one')); assert.equal(w.at('one').canaries(), 0);
});

test('9. the app asks for it', () => {
  const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
  assert.ok(page.includes('placeCare:true'), 'index.html opens its space with placeCare on');
  assert.ok(page.includes('ENGINE.placeSignedIn(r.uri)') && page.includes('ENGINE.placeSignedIn({places})'), 'and tells it of a sign-in');
});
