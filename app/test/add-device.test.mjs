// add-device.test.mjs: adding a device is one flow — your other device, read-write. There is no read-only fork any more:
// no mirror code to show, no mirror section to fill, no choice to offer. The engine still honors mirrors made before,
// so this holds the page to the rule, not the engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const html = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');

test('the page offers one sign-in code, for your other device', () => {
  assert.ok(html.includes('Add a device'), 'the one way in is named');
  assert.ok(html.includes('Sign-in code for your other device'), 'the code says whose device it is for');
  assert.ok(!html.includes('showSignIn(true)'), 'no call asks for a mirror code');
  assert.ok(!html.includes('Link a view-only device'), 'no button offers a view-only device');
  assert.ok(!html.includes('Mirror code'), 'no mirror code is named');
  assert.ok(!html.includes('codeMirror'), 'no state tracks which kind of code is showing');
});

test('nothing invites a new read-only device', () => {
  assert.ok(!html.includes('No view-only devices are linked.'), 'no empty mirror section to fill');
  const wired = [...html.matchAll(/ENGINE\[(\w+)\s*\?\s*'mirrorLink'/g)];
  assert.deepEqual(wired, [], 'the page never asks the engine for a mirror link');
});
