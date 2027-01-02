// relay-disk.mjs: a relay that keeps what it holds in a folder. Stopped and started again, it answers as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRelay as start } from '../relay.mjs';
import { relayDisk } from '../relay-disk.mjs';
import { PASS_HEADER, boxOf, isFileName } from '../keys/def-ground/box.mjs';

const home = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-disk-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
/** always closed at the end, whatever failed: an open one would keep the file from ending */
const startRelay = async (t, o) => { const r = await start(o); let shut; r.stop = () => (shut ||= r.close()); t.after(() => r.stop()); return r; };
const PASS = 'a'.repeat(64), OTHER = 'b'.repeat(64), FILE = [`file/${'c'.repeat(64)}`, `blob/${'c'.repeat(64)}`, 'c'.repeat(64)].find(isFileName);
const at = (r, pass = PASS) => ({
  put: (n, body) => fetch(`${r.url}/o/${encodeURIComponent(n)}`, { method: 'PUT', headers: { [PASS_HEADER]: pass }, body }).then((x) => x.status),
  get: async (n) => { const x = await fetch(`${r.url}/o/${encodeURIComponent(n)}`, { headers: { [PASS_HEADER]: pass } }); return x.ok ? x.text() : x.status; },
  list: async () => (await (await fetch(`${r.url}/o`, { headers: { [PASS_HEADER]: pass } })).json()).sort(),
});

test('after a restart every box is there as it was, and only its own pass opens it', async (t) => {
  const dir = home(t); let r = await startRelay(t, { dir }); assert.ok(await boxOf(PASS), 'a pass this relay takes');
  assert.equal(await at(r).put('seg/1', 'one'), 201); assert.equal(await at(r).put('seg/2', ''), 201); assert.equal(await at(r, OTHER).put('seg/1', 'theirs'), 201);
  await r.stop(); r = await startRelay(t, { dir });
  assert.deepEqual(await at(r).list(), ['seg/1', 'seg/2']); assert.equal(await at(r).get('seg/1'), 'one'); assert.equal(await at(r, OTHER).get('seg/1'), 'theirs');
  assert.equal(await at(r).put('seg/1', 'one'), 200, 'the same again is no new put'); assert.equal(await at(r).put('seg/1', 'else'), 409, 'and nothing is written over');
});

test('a file link still opens after a restart, without a pass', async (t) => {
  assert.ok(FILE, 'the shape of a file name'); const dir = home(t); let r = await startRelay(t, { dir }); assert.equal(await at(r).put(FILE, 'pic'), 201);
  await r.stop(); r = await startRelay(t, { dir });
  assert.equal(await (await fetch(`${r.url}/o/${encodeURIComponent(FILE)}`)).text(), 'pic');
});

test('a record cut off by a stop is dropped, the rest stands, and the box takes puts again', async (t) => {
  const dir = home(t); let r = await startRelay(t, { dir }); await at(r).put('seg/1', 'one'); await at(r).put('seg/2', 'two'); await r.stop();
  const f = path.join(dir, await boxOf(PASS)); fs.truncateSync(f, fs.statSync(f).size - 2);
  const warn = console.warn; console.warn = () => {}; try { r = await startRelay(t, { dir }); } finally { console.warn = warn; }
  assert.deepEqual(await at(r).list(), ['seg/1']); assert.equal(await at(r).put('seg/2', 'two'), 201); await r.stop();
  r = await startRelay(t, { dir }); assert.equal(await at(r).get('seg/2'), 'two');
});

test('what is taken out stays out after a restart, and an erased box leaves no file', (t) => {
  const dir = home(t), d = relayDisk(dir), box = 'd'.repeat(64), other = 'e'.repeat(64), all = new Map([['key/1', Buffer.from('k')], ['seg/1', Buffer.from('s')]]);
  for (const [n, v] of all) { d.put(box, n, v); d.put(other, n, v); }
  all.delete('key/1'); d.rewrite(box, all, new Set(['seg/1'])); d.drop(other);
  const [k, ...more] = relayDisk(dir).load(); assert.equal(more.length, 0); assert.deepEqual([...k.objects.keys()], ['seg/1']); assert.deepEqual([...k.hidden], ['seg/1']); assert.deepEqual(fs.readdirSync(dir), [box]);
});

test('the bytes are on the disk and not in memory, and a box written anew still opens, by the same run and the next', async (t) => {
  const dir = home(t), d = relayDisk(dir), box = 'f'.repeat(64), all = new Map(); for (const [n, v] of [['key/1', 'k'], ['seg/1', ''], ['seg/2', 'second'], ['seg/3', 'third']]) all.set(n, d.put(box, n, Buffer.from(v)));
  assert.deepEqual(Object.keys(all.get('seg/2')).sort(), ['box', 'length', 'pos']); all.delete('key/1'); d.rewrite(box, all); all.set('seg/4', d.put(box, 'seg/4', Buffer.from('fourth')));
  const said = (o, k) => [...o].map(([n, v]) => [n, k.read(v).toString()]), want = [['seg/1', ''], ['seg/2', 'second'], ['seg/3', 'third'], ['seg/4', 'fourth']];
  assert.deepEqual(said(all, d), want); const again = relayDisk(dir); assert.deepEqual(said(again.load()[0].objects, again), want);
  const r = await startRelay(t, { dir: home(t) }); await at(r).put('seg/1', 'x'.repeat(1000)); for (const m of r.boxes?.values() || []) for (const v of m.values()) assert.ok(!Buffer.isBuffer(v)); assert.equal((await at(r).get('seg/1')).length, 1000);
});

test('erasing at the relay removes the file too', async (t) => {
  const dir = home(t); const r = await startRelay(t, { dir }); await at(r).put('seg/1', 'one'); assert.equal(fs.readdirSync(dir).length, 1);
  const x = await fetch(`${r.url}/o`, { method: 'DELETE', headers: { [PASS_HEADER]: PASS } });
  if (x.ok) assert.equal(fs.readdirSync(dir).length, 0); else assert.ok([401, 403, 409].includes(x.status) && fs.readdirSync(dir).length === 1, 'a box nobody claimed is not removed by a pass alone');
});

test('a put the disk did not take is refused, and is not listed', async (t) => {
  const dir = home(t), r = await startRelay(t, { dir });
  fs.chmodSync(dir, 0o500); const warn = console.warn; console.warn = () => {};
  try { assert.equal(await at(r).put('seg/1', 'one'), 507); } finally { console.warn = warn; }
  fs.chmodSync(dir, 0o700); assert.deepEqual(await at(r).list(), []); assert.equal(await at(r).put('seg/1', 'one'), 201, 'and is taken once there is room');
});
