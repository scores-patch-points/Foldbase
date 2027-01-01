// presence.js: who else has this document open, seen live.
//
// WHAT IT IS. While a device has something open it tells the space's other devices "I am in this, and this is what I have in hand" (a picked thing, a block, a cell, a caret), at each change, every few seconds,
// and once more when it leaves. A device that hears this shows who is there, and marks the thing with their name and colour.
//
// HOW IT GOES. Two ways, for two uses. NOW: a live note, straight from browser to browser where they are connected (direct.mjs), and by the open socket of a relay both use (live-note.mjs), sealed and signed;
// it carries the caret too, and is gone once heard. KEPT: the same activity as entries in the log (`at=`, kinds.mjs), sealed and signed like every other: what a device opened, what it took in hand and when it left, each
// an update of that device's entry before it (`of`). The caret's every step is not an entry of its own: what was typed is already there. An entry is never used to show that somebody is here now: one whose page
// was cut off has no last word. The relay reads nothing of either, but can see that something goes by. A device neither way reaches is not seen, so an empty strip means "nobody I can hear", not "nobody is there".
// A device that turns it off sends nothing and writes nothing. One that may only look sends notes and writes nothing.
//
// The core is plain functions of what they are given and tested without a page; the glue below it (the timer, the strip, the setting) reads the page's own names (ENGINE, U) when called.
'use strict';

const PRES_BEAT = 8000;     // typed gap: a hand-set interval, how often a device says it is still here
const PRES_MISSED = 3;      // typed gap: a hand-set count, how many beats may be missed before a device is taken to have left
const PRES_MAX = 128;       // typed gap: a hand-set cap on devices and windows remembered, so a noisy peer cannot grow it
const PRES_ID = /^[\w-]{1,64}$/;   // regex-ok: the shape of a document id

