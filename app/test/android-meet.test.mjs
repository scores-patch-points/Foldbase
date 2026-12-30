// The Android app syncs a space to no server, and Messages still has a place to meet and a link anybody can open.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { relaysOf, inviteLink, readInvite } from '../pairs.mjs';

const window = { addEventListener() {} };
new Function('window', readFileSync(new URL('../../android/web/config.js', import.meta.url), 'utf8'))(window);

test('the space itself names no server, and Messages does', () => {
  assert.equal(relaysOf(window.EODB_ROUTES).length, 0);
  const meet = relaysOf([...window.EODB_ROUTES, ...window.EODB_MEET]);
  assert.ok(meet.length >= 1 && !meet.some((r) => r.includes('workers.dev')), 'a place to meet, and none on Cloudflare');
  const ui = readFileSync(new URL('../messages-ui.js', import.meta.url), 'utf8');
  assert.ok(ui.includes('window.EODB_MEET') && ui.includes('window.EODB_SITE'));
});

test('an invite made in the app opens on the website', () => {
  const link = inviteLink({ relays: relaysOf(window.EODB_MEET), secret: 'a'.repeat(64) }, window.EODB_SITE);
  assert.ok(link.startsWith('https://foldbase.org/link.html#i='));
  assert.deepEqual(readInvite(link).relays, relaysOf(window.EODB_MEET));
});
