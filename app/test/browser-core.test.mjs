// The browser every surface shares (browser-core.mjs): what an address means, how the tabs move, what the space keeps for it and what it never keeps.
// What would show it wrong: an address that is not a web page being loaded; a pinned tab ending up among the others; a history that reaches the log;
// a bookmark that survives its deletion, or a deletion that cannot be undone; a setting or a permission taken on trust from a peer's junk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../browser-core.mjs';
import { openSpace, OPS } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cells = JSON.parse(fs.readFileSync(path.join(here, '..', 'vendor', 'pharos', 'cells.json'), 'utf8'));
const opened = [];
const open = async () => { const sp = await openSpace({ name: 'eodb', backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false }); opened.push(sp); return sp; };
test.after(() => { for (const sp of opened) sp.close(); });

test('1. a web address loads as written, a bare host gets https, and anything else is words to search for', () => {
  assert.equal(C.normalizeUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(C.normalizeUrl('http://example.com'), 'http://example.com/');
  assert.equal(C.normalizeUrl('example.com'), 'https://example.com/');
  assert.equal(C.normalizeUrl('docs.example.org/page#top'), 'https://docs.example.org/page#top');
  assert.equal(C.normalizeUrl('localhost:3000'), 'https://localhost:3000/');
  assert.equal(C.normalizeUrl('192.168.1.1:8080/x'), 'https://192.168.1.1:8080/x');
  assert.equal(C.normalizeUrl('how do tides work'), 'https://www.startpage.com/do/search?q=how%20do%20tides%20work', 'Startpage by default: asked for through a service that does not pass on who asked');
  assert.equal(C.classify('how do tides work', { search: 'duckduckgo' }).url, 'https://duckduckgo.com/?q=how%20do%20tides%20work', 'and any other engine on the list can still be chosen');
  assert.equal(C.normalizeUrl('tides', { search: 'brave' }), 'https://search.brave.com/search?q=tides');
  assert.equal(C.classify('   ').kind, 'empty');
});

test('2. only web pages are ever loaded: not files, scripts, data, ftp, chrome pages, or an address with a sign-in in it', () => {
  for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi', 'chrome://gpu', 'ftp://x.test/', 'view-source:https://x.test', 'blob:https://x.test/1', 'mailto:a@b.co', 'https://user:pw@example.com/']) {
    const c = C.classify(bad);
    assert.equal(c.kind, 'blocked', bad);
    assert.equal(c.url, undefined, bad);
    assert.equal(C.normalizeUrl(bad), undefined, bad);
  }
  assert.deepEqual(C.classify('foldbase:bookmarks'), { kind: 'internal', page: 'bookmarks' });
  assert.deepEqual(C.classify('about:blank'), { kind: 'internal', page: 'newtab' });
  assert.equal(C.classify('foldbase:nonsense').kind, 'blocked');
});

test('3. https first: a plain address is tried over https, except for this machine and its own network', () => {
  assert.deepEqual(C.httpsFirst('http://example.com/a?b=1'), { url: 'https://example.com/a?b=1', upgraded: true, offer: 'http://example.com/a?b=1' });
  for (const same of ['https://example.com/', 'http://localhost:3000/', 'http://router/', 'http://nas.local/', 'http://192.168.0.5/', 'http://10.0.0.2/', 'http://127.0.0.1:8852/', 'http://[::1]:80/', 'http://100.64.1.1/'])
    assert.equal(C.httpsFirst(same).upgraded, false, same);
  assert.equal(C.httpsFirst('http://8.8.8.8/').upgraded, true);
});

test('4. a permission is asked for unless this site already chose; an unlisted one is refused without asking', () => {
  assert.equal(C.permissionFor({}, 'https://a.test', 'media'), 'ask');
  assert.equal(C.permissionFor({}, 'https://a.test', 'usb'), 'deny');
  assert.equal(C.permissionFor({ 'https://a.test': { media: 'allow' } }, 'https://a.test', 'media'), 'allow');
  assert.equal(C.permissionFor({ 'https://a.test': { media: 'allow' } }, 'https://b.test', 'media'), 'ask');
  assert.equal(C.permissionFor({ 'https://a.test': { geolocation: 'junk' } }, 'https://a.test', 'geolocation'), 'ask');
});

