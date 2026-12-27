// marks.js: the names the reader found, marked where they stand on the screen. In Explore, the block of text you click is read, and its names are underlined in place: a button over each one, a click picks it in the panel.
//
// THE PLACE IS NOT SEARCHED FOR. The text the reader reads is made from the block's own visible text nodes (mkFlat), and for every character of it the node and offset it came from are kept. A span the reader's names have in that text (mentions.js gives
// start and end) is therefore one range of those nodes, and the browser's own boxes for that range (getClientRects) are where the name is. Nothing looks for a statement on the page by its words, so a heading that stands twice (in a contents list and
// above its section) cannot be mistaken for the other: each mention is where its text is.
//
// WHICH ONE A CLICK REACHES. Where two names overlap, the one the reader admitted as a referent wins, else the longer (pageread.js prSpans); the names inside the winner are in its `inside` and are reached through the panel.
// The marks are redrawn when the page scrolls or resizes, and dropped when the text they were made from is no longer on the screen (the page drew it again). They are for looking: they take no part when Explore is off.
// TYPED GAP: only text drawn by this page is marked. A page open in Browse is another window of its own (the desktop app's Chromium); its names would be placed by the same two functions run inside that page, which is not built.
'use strict';

const MK_SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);   // elements whose text is not text of the page (HTML's own names, not language)

/** the text of items [{ value, block, ref }] with white space collapsed to one space and trimmed, and for each character where it came from: { text, map: [{ ref, offset }], breaks }. A change of block between two items is a space, as it is on the screen, and its offset is in `breaks`: the reader is told those are where sentences end (pageread.js prCut). */
function mkFlat(items) {
  let text = '', gap = false, cut = false, prev = null; const map = [], breaks = [];
  for (const it of items) {
    if (prev !== null && it.block !== prev) { gap = true; cut = true; }
    prev = it.block;
    const v = String(it.value), from = it.from || 0;   // `from`: where the value begins in its node, when it is a part of one
    for (let i = 0; i < v.length; i++) {
      if (v[i].trim() === '') { gap = true; continue; }   // a character with nothing to show (the language's own notion of white space)
      if (gap && text.length) { if (cut) breaks.push(text.length); text += ' '; map.push({ ref: it.ref, offset: from + i }); }
      gap = false; cut = false; text += v[i]; map.push({ ref: it.ref, offset: from + i });
    }
  }
  return { text, map, breaks };
}

/** the visible text nodes of an element, in order, as mkFlat's items. Hidden text (no boxes, or visibility hidden) is left out, as it is on the screen. */
function mkItems(root) {
  const doc = root.ownerDocument, view = doc.defaultView, out = [], blockOf = new Map();
  const block = (el) => { for (let e = el; e && e !== root.parentElement; e = e.parentElement) { if (blockOf.has(e)) return blockOf.get(e); const d = view.getComputedStyle(e).display; if (d.indexOf('inline') !== 0 && d !== 'contents') { blockOf.set(e, e); return e; } } return root; };
  const w = doc.createTreeWalker(root, 4);   // 4 = SHOW_TEXT
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const el = n.parentElement; if (!el || MK_SKIP.has(el.tagName) || !n.nodeValue) continue;
    if (!el.getClientRects().length || view.getComputedStyle(el).visibility === 'hidden') continue;
    out.push({ value: n.nodeValue, block: block(el), ref: n });
  }
  return out;
}
/** the block's own text, flattened: { text, map } */
const mkFlatten = (root) => mkFlat(mkItems(root));

/** the screen boxes of a span of the flat text, in the window's own coordinates: [{ x, y, w, h }]. Empty where a node it came from has left the page. */
function mkRects(doc, flat, start, end) {
  const a = flat.map[start], b = flat.map[end - 1]; if (!a || !b || !a.ref.isConnected || !b.ref.isConnected) return [];
  const r = doc.createRange(); r.setStart(a.ref, a.offset); r.setEnd(b.ref, b.offset + 1);
  return [...r.getClientRects()].filter((q) => q.width > 0 && q.height > 0).map((q) => ({ x: q.left, y: q.top, w: q.width, h: q.height }));
}

/* ---- the layer ---- */
let MK = null;   // { root, flat, mentions }
const mkEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
function mkLayer() { let l = document.getElementById('ex-marks'); if (!l) { l = document.createElement('div'); l.id = 'ex-marks'; l.setAttribute('aria-hidden', 'false'); document.body.appendChild(l); } return l; }
/** the buttons for the mentions, drawn from where the browser puts them now. Returns how many boxes were drawn. */
function mkDraw() {
  const l = mkLayer(); if (!MK || !MK.root.isConnected) { l.innerHTML = ''; MK = null; return 0; }
  const picked = (typeof PR !== 'undefined' && PR && typeof prPicked === 'function') ? prPicked() : null; let n = 0, h = '';
  for (const m of MK.mentions) {
    const ref = m.referent ? ' ref' : '', on = picked && (m.surface === picked || (picked && (m.inside || []).includes(picked))) ? ' on' : '';
    for (const q of mkRects(document, MK.flat, m.start, m.end)) { n++; h += '<button type="button" class="ex-mk' + ref + on + '" tabindex="-1" data-n="' + mkEsc(m.surface) + '" aria-label="' + mkEsc(m.surface) + ', a name the reader found" style="left:' + q.x.toFixed(1) + 'px;top:' + q.y.toFixed(1) + 'px;width:' + q.w.toFixed(1) + 'px;height:' + q.h.toFixed(1) + 'px" onclick="prPick(\'n\',this.dataset.n)"></button>'; }
  }
  l.innerHTML = h; return n;
}
/** mark the names of `root`'s text, which was read as `flat.text` (mentions are the reader's, with spans in that text) */
function mkShow(root, flat, mentions) { MK = { root, flat, mentions: mentions || [] }; return mkDraw(); }
function mkClear() { MK = null; const l = document.getElementById('ex-marks'); if (l) l.innerHTML = ''; }
function mkSync() { if (MK) mkDraw(); }   // after something changes what is picked or where things stand
if (typeof window !== 'undefined' && window.addEventListener) { let t = 0; const again = () => { if (MK && !t) t = requestAnimationFrame(() => { t = 0; mkDraw(); }); }; window.addEventListener('scroll', again, true); window.addEventListener('resize', again); }