/** what somebody has in hand, as another device says it: { k: 'e', ids, c } things picked in a design and the letter the caret is after; { k: 'b', id, a, f } a block of text and the caret in it; { k: 'c', id } a cell of a table; { k: 's', id } a cell of a spreadsheet. null for anything else */
function presenceSpotClean(s) {
  const id = (v) => typeof v === 'string' && /^[\w|:.-]{1,200}$/.test(v), n = (v) => (Number.isInteger(v) && v >= 0 && v < 1e7 ? v : null);   // regex-ok: the shape of an id
  if (!s || typeof s !== 'object') return null;
  if (s.k === 'e' && Array.isArray(s.ids)) { const ids = s.ids.filter(id).slice(0, 8), c = Array.isArray(s.c) && s.c.length === 2 && (s.c[0] === '' || id(s.c[0])) && n(s.c[1]) !== null ? [s.c[0], s.c[1]] : null; return ids.length ? { k: 'e', ids, c } : null; }
  if (s.k === 'b' && id(s.id)) return { k: 'b', id: s.id, a: n(s.a), f: n(s.f) };
  if (s.k === 'c' && id(s.id)) return { k: 'c', id: s.id };
  if (s.k === 's' && typeof s.id === 'string' && /^[A-Z]{1,3}\d{1,7}(:[A-Z]{1,3}\d{1,7})?$/.test(s.id)) return { k: 's', id: s.id };   // regex-ok: a spreadsheet cell's address
  return null;
}
/** the picture of who is where. `clock` is where time comes from, so a test can move it. */
function makePresence(clock = () => Date.now()) {
  const seen = new Map();   // `${peer}.${tab}` -> { peer, doc, name, at, beat }
  let mineDoc = null;
  const clean = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);   // regex-ok: control characters in a label
  const alive = (x, now) => now <= x.at + PRES_MISSED * x.beat;
  const api = {
    /** a live note arrived ({ peer, tab, note }, as the engine gives it): true if what is shown could have changed. `peer` is the device the connection is with; the note's own words are only its label. */
    heard({ peer, tab, note }) {
      if (typeof peer !== 'string' || !peer || !note || note.k !== 'doc' || typeof note.doc !== 'string' || !PRES_ID.test(note.doc)) return false;
      const key = `${peer}.${String(tab || '').slice(0, 32)}`, now = clock();
      if (note.s === 'out') return seen.delete(key);
      if (note.s !== 'in') return false;
      const beat = Number.isFinite(note.beat) ? Math.min(60000, Math.max(2000, note.beat)) : PRES_BEAT;   // the sender says how often it will speak; no more than a minute is waited for
      const was = seen.get(key), x = { peer, doc: note.doc, name: clean(note.name), at: now, beat, spot: presenceSpotClean(note.at) };
      seen.set(key, x);
      if (seen.size > PRES_MAX) { for (const [k, v] of [...seen].sort((a, b) => a[1].at - b[1].at)) { if (seen.size <= PRES_MAX) break; seen.delete(k); } }
      return !was || was.doc !== x.doc || was.name !== x.name || JSON.stringify(was.spot) !== JSON.stringify(x.spot);
    },
    /** forget whoever has gone quiet: true if anyone was dropped */
    sweep() { const now = clock(); let n = 0; for (const [k, x] of seen) if (!alive(x, now)) { seen.delete(k); n++; } return n > 0; },
    /** the devices in this document now, once each however many windows they have it open in: [{ peer, name }], by name */
    here(doc) {
      const now = clock(), out = new Map();
      for (const x of seen.values()) if (x.doc === doc && alive(x, now) && !out.has(x.peer)) out.set(x.peer, { peer: x.peer, name: x.name });
      return [...out.values()].sort((a, b) => (a.name || a.peer).localeCompare(b.name || b.peer));
    },
    /** where each of them is in it: [{ peer, name, spot }], a device once, by the window that has something in hand */
    spots(doc) {
      const now = clock(), out = new Map();
      for (const x of [...seen.values()].sort((a, b) => b.at - a.at)) if (x.doc === doc && x.spot && alive(x, now) && !out.has(x.peer)) out.set(x.peer, { peer: x.peer, name: x.name, spot: x.spot });
      return [...out.values()];
    },
    clear() { seen.clear(); mineDoc = null; },
    /** this device's side: say where it is. `send(note)` puts one note on every link. Leaving, hiding the page or turning it off says "out" for the document it was in; being somewhere says "in" (and is the beat). */
    tick({ doc, visible = true, on = true, name = '', spot = null, send }) {
      const want = on && visible && typeof doc === 'string' && PRES_ID.test(doc) ? doc : null;
      if (mineDoc && mineDoc !== want) send({ k: 'doc', doc: mineDoc, s: 'out' });
      if (want) send({ k: 'doc', doc: want, s: 'in', beat: PRES_BEAT, name: clean(name), ...(spot ? { at: spot } : {}) });
      mineDoc = want;
    },
    mine: () => mineDoc,
    get size() { return seen.size; },
  };
  return api;
}

