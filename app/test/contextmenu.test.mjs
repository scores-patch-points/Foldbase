// contextmenu.js: right-click, the menu key and a long press open the same menu that a row's More button opens. The deciding pieces (the hold, what is skipped, what is found, where a menu goes, what each kind
// opens) are run without a page; the listeners are run against a stand-in document that hands them events; the marks on each kind of row are read from the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { page as wholePage } from './page.mjs';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));   // the script runs in its own context, whose objects are not this one's

/** a few elements that answer what the script asks of them */
const el = (attrs = {}, parent = null, extra = {}) => ({ attrs, parent, tagName: 'DIV', getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }, hasAttribute(k) { return k in this.attrs; }, closest(sel) { for (let n = this; n; n = n.parent) if (sel === '[data-menu]' && 'data-menu' in n.attrs) return n; return null; }, ...extra });
const classes = () => { const s = new Set(); return { add: (...c) => c.forEach((x) => s.add(x)), remove: (...c) => c.forEach((x) => s.delete(x)), contains: (c) => s.has(c), list: () => [...s].sort() }; };

function load(extra = {}) {
  const handlers = {}, timers = [], modal = { classList: classes() }, sheet = { style: {}, offsetHeight: 200 }, calls = [], page = { value: 0 };
  const document = { activeElement: null, querySelectorAll: () => extra.rows || [], addEventListener: (t, f, o) => { (handlers[t] ||= []).push({ f, o }); }, removeEventListener: (t, f) => { handlers[t] = (handlers[t] || []).filter((h) => h.f !== f); }, getElementById: (id) => (id === 'modal' ? modal : id === 'sheet' ? sheet : null) };
  const ctx = vm.createContext({
    document, innerWidth: 1000, innerHeight: 700, Math, Number, String, Date, Object, JSON, console, navigator: { vibrate: (n) => calls.push(['vibrate', n]) },
    getSelection: () => extra.selection || null,
    setTimeout: (f, ms) => { timers.push({ f, ms, live: true }); return timers.length - 1; }, clearTimeout: (h) => { if (timers[h]) timers[h].live = false; },
    D: { docs: [{ id: 'd1', title: 'Plan', kind: 'doc', eid: 'e1', ws: 'w1' }, { id: 'n1', title: '', kind: 'note', eid: 'e2', ws: 'w1' }, { id: 's1', title: 'Q4', kind: 'sheet', eid: 'e3', ws: 'w1' }], tb: [{ id: 't1', name: 'People', eid: 'e4', ws: 'w1' }], files: [{ hash: 'h1', name: '<1> a.txt', eid: 'e5', ws: 'w1' }] },
    shownName: (n) => String(n).replace(/^<\d+>\s*/, ''), videos: () => [{ id: 'v1', title: 'Clip', eid: 'e6' }], audioItems: () => [{ hash: 'a1', title: 'Rec', eid: 'e7', doc: 'd9' }],
    itemMenu: (x, sec) => calls.push(['item', plain(x), sec]), deskMore: (e) => calls.push(['desk', e.attrs['data-ref']]), folderMenu: (k) => calls.push(['folder', k]), videoSheet: (k) => calls.push(['video', k]), dataMenu: (a, b) => calls.push(['data', a, b]), closeM: () => { modal.classList.remove('on', 'ctx'); calls.push(['close']); },
  });
  vm.runInContext(read('contextmenu.js') + '\n;globalThis.api = { makeHold, ctxSkip, ctxFind, ctxOpen, ctxPlace, ctxReset, ctxItem, CTX_KINDS, CTX_HOLD_MS, CTX_HOLD_PX, CTX_SEC, ctxStep };', ctx);
  const fire = (type, e) => { let stopped = false, prevented = false; const ev = { ...e, preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } }; for (const h of handlers[type] || []) h.f(ev); return { prevented, stopped }; };
  return { api: ctx.api, handlers, timers, modal, sheet, calls, fire, ctx };
}

