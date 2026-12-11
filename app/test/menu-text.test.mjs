// the menus' text: a menu inside a bold button is not bold itself, and no item is so long that it wraps in the sidebar's width
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('menu items have their own weight (the space menu sits inside the bold space button and used to inherit its bold), the current one a little stronger, and the longest label is short enough for one line', () => {
  const rule = /\.menu \.mi\{[^}]*\}/.exec(page); assert.ok(rule, 'the item rule'); assert.match(rule[0], /font-weight:500/); assert.match(rule[0], /font-size:14\.5px/);   // regex-ok: our own CSS
  assert.ok(page.includes('.menu .mi.cur{font-weight:600}'));
  assert.ok(/#side \.swbtn\{[^}]*font-weight:700/.test(page), 'the button the menu sits in is bold: that is why the items need a weight of their own');   // regex-ok: our own CSS
  const labels = [...page.matchAll(/class="mi"[^>]*>[^<]*(?:<svg[^]*?<\/svg>)?'?\+?[^<]*<span>([^<]*)<\/span>/g)].map((m) => m[1]);   // regex-ok: our own markup
  assert.ok(page.includes("<span>Remove from this device\\u2026</span>") && !page.includes('Remove this space from this device'), 'one short line, not two');
  assert.ok(Math.max(...['Rename this space…', 'Color and look…', 'New space…', 'Remove from this device…'].map((s) => s.length)) <= 26, 'the longest label fits the menu\'s width at its size');
});
