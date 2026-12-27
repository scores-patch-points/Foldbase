// pageread.js: a page that is clickable everywhere. The reading is the vendored reader's own (run here for real on a short passage); what this file adds is run on top of it: finding where the reader's names are
// in the text, marking them, the panel's account of a name, and the remembering of pages read. The page's use of it is read from the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as K from '../vendor/khora-text.js';
import * as C from '../browser-core.mjs';

import { page as wholePage } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const TEXT = 'Ada Lovelace was an English mathematician. Ada Lovelace worked with Charles Babbage on the Analytical Engine. Charles Babbage designed the Analytical Engine in London. Lovelace wrote the first program for the Analytical Engine. Babbage never built the Analytical Engine. London is the capital of England.';

function load({ stored = new Map(), broken = false, notes = {} } = {}) {
  const ctx = vm.createContext({
    localStorage: broken ? { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } } : { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k) },
    esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: (n) => `[${n}]`, Date, Math, Number, String, Object, JSON, Array, Map, Set, window: { KhoraText: K }, document: {}, ENGINE: { readings: { notes, note: async (n) => (broken ? Promise.reject(new Error('no')) : notes[n] ?? null), keepNote: async (n, v) => { if (broken) throw new Error('no'); notes[n] = v; } } },
  });
  vm.runInContext(read('pageread.js') + '\n;globalThis.api = { prRead, prAt, prHas, prMarks, prProfile, prStoreRead, prRemember, prHtml, prPanelHtml, prFirstView, prBegin, prLoad, setPR(v) { PR = v; }, get PR() { return PR; }, PR_KEEP };', ctx);
  return { api: ctx.api, stored, notes };
}

test('the reader reads the passage: its sentences, the names it found in them, the referent it admitted and the things it says it cannot do', () => {
  const { api } = load(), R = api.prRead(TEXT, K);
  assert.equal(R.sentences.length, 6); assert.deepEqual(plain(R.sentences[0]).text, 'Ada Lovelace was an English mathematician.');
  const names = R.surfaces.map((s) => s.surface); for (const n of ['Analytical Engine', 'Charles Babbage', 'Lovelace', 'Babbage']) assert.ok(names.includes(n), `${n} is a name the reader found`);
  assert.equal(R.admitted.get('Analytical Engine'), 'ref:auto:analytical_engine', 'the one it has the evidence to admit');
  assert.ok(R.gaps.some((g) => g.referent === 'ref:auto:analytical_engine' && /pronoun/.test(g.reason)), 'and it says what it did not do: pronouns and descriptions are not bound to it'); // regex-ok: reading our own test fixture's reason label
  assert.ok(R.where[1].includes('Analytical Engine') && R.where[1].includes('Charles Babbage') && R.where[5].includes('London'), 'each sentence knows which of the names are in it');
  assert.equal(R.key('Analytical Engine'), R.key('analytical engine'), 'names compare by the reader\'s own normal form');
});

test('a name is found as a whole word or phrase, never inside another word, and the longest name wins where two overlap', () => {
  const { api } = load();
  assert.equal(api.prAt('Babbage built it', 'Babbage'), 0); assert.equal(api.prAt('The Babbages built it', 'Babbage'), -1, 'a letter after rules it out'); assert.equal(api.prAt('Mr.Babbage', 'Babbage'), 3, 'punctuation before is fine');
  assert.equal(api.prAt('ab12 cd', 'ab'), -1, 'a digit next to it rules it out too'); assert.equal(api.prHas('Analytical Engine here', 'Engine'), true);
  const parts = plain(api.prMarks('Charles Babbage designed the Analytical Engine.', ['Analytical', 'Analytical Engine', 'Babbage', 'Charles Babbage']));
  assert.deepEqual(parts.map((p) => [p.text, p.surface || null]), [['Charles Babbage', 'Charles Babbage'], [' designed the ', null], ['Analytical Engine', 'Analytical Engine'], ['.', null]]);
  assert.deepEqual(plain(api.prMarks('No names here.', ['Babbage'])), [{ text: 'No names here.' }]);
  assert.equal(api.prMarks('Babbage and Babbage.', ['Babbage']).filter((p) => p.surface).length, 2, 'every occurrence');
});

