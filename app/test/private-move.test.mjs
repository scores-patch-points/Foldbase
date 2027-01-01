// Messages going from a Foldbase into its private area (private-move.mjs). What is attacked: one lost, one doubled, a time changed, a talk that no longer works after it, and anything taken out that was not read back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as P from '../private-area.mjs';
import * as M from '../private-move.mjs';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import { pairs } from '../pairs.mjs';
import { deadSet } from '../history.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')), stops = []; after(async () => { for (const s of stops.reverse()) try { await s(); } catch { /* closed */ } });
const open = async () => { const s = await openSpace({ name: 'Work', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); stops.push(() => s.close()); return s; }, area = async () => { const a = await P.make({ space: 'Work', first: '', second: 'thirty geese cross my roof', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, iterations: 1000, autosync: false }); stops.push(() => a.close()); return a; };
const relay = await startRelay({ port: 0 }); stops.push(() => relay.close()); const talk = (s) => { const t = pairs(s, { routes: () => [`relay:${relay.url}`], base: () => 'https://foldbase.org/', WS: null }); stops.push(() => t.close()); return t; }, said = (t, id) => t.list().pairs.find((p) => p.id === id).messages.map((m) => (m.mine ? '>' : '<') + m.x);

test('a talk and the radio go over whole, and the talk goes on from there', async () => {
  const s = await open(), o = await open(), A = talk(s), O = talk(o), { link } = await A.invite({ name: 'Bo', me: 'Al' }), id = await O.accept(await O.look(link), { me: 'Bo' }); await A.tick();
  await O.send(id, 'hello'); await O.tick(); await A.tick(); await A.send(id, 'hi yourself'); await A.tick(); await O.tick(); await A.tick(); const at = A.list().pairs[0].messages.map((m) => m.at);
  s.append('mesh+', { id: 'm1', peer: 'n:' + 'a1'.repeat(32), x: 'on the ridge', hops: 1 }); s.append('ws+', { id: 'w', name: 'a table' }); const gone = s.append('mesh+', { id: 'm2', peer: 'n:' + 'a1'.repeat(32), x: 'thrown away', hops: 1 }); s.append('retract', { of: gone.id, why: 'delete' }); await s.settle(); const ts = s.view().find((e) => e.body.id === 'm1').ts;
  const a = await area(), n = M.counted(s), r = await M.copy(s, a); assert.equal(n, 3); assert.equal(r.here, r.all); const again = await M.copy(s, a); assert.equal(again.here, r.all); assert.equal(a.view().filter((e) => M.MOVES.includes(e.op)).length, r.all, 'nothing twice');
  assert.ok(!JSON.stringify(a.view()).includes('thrown away')); assert.ok(!JSON.stringify(a.view()).includes('a table')); assert.equal(a.view().find((e) => e.op === 'mesh+').body.was, ts); A.close();
  const N = talk(a); assert.deepEqual(said(N, id), ['<hello', '>hi yourself']); assert.deepEqual(N.list().pairs[0].messages.map((m) => m.at), at); await O.send(id, 'are you still there?'); await O.tick(); await N.tick(); await N.send(id, 'yes, over here'); await N.tick(); await O.tick(); assert.deepEqual(said(N, id).slice(2), ['<are you still there?', '>yes, over here']); assert.equal(said(O, id).at(-1), '<yes, over here');
  assert.ok(!JSON.stringify(s.view()).includes('still there?'), 'what came after is not in the Foldbase');
});
test('only what was read back is taken out', async () => {
  const s = await open(); for (let i = 0; i < 6; i++) s.append('mesh+', { id: 'k' + i, peer: 'n:' + 'b2'.repeat(32), x: 'word ' + i, hops: 0 }); await s.settle();
  const a = await area(), lossy = new Proxy({}, { get: (_, k) => (k === 'view' ? () => a.view().filter((e) => !(e.body && e.body.id === 'k3')) : a[k]) }), r = await M.copy(s, lossy); assert.equal(r.all, 6); assert.equal(r.here, 5); assert.equal(await M.takeOut(s, r.ids), 1); const dead = deadSet(s.view()); assert.deepEqual(s.view().filter((e) => e.op === 'mesh+' && !dead.has(e.id)).map((e) => e.body.id), ['k3']);
});
test('an email goes over with what is attached, waits while a part of it is not here, and is not doubled', async () => {
  const a = await area(), te = new TextEncoder(), td = new TextDecoder(), file = crypto.getRandomValues(new Uint8Array(5000)), m = { eid: 'x', id: 'e1', box: 'in', from: 'cy@example.org', to: ['me@example.org'], subj: 'Supper', date: '2026-12-30T18:00:00Z', part: { h: 'f'.repeat(64), n: 3 }, att: [{ name: 'map.png', type: 'image/png', size: 5000, hash: 'a'.repeat(64), k: 'b'.repeat(64) }, { name: 'huge.mov', type: '', size: 9e8 }] };
  const words = async () => 'Supper is at six'; assert.equal(await M.takeMail(a, m, { words, bytes: async () => null }), false); assert.equal(a.view().filter((e) => e.op === 'mail+').length, 0); assert.equal(await M.takeMail(a, m, { words, bytes: async () => file }), true); assert.equal(await M.takeMail(a, m, { words, bytes: async () => file }), true);
  const l = a.view().filter((e) => e.op === 'mail+'); assert.equal(l.length, 1); const b = l[0].body; assert.equal(td.decode(await a.readSealed(b.part)), 'Supper is at six'); assert.deepEqual([...await a.readFile(b.att[0].part)], [...file]); assert.ok(!('hash' in b.att[0]) && !('k' in b.att[0]), 'nothing points back into the Foldbase'); assert.ok(!JSON.stringify(b).includes('Supper is at')); assert.equal(await M.takeMail(a, m, { words: async () => 'other words', bytes: async () => file }), false, 'not the same: not taken as brought');
});
