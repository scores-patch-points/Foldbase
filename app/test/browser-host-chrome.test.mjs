// The extension's host (browser-host-chrome.mjs) over a stand-in for `chrome`: what Chrome reports becomes what the shared UI is told, and what the UI asks for becomes
// the right call on the right tab. What would show it wrong: a tab the UI made up ("t1") being sent to Chrome as tab 0; several Chrome events making several repaints; a
// feature offered that the extension has no API for; a download shown as done while it is still coming; a call on a tab that has just closed throwing into the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../browser-core.mjs';
import { chromeHost, tabOf, downloadOf } from '../browser-host-chrome.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = () => { const f = new Set(); return { addListener: (x) => f.add(x), fire: (...a) => f.forEach((x) => x(...a)) }; };

function fake({ downloads = true, history = true, scripting = true, zoom = true } = {}) {
  const calls = [];
  const rec = (name) => (...a) => { calls.push([name, ...a]); return Promise.resolve(); };
  const tabs = [
    { id: 11, url: 'https://a.test/', title: 'A', active: false, pinned: true, status: 'complete', favIconUrl: 'https://a.test/i.png' },
    { id: 12, url: 'https://b.test/', title: 'B', active: true, audible: true, mutedInfo: { muted: false }, status: 'loading' },
  ];
  const dls = new Map();
  const tabEvents = Object.fromEntries(['onCreated', 'onRemoved', 'onMoved', 'onAttached', 'onDetached', 'onActivated', 'onUpdated', 'onReplaced'].map((n) => [n, ev()]));
  const api = {
    calls, tabsNow: tabs, dls,
    tabs: { ...tabEvents, query: async () => tabs, create: rec('create'), remove: rec('remove'), update: rec('update'), move: rec('move'), goBack: rec('goBack'), goForward: rec('goForward'), reload: rec('reload'), getZoom: async () => 1, ...(zoom ? { setZoom: rec('setZoom') } : {}) },
    windows: { onFocusChanged: ev() },
  };
  if (downloads) api.downloads = { onCreated: ev(), onChanged: ev(), search: async ({ id }) => (dls.has(id) ? [dls.get(id)] : []), cancel: rec('dl-cancel'), open: rec('dl-open'), show: rec('dl-show') };
  if (history) api.history = { search: async () => [{ url: 'https://h.test/', title: 'H', lastVisitTime: 5, visitCount: 3 }, { url: 'chrome://settings/', title: 'no' }, { url: 'file:///x', title: 'no' }], deleteAll: rec('history-clear') };
  if (scripting) api.scripting = { executeScript: rec('exec') };
  return api;
}

test('1. the host is a complete host, and offers only what the extension API has', () => {
  assert.deepEqual(C.missing(chromeHost(fake())), []);
  assert.equal(chromeHost(fake()).surface, false);
  assert.deepEqual(chromeHost(fake()).features.sort(), ['bookmarks', 'downloads', 'history', 'print', 'send', 'tabs', 'zoom']);
  assert.deepEqual(chromeHost(fake({ downloads: false, history: false, scripting: false, zoom: false })).features.sort(), ['bookmarks', 'send', 'tabs']);
  const f = chromeHost(fake()).features;
  for (const never of ['find', 'private', 'cookies', 'permissions']) assert.ok(!f.includes(never), `${never} is not claimed`);
});

test('2. Chrome\'s tabs become the UI\'s tabs: string ids, what a page has, which is active', async () => {
  const r = await chromeHost(fake()).list();
  assert.equal(r.active, '12');
  assert.deepEqual(r.tabs.map((t) => [t.id, t.url, t.pinned, t.loading, t.audible, t.muted, t.icon]), [['11', 'https://a.test/', true, false, false, false, 'https://a.test/i.png'], ['12', 'https://b.test/', false, true, true, false, null]]);
  assert.equal(tabOf({ id: 3, pendingUrl: 'https://p.test/', incognito: true, mutedInfo: { muted: true } }).url, 'https://p.test/');
  assert.deepEqual([tabOf({ id: 3, incognito: true, mutedInfo: { muted: true } }).private, tabOf({ id: 3, mutedInfo: { muted: true } }).muted], [true, true]);
});

test('3. a burst of Chrome events is one fresh list for the UI, and the UI state follows it', async () => {
  const api = fake(), host = chromeHost(api, { settleMs: 10 }), got = [];
  host.subscribe((e) => got.push(e));
  api.tabs.onCreated.fire({}); api.tabs.onUpdated.fire(12, {}, {}); api.tabs.onUpdated.fire(12, {}, {}); api.tabs.onActivated.fire({});
  await sleep(60);
  assert.equal(got.length, 1);
  assert.equal(got[0].t, 'tabs');
  const s = C.reduce(C.newBrowser(), { t: 'sync', tabs: got[0].tabs, active: got[0].active });
  assert.deepEqual([s.tabs.length, s.active, s.tabs[0].pinned], [2, '12', true]);
  api.windows.onFocusChanged.fire(1); await sleep(40);
  assert.equal(got.length, 2, 'a window coming to the front is a change too');
});

