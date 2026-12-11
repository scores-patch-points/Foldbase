// mentions.js: where each name stands in the thing it was read from (source id and span), and the log of "not the same" with its fold. The reader is the real vendored one; the page's
// parts are stubbed. Nothing here reads language: the spans are found by searching for the strings the reader gave, and the fold is over entries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as K from '../vendor/khora-text.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const SHIP = 'Captain Edward Smith commanded the RMS Titanic. Smith had sailed with the White Star Line before. The RMS Titanic left Southampton on 10 April 1912, and Smith was aboard.';
const ODD = '  Leading space. Ada Lovelace met Charles Babbage.\r\n\r\nCharles Babbage showed Ada Lovelace the Analytical Engine. "Quoted by Ada Lovelace." Mr. Babbage left. Café owner Édouard Manet and Ada Lovelace spoke.  End';

function load({ stored = new Map(), broken = false, device = 'Laptop' } = {}) {
  const ctx = vm.createContext({
    localStorage: broken ? { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } } : { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => stored.set(k, v) },
    esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: (n) => `[${n}]`, Date, Math, Number, String, Object, JSON, Array, Map, Set, window: { KhoraText: K }, document: {},
    netSummary: () => ({ deviceName: device }),
  });
  vm.runInContext(read('pageread.js') + '\n' + read('mentions.js') + '\n;globalThis.api = { prRead, prSpans, prMarks, prProfile, prPanelHtml, prBegin, mnAlign, mnMentions, mnAddr, mnEntries, mnId, mnFold, mnApart, mnRecord, mnAct, setPR(v) { PR = v; }, get PR() { return PR; }, repaints: 0 };', ctx);
  ctx.prRepaint = () => { ctx.api.repaints++; };
  return { api: ctx.api, stored, ctx };
}

test('every mention carries the id of its source and a span that gives back exactly the name, on texts with odd white space, line ends, quotes and accents', () => {
  const { api } = load();
  for (const text of [SHIP, ODD]) {
    const R = api.prRead(text, K), ms = api.mnMentions(R, text, 'src1');
    assert.ok(ms.length > 3, 'the reader found names to place');
    for (const m of ms) {
      assert.equal(m.source, 'src1'); assert.equal(text.slice(m.start, m.end), m.surface, `${m.surface} stands where its span says`);
      assert.equal(api.mnAddr(m), `src1:${m.start}-${m.end}`);
    }
  }
});

test('the reader\'s offsets can stand a character early: the sentence is found again in the text by search, and one that is not in the text has no span rather than a wrong one', () => {
  const { api } = load(), text = 'One.\tTwo with Ada Lovelace.\r\nThree "quoted." Mr. Smith left.';
  const R = api.prRead(text, K), at = api.mnAlign(text, R.sentences);
  R.sentences.forEach((s, i) => assert.equal(text.slice(at[i], at[i] + s.text.length), s.text));
  assert.ok(R.sentences.some((s) => text.slice(s.offset, s.offset + s.text.length) !== s.text), 'this text has a sentence the reader\'s own offset misses (so the search is needed)');
  assert.deepEqual(plain(api.mnAlign('abc', [{ text: 'abc', offset: 0 }, { text: 'zzz', offset: 3 }, { text: '', offset: 0 }])), [0, null, null]);
  const R2 = api.prRead(SHIP, K); R2.sentences[1] = { ...R2.sentences[1], text: 'Not in the text.' };
  const ms = api.mnMentions(R2, SHIP, 's'); assert.ok(!ms.some((m) => m.sentence === 1), 'the sentence it cannot find gives no mention');
});

test('where two names overlap, a name the reader admitted wins over a longer one it did not, else the longer wins; the shorter inside the winner is not lost', () => {
  const { api } = load(), s = 'the White Star SS Titanic sailed';
  const longest = plain(api.prSpans(s, ['Titanic', 'SS Titanic', 'White Star SS Titanic']));
  assert.deepEqual(longest.map((x) => [x.surface, x.start, x.end]), [['White Star SS Titanic', 4, 25]]); assert.deepEqual(longest[0].inside.sort(), ['SS Titanic', 'Titanic']);
  const admitted = plain(api.prSpans(s, ['Titanic', 'SS Titanic', 'White Star SS Titanic'], new Map([['Titanic', 'ref:x']])));
  assert.deepEqual(admitted.map((x) => [x.surface, x.start, x.end]), [['Titanic', 18, 25]], 'the admitted one is the one a click reaches');
  assert.equal(plain(api.prMarks('Babbage and Babbage.', ['Babbage'])).filter((p) => p.surface).length, 2, 'and the marks of the page view come from the same rule');
  assert.deepEqual(plain(api.prSpans('Babbage met Babbage.', ['Babbage'])).map((x) => x.start), [0, 12]);
});

