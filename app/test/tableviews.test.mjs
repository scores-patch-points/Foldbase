// tableviews.js: one switcher on every table (Grid, Board, Calendar, Gallery, List, Form), defaults from the column types, filter / sort / group in plain words,
// saved views in the log, and the rule that a new record is never at the bottom. The mechanics are plain functions of their arguments, run here without a page;
// the drawing and the pinning are checked in a real browser by e2e/table-views.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { APP_KINDS } from '../kinds.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const cx = vm.createContext({ localStorage: { getItem: () => null, setItem: () => {} } });
vm.runInContext(read('tableviews.js') + '\n;globalThis.TV = TV;', cx);
const TV = cx.TV;
const plain = (x) => JSON.parse(JSON.stringify(x));

const f = (id, n, t) => ({ id, n, t });
const F = [f('n', 'Name', 'text'), f('s', 'Status', 'single'), f('d', 'Due', 'date'), f('p', 'Photo', 'attach'), f('a', 'Amount', 'number'), f('all', 'Photo (all files)', 'longtext')];
const row = (id, v, eid = 'e' + id) => ({ id, v, eid });
const table = (rows, fields = F) => ({ id: 't', f: fields, r: rows });
const ids = (l) => plain(l.map((r) => r.id));
const vals = (t) => new Map(t.r.map((r) => [r.id, t.f.map((x) => r.v[x.id])]));
const apply = (t, spec) => ids(TV.apply(t, vals(t), spec));

test('defaults come from the column types, with no setup', () => {
  assert.deepEqual(plain(TV.defaults(table([], F))), { title: 'n', group: 's', date: 'd', cover: 'p' });
  assert.deepEqual(plain(TV.defaults(table([], [f('x', 'Done', 'checkbox'), f('c', 'Made', 'created')]))), { title: 'x', group: 'x', date: 'c', cover: '' });
  assert.deepEqual(plain(TV.defaults(table([], [f('k', 'Kind', 'single'), f('st', 'Stage', 'single'), f('w', 'Start', 'date'), f('u', 'Due date', 'date')]))), { title: 'k', group: 'st', date: 'u', cover: '' });
});

test('with no sort set, the newest record is first; a batch keeps the order it arrived in', () => {
  const t = table([row('old', {}, 'e1'), row('a', {}, 'batch'), row('b', {}, 'batch'), row('new', {}, 'e3')]);
  assert.deepEqual(ids(TV.newest(t.r)), ['new', 'a', 'b', 'old']);
  assert.deepEqual(apply(t, {}), ['new', 'a', 'b', 'old']);
  assert.deepEqual(ids(t.r), ['old', 'a', 'b', 'new'], 'the data is not reordered');
});

test('filters are plain: is, is not, contains, empty, before, after, more, less', () => {
  const t = table([row('1', { n: 'Apple', s: 'Done', d: '2026-12-01', a: 5 }), row('2', { n: 'Banana', s: 'To do', d: '2026-12-20', a: 50 }), row('3', { n: 'Cherry' })]);
  const w = (field, op, v) => apply(t, { filters: [{ f: field, op, v }] }).sort();
  assert.deepEqual(w('s', 'is', 'done'), ['1']);
  assert.deepEqual(w('s', 'isnt', 'done'), ['2', '3']);
  assert.deepEqual(w('n', 'has', 'an'), ['2']);
  assert.deepEqual(w('s', 'empty', ''), ['3']);
  assert.deepEqual(w('s', 'filled', ''), ['1', '2']);
  assert.deepEqual(w('d', 'before', '2026-12-10'), ['1']);
  assert.deepEqual(w('d', 'after', '2026-12-10'), ['2']);
  assert.deepEqual(w('a', 'more', '10'), ['2']);
  assert.deepEqual(w('a', 'less', '10'), ['1']);
  assert.deepEqual(w('gone', 'is', 'x'), ['1', '2', '3'], 'a condition on a field that was deleted is left out');
  assert.deepEqual(w('s', 'is', ''), ['1', '2', '3'], 'a condition with nothing typed hides nothing');
});

test('sorting is by the values, empties last both ways, ties newest first', () => {
  const t = table([row('1', { a: 5 }), row('2', {}), row('3', { a: 30 }), row('4', { a: 5 })]);
  assert.deepEqual(apply(t, { sort: { f: 'a', dir: 'asc' } }), ['4', '1', '3', '2']);
  assert.deepEqual(apply(t, { sort: { f: 'a', dir: 'desc' } }), ['3', '4', '1', '2']);
});