test('4. what the UI asks becomes the call on the right tab, and a tab the UI made up is never sent to Chrome', async () => {
  const api = fake(), host = chromeHost(api);
  await host.open({ url: 'https://n.test/' }); await host.open({ url: '' });
  await host.navigate('12', 'https://x.test/'); await host.select('11'); await host.move('12', 0); await host.pin('12', true); await host.close('11');
  for (const what of ['back', 'forward', 'reload', 'hardReload', 'mute', 'unmute']) await host.action('12', what);
  await host.zoom('12', 'in'); await host.zoom('12', 'reset');
  await host.print('12'); await host.action('12', 'stop');
  assert.deepEqual(api.calls.filter((c) => c[0] !== 'exec'), [
    ['create', { url: 'https://n.test/' }], ['create', {}], ['update', 12, { url: 'https://x.test/' }], ['update', 11, { active: true }], ['move', 12, { index: 0 }], ['update', 12, { pinned: true }], ['remove', 11],
    ['goBack', 12], ['goForward', 12], ['reload', 12], ['reload', 12, { bypassCache: true }], ['update', 12, { muted: true }], ['update', 12, { muted: false }], ['setZoom', 12, 1.1], ['setZoom', 12, 1],
  ]);
  assert.equal(api.calls.filter((c) => c[0] === 'exec').length, 2, 'print and stop each run one script in the tab');
  const before = api.calls.length;
  for (const bad of ['t1', '', null, undefined, 'x2']) { await host.close(bad); await host.navigate(bad, 'https://x.test/'); await host.action(bad, 'reload'); await host.select(bad); }
  assert.equal(api.calls.length, before, 'no call for an id Chrome did not give');
});

test('5. a call on a tab that has just closed is not an error', async () => {
  const api = fake();
  api.tabs.update = () => Promise.reject(new Error('No tab with id: 12.'));
  api.tabs.remove = () => Promise.reject(new Error('No tab with id: 12.'));
  const host = chromeHost(api);
  await assert.doesNotReject(async () => { await host.navigate('12', 'https://x.test/'); await host.close('12'); await host.select('12'); });
});

test('6. history is the browser\'s own, only web pages, and can be cleared', async () => {
  const api = fake(), host = chromeHost(api);
  assert.deepEqual(await host.history('h', 50), [{ url: 'https://h.test/', title: 'H', last: 5, count: 3 }]);
  await host.clearHistory();
  assert.deepEqual(api.calls.at(-1), ['history-clear']);
  assert.deepEqual(await chromeHost(fake({ history: false })).history('x'), []);
});

test('7. a download is shown as it is: coming, done, cancelled or failed, and can be cancelled, opened or shown', async () => {
  assert.deepEqual(downloadOf({ id: 1, filename: '/home/me/Downloads/a.zip', url: 'https://x.test/a.zip', bytesReceived: 5, totalBytes: 10, state: 'in_progress' }), { id: '1', name: 'a.zip', url: 'https://x.test/a.zip', received: 5, total: 10, state: 'progress' });
  assert.equal(downloadOf({ id: 2, filename: 'C:\\Users\\me\\b.pdf', state: 'complete', totalBytes: -1 }).name, 'b.pdf');
  assert.equal(downloadOf({ id: 2, state: 'complete', totalBytes: -1 }).total, 0, 'an unknown size is 0, not -1');
  assert.equal(downloadOf({ id: 3, state: 'interrupted', error: 'USER_CANCELED' }).state, 'cancelled');
  assert.equal(downloadOf({ id: 4, state: 'interrupted', error: 'NETWORK_FAILED' }).state, 'failed');
  const api = fake(), host = chromeHost(api), got = [];
  host.subscribe((e) => got.push(e));
  api.downloads.onCreated.fire({ id: 9, filename: 'x.bin', state: 'in_progress', bytesReceived: 0, totalBytes: 100 });
  api.dls.set(9, { id: 9, filename: 'x.bin', state: 'complete', bytesReceived: 100, totalBytes: 100 });
  api.downloads.onChanged.fire({ id: 9 }); await sleep(20);
  assert.deepEqual(got.map((e) => [e.t, e.item.state]), [['download', 'progress'], ['download', 'done']]);
  await host.download('9', 'cancel'); await host.download('9', 'open'); await host.download('9', 'show'); await host.download('nope', 'open');
  assert.deepEqual(api.calls.map((c) => c[0]).filter((n) => n.startsWith('dl-')), ['dl-cancel', 'dl-open', 'dl-show']);
});
