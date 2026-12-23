// mentions.js: where each name stands in the thing it was read from (source id and span), and the sayings "not the same" / "the same" in the space's stream with their fold. The reader is the real vendored one; the page's
// parts are stubbed. Nothing here reads language: the spans are found by searching for the strings the reader gave, and the fold is over entries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as K from '../vendor/khora-text.js';
import { deadSet } from '../history.mjs';
import { openSpace } from '../engine.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const SHIP = 'Captain Edward Smith commanded the RMS Titanic. Smith had sailed with the White Star Line before. The RMS Titanic left Southampton on 10 April 1912, and Smith was aboard.';
const ODD = '  Leading space. Ada Lovelace met Charles Babbage.\r\n\r\nCharles Babbage showed Ada Lovelace the Analytical Engine. "Quoted by Ada Lovelace." Mr. Babbage left. Café owner Édouard Manet and Ada Lovelace spoke.  End';

const cells = JSON.parse(fs.readFileSync(new URL('../vendor/pharos/cells.json', import.meta.url), 'utf8'));
/** the page's parts with a stand-in for the space's stream (live: ENGINE.view(), appendQ), or none; `H` is the real history reader */
function load({ live = false, writer = 'wA', declined = false, space = null } = {}) {
  const log = [], snacks = []; let clock = 0, n = 0;
  const ENGINE = space || { writer, view: () => log };
  const ctx = vm.createContext({
    esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: (n) => `[${n}]`, Date, Math, Number, String, Object, JSON, Array, Map, Set, Promise, window: { KhoraText: K }, document: {}, snack: (m) => snacks.push(m),
    ...(live || space ? { ENGINE, H: { deadSet }, appendQ: async (op, body) => { if (declined) return { id: null, body }; if (space) { const e = space.append(op, body); return { id: e.id, body }; } const e = { id: 'e' + ++n, seq: log.filter((x) => x.writer === ENGINE.writer).length + 1, writer: ENGINE.writer, ts: 1000, op, body }; log.push(e); return { id: e.id, body }; } } : {}),
  });
  vm.runInContext(read('pageread.js') + '\n' + read('mentions.js') + '\n;globalThis.api = { prRead, prSpans, prMarks, prProfile, prPanelHtml, prBegin, mnAlign, mnMentions, mnAddr, mnEntries, mnLatest, mnApart, mnElse, mnSay, mnSelf, mnAct, setPR(v) { PR = v; }, get PR() { return PR; } };', ctx);
  ctx.prRepaint = () => { ctx.api.repaints = (ctx.api.repaints || 0) + 1; };
  return { api: ctx.api, ctx, log, snacks, ENGINE };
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

const folded = (api) => { const R = api.prRead(SHIP, K), id = R.admitted.get('RMS Titanic'); assert.ok(id && R.admitted.get('RMS') === id, 'the reader folded RMS into the RMS Titanic referent'); return { R, id }; };

test('"not the same" is a saying in the stream (one kind, a polarity, no author in the body); putting it back is the same writer saying it the other way; nothing is erased', async () => {
  const { api, log } = load({ live: true }), { R, id } = folded(api);
  assert.deepEqual(plain([...api.mnApart()]), []);
  assert.equal((await api.mnSay('deny', { read: R, surface: 'RMS', referent: id, source: 's', why: 'said not the same' })).ok, true);
  assert.equal(log.length, 1); assert.equal(log[0].op, 'same='); const b = plain(log[0].body);
  assert.deepEqual(Object.keys(b).sort(), ['a', 'b', 'key', 'polarity', 'source', 'surface', 'why'], 'what the body holds; no `by`, no `for`: who said it is the entry\'s own writer');
  assert.equal(b.polarity, 'deny'); assert.equal(b.a, id); assert.equal(b.b, 'name:' + R.key('RMS')); assert.equal(b.key, id + '~name:' + R.key('RMS'));
  assert.deepEqual([...api.mnApart()], [id + '|' + R.key('RMS')]);
  await api.mnSay('affirm', { read: R, surface: 'RMS', referent: id, source: 's' }); assert.equal(api.mnApart().size, 0, 'put back');
  await api.mnSay('deny', { read: R, surface: 'RMS', referent: id, source: 's' }); assert.equal(api.mnApart().size, 1, 'and said again');
  assert.equal(log.length, 3, 'all three are still in the log'); assert.deepEqual(plain(log.map((e) => e.body.polarity)), ['deny', 'affirm', 'deny']);
});

test('who said it is the entry\'s writer, never a field of its body: a colleague\'s entry that claims to be yours is not yours, and another writer\'s saying is shown as theirs and changes nothing', async () => {
  const { api, log } = load({ live: true, writer: 'wA' }), { R, id } = folded(api), name = 'name:' + R.key('RMS');
  log.push({ id: 'x1', writer: 'wB', ts: 5, op: 'same=', body: { key: id + '~' + name, a: id, b: name, polarity: 'deny', surface: 'RMS', source: 's', by: 'wA', for: { id: 'wA' } } });
  assert.equal(api.mnApart().size, 0, 'a body that says by wA does not make it wA\'s'); assert.equal(api.mnApart(api.mnEntries(), 'wB').size, 1, 'it is wB\'s'); assert.equal(api.mnElse().get(id + '|' + R.key('RMS')), 1, 'and from here it is another device\'s saying');
  api.prBegin('The ship', SHIP, 'a note', { id: 'n1' }); api.PR.picked = { k: 'n', v: 'RMS Titanic' };
  const html = api.prPanelHtml(api.PR.picked); assert.match(html, /another device said not the same/); assert.match(html, /data-n="RMS"/, 'and the name is still folded here');
  const P = api.prProfile(api.PR.read, 'RMS Titanic', [], api.mnApart()); assert.deepEqual(plain(P.names), ['RMS Titanic', 'RMS']);
});

test('a retract of a saying takes it out; saying the other way is the undo; later sayings of each writer win by time', async () => {
  const { api, log } = load({ live: true }), { R, id } = folded(api);
  const r = await api.mnSay('deny', { read: R, surface: 'RMS', referent: id, source: 's' }); assert.equal(api.mnApart().size, 1);
  log.push({ id: 'r1', writer: 'wA', ts: 99, op: 'retract', body: { of: r.id, why: 'remove' } }); assert.equal(api.mnApart().size, 0, 'retracted: it is not in the fold');
  log.push({ id: 'r2', writer: 'wA', ts: 100, op: 'retract', body: { of: 'r1', why: 'undo' } }); assert.equal(api.mnApart().size, 1, 'the retract itself undone: the saying stands again (the log\'s own rule)');
  const say = (id, seq, at, polarity, writer = 'wA') => ({ id, seq, at, writer, a: 'r', name: 'n', polarity });
  const same = (L) => [...L.values()].map((x) => x.polarity).join(',');
  assert.equal(same(api.mnLatest([say('z', 2, 5, 'affirm'), say('a', 1, 5, 'deny')])), 'affirm', 'two sayings in one millisecond keep the writer\'s own order (seq), not the order of their ids');
  assert.equal(same(api.mnLatest([say('a', 2, 5, 'deny'), say('z', 1, 6, 'affirm')])), 'deny', 'and the clock does not outrank it');
  assert.equal(same(api.mnLatest([say('b', undefined, 5, 'affirm'), say('a', undefined, 5, 'deny')])), 'affirm', 'with no seq (this page\'s own) the time, then the id, decide the same on every device');
  assert.equal([...api.mnLatest([say('1', 1, 1, 'deny', 'wA'), say('2', 1, 1, 'affirm', 'wB')]).values()].length, 2, 'each writer keeps its own latest; they are not compared with each other');
});

test('what the log holds that is not a saying (no key, a polarity that is neither, a name that is not a name) is left out', () => {
  const { api, log } = load({ live: true }), good = { key: 'r~name:x', a: 'r', b: 'name:x', polarity: 'deny' };
  log.push({ id: '1', writer: 'wA', ts: 1, op: 'same=', body: good }, { id: '2', writer: 'wA', ts: 2, op: 'same=', body: { ...good, key: undefined } }, { id: '3', writer: 'wA', ts: 3, op: 'same=', body: { ...good, polarity: 'maybe' } }, { id: '4', writer: 'wA', ts: 4, op: 'same=', body: { ...good, b: 'x' } }, { id: '5', writer: 'wA', ts: 5, op: 'note+', body: good }, { id: '6', writer: 'wA', ts: 6, op: 'same=' });
  assert.deepEqual(plain(api.mnEntries().map((e) => e.id)), ['1']);
});

test('when the space is not saved nothing is written, and it says so; where there is no space at all the sayings hold for this page', async () => {
  const d = load({ live: true, declined: true }), { R, id } = folded(d.api);
  assert.equal((await d.api.mnSay('deny', { read: R, surface: 'RMS', referent: id, source: 's' })).ok, false); assert.equal(d.log.length, 0); assert.equal(d.api.mnApart().size, 0);
  d.api.prBegin('The ship', SHIP, 'a note', { id: 'n1' }); d.api.PR.picked = { k: 'n', v: 'RMS Titanic' }; await d.ctx.mnAct('split', 'RMS'); assert.deepEqual(plain(d.snacks), ['Nothing was written: this Foldbase is not saved.']); assert.equal(d.api.repaints, 1);
  const p = load({}), f = folded(p.api); assert.equal(p.api.mnSelf(), 'page'); await p.api.mnSay('deny', { read: f.R, surface: 'RMS', referent: f.id, source: 's' }); assert.equal(p.api.mnApart().size, 1);
});

test('through the real engine: the saying is one kind in one cell, saying it again keeps both, a retract removes it, and a second writer\'s saying is not mine', async () => {
  const open = (name) => openSpace({ name, backend: B.memoryBackend(), blobBackend: B.memoryBackend(), cells, autosync: false, syncMs: 3_600_000 });
  const space = await open('Same');
  try {
    const { api } = load({ space }), { R, id } = folded(api);
    const a = await api.mnSay('deny', { read: R, surface: 'RMS', referent: id, source: 's' }); assert.ok(a.ok && a.id);
    const e = space.view().find((x) => x.id === a.id); assert.equal(e.op, 'same='); assert.equal(e.addr, 'same:' + id + '~name:' + R.key('RMS'), 'the address is the pair, so the same writer saying it again is the same place');
    assert.equal(api.mnSelf(), space.writer); assert.equal(api.mnApart().size, 1);
    await api.mnSay('affirm', { read: R, surface: 'RMS', referent: id, source: 's' });
    assert.equal(space.view().filter((x) => x.op === 'same=').length, 2, 'both are in the log'); assert.equal(api.mnApart().size, 0, 'the later one stands');
    const b = await api.mnSay('deny', { read: R, surface: 'RMS', referent: id, source: 's' }); assert.equal(api.mnApart().size, 1);
    space.append('retract', { of: b.id, why: 'remove' }); assert.equal(api.mnApart().size, 0, 'a retract takes the latest out; the one before it (affirm) stands');
    const foreign = space.view().find((x) => x.op === 'same=');   // an entry of another writer, as it would arrive by a sync
    const others = api.mnEntries().map((x) => ({ ...x, writer: 'someone-else' })); assert.equal(api.mnApart(others).size, 0, 'entries of another writer are not this one\'s'); assert.ok(foreign);
  } finally { space.close(); }
});

test('the panel shows what the reader folded and why, with the way to say "not the same", the address of each sentence; after the click the name is set apart and can be put back', async () => {
  const { api, ctx, log } = load({ live: true });
  assert.ok(api.prBegin('The ship', SHIP, 'a note', { id: 'note:n1' })); assert.equal(api.PR.id, 'note:n1'); assert.ok(api.PR.mentions.length > 3);
  api.PR.picked = { k: 'n', v: 'RMS Titanic' };
  let html = api.prPanelHtml(api.PR.picked);
  assert.match(html, /Names the reader folded into this one/); assert.match(html, /name-variant coreference/); assert.match(html, /data-n="RMS"/); assert.match(html, /Not the same/); assert.match(html, /adds an entry to this Foldbase/);
  assert.match(html, /<small class="pr-addr">note:n1:\d+-\d+<\/small>/, 'a sentence is given with the place it was read from');
  await ctx.mnAct('split', 'RMS');
  assert.equal(api.repaints, 1, 'the panel is drawn again'); assert.equal(log.length, 1);
  html = api.prPanelHtml(api.PR.picked); assert.match(html, /<h4>Set apart<\/h4>/); assert.match(html, /Put back/);
  const P = api.prProfile(api.PR.read, 'RMS Titanic', [], api.mnApart()); assert.deepEqual(plain(P.names), ['RMS Titanic']); assert.deepEqual(plain(P.apart), ['RMS']);
  await ctx.mnAct('rejoin', 'RMS'); html = api.prPanelHtml(api.PR.picked); assert.doesNotMatch(html, /Set apart/); assert.match(html, /data-n="RMS"/); assert.equal(log.length, 2);
});

test('a source with no id of its own is named from its title, the same every time', () => {
  const { api } = load(); api.prBegin('A page', SHIP, 'x'); const a = api.PR.id; api.prBegin('A page', SHIP, 'y'); assert.equal(api.PR.id, a); assert.match(a, /^p[0-9a-z]+$/);
});

test('the page loads it after the reader, and a page without it still works', () => {
  const html = read('index.html'); assert.ok(html.indexOf('<script src="./mentions.js">') > html.indexOf('<script src="./pageread.js">'));
});