test('the profile of a name: whether the reader admitted it, every name it bound to it, where it is, what it is seen with, the pages read before that have it, and the reader\'s gaps', () => {
  const { api } = load(), R = api.prRead(TEXT, K), here = api.prProfile(R, 'Analytical Engine', [{ title: 'Babbage', source: 'en.wikipedia.org', keys: [R.key('Analytical Engine')] }, { title: 'Other', source: 'x', keys: ['nothing'] }]);
  assert.equal(here.referent, 'ref:auto:analytical_engine'); assert.ok(here.names.includes('Analytical Engine')); assert.ok(here.mentions >= 4);
  assert.deepEqual(plain(here.sentences), [1, 2, 3, 4], 'the sentences it is in, in order'); assert.ok(here.with.some((w) => w.name === 'Charles Babbage' && w.n >= 2), 'and what it is seen with, most often first');
  assert.deepEqual(plain(here.elsewhere), [{ title: 'Babbage', source: 'en.wikipedia.org', via: 'name' }], 'only pages that have the same name'); assert.ok(here.gaps.length > 0);
  const lone = api.prProfile(R, 'London', []); assert.equal(lone.referent, null, 'a name the reader has not admitted is not shown as a referent'); assert.deepEqual(plain(lone.names), ['London']); assert.deepEqual(plain(lone.gaps), []);
});

test('pages read are remembered on this device by their names, sealed and never as plain text in the browser\'s storage, the same page replaces itself, the oldest go past the cap, and a browser that will not keep them still remembers for the page', async () => {
  const t = load({ stored: new Map([['eodb-reads', '[]'], ['eodb-binds', '{}']]) }), R = t.api.prRead(TEXT, K);
  t.api.prRemember('Ada', 'en.wikipedia.org', R); t.api.prRemember('Ada', 'en.wikipedia.org', R); assert.equal(t.api.prStoreRead().length, 1, 'the same page again is not twice');
  assert.ok(t.notes.pages[0].keys.includes(R.key('Analytical Engine')), 'in the sealed store'); await t.api.prLoad(); assert.equal(t.stored.size, 0, 'and what an older version left in the open is gone');
  const again = load({ notes: t.notes }); await again.api.prLoad(); assert.equal(again.api.prStoreRead().length, 1, 'it is there when the app is opened again');
  for (let i = 0; i < t.api.PR_KEEP + 5; i++) t.api.prRemember('p' + i, 's', R); const all = t.api.prStoreRead(); assert.equal(all.length, t.api.PR_KEEP); assert.equal(all.at(-1).title, 'p' + (t.api.PR_KEEP + 4), 'the newest are kept'); assert.ok(!all.some((p) => p.title === 'Ada'), 'and the oldest went');
  const b = load({ broken: true }); b.api.prRemember('x', 's', R); assert.equal(b.api.prStoreRead().length, 1);
});

test('the text and the panel: every sentence is clickable, admitted names are marked as referents and the others only as names, what the text says cannot become markup, and the panel says what it is', () => {
  const t = load(), R = t.api.prRead('<b>Ada Lovelace</b> met Charles Babbage. Charles Babbage designed the Analytical Engine. Babbage never built the Analytical Engine.', K);
  const html = t.api.prHtml(R); assert.equal([...html.matchAll(/class="pr-s"/g)].length, R.sentences.length, 'a clickable span for each sentence'); assert.ok(!html.includes('<b>'), 'what the text says is escaped');
  assert.ok(html.includes('class="pr-m ref"') && /class="pr-m" onclick/.test(html), 'a referent and a plain name are marked differently'); // regex-ok: reading our own markup in a test
  t.api.setPR({ title: 'T <i>', source: 's', read: R, page: true });
  const none = t.api.prPanelHtml(null); assert.match(none, /Click any sentence, or a marked name/); assert.ok(!none.includes('<i>'), 'a title is escaped too');
  const sentence = t.api.prPanelHtml({ k: 's', v: 1 }); assert.match(sentence, /Sentence 2/); assert.match(sentence, /Names in it/);
  const name = t.api.prPanelHtml({ k: 'n', v: 'Analytical Engine' }); assert.match(name, /A referent the reader admitted/); assert.match(name, /What the reader cannot do yet/); assert.match(name, /pronoun and descriptor mentions unresolved/);
  const plainName = t.api.prPanelHtml({ k: 'n', v: 'Charles Babbage' }); assert.match(plainName, /A name seen \d+ times?\. The reader has not admitted it as a referent yet\./);
});

