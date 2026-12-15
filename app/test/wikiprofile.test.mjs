// wikiprofile.js: what Wikipedia and Wikidata say about a name on a page, asked for by a button, shown as candidates with the share of names the reader finds in common with the page, and a choice the person makes that
// connects pages. Run here with the real reader and the real cache logic, and a stand-in for the sites.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as K from '../vendor/khora-text.js';

import { page as wholePage } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const TEXT = 'Ada Lovelace was an English mathematician. Ada Lovelace worked with Charles Babbage on the Analytical Engine. Charles Babbage designed the Analytical Engine in London. Lovelace wrote the first program for the Analytical Engine. Babbage never built the Analytical Engine. London is the capital of England.';
const reply = (obj) => ({ ok: true, status: 200, text: async () => JSON.stringify(obj) });

function load({ stored = new Map(), broken = false, sites = {} } = {}) {
  const asked = [], panel = { innerHTML: '' };
  const fetch = async (u) => { asked.push(u); for (const [frag, body] of Object.entries(sites)) if (u.includes(frag)) { if (body instanceof Error) throw body; return reply(body); } throw new Error('no such site in this test: ' + u); };
  const ctx = vm.createContext({
    localStorage: broken ? { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } } : { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => stored.set(k, v) },
    esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: (n) => `[${n}]`, fetch, Date, Math, Number, String, Object, JSON, Array, Map, Set, Promise, URL, Error, Request, Response, setTimeout, clearTimeout, AbortController, encodeURIComponent, decodeURIComponent, parseInt,
    window: { KhoraText: K }, document: { getElementById: (id) => (id === 'pr-panel' ? panel : null) },
  });
  vm.runInContext([read('webcache.js'), read('pageread.js'), read('wikiprofile.js'), 'globalThis.api = { prRead, prProfile, prRemember, prStoreRead, prPanelHtml, wpSearch, wpTitleOf, wpSummary, wpCorroboration, wpBinds, wpBind, wpUnbind, wpBound, wpBoundIds, wpNamesFor, wpSectionHtml, wpLookup, wpUsePick, wpUnbindPick, wpShowSummary, webLog, setPR(v) { PR = v; }, get PR() { return PR; }, get WP() { return WP; }, setWP(v) { WP = v; } };'].join('\n'), ctx);
  return { api: ctx.api, asked, panel, stored };
}
const ADA = { search: [{ id: 'Q7259', label: 'Ada Lovelace', description: 'English mathematician and writer who worked with Charles Babbage on the Analytical Engine', concepturi: 'x' }, { id: 'Q1', label: 'Ada Lovelace', description: 'American singer', concepturi: 'y' }, { id: 'P9', label: 'not an item', description: '' }] };

test('a search of Wikidata is asked for by name only, through the cache, and gives candidates with their ids and descriptions; what is not an item is left out', async () => {
  const t = load({ sites: { 'wbsearchentities': ADA } }), r = await t.api.wpSearch('Ada Lovelace');
  assert.equal(t.asked.length, 1); assert.match(t.asked[0], /^https:\/\/www\.wikidata\.org\/w\/api\.php\?action=wbsearchentities.*&origin=\*.*&limit=5&search=Ada%20Lovelace$/);
  assert.deepEqual(plain(r.candidates).map((c) => [c.id, c.label, c.description.slice(0, 20), c.url]), [['Q7259', 'Ada Lovelace', 'English mathematicia', 'https://www.wikidata.org/wiki/Q7259'], ['Q1', 'Ada Lovelace', 'American singer', 'https://www.wikidata.org/wiki/Q1']]);
  assert.equal(r.from, 'network'); await t.api.wpSearch('Ada Lovelace'); assert.equal(t.asked.length, 1, 'asked once: the second look is answered from here');
  const none = load({ sites: { wbsearchentities: {} } }); assert.deepEqual(plain((await none.api.wpSearch('Nobody')).candidates), []);
  assert.ok(!t.asked.some((u) => /localStorage|ENGINE/.test(u)), 'nothing but the name is in it'); // regex-ok: checking a url for names of our own state
});