/* ---- the glue: the page's own timer, strip and setting ---- */
const PRES = makePresence();
let PRES_BOUND = null, PRES_STOP = null, PRES_TIMER = null;
const presenceOn = () => { try { return localStorage.getItem('eodb-presence') !== 'off'; } catch (e) { return true; } };
function setPresence(on) { try { localStorage.setItem('eodb-presence', on ? 'on' : 'off'); } catch (e) { /* off for this page only: nothing to keep */ } presenceTick(); render(); }
/** what is open here: a design, a note over the page, a document or spreadsheet, a table */
const presenceNote = () => { const n = document.querySelector('.modal.on .ned[data-doc]'); return n ? n.dataset.doc : null; };
const presenceDoc = () => (typeof DZ !== 'undefined' && DZ ? DZ.id : presenceNote() || (typeof U.sel === 'string' && U.sel.startsWith('doc:') ? U.sel.slice(4) : typeof TB === 'function' && D && TB(U.sel) ? U.sel : null));
function presenceMyName() { try { const p = ENGINE.profile(); return String(p.username || '').trim(); } catch (e) { return ''; } }
/** what to call a device: the name the space knows it by, else what it called itself, else its short id */
function presenceName(x) {
  try { const p = ENGINE.people().find((q) => q.id === x.peer); if (p && p.username) return p.username; } catch (e) { /* not known */ }
  try { const n = ENGINE.deviceNames()[x.peer]; if (n) return n; } catch (e) { /* not named */ }
  return x.name || 'Guest ' + x.peer.slice(0, 4);
}
/** bind to the engine now in use (it changes when the person switches or saves a space), say where this device is, and keep the beat */
function presenceTick() {
  if (typeof ENGINE === 'undefined' || !ENGINE || !ENGINE.live) return;
  if (PRES_BOUND !== ENGINE) {
    if (PRES_STOP) PRES_STOP(); PRES.clear(); PRES_BOUND = ENGINE;
    PRES_STOP = ENGINE.live.on((m) => { const d = presenceDoc(), known = PRES.here(d).some((x) => x.peer === m.peer); if (!PRES.heard(m)) return; paintPresence(); if (!known && PRES.here(d).some((x) => x.peer === m.peer)) setTimeout(presenceTick, 60); });   // somebody new here is answered at once, not at the next beat
  }
  PRES.tick({ doc: presenceDoc(), visible: !document.hidden, on: presenceOn(), name: presenceMyName(), spot: PRES_SPOT = presenceSpot(), send: (n) => { try { ENGINE.live.send(n); } catch (e) { /* a note that cannot go is not retried */ } } });
  presenceKeep(); if (PRES.sweep()) paintPresence();
  if (!PRES_TIMER) { PRES_TIMER = setInterval(presenceTick, PRES_BEAT); for (const k of ['selectionchange', 'focusin', 'focusout', 'keyup', 'pointerup']) document.addEventListener(k, presenceMoved, true); document.addEventListener('visibilitychange', presenceTick); addEventListener('pagehide', () => { presenceWrite(null); PRES.tick({ doc: null, send: (n) => { try { ENGINE.live.send(n); } catch (e) { /* leaving */ } } }); }); }
}
/** initials of everyone connected who is in this document; empty (and nothing shown) when no one is */
function presenceHtml(doc) {
  const L = PRES.here(doc); if (!L.length) return '';
  const names = L.map((x) => presenceName(x)), title = names.join(', ') + (L.length === 1 ? ' is' : ' are') + ' here now';
  return '<span class="presl" role="img" aria-label="' + esc(title) + '" title="' + esc(title) + '">' + L.slice(0, 4).map((x, i) => '<i class="presi" aria-hidden="true" style="background:' + presenceColour(x.peer) + ';color:#fff">' + (/^Guest /.test(names[i]) ? ic('user') : esc(String(names[i]).trim().charAt(0).toUpperCase() || '?')) + '</i>').join('') + L.map((x, i) => { const s = PRES.spots(doc).find((y) => y.peer === x.peer && y.spot.k === 's'); return s ? '<b class="prcell" style="background:' + presenceColour(x.peer) + '">' + esc(names[i] + ' ' + s.spot.id) + '</b>' : ''; }).join('') + (L.length > 4 ? '<i class="presi more" aria-hidden="true">+' + (L.length - 4) + '</i>' : '') + '</span>';
}
/** repaint only the strips and the marks, so someone arriving does not redraw (and disturb) a document being written */
function paintPresence() { const d = presenceDoc(); for (const el of document.querySelectorAll('#pres, .pres')) { const h = d ? presenceHtml(d) : ''; if (el.dataset.is !== h) { el.dataset.is = h; el.innerHTML = h; } } presenceMarks(); }

