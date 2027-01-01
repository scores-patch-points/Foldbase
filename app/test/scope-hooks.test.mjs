// Which entries a "share just these databases" link covers is a fact about the app's kinds, so the kinds say it (a `scope` hook on the descriptor, as `bulk` is), and the engine only asks. Written BEFORE the change
// (red first: the descriptors had no hook and the engine named 'ws+', 'tb+' and 'file+' itself on five lines, which engine-ratchet.test.mjs and space-app.test.mjs count). EXPLORATORY: pure functions, one machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_KINDS } from '../kinds.mjs';

const by = (op) => APP_KINDS.find((k) => k.op === op);
const scope = (op) => (by(op) || {}).scope || {};

test('a database says what it is called, and covers its own address when it is in the chosen set', () => {
  assert.deepEqual(scope('ws+').database({ id: 'w1', name: 'Work' }), { id: 'w1', name: 'Work' });
  assert.equal(scope('ws+').database({ name: 'no id' }), null);
  assert.deepEqual(scope('ws+').within({ id: 'w1' }, ['w1', 'w9']), ['ws:w1']);
  assert.deepEqual(scope('ws+').within({ id: 'w2' }, ['w1']), []);
});
test('a table is covered when its database is chosen, with the addresses of everything kept under it', () => {
  assert.deepEqual(scope('tb+').within({ id: 't1', ws: 'w1' }, ['w1']), ['tb:t1', 'fld:t1:', 'row:t1:', 'rows:t1:', 'cell:t1:', 'form:t1:', 'map:t1:', 'view:t1:']);
  assert.deepEqual(scope('tb+').within({ id: 't1', ws: 'w2' }, ['w1']), []);
  assert.deepEqual(scope('tb+').within({ ws: 'w1' }, ['w1']), [], 'a table with no id covers nothing');
});
test('a file is covered when its database is chosen and it has a hash', () => {
  assert.deepEqual(scope('file+').within({ hash: 'abc', ws: 'w1' }, ['w1']), ['file:abc:']);
  assert.deepEqual(scope('file+').within({ ws: 'w1' }, ['w1']), []); assert.deepEqual(scope('file+').within({ hash: 'abc', ws: 'w2' }, ['w1']), []);
});
test('a big folder is covered when its database is chosen and it has an id', () => {
  assert.deepEqual(scope('bigfolder+').within({ id: 'b1', ws: 'w1' }, ['w1']), ['bigfolder:b1']);
  assert.deepEqual(scope('bigfolder+').within({ ws: 'w1' }, ['w1']), []); assert.deepEqual(scope('bigfolder+').within({ id: 'b1', ws: 'w2' }, ['w1']), []);
});
test('only a database names databases, and no other kind has a scope hook the engine would read by accident', () => {
  assert.deepEqual(APP_KINDS.filter((k) => k.scope && k.scope.database).map((k) => k.op), ['ws+']);
  assert.deepEqual(APP_KINDS.filter((k) => k.scope).map((k) => k.op).sort(), ['bigfolder+', 'dsg+', 'file+', 'tb+', 'ws+']);
});
