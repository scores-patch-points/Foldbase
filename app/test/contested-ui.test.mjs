// The words and HTML for contested places (app/contested-ui.mjs). The rule for the words is network-ui.mjs's: say what a person can do, not how it works underneath; no promise about privacy or safety; the technical
// words in JARGON (network-ui.mjs) are not used. The HTML is read as a person would see it, and its buttons are run the way the page would run them, against the model's own worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COPY, allWords, placeHtml, contestedHtml, badgeHtml } from '../contested-ui.mjs';
import { JARGON } from '../network-ui.mjs';
import { contested, settle } from '../contested.mjs';
import { foldOf, A, B, S, scaffold, edit, cell, put, shownBlock } from './fixtures/contested-world.mjs';

const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();   // regex-ok: strips tags from our own HTML to read what a person would see, not language
const found = (s) => JARGON.filter((bad) => new RegExp(`\\b${bad.replace(' ', '\\s+')}\\b`, 'i').test(s));   // regex-ok: a lint of our own fixed copy
const PROMISE = /\b(safe|safely|safety|secure|securely|security|anonymous|anonymously|anonymity|private|privately|privacy|guarantee|guaranteed|untraceable|protected)\b/i;   // regex-ok: a lint of our own fixed copy

/** a world with a paragraph and a cell both changed on two devices at once */
function clashed() {
  const w = scaffold(); edit(w, A, 'Meet at nine'); edit(w, B, 'Meet at ten, in the other room'); cell(w, A, 'ten'); cell(w, B, 'twenty'); w.syncAll();
  const log = w.L, D = foldOf(log); return { w, log, D, places: contested(log, D, { self: A }) };
}

