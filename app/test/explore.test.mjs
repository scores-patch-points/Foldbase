// explore.js: the mode where a click on anything opens the side panel. The page's pieces are stubbed (the reader and Panini are tested in pageread and panini tests; the bridge in canon-bridge); what is held here is which clicks the mode
// takes and which it leaves alone, what text a click is read as, how the mode is kept and left, and what the canon section says in each state it can be in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { page as wholePage, rulesFor } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));

/** a tiny tree: closest(selector) is the nearest of this and its parents that carries one of the selector's parts */
const el = (tokens = [], o = {}) => { const e = { tokens, parent: o.parent || null, attrs: o.attrs || {}, innerText: o.text || '', getAttribute: (k) => (k in e.attrs ? e.attrs[k] : null), closest(sel) { const parts = String(sel).split(',').map((x) => x.trim()); for (let n = e; n; n = n.parent) if (n.tokens.some((t) => parts.includes(t))) return n; return null; } }; return e; };
function load({ stored = new Map(), docs = [], items = {} } = {}) {
  const handlers = {}, nodes = {}, body = { classes: new Set(), classList: { toggle: (c, on) => (on ? body.classes.add(c) : body.classes.delete(c)), add: (c) => body.classes.add(c), remove: (c) => body.classes.delete(c) }, appendChild: (n) => { nodes[n.id] = n; } };
  const document = { body, readyState: 'complete', addEventListener: (t, f) => { (handlers[t] ||= []).push(f); }, getElementById: (id) => nodes[id] || null, createElement: () => ({ id: '', hidden: false, className: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, set innerHTML(h) { this._h = h; }, get innerHTML() { return this._h || ''; } }) };
  const reads = [], opened = [], snacks = [];
  const ctx = vm.createContext({
    document, localStorage: { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => stored.set(k, v) }, window: { KhoraText: { diaNorm: (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '') } },
    esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: (n) => `[${n}]`, String, Object, Array, Map, Promise, JSON, encodeURIComponent,
    ctxItem: (k, key) => items[k + ':' + key] || null, DOC: (id) => docs.find((d) => d.id === id), D: { tb: [{ id: 't1', f: [{ name: 'Name' }, { name: 'City' }] }] },
    exploreRead: (title, text, source) => { reads.push({ title, text, source }); return true; }, prPanelHtml: () => '<p>PANEL</p>', prRepaint: () => { ctx.repaints = (ctx.repaints || 0) + 1; },
    openRead: (...a) => opened.push(a), snack: (m) => snacks.push(m), PR: { title: 'T', source: 'S' }, browserPlace: () => {},
  });
  vm.runInContext(read('explore.js') + '\n;globalThis.api = { exTarget, exTakes, exObject, setExplore, toggleExplore, exClick, exKey, exOpen, exClose, exAsPage, canonHtml, canonAsk, EX_CANON, get EX_ON() { return EX_ON; } };', ctx);
  const click = (target) => { const e = { target, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() {} }; for (const f of handlers.click || []) f(e); return e; };
  const key = (k, extra = {}) => { const e = { key: k, ...extra, prevented: false, preventDefault() { this.prevented = true; } }; for (const f of handlers.keydown || []) f(e); return e; };
  return { api: ctx.api, ctx, nodes, body, reads, opened, snacks, stored, click, key };
}
const NOTE = { 'note:n1': { k: 'note', key: 'n1', name: 'Ada notes' } };
const DOCS = [{ id: 'n1', blocks: [{ x: 'Charles Babbage designed the Analytical Engine.' }, { x: '' }, { x: 'Ada Lovelace wrote about it.' }] }];

test('the mode is kept on this device, has no button of its own on the screen, says so when it is turned on or off, and is left with Escape: the panel first, then the mode; Ctrl or Cmd with Shift and E turns it on and off', () => {
  const t = load(); assert.equal(t.api.EX_ON, false); assert.equal(t.nodes['ex-bar'], undefined, 'no pill in a random place');
  t.api.setExplore(true); assert.equal(t.stored.get('eodb-explore'), '1'); assert.ok(t.body.classes.has('explore')); assert.deepEqual(t.snacks, ['Explore is on: click anything. Esc to leave.']); assert.equal(t.nodes['ex-bar'], undefined);
  t.api.setExplore(true); assert.equal(t.snacks.length, 1, 'nothing is said when nothing changed');
  assert.equal(load({ stored: new Map([['eodb-explore', '1']]) }).api.EX_ON, true, 'it is still on when the page is opened again'); assert.equal(load({ stored: new Map([['eodb-explore', '1']]) }).snacks.length, 0, 'and says nothing on opening');
  t.click(el(['p'], { text: 'Some line of text' })); assert.equal(t.body.classes.has('ex-open'), true);
  t.key('Escape'); assert.equal(t.body.classes.has('ex-open'), false, 'the panel closes first'); assert.equal(t.api.EX_ON, true); t.key('Escape'); assert.equal(t.api.EX_ON, false, 'then the mode'); assert.equal(t.snacks.at(-1), 'Explore is off.'); assert.ok(!t.body.classes.has('explore'));
  const k = t.key('E', { ctrlKey: true, shiftKey: true }); assert.equal(k.prevented, true); assert.equal(t.api.EX_ON, true); t.key('e', { metaKey: true, shiftKey: true }); assert.equal(t.api.EX_ON, false); t.key('e', { ctrlKey: true }); assert.equal(t.api.EX_ON, false, 'without Shift it is the browser\'s own');
});

