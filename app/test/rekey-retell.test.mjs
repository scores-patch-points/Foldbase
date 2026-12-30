// A device that stayed but has not heard of a key change looks only in the box of the key it holds. A relay may keep that box in memory only, and lets
// go of a box nobody touches for 90 days, so the change has to be there again when the device comes back. And putting it there again must give a removed
// device, which holds that key too, nothing: not the new key, not anything written since.
// What would show it wrong: a returning device that does not read what was written, or whose own writing does not arrive; a removed device that does.
import { test, after, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as N from '../net.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const RealDate = Date, DAY = 86400e3; let offset = 0;
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
beforeEach(() => { offset = 0; });
after(() => { globalThis.Date = RealDate; });

const spaces = [], relays = [];
afterEach(async () => { for (const s of spaces.splice(0)) s.close(); for (const r of relays.splice(0)) await r.close(); });
const open = async (x = {}) => { const s = await openSpace({ name: 'x', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000, ...x }); spaces.push(s); return s; };
const sync = async (...s) => { for (let i = 0; i < 4; i++) for (const x of s) { await x.settle(); await x.syncOnce(); } };
const say = async (s, id) => { s.append('row+', { tb: 't1', id }); await s.settle(); };
const sees = (s, id) => s.view().some((e) => e.op === 'row+' && e.body.id === id && e.ok);
const shareOf = async (s) => JSON.parse(new TextDecoder().decode(await s._store.getSecret('share')));
const startOn = async (port) => { const r = await startRelay({ port }); relays.push(r); return r; };

/** a maker and `n` members, all in step over `count` relays; each member keeps its storage, so it can be shut and opened again */
async function room(n = 1, count = 1) {
  const rs = []; for (let i = 0; i < count; i++) rs.push(await startOn(0));
  const maker = await open();
  maker.append('ws+', { id: 'w1', name: 'First' }); maker.append('tb+', { id: 't1', ws: 'w1', name: 'T1' }); await maker.settle();
  const link = await maker.share({ routes: rs.map((r) => `relay:${r.url}`) });
  const members = [];
  for (let i = 0; i < n; i++) { const at = { backend: B.memoryBackend(), blobBackend: B.memoryBackend() }, s = await open({ join: link, ...at }); members.push({ s, at, pub: s.devicePub }); }
  await sync(maker, ...members.map((m) => m.s), maker);
  return { rs, maker, members, link };
}
/** every relay comes back where it was, holding nothing */
const restart = async (rs) => { for (let i = 0; i < rs.length; i++) { const port = rs[i].server.address().port; await rs[i].close(); relays.splice(relays.indexOf(rs[i]), 1); rs[i] = await startOn(port); } };
/** everything on the relay that somebody can read who holds this key and nothing else, as text */
async function readWith(relay, key) {
  const raw = Object.assign(N.httpCarrier(relay.url, { spaceKey: key }), { routeUri: relay.url });
  const c = N.segmentCarrier(raw, await N.importKey(key), 'test', N.nameSealer(key));
  let out = '';
  for (const n of await c.list()) { const b = await c.get(n); if (b) out += Buffer.from(b).toString('utf8'); }
  return out;
}
/** the returning device reads what was written without it, and what it wrote while stranded reaches the maker */
async function caughtUp(maker, at, ids, stranded = 'written while stranded') {
  const back = await open(at);
  await say(back, stranded); await sync(back, maker, back, maker);
  for (const id of ids) assert.ok(sees(back, id), `the returning device reads "${id}"`);
  assert.ok(sees(maker, stranded), 'what it wrote reaches the maker');
  assert.equal((await shareOf(back)).key, (await shareOf(maker)).key);
  return back;
}

test('two relays, both restart before a device has read the change: it still follows it', async () => {
  const { rs, maker, members: [M] } = await room(1, 2);
  M.s.close();
  await maker.rotateKeys(); await say(maker, 'after the change'); await sync(maker);
  await restart(rs); await sync(maker);
  await caughtUp(maker, M.at, ['after the change']);
});

test('the maker stays open and notices the relay came back empty, without waiting out the hour', async () => {
  const { rs, maker, members: [M] } = await room();
  M.s.close();
  await maker.rotateKeys(); await sync(maker);   // the change is found in place, so the hour starts
  await restart(rs);
  await say(maker, 'after the restart'); await sync(maker);
  await caughtUp(maker, M.at, ['after the restart']);
});

test('away 95 days over several changes, with the relay sweeping idle boxes: it follows them all', async () => {
  const { rs: [relay], maker, members: [M] } = await room();
  M.s.close();
  await maker.rotateKeys(); await say(maker, 'first'); await sync(maker);
  offset += 31 * DAY; await maker.rotateKeys(); await say(maker, 'second'); await sync(maker);
  offset += 95 * DAY; relay.sweep(); await say(maker, 'third'); await sync(maker);
  await caughtUp(maker, M.at, ['first', 'second', 'third']);
});

test('a change already handed over is not put again while it is still there', async () => {
  const { rs: [relay], maker, members: [M] } = await room();
  M.s.close();
  await maker.rotateKeys(); await sync(maker);
  const count = () => [...relay.boxes.values()].reduce((n, b) => n + b.size, 0), settled = count();
  for (let i = 0; i < 3; i++) { offset += 2 * 3_600_000; await sync(maker); }
  assert.equal(count(), settled);
});

test('a removed device gets no new key and reads nothing new from the record put again; the device that stayed catches up', async () => {
  const { rs, maker, members: [K, L] } = await room(2);
  const key = (await shareOf(K.s)).key;
  K.s.close(); L.s.close();
  assert.ok((await readWith(rs[0], key)).includes('First'), 'control: the old key reads what was written while everyone belonged');
  assert.equal((await maker.removeDevices([L.pub])).removed, 1);
  await say(maker, 'secret after removal'); await sync(maker);
  const next = (await shareOf(maker)).key;
  await restart(rs); offset += 95 * DAY; await sync(maker);
  const old = await readWith(rs[0], key);
  assert.ok(old.includes('rekey:'), 'control: the change is in the old box again');
  assert.ok(!old.includes('secret after removal'));
  assert.ok(!old.includes('First'), 'nothing of what was written before is put there again either');
  const out = await open(L.at); await sync(out, maker, out);
  assert.ok(!sees(out, 'secret after removal'));
  assert.notEqual((await shareOf(out)).key, next);
  assert.ok(!(await shareOf(out)).oldKeys?.includes(next));
  assert.equal(out.report().share.removed, true, 'it learns that it is out');
  await caughtUp(maker, K.at, ['secret after removal']);
});

test('removed after an earlier change it never read: following the record gets it no further than it had belonged', async () => {
  const { rs, maker, members: [K, L] } = await room(2);
  L.s.close();
  await maker.rotateKeys(); await sync(maker, K.s, maker);
  assert.equal((await maker.removeDevices([L.pub])).removed, 1);
  await say(maker, 'secret after removal'); await sync(maker, K.s, maker);
  const next = (await shareOf(maker)).key;
  await restart(rs); offset += 2 * 3_600_000; await sync(maker);
  const out = await open(L.at); await sync(out, maker, out, maker, out);
  assert.ok(!sees(out, 'secret after removal'));
  assert.notEqual((await shareOf(out)).key, next);
  assert.equal(out.report().share.removed, true);
});

// Found while testing the above: a pass that took something in and then found every route failing left it unjudged, and it stayed so.
test('what a pass took in is judged even when the route fails straight afterwards', async () => {
  const { maker, members: [M] } = await room(1, 2);
  // a pass lists each route once, so what it asks of them after the row is in is to take what each lacks and the other has
  const names = (r) => new Set([...r.boxes.values()].flatMap((m) => [...m.keys()])), [one, two] = relays.slice(-2), since = (r, had) => new Set([...names(r)].filter((x) => !had.has(x))), lose = (r, gone) => { let n = 0; for (const m of r.boxes.values()) for (const k of [...m.keys()]) if (gone.has(k)) { m.delete(k); n++; } return n; };
  const at0 = names(one); await say(maker, 'arrives as the route fails'); await sync(maker); const first = since(one, at0), at1 = names(two);
  await say(maker, 'beside it'); await sync(maker); const second = since(two, at1);
  assert.ok(lose(one, first) > 0 && lose(two, second) > 0, 'control: each lacks something');
  const real = globalThis.fetch, here = () => M.s.raw().some((e) => e.kind === 'row' && e.body.id === 'arrives as the route fails');
  let failed = 0;
  globalThis.fetch = (...a) => (here() ? (failed++, Promise.reject(new TypeError('gone'))) : real(...a));
  let r; try { r = await M.s.syncOnce(); } finally { globalThis.fetch = real; }
  assert.equal(r.error, 'every route failed', 'control: the pass did fail, after the row had arrived');
  assert.ok(failed > 0 && here());
  assert.ok(sees(M.s, 'arrives as the route fails'));
});
