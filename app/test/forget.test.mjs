// Machine traces leave memory, and nothing else (forget.mjs, core.thin): a head another head of the same writer has passed, or one under a key that is no longer the space's; the steps of a finished
// automation run once a later run of the same trigger has finished too (never its $done, a step that sent something out, or a model's prompt and answer, which a person may read); a signature once everything it names has gone. Each leaves a stand-in
// { gone, id, cell, at, seen }, so the order of what stays does not move. The bytes on the device are not touched: opened again with forgetting off, everything is there.
// What would show it wrong: something a person made is let go; the order moves; the page differs from the page with nothing let go; the disk lost anything; a device joining later lacks anything.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as A from '../vendor/pharos/access.mjs';
import * as HK from '../hyphae/kinds.mjs';
import * as K from '../kinds.mjs';
import { forgettable } from '../forget.mjs';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
const opened = []; let relay;
after(async () => { for (const s of opened) { try { s.close(); } catch (e) { /* closed */ } } await relay?.close().catch(() => {}); });
const stores = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const open = async (x = {}) => { const s = await openSpace({ name: 'Foldbase', ...stores(), cells, autosync: false, syncMs: 3_600_000, ...x }); opened.push(s); return s; };
const write = async (s, op, b) => { const e = s.append(op, b); await s.settle(); return e; };
const ids = (l) => l.map((e) => e.id);
const page = (s, skip = new Set()) => s.view().filter((v) => !skip.has(v.id)).map((v) => JSON.stringify([v.id, v.op, v.body, v.of, v.ok]));
const MADE_BY_A_PERSON = new Set(['ws', 'doc', 'chat', 'retract', 'capability', 'tomb', 'rekey', 'cell-set', 'blk', 'blk-set', 'file', 'row']);

let world = null;
async function made() {
  if (world) return world;
  relay = await startRelay({ port: 0 }); const route = `relay:${relay.url}`, st = stores();
  const a = await open(st); await write(a, 'ws+', { id: 'w1', name: 'db' });
  const link = await a.deviceLink({ routes: [route], name: 'b' }); await a.syncOnce();
  const b = await open({ join: link });
  const sync = async () => { for (let i = 0; i < 2; i++) for (const s of [a, b]) { await s.settle(); await s.syncOnce(); } };
  await sync();
  for (let i = 0; i < 6; i++) { await write(a, 'doc+', { id: `d${i}`, ws: 'w1', title: `note ${i}`, kind: 'note' }); await write(b, 'chat+', { id: `c${i}`, title: `chat ${i}` }); await sync(); }
  for (let r = 0; r < 3; r++) {
    await write(a, 'auto-run+', { id: `r${r}`, auto: 'x', triggerId: 't', ts: 1000 + r });
    await write(a, 'auto-node+', { run: `r${r}`, node: 'think', type: 'model', ok: true, output: { text: `answer ${r}` } });
    await write(a, 'auto-node+', { run: `r${r}`, node: 'parse', type: 'json', ok: true, output: { data: { n: r } } });
    await write(a, 'auto-node+', { run: `r${r}`, node: 'out', type: 'send', ok: true, output: { sent: [{ place: 'usb', as: 'tax.pdf', key: `k${r}`, digest: 'd' }] } });
    await write(a, 'auto-node+', { run: `r${r}`, node: '$done', ok: true });
  }
  await write(a, 'chat+', { id: 'last', title: 'after the runs' }); await sync();
  world = { a, b, st, route, sync };
  return world;
}

test('traces leave stand-ins in memory; nothing a person made goes; what stays is in the order of the whole log', async () => {
  const { a } = await made(), h = a._handle, trail = core.trail(h), whole = new Map(core.awake(h).map((e) => [e.id, e])), gone = trail.filter((e) => e.gone);
  assert.ok(gone.length > 0, 'something was let go');
  const kinds = new Set(gone.map((e) => whole.get(e.id).kind));
  assert.ok(kinds.has('ack'), 'old heads went'); assert.ok(kinds.has('auto-node'), 'old steps went');
  for (const k of kinds) assert.ok(['ack', 'auto-node', 'signature'].includes(k), `${k} is not a trace`);
  for (const e of gone) { const w = whole.get(e.id); assert.ok(!MADE_BY_A_PERSON.has(w.kind)); assert.deepEqual(Object.keys(e).sort(), ['addr', 'at', 'basis', 'body', 'by', 'cell', 'gone', 'id', 'kind', 'of', 'seen', 'v']); assert.equal(e.at, w.at); assert.equal(e.cell, w.cell); }
  const steps = [...whole.values()].filter((e) => e.kind === 'auto-node'), goneIds = new Set(ids(gone));
  for (const s of steps) { const r = s.body.run, kept = !goneIds.has(s.id); if (r === 'r2' || s.body.node === '$done' || s.body.type === 'send' || s.body.type === 'model') assert.ok(kept, `${r} ${s.body.node} stays`); else assert.ok(!kept, `${r} ${s.body.node} goes`); }
  const heads = [...whole.values()].filter((e) => e.kind === 'ack'), newest = new Map();
  for (const e of heads) { const k = `${e.by}|${e.body.epoch}`; if (!newest.has(k) || e.body.seq > newest.get(k).body.seq) newest.set(k, e); }
  for (const e of newest.values()) assert.ok(!goneIds.has(e.id), 'the newest head of each writer stays');
  assert.ok(core.entries(h).every((e) => !e.gone), 'entries() never gives a stand-in');
  assert.ok(a.view().every((v) => !goneIds.has(v.id)), 'nor does the page');
});

