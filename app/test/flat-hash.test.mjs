// The flat sha256 (tools/upstream/flat-hash) gives every hash the one before it gave, and Node's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import * as now from '../vendor/pharos/core.mjs';
const hex = (u) => Buffer.from(u).toString('hex');
test('every length to 300, and some long ones, as Node hashes them', () => {
  for (const n of [...Array(301).keys(), 4095, 4096, 70_001]) { const d = randomBytes(n); assert.equal(hex(now.sha256(d)), createHash('sha256').update(d).digest('hex'), `length ${n}`); }
});
test('a part of a larger buffer is hashed as itself', () => { const d = randomBytes(500); assert.equal(hex(now.sha256(new Uint8Array(d).subarray(3, 200))), createHash('sha256').update(d.subarray(3, 200)).digest('hex')); });
