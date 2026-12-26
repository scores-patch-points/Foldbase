// Save a sealed file: what it says a device with the file and the password can do is what this space's rules give a link (web-desktop-4: it promised
// "add to it" while a link, at the start, gives look only until the maker lets the device in).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as R from '../hyphae/rules.mjs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sheet = page.slice(page.indexOf('function saveFileSheet(){'), page.indexOf('async function makeFile(){'));
const gives = (arrival) => { const i = page.indexOf('function fileGives(){'); const ctx = { ENGINE: {}, RS: arrival === undefined ? null : { viewOf: () => ({ arrival }) } }; vm.createContext(ctx); vm.runInContext(page.slice(i, page.indexOf('\nfunction saveFileSheet(', i)), ctx); return ctx.fileGives(); };

test('the sheet says what the rules give, not a fixed promise', () => {
  assert.ok(!sheet.includes('can read everything here and add to it.'), 'no fixed promise');
  assert.ok(sheet.includes("'+fileGives()+'"));
});

test('a new pocket, by the rules it starts with: no plain promise to add', () => {
  const start = R.arrivalOf(R.effectiveRules(Object.fromEntries(Object.entries(R.RULES).map(([k, d]) => [k, { value: d.start }]))));
  assert.notEqual(start, 'writes', 'a link does not write at the start');
  assert.ok(!gives(start).endsWith('and add to it.'), gives(start));
  assert.ok(gives('reads').endsWith('but not change it.'));
});

test('when a link may write, it says so; before the rules are known it promises nothing either way', () => {
  assert.ok(gives('writes').endsWith('and add to it.'));
  assert.ok(gives('waits').includes('once you let them in'));
  assert.equal(gives(undefined), 'Anyone with the file and the password can read everything here.');
});