test('the disk is untouched: opened again with forgetting off, every entry is there whole, in the same order, and the page is the same less the traces', async () => {
  const { a, st } = await made(), trail = ids(core.trail(a._handle)), gone = new Set(ids(core.trail(a._handle).filter((e) => e.gone))), shown = page(a);
  await a._store.flush(); a.close();
  process.env.NO_FORGET = '1';
  let o; try { o = await open(st); } finally { delete process.env.NO_FORGET; }
  const all = core.trail(o._handle);
  assert.ok(all.every((e) => !e.gone), 'nothing on disk is a stand-in');
  assert.deepEqual(ids(all), trail, 'the same entries in the same order');
  assert.deepEqual(page(o, gone), shown, 'the page is the same, less the traces');
  o.close();
  const again = await open(st); assert.deepEqual(ids(core.trail(again._handle)), trail, 'opened again with forgetting on: the same order'); assert.deepEqual(page(again), shown);
  world.a = again;
});

test('a device joining after forgetting gets the whole history, its pin verifies, and it can write', async () => {
  const { a, route } = await made(), link = await a.deviceLink({ routes: [route], name: 'late' }); await a.syncOnce();
  const n = await open({ join: link });
  for (let i = 0; i < 5; i++) { await n.syncOnce(); await a.syncOnce(); }
  const want = new Set(ids(core.trail(a._handle))), have = new Set(ids(core.trail(n._handle)));
  assert.deepEqual([...want].filter((id) => !have.has(id)), [], 'nothing is missing');
  const e = await write(n, 'chat+', { id: 'late', title: 'from the late device' }); assert.ok(e.id);
});

test('core: two devices given the log in different orders, letting go as they go, end the same; a year away brings nothing back', async () => {
  const { a } = await made(), raw = core.awake(a._handle), kinds = HK.kindTable(HK.HYPHAE_KINDS, K.APP_KINDS), roots = { [a.rootPub]: true };
  const fresh = () => core.open('Foldbase', { writer: 'x', store: core.memoryStore(), frame: false }), full = fresh(); core.appendTo(full, 'x.phr', raw);
  const counted = new Set(A.verifyAccess(full, { roots }).counted), order = ids(core.trail(full));
  const prune = (h) => { const stood = new Set(core.trail(h).filter((e) => e.gone).map((e) => e.id)); core.thin(h, forgettable(core.entries(h), { kinds: { ...kinds, goneBefore: (id) => stood.has(id) }, counted })); };
  const ended = fresh(); core.appendTo(ended, 'x.phr', raw); prune(ended); const stay = ids(core.entries(ended));
  assert.ok(stay.length < raw.length, 'something goes');
  const rng = (s) => () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let seed = 1; seed <= 4; seed++) {
    const R = rng(seed), h = fresh(), left = raw.slice();
    while (left.length) { const n = 1 + Math.floor(R() * 60), part = []; for (let i = 0; i < n && left.length; i++) part.push(...left.splice(Math.floor(R() * left.length), 1)); core.appendTo(h, 'x.phr', part); if (R() < 0.7) prune(h); }
    prune(h); assert.deepEqual(ids(core.trail(h)), order, `seed ${seed}: the order of the whole log`); assert.deepEqual(ids(core.entries(h)), stay, `seed ${seed}: the same kept`);
  }
  const back = fresh(); core.appendTo(back, 'x.phr', raw); prune(back); core.appendTo(back, 'old.phr', raw); prune(back);
  assert.deepEqual(ids(core.entries(back)), stay); assert.deepEqual(ids(core.trail(back)), order);
});

test('core: another writer cannot make a head go, and a kind that says nothing, or is unknown, stays', async () => {
  const { a } = await made(), raw = core.awake(a._handle), kinds = HK.kindTable(HK.HYPHAE_KINDS, K.APP_KINDS);
  const head = raw.filter((e) => e.kind === 'ack').at(-1), fake = { ...head, by: 'guest.ffffffff.zz', body: { ...head.body, seq: 999999 }, seen: [head.id] }; delete fake.id; fake.id = core.entryId(fake);
  const odd = { ...head, kind: 'from-the-future', addr: 'q', seen: [] }; delete odd.id; odd.id = core.entryId(odd);
  const all = [...raw, fake, odd], gone = forgettable(all, { kinds, counted: new Set(ids(all)) });
  assert.ok(!gone.has(head.id), 'a greater number from another writer does not make a head go');
  assert.ok(!gone.has(odd.id) && !gone.has(fake.id));
  for (const e of all) if (gone.has(e.id)) assert.ok(['ack', 'auto-node', 'signature'].includes(e.kind), e.kind);
});
