// contextmenu.js: the actions of a thing, reached the way each kind of device reaches them. Right-click with a mouse, the menu key (or Shift+F10) on a focused row, and a long press with a finger all open the SAME
// menu that the row's "More" button opens, so there is one list of actions for each kind of thing and no second one to keep in step. Nothing can be done ONLY this way: every row that has a menu here still has its
// button, because a hold or a right-click is not found by looking and has no name for a screen reader.
//
// A thing opts in with two attributes: data-menu="<kind>" and data-key="<id>" (and whatever else that kind reads from the element). `CTX_KINDS[kind](key, el, at)` opens the sheet for it and says what it opened:
// 'menu' (a list of actions, which a mouse gets as a small menu at the pointer), true (any other sheet, shown as that sheet shows), or false (nothing: the native menu is left alone).
//
// The pieces that decide things are plain functions (the hold, what is skipped, what is found) and are tested without a page; the listeners at the bottom only connect them to events.
'use strict';

const CTX_HOLD_MS = 500;   // typed gap: a hand-set time for a hold, about what the platforms use for theirs
const CTX_HOLD_PX = 10;    // typed gap: a hand-set drift, how far a finger may wander and still be holding
const CTX_AFTER_MS = 1200; // typed gap: how long after a hold that opened a menu the same press's other events (the browser's own context menu, the click on lift) are put aside
const CTX_KINDS = {};      // kind -> (key, el, at) => false | true | 'menu'

/** a press that becomes a hold if it stays put long enough. `set` and `clear` are the timer, so a test can drive it. */
function makeHold({ ms = CTX_HOLD_MS, px = CTX_HOLD_PX, set = (f, t) => setTimeout(f, t), clear = (h) => clearTimeout(h) } = {}) {
  let at = null, timer = null;
  const api = {
    start(id, x, y, fire) { api.cancel(); at = { id, x, y }; timer = set(() => { timer = null; const a = at; at = null; fire(a); }, ms); },
    move(id, x, y) { if (at && at.id === id && Math.hypot(x - at.x, y - at.y) > px) api.cancel(); },
    cancel() { if (timer != null) clear(timer); timer = null; at = null; },
    get holding() { return timer != null; },
  };
  return api;
}

/** what has a meaning of its own for the context key and is left to it: text fields, editable text, and a selection that the press is on (so "Copy" stays reachable) */
function ctxSkip(el, selection) {
  if (!el) return true;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
  if (selection && !selection.isCollapsed && String(selection).length && typeof selection.containsNode === 'function' && selection.containsNode(el, true)) return true;
  return false;
}
/** the nearest thing with a menu at or above `el`, or null */
const ctxFind = (el) => (el && typeof el.closest === 'function' ? el.closest('[data-menu]') : null);

/** open the menu of `el`: true if one opened. `at` = { x, y, pointer }: pointer is true for a mouse or the keyboard, which gets a list as a small menu where it was asked for. */
function ctxOpen(el, at = {}) {
  const kind = el && el.getAttribute && el.getAttribute('data-menu'), fn = kind && CTX_KINDS[kind]; if (!fn) return false;
  const shown = fn(el.getAttribute('data-key') || '', el, at); if (!shown) return false;
  if (shown === 'menu' && at.pointer) ctxPlace(at.x, at.y);
  return true;
}
/** show the open sheet as a small menu at a point, kept inside the window */
function ctxPlace(x, y) {
  const m = document.getElementById('modal'), s = document.getElementById('sheet'); if (!m || !s || !m.classList.contains('on')) return;
  m.classList.remove('bottom'); m.classList.add('ctx');
  const w = Math.min(300, innerWidth * 0.92), h = Math.min(s.offsetHeight || 0, innerHeight * 0.7);
  s.style.left = Math.max(8, Math.min(Number.isFinite(x) ? x : 8, innerWidth - w - 8)) + 'px';
  s.style.top = Math.max(8, Math.min(Number.isFinite(y) ? y : 8, innerHeight - h - 8)) + 'px';
  const first = typeof s.querySelector === 'function' && s.querySelector('.srow'); if (first && first.focus) first.focus({ preventScroll: true });   // so Enter, the arrows and Escape work at once
}
/** the next action to focus in a list of `n`, going `dir` (1 down, -1 up) from the one at `at` (-1: none yet), wrapping round */
const ctxStep = (n, at, dir) => (n < 1 ? -1 : at < 0 ? (dir > 0 ? 0 : n - 1) : (at + dir + n) % n);
/** put the sheet back to how a sheet is shown: called when it closes */
function ctxReset() { const s = document.getElementById('sheet'); if (s) { s.style.left = ''; s.style.top = ''; } const m = document.getElementById('modal'); if (m) m.classList.remove('ctx'); }

