// The Android app's browser host (browser-host-android.mjs), against a stand-in for the shell: what it says to the web views and what it makes of what they say.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { androidHost, GOOGLE } from '../browser-host-android.mjs';
import { missing, FEATURES } from '../browser-core.mjs';

function shell() {
  const sent = []; let hear = null;
  return { sent, send: (o) => sent.push(o), listen: (f) => { hear = f; return () => { hear = null; }; }, say: (o) => hear?.(o) };
}

test('it is a whole host, and names only features the browser knows', () => {
  const host = androidHost({ shell: shell(), view: { devicePixelRatio: 2.625 }, every: 0 });
  assert.deepEqual(missing(host), []);
  assert.ok(host.features.every((f) => FEATURES.includes(f)));
  assert.ok(!host.features.includes('private'), 'web views share their cookies, so no tab is called private');
});

test('a page is told of as seen by the site; a Google sign-in is said to be refused, not got round', () => {
  const s = shell(), host = androidHost({ shell: s, every: 0 }), got = [];
  host.subscribe((e) => got.push(e));
  s.say({ t: 'tab', id: 't1', patch: { url: 'https://example.com/', loading: true } });
  s.say({ t: 'tab', id: 't1', patch: { url: 'https://accounts.google.com/v3/signin' } });
  s.say({ t: 'tab', id: 't1', patch: { loading: false } });
  assert.deepEqual(got.map((e) => [e.patch.way, e.patch.say]), [['device', null], ['device', GOOGLE], [undefined, undefined]]);
});

test('the web view has the place the page leaves, and none while the browser has something drawn there', () => {
  const s = shell(), host = androidHost({ shell: s, view: { devicePixelRatio: 2 }, every: 0 });
  host.bounds({ x: 0, y: 100, width: 400, height: 600, visible: true });
  host.bounds({ x: 0, y: 100, width: 400, height: 600, visible: true });
  host.bounds({ x: 0, y: 100, width: 400, height: 600, visible: false });
  host.bounds({ x: 0, y: 0, width: 0, height: 0, visible: true });
  assert.deepEqual(s.sent.map((m) => [m.y, m.h, m.dpr, m.visible]), [[100, 600, 2, true], [100, 600, 2, false], [0, 0, 2, false]]);
});

test('it steps aside when something of the app is drawn over the place', () => {
  const s = shell(), host = androidHost({ shell: s, every: 0 });
  let over = null;
  const hole = { contains: () => false, getBoundingClientRect: () => ({ x: 0, y: 100, width: 400, height: 600 }), ownerDocument: { elementFromPoint: () => over || hole } };
  host.mount(hole);
  host.bounds({ visible: true });
  over = { a: 'menu' }; host.bounds({ visible: true });
  assert.deepEqual(s.sent.map((m) => m.visible), [true, false]);
});

test('commands reach the shell; leaving closes every page', async () => {
  const s = shell(), host = androidHost({ shell: s, every: 0 });
  host.open({ id: 't1', url: 'https://example.com/' }); host.show('t1'); host.action('t1', 'back'); host.configure({ keep: true, thirdPartyCookies: 'block' }); await host.clear(); host.dispose();
  assert.deepEqual(s.sent.map((m) => m.c), ['open', 'show', 'act', 'configure', 'clear', 'closeAll']);
  assert.equal(s.sent[3].thirdPartyCookies, false);
});
