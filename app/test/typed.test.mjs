// typed.js: words typed in a note, a list or a new record are written at each pause and when the page is left, with no need to close anything.
// One save per pause, holding only what changed. The page wiring (index.html) and the hosts (desktop, Android) are held to it at the end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const cx = vm.createContext({ setTimeout, clearTimeout, Promise, JSON });
vm.runInContext(read('app/typed.js') + '\n;globalThis.T = { keepWriter, typedWatch, typedUnkept, typedScratch, TYPED_MS };', cx);
const { keepWriter, typedWatch, typedUnkept, typedScratch, TYPED_MS } = cx.T;

function log() {
  const L = []; let n = 0, c = 0;
  return { L, append: async (op, body) => { L.push({ op, body: JSON.parse(JSON.stringify(body)) }); return { id: 'e' + ++n }; }, uid: (p) => p + ++c, html: (x) => '<' + x + '>', ops: () => L.map((e) => e.op) };
}
const note = (o = {}) => ({ ws: 'w', list: false, title: '', text: '', rows: [], color: 'none', pinned: false, labels: [], vanishMs: 0, asDoc: false, ...o });

test('a new note is made at the first pause with words, then only what changed is written', async () => {
  const g = log(), W = keepWriter(g);
  assert.equal(await W.save(note(), false), null, 'nothing typed: nothing written');
  assert.equal(g.L.length, 0);
  const id = await W.save(note({ text: 'Unfin' }), false);
  assert.ok(id);
  assert.deepEqual(g.ops(), ['doc+', 'blk+'], 'the note and its words, at the first pause');
  assert.equal(g.L[0].body.title, 'Unfin');
  await W.save(note({ text: 'Unfinished words' }), false);
  assert.deepEqual(g.ops().slice(2), ['blk='], 'one entry for the next pause');
  assert.equal(g.L[2].body.x, 'Unfinished words');
  await W.save(note({ text: 'Unfinished words' }), false);
  assert.equal(g.L.length, 3, 'a pause with nothing new writes nothing');
  assert.equal(await W.save(note({ text: 'Unfinished words' }), true), id, 'closing keeps the same note, not a second one');
  assert.deepEqual(g.ops().slice(3), ['doc='], 'closing brings the title up to the first words');
  assert.equal(g.L[3].body.title, 'Unfinished words');
});

test('a title typed is used, and its change is one entry', async () => {
  const g = log(), W = keepWriter(g);
  await W.save(note({ title: 'Shop', text: 'milk' }), false);
  await W.save(note({ title: 'Shopping', text: 'milk' }), false);
  assert.deepEqual(g.ops(), ['doc+', 'blk+', 'doc=']);
  await W.save(note({ title: 'Shopping', text: 'milk' }), true);
  assert.equal(g.L.length, 3, 'closing writes nothing more');
});

test('a list: rows added, changed, ticked and removed after the first pause', async () => {
  const g = log(), W = keepWriter(g), a = {}, b = {}, c = {};
  await W.save(note({ list: true, rows: [{ key: a, x: 'eggs', done: false }, { key: b, x: '', done: false }] }), false);
  assert.deepEqual(g.ops(), ['doc+', 'blk+'], 'an empty row is not written');
  await W.save(note({ list: true, rows: [{ key: a, x: 'eggs', done: true }, { key: c, x: 'tea', done: false }, { key: b, x: 'jam', done: false }] }), false);
  assert.deepEqual(g.ops().slice(2), ['blk=', 'blk+', 'blk+']);
  assert.equal(g.L[3].body.after, g.L[1].body.id, 'a row put in after the first goes after it');
  assert.equal(g.L[4].body.after, g.L[3].body.id);
  await W.save(note({ list: true, rows: [{ key: a, x: 'eggs', done: true }, { key: b, x: 'jam', done: false }] }), true);
  assert.deepEqual(g.ops().slice(5), ['retract'], 'a row taken away is retracted');
  assert.equal(g.L[5].body.of, 'e4', 'the row for tea');
});

test('a list with only a title is still a list; making a document after a pause changes its kind', async () => {
  const g = log(), W = keepWriter(g);
  await W.save(note({ list: true, title: 'Plan', rows: [{ key: {}, x: '', done: false }] }), false);
  assert.deepEqual(g.ops(), ['doc+', 'blk+']);
  assert.equal(g.L[1].body.t, 'todo');
  const h = log(), V = keepWriter(h);
  await V.save(note({ text: 'draft' }), false);
  await V.save(note({ text: 'draft', asDoc: true }), true);
  assert.deepEqual(h.ops(), ['doc+', 'blk+', 'doc=']);
  assert.equal(h.L[2].body.kind, 'doc');
});

test('colour, pin and labels chosen after the first pause are written', async () => {
  const g = log(), W = keepWriter(g);
  await W.save(note({ text: 'x', color: 'red' }), false);
  assert.deepEqual(g.ops(), ['doc+', 'doc=', 'blk+']);
  await W.save(note({ text: 'x', color: 'red', pinned: true }), false);
  assert.deepEqual(g.ops().slice(3), ['doc=']);
  assert.equal(g.L[3].body.pinned, true);
});

