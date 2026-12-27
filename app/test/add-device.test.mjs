// add-device.test.mjs: the other ways to let a device in. A code that is scanned only connects (connect.test.mjs); no screen makes a link that lets someone into all of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const html = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');
const ui = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scope-ui.js'), 'utf8');

test('there are two ways to link, and no screen makes a link to everything', () => {
  const ui2 = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'connect-ui.js'), 'utf8');
  for (const words of ['Connect with a user', 'Add a device I control']) assert.ok(ui2.includes(words), words);
  for (const gone of ['Let a person into all of it', 'Link a view-only device', 'With a link', 'Create a share link', 'password-locked link', 'shareInvite(', 'shareSpace(', 'showSignIn(', 'emailSheet(']) assert.ok(!html.includes(gone), gone);
});

test('no narrowed link is offered: a link always carries the key to the whole space', () => {
  assert.ok(!ui.includes('Chosen databases') && !ui.includes('function scopePickerHtml'), 'the choice that could not be kept is gone');
  assert.ok(!html.includes('scopePickerHtml()'), 'and the page asks for no picker');
});
