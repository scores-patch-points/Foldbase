// searchpage.js: a search of the web answered inside the app, from sources a page may read (Marginalia's public index of the web, and Wikipedia), drawn by the app. Run here with the shapes those sites really return
// (checked on 11 Dec 2026 against the live APIs) and the real cache logic; the page's hooks are read from the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { page as wholePage } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const MARGINALIA = { license: 'x', query: 'cats', page: 1, pages: 1, results: [
  { url: 'https://typelevel.org/cats/', title: 'Cats', description: 'Cats Overview. Cats is a library which provides abstractions &amp; more...', quality: 4.18, format: 'html', resultsFromDomain: 1162, details: [[]] },
  { url: 'javascript:alert(1)', title: 'bad', description: '' }, { url: 'ftp://x.example/', title: 'ftp', description: '' }, { url: 'https://<b>x.example/', title: '<img src=x onerror=1>Odd', description: '<script>1</script>text' }] };
const WIKI = { query: { search: [{ title: 'Cat', snippet: '8&nbsp;million <span class="searchmatch">cats</span> are &quot;kept&quot;', pageid: 1 }, { title: 'Cats (musical)', snippet: '<span class="searchmatch">Cats</span> is a sung-through musical' }] } };

function load({ sites = {}, extra = {} } = {}) {
  const asked = [], rendered = { body: '' }, body = { set innerHTML(h) { rendered.body = h; } }, layer = { hidden: true, set innerHTML(h) { rendered.layer = h; } }, opened = [];
  const ctx = vm.createContext({
    esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: (n) => `[${n}]`, URL, Math, Number, String, Object, JSON, Array, Promise, Error, Date, parseInt, encodeURIComponent,
    WEB_AGE: { search: 1000 }, webGet: async (url, o) => { asked.push([url, o]); for (const [frag, v] of Object.entries(sites)) if (url.includes(frag)) { if (v instanceof Error) throw v; if (typeof v === 'function') return v(); return { data: v, from: 'network', at: 1 }; } throw new Error('nothing in this test for ' + url); },
    document: { getElementById: (id) => (id === 'sp-layer' ? layer : id === 'sp-body' ? body : null), createElement: () => ({ id: '', hidden: false, set innerHTML(h) { rendered.layer = h; } }), body: { append: () => {} } },
    webGo: (u) => opened.push(['webGo', u]), readWikipedia: (t) => opened.push(['read', t]), window: { open: (...a) => opened.push(['tab', ...a]) }, ...extra,
  });
  vm.runInContext(read('searchpage.js') + '\n;globalThis.api = { spPlain, spWebRows, spWikiRows, spSearch, spResultsHtml, openSearch, closeSearch, spOpen, spOutside, spBridge, spSpace, spEngine, spSpaceRun, SP_COUNT, get SP() { return SP; } };', ctx);
  return { api: ctx.api, asked, rendered, layer, opened, ctx };
}

test('what comes back is read as the sites send it: snippets lose their markup and their character references, and only web addresses are kept', () => {
  const { api } = load();
  assert.equal(api.spPlain('8&nbsp;million <span class="searchmatch">cats</span> are &quot;kept&quot; &#8211; &#x41; &unknown;'), '8 million cats are "kept" – A &unknown;');
  const rows = plain(api.spWebRows(MARGINALIA)); assert.deepEqual(rows.map((r) => r.url), ['https://typelevel.org/cats/', 'https://<b>x.example/'], 'javascript: and ftp: are not offered');
  assert.deepEqual(rows[0], { url: 'https://typelevel.org/cats/', title: 'Cats', site: 'typelevel.org', description: 'Cats Overview. Cats is a library which provides abstractions & more...' });
  assert.equal(rows[1].title, 'Odd'); assert.equal(rows[1].description, '1text', 'markup in a title or description goes');
  assert.deepEqual(plain(api.spWebRows(null)), []); assert.deepEqual(plain(api.spWebRows({})), []);
  assert.deepEqual(plain(api.spWikiRows(WIKI)).map((r) => [r.title, r.snippet, r.url]), [['Cat', '8 million cats are "kept"', 'https://en.wikipedia.org/wiki/Cat'], ['Cats (musical)', 'Cats is a sung-through musical', 'https://en.wikipedia.org/wiki/Cats_(musical)']]);
  assert.deepEqual(plain(api.spWikiRows({})), []);
});

