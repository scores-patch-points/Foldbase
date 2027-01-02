import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { measure } from '../../tools/dupes.mjs';

/** bytes that look random and are the same on every run: drawn anew each time, about one draw in a hundred cut too few shared pieces to pass */
const bytes = (n, k) => crypto.createCipheriv('aes-256-ctr', Buffer.alloc(32, k), Buffer.alloc(16)).update(Buffer.alloc(n));

test('finds a copied file, and shared bytes even when shifted; random bytes share nothing', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dupes-')), a = bytes(12e6, 1);
  fs.writeFileSync(path.join(d, 'a'), a);
  fs.writeFileSync(path.join(d, 'b-copy'), a);
  fs.writeFileSync(path.join(d, 'c-shifted'), Buffer.concat([Buffer.from('new start'), a]));
  fs.writeFileSync(path.join(d, 'd-other'), bytes(12e6, 2));
  const r = measure(d);
  assert.equal(r.whole, 12e6);
  assert.ok(r.pieces > 7e6 && r.pieces <= 12e6, String(r.pieces));
});