test('5. settings keep only known names with allowed values', () => {
  assert.deepEqual(C.settingsOf({}), { search: 'startpage', keep: true, httpsFirst: true, thirdPartyCookies: 'block', startup: 'newtab', home: '', sendTabs: false });
  const s = C.settingsOf({ search: 'bing-of-doom', keep: 'yes', httpsFirst: false, thirdPartyCookies: 'allow', evil: 1, sendTabs: true });
  assert.deepEqual([s.search, s.keep, s.httpsFirst, s.thirdPartyCookies, s.sendTabs, 'evil' in s], ['startpage', true, false, 'allow', true, false]);
});

const urls = (s) => s.tabs.map((t) => t.url);
const open3 = () => ['a', 'b', 'c'].reduce((s, u) => C.reduce(s, { t: 'open', url: u }), C.newBrowser());

test('6. a new tab opens beside the active one and becomes active; a background one does not', () => {
  let s = open3();
  assert.deepEqual(urls(s), ['a', 'b', 'c']);
  assert.equal(C.activeTab(s).url, 'c');
  s = C.reduce(s, { t: 'select', id: 't1' });
  s = C.reduce(s, { t: 'open', url: 'x', background: true });
  assert.deepEqual(urls(s), ['a', 'x', 'b', 'c']);
  assert.equal(C.activeTab(s).url, 'a');
  s = C.reduce(s, { t: 'open', url: 'y' });
  assert.deepEqual(urls(s), ['a', 'y', 'x', 'b', 'c']);
  assert.equal(C.activeTab(s).url, 'y');
});

test('7. pinned tabs stay at the left, whatever is moved, pinned or opened', () => {
  let s = open3();
  s = C.reduce(s, { t: 'pin', id: 't3', on: true });
  assert.deepEqual(urls(s), ['c', 'a', 'b']);
  s = C.reduce(s, { t: 'move', id: 't1', to: 0 });
  assert.deepEqual(urls(s), ['c', 'a', 'b'], 'an unpinned tab cannot be moved in front of a pinned one');
  s = C.reduce(s, { t: 'move', id: 't3', to: 9 });
  assert.deepEqual(urls(s), ['c', 'a', 'b'], 'a pinned tab cannot be moved behind the others');
  s = C.reduce(s, { t: 'select', id: 't3' });
  s = C.reduce(s, { t: 'open', url: 'n' });
  assert.deepEqual(urls(s), ['c', 'n', 'a', 'b']);
  s = C.reduce(s, { t: 'pin', id: 't3', on: false });
  assert.deepEqual(urls(s), ['c', 'n', 'a', 'b'], 'with nothing pinned it takes the front of the rest, where it already was');
  assert.equal(s.tabs.some((t) => t.pinned), false);
});

test('8. closing the active tab selects its right neighbour, else its left; the last close leaves none', () => {
  let s = C.reduce(open3(), { t: 'select', id: 't2' });
  s = C.reduce(s, { t: 'close', id: 't2' });
  assert.equal(C.activeTab(s).url, 'c');
  s = C.reduce(s, { t: 'close', id: 't3' });
  assert.equal(C.activeTab(s).url, 'a');
  s = C.reduce(s, { t: 'close', id: 't1' });
  assert.equal(s.active, null);
  assert.deepEqual(s.tabs, []);
});

test('9. a closed tab can come back where it was, a private one never can, and the list is bounded', () => {
  let s = open3();
  s = C.reduce(s, { t: 'open', url: 'secret', private: true });
  s = C.reduce(s, { t: 'close', id: s.active });
  assert.deepEqual(s.closed, [], 'a private tab leaves nothing to reopen');
  s = C.reduce(s, { t: 'close', id: 't2' });
  assert.equal(s.closed[0].url, 'b');
  s = C.reduce(s, { t: 'reopen' });
  assert.deepEqual(urls(s), ['a', 'b', 'c']);
  assert.deepEqual(s.closed, []);
  assert.equal(C.reduce(s, { t: 'reopen' }), s, 'nothing to reopen changes nothing');
  let many = C.newBrowser();
  for (let i = 0; i < C.CLOSED_MAX + 10; i++) { many = C.reduce(many, { t: 'open', url: `u${i}` }); many = C.reduce(many, { t: 'close', id: many.active }); }
  assert.equal(many.closed.length, C.CLOSED_MAX);
});

