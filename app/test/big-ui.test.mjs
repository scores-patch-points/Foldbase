// What a person is asked about large files (big-ui.js): one question, once, about the storage they have, in plain words, and nothing sent anywhere without an answer. big-ui.js runs here against a stand-in page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { LANES } from '../limits.mjs';
import { laneFor, amount } from '../bulk-lane.mjs';

const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8'), code = read('big-ui.js') + '\n' + read('big-folder-ui.js') + '\n' + read('room-ui.js');
/** `press`: what the person presses in each question that is shown, in turn (a data-place or data-kind value, or null for "Not now") */
function world({ press = [], places = [{ id: 'dev', kind: 'device', label: 'this device' }], pick = true, form = null } = {}) {
  const kept = new Map(), shown = [], added = [], rows = [], timers = [];
  const el = () => { const o = { dataset: {}, style: {}, className: '', querySelector: () => ({ focus() {}, set onclick(f) {}, elements: {} }), remove() {}, set innerHTML(h) { o.html = h; }, get innerHTML() { return o.html; } }; return o; };
  const big = {
    limits: LANES, ready: Promise.resolve(), used: 0, smallBytes: () => big.used, places: () => places, jobs: () => [], info: () => null, files: () => [],
    async addPlace(p) { places.push({ id: 'b:' + p.kind, kind: p.kind, label: p.label }); return 'b:' + p.kind; },
    async add(f, o) { added.push([f.name, o.to]); return { hash: 'h' + added.length, finished: Promise.resolve({}) }; },
  };
  const cx = {
    console, setTimeout: (f) => timers.push(f), addEventListener() {}, removeEventListener() {}, URL, alert(t) { rows.push(t); }, localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
    document: { createElement: el, querySelectorAll: () => [], body: { appendChild(o) { shown.push(o.html); const p = press.shift(); queueMicrotask(() => o.onclick({ target: { closest: (s) => (p === null || p === undefined ? (s === '[data-no]' ? {} : null) : s.includes('data-a') ? { dataset: { a: p } } : s.includes('data-place') ? { dataset: places.some((x) => x.id === p) ? { place: p } : { kind: p } } : null) } })); } } },
    EODB_BIG: { canPickFolder: () => pick, pickFolder: async () => { if (!form) return { kind: 'folder', label: 'the folder \u201cPhotos\u201d', config: {} }; throw form; }, laneFor, amount },
    ENGINE: { name: 'home', mirror: false, big }, UNSAVED: false, U: { ws: 'w' }, D: {}, esc: (t) => String(t), ic: () => '', addRow: (n) => ({ set: (t) => rows.push(n + ': ' + t) }), folderOf: () => '', refreshLog() {}, fold: () => ({}), refreshFilesBehind() {}, render() {},
  };
  vm.createContext(cx); vm.runInContext(code, cx); return { cx, shown, added, rows, kept, places, big };
}
const file = (name, size) => ({ name, size }), settle = () => new Promise((r) => setImmediate(r));

