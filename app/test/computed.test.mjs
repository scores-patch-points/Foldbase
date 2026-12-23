// Computed entries on the real pharos log (app/computed.mjs): another device remakes them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as core from '../vendor/pharos/core.mjs';
import { weaveComputed, checkComputed } from '../computed.mjs';

core.configure({ cells: JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8')) });
const recipes = { total: (es) => ({ total: es.reduce((n, e) => n + e.body.amount, 0) }) }, v1 = { recipes, version: 'v1' };

test('a total is remade on another device; a false one, another version and a missing input are told apart', () => {
  const a = core.open('t', { writer: 'alice', store: core.memoryStore() });
  const cell = 'INS·Figure';
  core.weave(a, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:item', body: { name: 'item', cell } });
  const items = [3, 4].map((amount, i) => core.weave(a, { cell, kind: 'item', addr: `item:${i}`, body: { amount } }));
  const made = weaveComputed(a, { cell, kind: 'item', addr: 'sum', of: items.map((e) => e.id), recipe: 'total', ...v1 });
  const b = core.open('t', { writer: 'bob', store: core.memoryStore() });
  core.merge(b, a);
  const got = core.entries(b).find((e) => e.id === made.id);
  assert.equal(checkComputed(b, got, v1), 'checked');
  assert.equal(checkComputed(b, got, { recipes, version: 'v2' }), 'claimed');
  assert.equal(checkComputed(b, { ...got, body: { total: 700 } }, v1), 'wrong', 'edited afterwards: not the entry its id names');
  const forged = core.weave(a, { cell, kind: 'item', addr: 'forged', of: items.map((e) => e.id), basis: { computed: { recipe: 'total', version: 'v1' } }, body: { total: 700 } });
  assert.equal(checkComputed(a, forged, v1), 'wrong', 'a lie written as an entry of its own');
  assert.equal(checkComputed(a, items[0], v1), 'unknown', 'typed, not computed');
  const c = core.open('t', { writer: 'carol', store: core.memoryStore() });
  assert.equal(checkComputed(c, got, v1), 'unknown', 'no inputs here');
});
