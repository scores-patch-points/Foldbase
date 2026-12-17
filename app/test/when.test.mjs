// when an automation runs: a new row, every day at a time; turning it off; and a page acting only on what was switched on there
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { workerPass, stepsOf, automations, dueTriggers } from '../worker.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

console.log = () => {};
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const spaces = [];
after(() => spaces.forEach((s) => s.close()));
let n = 0;

async function setup() {
  const s = await openSpace({ name: `when-${n++}`, backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false });
  spaces.push(s);
  const make = (name) => s.landTable({ name, columns: ['Email'], rows: [{ Email: 'old@x.org' }] }).tableId;
  const from = make('Signups'), to = make('Contacts');
  const table = (id) => s.materialize().tables.find((t) => t.id === id);
  const emails = (id) => table(id).rows.map((r) => r.v[table(id).columns[0].id]);
  const add = (id, email) => s.append('row+', { tb: id, id: `r${Math.random().toString(36).slice(2)}`, v: { [table(id).columns[0].id]: email } });
  const save = (target = to, source = from) => s.append('auto+', { name: 'copy', nodes: [{ id: 'n', type: 'newrow', fields: { table: source } }, { id: 'u', type: 'upsert', fields: { table: target } }], edges: [{ from: 'n', fromPort: 'rows', to: 'u', toPort: 'rows' }] }).id;
  return { s, from, to, emails, add, save };
}

test('a new row runs it once, with that row; rows already there do not', async () => {
  const { s, from, to, emails, add, save } = await setup();
  s.registerTrigger({ auto: save(), type: 'row', tb: from });
  assert.equal((await workerPass(s, {})).events.length, 0);
  add(from, 'a@x.org'); add(from, 'b@x.org');
  assert.equal((await workerPass(s, {})).events.length, 2);
  assert.deepEqual(emails(to), ['old@x.org', 'a@x.org', 'b@x.org']);
  assert.equal((await workerPass(s, {})).events.length, 0);
});

test('rows an automation wrote set nothing off, so writing to the watched table does not loop', async () => {
  const { s, from, emails, add, save } = await setup();
  s.registerTrigger({ auto: save(from), type: 'row', tb: from });
  add(from, 'a@x.org');
  await workerPass(s, {});
  assert.equal((await workerPass(s, {})).events.length, 0);
  assert.equal(emails(from).filter((e) => e === 'a@x.org').length, 2);
});

test('turned off, or not switched on for this runner, nothing runs', async () => {
  const { s, from, add, save } = await setup();
  const def = save(), t = s.registerTrigger({ auto: def, type: 'row', tb: from });
  add(from, 'a@x.org');
  assert.equal((await workerPass(s, {}, { approved: {}, owners: false })).events.length, 0);
  assert.equal((await workerPass(s, {}, { approved: { [t.eid]: await stepsOf(t, automations(s).byId.get(def)) }, owners: false })).events.length, 1);
  s.append('retract', { of: t.eid });
  add(from, 'b@x.org');
  assert.equal((await workerPass(s, {})).events.length, 0);
});

test('every day at a time: not before it, once after it, and not for a time already past when switched on', async () => {
  const { s, save } = await setup();
  const at = (h, m = 0, day = 7) => new Date(2026, 11, day, h, m).getTime();
  s.registerTrigger({ auto: save(), type: 'daily', at: '08:00', from: at(7) });
  assert.equal(dueTriggers(s, at(7, 59)).length, 0);
  assert.equal(dueTriggers(s, at(11)).length, 1);
  s.registerTrigger({ id: 'late', auto: save(), type: 'daily', at: '06:00', from: at(7) });
  assert.equal(dueTriggers(s, at(7, 30)).length, 0);
  assert.equal(dueTriggers(s, at(6, 1, 8)).length, 1);
});

test('run by hand, "the new row" is the last row, to try it on real data', async () => {
  const { s, from, add } = await setup();
  add(from, 'last@x.org');
  const r = await s.runAutomation({ name: 'try', nodes: [{ id: 'n', type: 'newrow', fields: { table: from } }], edges: [] });
  assert.deepEqual(r.results.n.output.rows, [{ Email: 'last@x.org' }]);
});

test('after the page is opened again, rows that were already there are still not new', async () => {
  const backend = B.memoryBackend(), blobBackend = B.memoryBackend(), name = `when-again-${n++}`;
  const openAgain = async () => { const s = await openSpace({ name, backend, blobBackend, cells, autosync: false }); spaces.push(s); return s; };
  const first = await openAgain();
  const tb = first.landTable({ name: 'Signups', columns: ['Email'], rows: [{ Email: 'old@x.org' }] }).tableId;
  await first.settle(); first.close();
  const second = await openAgain();
  const def = second.append('auto+', { name: 'a', nodes: [{ id: 'n', type: 'newrow', fields: { table: tb } }], edges: [] }).id;
  second.registerTrigger({ auto: def, type: 'row', tb });
  assert.equal((await workerPass(second, {})).events.length, 0);
});
