// the two table steps: read rows, and add or update rows, matching columns by name
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

console.log = () => {};
const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
let n = 0;
const spaces = [];
const open = async () => { const s = await openSpace({ name: `tables-${n++}`, backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); spaces.push(s); return s; };
after(() => spaces.forEach((s) => s.close()));
const node = (id, type, fields = {}) => ({ id, type, fields });

async function space() {
  const s = await open();
  const { tableId } = s.landTable({ name: 'People', columns: ['Email', 'Name'], rows: [{ Email: 'a@x.org', Name: 'Ann' }, { Email: 'b@x.org', Name: 'Bo' }] });
  const t = () => s.materialize().tables.find((x) => x.id === tableId);
  const col = (name) => t().columns.find((c) => c.name === name).id;
  const people = () => t().rows.map((r) => [r.v[col('Email')], r.v[col('Name')]]);
  const put = (rows, match) => s.runAutomation({ name: 'put', nodes: [node('j', 'json', { text: JSON.stringify(rows) }), node('u', 'upsert', { table: tableId, match: match ? col(match) : '' })], edges: [{ from: 'j', fromPort: 'data', to: 'u', toPort: 'rows' }] });
  return { s, tableId, col, people, put };
}

test('get rows: all of them, or only where a column is something, under their column names', async () => {
  const { s, tableId, col } = await space();
  const all = await s.runAutomation({ name: 'r', nodes: [node('r', 'rows', { table: tableId })], edges: [] });
  assert.equal(all.results.r.output.count, 2);
  const one = await s.runAutomation({ name: 'r', nodes: [node('r', 'rows', { table: tableId, where: col('Name'), is: 'bo' })], edges: [] });
  assert.deepEqual(one.results.r.output.rows, [{ Email: 'b@x.org', Name: 'Bo' }]);
});

test('add or update: a matching row is changed, a new one added, and a second run adds nothing', async () => {
  const { people, put } = await space();
  const rows = [{ email: 'A@X.ORG', name: 'Anne' }, { email: 'c@x.org', name: 'Cy' }];
  const first = await put(rows, 'Email');
  assert.deepEqual([first.results.u.output.added, first.results.u.output.updated], [1, 1]);
  assert.deepEqual(people(), [['A@X.ORG', 'Anne'], ['b@x.org', 'Bo'], ['c@x.org', 'Cy']]);
  const again = await put(rows, 'Email');
  assert.deepEqual([again.results.u.output.added, again.results.u.output.updated], [0, 0]);
});

test('repeats within one run become one row, and without a match column everything is added', async () => {
  const { people, put } = await space();
  await put([{ Email: 'd@x.org', Name: 'D' }, { Email: 'd@x.org', Name: 'Dee' }], 'Email');
  assert.deepEqual(people().filter((p) => p[0] === 'd@x.org'), [['d@x.org', 'Dee']]);
  await put([{ Email: 'd@x.org', Name: 'again' }]);
  assert.equal(people().filter((p) => p[0] === 'd@x.org').length, 2);
});

test('a column the table lacks is made; a missing table is said plainly', async () => {
  const { s, put, col } = await space();
  await put([{ Email: 'a@x.org', City: 'Oslo' }], 'Email');
  assert.ok(col('City'));
  const r = await s.runAutomation({ name: 'r', nodes: [node('r', 'rows', { table: 'nope' })], edges: [] });
  assert.match(r.results.r.error, /not there/);
});

test('a renamed table keeps its new name, and a restored row is read again', async () => {
  const { s, tableId } = await space();
  s.append('tb=', { id: tableId, name: 'Folk' });
  const added = s.append('row+', { tb: tableId, id: 'rz', v: {} });
  const count = () => s.materialize().tables.find((t) => t.id === tableId).rows.length;
  const gone = s.append('retract', { of: added.id });
  assert.equal(count(), 2);
  s.append('retract', { of: gone.id });
  assert.equal(count(), 3);
  assert.equal(s.materialize().tables.find((t) => t.id === tableId).name, 'Folk');
});