test('saves follow one another: two at once never make two notes', async () => {
  const g = log(), W = keepWriter(g);
  await Promise.all([W.save(note({ text: 'a' }), false), W.save(note({ text: 'ab' }), true)]);
  assert.deepEqual(g.ops().filter((o) => o === 'doc+'), ['doc+']);
});

/* the page side, on Node's own EventTarget */
function page() {
  const doc = new EventTarget(), win = new EventTarget(); doc.hidden = false;
  const saves = []; const timers = [];
  const W = typedWatch({ doc, win, typed: (x) => !!x.field, save: (el, leaving) => { saves.push([el && el.name, leaving]); }, later: (f, ms) => { timers.push({ f, ms }); return timers.length; }, stop: (t) => { if (t) timers[t - 1].f = null; } });
  const field = (name, value = '') => { const x = new EventTarget(); Object.assign(x, { field: true, name, value, defaultValue: value }); return x; };
  return { doc, win, saves, timers, W, field };
}
const fire = (p, ev, at) => { const e = new Event(ev); Object.defineProperty(e, 'target', { value: at }); p.doc.dispatchEvent(e); return e; };
const flush = () => new Promise((r) => setTimeout(r, 0));

test('a pause after the last key saves once; more keys move the pause on', async () => {
  const p = page(), x = p.field('note');
  fire(p, 'input', x); fire(p, 'input', x); fire(p, 'input', x);
  const live = p.timers.filter((t) => t.f);
  assert.equal(live.length, 1, 'one save waiting, not one per key');
  assert.equal(live[0].ms, TYPED_MS);
  live[0].f(); await flush();
  assert.deepEqual(p.saves, [['note', false]]);
  fire(p, 'input', { name: 'other' }); assert.equal(p.timers.filter((t) => t.f).length, 0, 'a field that is not kept this way is let be');
});

test('the page hidden, hiding or closing saves at once', async () => {
  for (const how of ['hidden', 'pagehide', 'beforeunload']) {
    const p = page(), x = p.field('n');
    fire(p, 'input', x);
    if (how === 'hidden') { p.doc.hidden = true; p.doc.dispatchEvent(new Event('visibilitychange')); } else p.win.dispatchEvent(new Event(how));
    await flush();
    assert.deepEqual(p.saves, [['n', true]], how);
    assert.equal(p.timers.filter((t) => t.f).length, 0, how + ': the waiting save is the same one');
  }
  const p = page(); p.doc.hidden = false; p.doc.dispatchEvent(new Event('visibilitychange')); await flush();
  assert.equal(p.saves.length, 0, 'coming back saves nothing');
});

test('a change already written is not written again when the field is left', () => {
  const p = page(), x = p.field('n', 'old');
  let reached = 0; p.doc.addEventListener('change', () => { reached++; });
  fire(p, 'input', x); x.value = 'old new';
  assert.ok(typedUnkept(x));
  fire(p, 'change', x);
  assert.equal(reached, 1, 'the first change goes on to the page');
  assert.ok(!typedUnkept(x));
  fire(p, 'change', x);
  assert.equal(reached, 1, 'the same words again stop here');
  x.value = 'old new more'; fire(p, 'change', x);
  assert.equal(reached, 2, 'new words go on');
});

test('the page, the desktop app and the Android app use it', () => {
  const page = read('app/index.html'), main = read('desktop/main.cjs'), droid = read('android/src/app/foldbase/MainActivity.java');
  assert.ok(page.includes('<script src="./typed.js"></script>'));
  assert.ok(page.includes("const W=keepWriter({append:appendQ,uid,html:nlHtml,id:uid('d')});") && page.includes('window.KEEP_NEW=save;'), 'a new note is written as it is typed');
  assert.ok(!page.includes("window.KEEP_CLOSE=async()=>{const title=document.getElementById('kti')"), 'not only when it is closed');
  assert.ok(page.includes('const TYPING=typedWatch({doc:document,win:window,typed:typedField,save:saveTyped});'));
  assert.ok(page.includes("(!!x.closest('.ned[data-doc]')&&!x.classList.contains('ned-labels'))||!!x.closest('[data-pin]')"), 'an open note and a new record');
  assert.ok(page.includes('if(leaving&&window.ENGINE&&ENGINE.settle)await ENGINE.settle()'), 'leaving writes now');
  assert.ok(page.includes("if(h.has('add')||h.has('join')||h.has('pjoin')||h.has('p')||h.has('file'))reloadKept();"), 'a join link waits for the words to be written');
  assert.ok(!/hashchange[^\n]*location\.reload\(\)/.test(page), 'no reload on a link without it');   // regex-ok: code
  assert.ok(main.includes("win.on('close', (e) => { if (saved) return; e.preventDefault();") && main.includes("EODB_SAVE_TYPED"), 'the desktop app writes before its window goes');
  assert.ok(main.includes('await savedTyped(); app.relaunch(); app.exit(0);') && main.includes("savedTyped().then(() => { app.relaunch(); app.exit(0); })"), 'and before a restart that skips closing');
  assert.ok(droid.includes('web.evaluateJavascript(SAVE_TYPED, null);'), 'the Android app writes when it is put away');
});