/* ---- what is in hand: this device's own, said at once when it changes ---- */
let PRES_SPOT = null, PRES_SOON = null;
const PRES_COLOURS = ['#c2255c', '#1971c2', '#2b8a3e', '#d9480f', '#7048e8', '#0b7285', '#a61e4d', '#5c5f00'];   // each is dark enough for white words on it
const presenceColour = (peer) => PRES_COLOURS[parseInt(String(peer).slice(0, 6), 16) % PRES_COLOURS.length || 0];
function presenceMoved() { if (PRES_SOON) return; PRES_SOON = setTimeout(() => { PRES_SOON = null; if (JSON.stringify(presenceSpot()) !== JSON.stringify(PRES_SPOT) || presenceDoc() !== PRES.mine()) presenceTick(); else presenceKeep(); }, 120); }
/** how many characters of an element's text are before a place in it */
function presenceOffset(el, node, at) { const r = document.createRange(); r.setStart(el, 0); r.setEnd(node, at); return r.toString().length; }
/** where a caret in the words being typed is in the words the others have: what was typed a moment ago is not with them yet, and counting it put the caret too far along */
function presenceCaretIn(typed, at, sent) { const after = typed.slice(at); return sent.endsWith(after) ? sent.length - after.length : Math.min(at, sent.length); }
function presenceSpot() {
  try {
    if (typeof DZ !== 'undefined' && DZ) {
      if (DZ.edit) { const { id, t } = DZ.edit, x = dzOf(DZ.id).all.get(id); let at = presenceCaretIn(t.value, t.selectionStart, x ? DZM.wordsOf(x.L) : ''), last = ['', 0]; for (const c of x ? x.L : []) if (!c.x) { if (at <= 0) break; last = [c.o, c.i]; at -= c.c.length; } return { k: 'e', ids: [id], c: last }; }
      return DZ.sel.length ? { k: 'e', ids: DZ.sel.slice(0, 8), c: null } : null;
    }
    if (typeof ED !== 'undefined' && ED && ED.kind === 'sheet' && !ED.preview && ED.at && !presenceNote()) return { k: 's', id: ED.at };
    const el = document.activeElement; if (!el || el === document.body) return null;
    const cell = el.closest('[data-c]'); if (cell && cell.dataset.c.includes('|')) return { k: 'c', id: cell.dataset.c };
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') { const b = el.closest('[data-b]'); if (b) return { k: 'b', id: b.dataset.b, a: el.selectionStart, f: el.selectionEnd }; return el.closest('.ned[data-doc]') && el.classList.contains('ned-title') || el.classList.contains('dtitle') ? { k: 'b', id: 'title', a: el.selectionStart, f: el.selectionEnd } : null; }
    const s = getSelection(); if (!s || !s.focusNode || !el.contains(s.focusNode)) return null; const at = s.focusNode.nodeType === 1 ? s.focusNode : s.focusNode.parentElement, b = at && at.closest('#edhost [data-id], .be[data-b]'); if (!b) return null;
    return { k: 'b', id: b.dataset.b || b.dataset.id, a: presenceOffset(b, s.focusNode, s.focusOffset), f: null };
  } catch (e) { return null; }   // the page changed under it: said again at the next change
}

