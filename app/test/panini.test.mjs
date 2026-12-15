// panini.js: the page's side of Panini's reader. Aligning its sentences with the page's, what the panel says of a sentence (who did what to whom, what was denied, the roles of the words, its gaps), what the panel says
// when the reader is not there, and the calls to the bridge, run without a page; the hooks into the page reader are read from the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { page as wholePage } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const LAYERS = { schema: 'PaniniLayers@1', language: 'eng', gaps: [{ gap: 'no_morpheme_cut' }, { gap: 'no_pronoun_binding' }], sentences: [
  { order: 0, offset: 0, word: [{ id: 1, form: 'Charles', upos: 'PROPN', deprel: 'nsubj' }, { id: 2, form: 'Babbage', upos: 'PROPN', deprel: 'flat' }, { id: 3, form: 'designed', upos: 'VERB', deprel: 'root' }, { id: 4, form: '<b>it</b>', upos: 'PRON', deprel: 'obj' }, { id: 5, form: '.', upos: 'PUNCT', deprel: 'punct' }],
    clause: [{ subject: 'Charles Babbage', predicate: 'designed', object: 'it', polarity: '+', relation: 'root', marker: null }], roles: [{ id: 1, panini: 'kartṛ' }, { id: 2, panini: 'samāsa' }, { id: 3, panini: 'kriyā' }, { id: 4, panini: 'zzz' }], gaps: [] },
  { order: 1, offset: 40, word: [{ id: 1, form: 'Ada', upos: 'PROPN', deprel: 'nsubj' }], clause: [{ subject: 'Ada Lovelace', predicate: 'did build', object: null, polarity: '-', relation: 'ccomp', marker: 'because' }], roles: [{ id: 1, panini: 'kartṛ' }], gaps: [{ gap: 'unnamed_eot_gap' }] }] };

function load({ fetchImpl } = {}) {
  const repaints = [], ctx = vm.createContext({ esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), prRepaint: () => repaints.push(1), fetch: fetchImpl, Math, Number, String, Object, JSON, Array, Map, Set, Promise, Error });
  vm.runInContext(read('panini.js') + '\n;globalThis.api = { pnAlign, pnSentenceHtml, pnStatusHtml, paniniState, paniniRead, prPaniniStart, PN_GLOSS, PN_LANGUAGE };', ctx);
  return { api: ctx.api, repaints };
}
const json = (obj, status = 200) => ({ ok: status < 300, status, json: async () => obj });

test('the page\'s sentences are matched to Panini\'s by offset: each belongs to the last one Panini started at or before it, and one before any is none', () => {
  const { api } = load();
  assert.deepEqual(plain(api.pnAlign([{ offset: 0 }, { offset: 41 }, { offset: 60 }], [{ offset: 0 }, { offset: 40 }])), [0, 1, 1]);
  assert.deepEqual(plain(api.pnAlign([{ offset: 5 }], [{ offset: 10 }])), [-1], 'before Panini\'s first: none'); assert.deepEqual(plain(api.pnAlign([], [])), []); assert.deepEqual(plain(api.pnAlign([{ offset: 3 }], null)), [-1]);
});

