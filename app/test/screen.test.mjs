// The personal-info warning, run again by another device (app/screen.mjs). Staged: no stamp until release signers are named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { piiScan, stamp, checkRead, CODE } from '../screen.mjs';

const text = 'write to ada@example.org or call 212-555-0100', bytes = new TextEncoder().encode(text);
const body = (over = {}) => ({ textHash: createHash('sha256').update(bytes).digest('hex'), facts: { possiblePersonalInfo: piiScan(text) }, flags: ['pii'], ...stamp(true), ...over });

test('staged: a reading is not stamped until the launch switch is on', () => { assert.deepEqual(stamp(), {}); assert.equal(stamp(true).made.code, CODE); });

test('the same text gives the same warning; a hidden one is caught', () => {
  assert.equal(checkRead(body(), bytes), 'checked');
  assert.equal(checkRead(body({ facts: {}, flags: [] }), bytes), 'wrong', 'a warning left out');
  assert.equal(checkRead(body({ flags: [] }), bytes), 'wrong');
  assert.equal(checkRead(body({ made: { recipe: 'personal-info', code: 'older' } }), bytes), 'claimed');
  assert.equal(checkRead(body({ made: undefined }), bytes), 'unknown');
  assert.equal(checkRead(body(), new TextEncoder().encode('other')), 'unknown');
  assert.equal(checkRead(body(), null), 'unknown');
});

test('the app scans and stamps through this module, and keeps it for offline use', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes("import * as Screen from './screen.mjs'") && html.includes('EODB_SCREEN.piiScan(') && html.includes('...EODB_SCREEN.stamp()'));
  assert.ok(!html.includes('function piiScan('), 'one copy of the recipe');
  assert.ok(fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8').includes("'./screen.mjs'"));
});
