// Contested edits on the PAGE: two devices change one paragraph or one table cell before either has seen the other, and the page (index.html's own code, cut out and run in a vm against a REAL engine)
// says so, offers a button for each version, and writes the person's choice as an entry that names what it settles. contested.mjs, contested-ui.mjs and contested-engine.test.mjs hold the modules; this holds the wiring
// the page owns: that appendQ and act pass `of` on, that the reader is given the whole history, that a document lists only its own paragraphs and a table only its own cells, that a device that can only look gets no
// buttons, that the buttons the module writes reach a function the page has, and that asking again with nothing new does not read the history again.
// What it runs: the page's safeEntry and refreshLog (so LOG is what the page's LOG is), appendQ, act, the page's fold, the block under "a paragraph or a table cell changed on two devices at once", vDoc, vTable and the first lines of render0 (the
// open editor is not drawn again, so a clash that arrives while it is open is put into its slot). The rest of the
// page around them (the toolbar, the editor, the data grid) is stood in for by empty strings: what is read here is the part of the screen this adds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { openSpace } from '../engine.mjs';
import { startRelay } from '../relay.mjs';
import * as B from '../vendor/pharos/browser-store.mjs';
import * as CT from '../contested.mjs';
import * as CTU from '../contested-ui.mjs';
import { APPS } from '../installs.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.join(here, '..');
const cells = JSON.parse(fs.readFileSync(path.join(app, 'vendor', 'pharos', 'cells.json'), 'utf8'));
const page = fs.readFileSync(path.join(app, 'index.html'), 'utf8');
const between = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a + from.length); assert.ok(a >= 0 && b > a, `${from} is no longer there`); return page.slice(a, b); };
const line = (start) => { const a = page.indexOf(start); assert.ok(a >= 0, `${start} is no longer there`); return page.slice(a, page.indexOf('\n', a)); };

const HOOK_FROM = '/* ---- a paragraph or a table cell changed on two devices at once';
const IMPORTS = "Promise.all([import('./contested.mjs'),import('./contested-ui.mjs')])";
const CODE = [
  between('const IDISH=', 'const photoSrc='),                          // safeEntry, LOGKEPT, refreshLog: what the page's LOG is made of
  line('async function appendQ('), line('async function act('),
  between('/* ================= FOLD: state = fold(log)', '/* ================= SEED'),
  line('const esc='), line('const TB='), line('const DOC='), line('const personName='), line('const ago='),
  between(HOOK_FROM, '/* ---- home: everything'),                      // the hook itself
  between('function vDoc(', 'function docStat('), between('function vTable(', '/* ---- fields are managed'),
  `${between('function render0(){', ' if(VW&&VW.key')}}`,                  // the open editor's early return, closed into a function of its own
  between('function keepOpen(', '/* a note grows up'),                    // the sheet a note opens in
].join('\n');
assert.ok(CODE.includes(IMPORTS), 'the page loads the two modules in one line (the test hands it the modules it has already imported)');

// ---- real spaces ----
const mk = () => ({ backend: B.memoryBackend(), blobBackend: B.memoryBackend() });
const opened = [], relays = [];
const open = async (extra = {}) => { const sp = await openSpace({ name: 'eodb', ...mk(), cells, autosync: false, ...extra }); opened.push(sp); return sp; };
test.after(async () => { for (const sp of opened) sp.close(); for (const r of relays) await r.close(); });
const sync = async (...s) => { for (let i = 0; i < 2; i++) for (const x of s) { await x.settle(); await x.syncOnce(); } };
/** a founder with two documents (d1: paragraph b1, d2: paragraph b2) and two tables (t1, t2: one row r1 and one column f1 each), a second device, and a device that can only look */
async function world() {
  const r = await startRelay({ port: 0 }); relays.push(r); const routes = [`relay:${r.url}`];
  const A = await open();
  A.append('ws+', { id: 'w1', name: 'Work' });
  for (const [d, b] of [['d1', 'b1'], ['d2', 'b2']]) { A.append('doc+', { id: d, ws: 'w1', title: `Plan ${d}`, kind: 'doc' }); A.append('blk+', { doc: d, id: b, t: 'p', x: 'start', after: null }); }
  for (const t of ['t1', 't2']) { A.append('tb+', { id: t, ws: 'w1', name: `Budget ${t}` }); A.append('fld+', { tb: t, id: 'f1', n: 'Amount', t: 'text' }); A.append('row+', { tb: t, id: 'r1', v: { f1: 'one' } }); }
  const link = await A.share({ routes }); await A.settle(); await A.syncOnce();
  const G = await open({ join: link }), M = await open({ join: await A.mirrorLink({ routes }) });
  for (const s of [G, M]) { await s.syncOnce(); await A.syncOnce(); }
  await sync(A, G, M);
  const mine = async (D) => { assert.equal(await A.verifyMember(D.devicePub, await D.myCode()), true); await A.markMine(D.devicePub); };   // both are one person's: a row is changed by nobody but whoever wrote it (whose.mjs)
  await mine(G); await sync(A, G, M);
  assert.equal(A.mirror, false); assert.equal(M.mirror, true, 'positive control: the third device really is one that can only look');
  return { A, G, M, link, routes };
}

