// a Foldbase nobody named is told apart by a name from the node names, the same on every device that holds its key
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'), all = JSON.parse(fs.readFileSync(new URL('../vendor/node-names.json', import.meta.url), 'utf8'));
const part = page.slice(page.indexOf('function madeName('), page.indexOf('const ownName='));
const madeName = (root, names = all) => { const c = vm.createContext({ window: { EODB_NAMES: names } }); vm.runInContext(part, c); return c.madeName(root); };

test('the same key gives the same name, different keys mostly different ones', () => {
  const keys = Array.from({ length: 40 }, (_, i) => 'made-up-root-key-' + i), got = keys.map((k) => madeName(k));
  assert.deepEqual(got, keys.map((k) => madeName(k)));
  assert.ok(new Set(got).size >= 37, String(new Set(got).size));
  for (const n of got) assert.match(n, /^[A-Z0-9]/);
});
test('no key or no list: no name is made up', () => { assert.equal(madeName(''), ''); assert.equal(madeName('k', []), ''); });
