// When the sweep runs by itself (app/place-care.mjs), over the REAL engine and stand-in places: in-process shelves that keep to the carrier contract and remember what they were asked.
// Nothing here calls a real provider. A CANARY is told from sync traffic by its shape: one name put, read back, and taken away again (sync never deletes what it put).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { placesOf, wordsFor } from '../place-care.mjs';
import { detailsHtml, JARGON } from '../network-ui.mjs';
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

// ---- what the person is told (the round trip is the same one; these are its words, and where they appear) ----
/** a place added to a space that already has a good one, misbehaving in one way; resolves to what the person heard and what the space then says of it */
async function addOne(make) {
  const w = world('good', 'new'), bad = w.at('new'), real = { ...bad.carrier };
  make(bad.carrier, real);
  const A = await open(mk(), w), heard = [];
  A.onPlaceChecked((x) => heard.push(x));
  await A.share({ routes: [U('good')] }); await quiet(A);
  assert.deepEqual(heard, [], 'the sweep at first start was not asked for, so it interrupts nobody');
  await A.addRoute(U('new')); await quiet(A);
  return { A, heard, row: A.routeList().find((r) => r.uri === U('new')) };
}
const fails = (status) => async () => { throw Object.assign(new Error(`status ${status}`), { status }); };

test('10. a place that gives back other bytes: the person is told so in one line, and the line stays beside the place', async () => {
  const { heard, row } = await addOne((c, real) => { c.get = async (n) => { const b = await real.get(n); return b && b.map((x) => x ^ 0xff); }; });
  assert.equal(heard.length, 1); assert.equal(heard[0].uri, U('new')); assert.equal(heard[0].class, 'lying');
  assert.equal(heard[0].words, 'new.example gave back something different from what it was given. Don\u2019t count on it to keep anything.');
  assert.deepEqual(row.check, { class: 'lying', words: heard[0].words });
});

test('11. a place that says yes and keeps nothing: told that it took a copy and then did not have it', async () => {
  const { heard } = await addOne((c) => { c.putNew = async () => {}; });
  assert.deepEqual(heard.map((x) => [x.class, x.words]), [['lying', 'new.example took a copy and then did not have it. Don\u2019t count on it to keep anything.']]);
});

test('12. full, owner-only and refused each have their own line', async () => {
  const full = await addOne((c) => { c.putNew = fails(507); });
  assert.deepEqual(full.heard.map((x) => x.words), ['new.example is full, so it can\u2019t keep a copy.']);
  const owner = await addOne((c) => { c.putNew = fails(403); });
  assert.deepEqual(owner.heard.map((x) => x.words), ['new.example only takes copies from its owner.']);
  const no = await addOne((c) => { c.putNew = fails(500); });
  assert.deepEqual(no.heard.map((x) => x.words), ['new.example would not take a copy.']);
  for (const x of [full, owner, no]) assert.ok(x.row.check && x.row.check.words === x.heard[0].words);
});

test('13. a place that does not answer is told once and not pinned to the row: whether it answers is already shown, live', async () => {
  const { heard, row } = await addOne((c) => { for (const k of ['list', 'get', 'putNew', 'del']) c[k] = async () => { throw new TypeError('fetch failed'); }; });
  assert.deepEqual(heard.map((x) => [x.class, x.words]), [['unreachable', 'new.example did not answer, so it could not be checked.']]);
  assert.equal(row.ok, false); assert.equal(row.check, undefined);
});

test('14. a place that holds what it is given: nothing to say, nothing on the row; and a later round trip that comes back right takes the line away', async () => {
  const fine = await addOne(() => {});
  assert.deepEqual(fine.heard.map((x) => [x.class, x.words]), [['fast', '']]); assert.equal(fine.row.check, undefined);
  let broken = true;
  const was = await addOne((c, real) => { c.putNew = async (n, b) => { if (broken) throw Object.assign(new Error('full'), { status: 507 }); return real.putNew(n, b); }; });
  assert.equal(was.row.check.class, 'full');
  broken = false; was.A.placeSignedIn(U('new')); await quiet(was.A);
  assert.equal(was.A.routeList().find((r) => r.uri === U('new')).check, undefined);
});

test('15. the line reaches the network window, and uses none of the words that window avoids', async () => {
  const { A } = await addOne((c) => { c.putNew = fails(507); });
  const s = A.networkSummary(), html = detailsHtml(s, {});
  assert.equal(s.plan.places.find((p) => p.uri === U('new')).check.class, 'full');
  assert.ok(html.includes('new.example is full'), html.slice(0, 400));
  const lines = ['absent-after-write', 'name-taken', 'other-bytes'].map((why) => wordsFor({ class: 'lying', why }, 'It')).concat(['owner-key', 'no-pass', 'too-large'].map((why) => wordsFor({ class: 'refused', why }, 'It')), wordsFor({ class: 'full' }, 'It'), wordsFor({ class: 'unreachable' }, 'It'));
  for (const line of lines) { assert.ok(line, 'every way of not holding has a line'); const words = line.toLowerCase().split(' ').map((x) => [...x].filter((ch) => ch >= 'a' && ch <= 'z').join('')); for (const bad of JARGON) assert.ok(!words.includes(bad), `"${bad}" in: ${line}`); }
  assert.equal(wordsFor({ class: 'fast' }, 'It'), ''); assert.equal(wordsFor({ class: 'slow' }, 'It'), '');
});

test('16. the page listens: what the round trip found is put to the person, and both place lists show the standing line', () => {
  const page = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
  assert.ok(page.includes('ENGINE.onPlaceChecked(x=>{NETC={};render();if(x.words)alert(x.words);})'));
  assert.equal(page.split('esc(r.check.words)').length - 1, 2, 'the Backup list and the bridge row');
});