test('a hold fires after its time if the finger stays, and is cancelled by drifting far, lifting, or a second press; a small drift is still a hold', () => {
  const T = []; const { api } = load(); const H = api.makeHold({ ms: 500, px: 10, set: (f, ms) => { T.push({ f, ms, live: true }); return T.length - 1; }, clear: (h) => { T[h].live = false; } }), got = [];
  H.start(1, 100, 100, (a) => got.push(plain(a))); assert.equal(T[0].ms, 500); assert.equal(H.holding, true);
  H.move(1, 106, 104); H.move(2, 900, 900); assert.equal(T[0].live, true, 'a small drift, and another pointer moving, change nothing');
  T[0].f(); assert.deepEqual(got, [{ id: 1, x: 100, y: 100 }]); assert.equal(H.holding, false);
  H.start(1, 0, 0, () => got.push('moved')); H.move(1, 30, 0); assert.equal(T[1].live, false, 'drifting more than the limit cancels'); assert.equal(H.holding, false);
  H.start(1, 0, 0, () => got.push('lifted')); H.cancel(); assert.equal(T[2].live, false);
  H.start(1, 0, 0, () => got.push('first')); H.start(2, 5, 5, () => got.push('second')); assert.equal(T[3].live, false, 'a second press replaces the first'); T[4].f(); assert.deepEqual(got.slice(1), ['second']);
});

test('what has a meaning of its own for the context key is left to it: text fields, editable text, and a selection under the press', () => {
  const { api } = load();
  assert.equal(api.ctxSkip(null), true);
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) assert.equal(api.ctxSkip({ tagName }), true, tagName);
  assert.equal(api.ctxSkip({ tagName: 'DIV', isContentEditable: true }), true); assert.equal(api.ctxSkip({ tagName: 'DIV' }), false);
  const node = { tagName: 'P' }, sel = (collapsed, has) => ({ isCollapsed: collapsed, toString: () => 'some text', containsNode: () => has });
  assert.equal(api.ctxSkip(node, sel(false, true)), true, 'the press is on selected text: Copy stays reachable');
  assert.equal(api.ctxSkip(node, sel(false, false)), false, 'a selection elsewhere does not matter'); assert.equal(api.ctxSkip(node, sel(true, true)), false, 'nor does a caret');
});

test('the nearest thing with a menu is found, and a place with none finds nothing', () => {
  const { api } = load(), row = el({ 'data-menu': 'item' }), cell = el({}, row), other = el({});
  assert.equal(api.ctxFind(cell), row); assert.equal(api.ctxFind(other), null); assert.equal(api.ctxFind(null), null);
});

test('a menu opened by a mouse is placed at the pointer and kept inside the window; a touch keeps the bottom sheet; any other sheet is left as it shows', () => {
  const t = load(); t.modal.classList.add('on', 'bottom');
  t.api.CTX_KINDS.list = () => 'menu'; t.api.CTX_KINDS.plain = () => true; t.api.CTX_KINDS.none = () => false;
  const row = (k) => el({ 'data-menu': k, 'data-key': 'x' });
  assert.equal(t.api.ctxOpen(row('list'), { x: 990, y: 690, pointer: true }), true);
  assert.deepEqual(t.modal.classList.list(), ['ctx', 'on'], 'the bottom sheet became a small menu'); assert.equal(t.sheet.style.left, '692px', 'kept inside: 1000 - 300 - 8'); assert.equal(t.sheet.style.top, '492px', '700 - 200 - 8');
  t.api.ctxReset(); assert.deepEqual(t.modal.classList.list(), ['on']); assert.equal(t.sheet.style.left, '');
  t.modal.classList.add('bottom'); t.api.ctxOpen(row('list'), { x: 5, y: 5, pointer: false }); assert.deepEqual(t.modal.classList.list(), ['bottom', 'on'], 'a finger keeps the sheet it has');
  t.api.ctxOpen(row('plain'), { x: 5, y: 5, pointer: true }); assert.equal(t.modal.classList.contains('ctx'), false, 'a sheet that is not a list of actions is shown as it is');
  assert.equal(t.api.ctxOpen(row('none'), { pointer: true }), false, 'an opener that opens nothing leaves the native menu alone'); assert.equal(t.api.ctxOpen(row('unknown'), {}), false); assert.equal(t.api.ctxOpen(el({}), {}), false);
  t.api.ctxPlace(-50, -50); assert.equal(t.sheet.style.left, '8px'); assert.equal(t.sheet.style.top, '8px', 'and never off the top or left');
});

