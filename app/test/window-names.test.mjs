// window-names.test.mjs: what the page's modules hand to its scripts goes by a name on `window`. One name given to two things takes the first away without a word: feeds, podcasts and Gmail lost their sealed line to other servers that way (2026-12-30).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const VALUES = new Set(['EODB_ARRIVED', 'EODB_OPENED']);   // one value, set at more than one moment, and not a module
const twice = (page) => { const n = new Map(); for (const [, name] of page.matchAll(/window\.(EODB_[A-Z0-9_]+)\s*=(?!=)/g)) n.set(name, (n.get(name) || 0) + 1); return [...n].filter(([name, k]) => k > 1 && !VALUES.has(name)).map(([name]) => name); };   // regex-ok: our own code, not language
const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('each name the page gives a module is given once', () => {
  assert.ok((page.match(/window\.EODB_[A-Z]/g) || []).length > 50, 'control: the names are found');
  assert.deepEqual(twice(page), []);
  assert.deepEqual(twice(page + '\nwindow.EODB_SEALED=async()=>1;'), ['EODB_SEALED'], 'control: the mistake of that day is seen');
});