test('10. a host can only change what a page really has: unknown fields and unknown tabs are ignored', () => {
  let s = open3();
  const before = s;
  s = C.reduce(s, { t: 'update', id: 't2', patch: { title: 'B', loading: true, pinned: true, private: true, id: 'zz', evil: 1 } });
  const t = s.tabs.find((x) => x.id === 't2');
  assert.deepEqual([t.title, t.loading, t.pinned, t.private, t.id, 'evil' in t], ['B', true, false, false, 't2', false]);
  assert.equal(C.reduce(before, { t: 'update', id: 'nope', patch: { title: 'x' } }), before);
  assert.equal(C.reduce(before, { t: 'select', id: 'nope' }), before);
  assert.equal(C.reduce(before, { t: 'nonsense' }), before);
});

test('11. zoom steps land on the presets and stop at the ends', () => {
  assert.equal(C.zoomStep(1, 'in'), 1.1);
  assert.equal(C.zoomStep(1, 'out'), 0.9);
  assert.equal(C.zoomStep(1.5, 'reset'), 1);
  assert.equal(C.zoomStep(5, 'in'), 5);
  assert.equal(C.zoomStep(0.25, 'out'), 0.25);
});

test('12. history keeps one row per address, newest first, counted, and bounded', () => {
  let h = [];
  h = C.visit(h, { url: 'https://a.test/', title: 'A' }, 1);
  h = C.visit(h, { url: 'https://b.test/', title: 'B' }, 2);
  h = C.visit(h, { url: 'https://a.test/' }, 3);
  assert.deepEqual(h.map((v) => [v.url, v.count, v.last, v.title]), [['https://a.test/', 2, 3, 'A'], ['https://b.test/', 1, 2, 'B']]);
  assert.equal(C.visit(h, { url: 'javascript:1' }), h, 'only web pages are remembered');
  assert.equal(C.visit([], { url: 'https://x.test/' }, 1, 3).length, 1);
  let big = []; for (let i = 0; i < 10; i++) big = C.visit(big, { url: `https://h${i}.test/` }, i, 4);
  assert.equal(big.length, 4);
});

test('13. the address bar offers bookmarks, then open tabs, then visited pages, each address once, private tabs never', () => {
  const r = C.suggest('tide', {
    bookmarks: [{ url: 'https://tides.test/', title: 'Tides' }],
    tabs: [{ url: 'https://tides.test/', title: 'Tides' }, { url: 'https://tide-open.test/', title: 'open' }, { url: 'https://tide-secret.test/', private: true }],
    history: [{ url: 'https://old-tide.test/', title: '', count: 1, last: 1 }, { url: 'https://tide-often.test/', title: '', count: 9, last: 0 }],
  });
  assert.deepEqual(r.map((x) => [x.kind, x.url]), [['bookmark', 'https://tides.test/'], ['tab', 'https://tide-open.test/'], ['history', 'https://tide-often.test/'], ['history', 'https://old-tide.test/']]);
  assert.deepEqual(C.suggest('', {}), []);
});

test('14. the two ops are declared, and the log carries a bookmark, its removal, and the undo of that removal', async () => {
  assert.deepEqual([OPS['browse+'][0], OPS['browse=' ][0]], ['browse', 'browse-set']);
  const sp = await open();
  const bm = C.write.bookmark({ url: 'https://example.com/x', title: 'Example', folder: 'Reading' });
  const e = sp.append(bm.op, bm.body);
  assert.deepEqual(C.fold(sp.view()).bookmarks.map((b) => [b.url, b.title, b.folder]), [['https://example.com/x', 'Example', 'Reading']]);
  const gone = sp.append(...Object.values(C.write.remove(e.id)));
  assert.deepEqual(C.fold(sp.view()).bookmarks, [], 'a removed bookmark is gone');
  sp.append('retract', { of: gone.id, why: 'undo' });
  assert.equal(C.fold(sp.view()).bookmarks.length, 1, 'undoing the removal brings it back');
});