/* ---- the listeners ---- */
let CTX_LAST = 0;
const CTX_HOLDER = makeHold();
function ctxSwallowClick() {
  const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
  document.addEventListener('click', stop, true); setTimeout(() => document.removeEventListener('click', stop, true), CTX_AFTER_MS);
}
if (typeof document !== 'undefined' && document.addEventListener) {
  // a mouse's right button, the menu key, Shift+F10, and a touch browser's own long-press event
  document.addEventListener('contextmenu', (e) => {
    const el = ctxFind(e.target); if (!el) return;
    if (Date.now() - CTX_LAST < CTX_AFTER_MS) { e.preventDefault(); return; }   // our own hold already opened it
    if (ctxSkip(e.target, typeof getSelection === 'function' ? getSelection() : null)) return;
    const touch = e.pointerType === 'touch' || e.pointerType === 'pen';
    if (ctxOpen(el, { x: e.clientX, y: e.clientY, pointer: !touch })) e.preventDefault();
  });
  // a finger held still: Safari fires no event of its own for this, so it is made here for every touch browser
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || e.isPrimary === false) return;
    const el = ctxFind(e.target); if (!el || el.getAttribute('data-hold') === 'no' || ctxSkip(e.target, null)) return;
    CTX_HOLDER.start(e.pointerId, e.clientX, e.clientY, () => {
      if (!ctxOpen(el, { x: e.clientX, y: e.clientY, pointer: false })) return;
      CTX_LAST = Date.now(); ctxSwallowClick(); try { if (navigator.vibrate) navigator.vibrate(10); } catch (err) { /* a device without it */ }
    });
  }, { passive: true });
  // an open sheet closes on Escape, and an open menu is walked with the arrows
  document.addEventListener('keydown', (e) => {
    const m = document.getElementById('modal'); if (!m || !m.classList.contains('on') || e.defaultPrevented) return;
    if (e.key === 'Escape') { if (typeof closeM === 'function') { closeM(); e.preventDefault(); } return; }
    if (!m.classList.contains('ctx') || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    const rows = [...document.querySelectorAll('#sheet .srow')], i = ctxStep(rows.length, rows.indexOf(document.activeElement), e.key === 'ArrowDown' ? 1 : -1);
    if (i >= 0) { rows[i].focus(); e.preventDefault(); }
  });
  document.addEventListener('pointermove', (e) => CTX_HOLDER.move(e.pointerId, e.clientX, e.clientY), { passive: true });
  for (const t of ['pointerup', 'pointercancel', 'scroll', 'touchmove']) document.addEventListener(t, () => CTX_HOLDER.cancel(), { passive: true, capture: true });
}

/* ---- what each kind opens: the same sheets the rows' own buttons open ---- */
const CTX_SEC = { file: 'files', note: 'notes', doc: 'docs', sheet: 'sheets', video: 'videos', audio: 'audio' };   // where each kind of thing sits in Drive, which folder a Move offers
/** a thing described the way the item menu wants it, from the page's own state: { k, key, name, eid, ws } */
function ctxItem(k, key) {
  if (k === 'note' || k === 'doc' || k === 'sheet') { const d = D.docs.find((x) => x.id === key); return d && { k: d.kind === 'note' ? 'note' : d.kind === 'sheet' ? 'sheet' : 'doc', key: d.id, name: d.title || 'Untitled', eid: d.eid, ws: d.ws }; }
  if (k === 'table') { const t = D.tb.find((x) => x.id === key); return t && { k: 'table', key: t.id, name: t.name, eid: t.eid, ws: t.ws }; }
  if (k === 'file') { const f = D.files.find((x) => x.hash === key); return f && { k: 'file', key: f.hash, name: shownName(f.name), eid: f.eid, ws: f.ws }; }
  if (k === 'video') { const m = videos().find((x) => x.id === key); return m && { k: 'video', key: m.id, name: m.title || 'Video', eid: m.eid }; }
  if (k === 'audio') { const a = audioItems().find((x) => x.hash === key); return a && { k: 'audio', key: a.hash, name: a.title || 'Recording', eid: a.eid, doc: a.doc }; }
  return null;
}
/** a note, document, spreadsheet, table, file, video or recording, wherever it is listed. data-k says which, data-sec where it sits for Move (absent: where its kind sits; empty: it cannot be moved from here; "home": on Home). */
CTX_KINDS.item = (key, el) => {
  const x = ctxItem(el.getAttribute('data-k'), key); if (!x || typeof itemMenu !== 'function') return false;
  itemMenu(x, el.hasAttribute('data-sec') ? el.getAttribute('data-sec') : CTX_SEC[x.k] || ''); return 'menu';
};
/** an icon or folder on the Home desk: its own More */
CTX_KINDS.desk = (key, el) => { if (typeof deskMore !== 'function') return false; deskMore(el); return 'menu'; };
/** a folder in any part of Drive */
CTX_KINDS.folder = (key) => { if (typeof folderMenu !== 'function') return false; folderMenu(key); return true; };
/** a video: its sheet, which is its menu */
CTX_KINDS.video = (key) => { if (typeof videoSheet !== 'function') return false; videoSheet(key); return true; };
/** a database or a table in the sidebar: key is "ws:<id>" or "tb:<id>" */
CTX_KINDS.data = (key) => { if (typeof dataMenu !== 'function') return false; const i = key.indexOf(':'); dataMenu(key.slice(0, i), key.slice(i + 1)); return 'menu'; };
CTX_KINDS.msg = (key) => { if (typeof msgMore !== 'function') return false; msgMore(key); return 'menu'; };
