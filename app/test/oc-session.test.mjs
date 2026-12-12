// oc-session.test.mjs: the chat-thread -> server-session link survives beside the log — a remembered session
// resumes the same thread, forgetting drops only that thread, and an unreadable store is {} rather than fatal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, save, sessionFor, remember, forget } from '../oc-session.mjs';

/** localStorage's shape over a Map, so the page path runs without a browser */
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(String(k), String(v)), removeItem: (k) => m.delete(k) }; };

test('a remembered session resumes the same thread, and forgetting drops only that one', () => {
  const store = mem();
  assert.equal(sessionFor(load(store), 'c1'), null, 'nothing kept yet');
  const map = remember(load(store), 'c1', 'sess-1');
  remember(map, 'c2', 'sess-2');
  save(store, map);
  const back = load(store);
  assert.equal(sessionFor(back, 'c1'), 'sess-1');
  assert.equal(sessionFor(back, 'c2'), 'sess-2');
  forget(back, 'c1'); save(store, back);
  const again = load(store);
  assert.equal(sessionFor(again, 'c1'), null, 'forgotten');
  assert.equal(sessionFor(again, 'c2'), 'sess-2', 'the other thread keeps its session');
});

test('an unreadable or hostile store is an empty map, never fatal', () => {
  assert.deepEqual(load(null), {});
  assert.deepEqual(load({ getItem: () => '{oops' }), {});
  assert.deepEqual(load({ getItem: () => '[1,2]' }), {});
  assert.deepEqual(load({ getItem: () => '{"c1":42,"c2":"","c3":"s"}' }), { c3: 's' }, 'only non-empty strings survive');
  assert.doesNotThrow(() => save(null, { c1: 's' }));
  assert.doesNotThrow(() => save({ setItem: () => { throw new Error('denied'); } }, { c1: 's' }));
  assert.equal(sessionFor(null, 'c1'), null);
  assert.equal(sessionFor({}, 'c1'), null);
});

test('remember refuses what cannot be a session, and the map itself chains', () => {
  const map = {};
  assert.equal(remember(map, 'c1', ''), map);
  assert.equal(remember(map, 'c1', null), map);
  assert.deepEqual(map, {}, 'nothing kept for an empty id');
  assert.equal(forget(map, 'missing'), map, 'forgetting what was never there is quiet');
  remember(map, 'c1', 's1');
  assert.equal(sessionFor(map, 'c1'), 's1');
});