/* ---- the same, kept: this device's activity in the log ---- */
const PRES_SETTLE = 1500;   // typed gap: hand-set. What is in hand inside an open thing for less than this is passed over on the way, and is not an entry
let PRES_KEPT = null, PRES_KEEP = null;   // the entry before: { engine, id, said, doc }
const presenceSaid = (doc, spot) => { if (!doc) return { s: 'out' }; const { a, f, c, ...at } = spot || {}; return { doc, s: 'in', ...(spot ? { at } : {}) }; };   // without the caret
const presenceNow = () => (presenceOn() && !document.hidden ? presenceSaid(presenceDoc(), presenceSpot()) : { s: 'out' });
function presenceKeep() {
  const now = JSON.stringify(presenceNow()); if (PRES_KEEP && PRES_KEEP.now === now) return; if (PRES_KEEP) { clearTimeout(PRES_KEEP.timer); PRES_KEEP = null; }
  if (PRES_KEPT && PRES_KEPT.engine === ENGINE ? PRES_KEPT.said === now : now === '{"s":"out"}') return;
  const wait = JSON.parse(now).doc === ((PRES_KEPT && PRES_KEPT.engine === ENGINE && PRES_KEPT.doc) || undefined) ? PRES_SETTLE : 0;   // opening a thing, or leaving it, is written at once, however short the stay; only what is in hand inside it has to settle
  PRES_KEEP = { now, timer: setTimeout(() => { PRES_KEEP = null; if (JSON.stringify(presenceNow()) === now) presenceWrite(JSON.parse(now)); else presenceKeep(); }, wait) };
}
/** one entry, an update of this device's one before it. null: leaving */
function presenceWrite(said) {
  try {
    if (ENGINE.mirror || (typeof UNSAVED !== 'undefined' && UNSAVED)) return; const had = PRES_KEPT && PRES_KEPT.engine === ENGINE ? PRES_KEPT : null; if (!said && (!had || !had.doc)) return; said = said || { s: 'out' };
    const me = ENGINE.nodeId; let id = had && had.id; if (!id) for (const e of ENGINE.view()) if (e.op === 'at=' && e.body && e.body.by === me && String(e.writer).split('.').includes(me.slice(2))) id = e.id;
    const e = ENGINE.append('at=', { by: me, ...said, ...(said.s === 'out' && had && had.doc ? { doc: had.doc } : {}) }, id ? [id] : undefined); PRES_KEPT = { engine: ENGINE, id: e.id, said: JSON.stringify(said), doc: said.doc || null };
  } catch (e) { /* a link that may not write this: the live note still goes */ }
}

