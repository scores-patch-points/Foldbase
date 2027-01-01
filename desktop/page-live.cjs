'use strict';
// A page made interactive where it stands: its own layout, pictures, links and scripts stay as they are, the names Elinor found are marked on it, and a click on a word says which word it was. Run from the host's own
// world, after page-text.cjs has taken the words there (foldbaseBlocks: which text each block came from).
//
// NOTHING IN THE PAGE IS CHANGED. A mark is a highlight the browser paints over a range of text (CSS Custom Highlights), not an element put into the page. A link, a button and a field do what they do on any page: only a
// click on plain words is answered, and the page gets that click too. What comes back is two numbers, checked again here (cleanLive).
const CSS_LIVE = '::highlight(foldbase-name){text-decoration:underline 2px #4f8cff}::highlight(foldbase-here){background-color:#ffd84d;color:#1a1a1a}';
const MARKS = 20000;   // typed gap: a hand-set most of the marks one page is given

/* istanbul ignore next: runs in the page */
function run(what, arg) {
  const G = globalThis, own = (G.foldbaseLive ||= { nodes: new Map(), blocks: [], wait: null, on: null });
  const answer = (v) => { const w = own.wait; own.wait = null; if (w) w(v); };
  const clear = (name) => { if (G.CSS && CSS.highlights) CSS.highlights.delete(name); };
  /** a block's text as the host cleaned it, with the raw place of each of its characters */
  const cleaned = (raw) => {
    let text = '', gap = false; const at = [];
    for (let i = 0; i < raw.length;) {
      if (/\s/u.test(raw[i])) { gap = text !== ''; i++; continue; }   // regex-ok: white space
      let e = i + (raw.codePointAt(i) > 0xffff ? 2 : 1); while (e < raw.length && /\p{M}/u.test(raw[e])) e++;   // regex-ok: a letter and the marks on it, which join into one
      if (gap) { text += ' '; at.push(i - 1); gap = false; }
      const c = raw.slice(i, e).normalize('NFC'); for (let k = 0; k < c.length; k++) at.push(c.length === e - i ? i + k : i); text += c; i = e;
    }
    at.push(raw.trimEnd().length); return { text, at };
  };
  const spot = (b, o) => { const r = b.at[Math.min(o, b.at.length - 1)]; let hit = null; for (const x of b.from) { if (x[1] <= r) hit = x; else break; } return hit && hit[0].isConnected ? [hit[0], Math.min(r - hit[1], hit[0].nodeValue.length)] : null; };
  const range = (j, a, e) => { const b = own.blocks[j]; if (!b) return null; const s = spot(b, a), t = spot(b, Math.max(a, e - 1)); if (!s || !t) return null; const r = document.createRange(); r.setStart(s[0], s[1]); r.setEnd(t[0], Math.min(t[1] + 1, t[0].nodeValue.length)); return r; };
  const paint = (name, ranges) => { if (G.CSS && CSS.highlights && typeof Highlight === 'function') CSS.highlights.set(name, new Highlight(...ranges)); };
  if (what === 'start') {
    own.blocks = []; own.nodes = new Map(); let k = 0; const raw = G.foldbaseBlocks || [];
    for (const text of arg.texts) {   // both are in the page's order; the host left out the empty ones
      let b = null; for (let n = k; n < raw.length; n++) { const c = cleaned(raw[n].text); if (c.text === text) { b = { from: raw[n].from, at: c.at }; k = n + 1; break; } }
      const j = own.blocks.push(b) - 1; if (b) for (const [node, o] of b.from) own.nodes.set(node, [j, o]);
    }
    const ranges = arg.marks.map(([j, a, e]) => range(j, a, e)).filter(Boolean); paint('foldbase-name', ranges);
    if (!own.on) {
      own.on = (e) => {
        if (!e.isTrusted || e.button !== 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !own.wait || String(getSelection() || '')) return;
        if (e.target.closest && e.target.closest('a[href],button,input,select,textarea,label,summary,video,audio,[role=button],[role=link],[contenteditable]:not([contenteditable=false])')) return;
        const c = document.caretPositionFromPoint ? document.caretPositionFromPoint(e.clientX, e.clientY) : null, node = c && c.offsetNode, mine = node && own.nodes.get(node); if (!mine) return;
        const near = document.createRange(), from = Math.max(0, c.offset - 1), to = Math.min(node.nodeValue.length, c.offset + 1); near.setStart(node, from); near.setEnd(node, to);
        if (![...near.getClientRects()].some((r) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)) return;   // beside the words, not on them
        const at = own.blocks[mine[0]].at; let o = at.findIndex((x) => x >= mine[1] + c.offset); if (o < 0) o = at.length - 1; answer({ j: mine[0], at: o });
      };
      document.addEventListener('click', own.on, true);
    }
    return { placed: own.blocks.filter(Boolean).length, marked: ranges.length };
  }
  if (what === 'next') { answer(null); return new Promise((r) => { own.wait = r; }); }
  if (what === 'jump') { const r = range(arg.j, arg.a, arg.e); if (!r) return { ok: false }; paint('foldbase-here', [r]); const box = r.getBoundingClientRect(); (r.startContainer.parentElement || document.body).scrollIntoView({ block: 'center' }); const now = r.getBoundingClientRect(); if (box.height && (now.top < 0 || now.bottom > innerHeight)) scrollBy(0, now.top - innerHeight / 3); return { ok: true }; }
  if (what === 'stop') { clear('foldbase-name'); clear('foldbase-here'); answer(null); if (own.on) document.removeEventListener('click', own.on, true); own.on = null; own.blocks = []; own.nodes = new Map(); }
  return { ok: true };
}
const whole = (n) => (Number.isInteger(n) && n >= 0 ? n : 0);
/** the script for one thing asked of the page, with what it is given cut to numbers and strings; '' for anything unknown */
function liveScript(what, arg = {}) {
  const a = arg || {};
  const given = what === 'start' ? { texts: (Array.isArray(a.texts) ? a.texts : []).map(String), marks: (Array.isArray(a.marks) ? a.marks : []).slice(0, MARKS).filter(Array.isArray).map((m) => [whole(m[0]), whole(m[1]), whole(m[2])]) } : what === 'jump' ? { j: whole(a.j), a: whole(a.a), e: whole(a.e) } : ['next', 'stop'].includes(what) ? {} : null;
  return given ? `(${run.toString()})(${JSON.stringify(what)},${JSON.stringify(given)})` : '';
}
/** what the page answered, as numbers only */
function cleanLive(what, got) {
  if (!got || typeof got !== 'object') return null;
  if (what === 'next') return Number.isInteger(got.j) && Number.isInteger(got.at) && got.j >= 0 && got.at >= 0 ? { j: got.j, at: got.at } : null;
  return what === 'start' ? { placed: whole(got.placed), marked: whole(got.marked) } : { ok: got.ok === true };
}
module.exports = { liveScript, cleanLive, CSS_LIVE };
