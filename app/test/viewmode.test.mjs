// viewmode.js: each list in the page can be shown as objects (what it always was) or as a table of the same things, and the person's choice is kept per part on this device.
// The mechanics are run without a page (the script is a plain browser script, so it is loaded into a context with the few page names it uses stubbed); the wiring into each part is checked by
// reading the page, the way sync-gaps.test.mjs checks the Files row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
function load({ stored = new Map(), broken = false, held = [], states = {}, when = new Map() } = {}) {
  const renders = [];
  const ctx = vm.createContext({
    localStorage: broken ? { getItem() { throw new Error('no storage'); }, setItem() { throw new Error('no storage'); } } : { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => stored.set(k, v) },
    render: () => renders.push(1), esc: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    fmtSize: (n) => `${n} B`, clock: (s) => `${s}s`, ago: (t) => `t${t}`, ic: (n) => `[${n}]`, iconFor: (k) => k, fileKind: () => 'binary', shownName: (n) => n, blkText: (d) => d.text || '',
    lastTouched: () => when, BLOBS: { has: (h) => held.includes(h) }, fileStateOf: (h) => states[h] || { state: 'listed' }, serverName: (s) => `server ${s}`,
    KINDS: [['note', 'Notes', 'notes', 'note-pencil'], ['file', 'Files', 'files', 'archive']], Date, Number, String, JSON, Map,
  });
  vm.runInContext(read('viewmode.js') + '\n;globalThis.api = { viewMode, setViewMode, viewToggle, vSort, vmSorted, objTable, vmBody, VCOLS, VSORT, vmFilesRows, vmHomeRows, vmDocRows, vmAudioRows, vmVideoRows };', ctx);
  return { api: ctx.api, renders, stored };
}
const row = (name, v = {}, extra = {}) => ({ go: 'x()', icon: '', v: { name, ...v }, ...extra });

test('a part shows objects until the person chooses a table, the choice is kept per part, and a browser that will not keep it still remembers for the page', () => {
  const { api, renders, stored } = load();
  assert.equal(api.viewMode('files'), 'objects');
  assert.equal(api.viewMode('data', 'table'), 'table', 'the data tables begin as a grid on a computer');
  api.setViewMode('files', 'table');
  assert.equal(api.viewMode('files'), 'table'); assert.equal(api.viewMode('notes'), 'objects', 'one part does not change another');
  assert.deepEqual(JSON.parse(stored.get('eodb-viewmode')), { files: 'table' }); assert.equal(renders.length, 1, 'the page is drawn again');
  api.setViewMode('files', 'objects'); assert.equal(api.viewMode('files'), 'objects');
  const bad = load({ broken: true }); bad.api.setViewMode('notes', 'table');
  assert.equal(bad.api.viewMode('notes'), 'table', 'kept for the page when storage refuses');
});

test('the toggle names both ways in words and says which is on', () => {
  const { api } = load(); api.setViewMode('docs', 'table');
  const h = api.viewToggle('docs');
  assert.match(h, /aria-label="Show as"/); assert.match(h, /aria-pressed="true" onclick="setViewMode\('docs','table'\)">Table</); assert.match(h, /aria-pressed="false" onclick="setViewMode\('docs','objects'\)">Objects</);
});

test('sorting: text by its words with numbers in order, numbers by value, empties last whichever way, ties keep the part\'s own order, the list is not changed', () => {
  const { api } = load(), c = (k, t) => api.VCOLS.files.find((x) => x.k === k) || { k, t };
  const rows = [row('file10'), row('file2'), row('File1')]; const before = rows.map((r) => r.v.name);
  assert.deepEqual(api.vmSorted(rows, c('name'), 'asc').map((r) => r.v.name), ['File1', 'file2', 'file10']);
  assert.deepEqual(api.vmSorted(rows, c('name'), 'desc').map((r) => r.v.name), ['file10', 'file2', 'File1']);
  assert.deepEqual(rows.map((r) => r.v.name), before, 'a copy is sorted');
  const sized = [row('a', { size: 5 }), row('b', {}), row('c', { size: 30 }), row('d', { size: 5 })];
  assert.deepEqual(api.vmSorted(sized, c('size'), 'asc').map((r) => r.v.name), ['a', 'd', 'c', 'b'], 'ties a, d keep their order; no size goes last');
  assert.deepEqual(api.vmSorted(sized, c('size'), 'desc').map((r) => r.v.name), ['c', 'a', 'd', 'b'], 'and still last when the order is reversed');
});

