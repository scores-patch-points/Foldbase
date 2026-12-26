// marks.js: the names the reader found, marked where they stand. The text the reader reads is built from the block's own text nodes with a note of where each character came from, so a name's place is a range of those nodes and nothing
// is searched for on the page. A small stand-in for the page's tree is used here (nodes, a tree walker, ranges whose boxes are given); where the boxes really fall is checked in a real browser, not here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as K from '../vendor/khora-text.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));

/** a tiny page: a block element with text nodes (some inside inline children, some in other blocks); ranges report one box per node they touch, at a place made from the node's number and the offset */
function page(parts, { hidden = [] } = {}) {
  const boxes = function () { return this.rects ? [{}] : []; };
  const root = { tagName: 'P', display: 'block', parentElement: null, isConnected: true, rects: 1, getClientRects: boxes };
  const nodes = parts.map((p, i) => { const parent = p.inline ? { tagName: 'A', display: 'inline', parentElement: root, rects: 1, getClientRects: boxes } : p.block ? { tagName: 'DIV', display: 'block', parentElement: root, rects: 1, getClientRects: boxes } : root; if (hidden.includes(i)) parent.rects = 0; return { nodeValue: p.t, parentElement: parent, isConnected: true, i }; });
  const ranges = [];
  const doc = {
    defaultView: { getComputedStyle: (e) => ({ display: e.display, visibility: e.visibility || 'visible' }) },
    createTreeWalker: () => { let k = -1; return { nextNode: () => nodes[++k] || null }; },
    createRange: () => { const r = { setStart(n, o) { r.a = [n.i, o]; }, setEnd(n, o) { r.b = [n.i, o]; }, getClientRects: () => (r.a && r.b ? [{ left: r.a[0] * 100 + r.a[1], top: 10 + r.a[0], width: 20, height: 12 }] : []) }; ranges.push(r); return r; },
    elements: new Map(), body: { children: [], appendChild(e) { this.children.push(e); } }, getElementById(id) { return this.elements.get(id) || null; },
    createElement() { const e = { id: '', innerHTML: '', setAttribute() {}, set hidden(v) {} }; const self = this; Object.defineProperty(e, 'id', { set(v) { self.elements.set(v, e); }, get() { return ''; } }); return e; },
  };
  root.ownerDocument = doc; for (const n of nodes) { n.ownerDocument = doc; n.parentElement.ownerDocument = doc; }
  return { root, nodes, doc, ranges };
}
function load(extra = {}) {
  const stored = new Map(), ctx = vm.createContext({
    localStorage: { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => stored.set(k, v) },
    esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), ic: (n) => `[${n}]`, Date, Math, Number, String, Object, JSON, Array, Map, Set, Promise, window: { KhoraText: K }, netSummary: () => ({ deviceName: 'Laptop' }), ...extra,
  });
  vm.runInContext(['pageread.js', 'mentions.js', 'marks.js'].map(read).join('\n') + '\n;globalThis.api = { mkFlat, mkItems, mkFlatten, mkRects, mkDraw, mkShow, mkClear, mkSync, prBegin, prPick, get PR() { return PR; }, get MK() { return MK; } };', ctx);
  return { api: ctx.api, ctx };
}

test('the flat text collapses white space and trims, a change of block is a space, and every character knows the node and offset it came from', () => {
  const { api } = load(), p = page([{ t: '  Charles ' }, { t: 'Babbage', inline: true }, { t: '\n designed the  Engine.  ' }, { t: 'Next block', block: true }]);
  const f = api.mkFlatten(p.root);
  assert.equal(f.text, 'Charles Babbage designed the Engine. Next block');
  assert.deepEqual(plain(f.breaks), [f.text.indexOf(' Next block')], 'the one place a block ended and the next began (a space inside a block is not one)');
  assert.equal(f.map.length, f.text.length);
  f.map.forEach((m, i) => { if (f.text[i] !== ' ') assert.equal(m.ref.nodeValue[m.offset], f.text[i], `character ${i} is where it says`); });
  const at = f.text.indexOf('Babbage'); assert.equal(f.map[at].ref.i, 1, 'Babbage is the inline node'); assert.equal(f.map[at].offset, 0);
});

