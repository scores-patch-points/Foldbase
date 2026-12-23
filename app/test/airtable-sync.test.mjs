// A person's copy of an Airtable base, changed offline and written back (airtable-sync.mjs), against a stand-in Airtable. Each test names what would show it
// wrong: a change overwritten without asking, a record sent twice, a change sent under another person's token or lost when refused, a computed field written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { materialize } from '../relational.mjs';
import { airtable } from '../source-airtable.mjs';
import { bringIn, plan, apply, unsent, holding, packet, applyPacket, toRemote, lock, ID_FIELD } from '../airtable-sync.mjs';
import { fakeAirtable, sample } from './airtable-fake.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const closers = [];
test.afterEach(async () => { for (const c of closers.splice(0)) await c(); });
const TB = 'src-airtable-appFake-tblJobs', JOB1 = 'recJob00000000001', JOB2 = 'recJob00000000002';
const TOKENS = () => ({ 'pat-ana': { user: 'usrAna', email: 'ana@example.com', level: 'edit' }, 'pat-ben': { user: 'usrBen', email: 'ben@example.com', level: 'edit' }, 'pat-read': { user: 'usrRae', email: 'rae@example.com', level: 'read' }, 'pat-comment': { user: 'usrCo', email: 'co@example.com', level: 'comment' }, 'pat-none': { user: 'usrNo', email: 'no@example.com', level: 'none' } });
const fake = async (o) => { const at = await fakeAirtable({ tokens: TOKENS(), ...o }); closers.push(at.close); return at; };
const client = (at, token = 'pat-ana') => airtable({ token, base: 'appFake', api: at.url, everyMs: 0, waitMs: 5 });
const space = async () => { const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); closers.push(() => sp.close()); return sp; };
const person = async (at, token) => { const sp = await space(), c = client(at, token); await bringIn(sp, c); return { sp, c }; };
const rows = (sp) => materialize(sp.view()).tables.find((t) => t.id === TB).rows;
const value = (sp, rid, fid) => rows(sp).find((r) => r.id === rid).v[fid];
const edit = (sp, rid, fid, v) => sp.append('cell=', { tb: TB, rid, fid, v });
const send = async ({ sp, c }, opts) => apply(sp, c, await plan(sp, c), opts);
const made = (at) => at.writes().filter((w) => !w.path.includes('meta'));

test('1. a base comes in; an offline change is listed, previewed without writing, sent once, and sending again does nothing', async () => {
  const at = await fake(), a = await person(at, 'pat-ana');
  assert.equal(rows(a.sp).length, 3); assert.equal(value(a.sp, JOB1, 'fldClient'), 'Acme');
  edit(a.sp, JOB1, 'fldStatus', 'Done');
  assert.deepEqual(unsent(a.sp, 'appFake').map((u) => [u.fieldName, u.was, u.value]), [['Status', 'To do', 'Done']]);
  const p = await plan(a.sp, a.c);
  assert.equal(p.send.length, 1); assert.equal(made(at).length, 0, 'a preview writes nothing');
  const r = await apply(a.sp, a.c, p);
  assert.equal(r.sent.length, 1); assert.equal(at.record('tblJobs', JOB1).fldStatus, 'Done'); assert.equal(at.record('tblJobs', JOB1).fldHours, 3, 'other fields untouched');
  assert.deepEqual(unsent(a.sp, 'appFake'), []);
  assert.equal((await send(a)).sent.length, 0); assert.equal(made(at).length, 1, 'one write in all');
});

test('2. different fields changed here and in Airtable both stand', async () => {
  const at = await fake(), a = await person(at, 'pat-ana');
  edit(a.sp, JOB1, 'fldStatus', 'Doing'); at.record('tblJobs', JOB1).fldHours = 8;
  const r = await send(a);
  assert.equal(r.sent.length, 1); assert.deepEqual(r.conflicts, []);
  assert.deepEqual([at.record('tblJobs', JOB1).fldStatus, at.record('tblJobs', JOB1).fldHours, value(a.sp, JOB1, 'fldHours')], ['Doing', 8, 8]);
});

