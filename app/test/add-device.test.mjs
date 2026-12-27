// add-device.test.mjs: the other ways to let a device in. A code that is scanned only connects (connect.test.mjs); a link that lets someone into all of it is text, a deliberate choice, and names what it keeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const html = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');
const ui = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scope-ui.js'), 'utf8');

test('letting a person into all of it says what it is', () => {
  assert.ok(html.includes('Let a person into all of it'), 'the heading says it is everything');
  assert.ok(html.includes('Whoever opens it '), 'the link says what it gives, and it is not a picture');
  assert.ok(!html.includes('Mirror code (view only)'), 'no mirror-first copy');
});

test('the giver names the device before its code is ever shown', () => {
  assert.ok(html.includes('Who or what is it for?'), 'naming happens before the code is generated');
});

test('a mirror is an explicit second choice, not the nudge', () => {
  assert.ok(html.includes('Link a view-only device'), 'the mirror path exists');
  assert.ok(!html.includes('safer choice'), 'nothing pushes toward the mirror');
  assert.ok(html.includes('can change nothing'), 'what a mirror cannot do is said');
  assert.ok(html.indexOf('codeMirror') < 0, 'no leftover mirror-mode state');
  assert.ok(html.indexOf('No view-only devices are linked') < 0, 'no empty mirror shelf');
});

test('no narrowed link is offered: a link always carries the key to the whole space', () => {
  assert.ok(!ui.includes('Chosen databases') && !ui.includes('function scopePickerHtml'), 'the choice that could not be kept is gone');
  assert.ok(!html.includes('scopePickerHtml()'), 'and the page asks for no picker');
});