test('1. every sentence is in plain words: none of the technical words, no promise about privacy or safety, and the check itself can fail', () => {
  const words = allWords(); assert.ok(words.length > 20, `there is copy to check: ${words.length}`);
  for (const s of words) { assert.deepEqual(found(s), [], `technical word in: ${s}`); assert.ok(!PROMISE.test(s), `a promise in: ${s}`); assert.ok(s.trim().length > 0 && !/undefined|\[object|NaN/.test(s), s); }   // regex-ok: a lint of our own fixed copy
  const { places } = clashed(), html = contestedHtml(places, { ago: () => '5 min ago' }), seen = text(html);
  assert.deepEqual(found(seen), [], 'and so is everything the screen says once it is drawn with real places'); assert.ok(!PROMISE.test(seen));
  assert.ok(words.some((s) => s === COPY.title) && words.some((s) => s === COPY.history), 'the lint reads the same sentences the screen uses');
  assert.deepEqual(found('Open the log and check your key.'), ['key', 'log'].sort((a, b) => JARGON.indexOf(a) - JARGON.indexOf(b)), 'positive control: the check finds a technical word');
  assert.ok(PROMISE.test('Your edits are kept safe and private.'), 'and a promise');
});

test('2. a paragraph: both texts, who wrote each and when, which one the page shows now, a button for each, and a box for words of one\'s own', () => {
  const { places, D } = clashed(), p = places.find((x) => x.kind === 'block');
  const html = placeHtml(p, { ago: (ts) => (ts ? `at ${ts}` : '') }), seen = text(html);
  assert.match(seen, /In “Plan”/);
  assert.ok(seen.includes('Meet at nine') && seen.includes('Meet at ten, in the other room'), 'both texts are on the screen');
  assert.ok(seen.includes(COPY.who.here) && seen.includes(COPY.who.other), 'and who wrote each: this device, and another');
  for (const v of p.versions) assert.ok(seen.includes(`at ${v.entries[0].at}`), 'and when (the page\'s own way of saying it is handed in)');
  assert.equal(html.split('settleContested(this.dataset.p, this.dataset.v)').length - 1, p.versions.length, 'a button for each version');
  assert.equal((html.match(/data-v="\d"/g) || []).length, p.versions.length);   // regex-ok: counting attributes in our own HTML
  assert.equal(html.split(COPY.shown).length - 1, 1, 'one of them says it is the one showing now');
  const shownText = shownBlock(D), at = html.indexOf(COPY.shown), mine = html.slice(html.lastIndexOf('<div class="card"', at), html.indexOf('</button>', at));
  assert.ok(mine.includes(shownText), 'and it is the one the page\'s own fold shows');
  assert.ok(/<textarea/.test(html) && html.includes(COPY.useOwn), 'a box for words of one\'s own');   // regex-ok: reading our own HTML
});

test('3. a table cell: the table, the column and the row in words, both values, and no box for one\'s own (what a column takes is not known here)', () => {
  const { places } = clashed(), p = places.find((x) => x.kind === 'cell'), html = placeHtml(p, {}), seen = text(html);
  assert.match(seen, /In Budget: Amount, Row 1/); assert.ok(seen.includes('ten') && seen.includes('twenty'));
  assert.ok(!/<textarea/.test(html), 'no box for a value of one\'s own');   // regex-ok: reading our own HTML
  assert.equal(html.split('data-v=').length - 1, 2);
});

test('4. the panel: a count, what happened in words, the places; nothing at all when there are none; a read-only device is told why it cannot choose', () => {
  const { places } = clashed(), html = contestedHtml(places), seen = text(html);
  assert.ok(seen.includes(COPY.count(2)) && seen.includes(COPY.intro) && seen.includes(COPY.history) && seen.includes(COPY.editToo));
  assert.equal(html.split('data-contested="').length - 1, 2, 'both places');
  assert.equal(contestedHtml([]), ''); assert.equal(contestedHtml(null), ''); assert.equal(badgeHtml(0), '');
  assert.ok(text(badgeHtml(2)).includes(COPY.badge(2)) && text(badgeHtml(1)).includes(COPY.badge(1)), 'the count, for one and for several');
  const ro = contestedHtml(places, { canSettle: false }), roSeen = text(ro);
  assert.ok(!/<button/.test(ro) && !/<textarea/.test(ro), 'a device that cannot make changes is offered no buttons');   // regex-ok: reading our own HTML
  assert.ok(roSeen.includes(COPY.readOnly) && roSeen.includes('Meet at nine'), 'it can still read both versions, and is told why it cannot choose');
  assert.ok(!seen.includes(COPY.readOnly), 'positive control: a device that can choose is not told it cannot');
});

test('5. what is in a document cannot break the page: names, texts and ids with angle brackets and quotes are shown as words and never become markup', () => {
  const nasty = '"><img src=x onerror=alert(1)><script>alert(2)</script>\'';
  const place = { id: `block:d"1:${nasty}`, kind: 'block', where: { doc: 'd1', block: 'b1' }, label: { doc: nasty }, shown: 0, heads: ['e1', 'e2'],
    versions: [{ text: nasty, entries: [{ id: 'e1', writer: nasty, device: 'x', at: 1, who: 'other' }] }, { text: 'plain', entries: [{ id: 'e2', writer: 'y', device: 'y', at: 2, who: 'here' }] }] };
  const html = placeHtml(place, { who: () => nasty });
  assert.ok(!/<img|<script/i.test(html.replace(/&lt;/g, '')), 'no element made from what was typed');   // regex-ok: reading our own HTML
  assert.ok(!html.includes('onerror=alert(1)>'), 'and the quote that would close an attribute is escaped');
  assert.ok(text(html).includes(nasty), 'but a person reads exactly what was typed');
  assert.ok(html.includes('data-p="block:d&quot;1:'), 'ids go in attributes, escaped');
});

test('6. long and empty versions: a long text is cut with an ellipsis and says so; an empty value is shown as nothing, not as a blank', () => {
  const p = { id: 'cell:t:r:f', kind: 'cell', where: {}, label: { table: 'T', field: 'F', row: 'R' }, shown: null, heads: [], versions: [{ value: 'x'.repeat(5000), entries: [{ id: 'a', writer: 'w', at: 1, who: 'other' }] }, { value: null, entries: [{ id: 'b', writer: 'v', at: 2, who: 'other' }] }, { value: '', entries: [{ id: 'c', writer: 'u', at: 3, who: null }] }] };
  const seen = text(placeHtml(p, {}));
  assert.ok(seen.includes('x'.repeat(600) + '…') && !seen.includes('x'.repeat(601)), 'cut at 600 characters, with an ellipsis');
  assert.equal(seen.split(COPY.empty).length - 1, 2, 'an empty value and a null are each shown as "(nothing)"');
  assert.ok(seen.includes(COPY.who.unknown), 'a writer nothing is known of is a device');
  assert.ok(!seen.includes(COPY.shown), 'and when the page shows none of them, none is marked');
});

test('7. the buttons, run the way the page runs them: each calls settleContested with the place and the version, and the whole thing ends the clash', () => {
  const { w, places } = clashed(), p = places.find((x) => x.kind === 'block');
  const html = placeHtml(p, {}), calls = [];
  // what a click does: the handler's own code, with `this` an element whose data-* are the attributes as the markup has them
  const attrs = (tag) => Object.fromEntries([...tag.matchAll(/data-(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2].replace(/&quot;/g, '"').replace(/&amp;/g, '&')]));   // regex-ok: reading our own HTML
  const run = (tag, extra = {}) => { const code = /onclick="([^"]*)"/.exec(tag)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'); const el = { dataset: attrs(tag), parentNode: { querySelector: () => ({ value: extra.own }) } }; new Function('settleContested', `return function () { ${code} };`)((...a) => calls.push(a)).call(el); };   // regex-ok: reading our own HTML
  const buttons = html.match(/<button[^>]*>/g);   // regex-ok: reading our own HTML
  assert.equal(buttons.length, p.versions.length + 1, 'a button for each version, and one for words of one\'s own');
  run(buttons[1]); assert.deepEqual(calls[0], [p.id, '1'], 'the second version\'s button names this place and version 1');
  run(buttons[2], { own: 'Meet at noon' }); assert.deepEqual(calls[1], [p.id, 'own', 'Meet at noon'], 'the box\'s button hands over what was typed');
  // the page's side, as the hook is written in the report: find the place, settle it, append what it makes
  const page = (pid, which, own) => { const q = contested(w.L, foldOf(w.L), { self: A }).find((x) => x.id === pid); const s = settle(q, which === 'own' ? { text: own } : { version: +which }); put(w, S, s); };
  w.sync(S, A); w.sync(S, B);
  page(...calls[1]);
  assert.equal(contested(w.L, foldOf(w.L)).filter((x) => x.id === p.id).length, 0, 'the paragraph is settled'); assert.equal(shownBlock(foldOf(w.L)), 'Meet at noon', 'and shows the words that were typed');
  page(...[contested(w.L, foldOf(w.L), { self: A }).find((x) => x.kind === 'cell').id, '0']);
  assert.deepEqual(contested(w.L, foldOf(w.L)), [], 'and the cell too: nothing is left on the screen');
});