/** the page, on one device: its own code in a vm, over that device's real space. `count.raw` is how many times the page asked for the whole history. */
async function pageOn(space) {
  const count = { raw: 0 }, calls = { render: 0, alerts: [], snacks: [], mirror: 0 };
  const engine = Object.assign(Object.create(space), { raw() { count.raw++; return space.raw(); } });   // the same space, with the asking counted
  const cx = vm.createContext({
    ENGINE: engine, LOG: [], D: null, U: { sel: 'doc:d1', ws: 'w1' }, UNSAVED: false, SEEDING: false, window: {}, Chat: { foldEntry: () => {} },
    render: () => { calls.render++; }, snack: (text, label, run) => { calls.snacks.push({ text, label, run }); }, alert: (m) => { calls.alerts.push(String(m)); }, mirrorNote: () => { calls.mirror++; },
    wasRemoved: () => !!(space.report().share || {}).removed,   // as index.html asks it
    ic: () => '', FONTS: { sans: ['Sans', 'sans-serif'] }, nicks: () => ({}), docStat: () => '', openBar: () => '', sharePop: () => '', crumb: () => '', phone: () => false, autoButtons: () => '', convertMenu: () => '',
    vProv: () => '', tvTable: () => '', vWs: () => '', vDocs: () => '', presenceHtml: () => '', viewToggle: () => '', viewMode: () => 'table', __CT: CT, __CTU: CTU,
    // the open editor, as render0 asks about it, and the page's slot for the clash
    ED: null, edKey: () => 'k', side: () => {}, tabbar: () => {}, slot: null, GATE: null,
    document: { getElementById: (id) => (id === 'modal' ? { dataset: {}, classList: { add() {} } } : id === 'cslot' ? cx.slot : id === 'ncslot' ? cx.nslot : null), querySelector: (q) => (cx.sheetOpen && q.includes('data-doc="' + cx.sheetOpen + '"') ? {} : null) },
    // the note sheet (keepOpen): what it opens is kept, and the rest of the sheet stands in empty
    nslot: null, sheetOpen: null, sheets: [], openSheet: (h) => { cx.sheets.push(h); }, history: { state: null, pushState() {}, replaceState() {} }, nedBtn: () => '', nedPanelOf: () => '', nedSwatches: () => '', nedTimes: () => '', nedTool: () => '',
    delRow: () => '',
    NBIN: '', NPAL: '', NPIN: '', klabels: () => [], kbg: () => '', lastTouched: () => new Map(), nedGrowAll() {}, vanishWord: () => '', voicePlayer: () => '', TS: {}, transcriptBox: () => '',
  });
  vm.runInContext(CODE.replace(IMPORTS, 'Promise.all([Promise.resolve(__CT),Promise.resolve(__CTU)])'), cx);
  await new Promise((r) => setImmediate(r));                          // the two modules arrive
  const run = (src) => vm.runInContext(src, cx);
  const p = {
    cx, calls, count, space, run,
    /** what ENGINE.onChange does in the page */
    changed() { run('refreshLog();D=fold();render();'); return p; },
    doc: (id) => run(`vDoc(${JSON.stringify(id)})`), table: (id) => { cx.U.sel = id; return run('vTable()'); },
    /** the places the page lists now, and every entry of its LOG that is a settling choice (an entry with `of`) */
    listed: () => run('contestedHere()'),
    edit: (doc, id, x) => run(`act('blk=',{doc:${JSON.stringify(doc)},id:${JSON.stringify(id)},x:${JSON.stringify(x)},h:null})`),
    cell: (tb, v) => run(`act('cell=',{tb:${JSON.stringify(tb)},rid:'r1',fid:'f1',v:${JSON.stringify(v)}})`),
  };
  p.changed();
  return p;
}