/* ---- the others' marks: a frame in their colour, their name on it, and their caret. Drawn over the page, never in it ---- */
let PRES_LAYER = null, PRES_FOLLOW = null;
const presenceEsc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s);
/** the element a spot is at, on this screen */
function presenceEl(s) {
  if (s.k === 's') return null;   // the sheet is one drawing: the address is said beside the name instead
  if (s.k === 'c') return document.querySelector('.modal.on [data-c="' + presenceEsc(s.id) + '"]') || document.querySelector('[data-c="' + presenceEsc(s.id) + '"]') || document.querySelector('[data-card="' + presenceEsc(s.id.split('|')[1] || '') + '"]');   // a view without cells: the row's card
  const note = document.querySelector('.modal.on .ned[data-doc]'), e = presenceEsc(s.id); if (s.id === 'title') return note ? note.querySelector('.ned-title') : document.querySelector('.gtop .dtitle');
  return note ? note.querySelector('[data-b="' + e + '"]') : document.querySelector('#edhost [data-id="' + e + '"] .bn-block-content, #edhost [data-id="' + e + '"], .be[data-b="' + e + '"]');
}
const presenceCaret = '<i class="prcaret"></i>';
/** the marks to draw: [{ peer, x, y, w, h, turn, inside, style }] in the window's own measure */
function presenceBoxes(doc) {
  const out = [];
  for (const p of PRES.spots(doc)) {
    const s = p.spot;
    if (s.k === 'e') {
      if (typeof DZ === 'undefined' || !DZ || !DZ.stage) continue; const at = DZ.stage.container().getBoundingClientRect(), all = dzOf(DZ.id).all;
      for (const id of s.ids) {
        const n = DZ.nodes.get(id), x = all.get(id); if (!n || !x) continue; const q = n.getAbsolutePosition(), k = DZ.k, b = { peer: p.peer, x: at.left + q.x, y: at.top + q.y, w: n.width() * n.scaleX() * k, h: n.height() * n.scaleY() * k, turn: n.rotation() };
        if (s.c && x.t === 'text') { const words = DZM.wordsOf(x.L); let i = 0, n0 = 0; for (const c of x.L) { if (!c.x) n0 += c.c.length; if (c.o === s.c[0] && c.i === s.c[1]) { i = n0; break; } } b.inside = esc(words.slice(0, i)) + presenceCaret + esc(words.slice(i)); b.style = 'font:' + (x.ital ? 'italic ' : '') + (x.bold ? 700 : 400) + ' ' + x.fs * k + "px/1.15 '" + x.font + "';text-align:" + x.align; }
        out.push(b);
      }
      continue;
    }
    const el = presenceEl(s); if (!el) continue; const r = el.getBoundingClientRect(); if (!r.width || r.bottom < 0 || r.top > innerHeight) continue; const b = { peer: p.peer, end: s.k === 'b', x: r.left, y: r.top, w: r.width, h: r.height, turn: 0 };
    if (s.k === 'b' && s.a !== null) {
      const box = el.matches('textarea,input') ? el : el.querySelector('textarea');
      if (box) { const c = getComputedStyle(box), q = box.getBoundingClientRect(); Object.assign(b, { x: q.left, y: q.top, w: q.width, h: q.height }); b.inside = esc(box.value.slice(0, s.a)) + presenceCaret + esc(box.value.slice(s.a)); b.style = 'font:' + c.font + ';line-height:' + c.lineHeight + ';letter-spacing:' + c.letterSpacing + ';padding:' + c.padding + ';text-align:' + c.textAlign; }
      else { let left = s.a, node = null; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); while ((node = w.nextNode()) && left > node.length) left -= node.length; const g = document.createRange(); if (node) g.setStart(node, left); else g.selectNodeContents(el); g.collapse(!node); const c = node && g.getClientRects()[0]; if (c) b.at = [c.left - r.left, c.top - r.top, c.height]; }
    }
    out.push(b);
  }
  return out;
}
function presenceMarks() {
  const doc = presenceDoc(), L = doc && !document.hidden ? presenceBoxes(doc) : [];
  if (!L.length) { if (PRES_LAYER) { PRES_LAYER.remove(); PRES_LAYER = null; } }
  else {
    if (!PRES_LAYER) { PRES_LAYER = document.createElement('div'); PRES_LAYER.id = 'presmarks'; PRES_LAYER.setAttribute('aria-hidden', 'true'); document.body.append(PRES_LAYER); }
    const names = new Map(PRES.here(doc).map((x) => [x.peer, presenceName(x)])), n = (v) => Math.round(v * 10) / 10;
    const html = L.map((b, i) => '<div class="prmark" style="--c:' + presenceColour(b.peer) + ';left:' + n(b.x) + 'px;top:' + n(b.y) + 'px;width:' + n(b.w) + 'px;height:' + n(b.h) + 'px;' + (b.turn ? 'transform:rotate(' + n(b.turn) + 'deg)' : '') + '">' + (b.inside ? '<div class="prtext" style="' + esc(b.style) + '">' + b.inside + '</div>' : '') + (b.at ? '<i class="prcaret at" style="left:' + n(b.at[0]) + 'px;top:' + n(b.at[1]) + 'px;height:' + n(b.at[2]) + 'px"></i>' : '') + (i && L[i - 1].peer === b.peer ? '' : '<span class="prname' + (b.y < 22 ? ' under' : '') + (b.end ? ' end' : '') + '">' + esc(names.get(b.peer) || '') + '</span>') + '</div>').join('');
    if (PRES_LAYER.dataset.is !== html) { PRES_LAYER.dataset.is = html; PRES_LAYER.innerHTML = html; }
  }
  const others = !!doc && PRES.spots(doc).length > 0;   // while somebody has something in hand the marks go along with the page as it scrolls and changes
  if (others && !PRES_FOLLOW) PRES_FOLLOW = setInterval(presenceMarks, 100); else if (!others && PRES_FOLLOW) { clearInterval(PRES_FOLLOW); PRES_FOLLOW = null; }
}
