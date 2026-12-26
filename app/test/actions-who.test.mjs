// Actions says 'You' for what this device did, whichever time it was opened: a writer's name is the device and the tab, and each open is a new tab.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const at = page.indexOf('const whoIs=');
const src = page.slice(page.includes('const devOf=') ? page.indexOf('const devOf=') : at, page.indexOf('\n', at));
const who = (mine, w) => { const ctx = { ENGINE: { writer: mine } }; vm.createContext(ctx); vm.runInContext(src + '\nthis.whoIs=whoIs;', ctx); return ctx.whoIs(w); };

test('the same device, opened again, is You', () => {
  assert.equal(who('a1b2c3d4.t2', 'a1b2c3d4.t1'), 'You');
  assert.equal(who('guest.a1b2c3d4.t2', 'guest.a1b2c3d4.t1'), 'You');
});

test('another device is Another device', () => {
  assert.equal(who('a1b2c3d4.t2', 'e5f6a7b8.t2'), 'Another device');
  assert.equal(who('guest.a1b2c3d4.t2', 'guest.e5f6a7b8.t2'), 'Another device');
  assert.equal(who('a1b2c3d4.t2', 'guest.a1b2c3d4.t2'), 'Another device');
});