test('both sources are asked at once through the cache, by the words searched and nothing else; one that fails does not take the other with it', async () => {
  const t = load({ sites: { 'api.marginalia.nu': MARGINALIA, 'en.wikipedia.org': WIKI } }), r = await t.api.spSearch('cats & dogs');
  assert.equal(t.asked.length, 2); const urls = t.asked.map((a) => a[0]); assert.ok(urls.some((u) => u.startsWith('https://api.marginalia.nu/public/search/cats%20%26%20dogs?count=10')), urls.join('\n')); assert.ok(urls.some((u) => u.includes('srsearch=cats%20%26%20dogs') && u.includes('origin=*')));
  assert.ok(t.asked.every((a) => a[1].as === 'json' && a[1].age === 1000 && a[1].timeout === 8000), 'through the cache, as JSON, for the search kind of age, and given up on after eight seconds');
  assert.deepEqual(plain([r.web.length, r.wiki.length, r.errors, r.from, r.pending]), [2, 2, {}, { web: 'network', wiki: 'network' }, { web: false, wiki: false }]);
  const half = load({ sites: { 'api.marginalia.nu': new Error('the site answered 429'), 'en.wikipedia.org': WIKI } }), h = await half.api.spSearch('x'); assert.deepEqual([h.web.length, h.wiki.length, h.errors.web], [0, 2, 'the site answered 429']);
  const none = load({ sites: { 'api.marginalia.nu': new Error('offline'), 'en.wikipedia.org': new Error('offline too') } }), n = await none.api.spSearch('x'); assert.deepEqual([n.web.length, n.wiki.length, n.errors.web, n.errors.wiki], [0, 0, 'offline', 'offline too']);
});

test('the page of results: web results open in the app\'s Browser, articles open as a page you can click, a tab of the outside browser only when pressed for, and where the results came from is said', async () => {
  const t = load({ sites: { 'api.marginalia.nu': MARGINALIA, 'en.wikipedia.org': WIKI } }); await t.api.openSearch('  cats  ');
  assert.equal(t.api.SP.q, 'cats'); assert.match(t.rendered.layer, /value="cats"/); const html = t.rendered.body;
  assert.match(html, /From the web index<\/h4>/); assert.match(html, /From Wikipedia \(opens as a page you can click\)/); assert.match(html, /onclick="spOpen\(this\.dataset\.u\)" data-u="https:\/\/typelevel\.org\/cats\/">Cats<\/button>/); assert.match(html, /onclick="readWikipedia\(this\.dataset\.t\)" data-t="Cat">Cat<\/button>/);
  assert.match(html, /onclick="spOutside\(this\.dataset\.u\)" data-u="https:\/\/en\.wikipedia\.org\/wiki\/Cat">Open in a browser tab/); assert.ok(!html.includes('<img') && !html.includes('<script'), 'what a site says cannot become markup');
  assert.match(html, /not from a big index/); assert.match(html, /set BRAVE_API_KEY .* or SEARXNG_URL .*on the server that runs this app/, 'with no engine set the page says what to set'); assert.match(html, /Startpage itself has no way for a program to ask it/); assert.match(html, /words you searched were sent to api\.marginalia\.nu and en\.wikipedia\.org/, 'what was sent, and to whom');
  t.api.spOpen('https://typelevel.org/cats/'); assert.deepEqual(t.opened, [['webGo', 'https://typelevel.org/cats/']]); assert.equal(t.layer.hidden, true, 'the results step aside for the Browser');
  t.api.spOutside('https://en.wikipedia.org/wiki/Cat'); assert.deepEqual(t.opened.at(-1), ['tab', 'https://en.wikipedia.org/wiki/Cat', '_blank', 'noopener,noreferrer']);
  const empty = load({ sites: { 'api.marginalia.nu': { results: [] }, 'en.wikipedia.org': { query: { search: [] } } } }); await empty.api.openSearch('zzzzqx'); assert.match(empty.rendered.body, /Nothing came back for “zzzzqx”/);
  const down = load({ sites: { 'api.marginalia.nu': new Error('offline'), 'en.wikipedia.org': WIKI } }); await down.api.openSearch('x'); assert.match(down.rendered.body, /The web could not be reached: offline/); assert.match(down.rendered.body, /From Wikipedia/, 'what could be reached is still shown');
  await t.api.openSearch('   '); assert.equal(t.asked.length, 2, 'an empty search asks nothing');
});