test('hidden text is not read; text in an element with no boxes is left out as it is on the screen', () => {
  const { api } = load(), p = page([{ t: 'Seen. ' }, { t: 'Hidden Name.', inline: true }, { t: ' Seen again.' }], { hidden: [1] });
  assert.equal(api.mkFlatten(p.root).text, 'Seen. Seen again.');
});

test('a span of the text is one range between the nodes it came from, even where it crosses a node; a node gone from the page gives no box', () => {
  const { api } = load(), p = page([{ t: 'Charles ' }, { t: 'Babbage', inline: true }, { t: ' designed it.' }]), f = api.mkFlatten(p.root);
  const s = f.text.indexOf('Charles Babbage'), r = api.mkRects(p.doc, f, s, s + 'Charles Babbage'.length);
  assert.equal(p.ranges.length, 1); assert.deepEqual(plain(p.ranges[0].a), [0, 0]); assert.deepEqual(plain(p.ranges[0].b), [1, 7], 'it ends after the last letter, in the other node');
  assert.equal(r.length, 1); assert.deepEqual(Object.keys(r[0]), ['x', 'y', 'w', 'h']);
  p.nodes[1].isConnected = false; assert.deepEqual(plain(api.mkRects(p.doc, f, s, s + 15)), [], 'the page drew it again');
  assert.deepEqual(plain(api.mkRects(p.doc, f, 500, 510)), [], 'a span outside the text has no box');
});

test('a heading that stands twice is two places, not one: each mention is where its own text is, nothing is looked for by its words', () => {
  const { api, ctx } = load(), p = page([{ t: 'Titanic Sets Sail', block: true }, { t: 'Some other lines of the contents.', block: true }, { t: 'Titanic Sets Sail', block: true }, { t: 'Captain Edward Smith commanded the RMS Titanic.', block: true }]);
  const f = api.mkFlatten(p.root);
  assert.ok(api.prBegin('x', f.text, 's', { id: 'blk', breaks: f.breaks }));
  const heads = api.PR.mentions.filter((m) => m.surface === 'Sets Sail'); assert.equal(heads.length, 2, 'the heading is two mentions');
  assert.deepEqual(plain(heads.map((m) => f.map[m.start].ref.i)), [0, 2], 'the first is the first block and the second is the third: each is where its own text is');
  assert.ok(!api.PR.read.surfaces.some((s) => /Sail (Some|Captain)/.test(s.surface)), 'a heading with no full stop does not run into the next block as a glued name'); // regex-ok: looking for the glued names in our own fixture
  const glued = api.PR.read.surfaces.length; api.prBegin('x', f.text, 's', { id: 'blk' }); assert.ok(api.PR.read.surfaces.some((s) => /Sail (Some|Captain)/.test(s.surface)), 'without the cut the reader does glue them (the typed gap the cut stands in for)'); assert.ok(api.PR.read.surfaces.length >= glued); // regex-ok: same
});

test('the layer draws one button for each box of each mention, an admitted name marked as such, the picked one on, and a name with a quote in it safe in the page', () => {
  const { api, ctx } = load(), p = page([{ t: 'The RMS Titanic left. ' }, { t: "Then Mr. O'Brien and \"Quin\" arrived.", block: true }]), f = api.mkFlatten(p.root);
  ctx.document = p.doc; assert.ok(api.prBegin('x', f.text, 's', { id: 'blk' }));
  const n = api.mkShow(p.root, f, api.PR.mentions); assert.ok(n >= 2);
  const html = p.doc.getElementById('ex-marks').innerHTML; assert.equal((html.match(/<button/g) || []).length, n);
  assert.match(html, /class="ex-mk ref"[^>]*data-n="RMS Titanic"/, 'the admitted name'); assert.match(html, /onclick="prPick\('n',this\.dataset\.n\)"/);
  assert.doesNotMatch(html, /data-n="[^"]*"[^>]*"[^>]*"[^>]*data-n=/, 'attributes stay closed');
  api.PR.picked = { k: 'n', v: 'RMS Titanic' }; api.mkSync(); assert.match(p.doc.getElementById('ex-marks').innerHTML, /class="ex-mk ref on"/);
  p.root.isConnected = false; assert.equal(api.mkDraw(), 0, 'the text they were made from is gone'); assert.equal(p.doc.getElementById('ex-marks').innerHTML, ''); assert.equal(api.MK, null);
  api.mkClear();
});

