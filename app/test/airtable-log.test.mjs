// The change log table (airtable-log.mjs). What would show it wrong: a row written twice, a value or name in it that was not chosen, the log read back in as
// data, or a full base or missing right holding back a person's own change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import { materialize } from '../relational.mjs';
import { airtable } from '../source-airtable.mjs';
import { bringIn, plan, apply, schemaOf, LOG_TABLE } from '../airtable-sync.mjs';
import { changeLog, unlogged } from '../airtable-log.mjs';
import { fakeAirtable } from './airtable-fake.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const closers = [];
test.afterEach(async () => { for (const c of closers.splice(0)) await c(); });
const TB = 'src-airtable-appFake-tblJobs', JOB1 = 'recJob00000000001';
async function setup(o = {}) {
  const at = await fakeAirtable({ tokens: { pat: { user: 'usrAna', email: 'ana@example.com', level: 'create' } }, ...o });
  const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
  closers.push(at.close, () => sp.close());
  const c = airtable({ token: 'pat', base: 'appFake', api: at.url, everyMs: 0, waitMs: 5 });
  await bringIn(sp, c);
  const send = async (opts = {}, choices) => {
    const p = await plan(sp, c), log = changeLog(sp, 'appFake', { who: 'ana@example.com', schema: schemaOf(sp, 'appFake'), ...opts });
    const report = await apply(sp, c, p, { choices, before: log.before, after: log.after, arrived: log.arrived, refused: log.refused, decided: log.decided });
    return { report, p, log, done: report.interrupted ? null : await log.finish(c, (await plan(sp, c)).all) };
  };
  const table = () => at.tables.find((t) => t.name === LOG_TABLE);
  const logged = () => { const t = table(); if (!t) return []; const n = new Map(t.fields.map((f) => [f.id, f.name])); return [...at.data.get(t.id).values()].map((r) => Object.fromEntries(Object.entries(r.fields).map(([k, v]) => [n.get(k), v]))); };
  const edit = (fid, v, rid = JOB1) => sp.append('cell=', { tb: TB, rid, fid, v });
  return { at, sp, c, send, logged, table, edit };
}

test('1. each sent change is one row, with no values or names unless the table was chosen; sending again adds none; the log is not read in', async () => {
  const x = await setup();
  x.edit('fldNotes', 'a secret note'); x.sp.append('row+', { tb: TB, id: 'rnew1', v: { fldName: 'Sweep yard' } });
  await x.send(); await x.send();
  const rows = x.logged();
  assert.deepEqual(rows.map((r) => [r.Who, r.Table, r.Field]).sort(), [['ana@example.com', 'Jobs', '(new record)'], ['ana@example.com', 'Jobs', 'Notes']]);
  assert.ok(rows.every((r) => r['Edited at'] && r['Sent at'] && r.Record.startsWith('rec') && r['Change id']));
  assert.ok(!JSON.stringify(rows).includes('secret') && !JSON.stringify(rows).includes('Sweep'));
  assert.ok(!materialize(x.sp.view()).tables.some((t) => t.name === LOG_TABLE), 'not brought in as data');
});

test('2. chosen tables carry old and new; a link into a table not chosen does not; a settled clash says how', async () => {
  const x = await setup();
  x.edit('fldNotes', 'gutter'); x.edit('fldClient', 'Beta, Inc'); x.edit('fldHours', 6); x.at.record('tblJobs', JOB1).fldHours = 9;
  const p = await plan(x.sp, x.c);
  await x.send({ values: ['tblJobs'] }, { [p.conflicts[0].key]: 'airtable' });
  const by = Object.fromEntries(x.logged().map((r) => [r.Field, r]));
  assert.deepEqual([by.Notes['Old value'] || '', by.Notes['New value']], ['', 'gutter']);
  assert.equal(by.Client['New value'] || '', '');
  assert.match(by.Hours.Settled, /kept Airtable/);
});

test('3. a lost answer is logged once; without the right to make the table the change still goes and the row waits', async () => {
  const x = await setup({ schemaWrite: false });
  x.edit('fldStatus', 'Done');
  const first = await x.send();
  assert.equal(x.at.record('tblJobs', JOB1).fldStatus, 'Done'); assert.match(first.done.note, /schema\.bases:write/); assert.equal(unlogged(x.sp, 'appFake'), 1);
  const y = await setup();
  y.edit('fldStatus', 'Done');
  const p = await plan(y.sp, y.c), log = changeLog(y.sp, 'appFake', { who: 'ana', schema: schemaOf(y.sp, 'appFake') });
  const lost = { ...y.c, update: async (...a) => { await y.c.update(...a); throw new Error('dropped'); } };
  const r = await apply(y.sp, lost, p, { before: log.before, after: log.after, arrived: log.arrived });
  assert.ok(r.interrupted);
  await y.send(); await y.send();
  assert.equal(y.logged().length, 1);
});

test('4. a base near its record limit or a spent month stops the log, never the change', async () => {
  for (const limits of [{ records: 6, calls: 1000 }, { records: 1000, calls: 3 }]) {
    const x = await setup();
    x.edit('fldStatus', 'Done');
    const { done } = await x.send({ limits });
    assert.equal(x.at.record('tblJobs', JOB1).fldStatus, 'Done'); assert.equal(done.written, 0); assert.equal(done.kept, 1); assert.equal(x.table(), undefined);
    await x.send(); assert.equal(x.logged().length, 1, 'sent later');
  }
});
