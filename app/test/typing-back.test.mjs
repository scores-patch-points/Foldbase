// typing-back: words kept in this device's slot at each key (index.html typingOf) and written back when the app opens again after a crash (typingBack).
// The page's own typingBack and typed.js are run here against a stand-in log: nothing typed is lost, nothing newer is written over, and the slot is emptied
// only once what was written is on this device's disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const here = new URL('..', import.meta.url).pathname;
const html = fs.readFileSync(here + 'index.html', 'utf8');
const region = html.slice(html.indexOf('async function typingBack('), html.indexOf('\nconst TYPING='));
const typed = fs.readFileSync(here + 'typed.js', 'utf8');

/** docs: the folded notes; log: entries already in the log ({ op, body, ts, writer }); slot: what the slot holds */
function world({ docs = [], log = [], slot, fail = false }) {
  let n = 0; const order = [];
  const w = {
    console, UNSAVED: false, U: { ws: 'w1' }, LOG: log.map((e, i) => ({ id: 'old' + i, ...e })), slot, settled: false, said: null, wrote: [],
    uid: (p) => `${p}_${++n}`, nlHtml: (x) => x, render() {}, fold: () => ({ docs }), DOC: (id) => docs.find((d) => d.id === id),
    toStored: (b) => ({ x: b.text }), saveDoc: async (me, blocks, put) => { for (const b of blocks) await put('blk=', { doc: me.id, id: b.id, x: b.text }); },
    snack: (t) => { w.said = t; },
    appendQ: async (op, body) => { if (fail) throw new Error('seal failed'); const e = { id: `e${++n}`, op, body, ts: 5000, writer: 'dev1.0' }; w.wrote.push(e); w.LOG.push(e); w.settled = false; order.push('append'); return e; },
    ENGINE: { writer: 'dev1.0', typingLeft: async () => w.slot, typingKeep: async (v) => { order.push(v == null ? (w.settled ? 'emptied after settle' : 'emptied before settle') : 'kept'); w.slot = v; }, settle: async () => { w.settled = true; } },
    order,
  };
  vm.createContext(w); vm.runInContext(`${typed}\n${region}\nthis.typingBack = typingBack;`, w);
  return w;
}
const ops = (w) => w.wrote.map((e) => [e.op, e.body.id === undefined ? e.body.doc : e.body.id, e.body.x ?? e.body.title ?? e.body.done]);

test('words whose paragraph is gone become a note of their own, not nothing', async () => {
  const w = world({ docs: [{ id: 'n1', title: 'Shop', blocks: [{ id: 'b2', t: 'p', x: 'other' }] }], slot: { at: 1000, doc: 'n1', b: 'b1', x: 'my unsaved paragraph' } });
  await w.typingBack();
  assert.ok(w.wrote.some((e) => e.op === 'doc+'), 'a new note is made');
  assert.ok(w.wrote.some((e) => e.op === 'blk+' && e.body.x === 'my unsaved paragraph'), 'with the words in it');
  assert.equal(w.said, 'Unsaved words kept as a new note'); assert.equal(w.slot, null);
});

test('words whose note is gone become a note of their own', async () => {
  const w = world({ docs: [], slot: { at: 1000, doc: 'n1', b: 'b1', x: 'my unsaved paragraph' } });
  await w.typingBack();
  assert.ok(w.wrote.some((e) => e.op === 'blk+' && e.body.x === 'my unsaved paragraph'));
});

test('older words are not written over what another device wrote there since: they become a note of their own', async () => {
  const w = world({ docs: [{ id: 'n1', title: 'Shop', blocks: [{ id: 'b1', t: 'p', x: 'NEWER from phone B' }] }], log: [{ op: 'blk=', body: { doc: 'n1', id: 'b1', x: 'NEWER from phone B' }, ts: 4000, writer: 'dev2.0' }],
    slot: { at: 1000, doc: 'n1', b: 'b1', x: 'older words' } });
  await w.typingBack();
  assert.ok(!w.wrote.some((e) => e.op === 'blk=' && e.body.id === 'b1'), 'the newer paragraph is left as it is');
  assert.ok(w.wrote.some((e) => e.op === 'blk+' && e.body.x === 'older words'));
});

test('this device\'s own pause that landed just before the crash is not "newer": the words go back in place', async () => {
  const w = world({ docs: [{ id: 'n1', title: 'Shop', blocks: [{ id: 'b1', t: 'p', x: 'saved' }] }], log: [{ op: 'blk=', body: { doc: 'n1', id: 'b1', x: 'saved' }, ts: 1500, writer: 'dev1.0' }],
    slot: { at: 1000, doc: 'n1', b: 'b1', x: 'saved plus more' } });
  await w.typingBack();
  assert.deepEqual(ops(w), [['blk=', 'b1', 'saved plus more']]); assert.equal(w.said, 'Unsaved words kept');
});