test('in Explore, the names of the text clicked are marked where they stand on the screen, by the places they were read from; closing the panel takes the marks away; with the mode off, and for a thing of yours with no place on the screen, nothing is marked', () => {
  const p = page([{ t: 'Captain Edward Smith commanded the RMS Titanic. ' }, { t: 'The RMS Titanic left Southampton.', block: true }]);
  const els = new Map(), body = { classList: { toggle() {}, add() {}, remove() {} }, appendChild: (e) => e };
  const doc = Object.assign(p.doc, { readyState: 'complete', addEventListener() {}, getElementById: (id) => els.get(id) || null, createElement: () => { const e = { innerHTML: '', hidden: false, setAttribute() {} }; Object.defineProperty(e, 'id', { set(v) { els.set(v, e); } }); return e; }, body });
  const { ctx } = load({ document: doc, snack() {}, browserPlace() {} });
  vm.runInContext(['explore.js', 'livepage.js', 'wordat.js'].map(read).join('\n') + '\n;globalThis.wa = { waMarks, waBlock, waParts, exClose, setExplore, mkFlatten, setPR(v) { PR = v; } };', ctx); const w = ctx.wa;
  const flat = w.mkFlatten(p.root), cut = flat.breaks[0] + 1, blocks = [w.waBlock(flat.text.slice(0, cut - 1), { flat, root: p.root, from: 0 }), w.waBlock(flat.text.slice(cut), { flat, root: p.root, from: cut })], second = blocks[0].text.length + 2 + 4;   // "The " and the empty line between blocks
  const pr = { src: { blocks }, blocks: w.waParts(blocks)[0], mentions: [{ surface: 'RMS Titanic', start: second, end: second + 11, referent: 'r1', sentence: 1 }], picked: null }; w.setPR(pr);
  w.waMarks(pr); assert.equal((els.get('ex-marks') || { innerHTML: '' }).innerHTML, '', 'the mode is off');
  w.setExplore(true); w.waMarks(pr); assert.match(els.get('ex-marks').innerHTML, /data-n="RMS Titanic"/); assert.equal(flat.text.slice(cut + 4, cut + 15), 'RMS Titanic'); assert.equal(vm.runInContext('MK.mentions[0].start', ctx), cut + 4, 'the second one, where it stands');
  w.exClose(); assert.equal(els.get('ex-marks').innerHTML, '', 'marks are gone with the panel');
  const own = { src: { blocks: [{ text: 'Ada wrote it.' }] }, blocks: [{ text: 'Ada wrote it.', j: 0, from: 0 }], mentions: [{ surface: 'Ada', start: 0, end: 3 }] }; w.setPR(own); w.waMarks(own); assert.equal(els.get('ex-marks').innerHTML, '');
});

test('the marks layer is not Explore\'s to take: a click on a mark is the mark\'s own', () => {
  assert.match(read('explore.js'), /const EX_PASS = '[^']*#ex-marks/); assert.match(read('index.html'), /<script src="\.\/marks\.js"><\/script>/);
  const html = read('index.html'); assert.ok(html.indexOf('marks.js') > html.indexOf('mentions.js') && html.indexOf('marks.js') < html.indexOf('explore.js'));
});