test('the page loads the script, draws the results over the page like the clickable page, and keeps the Browser\'s tabs tidy', () => {
  const page = wholePage();
  assert.match(page, /<script src="\.\/searchpage\.js"><\/script>/); for (const rule of ['#sp-layer{', '.sp-r{', '.sp-t{', '.sp-body{']) assert.ok(page.includes(rule), rule);
  assert.ok(page.includes("if(c.kind==='search'&&!(window.foldbaseHost&&window.foldbaseHost.browser)&&!(typeof extensionHere==='function'&&extensionHere())&&!(window.EODB_SHELL&&window.EODB_SHELL.browser&&!readsPrivately())&&typeof openSearch==='function'){openSearch(text);return;}"), 'a search draws its own results unless something can show the search engine: a real Chromium, or the extension');
  assert.ok(read('installs.mjs').includes("'app/searchpage.js'")); const own = [...read('searchpage.js').matchAll(/.{3}\bfetch\(/g)].map((m) => m[0]); assert.deepEqual(own, ['=> fetch(', '=> fetch('], 'two calls, both handed over as a fetcher: the one that asks the server which engines it has, and the one the cache uses to ask the bridge; a site is asked only through the cache'); // regex-ok: reading our own source for a call
  assert.ok(page.includes('function jumpMatches(q)') && page.includes('JUMP=jumpMatches(q).slice(0,40)'), 'the palette and the search page share one list of what is in the space')
});

test('a slow source does not hold up the quick one: each is shown the moment it answers, what is still being asked is said, and a source that times out says so while the other stays', async () => {
  const slowWeb = () => new Promise((r) => setTimeout(() => r({ data: MARGINALIA, from: 'network', at: 1 }), 80)), t = load({ sites: { 'api.marginalia.nu': slowWeb, 'en.wikipedia.org': WIKI } }), seen = [];
  const search = t.api.openSearch('cats'); await new Promise((r) => setTimeout(r, 30));
  assert.match(t.rendered.body, /Still asking the web…/); assert.match(t.rendered.body, /From Wikipedia/, 'Wikipedia is on the page while the web index is still being asked'); assert.doesNotMatch(t.rendered.body, /From the web index<\/h4>/);
  await search; assert.doesNotMatch(t.rendered.body, /Still asking/); assert.match(t.rendered.body, /From the web index<\/h4>/, 'and the web results join them when they come'); assert.equal(t.api.SP.state, 'done');
  const progress = load({ sites: { 'api.marginalia.nu': slowWeb, 'en.wikipedia.org': WIKI } }); await progress.api.spSearch('x', progress.ctx.webGet, (res) => seen.push(plain(res.pending))); assert.deepEqual(seen, [{ web: true, wiki: false }, { web: false, wiki: false }], 'reported in the order they answered');
  const timeout = load({ sites: { 'api.marginalia.nu': new Error('the site did not answer within 8 seconds'), 'en.wikipedia.org': WIKI } }); await timeout.api.openSearch('cats'); assert.match(timeout.rendered.body, /The web could not be reached: the site did not answer within 8 seconds/); assert.match(timeout.rendered.body, /From Wikipedia/);
  const first = load({ sites: { 'api.marginalia.nu': slowWeb, 'en.wikipedia.org': WIKI } }); const a = first.api.openSearch('one'); await new Promise((r) => setTimeout(r, 10)); const b = first.api.openSearch('two'); await Promise.all([a, b]); assert.equal(first.api.SP.q, 'two', 'a newer search is not overwritten by an older one that answers later');
});

const STATE = (o) => ({ ...o });
const BRIDGE_ROWS = { engine: { id: 'brave', name: 'Brave Search', site: 'api.search.brave.com' }, via: [], results: [{ url: 'https://example.org/cats', title: 'Cats', description: 'About cats' }] };
const SPACE = [{ label: 'Cat photos', hint: 'Folder', icon: 'folder', run() { ran.push('cat photos'); } }, { label: 'Notes on cats', hint: 'Note', icon: 'note', run() { ran.push('notes'); } }];
const ran = [];
const withBridge = (state, sites, extra = {}) => { const fetched = []; const t = load({ sites, extra: { location: { href: 'http://127.0.0.1:8891/index.html' }, fetch: async (u, i) => { fetched.push([u, i]); return state; }, ...extra } }); t.fetched = fetched; return t; };
const ok = (body) => ({ ok: true, status: 200, json: async () => body });

test('the web lane asks this server\'s search bridge when it has an engine, with the browser\'s cookie (the key stays on the server), says who answered, and does not ask Marginalia as well', async () => {
  const t = withBridge(ok({ active: 'brave', engines: [] }), { '/search/web': BRIDGE_ROWS, 'en.wikipedia.org': WIKI }); await t.api.openSearch('cats'); const html = t.rendered.body;
  const bridge = t.asked.find((a) => a[0].includes('/search/web')); assert.equal(bridge[0], 'http://127.0.0.1:8891/search/web?q=cats'); assert.ok(!t.asked.some((a) => a[0].includes('marginalia')), 'the one engine is asked, not two');
  await bridge[1].fetcher(bridge[0], { referrerPolicy: 'no-referrer', credentials: 'omit' }); assert.equal(t.fetched.at(-1)[1].credentials, 'same-origin', 'the pairing cookie goes with the call to the server, and only to it'); assert.equal(t.fetched[0][0], './search/state');
  assert.match(html, /<h4>From Brave Search<\/h4>/); assert.match(html, /data-u="https:\/\/example\.org\/cats">Cats<\/button>/); assert.doesNotMatch(html, /BRAVE_API_KEY/, 'nothing to set up when it is set up');
  assert.match(html, /came from Brave Search \(api\.search\.brave\.com\), asked by the server that runs this app/); assert.match(html, /sent to api\.search\.brave\.com and en\.wikipedia\.org/);
  const searx = withBridge(ok({ active: 'searxng', engines: [] }), { '/search/web': { engine: { id: 'searxng', name: 'your SearXNG', site: 'localhost:8080' }, via: ['bing', 'startpage'], results: BRIDGE_ROWS.results }, 'en.wikipedia.org': WIKI }); await searx.api.openSearch('cats'); assert.match(searx.rendered.body, /<h4>From your SearXNG <small>\(bing, startpage\)<\/small><\/h4>/, 'the engines it merged are named');
});

test('a bridge that fails is shown failing, and the independent index is asked in its place and named as the stand-in; no engine set says what to set, and why it cannot be asked when that is the reason', async () => {
  const t = withBridge(ok({ active: 'brave', engines: [] }), { '/search/web': new Error('Brave Search answered 403 (the key or the address was refused)'), 'api.marginalia.nu': MARGINALIA, 'en.wikipedia.org': WIKI }); await t.api.openSearch('cats');
  assert.match(t.rendered.body, /The search engine this server has set did not answer \(Brave Search answered 403 \(the key or the address was refused\)\), so the independent web index was asked instead\./); assert.match(t.rendered.body, /<h4>From the web index<\/h4>/);
  const off = withBridge(ok({ active: null, engines: [] }), { 'api.marginalia.nu': MARGINALIA, 'en.wikipedia.org': WIKI }); await off.api.openSearch('cats'); assert.match(off.rendered.body, /set BRAVE_API_KEY[^.]*or SEARXNG_URL/);
  assert.deepEqual(plain(await withBridge({ ok: false, status: 401 }, {}).api.spBridge()), { active: null, why: 'open /pair/bridge on this server once, so this browser may use it' });
  assert.equal((await withBridge({ ok: false, status: 404 }, {}).api.spBridge()).why, 'this copy of the server has no search bridge');
  const gone = load({ extra: { fetch: async () => { throw new Error('refused'); } } }); assert.deepEqual(plain(await gone.api.spBridge()), { active: null, why: 'no server is behind this page' });
  const once = withBridge(ok({ active: 'brave' }), {}); await once.api.spBridge(); await once.api.spBridge(); assert.equal(once.fetched.length, 1, 'asked once per page');
});

test('what is in the space comes first, from the same list as the jump palette, opens as it would from there, and is said not to have been sent anywhere', async () => {
  const t = load({ sites: { 'api.marginalia.nu': MARGINALIA, 'en.wikipedia.org': WIKI }, extra: { jumpMatches: (q) => (q === 'cats' ? SPACE : []), closeM: () => ran.push('closeM') } }); await t.api.openSearch('cats'); const html = t.rendered.body;
  assert.ok(html.indexOf('In your space</h4>') > -1 && html.indexOf('In your space</h4>') < html.indexOf('From the web index</h4>'), 'above the web'); assert.match(html, /onclick="spSpaceRun\(0\)" >Cat photos<\/button><div class="sp-u">Folder<\/div>/); assert.match(html, /What is in your space was not sent anywhere/);
  ran.length = 0; t.api.spSpaceRun(1); assert.deepEqual(ran, ['closeM', 'notes']); assert.equal(t.layer.hidden, true, 'the results step aside'); t.api.spSpaceRun(9); assert.equal(ran.length, 2, 'a row that is not there does nothing');
  assert.equal(plain(load({ extra: { jumpMatches: () => Array.from({ length: 30 }, (_, n) => ({ label: 'x' + n })) } }).api.spSpace('x')).length, 6, 'only the first few');
  assert.deepEqual(plain(load({ extra: { jumpMatches: () => { throw new Error('the page is not ready'); } } }).api.spSpace('x')), [], 'a page without the palette has no space lane, and the web still answers');
  const empty = load({ sites: { 'api.marginalia.nu': MARGINALIA, 'en.wikipedia.org': WIKI }, extra: { jumpMatches: () => [] } }); await empty.api.openSearch('cats'); assert.doesNotMatch(empty.rendered.body, /In your space<\/h4>/);
});

test('the same words on Startpage, DuckDuckGo or Brave Search are one press away: in a real Chromium they open in the Browser, elsewhere in a tab of the browser around the app (they cannot be framed); no other engine is offered', async () => {
  const SEARCH = { duckduckgo: 'https://duckduckgo.com/?q=', brave: 'https://search.brave.com/search?q=', startpage: 'https://www.startpage.com/do/search?q=', kagi: 'https://kagi.com/search?q=' };
  const framed = load({ sites: { 'api.marginalia.nu': MARGINALIA, 'en.wikipedia.org': WIKI }, extra: { BZC: { SEARCH } } }); await framed.api.openSearch('how do tides work'); const html = framed.rendered.body;
  assert.deepEqual([...html.matchAll(/class="wchip" onclick="spEngine\(this\.dataset\.id\)" data-id="(\w+)"/g)].map((m) => m[1]), ['startpage', 'duckduckgo', 'brave'], 'the ones that say they do not follow who asked; not Kagi'); assert.match(html, /in a tab of the browser around the app/);
  assert.ok(html.indexOf('Search this on') < html.indexOf('From the web index'), 'at the top, where a person who wants another engine\'s results looks');
  framed.api.spEngine('startpage'); assert.deepEqual(framed.opened.at(-1), ['tab', 'https://www.startpage.com/do/search?q=how%20do%20tides%20work', '_blank', 'noopener,noreferrer']); const n = framed.opened.length; framed.api.spEngine('kagi'); framed.api.spEngine('nope'); assert.equal(framed.opened.length, n, 'an engine that is not offered cannot be named into');
  const desktop = load({ sites: { 'api.marginalia.nu': MARGINALIA, 'en.wikipedia.org': WIKI }, extra: { BZC: { SEARCH }, window: { foldbaseHost: { browser: {} }, open: () => {} } } }); await desktop.api.openSearch('tides'); assert.match(desktop.rendered.body, /in the Browser/);
  desktop.api.spEngine('duckduckgo'); assert.deepEqual(desktop.opened.at(-1), ['webGo', 'https://duckduckgo.com/?q=tides']); assert.equal(desktop.layer.hidden, true);
  const none = load({ sites: { 'api.marginalia.nu': MARGINALIA, 'en.wikipedia.org': WIKI } }); await none.api.openSearch('x'); assert.doesNotMatch(none.rendered.body, /Search this on/, 'with no list of engines there is nothing to offer');
});

test('the engine the person picked in the Browser\'s settings comes first among the links under the search box, whichever it is, and can be opened; one that is neither picked nor on the short list still cannot', async () => {
  const SEARCH = { duckduckgo: 'https://duckduckgo.com/?q=', brave: 'https://search.brave.com/search?q=', startpage: 'https://www.startpage.com/do/search?q=', kagi: 'https://kagi.com/search?q=' };
  const t = load({ sites: { 'api.marginalia.nu': MARGINALIA, 'en.wikipedia.org': WIKI }, extra: { BZC: { SEARCH }, bzSetting: (k) => (k === 'search' ? 'kagi' : undefined) } }); await t.api.openSearch('tides');
  assert.deepEqual([...t.rendered.body.matchAll(/data-id="(\w+)"/g)].map((m) => m[1]), ['kagi', 'startpage', 'duckduckgo', 'brave'], 'the chosen one first, then the short list'); assert.match(t.rendered.body, />Kagi<\/button>/);
  t.api.spEngine('kagi'); assert.deepEqual(t.opened.at(-1), ['tab', 'https://kagi.com/search?q=tides', '_blank', 'noopener,noreferrer']); const n = t.opened.length; t.api.spEngine('nope'); assert.equal(t.opened.length, n);
  const same = load({ sites: { 'api.marginalia.nu': MARGINALIA, 'en.wikipedia.org': WIKI }, extra: { BZC: { SEARCH }, bzSetting: () => 'startpage' } }); await same.api.openSearch('x'); assert.deepEqual([...same.rendered.body.matchAll(/data-id="(\w+)"/g)].map((m) => m[1]), ['startpage', 'duckduckgo', 'brave'], 'no engine twice');
});