test('3. one field changed on both sides is kept both ways and asked; nothing is written until a choice, and each choice holds', async () => {
  for (const [choice, ends] of [['mine:0', 6], ['airtable', 9]]) {
    const at = await fake(), a = await person(at, 'pat-ana');
    edit(a.sp, JOB1, 'fldHours', 6); at.record('tblJobs', JOB1).fldHours = 9;
    const p = await plan(a.sp, a.c);
    assert.deepEqual(p.conflicts.map((c) => [c.airtable, c.mine, c.was]), [[9, [6], 3]]);
    await apply(a.sp, a.c, p);
    assert.equal(at.record('tblJobs', JOB1).fldHours, 9); assert.equal(value(a.sp, JOB1, 'fldHours'), 6, 'kept here');
    const r = await apply(a.sp, a.c, await plan(a.sp, a.c), { choices: { [p.conflicts[0].key]: choice } });
    assert.equal(at.record('tblJobs', JOB1).fldHours, ends, choice); assert.equal(value(a.sp, JOB1, 'fldHours'), ends); assert.deepEqual(r.conflicts, []); assert.deepEqual(unsent(a.sp, 'appFake'), []);
  }
});

test('4. a choice made on an old preview is not applied when Airtable has moved again', async () => {
  const at = await fake(), a = await person(at, 'pat-ana');
  edit(a.sp, JOB1, 'fldHours', 6); at.record('tblJobs', JOB1).fldHours = 9;
  const p = await plan(a.sp, a.c); at.record('tblJobs', JOB1).fldHours = 11;
  const r = await apply(a.sp, a.c, p, { choices: { [p.conflicts[0].key]: 'mine:0' } });
  assert.equal(at.record('tblJobs', JOB1).fldHours, 11); assert.equal(r.conflicts.length, 1);
});

test('5. the answer to a write is lost: the next send finds it there and writes nothing more', async () => {
  const at = await fake(), a = await person(at, 'pat-ana');
  edit(a.sp, JOB1, 'fldStatus', 'Done'); a.sp.append('row+', { tb: TB, id: 'rnew1', v: {} }); edit(a.sp, 'rnew1', 'fldName', 'Sweep yard');
  const lose = (method) => at.fail.push({ method, path: /tblJobs/, drop: true, after: () => {} });
  const p = await plan(a.sp, a.c);
  // Airtable does the work, then the answer never arrives
  const realUpdate = a.c.update, realCreate = a.c.create;
  const dropped = { ...a.c, update: async (...x) => { await realUpdate(...x); throw new Error('the connection dropped'); }, create: async (...x) => { await realCreate(...x); throw new Error('the connection dropped'); } };
  void lose;
  let r = await apply(a.sp, dropped, p); assert.ok(r.interrupted);
  r = await apply(a.sp, dropped, await plan(a.sp, a.c)); assert.ok(r.interrupted, 'now the create');
  r = await send(a); assert.equal(r.sent.length, 0); assert.equal(r.interrupted, null);
  assert.equal(at.data.get('tblJobs').size, 4, 'one new record, not two'); assert.equal(made(at).length, 2);
  assert.deepEqual(unsent(a.sp, 'appFake'), []);
  assert.equal(rows(a.sp).filter((x) => x.v.fldName === 'Sweep yard').length, 1);
});

test('6. a new record is sent once; with a “Foldbase ID” field it is safe even when repeated blind', async () => {
  const tables = sample(); tables[0].fields.push({ id: 'fldFb', name: ID_FIELD, type: 'singleLineText' });
  const at = await fake({ tables }), a = await person(at, 'pat-ana');
  a.sp.append('row+', { tb: TB, id: 'rnew1', v: { fldName: 'Sweep yard', fldClient: 'Beta, Inc' } });
  await send(a); await send(a);
  const added = [...at.data.get('tblJobs').values()].filter((x) => x.fields.fldName === 'Sweep yard');
  assert.equal(added.length, 1); assert.equal(added[0].fields.fldFb, 'rnew1'); assert.deepEqual(added[0].fields.fldClient, ['recBeta0000000001']);
});

test('7. deletions: sent when Airtable has not moved, asked when it has, and one made in Airtable removes it here unless changed here', async () => {
  const at = await fake(), a = await person(at, 'pat-ana'), del = (rid) => a.sp.append('retract', { of: a.sp.view().find((e) => e.op === 'row+' && e.body.id === rid).id });
  del(JOB1); del(JOB2); at.record('tblJobs', JOB2).fldNotes = 'three coats';
  const p = await plan(a.sp, a.c);
  assert.deepEqual(p.send.map((s) => [s.kind, s.record]), [['delete', JOB1]]); assert.deepEqual(p.conflicts.map((c) => c.type), ['deleted-here']);
  await apply(a.sp, a.c, p);
  assert.equal(at.record('tblJobs', JOB1), undefined); assert.ok(at.record('tblJobs', JOB2), 'not deleted over a change');
  await apply(a.sp, a.c, await plan(a.sp, a.c), { choices: { [p.conflicts[0].key]: 'airtable' } });
  assert.equal(value(a.sp, JOB2, 'fldNotes'), 'three coats', 'back again, as Airtable has it');
  at.data.get('tblJobs').delete('recJob00000000003'); await send(a);
  assert.ok(!rows(a.sp).some((r) => r.id === 'recJob00000000003'));
  edit(a.sp, JOB2, 'fldHours', 1); at.data.get('tblJobs').delete(JOB2);
  const p2 = await plan(a.sp, a.c); assert.deepEqual(p2.conflicts.map((c) => c.type), ['deleted-there']);
  await apply(a.sp, a.c, p2); assert.equal(value(a.sp, JOB2, 'fldHours'), 1, 'kept until a person says');
});

