// A row belongs to whoever wrote it (whose.mjs, WHOSE-ROWS.md): with two and three real devices over a relay, one of them willing to write anything.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startRelay } from '../relay.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import * as I from '../vendor/pharos/identity-pure.mjs';
import * as H from '../history.mjs';
import { whose, asRead } from '../whose.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
core.configure({ cells }); I.usePure();
async function world(work, { phone = false } = {}) {
  const relay = await startRelay({ port: 0 }), opened = [];
  try {
    const open = async (extra = {}) => { const s = await openSpace({ holdEverything: true, cells, name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), autosync: false, retryMs: 20, ...extra }); opened.push(s); return s; };
    const A = await open(); A.append('ws+', { id: 'w1', name: 'W' }); A.append('tb+', { id: 't', ws: 'w1', name: 'T' }); A.append('fld+', { tb: 't', id: 'f', n: 'F', t: 'text' }); A.append('fld+', { tb: 't', id: 'g', n: 'G', t: 'text' });
    const link = await A.share({ routes: [`relay:${relay.url}`] }); await A.settle();
    const G = await open({ join: link }), X = await open({ join: link }), all = [A, G, X];
    const sync = async (who = all) => { for (let i = 0; i < 4; i++) for (const s of who) { await s.settle(); await s.syncOnce(); } };
    await sync();
    if (phone) { assert.equal(await A.verifyMember(G.devicePub, await G.myCode()), true); await A.markMine(G.devicePub); await A.settle(); await sync(); }
    await work({ A, G, X, all, sync, open, link });
  } finally { for (const s of opened) await s.close?.(); await relay.close(); }
}
const val = (s, rid, fid = 'f') => { const r = rows(s).find((x) => x.id === rid); return r ? r.v[fid] : undefined; };
const rows = (s) => { const dead = H.deadSet(s.view()), out = []; for (const e of s.view()) { if (dead.has(e.id)) continue; if (e.op === 'row+') out.push({ id: e.body.id, v: { ...e.body.v } }); if (e.op === 'rows+') for (const r of e.body.rows) out.push({ id: r.id, v: { ...r.v } }); if (e.op === 'cell=') { const r = out.find((x) => x.id === e.body.rid); if (r) r.v[e.body.fid] = e.body.v; } } return out; };
const row = (s, id, f) => s.append('row+', { tb: 't', id, v: { f } });
const set = (s, rid, v, more = {}) => s.append('cell=', { tb: 't', rid, fid: 'f', v, ...more });

test('a cell of another\'s row is suggested, not changed: used, dismissed, taken back', async () => world(async ({ A, G, X, all, sync }) => {
  row(A, 'a', '1'); row(G, 'g', '1'); await sync();
  set(G, 'a', '2'); set(A, 'g', '3'); set(G, 'g', '9'); await sync();
  for (const s of all) { assert.equal(val(s, 'a'), '1'); assert.equal(val(s, 'g'), '9'); assert.equal(s.suggestions().length, 2); }
  const to = (s) => s.suggestions().find((x) => x.forMe), from = (s) => s.suggestions().find((x) => x.mine);
  assert.equal(to(A).v, '2'); assert.equal(to(A).was, '1'); assert.equal(from(G).id, to(A).id); assert.equal(to(X), undefined);
  assert.throws(() => X.answerSuggestion(to(A).id, true), { code: 'NOT_YOURS' });
  A.answerSuggestion(to(A).id, true); G.answerSuggestion(to(G).id, false); await sync();
  for (const s of all) { assert.equal(val(s, 'a'), '2'); assert.equal(val(s, 'g'), '9'); assert.deepEqual(s.suggestions(), []); }
  set(X, 'a', '7'); set(X, 'a', '8'); await sync(); assert.equal(A.suggestions().length, 1); assert.equal(to(A).v, '8', 'one person, one suggestion for a cell: the latest');
  X.answerSuggestion(from(X).id); await sync(); for (const s of all) assert.deepEqual(s.suggestions(), []); assert.equal(val(A, 'a'), '2');
}));