// ---- reading the markup the way a person's click would reach it ----
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');   // regex-ok: markup entities, not language
const buttonsOf = (html) => [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => {   // regex-ok: the page's own markup, not language
  const attrs = Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1], unesc(a[2])]));   // regex-ok: the page's own markup, not language
  return { attrs, label: unesc(m[2]) };
});
/** click a button as the browser would: its onclick runs as the page's own script, with `this` the button (its data attributes, and the textarea beside it) */
async function click(p, b, typed = '') {
  const dataset = {}; for (const [k, v] of Object.entries(b.attrs)) if (k.startsWith('data-')) dataset[k.slice(5)] = v;
  p.cx.__btn = { dataset, parentNode: { querySelector: (q) => (q === 'textarea' ? { value: typed } : null) } };
  return vm.runInContext(`(function(){ return ${b.attrs.onclick}; }).call(__btn)`, p.cx);
}
const keepButtons = (html) => buttonsOf(html).filter((b) => b.label === CTU.COPY.keep);
const ownButton = (html) => buttonsOf(html).find((b) => b.label === CTU.COPY.useOwn);
const panelOf = (html) => html.includes('data-contested-panel');
const shown = (p, doc) => p.run(`DOC(${JSON.stringify(doc)})`).blocks[0].x;
const heads = (place) => [...place.heads].sort();
const lastEntry = (space) => space.viewAll().at(-1);