test('the article of an item and its summary are asked for when wanted, and a missing article is said, not invented', async () => {
  const t = load({ sites: { wbgetentities: { entities: { Q7259: { sitelinks: { enwiki: { title: 'Ada Lovelace' } } }, Q2: { sitelinks: {} } } }, 'page/summary/Ada_Lovelace': { title: 'Ada Lovelace', description: 'English mathematician', extract: 'Augusta Ada King was an English mathematician.', thumbnail: { source: 'https://upload.example/a.jpg' }, content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Ada_Lovelace' } } } } });
  assert.equal(await t.api.wpTitleOf('Q7259'), 'Ada Lovelace'); assert.equal(await t.api.wpTitleOf('Q2'), null);
  const s = await t.api.wpSummary('Ada Lovelace'); assert.deepEqual(plain(s), { from: 'network', at: s.at, title: 'Ada Lovelace', description: 'English mathematician', extract: 'Augusta Ada King was an English mathematician.', image: 'https://upload.example/a.jpg', url: 'https://en.wikipedia.org/wiki/Ada_Lovelace' });
  assert.match(t.asked.at(-1), /api\/rest_v1\/page\/summary\/Ada_Lovelace$/, 'the title with underscores, as the site writes it');
});

test('corroboration is the names the reader finds in a candidate\'s own words that are also names on the page: shown, counted, and nothing else', () => {
  const t = load(), R = t.api.prRead(TEXT, K), names = R.surfaces.map((s) => s.surface).filter((n) => n !== 'Ada Lovelace');
  const yes = t.api.wpCorroboration(ADA.search[0].description + '. He also designed other things in London.', names, K, R.key); assert.ok(yes.n >= 2 && yes.shared.includes('Charles Babbage') && yes.shared.includes('Analytical Engine'), JSON.stringify(plain(yes)));
  const no = t.api.wpCorroboration('American singer and songwriter from Texas', names, K, R.key); assert.equal(no.n, 0, 'a namesake shares nothing with this page');
  assert.deepEqual(plain(t.api.wpCorroboration('', names, K, R.key)), { shared: [], n: 0 }); assert.deepEqual(plain(t.api.wpCorroboration('Charles Babbage', [], K, R.key)), { shared: [], n: 0 });
  assert.ok(!/wikipedia|english|mathematician|singer/i.test(read('wikiprofile.js').split('function wpCorroboration')[1].split('\n/* ----')[0].replace(/\/\/.*$/gm, '')), 'no list of words of a language in it: the reader\'s marks are all it compares'); // regex-ok: reading our own source for word lists
});

test('what the person confirmed is kept on this device by the name\'s normal form, read strictly, taken back, and survives a browser that will not keep it', () => {
  const t = load(), a = t.api;
  const b = a.wpBind('charles babbage', { id: 'Q2', label: 'Charles Babbage', description: 'English polymath' }, 'Ada page'); assert.deepEqual([b.id, b.label, b.page], ['Q2', 'Charles Babbage', 'Ada page']);
  a.wpBind('babbage', { id: 'Q2', label: 'Charles Babbage', description: '' }, 'Ada page'); a.wpBind('london', { id: 'Q84', label: 'London', description: '' }, 'p');
  assert.deepEqual(plain(a.wpBoundIds(['babbage', 'charles babbage', 'nobody'])), ['Q2']); assert.deepEqual(plain(a.wpNamesFor('Q2')).map((n) => n.key).sort(), ['babbage', 'charles babbage']);
  a.wpUnbind('babbage'); assert.equal(a.wpBound('babbage'), null); assert.deepEqual(plain(a.wpNamesFor('Q2')).map((n) => n.key), ['charles babbage']);
  const bad = load({ stored: new Map([['eodb-binds', '[1,2]']]) }); assert.deepEqual(plain(bad.api.wpBinds()), {}, 'a store that is not a map is not read as one');
  const broken = load({ broken: true }); broken.api.wpBind('x', { id: 'Q5', label: 'X' }, 'p'); assert.equal(broken.api.wpBound('x').id, 'Q5');
});

test('a name you confirmed joins pages that have a different spelling of it, and the panel says which pages are the same by your word and which only by the name', () => {
  const t = load(), a = t.api, R = a.prRead(TEXT, K), other = a.prRead('The club met Babbage in London. Visitors liked Babbage very much. Everyone praised Babbage.', K);
  assert.ok(other.surfaces.some((x) => x.surface === 'Babbage'), 'the reader finds the shorter spelling on the other page');
  a.wpBind(R.key('Charles Babbage'), { id: 'Q2', label: 'Charles Babbage' }, 'Ada'); a.prRemember('Ada', 'en.wikipedia.org', R, true);
  a.wpBind(other.key('Babbage'), { id: 'Q2', label: 'Charles Babbage' }, 'Other'); a.prRemember('Other', 'a note', other, false);
  const pages = a.prStoreRead(); assert.deepEqual(plain(pages.find((p) => p.title === 'Ada').bound), ['Q2']); assert.ok(pages.every((p) => p.id && typeof p.out === 'boolean'));
  const p = a.prProfile(R, 'Charles Babbage', pages.filter((x) => x.title !== 'Ada')); assert.deepEqual(plain(p.elsewhere), [{ title: 'Other', source: 'a note', via: 'confirmed' }], '"Babbage" and "Charles Babbage" are joined by what you confirmed, not by the spelling');
  const same = a.prProfile(R, 'Analytical Engine', pages.filter((x) => x.title !== 'Ada')); assert.ok(!same.elsewhere.some((e) => e.via === 'confirmed'), 'a name you did not confirm connects nothing by item');
});

test('the section of a name\'s panel: a button that says what it will send before anything is sent, then the candidates with their corroboration, then what you confirmed', async () => {
  const t = load({ sites: { wbsearchentities: ADA, wbgetentities: { entities: { Q7259: { sitelinks: { enwiki: { title: 'Ada Lovelace' } } } } }, 'page/summary': { title: 'Ada Lovelace', extract: 'Augusta Ada King was an English mathematician.' } } }), a = t.api, R = a.prRead(TEXT, K);
  a.setPR({ title: 'Ada <i>', source: 's', read: R, picked: { k: 'n', v: 'Lovelace' }, out: true });
  const P = a.prProfile(R, 'Lovelace', []), idle = a.wpSectionHtml(P, R); assert.match(idle, /Look up “Lovelace”/); assert.match(idle, /This sends “Lovelace” to wikidata\.org\. Nothing is sent until you press it/); assert.equal(t.asked.length, 0, 'drawing it asks nothing');
  const html = a.prPanelHtml({ k: 'n', v: 'Lovelace' }); assert.ok(html.includes('On Wikipedia') && !html.includes('<i>'));
  await a.wpLookup('Lovelace'); assert.equal(a.WP.state, 'done'); assert.equal(t.asked.length, 1); assert.match(t.panel.innerHTML, /Candidates, not confirmed/);
  assert.match(t.panel.innerHTML, /Ada Lovelace.*Q7259.*Shares \d+ names? with this page: [^<]*Analytical Engine/s); assert.match(t.panel.innerHTML, /American singer.*Shares no name with this page/s, 'the namesake is shown too, and says it shares nothing'); assert.match(t.panel.innerHTML, /What was asked.*wikidata\.org · asked/s);
  assert.equal([...t.panel.innerHTML.matchAll(/onclick="wpUsePick\(/g)].length, 2, 'a choice for each, and none made for you');
  a.wpUsePick(0); assert.equal(a.wpBound(R.key('Lovelace')).id, 'Q7259'); assert.match(t.panel.innerHTML, /Confirmed by you on this device/); assert.match(t.panel.innerHTML, /Show the summary/);
  await a.wpShowSummary('Q7259'); assert.match(t.panel.innerHTML, /Augusta Ada King was an English mathematician\./); assert.equal(a.prStoreRead().find((p) => p.title === 'Ada <i>').bound[0], 'Q7259', 'the page now carries what you confirmed');
  a.wpUnbindPick(); assert.equal(a.wpBound(R.key('Lovelace')), null); assert.match(t.panel.innerHTML, /Candidates, not confirmed/, 'taken back: the candidates from the look are there to choose from again, with no new call'); assert.equal(t.asked.length, 3, 'a search, the item, and the summary: nothing more');
});

test('a lookup that fails says so and can be tried again, and one with no candidates says that', async () => {
  const down = load({ sites: { wbsearchentities: new Error('offline') } }); down.api.setPR({ title: 'T', source: 's', read: down.api.prRead(TEXT, K), picked: { k: 'n', v: 'London' }, out: false });
  await down.api.wpLookup('London'); assert.equal(down.api.WP.state, 'failed'); assert.match(down.panel.innerHTML, /Could not look it up: offline/); assert.match(down.panel.innerHTML, /Try again/); assert.match(down.panel.innerHTML, /could not be reached/);
  const empty = load({ sites: { wbsearchentities: { search: [] } } }); empty.api.setPR({ title: 'T', source: 's', read: empty.api.prRead(TEXT, K), picked: { k: 'n', v: 'London' }, out: false }); await empty.api.wpLookup('London'); assert.match(empty.panel.innerHTML, /Wikidata has nothing under that name/);
});

test('nothing is looked up unless the button is pressed, and the page loads the profile after the page reader', () => {
  const profile = read('wikiprofile.js'), reader = read('pageread.js'), page = wholePage();
  assert.ok(!reader.includes('wpLookup') && !reader.includes('wpSearch'), 'reading a page never asks the outside about a name');
  const callers = [...profile.matchAll(/\bwpLookup\(/g)].length; assert.equal(callers, 2, 'wpLookup is defined and called from the button\'s handler only'); // regex-ok: counting calls in our own source
  assert.ok(profile.includes('onclick="wpLookupPick()"') && profile.includes('Nothing is sent until you press it'));
  assert.ok(page.indexOf('<script src="./pageread.js">') < page.indexOf('<script src="./wikiprofile.js">') && page.includes('#pr-panel .wp-c{')); assert.ok(read('installs.mjs').includes("'app/wikiprofile.js'"));
  assert.ok(reader.includes("typeof wpSectionHtml === 'function'") && reader.includes("typeof wpBound === 'function'"), 'and the page reader works without the profile');
});