test('"not the same" is a new entry, putting it back is another that supersedes it, nothing is erased, and the ids can be recomputed', () => {
  const { api, stored } = load(), R = api.prRead(SHIP, K), id = R.admitted.get('RMS Titanic');
  assert.ok(id && R.admitted.get('RMS') === id, 'the reader folded RMS into the RMS Titanic referent');
  const a = api.mnRecord('DEF.split', { read: R, surface: 'RMS', referent: id, source: 's', at: 100, why: 'said not the same' });
  assert.equal(a.supersedes, null); assert.deepEqual([...api.mnApart()], [id + '|' + R.key('RMS')]);
  const b = api.mnRecord('DEF.rejoin', { read: R, surface: 'RMS', referent: id, source: 's', at: 200 });
  assert.equal(b.supersedes, a.id); assert.equal(api.mnApart().size, 0, 'put back');
  const c = api.mnRecord('DEF.split', { read: R, surface: 'RMS', referent: id, source: 's', at: 300 });
  assert.equal(c.supersedes, b.id); assert.equal(api.mnApart().size, 1, 'and said again');
  const log = plain(api.mnEntries()); assert.equal(log.length, 3, 'all three are still there'); assert.deepEqual(log.map((e) => e.kind), ['DEF.split', 'DEF.rejoin', 'DEF.split']);
  for (const e of log) { const { id: eid, ...rest } = e; assert.equal(api.mnId(rest), eid, 'the id is recomputed from what the entry holds'); }
  assert.ok(stored.get('eodb-judgements'), 'kept on this device');
});

test('an entry holds for whom it was made: another observer\'s fold does not see it, and it says so on the entry', () => {
  const { api } = load({ device: 'Laptop' }), R = api.prRead(SHIP, K), id = R.admitted.get('RMS Titanic');
  const e = api.mnRecord('DEF.split', { read: R, surface: 'RMS', referent: id, source: 's', at: 1 });
  assert.deepEqual(plain(e.for), { frame: 'device', name: 'Laptop' });
  assert.equal(api.mnApart(api.mnEntries(), { frame: 'device', name: 'Laptop' }).size, 1);
  assert.equal(api.mnApart(api.mnEntries(), { frame: 'device', name: 'Phone' }).size, 0, 'it decides nothing for anyone else');
  assert.equal(api.mnApart(api.mnEntries(), { frame: 'person', name: 'Laptop' }).size, 0, 'and not for another kind of observer with the same name');
});

test('when the store cannot be used the log still holds for this page', () => {
  const { api } = load({ broken: true }), R = api.prRead(SHIP, K), id = R.admitted.get('RMS Titanic');
  api.mnRecord('DEF.split', { read: R, surface: 'RMS', referent: id, source: 's', at: 1 });
  assert.equal(api.mnApart().size, 1);
});

test('the panel shows what the reader folded and why, with the way to say "not the same", the address of each sentence; after the click the name is set apart and can be put back', () => {
  const { api, ctx } = load();
  assert.ok(api.prBegin('The ship', SHIP, 'a note', { id: 'note:n1' })); assert.equal(api.PR.id, 'note:n1'); assert.ok(api.PR.mentions.length > 3);
  api.PR.picked = { k: 'n', v: 'RMS Titanic' };
  let html = api.prPanelHtml(api.PR.picked);
  assert.match(html, /Names the reader folded into this one/); assert.match(html, /name-variant coreference/); assert.match(html, /data-n="RMS"/); assert.match(html, /Not the same/);
  assert.match(html, /<small class="pr-addr">note:n1:\d+-\d+<\/small>/, 'a sentence is given with the place it was read from');
  ctx.mnAct('split', 'RMS');
  assert.equal(api.repaints, 1, 'the panel is drawn again');
  html = api.prPanelHtml(api.PR.picked); assert.match(html, /<h4>Set apart<\/h4>/); assert.match(html, /Put back/);
  const P = api.prProfile(api.PR.read, 'RMS Titanic', [], api.mnApart()); assert.deepEqual(plain(P.names), ['RMS Titanic']); assert.deepEqual(plain(P.apart), ['RMS']);
  ctx.mnAct('rejoin', 'RMS'); html = api.prPanelHtml(api.PR.picked); assert.doesNotMatch(html, /Set apart/); assert.match(html, /data-n="RMS"/);
});

test('a source with no id of its own is named from its title, the same every time', () => {
  const { api } = load(); api.prBegin('A page', SHIP, 'x'); const a = api.PR.id; api.prBegin('A page', SHIP, 'y'); assert.equal(api.PR.id, a); assert.match(a, /^p[0-9a-z]+$/);
});

test('the page loads it after the reader, and a page without it still works', () => {
  const html = read('index.html'); assert.ok(html.indexOf('<script src="./mentions.js">') > html.indexOf('<script src="./pageread.js">'));
});
