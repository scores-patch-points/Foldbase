// A video added on the Videos screen shows on Home like a note, a document or a file, says where it is kept, can be opened from there, and has a menu that fits it. The page's own code
// (Home's item list, the tile's open and its menu) is cut out of index.html and run against stand-ins for the data around it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const app = process.env.APP_DIR || new URL('..', import.meta.url).pathname;
const page = fs.readFileSync(app + '/index.html', 'utf8');
const between = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a + from.length); assert.ok(a >= 0 && b > a, `${from} is no longer there`); return page.slice(a, b); };
const line = (start) => { const a = page.indexOf(start); assert.ok(a >= 0, `${start} is no longer there`); return page.slice(a, page.indexOf('\n', a)); };
const code = [line('function lastTouched('), line('const KINDS='), between('function homeItems(', '/* Home is a desktop'), line('const videos='), line('const posterSrc='), between('function openItem(', 'function bottomSheet('), between('function itemSheet(', 'function renameItem(')].join('\n');

const POSTER = 'data:image/jpeg;base64,/9j/AAAA';
const world = (over = {}) => {
  const calls = [], sheets = [];
  const cx = {
    D: { docs: [{ id: 'n1', kind: 'note', title: 'A note', eid: 'e-n1' }], tb: [], files: [{ hash: 'h1', name: 'plan.pdf', type: 'application/pdf', eid: 'e-f1', ws: 'w' }],
         media: [{ id: 'vid-1', title: 'Holiday', server: 'aaaaaaaa', poster: POSTER, eid: 'e-v1' }, { id: 'vid-2', title: 'Elsewhere', server: 'bbbbbbbb', eid: 'e-v2' }, { id: 'bad id!', title: 'Not a video', server: 'aaaaaaaa', eid: 'e-v3' }] },
    LOG: [{ ts: 1000, body: { id: 'n1' } }, { ts: 2000, body: { hash: 'h1' } }, { ts: 9000, body: { id: 'vid-1' } }, { ts: 500, body: { id: 'vid-2' } }],
    BLOBS: { has: () => true },   // Home asks whether a file's bytes are here (a file whose bytes are not is listed as that); these tests are about videos, and treat every file as held
    shows: () => true, shownName: (n) => n, serverName: (sv) => (sv === 'aaaaaaaa' ? 'this device' : 'Nina'),
    U: {}, NAVOPEN: true, PICK: null, ENGINE: { mirror: false }, window: { scrollTo: () => calls.push('scrollTo') },
    render: () => calls.push(`render ${cx.U.sel}`), videoSheet: (id) => calls.push(`videoSheet ${id}`), TB: () => null, DOC: () => null,
    srow: (icon, label) => `[${label}]`, delRow: (eid, name, run, word) => `[${word || 'Delete'}]`, bottomSheet: (title, body) => sheets.push({ title, body }), esc: (x) => x, closeM: () => {}, moveSheet: () => {}, compareWith: () => {}, changeLog: () => {}, trash: () => {},
    ...over,
  };
  vm.createContext(cx);
  vm.runInContext(`${code}\nhomeShown = () => homeItems();`, cx);
  cx.calls = calls; cx.sheets = sheets; return cx;
};

test('1. a video is on Home: its title, where it is kept, its poster, and a time, newest first among the rest', () => {
  const w = world(), items = vm.runInContext('homeItems()', w);
  const v = items.find((x) => x.key === 'vid-1');
  assert.deepEqual([v.k, v.name, v.extra, v.poster, v.eid], ['video', 'Holiday', 'on this device', POSTER, 'e-v1']);
  assert.equal(items.find((x) => x.key === 'vid-2').extra, 'on Nina', 'one kept on another device says which');
  assert.equal(items.find((x) => x.key === 'vid-2').poster, '', 'no poster, no picture');
  assert.equal(items[0].key, 'vid-1', 'the video touched last is first');
  assert.ok(items.some((x) => x.k === 'note') && items.some((x) => x.k === 'file'), 'the rest is still there');
});

test('2. only real videos are listed, and a video uploaded as a plain file is the file it always was, not shown twice', () => {
  const w = world(), items = vm.runInContext('homeItems()', w);
  assert.ok(!items.some((x) => x.key === 'bad id!'), 'an entry that is not a video is not listed');
  const asFile = world({ D: { docs: [], tb: [], files: [{ hash: 'h9', name: 'clip.mp4', type: 'video/mp4', eid: 'e', ws: 'w' }], media: [] } });
  const only = vm.runInContext('homeItems()', asFile);
  assert.deepEqual(Array.from(only, (x) => [x.k, x.key]), [['file', 'h9']]);   // built on this side: arrays made inside the sandbox are a different kind of array to a strict comparison
});

test('3. turning Videos off in the menu takes them off Home, and nothing else', () => {
  const w = world({ shows: (k) => k !== 'videos' }), items = vm.runInContext('homeItems()', w);
  assert.ok(!items.some((x) => x.k === 'video')); assert.ok(items.some((x) => x.k === 'note'));
});

test('4. Videos is a kind Home knows, so it has a filter chip and an icon', () => {
  const w = world(), kinds = vm.runInContext('KINDS', w);
  assert.deepEqual([...kinds.find((k) => k[0] === 'video')], ['video', 'Videos', 'videos', 'film-slate']);
});

test('5. opening a video from Home goes to the Videos screen and opens that video', () => {
  const w = world(), items = vm.runInContext('homeItems()', w), i = items.findIndex((x) => x.key === 'vid-1');
  vm.runInContext(`openItem(${i})`, w);
  assert.deepEqual(w.calls, ['render videos', 'scrollTo', 'videoSheet vid-1']); assert.equal(w.U.sel, 'videos');
});

test('6. a video\'s menu opens it, moves it and deletes it, and does not offer a change log or a comparison it does not have', () => {
  const w = world(), items = vm.runInContext('homeItems()', w);
  vm.runInContext(`itemSheet(${items.findIndex((x) => x.key === 'vid-1')})`, w);
  const body = w.sheets[0].body;
  for (const wanted of ['[Open]', '[Move to a folder]', '[Delete]']) assert.ok(body.includes(wanted), wanted);
  for (const not of ['[Change log]', '[Compare with…]', '[Rename]']) assert.ok(!body.includes(not), `${not} is not for a video`);
  const note = items.findIndex((x) => x.k === 'note'); vm.runInContext(`itemSheet(${note})`, w);
  assert.ok(w.sheets[1].body.includes('[Change log]') && w.sheets[1].body.includes('[Rename]'), 'a note keeps its menu');
});