test('15. settings and what a site may do are values with one place: the last one set wins, and null takes a decision back', async () => {
  const sp = await open();
  const put = (w) => sp.append(w.op, w.body);
  put(C.write.setting('search', 'brave')); put(C.write.setting('keep', false)); put(C.write.setting('search', 'kagi'));
  put(C.write.site('https://a.test:8443', 'media', 'allow')); put(C.write.site('https://a.test:8443', 'geolocation', 'deny')); put(C.write.site('https://a.test:8443', 'geolocation', null));
  const f = C.fold(sp.view());
  assert.deepEqual([f.settings.search, f.settings.keep], ['kagi', false]);
  assert.deepEqual(f.sites, { 'https://a.test:8443': { media: 'allow' } });
  assert.equal(C.permissionFor(f.sites, 'https://a.test:8443', 'media'), 'allow');
  assert.equal(C.permissionFor(f.sites, 'https://a.test:8443', 'geolocation'), 'ask');
});

test('16. nothing is written for an address that is not a web page, a setting that does not exist, or a permission that is not one', () => {
  assert.equal(C.write.bookmark({ url: 'javascript:alert(1)' }), undefined);
  assert.equal(C.write.bookmark({ url: 'file:///etc/passwd' }), undefined);
  assert.equal(C.write.later({ url: 'data:text/html,x' }), undefined);
  assert.equal(C.write.send({ to: '', url: 'https://a.test/' }), undefined);
  assert.equal(C.write.setting('nope', true), undefined);
  assert.equal(C.write.setting('search', 'unknown-engine'), undefined);
  assert.equal(C.write.site('not a url', 'media', 'allow'), undefined);
  assert.equal(C.write.site('https://a.test', 'usb', 'allow'), undefined);
  assert.equal(C.write.site('https://a.test', 'media', 'maybe'), undefined);
});

test('17. a peer\'s junk in the log is ignored at the boundary, and never reaches a page address', async () => {
  const sp = await open();
  sp.append('browse+', { k: 'bm', id: 'x1', url: 'javascript:alert(1)', title: 'bad' });
  sp.append('browse+', { k: 'bm', id: 'x2', url: 'https://ok.test/', title: 'ok' });
  sp.append('browse=', { key: 'setting:search', v: 'evil' });
  sp.append('browse=', { key: 'setting:unknown', v: 1 });
  sp.append('browse=', { key: 'site:javascript:1:media', v: 'allow' });
  sp.append('browse=', { key: 'tabs:dev1', v: { name: 'Phone', tabs: [{ url: 'https://t.test/', title: 'T' }, { url: 'file:///x' }] } });
  const f = C.fold(sp.view());
  assert.deepEqual(f.bookmarks.map((b) => b.url), ['https://ok.test/']);
  assert.equal(f.settings.search, 'startpage');
  assert.deepEqual(f.sites, {});
  assert.deepEqual(f.devices.dev1.tabs, [{ url: 'https://t.test/', title: 'T' }]);
});

test('18. a page sent to a device is for that device alone, and once', async () => {
  const sp = await open();
  const w = C.write.send({ to: 'abcdef0123456789', url: 'https://sent.test/', title: 'Read me' });
  sp.append(w.op, w.body);
  const f = C.fold(sp.view());
  assert.equal(C.sentTo(f, 'abcdef0123456789ffff').length, 1);
  assert.equal(C.sentTo(f, '1111111111111111ffff').length, 0);
  assert.equal(C.sentTo(f, 'abcdef0123456789ffff', new Set([f.sends[0].id])).length, 0);
  assert.equal(C.sentTo(f, 'abc').length, 0, 'a short stranger\'s key matches nothing');
});

test('19. history is never written to the log: no op for it exists', () => {
  assert.equal(Object.keys(OPS).filter((o) => o.startsWith('browse')).length, 2);
  assert.equal(typeof C.write.visit, 'undefined');
  assert.equal(typeof C.write.history, 'undefined');
});

test('20. a host is complete only when it has every method the UI calls', () => {
  assert.deepEqual(C.missing(null), C.HOST_METHODS);
  const host = Object.fromEntries(C.HOST_METHODS.map((m) => [m, () => {}]));
  assert.deepEqual(C.missing(host), []);
  delete host.subscribe;
  assert.deepEqual(C.missing(host), ['subscribe']);
});