test('"Read as a page" in the search box takes a Wikipedia title or address, and nothing else, and a note or document can be read the same way', () => {
  const page = wholePage(), from = page.indexOf('/** a setting of the Browser (its search engine'), to = page.indexOf('function webRow(q){', from);
  const ctx = vm.createContext({ BZC: C, readWikipedia: () => {}, URL, decodeURIComponent, String });
  vm.runInContext(page.slice(from, to) + ';globalThis.readRow = readRow;', ctx);
  assert.deepEqual([ctx.readRow('ada lovelace').label, ctx.readRow('ada lovelace').hint, ctx.readRow('ada lovelace').read], ['Read “ada lovelace” as a page', 'From Wikipedia', 'search']);
  const a = ctx.readRow('https://en.wikipedia.org/wiki/Analytical_Engine'); assert.deepEqual([a.label, a.read], ['Read “Analytical Engine” as a page', 'address']);
  assert.equal(ctx.readRow('https://example.com/wiki/X'), null, 'only Wikipedia is read this way'); assert.equal(ctx.readRow('https://fr.wikipedia.org/wiki/X'), null, 'and only the English one, which is the one the reader reads'); assert.equal(ctx.readRow('javascript:alert(1)'), null); assert.equal(ctx.readRow(''), null);
  assert.ok(page.includes("srow('file-text','Read as a page','closeM();readItem(PICK)')"), 'a note or document: its item menu'); assert.ok(page.includes('function readItem(x)'));
  assert.match(page, /<script src="\.\/pageread\.js"><\/script>/); for (const rule of ['#pr-layer{', '.pr-m.ref', '#pr-panel']) assert.ok(page.includes(rule), rule);
  assert.ok(read('installs.mjs').includes("'app/pageread.js'"));
});

test('the Wikipedia text is asked for by title only, through the cache, with nothing else sent along', () => {
  const src = read('pageread.js'), at = src.indexOf('async function prWikipedia'), body = src.slice(at, src.indexOf('async function readWikipedia')), cache = read('webcache.js');
  assert.ok(body.includes('webGet(u,') && body.includes('origin=*'), 'through the one crossing, with the API\'s own way of letting a page ask');
  assert.ok(cache.includes("referrerPolicy: 'no-referrer'") && cache.includes("credentials: 'omit'"), 'which sends no referrer and no cookies');
  assert.ok(body.includes('encodeURIComponent(title)') && !body.includes('localStorage') && !body.includes('ENGINE'), 'the title is all that goes, and nothing from the space');
  assert.ok(src.includes('title is sent to wikipedia.org when you press Enter'), 'and the file says so');
});

test('the first view of a text read with nothing beside it lists the referents, the other names and the sentences, each a click; a page beside it keeps its own', () => {
  const t = load(); t.api.setPR(null); const read = t.api.prRead('Charles Babbage designed the Analytical Engine in London. Ada Lovelace wrote about it.', K); t.api.setPR({ title: 'Ada notes', source: 'your space', read, page: false }); const html = t.api.prPanelHtml(null);
  assert.match(html, /<h3>Ada notes<\/h3>/); assert.match(html, /onclick="prPick\('n',this\.dataset\.n\)" data-n="Babbage"/); assert.match(html, /<h4>Sentences<\/h4>/); assert.match(html, /onclick="prPick\('s',0\)"/); assert.ok(!html.includes('Click any sentence'), 'no page beside it to click');
  t.api.setPR({ ...t.api.PR, page: true }); assert.match(t.api.prPanelHtml(null), /Click any sentence, or a marked name/);
});