test('small files are not asked about; a big one is, once, and the answer is remembered', async () => {
  const w = world({ press: ['folder'] });
  assert.equal((await w.cx.bigSort([file('a', 1000)])).length, 1); assert.equal(w.shown.length, 0);
  const rest = await w.cx.bigSort([file('note.txt', 10), file('film.mov', 2 * 2 ** 40)]); await settle();
  assert.deepEqual([...rest].map((f) => f.name), ['note.txt'], 'the small one goes its own way'); assert.equal(w.shown.length, 1);
  assert.match(w.shown[0], /<h2>This is big\. Where should it live\?<\/h2>/); assert.match(w.shown[0], /film\.mov, 2\.0 TB/);
  assert.deepEqual(w.added, [['film.mov', 'b:folder']]);
  await w.cx.bigSort([file('second.mov', 9e9)]); await settle(); assert.equal(w.shown.length, 1, 'not asked again'); assert.equal(w.added.length, 2);
});
test('many small files are asked about together, and the last ones that fit still travel', async () => {
  const w = world({ press: ['dev'] }), list = Array.from({ length: 100 }, (x, i) => file('p' + i, 5e6)), rest = await w.cx.bigSort(list); await settle();
  assert.equal(rest.length, Math.floor(LANES.sharedSpace / 5e6)); assert.equal(w.shown.length, 1); assert.match(w.shown[0], new RegExp((100 - rest.length) + ' files, ')); 
});
test('no answer: nothing is sent, it is said, and it is asked again next time', async () => {
  const w = world({ press: [null, null] }); assert.equal((await w.cx.bigSort([file('film.mov', 9e9)])).length, 0); assert.deepEqual(w.added, []); assert.match(w.rows[0], /Not added: it needs somewhere to live/);
  await w.cx.bigSort([file('film.mov', 9e9)]); assert.equal(w.shown.length, 2);
});
test('a place that was disconnected is not used in silence: the question comes back', async () => {
  const w = world({ press: ['dev'] }); w.kept.set('eodb-big:home', 'b:gone'); await w.cx.bigSort([file('film.mov', 9e9)]); await settle(); assert.equal(w.shown.length, 1); assert.deepEqual(w.added, [['film.mov', 'dev']]);
});
test('what is offered needs no registration, and the words are plain', async () => {
  const w = world({ press: [null] }); await w.cx.bigSort([file('film.mov', 9e9)]); const q = w.shown[0];
  assert.ok(q.indexOf('A folder or drive on this computer') < q.indexOf('Cloud storage of my own')); assert.match(q, /Dropbox, Google Drive, OneDrive or iCloud keeps in step/);
  assert.ok(!/data-kind="(dropbox|gdrive|onedrive)"/.test(q), 'a cloud through an app is in Settings only'); assert.ok(!/relay|mailbox|chunk|blob|index|OAuth|WebDAV|S3|sealed|backed up/i.test(q.replace(/<[^>]*>/g, ' ')), q); // regex-ok: words a person should not meet
  const n = world({ press: [null], pick: false }); await n.cx.bigSort([file('film.mov', 9e9)]); assert.ok(!n.shown[0].includes('data-kind="folder"'), 'not offered where the browser cannot');
  assert.match(w.cx.bigCard(), /Foldbase has no app at Dropbox or Google/);
});
test('where the shared room is used up, by all of a person\u2019s devices, what has no room there is asked about like a large file', async () => {
  const w = world({ press: ['dev'] }); vm.runInContext('CLOUD.pool = { used: 90, most: 200, files: 100 }', w.cx);
  const rest = await w.cx.bigSort([file('a', 6), file('b', 6), file('c', 3)]); await settle(); assert.deepEqual([...rest].map((f) => f.name), ['a', 'c']); assert.deepEqual(w.added, [['b', 'dev']]);
});
test('nobody with a few files reads a word about large ones', async () => {
  const w = world(); assert.equal(w.cx.bigCard(), ''); await w.cx.bigSort([file('a', 10), file('b', 20)]); assert.equal(w.cx.bigCard(), ''); assert.equal(w.shown.length, 0); assert.equal(w.cx.bfRows(), '');
});
test('very many files: kept together is offered, once; one by one is respected; not now adds nothing', async () => {
  const many = Array.from({ length: 1500 }, (_, i) => ({ name: 'f' + i, size: 10, webkitRelativePath: 'Photos/2024/f' + i })), bf = (made) => ({ limits: LANES, all: () => [], info: () => null, jobs: () => [], onChange() {}, offer: (n, loose) => n >= LANES.folderBatch || (n > 1 && loose + n > LANES.looseFiles), async create(o) { made.push(o); return 'f1'; }, async add(id, l) { made.push(l.map((x) => x.path)); return { files: l.length, skipped: [], skippedCount: 0 }; } });
  const go = async (press) => { const made = [], w = world({ press: [...press] }); w.cx.ENGINE.bigFolders = bf(made); w.cx.D.files = []; Object.assign(w.cx, { closeM() {}, fold: () => ({ files: [] }), queueMicrotask }); const rest = await w.cx.bigSort(many, true); await settle(); return { made, rest, w }; };
  const yes = await go(['together', 'dev']); assert.equal(yes.rest.length, 0); assert.match(yes.w.shown[0], /That is 1,500 files\. Keep them together\?/); assert.match(yes.w.shown[1], /Where should it live/); assert.equal(yes.made[0].name, 'Photos'); assert.equal(yes.made[0].at, 'dev'); assert.equal(yes.made[1].length, 1500); assert.equal(yes.made[1][0], '2024/f0'); assert.equal(yes.w.cx.U.view, 'bf:f1:');
  await yes.w.cx.bigSort(many, true); assert.equal(yes.w.shown.length, 2, 'not asked again');
  const no = await go(['loose']); assert.equal(no.rest.length, 1500); assert.equal(no.made.length, 0); const later = await go([null]); assert.equal(later.rest.length, 0); assert.equal(later.made.length, 0);
  const homeless = await go(['together', null]); assert.equal(homeless.made.length, 0); assert.match(homeless.w.cx.U.drop, /Not added/);
  assert.ok(!/relay|mailbox|chunk|blob|index|sealed|backed up/i.test(yes.w.shown[0].replace(/<[^>]*>/g, ' ')));   // regex-ok: words a person should not meet
});
test('the page asks it wherever files come in, and opens a large file without fetching it', () => {
  const page = read('index.html'), drive = read('drive.js');
  assert.match(page, /async function take\(list\)\{[^\n]*bigSort/); assert.match(drive, /async function addFiles\(list, keepTree\) \{\n {2}list = await bigSort/); assert.match(page, /ENGINE\.big\.has\(hash\)\)return bigView/);   // regex-ok: our own source
  assert.ok(read('sw.js').includes("'./big-ui.js'")); assert.ok(read('installs.mjs').includes("'app/big-ui.js'"));
});
