// bookmarks.js: a bookmarks file from any browser brought into the space through the Browser's own writer, one address saved by hand, and the home page's cards. Reading the file and choosing what to write are run
// here without a page, with the real writer and reader of bookmarks (browser-core.mjs); the cards and the hooks into the page are checked from the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as C from '../browser-core.mjs';

import { page as wholePage } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const FILE = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE><H1>Bookmarks</H1>
<DL><p>
  <DT><H3 ADD_DATE="1" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
  <DL><p>
    <DT><A HREF="https://example.org/a?x=1&amp;y=2" ADD_DATE="2">Example &amp; &quot;friends&quot;</A>
    <DT><H3>Reading</H3>
    <DL><p>
      <DT><A HREF="https://en.wikipedia.org/wiki/Ada_Lovelace">Ada Lovelace &#8211; Wikipedia</A>
      <DT><A HREF='https://news.example.com/'>News</A>
    </DL><p>
    <DT><A HREF="javascript:alert(1)">bookmarklet</A>
    <DT><A HREF="chrome://settings">Settings</A>
  </DL><p>
  <DT><A HREF="https://top.example.net/">Top level</A>
  <DT><A HREF="https://example.org/a?x=1&amp;y=2">Same again</A>
</DL><p>`;

function load({ view = [], space = true } = {}) {
  const writes = [], rendered = [], sheets = [];
  const ctx = vm.createContext({
    BZC: C, ENGINE: { view: () => view, mirror: false }, appendQ: async (op, body) => { writes.push({ op, body }); }, esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: (n) => `[${n}]`,
    bottomSheet: (t, b) => sheets.push({ t, b }), closeM() {}, render: () => rendered.push(1), U: {}, document: { getElementById: () => null }, URL, Math, Number, String, Object, JSON, Array, Set, Map, Date, Error, parseInt, Promise,
  });
  vm.runInContext(read('bookmarks.js') + '\n;globalThis.api = { bmParse, bmPlan, bmDecode, bmAll, bmImportText, searchWidgetHtml, homeWidgetsHtml, HOME_WIDGETS };', ctx);
  return { api: ctx.api, writes, rendered, sheets, ctx };
}

test('a bookmarks file is read as a browser writes it: folders as a path, links with their titles, character references decoded, both quote styles, and nothing invented', () => {
  const { api } = load(), L = plain(api.bmParse(FILE));
  assert.deepEqual(L.map((x) => [x.url, x.title, x.folder]), [
    ['https://example.org/a?x=1&y=2', 'Example & "friends"', 'Bookmarks bar'], ['https://en.wikipedia.org/wiki/Ada_Lovelace', 'Ada Lovelace – Wikipedia', 'Bookmarks bar / Reading'], ['https://news.example.com/', 'News', 'Bookmarks bar / Reading'],
    ['javascript:alert(1)', 'bookmarklet', 'Bookmarks bar'], ['chrome://settings', 'Settings', 'Bookmarks bar'], ['https://top.example.net/', 'Top level', ''], ['https://example.org/a?x=1&y=2', 'Same again', ''],
  ]);
  assert.deepEqual(plain(api.bmParse('')), []); assert.deepEqual(plain(api.bmParse('<p>no links here</p>')), []); assert.deepEqual(plain(api.bmParse(null)), []);
  assert.equal(api.bmDecode('&lt;a&gt; &#x41;&#66; &unknown; &#99999999;'), '<a> AB &unknown; &#99999999;', 'a reference it does not know is left as it was');
  assert.equal(plain(api.bmParse('<DL><DT><A HREF="https://x.org/">  A   <b>bold</b>\n title </A></DL>'))[0].title, 'A bold title', 'markup in a title goes, spacing is tidied');
});

test('what is written is what the Browser\'s own writer makes: web addresses only, none already bookmarked, and what was left out is counted, not hidden', () => {
  const { api } = load(), links = plain(api.bmParse(FILE)), plan = api.bmPlan(links, ['https://news.example.com/'], C.write);
  assert.deepEqual(plain(plan.entries.map((e) => [e.op, e.body.k, e.body.url, e.body.folder])), [['browse+', 'bm', 'https://example.org/a?x=1&y=2', 'Bookmarks bar'], ['browse+', 'bm', 'https://en.wikipedia.org/wiki/Ada_Lovelace', 'Bookmarks bar / Reading'], ['browse+', 'bm', 'https://top.example.net/', '']]);
  assert.deepEqual([plan.skipped, plan.refused], [2, 2], 'News was already there and the same address came twice; the bookmarklet and the browser page are not web addresses');
  assert.ok(plan.entries.every((e) => /^[0-9a-f]{16}$/.test(e.body.id)), 'each has an id of its own'); // regex-ok: an id format
});

test('bringing a file in writes each new bookmark once, reads them back through the Browser\'s own reader, and a second import of the same file adds nothing', async () => {
  const log = [], t = load({ view: log });
  const r = await t.api.bmImportText(FILE); assert.deepEqual(plain(r), { found: 7, added: 4, skipped: 1, refused: 2 });
  assert.equal(t.writes.length, 4); log.push(...t.writes.map((w, i) => ({ id: 'e' + i, op: w.op, body: w.body, ts: 100 + i, writer: 'd1' })));
  const have = t.api.bmAll(); assert.deepEqual(plain(have.map((b) => b.url)), ['https://top.example.net/', 'https://news.example.com/', 'https://en.wikipedia.org/wiki/Ada_Lovelace', 'https://example.org/a?x=1&y=2'], 'newest first');
  t.writes.length = 0; const again = await t.api.bmImportText(FILE); assert.deepEqual([again.added, again.skipped], [0, 5]); assert.equal(t.writes.length, 0);
  await assert.rejects(load().ctx.BZC ? (async () => { const x = load(); x.ctx.BZC = null; return x.api.bmImportText(FILE); })() : Promise.resolve(), /not loaded/, 'before the Browser\'s code is there it says so');
});

test('Home has a search box and nothing else of bookmarks: they live in the Browser (its bar, its ☆, its start page and its Bookmarks panel), as in every browser', () => {
  const t = load(), all = t.api.homeWidgetsHtml();
  assert.ok(all.startsWith('<div class="widgets">') && all.includes('aria-label="Search"') && !all.includes('Bookmarks'), 'no Bookmarks card on Home');
  assert.match(t.api.searchWidgetHtml(), /onsubmit="event\.preventDefault\(\);webGo\(this\.q\.value\)/);
  assert.equal(plain(t.api.HOME_WIDGETS).length, 1); t.api.HOME_WIDGETS.push(() => { throw new Error('a card that fails'); }); assert.equal(t.api.homeWidgetsHtml(), '', 'a card that fails leaves the page as it was');
  for (const gone of ['bmWidgetHtml', 'bmAddSheet', 'bmAddDone', 'bmSave', 'BM_SHOW', 'bmmsg']) assert.ok(!read('bookmarks.js').includes(gone), `${gone} is not left behind`);
});

test('bringing a file in is offered where bookmarks are: the Browser\'s Bookmarks panel gets a button when the page gives it a way, a view-only device is given none, and the count of what came in is said in a snack', () => {
  const ui = read('browser-ui.mjs'), page = wholePage();
  assert.ok(ui.includes("onExit, importBookmarks = null }) {") && ui.includes("...(importBookmarks ? [el('div', { class: 'bz-act' }, btn('Bring in bookmarks from another browser', 'Bring in a bookmarks file\\u2026', importBookmarks))] : [])"), 'the panel shows it only when given a way');
  assert.ok(page.includes("importBookmarks:typeof bmPickFile==='function'&&!ENGINE.mirror?bmPickFile:null"), 'the page gives one, unless the device only views');
  assert.ok(ui.includes('.bz-act{margin:0 0 10px}'));
  const b = read('bookmarks.js'); assert.ok(b.includes("snack(msg)") && b.includes("'Brought in ' + r.added + ' of ' + r.found + ' bookmarks'"), 'what came in is said');
});

test('the page loads the script, keeps the search box on Home above the path line, and lists the file', () => {
  const page = wholePage();
  assert.match(page, /<script src="\.\/bookmarks\.js"><\/script>/); assert.ok(page.includes("(U.sel==='home'?homeTopHtml():'')+topCrumb()"), 'first thing on Home, above the path');
  assert.equal(page.split('homeWidgetsHtml()').length, 2, 'and drawn only once');
  assert.ok(page.includes("pwaBar()?'':homeWidgetsHtml()"), 'the installed app gets the bar at the very top instead, a browser tab keeps the card');
  for (const rule of ['.widgets{display:grid', '.wcard{', '.wsearch input']) assert.ok(page.includes(rule), rule);
  for (const dead of ['.wbm{', '.wrow{', '.wcard .wh{']) assert.ok(!page.includes(dead), `${dead} is not left behind`);
  assert.ok(page.includes('.wchip{'), 'the search page\'s engine links still use the chip');
  assert.ok(read('installs.mjs').includes("'app/bookmarks.js'"));
});