test('8. computed fields are never written; a value Airtable cannot take is listed, and does not hold back the others', async () => {
  const at = await fake(), a = await person(at, 'pat-ana');
  edit(a.sp, JOB1, 'fldCost', 1); edit(a.sp, JOB1, 'fldStatus', 'Nearly'); edit(a.sp, JOB1, 'fldNotes', 'ladder');
  const r = await send(a);
  assert.deepEqual(r.sent.map((s) => s.fieldName), ['Notes']); assert.deepEqual(r.skipped.map((s) => s.fieldName).sort(), ['Cost', 'Status']);
  assert.ok(made(at).every((w) => !JSON.stringify(w.body).includes('fldCost')));
  assert.deepEqual(toRemote({ type: 'multipleAttachments' }, 'x'), { skip: 'attachments are not sent' });
});

test('9. a refused record does not stop the rest, stays unsent and is said; a 429 is waited out; 25 changes go in tens', async () => {
  const records = { tblClients: [], tblJobs: Array.from({ length: 25 }, (_, i) => [`recJ${String(i).padStart(13, '0')}`, { fldName: `J${i}`, fldHours: 1 }]) };
  const at = await fake({ records }), a = await person(at, 'pat-ana');
  for (let i = 0; i < 25; i++) edit(a.sp, records.tblJobs[i][0], 'fldHours', 2);
  const p = await plan(a.sp, a.c);
  at.fail.push({ method: 'PATCH', status: 429 });
  const r = await apply(a.sp, a.c, p);
  assert.equal(r.sent.length, 25); assert.deepEqual(made(at).map((w) => w.body.records.length), [10, 10, 10, 5]);
  edit(a.sp, records.tblJobs[0][0], 'fldHours', 7); edit(a.sp, records.tblJobs[1][0], 'fldHours', 7);
  at.fail.push({ method: 'PATCH', status: 422, type: 'INVALID_VALUE_FOR_COLUMN' }, { method: 'PATCH', status: 422, type: 'INVALID_VALUE_FOR_COLUMN' });
  const r2 = await send(a);
  assert.equal(r2.sent.length, 1); assert.equal(r2.refused.length, 1); assert.equal(unsent(a.sp, 'appFake').length, 1, 'kept');
});

test('10. levels: none is refused, read and comment see but never write, edit writes; a lost or lowered level keeps the change and says so', async () => {
  const at = await fake();
  const sp = await space();
  await assert.rejects(() => bringIn(sp, client(at, 'pat-none')), (e) => e.code === 'NO_ACCESS');
  assert.equal(sp.view().filter((e) => e.op === 'row+').length, 0, 'nothing came in');
  for (const token of ['pat-read', 'pat-comment']) {
    const p = await person(at, token); edit(p.sp, JOB1, 'fldStatus', 'Done');
    const r = await send(p);
    assert.equal(r.sent.length, 0); assert.equal(r.skipped.length, 1, token); assert.equal(unsent(p.sp, 'appFake').length, 1);
  }
  const a = await person(at, 'pat-ana'); edit(a.sp, JOB1, 'fldStatus', 'Done');
  const p = await plan(a.sp, a.c); at.tokens['pat-ana'].level = 'read';
  const r = await apply(a.sp, a.c, p);
  assert.equal(r.sent.length, 0); assert.match(r.skipped[0].why, /kept here/);
  at.tokens['pat-ana'].level = 'none';
  await assert.rejects(() => plan(a.sp, a.c), (e) => e.code === 'NO_ACCESS');
  assert.equal(made(at).length, 0); assert.equal(unsent(a.sp, 'appFake').length, 1);
});

