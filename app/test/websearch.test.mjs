// The search box takes a web address or a search of the web as well as a place in the app. An address is offered first so that Enter opens it; a search is offered last, and is all there is when nothing in the app
// matches. Enter opens it in the app's real browser where there is one, and in a tab of the browser the page is in everywhere else. The functions are cut from the page and run with the real address classifier.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as C from '../browser-core.mjs';

const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const cut = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a >= 0 && b > a, `the page no longer has ${from}`); return page.slice(a, b + to.length); };
const web = cut('/** a setting of the Browser (its search engine', "BZ.command('closetab');}}");
const list = cut('function jumpMatches(q){', 'function jumpRun(n)').replace(/function jumpRun\(n\)$/, '');   // the list builder and the matching of what is in the space that it shares with the search page, up to where the next function begins

function load({ real = false, shownBrowser = false, local = [], blankTab = false, gate = false, extension = false } = {}) {
  const calls = [], res = { html: '' };
  const ctx = vm.createContext({
    BZC: C, JSEL: 0, JUMP: [], jumpItems: () => local.map((l) => ({ icon: 'file-text', label: l, hint: 'Library', run() {} })), esc: (s) => String(s), ic: (n) => `[${n}]`,
    document: { getElementById: () => ({ set innerHTML(h) { res.html = h; } }) }, URL, Number, String, JSON,
    window: { foldbaseHost: real ? { browser: {} } : undefined, open: (...a) => calls.push(['open', ...a]) }, shows: (k) => k === 'browser' && shownBrowser,
    usePasted: () => false, needsExtension: () => gate, extensionHere: () => extension, readWikipedia: () => {}, openSearch: (q) => calls.push(['openSearch', q]), openBrowser: async () => { calls.push(['openBrowser']); }, BZ: { command: (...a) => calls.push(['command', ...a]), state: () => ({ tabs: blankTab ? [{ id: 't1', url: '' }] : [{ id: 't1', url: 'https://a.example/' }], active: 't1' }) }, alert: (m) => calls.push(['alert', m]),
  });
  vm.runInContext(`${web}\n${list}\n;globalThis.api = { webRow, webGo, jumpList, get JUMP() { return JUMP; } };`, ctx);
  return { api: ctx.api, calls, res, ctx };
}

test('an address is offered first, as "Open <site>", and a search of the web last', () => {
  const t = load({ local: ['Files', 'Budget plan'] });
  const a = t.api.webRow('example.com/a/b'); assert.deepEqual([a.label, a.hint, a.web, a.icon], ['Open example.com', 'Web address', 'address', 'globe']);
  assert.equal(t.api.webRow('https://example.org:8080/x?y=1').label, 'Open example.org:8080');
  const s = t.api.webRow('cats and dogs'); assert.deepEqual([s.label, s.hint, s.web], ['Search the web for “cats and dogs”', 'Web search', 'search']);
  t.api.jumpList('example.com'); assert.equal(t.api.JUMP[0].web, 'address', 'an address goes first so Enter opens it');
  t.api.jumpList('budget'); assert.deepEqual(t.api.JUMP.map((i) => i.label), ['Budget plan', 'Search the web for “budget”', 'Read “budget” as a page'], 'what matches here first, the web last, then reading it as a page');
  t.api.jumpList('zzz nothing'); assert.deepEqual(t.api.JUMP.map((i) => i.web), ['search', undefined], 'when nothing here matches the search is first, so Enter searches (reading it as a page is the row after)');
  t.api.jumpList(''); assert.ok(t.api.JUMP.every((i) => !i.web), 'with nothing typed there is no web row');
  assert.match(t.res.html, /Nothing matches|class="jr/, 'and the list is drawn');
});

test('nothing that is not a web address or a search is offered: other schemes, addresses with sign-ins, an empty box, and a page that has not loaded the classifier yet', () => {
  const t = load();
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', 'https://user:pass@example.com', '', '   ']) assert.equal(t.api.webRow(bad), null, JSON.stringify(bad));
  const early = load(); early.ctx.BZC = null; assert.equal(early.api.webRow('example.com'), null, 'no row before the classifier is there');
  t.api.jumpList('javascript:alert(1)'); assert.deepEqual(t.api.JUMP, [], 'and nothing at all is offered for it');
});

test('an address opens in the app\'s own Browser, in a new tab there, wherever the app is running, never in a tab of the browser around it; the Browser\'s empty first tab is replaced, not left beside it', async () => {
  for (const [what, opts] of [['the desktop app\'s Chromium', { real: true }], ['the Browser turned on in Settings', { shownBrowser: true }], ['a plain web page, where the Browser is a frame', {}]]) {
    const t = load(opts); await t.api.webGo('example.com');
    assert.deepEqual(t.calls, [['openBrowser'], ['command', 'open', 'example.com']], what); assert.ok(!t.calls.some((c) => c[0] === 'open'), 'no window of the outside browser is opened: ' + what);
  }
  const blank = load({ blankTab: true }); await blank.api.webGo('example.com'); assert.deepEqual(blank.calls, [['openBrowser'], ['command', 'open', 'example.com'], ['command', 'select', 1], ['command', 'closetab']], 'the empty first tab goes once the address has its own');
  const bad = load({ real: true }); await bad.api.webGo('javascript:alert(1)'); assert.deepEqual(bad.calls.map((c) => c[0]), ['alert'], 'refused, and said so'); assert.match(bad.calls[0][1], /only web addresses/);
  const nothing = load({ real: true }); await nothing.api.webGo('  '); assert.deepEqual(nothing.calls, [], 'an empty box does nothing');
  assert.ok(!page.includes("window.open(c.url,'_blank'"), 'the page has no way left to hand an address to a tab of the browser around it from here');
});

test('a search of the web: where there is a real Chromium it opens in the Browser; everywhere else the app draws the results itself, because a search engine refuses a frame and the Browser would show a blank', async () => {
  const real = load({ real: true }); await real.api.webGo('some words'); assert.deepEqual(real.calls, [['openBrowser'], ['command', 'open', 'some words']], 'the desktop app\'s Chromium can show a search engine');
  for (const opts of [{}, { shownBrowser: true }]) { const t = load(opts); await t.api.webGo('some words'); assert.deepEqual(t.calls, [['openSearch', 'some words']], 'drawn by the app: ' + JSON.stringify(opts)); }
  const addr = load(); await addr.api.webGo('example.com'); assert.deepEqual(addr.calls.map((c) => c[0]), ['openBrowser', 'command'], 'an address is still shown in the Browser');
});

test('in a browser tab that could have the extension and has not, searching and browsing wait for it; with it, a search opens in the Browser', async () => {
  for (const what of ['some words', 'example.com']) { const t = load({ gate: true }); await t.api.webGo(what); assert.deepEqual(t.calls, [['openBrowser']], 'the Browser says what to install, and nothing is sent: ' + what); }
  const has = load({ extension: true }); await has.api.webGo('some words'); assert.deepEqual(has.calls, [['openBrowser'], ['command', 'open', 'some words']]);
});

test('the page says in its words that the box takes an address, and loads the classifier without waiting for the first keystroke', () => {
  assert.ok(page.includes('placeholder="Search, jump to, or enter an address\\u2026"'), 'the palette'); assert.ok(page.includes('<span>Search or enter URL</span>'), 'the box in the panel');
  assert.ok(page.includes("let BZC=null;import('./browser-core.mjs').then(m=>{BZC=m;})"), 'loaded at once');
  assert.ok(page.includes("const w=webRow(q),rr=readRow(q);if(w){if(w.web==='address')JUMP.unshift(w);else JUMP.push(w);}"));
});