test('groups take the choices in the order first seen, with the empty group first', () => {
  const t = table([row('1', { s: 'To do' }), row('2', { s: 'Done' }), row('3', {}), row('4', { s: 'To do' })]);
  const g = TV.groups(t, F[1], TV.newest(t.r), vals(t));
  assert.deepEqual(plain(g.map((x) => [x.label, ids(x.rows)])), [['No Status', ['3']], ['To do', ['4', '1']], ['Done', ['2']]]);
  const c = TV.groups(table([], [f('x', 'Done', 'checkbox')]), f('x', 'Done', 'checkbox'), [], new Map());
  assert.deepEqual(plain(c.map((x) => [x.key, x.label])), [[false, 'Not done'], [true, 'Done']]);
});

test('a day is read from a date or a moment, in this device\'s own time', () => {
  assert.equal(TV.day('2026-12-23'), '2026-12-23');
  const at = new Date(2026, 11, 23, 9, 30);
  assert.equal(TV.day(at.toISOString()), '2026-12-23');
  assert.equal(TV.day('soon'), '');
  assert.equal(TV.day(undefined), '');
});

test('what a view says, and what a new record is warned of, is in plain words', () => {
  const spec = { filters: [{ f: 's', op: 'is', v: 'Done' }], sort: { f: 'd', dir: 'asc' }, group: 's' };
  assert.equal(TV.sentence(table([]), spec), 'Showing records where Status is Done · sorted by Due, oldest first · grouped by Status');
  assert.equal(TV.sentence(table([]), {}), '');
  const t = table([row('new', {})]);
  assert.match(TV.warning(t, 'new', vals(t), spec), /filter would hide it/);
  assert.match(TV.warning(t, 'new', vals(t), { sort: { f: 'a', dir: 'asc' } }), /sorting will move it/i);
  assert.equal(TV.warning(t, 'new', vals(t), {}), '');
});

test('a saved view from the log is held to its shape', () => {
  const ok = TV.parseSaved(JSON.stringify({ name: 'Mine', type: 'board', filters: [{ f: 's', op: 'is', v: 'x' }], sort: { f: 'a', dir: 'desc' }, group: 's', date: '' }));
  assert.equal(ok.name, 'Mine'); assert.equal(ok.spec.type, 'board');
  for (const bad of ['', 'null', '[]', '{"name":7}', 'not json']) assert.equal(TV.parseSaved(bad), null, bad);
  const odd = TV.parseSaved(JSON.stringify({ name: 'x', type: 'script', filters: [null, { f: 's', op: 'run', v: {} }], sort: 'no' }));
  assert.equal(odd.spec.type, ''); assert.deepEqual(plain(odd.spec.filters), []); assert.equal(odd.spec.sort, null);
});

test('saved views are entries of the log, so they sync, and a shared database carries them', () => {
  const k = (op) => APP_KINDS.find((x) => x.op === op);
  assert.equal(k('view+').addr({ tb: 't', id: 'v' }), 'view:t:v');
  assert.equal(k('view=').addr({ tb: 't', id: 'v' }), 'view:t:v');
  assert.ok(k('tb+').scope.within({ id: 't1', ws: 'w1' }, ['w1']).includes('view:t1:'));
});

test('the page loads it, keeps it for offline use and installs it', () => {
  assert.match(read('index.html'), /<script src="\.\/tableviews\.js"><\/script>/);
  assert.ok(read('sw.js').includes("'./tableviews.js'"));
  assert.ok(read('installs.mjs').includes("'app/tableviews.js'"));
});

test('a file of records is read as a table: CSV, one record a line, an Airtable answer; anything else is left alone', () => {
  const csv = (t, sep) => t.split('\n').map((l) => l.split(sep));
  assert.deepEqual(plain(TV.records('a.csv', 'Name,Age\nAl,4\n', csv)), { cols: ['Name', 'Age'], rows: [['Al', '4']] });
  assert.deepEqual(plain(TV.records('a.jsonl', '{"a":1}\n{"b":[1,2]}\n', csv)), { cols: ['a', 'b'], rows: [[1, ''], ['', '1, 2']] });
  const at = [JSON.stringify({ table: { id: 'tbl', fields: [{ id: 'f1', name: 'Task' }, { id: 'f2', name: 'Done' }] } }), JSON.stringify({ records: [{ id: 'rec1', fields: { f1: 'Sweep' } }] })].join('\n');
  assert.deepEqual(plain(TV.records('Tasks.source.jsonl', at, csv)), { cols: ['Task', 'Done'], rows: [['Sweep', '']] });
  for (const [n, t] of [['a.json', '{"x":1}'], ['a.json', '[1,2]'], ['a.jsonl', 'not json'], ['a.txt', 'a,b']]) assert.equal(TV.records(n, t, csv), null, n + t);
});