test('a new note emptied before it is closed is taken back whole: nothing is left, not an empty "Note"', async () => {
  const g = log(), W = keepWriter(g);
  await W.save(note({ text: 'throwaway' }), false);
  assert.deepEqual(g.ops(), ['doc+', 'blk+']);
  assert.equal(await W.save(note(), false), W.id, 'a pause with it empty keeps it for now: the person may still be typing');
  assert.equal(await W.save(note(), true), null, 'closing it empty keeps nothing');
  const back = g.L.filter((e) => e.op === 'retract').map((e) => e.body.of);
  assert.deepEqual(back.sort(), g.L.map((e, i) => (e.op === 'retract' ? null : 'e' + (i + 1))).filter((x) => x && g.L[+x.slice(1) - 1].op !== 'retract').sort(), 'every entry the note wrote, its words too, is withdrawn');
  assert.equal(W.id, null);
  await W.save(note({ text: 'again' }), false);
  assert.ok(W.id, 'typing again makes a new note');
});

test('an emptied list withdraws its rows once each, never a withdrawal', async () => {
  const g = log(), W = keepWriter(g);
  await W.save(note({ list: true, rows: [{ key: 'a', x: 'milk' }, { key: 'b', x: 'eggs' }] }), false);
  await W.save(note({ list: true, rows: [{ key: 'a', x: 'milk' }] }), false);
  const firstBack = g.L.findIndex((e) => e.op === 'retract');
  await W.save(note({ list: true, rows: [{ key: 'a', x: '' }] }), true);
  const ofs = g.L.filter((e) => e.op === 'retract').map((e) => e.body.of);
  assert.equal(new Set(ofs).size, ofs.length, 'nothing withdrawn twice');
  assert.ok(!ofs.includes('e' + (firstBack + 1)), 'the earlier withdrawal is not itself withdrawn (that would bring the row back)');
  assert.equal(W.id, null);
});

test('"Make this a document" on a note already made at a pause opens the document only after the sheet\'s own Back has landed', () => {
  const page = read('app/index.html'), close = page.slice(page.indexOf('window.KEEP_CLOSE=async()=>{if(window.KEEP_NEW===save)'));
  const line = close.slice(0, close.indexOf('\n'));
  assert.ok(line.indexOf('await backSettled()') > 0 && line.indexOf('await backSettled()') < line.indexOf('openFull(id)'), line.slice(0, 300));
  assert.ok(page.includes('const backSettled=()=>SHEETBACK?'), 'it waits only while a Back the app started is under way');
});

test('every key overwrites the sealed slot; fast keys write only the newest; the pause empties it unless more was typed', async () => {
  const slot = [], gate = []; let open = true;
  const put = (v) => { slot.push(v); return open ? Promise.resolve() : new Promise((r) => gate.push(r)); };
  const S = typedScratch({ put, describe: (el) => (el.field ? { x: el.value } : null) });
  await S.key({ field: true, value: 'a' });
  assert.deepEqual(slot, [{ x: 'a' }], 'the first key is written at once');
  open = false; S.key({ field: true, value: 'ab' }); S.key({ field: true, value: 'abc' }); S.key({ field: true, value: 'abcd' });
  assert.equal(slot.length, 2, 'one write at a time');
  open = true; gate.shift()(); await new Promise((r) => setTimeout(r, 0)); await S.key({ field: false });
  assert.deepEqual(slot.slice(1), [{ x: 'ab' }, { x: 'abcd' }], 'the keys typed while it was writing are one write, the newest');
  const g = S.gen; await S.key({ field: true, value: 'abcde' }); await S.saved(g);
  assert.notEqual(slot[slot.length - 1], null, 'a key after the save began: the slot is kept');
  await S.saved(S.gen);
  assert.equal(slot[slot.length - 1], null, 'saved with nothing newer: emptied');
});

test('the page writes the slot at every key, empties it after the pause is on disk, and gives leftover words back as a new version', () => {
  const page = read('app/index.html'), engine = read('app/engine.mjs');
  assert.ok(page.includes("document.addEventListener('input',e=>{if(typedField(e.target))SCRATCH.key(e.target);},true);"), 'every key');
  assert.ok(page.includes('await SCRATCH.saved(g);'), 'emptied after the save');
  assert.ok(page.includes("else if(typeof typingBack==='function')typingOwner().then(m=>{TYPING_MINE=m;return m&&typingBack();})"), 'looked at on opening, by the one tab that keeps the slot');
  assert.ok(!page.includes('typingBack().catch(()=>{})'), 'a failure to write them back is said, not swallowed');
  assert.ok(engine.includes("async typingKeep(v) { await store.putSecret('typing',"), 'sealed, on this device, not the log');
});