test('the same value put again and again writes nothing, and going back to what is there takes it back', async () => world(async ({ A, G, sync }) => {
  row(A, 'a', '1'); await sync(); const e = set(G, 'a', '2'), n = G.raw().length;
  for (let i = 0; i < 5; i++) assert.equal(set(G, 'a', '2').id, e.id); assert.equal(G.raw().length, n);
  set(G, 'a', '1'); assert.deepEqual(G.suggestions(), []); const m = G.raw().length; for (let i = 0; i < 5; i++) set(G, 'a', '1'); assert.equal(G.raw().length, m);
}));

test('the owner hides a row from everybody but its writer; the writer deletes for everybody, and nobody brings it back', async () => world(async ({ A, G, X, all, sync }) => {
  const g = row(G, 'g', '1'), b = G.append('rows+', { tb: 't', rows: [{ id: 'g2', v: { f: '5' } }, { id: 'g3', v: {} }] }), c = set(G, 'g', '2'); await sync();
  const hid = A.append('retract', { of: g.id, why: 'delete' }); A.append('tomb+', { of: b.id, kind: 'rows' }); A.append('retract', { of: c.id, why: 'undo' }); await sync();
  assert.equal(val(G, 'g'), '2'); assert.equal(val(G, 'g2'), '5'); assert.deepEqual([...G.hiddenByOwner()].sort(), [g.id, b.id].sort());
  for (const s of [A, X]) { assert.equal(val(s, 'g'), undefined); assert.equal(val(s, 'g2'), undefined); assert.equal(s.hiddenByOwner().size, 0); }
  A.append('retract', { of: hid.id, why: 'restore' }); await sync(); for (const s of all) assert.equal(val(s, 'g'), '2', 'shown again, with its writer\'s words'); assert.deepEqual([...G.hiddenByOwner()], [b.id]);
  const del = G.append('retract', { of: g.id, why: 'delete' }); await sync(); for (const s of all) assert.equal(val(s, 'g'), undefined);
  A.append('retract', { of: del.id, why: 'restore' }); await sync(); for (const s of all) assert.equal(val(s, 'g'), undefined, 'a deleted row does not come back over its writer\'s head');
  G.append('retract', { of: del.id, why: 'undo' }); await sync(); for (const s of all) assert.equal(val(s, 'g'), '2');
}));

test('a program that writes what it likes: another\'s row id, an answer to its own suggestion, a column made later', async () => world(async ({ A, G, X, all, sync }) => {
  row(A, 'a', '1'); await sync();
  const s1 = set(X, 'a', 'bad'); set(X, 'a', '1', { met: [s1.id] }); X.append('row+', { tb: 't', id: 'a', v: { f: 'mine' } }); set(X, 'a', 'mine too'); set(A, 'a', '4'); await sync();
  for (const s of all) assert.deepEqual(rows(s).filter((r) => r.id === 'a').map((r) => r.v.f).sort(), ['4', 'mine too'], 'two rows, each as its own writer left it');
  X.append('cell=', { tb: 't', rid: 'a', fid: 'later', v: 'x' }); X.append('fld+', { tb: 't', id: 'later', n: 'L', t: 'text' }); await sync(); assert.equal(rows(A).find((r) => r.v.f === '4').v.later, undefined);
}));

test('a note a program keeps beside a row, in no column, is anybody\'s', async () => world(async ({ A, G, all, sync }) => {
  row(G, 'g', '1'); await sync(); A.append('cell=', { tb: 't', rid: 'g', fid: 'airtable-id', v: 'rec1' }); await sync();
  for (const s of all) { assert.equal(val(s, 'g', 'airtable-id'), 'rec1'); assert.deepEqual(s.suggestions(), []); }
}));