test('each kind opens the sheet its own More opens, with the section a Move needs', () => {
  const t = load(), open = (attrs) => { t.calls.length = 0; const r = t.api.ctxOpen(el({ 'data-menu': 'item', ...attrs }), { pointer: true }); return [r, plain(t.calls)]; };
  assert.deepEqual(open({ 'data-k': 'doc', 'data-key': 'd1' }), [true, [['item', { k: 'doc', key: 'd1', name: 'Plan', eid: 'e1', ws: 'w1' }, 'docs']]], 'a document moves within Documents');
  assert.equal(open({ 'data-k': 'note', 'data-key': 'n1' })[1][0][1].name, 'Untitled'); assert.equal(open({ 'data-k': 'note', 'data-key': 'n1' })[1][0][2], 'notes');
  assert.equal(open({ 'data-k': 'sheet', 'data-key': 's1' })[1][0][1].k, 'sheet'); assert.equal(open({ 'data-k': 'sheet', 'data-key': 's1' })[1][0][2], 'sheets');
  assert.deepEqual(open({ 'data-k': 'file', 'data-key': 'h1', 'data-sec': 'files' })[1][0].slice(1), [{ k: 'file', key: 'h1', name: 'a.txt', eid: 'e5', ws: 'w1' }, 'files']); assert.equal(open({ 'data-k': 'file', 'data-key': 'h1' })[1][0][2], 'files', 'no section given: where its kind sits');
  assert.equal(open({ 'data-k': 'file', 'data-key': 'h1', 'data-sec': 'home' })[1][0][2], 'home', 'on Home it moves within Home'); assert.equal(open({ 'data-k': 'doc', 'data-key': 'd1', 'data-sec': '' })[1][0][2], '', 'an empty section: nothing to move to');
  assert.equal(open({ 'data-k': 'table', 'data-key': 't1', 'data-sec': 'home' })[1][0][1].name, 'People'); assert.equal(open({ 'data-k': 'video', 'data-key': 'v1' })[1][0][1].k, 'video'); assert.equal(open({ 'data-k': 'audio', 'data-key': 'a1' })[1][0][1].doc, 'd9');
  assert.deepEqual(open({ 'data-k': 'doc', 'data-key': 'gone' }), [false, []], 'a thing that is no longer there opens nothing');
  const other = (menu, key, extra = {}) => { t.calls.length = 0; const r = t.api.ctxOpen(el({ 'data-menu': menu, 'data-key': key, ...extra }), { pointer: true }); return [r, plain(t.calls)]; };
  assert.deepEqual(other('folder', 'g1'), [true, [['folder', 'g1']]]); assert.deepEqual(other('video', 'v1'), [true, [['video', 'v1']]]);
  assert.deepEqual(other('data', 'tb:t1'), [true, [['data', 'tb', 't1']]]); assert.deepEqual(other('data', 'ws:w9'), [true, [['data', 'ws', 'w9']]]); assert.deepEqual(other('desk', 'x', { 'data-ref': 'home:d1' }), [true, [['desk', 'home:d1']]]);
});

