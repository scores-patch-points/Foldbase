// no work is asked until the immune response finds it warranted (relay-immune.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startRelay } from '../relay.mjs';
import * as Work from '../relay-work.mjs';
import { warranted, makeStarts } from '../relay-immune.mjs';

const put = (url, pass, name = 'a') => fetch(`${url}/o/${name}`, { method: 'PUT', headers: { 'x-relay-pass': pass }, body: 'x' }).then((r) => r.status);
const pass = (i) => String(i).padStart(2, '0').repeat(32);

test('quiet: nothing is asked; one source starting many boxes is', async () => {
  const r = await startRelay({ port: 0, work: Work.settings({ warnBoxes: 3 }) });
  try {
    assert.deepEqual([await put(r.url, pass(1)), await put(r.url, pass(2)), await put(r.url, pass(3))], [201, 201, 201]);
    assert.equal(await put(r.url, pass(4)), 428, 'the fourth new box from one source');
    assert.equal(await put(r.url, pass(1), 'b'), 201, 'a small put into a box it already has stays free');
  } finally { await r.close(); }
});
test('a filling pool warrants it, and it stops by itself', () => {
  const W = Work.settings({});
  assert.equal(warranted(W, { box: 'b', fill: 0.49 }), false);
  assert.equal(warranted(W, { box: 'b', fill: 0.5 }), true);
  let t = 0; const s = makeStarts(() => t); for (let i = 0; i < 10; i++) s.started('a');
  assert.equal(warranted(W, { box: 'b', lately: s.lately('a') }), true);
  t += 25 * 3600 * 1000; assert.equal(s.lately('a'), 0);
});