test('one person\'s own devices are one writer; others read the same once the row\'s device has said it over, and nothing in the log says why', async () => world(async ({ A, G, X, all, sync }) => {
  row(A, 'a', '1'); row(G, 'g', '1'); await sync();
  const c = set(G, 'a', '2'); set(A, 'g', '3'); assert.equal(val(G, 'a'), '2'); assert.equal(val(A, 'g'), '3'); await sync();
  for (const s of all) { assert.equal(val(s, 'a'), '2'); assert.equal(val(s, 'g'), '3'); assert.deepEqual(s.suggestions(), []); }
  const n = A.raw().length; await sync(); await sync(); assert.equal(A.raw().length, n, 'said once');
  G.append('retract', { of: c.id, why: 'undo' }); await sync(); for (const s of all) assert.equal(val(s, 'a'), '1', 'undone on the phone, undone everywhere');
  set(X, 'a', '5'); await sync(); assert.equal(val(G, 'a'), '1'); assert.equal(G.suggestions()[0].forMe, true); G.answerSuggestion(G.suggestions()[0].id, true); await sync();
  for (const s of all) { assert.equal(val(s, 'a'), '5'); assert.deepEqual(s.suggestions(), []); }
}, { phone: true }));

test('nobody but one person: nothing is said over and nothing reads otherwise', async () => {
  const s = await openSpace({ holdEverything: true, cells, name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), autosync: false });
  try { s.append('tb+', { id: 't', ws: 'w', name: 'T' }); s.append('fld+', { tb: 't', id: 'f', n: 'F', t: 'text' }); row(s, 'a', '1'); set(s, 'a', '2'); assert.equal(val(s, 'a'), '2'); assert.deepEqual(s.view(), s.viewOfLine()); assert.equal(s.rowOwner('t', 'a').mine, true); }
  finally { await s.close?.(); }
});

test('whatever the order things arrive in, no row holds a value its writer did not give it', () => {
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  const people = ['m.1', 'guest.aaaaaaaa.1', 'guest.bbbbbbbb.1'], person = (e) => (e.writer.startsWith('guest.') ? e.writer.slice(0, 14) : 'm');
  for (let round = 0; round < 400; round++) {
    const V = [{ id: 'f', op: 'fld+', writer: 'm.1', body: { tb: 't', id: 'f' } }], gave = new Map();
    for (let i = 0; i < 14; i++) {
      const writer = people[rnd(3)], id = `e${i}`, k = rnd(4), rid = `r${rnd(3)}`, v = `${person({ writer })}:${i}`;
      if (k === 0) V.push({ id, op: 'row+', writer, body: { tb: 't', id: rid, v: { f: v } } });
      else if (k < 3) V.push({ id, op: 'cell=', writer, body: { tb: 't', rid, fid: 'f', v, ...(rnd(3) ? {} : { met: [`e${rnd(i + 1)}`] }) } });
      else { const t = V[rnd(V.length)]; if (writer.startsWith('m') || t.writer === writer) V.push({ id, op: 'retract', writer, body: { of: t.id } }); }
      gave.set(id, writer);
    }
    for (let i = V.length - 1; i > 1; i--) { const j = 1 + rnd(i); if (V[i].op !== 'retract' && V[j].op !== 'retract') [V[i], V[j]] = [V[j], V[i]]; }
    for (const me of ['m', 'guest.aaaaaaaa']) {
      const R = asRead(V, whose(V, { person, me })), dead = H.deadSet(R), out = [];
      for (const e of R) { if (dead.has(e.id)) continue; if (e.op === 'row+') out.push({ id: e.body.id, by: person(e), v: { ...e.body.v } }); if (e.op === 'cell=') { const r = out.find((x) => x.id === e.body.rid); if (r) r.v.f = e.body.v; } }
      for (const r of out) assert.equal(r.v.f.startsWith(r.by + ':'), true, `round ${round}: ${r.by}'s row holds ${r.v.f}`);
      for (const e of V) if (e.op === 'row+' && person(e) === me && !V.some((x) => x.op === 'retract' && x.body.of === e.id && person(x) === me)) assert.equal(dead.has(e.id), false, `round ${round}: a row of one's own went, and not by one's own hand`);
    }
  }
});