test('a sentence\'s panel: the clauses as who did what to whom, a denial marked, the words with their roles and a plain word beside Panini\'s label, its gaps, and nothing a text says becomes markup', () => {
  const { api } = load(), pr = { panini: LAYERS, pnMap: [0, 1] }, a = api.pnSentenceHtml(pr, 0);
  assert.match(a, /<b>Charles Babbage<\/b> → <b>designed<\/b> → <b>it<\/b>/); assert.ok(!a.includes('denied'), 'a clause that is not denied says nothing of it');
  assert.match(a, /kartṛ · doer/); assert.match(a, /samāsa · part of a name/); assert.match(a, /<small>zzz<\/small>/, 'a label with no plain word is shown as it is'); assert.ok(!a.includes('<b>it</b></b>') && a.includes('&lt;b&gt;it&lt;/b&gt;'), 'a word that looks like markup is escaped');
  assert.ok(!a.includes('>.<'), 'punctuation is not a word with a role'); assert.match(a, /no morpheme cut/); assert.match(a, /no pronoun binding/, 'the reader\'s own gaps, in plain letters');
  const b = api.pnSentenceHtml(pr, 1); assert.match(b, /<b>Ada Lovelace<\/b> → <b>did build<\/b>/); assert.match(b, /chip c-w">denied<\/span>/); assert.match(b, /ccomp, after “because”/); assert.match(b, /unnamed eot gap/);
  assert.equal(api.pnSentenceHtml({ panini: LAYERS, pnMap: [-1] }, 0).includes('no reading of this sentence'), true); assert.equal(api.pnSentenceHtml({}, 0), '', 'nothing when Panini has not read'); assert.equal(api.pnSentenceHtml(null, 0), '');
  assert.match(api.pnSentenceHtml({ panini: { ...LAYERS, sentences: [{ ...LAYERS.sentences[0], clause: [] }] }, pnMap: [0] }, 0), /No clause was found/);
});

test('the line at the top of the panel says where Panini stands: not set up (by name), reading, failed, or done and whether it was kept', () => {
  const { api } = load();
  assert.match(api.pnStatusHtml({ pn: { state: 'off', missing: [{ name: 'PANINI', why: 'not given' }, { name: 'PHAROS', why: 'not given' }] } }), /need Panini.s reader on this computer\. It is not set up: PANINI \(not given\), PHAROS \(not given\)/);
  assert.match(api.pnStatusHtml({ pn: { state: 'off', missing: [], why: 'this page is not served by a Foldbase server that has the bridge' } }), /It is not set up: this page is not served by a Foldbase server that has the bridge\./);
  assert.match(api.pnStatusHtml({ pn: { state: 'asking' } }), /Reading with Panini/); assert.match(api.pnStatusHtml({ pn: { state: 'failed', error: 'the read took too long' } }), /Panini could not read this: the read took too long/);
  assert.match(api.pnStatusHtml({ pn: { state: 'done', from: 'reader' } }), /Read by Panini as English\. Click a sentence/); assert.match(api.pnStatusHtml({ pn: { state: 'done', from: 'disk' } }), /kept on this computer/); assert.equal(api.pnStatusHtml({}), '');
  assert.equal(api.PN_LANGUAGE, 'eng', 'the language is declared, and the line says it');
});

test('asking the bridge: its state, with the reason when it is not there (no server, or not paired), and a read that gives the layers or throws what the server said', async () => {
  const up = load({ fetchImpl: async (u, i) => { assert.equal(u, './panini/state'); assert.deepEqual(plain(i), { credentials: 'same-origin', cache: 'no-store' }); return json({ configured: true, missing: [] }); } });
  assert.equal((await up.api.paniniState()).configured, true);
  assert.match((await load({ fetchImpl: async () => json({}, 401) }).api.paniniState()).why, /open \/pair\/bridge/); assert.match((await load({ fetchImpl: async () => json({}, 500) }).api.paniniState()).why, /answered 500/);
  assert.match((await load({ fetchImpl: async () => { throw new Error('offline'); } }).api.paniniState()).why, /not served by a Foldbase server/, 'a static host has no bridge');
  const read = load({ fetchImpl: async (u, i) => { assert.equal(u, './panini/read'); const b = JSON.parse(i.body); assert.deepEqual([i.method, b.language, b.text], ['POST', 'eng', 'Ada built it.']); return json({ layers: LAYERS, from: 'reader' }); } });
  assert.equal((await read.api.paniniRead('Ada built it.')).from, 'reader');
  await assert.rejects(load({ fetchImpl: async () => json({ error: 'the reader is not set up: PANINI (not given)' }, 501) }).api.paniniRead('x'), (e) => e.status === 501 && /not set up/.test(e.message));
});

test('starting the reading of a page: nothing is asked of the reader if it is not there, the panel is drawn at each step, and the layers are matched to the page\'s sentences', async () => {
  const off = load({ fetchImpl: async () => json({ configured: false, missing: [{ name: 'PANINI', why: 'not given' }] }) }), pr0 = { read: { sentences: [] } };
  await off.api.prPaniniStart(pr0, 'Ada built it.'); assert.deepEqual([pr0.pn.state, pr0.pn.missing[0].name], ['off', 'PANINI']); assert.equal(pr0.panini, undefined);
  const calls = []; const on = load({ fetchImpl: async (u) => { calls.push(u); return u.endsWith('state') ? json({ configured: true, missing: [] }) : json({ layers: LAYERS, from: 'disk' }); } }), pr = { read: { sentences: [{ offset: 0 }, { offset: 41 }] } };
  await on.api.prPaniniStart(pr, 'Charles Babbage designed it. Ada Lovelace did not build.'); assert.deepEqual(calls, ['./panini/state', './panini/read']); assert.deepEqual([pr.pn.state, pr.pn.from, plain(pr.pnMap)], ['done', 'disk', [0, 1]]); assert.ok(on.repaints.length >= 2, 'drawn when it starts and when it arrives');
  const bad = load({ fetchImpl: async (u) => (u.endsWith('state') ? json({ configured: true, missing: [] }) : json({ error: 'the read took too long' }, 502)) }), pr2 = { read: { sentences: [] } };
  await bad.api.prPaniniStart(pr2, 'x'); assert.deepEqual([pr2.pn.state, pr2.pn.error], ['failed', 'the read took too long']);
});

test('the page reader starts it for each page, shows its line in the panel and its clauses on a sentence, works without it, and the page loads the script after the others', () => {
  const reader = read('pageread.js'), page = wholePage();
  assert.ok(reader.includes("if (typeof prPaniniStart === 'function') prPaniniStart(PR, String(text));"), 'started when a page is opened');
  assert.ok(reader.includes("(typeof pnStatusHtml === 'function' ? pnStatusHtml(PR) : '')") && reader.includes("(typeof pnSentenceHtml === 'function' ? pnSentenceHtml(PR, i) : '')"), 'and drawn, guarded: the page reader works without it');
  assert.ok(page.indexOf('<script src="./wikiprofile.js">') < page.indexOf('<script src="./panini.js">')); assert.ok(page.includes('#pr-panel .pn-c{') && page.includes('.pn-w'));
  assert.ok(read('installs.mjs').includes("'app/panini.js'"));
});
