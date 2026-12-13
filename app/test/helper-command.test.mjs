// The helper command must run as pasted: it carries its own passphrase, and shows as text when the clipboard refuses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = process.env.APP_DIR || new URL('..', import.meta.url).pathname;
const src = fs.readFileSync(app + '/people.js', 'utf8');

test('the copied helper command carries its own passphrase', () => {
  assert.ok(src.includes('PW="\' + pw + \'"\\nnode app/headless.mjs'), 'two lines: the passphrase first, then the run');
  assert.ok(src.includes('getRandomValues(new Uint8Array(18))'), 'made up on the spot, not a word the person reuses');
  assert.ok(src.includes('save the first line, it unlocks the helper every restart'), 'told to keep it, because a restart asks again');
});

test('a refused clipboard leaves the command on the screen instead of swallowing it', () => {
  assert.ok(src.includes("id = 'hcmd'") && src.includes('copy the two lines below by hand'), 'selectable text, not a dead error');
});
