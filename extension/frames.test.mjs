// sites inside the web app (frames.js), against a stand-in for the browser's own API: the rule is made for a Foldbase tab and for nothing else
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { watchFrames, originsOf, rule, HOSTED, HEADERS } from './frames.js';

const event = () => { const fns = []; return { addListener: (f) => fns.push(f), fire: (...a) => Promise.all(fns.map((f) => f(...a))), fns }; };
const fake = () => {
  const rules = new Map(), kept = {}, ran = [], registered = [];
  const api = {
    rules, ran, registered,
    declarativeNetRequest: { updateSessionRules: async ({ removeRuleIds = [], addRules = [] }) => { for (const id of removeRuleIds) rules.delete(id); for (const r of addRules) rules.set(r.id, r); } },
    webNavigation: { onBeforeNavigate: event(), onCommitted: event(), onErrorOccurred: event(), onCompleted: event(), onHistoryStateUpdated: event(), onReferenceFragmentUpdated: event() },
    runtime: { onMessage: event(), onInstalled: event(), getManifest: () => ({ version: '9' }) },
    tabs: { onRemoved: event(), get: async (id) => ({ id, url: api.url }), query: async () => [] },
    storage: { session: { get: async (k) => ({ [k]: kept[k] }), set: async (o) => Object.assign(kept, structuredClone(o)) } },
    scripting: { executeScript: async (o) => ran.push(o), registerContentScripts: async (o) => registered.push(...o), unregisterContentScripts: async () => {} },
  };
  return api;
};
const app = 'https://foldbase.org';
const start = (built) => { const api = fake(), w = watchFrames(api, { built: async () => built }); return { api, w }; };
const hello = (api, sender, msg = { t: 'foldbase:hello' }) => new Promise((resolve) => { const kept = api.runtime.onMessage.fns[0](msg, sender, resolve); if (!kept) resolve('not mine'); });
const from = (origin, tab = 7, frameId = 0) => ({ origin, frameId, tab: { id: tab } });

test('the rule names one tab, only its frames, who may have started them, and only takes the refusal to be framed off them', () => {
  assert.deepEqual(rule(7, ['foldbase.org']).condition, { tabIds: [7], resourceTypes: ['sub_frame'], initiatorDomains: ['foldbase.org'] });
  assert.deepEqual(rule(7, ['a']).action.responseHeaders.map((h) => [h.header, h.operation]), HEADERS.map((h) => [h, 'remove']));
});

test('only Foldbase and the sites shown in its own frames may start a frame that gets it, so a page the tab moves on to gets nothing even before the rule is gone', async () => {
  const { api, w } = start();
  await hello(api, from(app));
  const starters = () => api.rules.get(7)?.condition.initiatorDomains;
  assert.deepEqual(starters(), ['foldbase.org']);
  await api.webNavigation.onCommitted.fire({ tabId: 7, frameId: 2, parentFrameId: 0, url: 'https://site.example/page' }); await w.settled();
  await api.webNavigation.onCommitted.fire({ tabId: 7, frameId: 3, parentFrameId: 2, url: 'https://inner.example/' }); await w.settled();
  await api.webNavigation.onCommitted.fire({ tabId: 7, frameId: 4, parentFrameId: 0, url: 'about:blank' }); await w.settled();
  await api.webNavigation.onCommitted.fire({ tabId: 8, frameId: 2, parentFrameId: 0, url: 'https://other.example/' }); await w.settled();
  assert.deepEqual(starters(), ['foldbase.org', 'site.example'], 'a frame inside a site, and another tab, add nothing');
  await hello(api, from(app));
  assert.deepEqual(starters(), ['foldbase.org'], 'a reload starts again');
});

test('a Foldbase tab gets it; another site, a frame inside a page, or a look-alike address does not', async () => {
  const { api } = start();
  assert.equal(await hello(api, from('https://foldbase.org.evil.example', 1)).then((r) => r.ok), false);
  assert.equal(await hello(api, from('http://foldbase.org', 2)).then((r) => r.ok), false);
  assert.equal(await hello(api, from(app, 3, 4)).then((r) => r.ok), false, 'a page inside a frame cannot ask');
  assert.equal(api.rules.size, 0);
  assert.deepEqual(await hello(api, from(app)), { ok: true, version: '9' });
  assert.deepEqual([...api.rules.keys()], [7]);
  assert.equal(await hello(api, from(app), { t: 'status' }), 'not mine', 'other questions are left to the worker');
});

test('the address it was downloaded from is trusted too, only over https or on this computer', async () => {
  assert.deepEqual(originsOf('https://my.example').slice(HOSTED.length), ['https://my.example']);
  assert.deepEqual(originsOf('http://localhost:8852').slice(HOSTED.length), ['http://localhost:8852']);
  for (const no of ['http://my.example', 'http://192.168.1.4:8852', 'https://my.example/path', 'nonsense', '', undefined]) assert.equal(originsOf(no).length, HOSTED.length, String(no));
  const { api } = start('https://my.example');
  assert.equal((await hello(api, from('https://my.example'))).ok, true);
});

test('the rule goes when the tab leaves Foldbase or closes, and stays while it moves within it', async () => {
  const { api, w } = start();
  await hello(api, from(app));
  await api.webNavigation.onBeforeNavigate.fire({ tabId: 7, frameId: 0, url: `${app}/#x` });
  await api.webNavigation.onBeforeNavigate.fire({ tabId: 7, frameId: 3, url: 'https://site.example/' }); await w.settled();
  assert.equal(api.rules.size, 1);
  await api.webNavigation.onBeforeNavigate.fire({ tabId: 7, frameId: 0, url: 'https://site.example/' }); await w.settled();
  assert.equal(api.rules.size, 0);
  api.url = `${app}/`;   // it did not go after all
  await api.webNavigation.onErrorOccurred.fire({ tabId: 7, frameId: 0 }); await w.settled();
  assert.equal(api.rules.size, 1);
  await api.webNavigation.onCommitted.fire({ tabId: 7, frameId: 0, url: 'https://site.example/' }); await w.settled();
  assert.equal(api.rules.size, 0, 'a redirect away is caught when it lands');
  await hello(api, from(app)); await api.tabs.onRemoved.fire(7); await w.settled();
  assert.equal(api.rules.size, 0);
});

test('only a frame held directly by a Foldbase tab is asked where it is', async () => {
  const { api } = start();
  await hello(api, from(app));
  await api.webNavigation.onCompleted.fire({ tabId: 8, frameId: 2, parentFrameId: 0 });
  await api.webNavigation.onCompleted.fire({ tabId: 7, frameId: 0, parentFrameId: -1 });
  await api.webNavigation.onCompleted.fire({ tabId: 7, frameId: 5, parentFrameId: 2 });
  assert.equal(api.ran.length, 0);
  await api.webNavigation.onCompleted.fire({ tabId: 7, frameId: 2, parentFrameId: 0 });
  assert.deepEqual([api.ran[0].target, api.ran[0].args], [{ tabId: 7, frameIds: [2] }, [app]]);
});

test('the manifest puts the bridge on the published addresses and on no others', () => {
  const m = JSON.parse(fs.readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'));
  const bridge = m.content_scripts.find((c) => c.js.includes('app-bridge.js'));
  assert.deepEqual(bridge.matches, HOSTED.map((o) => `${o}/*`));
});