test('the slot is emptied only after what was written is on disk; if writing fails it stays for the next open', async () => {
  const w = world({ docs: [{ id: 'n1', title: 'Shop', blocks: [{ id: 'b1', t: 'p', x: 'saved' }] }], slot: { at: 1000, doc: 'n1', b: 'b1', x: 'saved plus' } });
  await w.typingBack();
  assert.deepEqual(w.order, ['append', 'emptied after settle']);
  const f = world({ docs: [{ id: 'n1', title: 'Shop', blocks: [{ id: 'b1', t: 'p', x: 'saved' }] }], slot: { at: 1000, doc: 'n1', b: 'b1', x: 'saved plus' }, fail: true });
  await assert.rejects(f.typingBack(), /seal failed/);
  assert.deepEqual(f.slot, { at: 1000, doc: 'n1', b: 'b1', x: 'saved plus' }, 'the words are still kept');
});

const fresh = (o) => ({ ws: 'w1', list: false, title: '', text: '', rows: [], color: 'none', pinned: false, labels: [], vanishMs: 0, asDoc: false, ...o });
test('a new note: made under the id it was given, so a crash after its first save makes no second copy', async () => {
  const a = world({ docs: [], slot: { at: 1000, fresh: fresh({ id: 'd_planned', text: 'Hello there' }) } });
  await a.typingBack();
  assert.ok(a.wrote.some((e) => e.op === 'doc+' && e.body.id === 'd_planned'), 'made with its own id');
  const b = world({ docs: [{ id: 'd_planned', title: 'Hello', blocks: [{ id: 'p1', t: 'p', x: 'Hello there' }] }], slot: { at: 1000, fresh: fresh({ id: 'd_planned', p: 'p1', text: 'Hello there' }) } });
  await b.typingBack();
  assert.deepEqual(b.wrote, [], 'already saved: nothing more is written'); assert.equal(b.slot, null);
});

test('a list: an edited row is changed in place, and a tick is kept', async () => {
  const w = world({ docs: [{ id: 'n1', title: 'L', blocks: [{ id: 'r1', t: 'todo', x: 'milk', done: false }, { id: 'r2', t: 'todo', x: 'eggs', done: false }] }],
    slot: { at: 1000, fresh: fresh({ id: 'n1', list: true, title: 'L', rows: [{ x: 'oat milk', done: false, b: 'r1' }, { x: 'eggs', done: true, b: 'r2' }, { x: 'bread', done: false, b: null }] }) } });
  await w.typingBack();
  assert.deepEqual(ops(w), [['blk=', 'r1', 'oat milk'], ['blk=', 'r2', true], ['blk+', w.wrote[2].body.id, 'bread']]);
});

test('a note made and then taken away is not made again under its own id', async () => {
  const w = world({ docs: [], log: [{ op: 'doc+', body: { id: 'd_planned', title: 'x' }, ts: 900, writer: 'dev1.0' }], slot: { at: 1000, fresh: fresh({ id: 'd_planned', text: 'words' }) } });
  await w.typingBack();
  const made = w.wrote.find((e) => e.op === 'doc+'); assert.ok(made && made.body.id !== 'd_planned');
});

test('a document\'s editor: its words go back through the editor\'s own save', async () => {
  const w = world({ docs: [{ id: 'g1', title: 'Doc', blocks: [] }], slot: { at: 1000, doc: 'g1', ed: [{ id: 'k1', text: 'typed in the editor' }] } });
  await w.typingBack();
  assert.deepEqual(ops(w), [['blk=', 'k1', 'typed in the editor']]);
});

test('keepWriter: a planned id is the note\'s id, and its rows say which block they are', () => {
  const c = { console }; vm.createContext(c); vm.runInContext(`${typed}\nthis.keepWriter = keepWriter;`, c);
  let n = 0; const W = c.keepWriter({ append: async (op, body) => ({ id: `e${++n}`, op, body }), uid: (p) => `${p}${++n}`, html: (x) => x, id: 'd_planned' });
  assert.equal(W.next, 'd_planned'); assert.equal(W.id, null);
  return W.save(fresh({ list: true, rows: [{ key: 'k', x: 'milk', done: false }] }), false).then((id) => { assert.equal(id, 'd_planned'); assert.ok(W.blockOf('k')); });
});
