// explore.js: the mode where you click into anything and a side panel opens with what it is about. While Explore is on, a click on a thing in the app (a note, a document, a file, a table, a search result, a line of text, a
// bookmark) does not open it: it opens the panel beside it, which reads what you clicked through the reader (pageread.js) and, where this computer has it, through Panini (panini.js: who did what to whom), shows the names
// it found, and for any name you pick says where else it is: in the other things you have explored, on Wikipedia when you ask, and in the canonical repositories' documents (canon-bridge.mjs on this computer's server).
// Escape closes the panel, and a second Escape leaves the mode; Ctrl or Cmd with Shift and E, and the search box ("Explore") turn it on and off, and it says so when they do. It has no button of its own on the screen. The mode is for looking: while it is on, a click in the
// content does not act. The sidebar, the tab bar, sheets and the panel itself work as they always do. It is kept on this device only, like how the page looks.
'use strict';

const EX_KEY = 'eodb-explore';
let EX_ON = false, EX_TEXT = '';
try { EX_ON = localStorage.getItem(EX_KEY) === '1'; } catch (e) { /* off */ }

/* ---- what was clicked: its text, and what to call it ---- */
const EX_BLOCK = '.sp-r, .blk, .be, .jr, p, li, td, th, h1, h2, h3, h4, .note, .mrow, .pr-q, .bz-tile, .bz-bm button, [role="button"], button';   // typed gap: a hand-picked list of the page's own blocks of text; anything else clicked is read as the nearest of these
const EX_PASS = '#side, #tabbar, #ex-panel, #ex-marks, #sheet, #modal, #snack, .modal, #sp-layer .pr-head, #pr-layer .pr-head, #bz-layer .bz-tabs, #bz-layer .bz-bar';   // the page's own ways of going somewhere or closing something: they work as always
const EX_KINDS = { note: 'A note', doc: 'A document', sheet: 'A spreadsheet', table: 'A table', file: 'A file', video: 'A video', audio: 'A recording' };
/** the text of a thing the page keeps (a note, a document, a table, a file), from the page's own state: { title, text, source } or null */
function exObject(k, key) {
  try {
    const it = typeof ctxItem === 'function' ? ctxItem(k, key) : null; if (!it) return null;
    let text = it.name || '';
    if (it.k === 'note' || it.k === 'doc' || it.k === 'sheet') { const d = typeof DOC === 'function' ? DOC(it.key) : null; if (d && Array.isArray(d.blocks)) text = [it.name, ...d.blocks.map((b) => (b && b.x) || '')].filter(Boolean).join('\n'); }
    else if (it.k === 'table') { const t = D.tb.find((x) => x.id === it.key); if (t && Array.isArray(t.f)) text = [it.name, ...t.f.map((f) => (f && (f.name || f.n)) || '')].filter(Boolean).join('\n'); }
    return { title: it.name || 'Untitled', text, source: (EX_KINDS[it.k] || 'Something') + ' in your Foldbase', id: it.k + ':' + it.key };
  } catch (e) { return null; }
}
/** what the click was on: a thing the page keeps, else the block of text it was in */
function exTarget(el) {
  if (!el || typeof el.closest !== 'function') return null;
  const obj = el.closest('[data-menu]');
  if (obj && obj.getAttribute('data-menu') === 'item') { const t = exObject(obj.getAttribute('data-k'), obj.getAttribute('data-key') || ''); if (t) return t; }
  const blk = el.closest(EX_BLOCK);
  let flat = null; try { if (blk && blk.ownerDocument && typeof mkFlatten === 'function') flat = mkFlatten(blk); } catch (e) { flat = null; }   // the block's visible text with where each character came from (marks.js), so the names can be marked in place
  const text = flat && flat.text ? flat.text : String((blk && (blk.innerText || blk.textContent)) || '').replace(/\s+/g, ' ').trim();   // regex-ok: white space in text taken from the screen, not read
  if (!text) return null;
  return { title: text.length > 60 ? text.slice(0, 57) + '…' : text, text: text.slice(0, 20000), source: 'on this screen', id: typeof prId === 'function' ? prId(text) : '', block: flat && flat.text ? blk : null, flat: flat && flat.text ? flat : null };
}
/** whether a click is the mode's to take: not on the page's ways of going somewhere, and inside the Browser only on what it lists (its bookmarks and tiles), not on its bars */
function exTakes(el) {
  if (!el || typeof el.closest !== 'function') return false;
  if (el.closest(EX_PASS)) return false;
  if (el.closest('#bz-layer') && !el.closest('.bz-tile, .bz-bm')) return false;
  return true;
}

/* ---- the mode ---- */
const exIcon = (n) => (typeof ic === 'function' ? ic(n) : '');
/** the page's marker for the mode (outlines under the pointer): no button of its own; it is turned on from the search box or the keys, and says so when it changes */
function exSync() { if (typeof document !== 'undefined' && document.body) document.body.classList.toggle('explore', EX_ON); }
function setExplore(on, quiet) { const was = EX_ON; EX_ON = !!on; try { localStorage.setItem(EX_KEY, EX_ON ? '1' : '0'); } catch (e) { /* this page only */ } if (!EX_ON) exClose(); exSync(); if (!quiet && was !== EX_ON && typeof snack === 'function') snack(EX_ON ? 'Explore is on: click anything. Esc to leave.' : 'Explore is off.'); }
function toggleExplore() { setExplore(!EX_ON); }

