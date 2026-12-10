// The pacer on its own: when to look at a route again. Pure, no engine. Exploratory (invented visit sequences).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePacer, CEILING, SEEN } from '../commons-pace.mjs';

// one timer pass: begin, and visit every route that is due; `news(uri)` says what that visit found
function run(pacer, uris, n, news = () => false) {
  const visits = Object.fromEntries(uris.map((u) => [u, []]));
  for (let i = 0; i < n; i++) { const p = pacer.begin(); for (const u of uris) if (pacer.due(u)) { if (news(u, p)) pacer.listed(u, (pacer.__len = (pacer.__len || 0) + 1)); pacer.visited(u); visits[u].push(p); } }
  return visits;
}

test('1. a route nobody has seen is due at once: every route is tried once', () => {
  const p = makePacer(); p.begin(); assert.equal(p.due('r'), true);
});

test('2. empty visits double the wait, 1, 2, 4, 8, and never pass the ceiling', () => {
  const p = makePacer({ ceiling: 16 }), waits = [];
  for (let i = 0; i < 12; i++) { p.begin(); while (!p.due('r')) p.begin(); waits.push(p.visited('r')); }
  assert.deepEqual(waits.slice(0, 6), [2, 4, 8, 16, 16, 16]); assert.ok(waits.every((w) => w <= 16));
});

test('3. THE CEILING: a quiet route is looked at at least once every `ceiling` passes, for as long as it stays quiet', () => {
  const v = run(makePacer({ ceiling: 16 }), ['r'], 2000).r;
  for (let i = 1; i < v.length; i++) assert.ok(v[i] - v[i - 1] <= 16, `a gap of ${v[i] - v[i - 1]} passes`);
  assert.ok(v.length >= 2000 / 16 - 1, 'and it is not looked at more than it must be');
});

test('4. news resets a route to every pass, and it backs off again after', () => {
  const p = makePacer({ ceiling: 16 }); p.begin(); p.visited('r'); p.listed('r', 3);
  for (let i = 0; i < 30; i++) { p.begin(); if (p.due('r')) p.visited('r'); }
  assert.equal(p.state()[0].wait, 16, 'quiet: at the ceiling');
  while (!p.due('r')) p.begin(); p.listed('r', 9); assert.equal(p.visited('r'), 1, 'a listing that grew is news');
});

test('5. THE FLOOR: a route with news every visit is due every pass, so it can go no faster than a full pass', () => {
  const p = makePacer(), v = []; let len = 0;
  for (let i = 0; i < 50; i++) { v.push(p.begin()); if (p.due('r')) { p.listed('r', ++len); p.visited('r'); } else assert.fail('a route with news was not due'); }
  assert.equal(v.length, 50);
});

test('6. putting a NEW name is news; putting the same name again is not (a shelf that lists nothing cannot keep itself awake)', () => {
  const p = makePacer(); p.begin(); p.visited('hole');
  p.put('hole', 'seg1'); assert.equal(p.visited('hole'), 1);
  for (let i = 0; i < 6; i++) { while (!p.due('hole')) p.begin(); p.put('hole', 'seg1'); p.visited('hole'); }
  assert.equal(p.state()[0].wait, 16, 're-sending seg1 forever never reset it');
  while (!p.due('hole')) p.begin(); p.put('hole', 'seg2'); assert.equal(p.visited('hole'), 1, 'a new name does');
});

test('7. force() makes every route due now and resets its wait', () => {
  const p = makePacer(); for (let i = 0; i < 40; i++) { p.begin(); if (p.due('a')) p.visited('a'); if (p.due('b')) p.visited('b'); }
  p.begin(); p.force(); assert.ok(p.due('a') && p.due('b')); assert.deepEqual(p.state().map((r) => r.wait), [1, 1]);
});

test('8. routes are independent: a busy one does not hold a quiet one awake, nor the reverse', () => {
  const p = makePacer(), v = run(p, ['busy', 'quiet'], 200, (u) => u === 'busy');
  assert.equal(v.busy.length, 200); assert.ok(v.quiet.length < 40);
});

test('9. memory is bounded: ten thousand different names put on one route hold at most SEEN of them', () => {
  const p = makePacer(); for (let i = 0; i < 10_000; i++) p.put('r', `n${i}`);
  assert.ok(p.size() <= 1 + SEEN); assert.equal(CEILING, 16);
});