test('right-click opens the menu and keeps the browser\'s own out; a text field, a selection and a place with no menu keep the browser\'s own', () => {
  const t = load(); const row = el({ 'data-menu': 'item', 'data-k': 'doc', 'data-key': 'd1' });
  let r = t.fire('contextmenu', { target: el({}, row), clientX: 40, clientY: 50, pointerType: 'mouse' });
  assert.equal(r.prevented, true); assert.equal(t.calls[0][0], 'item'); assert.equal(t.modal.classList.contains('ctx'), false, 'the item menu was bottom-sheet state until placed; this stand-in modal was never opened, so it stays as it was');
  t.calls.length = 0; r = t.fire('contextmenu', { target: Object.assign(el({}, row), { tagName: 'INPUT' }), clientX: 1, clientY: 1 }); assert.equal(r.prevented, false); assert.deepEqual(t.calls, [], 'a text field inside a row');
  r = t.fire('contextmenu', { target: el({}), clientX: 1, clientY: 1 }); assert.equal(r.prevented, false, 'nothing with a menu there');
  const s = load({ selection: { isCollapsed: false, toString: () => 'text', containsNode: () => true } }); r = s.fire('contextmenu', { target: el({}, row), clientX: 1, clientY: 1 }); assert.equal(r.prevented, false); assert.deepEqual(s.calls, [], 'a selection');
  const gone = el({ 'data-menu': 'item', 'data-k': 'doc', 'data-key': 'missing' }); r = t.fire('contextmenu', { target: gone, clientX: 1, clientY: 1 }); assert.equal(r.prevented, false, 'a thing that is gone leaves the native menu');
});

test('a finger held still opens the menu once, a click on lifting and the browser\'s own long-press menu are put aside, and a mouse, a drag, a lift, or an element that asks to be left alone start nothing', () => {
  const t = load(); const row = el({ 'data-menu': 'item', 'data-k': 'doc', 'data-key': 'd1' }), touch = (target, id = 1) => ({ target, pointerType: 'touch', isPrimary: true, pointerId: id, clientX: 30, clientY: 40 });
  t.fire('pointerdown', { ...touch(row), pointerType: 'mouse' }); assert.equal(t.timers.length, 0, 'a mouse press is not a hold');
  t.fire('pointerdown', touch(el({ 'data-menu': 'item', 'data-hold': 'no' }))); assert.equal(t.timers.length, 0, 'an element that does its own holding (the Home desk drags) is left alone');
  t.fire('pointerdown', touch(row)); assert.equal(t.timers[0].ms, t.api.CTX_HOLD_MS);
  t.fire('pointermove', { pointerId: 1, clientX: 80, clientY: 40 }); assert.equal(t.timers[0].live, false, 'a drag is not a hold');
  t.fire('pointerdown', touch(row)); t.fire('pointerup', {}); assert.equal(t.timers[1].live, false, 'lifting before the time is a tap');
  t.fire('pointerdown', touch(row)); t.timers[2].f();
  assert.equal(t.calls[0][0], 'item'); assert.equal(t.calls.some((c) => c[0] === 'vibrate'), true, 'a small buzz where the device has one'); assert.equal(t.modal.classList.contains('ctx'), false, 'a finger gets the bottom sheet');
  const swallow = t.handlers.click && t.handlers.click[0]; assert.ok(swallow && swallow.o === true, 'the click that follows lifting is stopped in the capture phase');
  let stopped = false, prevented = false; swallow.f({ stopPropagation() { stopped = true; }, preventDefault() { prevented = true; } }); assert.ok(stopped && prevented);
  t.timers.at(-1).f(); assert.equal((t.handlers.click || []).length, 0, 'and it stops being stopped after a moment');
  t.calls.length = 0; const r = t.fire('contextmenu', { target: row, clientX: 1, clientY: 1, pointerType: 'touch' }); assert.equal(r.prevented, true, 'an Android browser\'s own long-press event, right after'); assert.deepEqual(t.calls, [], 'does not open it a second time');
});

