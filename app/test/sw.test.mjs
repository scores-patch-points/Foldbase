// The way back from an earlier version must never be served from that version, under any name the host gives it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('a device held on a version still reaches the versions page, including as /versions', () => {
  const src = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const WAY_BACK = vm.runInNewContext(`${src.split('\n').find((l) => l.startsWith('const WAY_BACK')).split('   //')[0]}\nWAY_BACK`);
  for (const p of ['/versions', '/versions.html', '/versions.mjs', '/sw.js']) assert.ok(WAY_BACK.test(p), p);
  for (const p of ['/', '/index.html', '/engine.mjs']) assert.ok(!WAY_BACK.test(p), p);
});