test('0. the page loads the two modules it uses, both exist and are in the install catalog, and the buttons the module writes call a function the page has', () => {
  assert.ok(page.includes("import('./contested.mjs')") && page.includes("import('./contested-ui.mjs')"));
  for (const f of ['contested.mjs', 'contested-ui.mjs']) assert.ok(fs.existsSync(path.join(app, f)), f);
  const web = APPS.find((a) => a.id === 'web-app').files;
  assert.ok(web.includes('app/contested.mjs') && web.includes('app/contested-ui.mjs'), 'the web app lists both');
  const html = CTU.placeHtml({ id: 'block:d1:b1', kind: 'block', where: { doc: 'd1', block: 'b1' }, label: { doc: 'Plan' }, versions: [{ text: 'a', entries: [{ who: 'here', at: 1 }] }, { text: 'b', entries: [{ who: 'other', at: 2 }] }], shown: 0, heads: [] }, {});
  const called = new Set(buttonsOf(html).map((b) => (/^(\w+)\(/.exec(b.attrs.onclick) || [])[1]));   // regex-ok: the name a handler string calls
  assert.deepEqual([...called], ['settleContested'], 'every button calls one function');
  assert.ok(/^async function settleContested\(/m.test(page), 'and the page defines it as a function in the page\'s own scope');   // regex-ok: JavaScript source, not language
});

test('1. two devices edit one paragraph at once: nothing is said until both are held, then BOTH pages list it with both texts and a button for each; another document, a table, and an earlier version of the document do not', async () => {
  const { A, G } = await world(), pa = await pageOn(A), pg = await pageOn(G);
  assert.ok(!panelOf(pa.doc('d1')), 'positive control: before anything is changed, nothing is listed');
  await pa.edit('d1', 'b1', 'from the first device'); await pg.edit('d1', 'b1', 'from the second device');
  assert.ok(!panelOf(pa.doc('d1')) && !panelOf(pg.doc('d1')), 'each device holds only its own edit: nothing is contested yet (the silence this is about)');
  assert.equal(shown(pa, 'd1'), 'from the first device');
  await sync(A, G); pa.changed(); pg.changed();
  for (const [name, p] of [['first', pa], ['second', pg]]) {
    const html = p.doc('d1');
    assert.ok(panelOf(html), `the ${name} device's page lists it`);
    assert.ok(html.includes('data-contested="block:d1:b1"'), 'at that paragraph');
    assert.ok(html.includes('from the first device') && html.includes('from the second device'), 'with both texts');
    assert.equal(keepButtons(html).length, 2, 'a button to keep each');
    assert.ok(ownButton(html), 'and the box for words of the person\'s own');
    assert.ok(html.includes(CTU.COPY.count(1)), 'and says how many places');
    assert.ok(!panelOf(p.doc('d2')), 'the other document does not list a clash that is in this one');
    assert.ok(!panelOf(p.table('t1')) && !panelOf(p.table('t2')), 'and a table does not either');
    p.cx.U.sel = 'doc:d1';
  }
  assert.equal(pa.run('DOC("d1")').blocks[0].x, pg.run('DOC("d1")').blocks[0].x, 'both pages show the same text: the silent keep was a coin toss');
  pa.cx.U.hist = 3; assert.deepEqual(Array.from(pa.listed()), [], 'an earlier version of a document is not asked about a clash of the present'); pa.cx.U.hist = null;
  assert.equal(pa.listed().length, 1, 'and it is listed again when the present is shown');
});

test('2. the button the person presses writes an entry that carries `of` (every entry it settles): the place is not listed here at once, nor on the other device once it is held, and Undo brings it back', async () => {
  const { A, G } = await world(), pa = await pageOn(A), pg = await pageOn(G);
  const a = await pa.edit('d1', 'b1', 'alpha'), g = await pg.edit('d1', 'b1', 'beta'); await sync(A, G); pa.changed(); pg.changed();
  const before = A.viewAll().length, place = pa.listed()[0];
  assert.ok(place, 'positive control: listed before the choice'); assert.deepEqual(heads(place), [a.id, g.id].sort());
  const keep = keepButtons(pa.doc('d1')), beta = keep.find((b, i) => place.versions[+b.attrs['data-v']].text === 'beta');
  assert.ok(beta, 'there is a button for the second device\'s words');
  await click(pa, beta);
  const e = lastEntry(A);
  assert.equal(A.viewAll().length, before + 1, 'one entry was written');
  assert.equal(e.op, 'blk='); assert.equal(e.body.x, 'beta'); assert.deepEqual([...e.of].sort(), [a.id, g.id].sort(), 'it carries `of`: both entries it settles');
  assert.deepEqual(Array.from(pa.listed()), [], 'the place is not listed on this device at once'); assert.ok(!panelOf(pa.doc('d1')));
  assert.equal(shown(pa, 'd1'), 'beta', 'and the page shows the choice');
  assert.equal(pg.listed().length, 1, 'the other device lists it until the choice reaches it');
  await sync(A, G); pg.changed();
  assert.deepEqual(Array.from(pg.listed()), [], 'and once it is held, there too'); assert.ok(!panelOf(pg.doc('d1'))); assert.equal(shown(pg, 'd1'), 'beta');
  assert.equal(A.viewAll().filter((x) => x.op === 'blk=' && x.body.x === 'alpha').length, 1, 'nothing is erased: the other words are still in the history');
  assert.equal(pa.calls.snacks.length, 1); assert.equal(pa.calls.snacks[0].label, 'Undo');
  const n = A.viewAll().length; await click(pa, beta); assert.equal(A.viewAll().length, n, 'pressing it again, with the place no longer listed, writes nothing more');
  await pa.calls.snacks[0].run();
  assert.equal(pa.listed().length, 1, 'Undo: the choice is taken back and the clash is back'); assert.ok(panelOf(pa.doc('d1')));
});

test('3. words of the person\'s own: what is in the box is what is kept, and it settles both', async () => {
  const { A, G } = await world(), pa = await pageOn(A), pg = await pageOn(G);
  const a = await pa.edit('d1', 'b1', 'alpha'), g = await pg.edit('d1', 'b1', 'beta'); await sync(A, G); pa.changed(); pg.changed();
  assert.equal(pa.listed().length, 1, 'positive control: listed');
  await click(pa, ownButton(pa.doc('d1')), 'both, rewritten');
  const e = lastEntry(A); assert.equal(e.body.x, 'both, rewritten'); assert.deepEqual([...e.of].sort(), [a.id, g.id].sort());
  assert.deepEqual(Array.from(pa.listed()), []); await sync(A, G); pg.changed();
  assert.deepEqual(Array.from(pg.listed()), []); assert.equal(shown(pg, 'd1'), 'both, rewritten');
  assert.deepEqual(pa.calls.alerts, [], 'nothing went wrong on the way');
});

test('4. a table cell, the same way: the table it belongs to lists it with both values, the other table does not, and a choice carries `of` and ends it on both devices', async () => {
  const { A, G } = await world(), pa = await pageOn(A), pg = await pageOn(G);
  assert.ok(!panelOf(pa.table('t1')), 'positive control: nothing before');
  const a = await pa.cell('t1', 'ten'), g = await pg.cell('t1', 'twenty'); await sync(A, G); pa.changed(); pg.changed();
  for (const p of [pa, pg]) {
    const html = p.table('t1');
    assert.ok(panelOf(html) && html.includes('data-contested="cell:t1:r1:f1"') && html.includes('ten') && html.includes('twenty'), 'the table lists the cell with both values');
    assert.equal(keepButtons(html).length, 2); assert.ok(!ownButton(html), 'a cell offers its versions only');
    assert.ok(!panelOf(p.table('t2')), 'the other table does not'); assert.ok(!panelOf(p.doc('d1')), 'and neither does a document');
  }
  const place = pa.listed()[0], twenty = keepButtons(pa.table('t1')).find((b) => place.versions[+b.attrs['data-v']].value === 'twenty');
  pa.cx.U.sel = 't1'; await click(pa, twenty);
  const e = lastEntry(A); assert.equal(e.op, 'cell='); assert.equal(e.body.v, 'twenty'); assert.deepEqual([...e.of].sort(), [a.id, g.id].sort());
  assert.deepEqual(Array.from(pa.listed()), []); await sync(A, G); pg.changed();
  assert.deepEqual(Array.from(pg.listed()), []); assert.ok(!panelOf(pg.table('t1'))); assert.equal(pg.run('TB("t1")').r[0].v.f1, 'twenty');
});

test('5. an edit that SAW the other is a later edit, and the page lists nothing: not on either device, and not after one device edits again and again', async () => {
  const { A, G } = await world(), pa = await pageOn(A), pg = await pageOn(G);
  await pa.edit('d1', 'b1', 'first'); await sync(A, G); pg.changed();
  await pg.edit('d1', 'b1', 'second, after seeing the first'); await sync(A, G); pa.changed(); pg.changed();
  assert.deepEqual(Array.from(pa.listed()), [], 'the first device does not call it a clash'); assert.deepEqual(Array.from(pg.listed()), []);
  assert.ok(!panelOf(pa.doc('d1')) && !panelOf(pg.doc('d1')));
  await pa.edit('d1', 'b1', 'third'); await pa.edit('d1', 'b1', 'fourth'); await sync(A, G); pa.changed(); pg.changed();
  assert.deepEqual(Array.from(pa.listed()), []); assert.deepEqual(Array.from(pg.listed()), []);
  assert.equal(shown(pg, 'd1'), 'fourth');
  const x = await pa.cell('t1', 'one more'); await sync(A, G); pg.changed(); await pg.cell('t1', 'and then this'); await sync(A, G); pa.changed();
  assert.deepEqual(Array.from(pa.listed()), [], 'and a cell edited after the other was seen is the same'); assert.ok(x);
});

test('6. a device that can only look is told what happened and given no buttons; the handler writes nothing there', async () => {
  const { A, G, M } = await world(), pa = await pageOn(A), pg = await pageOn(G), pm = await pageOn(M);
  await pa.edit('d1', 'b1', 'alpha'); await pg.edit('d1', 'b1', 'beta'); await pa.cell('t1', 'ten'); await pg.cell('t1', 'twenty'); await sync(A, G, M); pa.changed(); pm.changed();
  assert.ok(keepButtons(pa.doc('d1')).length === 2 && keepButtons(pa.table('t1')).length === 2, 'positive control: the device that can write is offered the buttons');
  assert.ok(!panelOf(pm.table('t1')), 'a device of nobody\'s in particular does not know the two are one person\'s: what the second wrote is a suggestion to the first (whose.mjs), not a clash');
  for (const html of [pm.doc('d1')]) {
    assert.ok(panelOf(html), 'the device that can only look is told');
    assert.ok(html.includes('alpha') && html.includes('beta') || html.includes('ten') && html.includes('twenty'), 'with the versions');
    assert.equal(buttonsOf(html).filter((b) => (b.attrs.onclick || '').includes('settleContested')).length, 0, 'but no button that settles it');
    assert.ok(!html.includes('<textarea'), 'and no box to write in'); assert.ok(html.includes(CTU.COPY.readOnly), 'and says why');
  }
  const n = M.viewAll().length, place = pm.listed().find((x) => x.kind === 'block');
  await pm.run(`settleContested(${JSON.stringify(place.id)},'0')`);
  assert.equal(pm.calls.mirror, 1, 'calling the handler anyway says it is a mirror'); assert.equal(M.viewAll().length, n, 'and writes nothing'); assert.equal(pm.listed().length, 1, 'the place is still listed');
});

test('7. asking again with nothing new does not read the history again; a new entry is read; and a place that is not listed is not asked about', async () => {
  const { A, G } = await world(), pa = await pageOn(A), pg = await pageOn(G);
  pa.doc('d1'); pa.doc('d1'); pa.table('t1');
  const idle = pa.count.raw; assert.ok(idle <= 1, `the page asked for the history ${idle} times for a space with no clash`);
  await pa.edit('d1', 'b1', 'alpha'); await pg.edit('d1', 'b1', 'beta'); await sync(A, G); pa.changed();
  pa.doc('d1'); const first = pa.count.raw; const list = pa.listed();
  pa.doc('d1'); pa.table('t1'); pa.doc('d2'); assert.equal(pa.listed(), list, 'the very same answer while nothing changed');
  assert.equal(pa.count.raw, first, 'and the history is not asked for again by five more screens');
  pa.run('D=fold()'); pa.run('D=fold()'); assert.equal(pa.listed(), list, 'D is made again by every change (onChange also fires for a signature or an acknowledgement, which are not in LOG): with the same log the answer is the same one');
  assert.equal(pa.count.raw, first, 'and the history is still not asked for again');
  await click(pa, keepButtons(pa.doc('d1'))[0]);
  assert.deepEqual(Array.from(pa.listed()), [], 'the choice is a new entry: the screen asks again, and the place is gone'); assert.ok(pa.count.raw > first, 'and the history was read again for it');
});

test('8. `act` (the page\'s other way to write) passes `of` on too: an entry made through it names what it comes after, and one made without does not', async () => {
  const { A, G } = await world(), pa = await pageOn(A);
  await pa.edit('d1', 'b1', 'alpha'); await sync(A, G);
  const prior = A.viewAll().filter((x) => x.op === 'blk=').map((x) => x.id);
  await pa.run(`act('blk=',{doc:'d1',id:'b1',x:'beta',h:null},${JSON.stringify(prior)})`);
  assert.deepEqual([...lastEntry(A).of], prior, 'the entry carries the `of` it was given');
  await pa.run("act('blk=',{doc:'d1',id:'b1',x:'gamma',h:null})");
  assert.deepEqual([...lastEntry(A).of], [], 'and an ordinary edit still carries none: nothing else about writing changed');
});

/** a slot as the browser would hold it after vDoc drew the page: its data-sig, and what is inside */
const slotFrom = (html) => { const m = /<div id="cslot" data-sig="([^"]*)">/.exec(html); assert.ok(m, 'the document has a slot for a clash'); return { dataset: { sig: unesc(m[1]) }, innerHTML: '' }; };   // regex-ok: the page's own markup, not language

test('9. a document that is OPEN in its editor is not drawn again, so the clash is put into its slot when it arrives: once, not again while nothing changed, and not when a person is typing in it; it goes when it is settled', async () => {
  const { A, G, link } = await world(), H = await open({ join: link }); await sync(A, G, H);   // a third device, which holds what the others do, and writes while they do not hear it
  const pa = await pageOn(A), pg = await pageOn(G), ph = await pageOn(H), cx = pa.cx;
  cx.U.sel = 'doc:d1'; cx.slot = slotFrom(pa.doc('d1')); let refreshed = 0; cx.ED = { key: 'k', el: { isConnected: true }, refresh: () => { refreshed++; } };
  assert.equal(cx.slot.dataset.sig, '', 'positive control: the slot is there and empty while nothing is contested');
  await pa.edit('d1', 'b1', 'alpha'); await pg.edit('d1', 'b1', 'beta'); await sync(A, G); pa.changed();
  assert.equal(panelOf(cx.slot.innerHTML), false, 'the page has not drawn it: the editor is open and the page is not rebuilt');
  await pa.run('render0()');
  assert.equal(refreshed, 1, 'render0 took the open-editor way (the editor was brought up to date, the page was not rebuilt)');
  assert.ok(panelOf(cx.slot.innerHTML) && cx.slot.innerHTML.includes('alpha') && cx.slot.innerHTML.includes('beta'), 'and the clash is in the slot, with both texts');
  assert.equal(keepButtons(cx.slot.innerHTML).length, 2); assert.ok(cx.slot.dataset.sig.includes('block:d1:b1'));
  cx.slot.innerHTML += '<!--typed in the box-->'; await pa.run('render0()');
  assert.ok(cx.slot.innerHTML.includes('<!--typed in the box-->'), 'drawn again with the same clash, the slot is left alone (what is typed in its box is not lost)');
  // a third device, which had not heard either, writes too: the same place, a third text: the slot says so
  await ph.edit('d1', 'b1', 'gamma'); await sync(A, G, H); pa.changed(); await pa.run('render0()');
  assert.ok(cx.slot.innerHTML.includes('gamma') && keepButtons(cx.slot.innerHTML).length === 3 && !cx.slot.innerHTML.includes('typed in the box'), 'a change to the clash is drawn: a third version, and a button for it');
  assert.ok(pa.listed()[0].heads.length === 3 && pa.listed()[0].heads.every((h) => cx.slot.dataset.sig.includes(h)), 'the slot\'s signature names every entry that is a rival, so a rival replaced by a later one from the same device is drawn again too');
  // the person settles it: the slot empties
  const place = pa.listed()[0], mine = keepButtons(cx.slot.innerHTML).find((b) => place.versions[+b.attrs['data-v']].text === 'alpha');
  await click(pa, mine); await pa.run('render0()'); assert.ok(pg);
  assert.equal(cx.slot.innerHTML, '', 'settled: the slot is empty again'); assert.equal(cx.slot.dataset.sig, '');
  // and a page that is not a document, or has no slot, is left alone
  cx.slot = null; await pa.run('render0()'); cx.slot = { dataset: { sig: 'x' }, innerHTML: 'x' }; cx.U.sel = 'ws'; await pa.run('render0()'); assert.equal(cx.slot.innerHTML, 'x', 'not on a document: nothing is drawn into it');
});

test('10. a NOTE edited on two devices at once: the sheet it opens in shows both versions and a button for each, and a choice there is kept and shown', async () => {
  const { A, G } = await world(), pa = await pageOn(A), pg = await pageOn(G), cx = pa.cx;
  const sheet = () => { cx.sheets.length = 0; pa.run('keepOpen("d1")'); return cx.sheets.at(-1) || ''; };
  assert.ok(sheet() && !panelOf(sheet()), 'positive control: the sheet opens, and says nothing while nothing is contested');
  await pa.edit('d1', 'b1', 'first words, and the Mac adds milk'); await pg.edit('d1', 'b1', 'first words, and the phone adds eggs'); await sync(A, G); pa.changed();
  const html = sheet();
  assert.ok(panelOf(html), 'the note sheet says that two devices changed it at once');
  assert.ok(html.includes('adds milk') && html.includes('adds eggs'), 'with both versions: neither person\'s words vanish');
  assert.equal(keepButtons(html).length, 2, 'and a button to keep each');
  // a clash that arrives while the note is open goes into the sheet's slot without redrawing it under the person typing
  cx.nslot = { dataset: { doc: 'd1', sig: '' }, innerHTML: '' }; await pa.run('render0()');
  assert.ok(panelOf(cx.nslot.innerHTML), 'the open sheet\'s slot is filled');
  cx.sheetOpen = 'd1'; const eggs = keepButtons(html).find((b) => pa.listed()[0].versions[+b.attrs['data-v']].text.includes('eggs'));
  await click(pa, eggs);
  assert.equal(shown(pa, 'd1'), 'first words, and the phone adds eggs', 'the choice is kept');
  assert.ok(!panelOf(cx.sheets.at(-1)), 'and the open sheet is drawn again without the clash');
  assert.equal(A.viewAll().filter((x) => x.op === 'blk=' && String(x.body.x).includes('milk')).length, 1, 'the other words are still in the history');
});
