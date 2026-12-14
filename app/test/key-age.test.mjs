// How long the key in use has been in use (keys/sig-pattern/key-age.mjs), measured from a REAL log: a space is founded, shared, and its key is changed twice. The limit is the owner's: there is none here, and the
// tests hold that it cannot be answered without one. What is attacked: no limit; a limit that is not a number; a clock that is behind the log; entries with no time; a made-up `now` that would read the clock.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { server } from '../serve.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as core from '../vendor/pharos/core.mjs';
import { keyAge, overdue } from '../keys/sig-pattern/key-age.mjs';

const cells = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [];
after(() => { for (const s of opened) s.close(); server.closeAllConnections(); server.close(); });

test('on a real space: no key change reads from the first entry; each key change moves the start and is counted', async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const routes = [`relay:http://127.0.0.1:${server.address().port}`];
  const F = await openSpace({ name: 'home', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); opened.push(F);
  F.append('ws+', { id: 'a', name: 'a' });
  await F.share({ routes });
  const entries = () => core.entries(F._handle);
  const before = keyAge(entries(), { now: Date.now() + 1000 });
  assert.equal(before.basis, 'first-entry'); assert.equal(before.changes, 0); assert.ok(before.ageMs >= 1000 && before.ageMs < 60000);
  await F.rotateKeys();
  const one = keyAge(entries(), { now: Date.now() + 5000 });
  assert.equal(one.basis, 'rekey'); assert.equal(one.changes, 1);
  assert.ok(Date.parse(one.since) >= Date.parse(before.since), 'the key began no earlier than the log did');
  await new Promise((r) => setTimeout(r, 15));
  await F.rotateKeys();
  const two = keyAge(entries(), { now: Date.now() + 5000 });
  assert.equal(two.changes, 2);
  assert.ok(Date.parse(two.since) > Date.parse(one.since), 'the second change moved the start');
});

test('the measure is replayable: the same entries and the same `now` give the same answer, and a missing now is refused, not read from the clock', () => {
  const es = [{ kind: 'frame', at: '2026-01-01T00:00:00.000Z' }, { kind: 'rekey', at: '2026-03-01T00:00:00.000Z', body: { from: 'k1' } }];
  const a = keyAge(es, { now: '2026-04-01T00:00:00.000Z' }), b = keyAge(es, { now: Date.parse('2026-04-01T00:00:00.000Z') });
  assert.deepEqual(a, b);
  assert.equal(a.ageMs, 31 * 86400000); assert.equal(a.basis, 'rekey'); assert.equal(a.changes, 1);
  assert.throws(() => keyAge(es), (e) => e.code === 'NO_NOW');
  assert.throws(() => keyAge(es, { now: 'tomorrow' }), (e) => e.code === 'NO_NOW');
});

test('a clock behind the log is skew, with no age (never zero); entries with no time and non-entries are skipped', () => {
  const es = [{ kind: 'rekey', at: '2030-01-01T00:00:00.000Z', body: { from: 'k' } }, null, 5, { kind: 'rekey' }, { kind: 'rekey', at: 'not a time', body: { from: 'k' } }, { kind: 'rekey', at: '2029-01-01T00:00:00.000Z', body: {} }];
  const a = keyAge(es, { now: '2026-01-01T00:00:00.000Z' });
  assert.equal(a.skew, true); assert.equal(a.ageMs, null); assert.equal(a.changes, 1);
  assert.deepEqual(keyAge([], { now: 0 }), { since: null, ageMs: null, changes: 0, basis: 'none', skew: false });
  assert.deepEqual(keyAge(null, { now: 0 }), { since: null, ageMs: null, changes: 0, basis: 'none', skew: false });
  assert.equal(overdue(a, { limitMs: 1000 }).overdue, null, 'skew gives no answer');
});

test('overdue has no default limit: it is the owner\'s, and anything that is not a positive number is refused', () => {
  const age = { ageMs: 10_000, skew: false };
  for (const bad of [undefined, 0, -1, NaN, Infinity, '5', null, {}]) assert.throws(() => overdue(age, { limitMs: bad }), (e) => e.code === 'NO_LIMIT', String(bad));
  assert.throws(() => overdue(age), (e) => e.code === 'NO_LIMIT');
  assert.deepEqual(overdue(age, { limitMs: 5000 }), { overdue: true, over: 5000 });
  assert.deepEqual(overdue(age, { limitMs: 10_000 }), { overdue: false, over: 0 });
  assert.equal(overdue({ ageMs: null, skew: false }, { limitMs: 1 }).overdue, null);
});
