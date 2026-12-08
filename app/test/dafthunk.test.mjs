// Dafthunk's steps run as Foldbase nodes, wired to Foldbase's own, and the run lands in the log
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NODE_TYPES, runAutomation } from '../automation.mjs';

console.log = () => {};
const node = (id, type, fields = {}) => ({ id, type, fields });
const wire = (from, fromPort, to, toPort) => ({ from, fromPort, to, toPort });

test('their steps are in the palette, without their fetch', () => {
  const ids = Object.keys(NODE_TYPES).filter((t) => t.startsWith('df:'));
  assert.ok(ids.length > 60, `${ids.length}`);
  assert.ok(ids.includes('df:addition') && !ids.includes('df:fetch'));
});

test('a Foldbase node feeds their steps', async () => {
  const r = await runAutomation({ nodes: [node('t', 'text', { text: 'hello' }), node('u', 'df:string-to-upper-case'), node('c', 'df:string-concat', { input_2: '!' })],
    edges: [wire('t', 'text', 'u', 'string'), wire('u', 'result', 'c', 'input_1')] });
  assert.equal(r.results.c.output.result, 'HELLO!', JSON.stringify(r.results));
});

test('typed fields become numbers, and a failure is reported on its node', async () => {
  const ok = await runAutomation({ nodes: [node('a', 'df:addition', { a: '2', b: '3' })], edges: [] });
  assert.equal(ok.results.a.output.result, 5);
  const bad = await runAutomation({ nodes: [node('d', 'df:division', { a: '1', b: '0' })], edges: [] });
  assert.equal(bad.ok, false);
  assert.match(bad.results.d.error, /zero/i);
});

test('a node after a failed one is reported, not a crash', async () => {
  const r = await runAutomation({ nodes: [node('d', 'df:division', { a: '1', b: '0' }), node('a', 'df:addition', { b: '1' })], edges: [wire('d', 'result', 'a', 'a')] });
  assert.equal(r.ok, false);
  assert.equal(r.results.a.ok, false);
  assert.match(r.results.a.error, /skipped/);
});