test('the page loads the script, shows a menu as a small menu only while it is one and puts the sheet back on close, and every kind of thing carries its menu', () => {
  const page = wholePage(), drive = read('drive.js'), edit = read('editing.js'), vm_ = read('viewmode.js');
  assert.match(page, /<script src="\.\/contextmenu\.js"><\/script>/);
  assert.ok(page.includes("classList.remove('on','ful','bottom','ctx','center');if(typeof ctxReset==='function')ctxReset();"), 'closing a sheet puts it back to a sheet');
  assert.ok(page.includes('.modal.ctx.on{') && page.includes('.modal.ctx .sheet{position:fixed'), 'the small menu is the same sheet, placed');
  assert.ok(page.includes('function itemMenu(x,sec)') && page.includes('function itemSheet(i){const x=homeShown()[i];if(x)itemMenu(x,\'home\');}') && page.includes('function openItemObj(x)'), 'one item menu, which the Home icon\'s More is now a case of');
  const marks = [['a Files row', page, `data-menu="item" data-k="'+x.t+'" data-key="'+esc(x.t==='file'?x.hash:x.id)+'"`], ['a note card', page, 'data-menu="item" data-k="note" data-key="\'+d.id+\'" data-sec="notes"'], ['a document card', page, `data-menu="item" data-k="'+(isN?'note':'doc')+'"`],
    ['a spreadsheet row', edit, 'data-menu="item" data-k="sheet"'], ['a recording', page, 'data-menu="item" data-k="audio"'], ['a video card', page, 'data-menu="video" data-key="\'+m.id+\'"'], ['a Home icon', page, 'data-menu="desk" data-hold="no"'],
    ['a folder tile', drive, 'data-menu="folder"'], ['a database in the sidebar', page, 'data-menu="data" data-key="ws:'], ['a table in the sidebar', page, 'data-menu="data" data-key="tb:'], ['a table-view row', vm_, "' data-menu=\"' + esc(m.menu)"]];
  for (const [what, src, text] of marks) assert.ok(src.includes(text), `${what} has its menu`);
  assert.ok(vm_.includes('vmMenu(r.m)'), 'and so does each row of every table view');
});

test('an open sheet closes on Escape, an open menu is walked with the arrows and wraps, and neither does anything when nothing is open', () => {
  const { api } = load();
  assert.deepEqual([[3, -1, 1], [3, -1, -1], [3, 0, 1], [3, 2, 1], [3, 0, -1], [0, -1, 1]].map(([n, at, dir]) => api.ctxStep(n, at, dir)), [0, 2, 1, 0, 2, -1]);
  const focused = []; const rows = [0, 1, 2].map((i) => ({ focus: () => focused.push(i) })), t = load({ rows });
  t.modal.classList.add('on', 'ctx'); t.ctx.document.activeElement = rows[2];
  let r = t.fire('keydown', { key: 'ArrowDown' }); assert.deepEqual(focused, [0], 'down from the last goes to the first'); assert.equal(r.prevented, true);
  t.ctx.document.activeElement = null; t.fire('keydown', { key: 'ArrowUp' }); assert.deepEqual(focused, [0, 2], 'up from nothing goes to the last');
  t.modal.classList.remove('ctx'); focused.length = 0; r = t.fire('keydown', { key: 'ArrowDown' }); assert.deepEqual(focused, [], 'arrows are for a menu, not for a bottom sheet with a field in it'); assert.equal(r.prevented, false);
  r = t.fire('keydown', { key: 'Escape' }); assert.equal(r.prevented, true); assert.deepEqual(t.calls.filter((c) => c[0] === 'close').length, 1); assert.equal(t.modal.classList.contains('on'), false);
  t.calls.length = 0; r = t.fire('keydown', { key: 'Escape' }); assert.equal(r.prevented, false, 'nothing is open'); assert.deepEqual(t.calls, []);
});