test('21. a host that owns its tabs says which there are; the state follows it and keeps only what a page has', () => {
  let s = C.reduce(C.newBrowser(), { t: 'sync', tabs: [{ id: 7, url: 'https://a.test/', title: 'A', pinned: true, evil: 1 }, { id: 9, url: 'https://b.test/' }], active: 9 });
  assert.deepEqual(s.tabs.map((t) => [t.id, t.url, t.pinned, 'evil' in t]), [['7', 'https://a.test/', true, false], ['9', 'https://b.test/', false, false]]);
  assert.equal(s.active, '9');
  s = C.reduce(s, { t: 'sync', tabs: [{ id: 7, url: 'https://a.test/' }], active: 9 });
  assert.equal(s.active, '7', 'an active tab that is gone falls to the first');
  assert.equal(C.reduce(s, { t: 'sync', tabs: [], active: null }).active, null);
});

test('22. without a space the same entries are kept in the surface\'s own store, in the same shape, and tell the screen when they change', () => {
  const kv = new Map(); const store = { get: (k) => kv.get(k) ?? null, set: (k, v) => kv.set(k, v) };
  const d = C.dataOf({ store });
  let n = 0; d.onChange(() => n++);
  const w = C.write.bookmark({ url: 'https://example.com/', title: 'Ex' });
  d.write(w);
  assert.deepEqual([d.get().bookmarks.length, n], [1, 1]);
  const id = d.get().bookmarks[0].id;
  d.write(C.write.remove(id));
  assert.deepEqual([d.get().bookmarks.length, n], [0, 2]);
  assert.equal(C.dataOf({ store }).get().bookmarks.length, 0, 'what it kept is what it reads on the next start');
  d.write(C.write.setting('search', 'kagi'));
  assert.equal(C.dataOf({ store }).get().settings.search, 'kagi');
  assert.doesNotThrow(() => d.write(undefined), 'a refused write is nothing');
});

test('23. with a space it reads the log and hears the log change, so a bookmark made elsewhere shows as it arrives', async () => {
  const sp = await open();
  const d = C.dataOf({ space: sp });
  let n = 0; const off = d.onChange(() => n++);
  const before = d.get();
  assert.equal(d.get(), before, 'read again without a change it is the same answer, not folded twice');
  d.write(C.write.bookmark({ url: 'https://example.com/', title: 'Ex' }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(d.get().bookmarks.length, 1);
  assert.ok(n >= 1, 'the screen is told');
  off(); d.close();
});

// ---- two devices over a real relay: the claim that every surface of one space shows the same browser data ---------------------------------------------------
import { startRelay } from '../relay.mjs';

test('24. two devices of one space over a real relay: a bookmark, and between one person\'s devices a setting and a site decision, made on one appear on the other, and a removal on one removes it on both', async () => {
  const relay = await startRelay({ port: 0 });
  try {
    const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
    const A = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, retryMs: 20 }); opened.push(A);
    A.append('ws+', { id: 'w1', name: 'Shared work' });
    const link = await A.share({ routes: [`relay:${relay.url}`] }); await A.settle();
    const G = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, retryMs: 20, join: link }); opened.push(G);
    const da = C.dataOf({ space: A }), dg = C.dataOf({ space: G });
    let told = 0; dg.onChange(() => told++);
    // a setting and a site decision follow one person: the maker compares the other device's code and says it is theirs
    for (const s of [G, A, G, A]) { await s.settle(); await s.syncOnce(); }
    assert.equal(await A.verifyMember(G.devicePub, await G.myCode()), true); A.markMine(G.devicePub); await A.settle();

    da.write(C.write.bookmark({ url: 'https://tides.test/', title: 'Tides' }));
    da.write(C.write.setting('search', 'kagi'));
    da.write(C.write.site('https://tides.test', 'geolocation', 'deny'));
    await A.syncOnce(); await G.syncOnce();
    const g = dg.get();
    assert.deepEqual(g.bookmarks.map((b) => [b.url, b.title]), [['https://tides.test/', 'Tides']], 'the guest sees the founder\'s bookmark');
    assert.equal(g.settings.search, 'kagi');
    assert.equal(C.permissionFor(g.sites, 'https://tides.test', 'geolocation'), 'deny');
    assert.ok(told >= 1, 'the screen of the other device is told when data arrives');

    dg.write(C.write.bookmark({ url: 'https://harbour.test/', title: 'Harbour' }));
    await G.syncOnce(); await A.syncOnce();
    assert.deepEqual(da.get().bookmarks.map((b) => b.url).sort(), ['https://harbour.test/', 'https://tides.test/'], 'and the other way');

    dg.write(C.write.remove(g.bookmarks[0].id, 'unbookmark'));
    await G.syncOnce(); await A.syncOnce();
    assert.deepEqual(da.get().bookmarks.map((b) => b.url), ['https://harbour.test/'], 'a removal on one device removes it on both');
    // signing follows a write within a moment, and the other side checks a signature only when it arrives: settle, exchange, settle
    await A.settle(); await G.settle(); await A.syncOnce(); await G.syncOnce(); await A.settle(); await G.settle();
    const retracted = new Set([g.bookmarks[0].id]); // the engine does not call an entry another device retracted verified, for any op
    assert.ok(A.view().filter((e) => !retracted.has(e.id)).every((e) => e.ok) && G.view().filter((e) => !retracted.has(e.id)).every((e) => e.ok), 'everything else verifies on both sides');
    assert.equal(A.view().filter((e) => e.op.startsWith('browse')).some((e) => JSON.stringify(e.body).includes('visit')), false, 'no history entry exists to sync');
    dg.close(); da.close();
  } finally { await relay.close(); }
});