test('a click on a column sorts by it, a second click reverses it, and a time starts with the newest', () => {
  const { api } = load();
  api.vSort('files', 'name'); assert.deepEqual({ ...api.VSORT.files }, { k: 'name', dir: 'asc' });
  api.vSort('files', 'name'); assert.equal(api.VSORT.files.dir, 'desc');
  api.vSort('files', 'changed'); assert.deepEqual({ ...api.VSORT.files }, { k: 'changed', dir: 'desc' });
  api.vSort('files', 'changed'); assert.equal(api.VSORT.files.dir, 'asc');
});

test('the table: a header for each column, the sorted one marked, a row for each thing in the part\'s own order until sorted, and nothing a name says becomes markup', () => {
  const { api } = load();
  const rows = [row('<img src=x onerror=alert(1)>', { kind: 'Note', changed: 5 }, { go: "keepOpen('n1')" }), row('beta', { kind: 'Document', changed: 9 }, { away: true })];
  let h = api.objTable('docs', rows);
  assert.ok(h.indexOf('&lt;img') < h.indexOf('beta'), 'rows keep the order given until a column is chosen'); assert.doesNotMatch(h, /<img/); assert.doesNotMatch(h, /aria-sort/);
  assert.match(h, /onclick="keepOpen\('n1'\)"/); assert.match(h, /class="vtr away"/);
  assert.equal([...h.matchAll(/<th scope="col"/g)].length, api.VCOLS.docs.length, 'one header for each column of the part');
  api.vSort('docs', 'changed'); h = api.objTable('docs', rows);
  assert.match(h, /aria-sort="descending"/); assert.ok(h.indexOf('beta') < h.indexOf('&lt;img'), 'newest first');
  assert.match(h, /<time title="/, 'a time is shown as how long ago, with the date on hover');
});

test('vmBody draws only the view in use', () => {
  const { api } = load(), built = [];
  const draw = () => api.vmBody('files', () => { built.push('table'); return []; }, () => { built.push('objects'); return 'O'; });
  assert.equal(draw(), 'O'); assert.deepEqual(built, ['objects']);
  api.setViewMode('files', 'table'); assert.match(draw(), /^<div class="vtw"><table class="vtable" data-sec="files">/);
  assert.deepEqual(built, ['objects', 'table'], 'the objects are not built when the table is shown');
});

test('Files rows say whether each file is here, arriving, stuck or only listed, take the kind from the name, and leave a document\'s size and place empty', () => {
  const when = new Map([['h1', 100], ['d1', 200]]);
  const { api } = load({ held: ['h1'], states: { h2: { state: 'arriving' }, h3: { state: 'stuck', why: 'x' }, h4: { state: 'listed' } }, when });
  const list = [{ t: 'file', hash: 'h1', name: 'ready.txt', size: 11 }, { t: 'file', hash: 'h2', name: 'a.zip', size: 9 }, { t: 'file', hash: 'h3', name: 'b.PDF', size: 8 }, { t: 'file', hash: 'h4', name: 'noext', size: 7 }, { t: 'doc', id: 'd1', name: 'Plan' }];
  const r = api.vmFilesRows(list), where = r.map((x) => x.v.where), kind = r.map((x) => x.v.kind);
  assert.deepEqual(where, ['Here', 'Arriving', 'Stuck', 'Listed only', '']); assert.deepEqual(kind, ['TXT', 'ZIP', 'PDF', 'binary', 'Document']);
  assert.equal(r[4].v.size, undefined); assert.equal(r[4].v.changed, 200); assert.equal(r[0].v.changed, 100);
  assert.deepEqual(r.map((x) => !!x.away), [false, true, true, true, false], 'a file that is not here is dimmed, as in the objects view');
  assert.equal(r[0].go, "U.view='h1';render()"); assert.equal(r[4].go, "U.sel='doc:d1';render()", 'a row does what the object does');
});

test('Home, document, audio and video rows carry the facts their columns name, and Home lists its folders too', () => {
  const when = new Map([['n1', 5], ['a1', 7], ['v1', 9]]);
  const { api } = load({ when });
  const home = api.vmHomeRows([{ k: 'note', name: 'N', ts: 3, extra: '' }, { k: 'file', name: 'F', extra: 'not on this device' }], [{ id: 'g1', name: 'Taxes' }]);
  assert.deepEqual(home.map((x) => [x.v.name, x.v.kind, x.go]), [['Taxes', 'Folder', "goFolder('home','g1')"], ['N', 'Note', 'openItem(0)'], ['F', 'File', 'openItem(1)']]);
  assert.equal(home[2].away, true);
  const notes = api.vmDocRows([{ id: 'n1', title: '', text: 'first words of it', labels: ['a', 'b'], voice: [] }], 'notes');
  assert.deepEqual([notes[0].v.name, notes[0].v.labels, notes[0].v.changed, notes[0].go], ['first words of it', 'a, b', 5, "keepOpen('n1')"], 'an untitled note is named by what it says');
  assert.equal(api.vmAudioRows([{ hash: 'a1', title: 'Rec', secs: 12, doc: 'd9' }])[0].v.changed, 7);
  const vid = api.vmVideoRows([{ id: 'v1', title: 'Clip', secs: 61, size: 5, server: 'abcd1234' }])[0];
  assert.deepEqual([vid.v.length, vid.v.size, vid.v.where, vid.v.changed, vid.go], [61, 5, 'server abcd1234', 9, "videoSheet('v1')"]);
});

test('every part that lists things has the toggle and draws the table from the list it already has', () => {
  const page = read('index.html'), drive = read('drive.js'), edit = read('editing.js');
  assert.match(page, /<script src="\.\/viewmode\.js"><\/script>/, 'the page loads the script');
  assert.ok(drive.includes("'<span class=\"itools\">' + viewToggle(sec) + extra"), 'Notes, Videos, Audio, Files, Documents and Spreadsheets share one bar, and it carries the toggle');
  assert.ok(page.includes("vmBody('files',()=>vmFilesRows(list)"), 'Files');
  assert.ok(page.includes("objTable(isN?'notes':'docs',vmDocRows(L,isN?'notes':'docs'))") && page.includes("objTable('notes',vmDocRows(L,'notes'))"), 'Documents, and the notes board with its search and labels applied');
  assert.ok(edit.includes("objTable('sheets', vmDocRows(L, 'sheets'))"), 'Spreadsheets');
  assert.ok(page.includes("vmBody('videos',()=>vmVideoRows("), 'Videos'); assert.ok(page.includes("objTable('audio',vmAudioRows(L))"), 'Audio');
  // c711414 ("Home as a widget mosaic ... no table view on Home") took Home off this list on purpose; home-layout.test.mjs holds that side, and this one no longer asks the opposite
  assert.ok(!page.includes("viewToggle('home')") && !page.includes("objTable('home',"), 'Home is not a part that lists things: it draws icons and cards, and offers no table');
  assert.ok(page.includes("viewToggle('data',phone()?'objects':'table')") && page.includes("viewMode('data',phone()?'objects':'table')==='table'?vData(t):vRecords(t)"), 'data tables: the grid is the table and record cards are the objects, and a phone still begins on cards');
  assert.ok(read('installs.mjs').includes("'app/viewmode.js'"), 'it is installed with the page');
});
