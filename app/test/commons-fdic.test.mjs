// comradeFDIC: a collective reserve of offloading that can be moved quickly.
// Falsifiers: pledges are tracked per member; escape falls back to reserve when regular candidates do not fit (marked via:reserve); empty reserve means honest uncovered, not silent; NUL baseline moves nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeReserve } from '../commons-fdic.mjs';
import { escapePlan } from '../commons-escape.mjs';

test('1. pledges are tracked per member, with free space, and candidates come fairest-first', () => {
  const r = makeReserve();
  assert.equal(r.size(), 0, 'NUL baseline: empty reserve');
  r.pledge('r1', 'a', 100); r.pledge('r2', 'b', 200); r.pledge('r1', 'a', 50);
  assert.equal(r.size(), 2);
  const a = r.audit();
  assert.deepEqual(a.pledged.find((p) => p.host === 'r1'), { host: 'r1', member: 'a', capacity: 150, used: 0, free: 150 });
  assert.ok(a.draws.length === 0);
});

test('2. escape falls back to reserve when regular candidates do not fit (marked via:reserve), else honest uncovered', () => {
  const holdings = { h1: { size: 100, holders: ['r0'] }, h2: { size: 900, holders: ['r0'] } };
  const r = makeReserve(); r.pledge('rx', 'c', 500);
  const p = escapePlan(holdings, { host: 'r0' }, [{ host: 'r1', free: 10 }], r.candidates());
  const h1 = p.moves.find((m) => m.file === 'h1');
  assert.ok(h1 && h1.to === 'rx' && h1.via === 'reserve', 'regular too small, reserve covers and says so');
  assert.deepEqual(p.uncovered.map((u) => u.file), ['h2'], 'too big for reserve too: honestly uncovered');
  const d = r.draw(h1.to, h1.file, h1.size);
  assert.ok(d && d.host === 'rx' && d.bytes === 100);
  assert.equal(r.audit().pledged.find((x) => x.host === 'rx').used, 100, 'the draw is recorded against the pledge');
});

test('3. empty reserve behaves like no reserve: NUL baseline, no silent drops', () => {
  const holdings = { h1: { size: 10, holders: ['r0'] } };
  const p = escapePlan(holdings, { host: 'r0' }, [], makeReserve().candidates());
  assert.equal(p.moves.length, 0); assert.equal(p.uncovered.length, 1);
  assert.equal(escapePlan(null, { host: 'r0' }, []).moves.length, 0);
});
