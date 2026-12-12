// add-device.test.mjs: adding a device is read-write by default, with chosen databases as the deliberate second choice.
// The whole space is pre-selected; a mirror is an explicit opt-in (never the nudge), and the page names what the code keeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const html = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');
const ui = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scope-ui.js'), 'utf8');

test('adding a device defaults to the whole space, read-write', () => {
  assert.ok(html.includes('Add a device'), 'the one way in is named');
  assert.ok(html.includes('Sign-in code for your other device'), 'the code says whose device it is for');
  assert.ok(!html.includes('Mirror code (view only)'), 'no mirror-first copy');
});

test('a mirror is an explicit second choice, not the nudge', () => {
  assert.ok(html.includes('Link a view-only device'), 'the mirror path exists');
  assert.ok(!html.includes('safer choice'), 'nothing pushes toward the mirror');
  assert.ok(html.includes('can change nothing'), 'what a mirror cannot do is said');
  assert.ok(html.indexOf('codeMirror') < 0, 'no leftover mirror-mode state');
  assert.ok(html.indexOf('No view-only devices are linked') < 0, 'no empty mirror shelf');
});

test('the scope picker names databases and defaults to everything', () => {
  assert.ok(ui.includes('What the new device keeps'), 'the choice is asked');
  assert.ok(ui.includes('Whole space'), 'the default names itself');
  assert.ok(ui.includes('Chosen databases'), 'narrowing is explicit');
  assert.ok(ui.includes('New tables and files arrive read-only'), 'the limit of a narrowed link is stated');
  assert.ok(html.includes('scopePickerHtml()'), 'the picker is in the page');
  assert.ok(html.includes('keeps what this device keeps') === false, 'no stale copy');
});