test('a click on a thing the page keeps reads all of it: a note\'s blocks, a table\'s fields; a click on any other text reads the block it was in; and the click does not also act', () => {
  const t = load({ docs: DOCS, items: { ...NOTE, 'table:t1': { k: 'table', key: 't1', name: 'People' } } }); t.api.setExplore(true);
  const row = el(['[data-menu]'], { attrs: { 'data-menu': 'item', 'data-k': 'note', 'data-key': 'n1' } }), inner = el([], { parent: row });
  const e = t.click(inner); assert.deepEqual([e.defaultPrevented, e.stopped], [true, true], 'the click is the mode\'s, not the thing\'s');
  assert.deepEqual(plain(t.reads[0]), { title: 'Ada notes', text: 'Ada notes\nCharles Babbage designed the Analytical Engine.\nAda Lovelace wrote about it.', source: 'A note in your Foldbase' });
  assert.match(t.nodes['ex-panel'].innerHTML, /<b>Ada notes<\/b><small>A note in your Foldbase<\/small>/); assert.match(t.nodes['ex-panel'].innerHTML, /<aside id="pr-panel" aria-live="polite"><p>PANEL<\/p><\/aside>/, 'the id the panel\'s own picking and repainting use');
  t.click(el(['[data-menu]'], { attrs: { 'data-menu': 'item', 'data-k': 'table', 'data-key': 't1' } })); assert.equal(t.reads.at(-1).text, 'People\nName\nCity');
  t.click(el(['.sp-r'], { text: '  A result   about\n tides  ' })); assert.deepEqual(plain(t.reads.at(-1)), { title: 'A result about tides', text: 'A result about tides', source: 'on this screen' });
  t.click(el(['p'], { text: 'x'.repeat(100) })); assert.equal(t.reads.at(-1).title, 'x'.repeat(57) + '…'); assert.equal(t.reads.at(-1).text.length, 100);
  const n = t.reads.length; t.click(el(['p'], { text: '   ' })); assert.equal(t.reads.length, n, 'nothing to read, nothing opened');
});

test('the mode leaves alone the page\'s ways of going somewhere and closing something, and inside the Browser takes only what it lists; with the mode off nothing is taken', () => {
  const t = load(); t.api.setExplore(true);
  for (const where of ['#side', '#tabbar', '#ex-panel', '#sheet', '#snack', '.modal', '#bz-layer .bz-tabs', '#bz-layer .bz-bar', '#sp-layer .pr-head']) { const e = t.click(el(['p', where], { text: 'text' })); assert.equal(e.defaultPrevented, false, `${where} works as it always does`); }
  assert.equal(t.reads.length, 0);
  const inBz = (tok) => el(['#bz-layer', tok], { text: 'Example example.com' }); assert.equal(t.click(inBz('button')).defaultPrevented, false, 'a button of the Browser\'s own'); assert.equal(t.click(inBz('.bz-tile')).defaultPrevented, true, 'a bookmark it lists');
  t.api.setExplore(false); const off = t.click(el(['p'], { text: 'text' })); assert.equal(off.defaultPrevented, false); assert.equal(t.reads.length, 1, 'only the tile was read');
});

test('the panel can be opened as a page, and closing it puts the content back', () => {
  const t = load({ docs: DOCS, items: NOTE }); t.api.setExplore(true); t.click(el(['[data-menu]'], { attrs: { 'data-menu': 'item', 'data-k': 'note', 'data-key': 'n1' } }));
  t.api.exAsPage(); assert.deepEqual(plain(t.opened), [['T', 'Ada notes\nCharles Babbage designed the Analytical Engine.\nAda Lovelace wrote about it.', 'S']]); assert.equal(t.body.classes.has('ex-open'), false);
});