/* ---- the panel ---- */
function exPanel() { let p = document.getElementById('ex-panel'); if (!p) { p = document.createElement('div'); p.id = 'ex-panel'; p.setAttribute('role', 'complementary'); p.setAttribute('aria-label', 'What this is about'); document.body.appendChild(p); } return p; }
function exOpen(t) {
  if (typeof exploreRead !== 'function' || !exploreRead(t.title, t.text, t.source, t.id, t.flat ? t.flat.breaks : null)) return false;
  EX_TEXT = t.text; const p = exPanel(); p.hidden = false; document.body.classList.add('ex-open');
  p.innerHTML = '<div class="ex-head"><b>' + exEsc(t.title) + '</b><small>' + exEsc(t.source) + '</small><button type="button" class="b g" aria-label="Close the panel" onclick="exClose()">' + exIcon('x') + '</button></div>'
    + '<aside id="pr-panel" aria-live="polite">' + prPanelHtml(null) + '</aside><div class="ex-foot"><button type="button" class="b g" onclick="exAsPage()">Open as a page</button></div>';
  if (typeof browserPlace === 'function') browserPlace();
  if (t.flat && t.block && typeof mkShow === 'function') mkShow(t.block, t.flat, (typeof PR !== 'undefined' && PR && PR.mentions) || []); else if (typeof mkClear === 'function') mkClear();   // the names, marked where they stand
  return true;
}
function exClose() { if (typeof mkClear === 'function') mkClear(); const p = document.getElementById('ex-panel'); if (p) p.hidden = true; if (typeof document !== 'undefined' && document.body) document.body.classList.remove('ex-open'); if (typeof browserPlace === 'function') browserPlace(); }
function exAsPage() { if (typeof PR !== 'undefined' && PR && typeof openRead === 'function') { exClose(); openRead(PR.title, EX_TEXT, PR.source); } }
const exEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));

/** the click and the keys. A capture listener: the mode sees the click before the thing does. */
function exClick(e) {
  if (!EX_ON) return;
  const el = e.target; if (!exTakes(el)) return;
  const t = exTarget(el); if (!t) return;
  e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  exOpen(t);
}
function exKey(e) {
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && String(e.key).toLowerCase() === 'e') { e.preventDefault(); toggleExplore(); return; }
  if (e.key === 'Escape' && EX_ON) { const p = document.getElementById('ex-panel'); if (p && !p.hidden) exClose(); else setExplore(false); }
}
if (typeof document !== 'undefined' && document.addEventListener) { document.addEventListener('click', exClick, true); document.addEventListener('keydown', exKey); if (document.readyState !== 'loading') exSync(); else document.addEventListener('DOMContentLoaded', exSync); }

/* ---- where else a name is: the canonical repositories' documents (this computer's server reads them; nothing leaves it) ---- */
const EX_CANON = new Map();   // normalised name -> { state: 'asking' | 'done', data, why }
let EX_CANON_STATE = null;
const exNorm = (s) => String(typeof window !== 'undefined' && window.KhoraText && window.KhoraText.diaNorm ? window.KhoraText.diaNorm(s) : s).toLowerCase();
async function canonAsk(name, f = (u, i) => fetch(u, i)) {
  const k = exNorm(name); EX_CANON.set(k, { state: 'asking' });
  // the name is out of somebody's note: it is asked of a helper on this computer, and of nothing that a published copy of the app is served by
  if (typeof location !== 'undefined' && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) { EX_CANON.set(k, { state: 'done', why: 'no server is behind this page, so the repositories cannot be read' }); if (typeof prRepaint === 'function') prRepaint(); return; }
  try {
    const r = await f('./canon/find?name=' + encodeURIComponent(name), { credentials: 'same-origin', cache: 'no-store' });
    if (r.ok) EX_CANON.set(k, { state: 'done', data: await r.json() });
    else { let msg = ''; try { msg = (await r.json()).error || ''; } catch (e) { /* no body */ } EX_CANON.set(k, { state: 'done', why: r.status === 401 ? 'open /pair/bridge on this server once, so this browser may use it' : r.status === 501 ? 'no repositories are named: start the server with CANON_DIRS set to the folders of the clones (app/canon-sync.mjs makes them)' : r.status === 404 ? 'this copy of the server has no canon bridge' : msg || 'it answered ' + r.status }); }
  } catch (e) { EX_CANON.set(k, { state: 'done', why: 'no server is behind this page, so the repositories cannot be read' }); }
  if (typeof prRepaint === 'function') prRepaint();
}
/** the panel's section for a name you picked (pageread.js calls it with that name's profile) */
function canonHtml(P, f) {
  const k = exNorm(P.surface), e = EX_CANON.get(k);
  if (!e) { canonAsk(P.surface, f); return '<h4>In the canonical repositories</h4><p class="note" role="status">Looking…</p>'; }
  if (e.state === 'asking') return '<h4>In the canonical repositories</h4><p class="note" role="status">Looking…</p>';
  if (e.why) return '<h4>In the canonical repositories</h4><p class="note">Not read: ' + exEsc(e.why) + '.</p>';
  const d = e.data, read = d.repos.map((r) => r.repo + (r.sha ? '@' + r.sha.slice(0, 7) : '')).join(', ');
  const hits = d.hits.map((h) => '<div class="pr-q"><b>' + exEsc(h.repo) + '</b> <small>' + exEsc(h.file) + (h.heading ? ' · ' + exEsc(h.heading) : '') + (h.sha ? ' · ' + exEsc(h.sha.slice(0, 7)) : '') + '</small><div class="note">' + exEsc(h.snippet) + '</div></div>').join('');
  return '<h4>In the canonical repositories (' + d.hits.length + (d.total > d.hits.length ? ' of ' + d.total : '') + ')</h4>' + (hits || '<p class="note">The reader marks no section of their documents with this name.</p>')
    + '<p class="note">Read at ' + exEsc(read) + '. A name the reader does not mark in a document is not found there.</p>';
}
