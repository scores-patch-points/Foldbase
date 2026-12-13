// access-journal.test.mjs: the record of who was let in — on the account, citing capabilities by id only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as J from '../hyphae/access-journal.mjs';

const entry = (body) => ({ body });
const at = (n) => J.granted({ capId: 'cap_' + n, space: 'work', name: 'Person ' + n, at: n });

test('a grant holds only the fields it may ever hold, and weaves as one op', () => {
  const r = J.granted({ capId: 'cap_7f3', space: 'work', name: 'Dana', scope: ['ws:w1'], purpose: 'files', via: 'link', at: '2026-12-13' });
  assert.deepEqual(Object.keys(r).sort(), [...J.FIELDS].sort());
  assert.equal(r.kind, J.JOURNAL);
  assert.deepEqual(J.op(r), { op: 'acct-journal+', body: r });
});

test('names and ids must be one line: an injected newline is refused', () => {
  assert.throws(() => J.granted({ capId: 'c', space: 's', name: 'Dana\ncapId: evil' }), /one line/);
  assert.throws(() => J.granted({ capId: 'c', space: 's', name: '' }), /one line/);
  assert.throws(() => J.granted({ capId: 'c', space: 's', name: 'D', scope: ['ok', 'bad\n'] }), /lines/);
  assert.throws(() => J.revokedOf({ capId: '' }), /one line/);
});

test('revoking appends; the grant is not rewritten and both stay readable', () => {
  const a = J.granted({ capId: 'cap_1', space: 'w', name: 'Dana', at: 10 });
  const b = J.revokedOf({ capId: 'cap_1', at: 20 });
  assert.equal(J.rows([entry(a), entry(b)]).length, 2);
  assert.deepEqual(J.current([entry(a), entry(b)]), [
    { capId: 'cap_1', space: 'w', name: 'Dana', scope: [], purpose: '', via: 'link', since: 10, until: 20 },
  ]);
  assert.deepEqual(J.open([entry(a), entry(b)]), []);
  assert.equal(J.forCap([entry(a), entry(b)], 'cap_1').length, 2);
});

test('two devices granting at once both survive: append-only, no conflict', () => {
  const list = J.current([entry(at(2)), entry(at(1))]);
  assert.deepEqual(list.map((x) => x.name), ['Person 1', 'Person 2'], 'oldest first, by a clock that can be a number or a date');
});

test('a new device reading the fold sees the whole history', () => {
  const rows = [entry(at(1)), entry(J.revokedOf({ capId: 'cap_1', at: 3 })), entry(at(2))];
  assert.deepEqual(J.open(rows).map((x) => x.name), ['Person 2']);
  const all = J.current(rows);
  assert.equal(all.length, 2);
  assert.equal(all[0].until, 3);
});

test('rows that are not journal entries are ignored', () => {
  assert.deepEqual(J.rows([entry({ kind: 'capability', subject: 'x' }), entry({ kind: 'ws', id: 'w1' })]), []);
});

test('the space field is a name, never the words "undefined": a missing space is refused', () => {
  assert.throws(() => J.granted({ capId: 'c', name: 'D' }), /space must be one line/);
});