test('the canon section: it asks once for a name picked, says it is looking, then lists the repository, the file, the section, the commit and a sentence, and says which commits were read; every way it can be unable to is said', async () => {
  const t = load(), P = { surface: 'Ada Lovelace' }, asked = [];
  const f = (body, status = 200) => async (u, i) => { asked.push([u, i]); return { ok: status === 200, status, json: async () => body }; };
  const DATA = { name: 'Ada Lovelace', hits: [{ repo: 'Panini', sha: 'abcdef1234', file: 'docs/HOW.md', heading: 'How we read', snippet: 'The history cites <b>Ada</b>.', sections: 1 }], total: 3, repos: [{ repo: 'Panini', sha: 'abcdef1234' }, { repo: 'pharos', sha: '1234567890' }] };
  assert.match(t.api.canonHtml(P, f(DATA)), /Looking…/); assert.match(t.api.canonHtml(P, f(DATA)), /Looking…/, 'while it asks, it is not asked again'); await new Promise((r) => setTimeout(r, 10)); assert.equal(asked.length, 1); assert.equal(asked[0][0], './canon/find?name=Ada%20Lovelace'); assert.equal(asked[0][1].credentials, 'same-origin'); assert.ok((t.ctx.repaints || 0) >= 1, 'the panel is drawn again when it answers');
  const html = t.api.canonHtml(P, f(DATA)); assert.match(html, /In the canonical repositories \(1 of 3\)/); assert.match(html, /<b>Panini<\/b> <small>docs\/HOW\.md · How we read · abcdef1<\/small>/); assert.match(html, /Read at Panini@abcdef1, pharos@1234567/); assert.ok(!html.includes('<b>Ada</b>'), 'what a document says cannot become markup');
  const why = async (status, body = {}) => { const x = load(), q = { surface: 'Q' + status }; x.api.canonHtml(q, f(body, status)); await new Promise((r) => setTimeout(r, 10)); return x.api.canonHtml(q, f(body, status)); };
  assert.match(await why(501, { error: 'no repositories are named' }), /Not read: no repositories are named: start the server with CANON_DIRS set to the folders of the clones/); assert.match(await why(401), /open \/pair\/bridge on this server once/); assert.match(await why(404), /no canon bridge/); assert.match(await why(500, { error: 'boom' }), /Not read: boom\./);
  const gone = load(); gone.api.canonHtml({ surface: 'Z' }, async () => { throw new Error('refused'); }); await new Promise((r) => setTimeout(r, 10)); assert.match(gone.api.canonHtml({ surface: 'Z' }, async () => { throw new Error('refused'); }), /no server is behind this page/);
  const none = load(); none.api.canonHtml({ surface: 'Nobody' }, f({ hits: [], total: 0, repos: [{ repo: 'Panini', sha: '' }] })); await new Promise((r) => setTimeout(r, 10)); assert.match(none.api.canonHtml({ surface: 'Nobody' }, f({})), /The reader marks no section of their documents with this name\./);
  const same = load(); same.api.canonHtml({ surface: 'Café' }, f(DATA)); await new Promise((r) => setTimeout(r, 10)); same.api.canonHtml({ surface: 'Cafe' }, f(DATA)); assert.equal(same.api.EX_CANON.size, 1, 'one name in the reader\'s normal form is asked once');
});

test('the page loads it, styles it with only the theme\'s own colours (so it follows light and dark), offers it from the search box, and the name\'s panel carries the canon section', () => {
  const page = wholePage(), pr = read('pageread.js');
  assert.match(page, /<script src="\.\/explore\.js"><\/script>/); assert.ok(page.includes("add('eye','Explore: click into anything','Mode',()=>{toggleExplore();});")); assert.ok(page.includes('if(typeof exSync===\'function\')exSync();'));
  const css = rulesFor(/body\.explore|#ex-/);   // regex-ok: selectors assert.ok(!page.includes('#ex-bar'), 'no button of its own'); assert.ok(css.length > 400); assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css.replace(/#(ex-bar|ex-panel|main|bz-layer|pr-panel)\b/g, '')), 'no colour written into it: every colour is a variable of the theme'); assert.ok(css.includes('var(--acc)') && css.includes('var(--s1)'));   // regex-ok: reading our own CSS for colours
  assert.ok(pr.includes("(typeof canonHtml === 'function' ? canonHtml(P) : '')")); assert.ok(read('installs.mjs').includes("'app/explore.js'") && read('installs.mjs').includes("'app/canon-bridge.mjs'"));
});