test('25. a page sent from one device reaches the device it was sent to, and not the sender', async () => {
  const relay = await startRelay({ port: 0 });
  try {
    const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
    const A = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, retryMs: 20 }); opened.push(A);
    const link = await A.share({ routes: [`relay:${relay.url}`] }); await A.settle();
    const G = await openSpace({ holdEverything: true, name: 'eodb', ...mk(), cells, autosync: false, retryMs: 20, join: link }); opened.push(G);
    const w = C.write.send({ to: G.devicePub, url: 'https://sent.test/', title: 'For the desktop' });
    A.append(w.op, w.body);
    await A.syncOnce(); await G.syncOnce();
    assert.equal(C.sentTo(C.fold(G.view()), G.devicePub).length, 1, 'it arrives where it was sent');
    assert.equal(C.sentTo(C.fold(A.view()), A.devicePub).length, 0, 'the sender is not asked to open it');
  } finally { await relay.close(); }
});

test('a home page is an address the person chose, or empty for the new tab page; it is kept only when it is a web address, and the browser can be told to open it on start', () => {
  assert.equal(C.write.setting('home', 'https://example.org/start').body.v, 'https://example.org/start'); assert.equal(C.write.setting('home', '').body.v, '', 'empty puts back the new tab page');
  for (const bad of ['example.org', 'javascript:alert(1)', 'file:///etc/passwd', 'https://', 'https://a b', 'x'.repeat(2001), 5, null]) assert.equal(C.write.setting('home', bad), undefined, String(bad).slice(0, 30));
  assert.equal(C.write.setting('startup', 'home').body.v, 'home'); assert.equal(C.write.setting('startup', 'elsewhere'), undefined);
  assert.equal(C.settingsOf({ 'setting:home': 'https://example.org/' }).home, '', 'a saved value arrives through the fold, not through the raw object'); assert.equal(C.settingsOf({}).home, '');
  const view = [{ id: 'e1', op: 'browse=', body: { key: 'setting:home', v: 'https://example.org/start' }, ts: 1, writer: 'd' }, { id: 'e2', op: 'browse=', body: { key: 'setting:search', v: 'duckduckgo' }, ts: 2, writer: 'd' }]; const f = C.fold(view);
  assert.equal(f.settings.home, 'https://example.org/start'); assert.equal(f.settings.search, 'duckduckgo'); assert.equal(C.classify('tides', { search: f.settings.search }).url, 'https://duckduckgo.com/?q=tides', 'the search box uses the engine that was picked');
});