test('11. two people swap changes offline; each sends only their own, under their own token; a clash is asked of both, never overwritten', async () => {
  const at = await fake(), a = await person(at, 'pat-ana'), b = await person(at, 'pat-ben');
  edit(a.sp, JOB1, 'fldStatus', 'Done'); edit(a.sp, JOB2, 'fldHours', 6);
  edit(b.sp, JOB1, 'fldNotes', 'gutter too'); edit(b.sp, JOB2, 'fldHours', 7); b.sp.append('row+', { tb: TB, id: 'rben1', v: { fldName: 'Sweep yard' } });
  const toB = packet(a.sp, 'appFake', holding(b.sp, 'appFake'), { user: 'usrAna', name: 'Ana' }), toA = packet(b.sp, 'appFake', holding(a.sp, 'appFake'), { user: 'usrBen', name: 'Ben' });
  assert.equal(toB.changes.length, 2, 'only what changed'); assert.equal(toA.changes.length, 3);
  const inB = applyPacket(b.sp, 'appFake', JSON.parse(JSON.stringify(toB))), inA = applyPacket(a.sp, 'appFake', JSON.parse(JSON.stringify(toA)));
  assert.equal(value(b.sp, JOB1, 'fldStatus'), 'Done'); assert.equal(value(a.sp, JOB1, 'fldNotes'), 'gutter too'); assert.ok(rows(a.sp).some((r) => r.v.fldName === 'Sweep yard'));
  assert.equal(value(a.sp, JOB2, 'fldHours'), 6, 'my own value is not written over'); assert.equal(inA.differ.length, 1); assert.equal(inB.differ.length, 1);
  const ra = await send(a);
  assert.deepEqual(ra.sent.map((s) => s.fieldName), ['Status']); assert.equal(ra.conflicts.length, 1); assert.ok(ra.waiting.length >= 1);
  const rb = await send(b);
  assert.deepEqual(rb.sent.map((s) => s.kind).sort(), ['create', 'update']); assert.equal(rb.conflicts.length, 1);
  await send(a); await send(b);
  for (const w of made(at)) for (const rec of w.body.records) { if (rec.fields.fldStatus) assert.equal(w.token, 'pat-ana'); if (rec.fields.fldNotes || rec.fields.fldName) assert.equal(w.token, 'pat-ben'); }
  assert.equal([...at.data.get('tblJobs').values()].filter((x) => x.fields.fldName === 'Sweep yard').length, 1);
  assert.equal(rows(a.sp).filter((r) => r.v.fldName === 'Sweep yard').length, 1, 'the colleague’s new record is one row, not two');
  assert.equal(at.record('tblJobs', JOB2).fldHours, 5, 'the clash is still unsent');
  const ca = (await plan(a.sp, a.c)).conflicts[0];
  await send(a, { choices: { [ca.key]: 'mine:0' } });
  assert.equal(at.record('tblJobs', JOB2).fldHours, 6);
  const cb = (await plan(b.sp, b.c)).conflicts[0];
  assert.deepEqual([cb.airtable, cb.mine], [6, [7]], 'Ben is asked, with what is now there');
});

test('12. nothing is shown to a colleague who does not hold the record or field', async () => {
  const at = await fake(), a = await person(at, 'pat-ana');
  edit(a.sp, JOB1, 'fldStatus', 'Done'); edit(a.sp, JOB2, 'fldHours', 6); edit(a.sp, JOB2, 'fldNotes', 'private');
  const theirs = holding(a.sp, 'appFake');
  theirs.tblJobs.records = [JOB2]; theirs.tblJobs.fields = theirs.tblJobs.fields.filter((f) => f !== 'fldNotes');
  const p = packet(a.sp, 'appFake', theirs, { user: 'usrAna' });
  assert.deepEqual(p.changes.map((c) => [c.record, c.field]), [[JOB2, 'fldHours']]); assert.equal(p.held, 2);
  assert.ok(!JSON.stringify(p).includes('private') && !JSON.stringify(p).includes(JOB1));
});

test('13. access lost: the tables are hidden and the unsent change kept; access back: they return', async () => {
  const at = await fake(), a = await person(at, 'pat-ana'); edit(a.sp, JOB1, 'fldStatus', 'Done');
  delete at.tokens['pat-ana'];
  await assert.rejects(() => plan(a.sp, a.c), (e) => e.code === 'NO_ACCESS');
  lock(a.sp, 'appFake', true);
  assert.equal(materialize(a.sp.view()).tables.length, 0); assert.equal(unsent(a.sp, 'appFake').length, 1);
  at.tokens['pat-ana'] = TOKENS()['pat-ana']; lock(a.sp, 'appFake', false);
  assert.equal(value(a.sp, JOB1, 'fldStatus'), 'Done'); assert.equal((await send(a)).sent.length, 1);
});
