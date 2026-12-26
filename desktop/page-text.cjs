'use strict';
// The words of a page, for a reader on this computer: what a person sees as its text, in blocks (a heading, a paragraph, a list item), in order. Run inside the page's document from a world of its own, so the page's
// scripts neither see it nor can change what it does; it changes nothing on the page. What comes back is only strings, and it is checked again here before anything uses it (cleanPage).
//
// TAKEN: the visible text of the page's main part, as the page itself names it (main, article), else the whole body. LEFT: what the page's own markup calls menus, headers, footers, asides, dialogs and forms, anything
// hidden, footnote marks, and everything a person can type in. Frames inside the page, closed components and pictures are not read.
const MOST = 200000;    // typed gap: a hand-set number of characters taken; a page with more says so (`cut`) and is not read in part
const KINDS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'pre', 'td', 'th', 'dt', 'dd', 'figcaption'];

/* istanbul ignore next: runs in the page */
function take(MOST, KINDS) {   // a table with no heading cell is only a way of laying a page out: what is in it is paragraphs
  const LEAVE = 'script,style,noscript,template,nav,aside,form,button,input,select,textarea,svg,canvas,iframe,object,dialog,[role=navigation],[role=complementary],[role=search],[role=banner],[role=contentinfo],[role=dialog],[role=menu],[role=menubar],[role=toolbar],[role=textbox],[aria-hidden=true],[hidden],[contenteditable]:not([contenteditable=false])';
  const weigh = (root) => { let n = 0; for (const p of root.querySelectorAll('p,li,blockquote,pre')) if (!p.closest('nav,aside,footer,[role=navigation]')) n += (p.textContent || '').trim().length; return n; };
  if (document.querySelector('meta[name="foldbase-reader"][content="never"]')) return { title: '', blocks: [], cut: false, never: true };   // a page that says it is never to be read (Foldbase's own: what is in a space may have come over Reticulum)
  const body = document.body; if (!body) return null;
  const whole = weigh(body); let root = body, least = Infinity;
  for (const c of document.querySelectorAll('main,[role=main],article')) { const n = weigh(c), all = (c.textContent || '').length; if (n * 2 >= whole && n > 0 && all < least) { root = c; least = all; } }
  const edge = root === body ? 'header,footer' : 'footer', shown = new Map(), blockOf = new Map();
  const see = (e) => { if (!e || e === root) return true; if (shown.has(e)) return shown.get(e); let v = see(e.parentElement); if (v) { const s = getComputedStyle(e); v = !(e.matches(LEAVE) || e.matches(edge) || s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0 || (e.tagName === 'SUP' && e.querySelector('a[href^="#"]')) || (s.position === 'absolute' && e.offsetWidth <= 1 && e.offsetHeight <= 1)); } shown.set(e, v); return v; };
  const block = (e) => { if (e === root || !e) return root; if (blockOf.has(e)) return blockOf.get(e); const d = getComputedStyle(e).display, b = d.startsWith('inline') || d === 'contents' || d === 'ruby' ? block(e.parentElement) : e; blockOf.set(e, b); return b; };
  const inData = (e) => { const g = e.closest('table'); return !!g && g !== root && root.contains(g) && !!g.querySelector('th'); };   // in a table of facts one line break parts two entries; in running text it takes two
  const out = []; let cur = null, at = null, breaks = 0, total = 0;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.nodeType === 1) { if (n.tagName === 'BR') { breaks++; if (cur) cur.text += '\n'; } continue; }
    if (!n.nodeValue || !see(n.parentElement)) continue;
    const b = block(n.parentElement), some = n.nodeValue.trim() !== '';
    if (!some && b !== at) continue;
    if (b !== at || (some && breaks > (inData(n.parentElement) ? 0 : 1))) { let k = n.parentElement.closest(KINDS.join(',')); if (k && k.tagName === 'TD' && !inData(k)) k = null; cur = { kind: k && root.contains(k) ? k.tagName.toLowerCase() : 'p', text: '' }; out.push(cur); at = b; }
    if (some) breaks = 0;
    cur.text += n.nodeValue; total += n.nodeValue.length; if (total > MOST * 2) return { title: document.title, blocks: [], cut: true };
  }
  return { title: document.title, blocks: out, cut: false };
}
const PAGE_TEXT = `(${take.toString()})(${MOST},${JSON.stringify(KINDS)})`;

/** what came back, made safe to hold (a page marked never-read gives back nothing, and says so): strings only, one line each with its spaces closed up, known kinds only, no empty blocks, and never part of a page passed off as all of it */
function cleanPage(got) {
  const blocks = []; let n = 0;
  for (const b of Array.isArray(got && got.blocks) ? got.blocks : []) {
    const text = String((b && b.text) || '').split(/\s+/u).filter(Boolean).join(' ').normalize('NFC');   // regex-ok: white space
    if (!/[\p{L}\p{N}]/u.test(text)) continue;   // regex-ok: a letter or a digit of any script: a block of marks alone is nothing to read
    n += text.length + 2; blocks.push({ kind: KINDS.includes(b.kind) ? b.kind : 'p', text });
  }
  if (got && got.never === true) return { title: '', blocks: [], cut: false, never: true };
  const cut = !!(got && got.cut) || n > MOST;
  return { title: String((got && got.title) || '').slice(0, 200), blocks: cut ? [] : blocks, cut };
}
module.exports = { PAGE_TEXT, cleanPage, MOST, KINDS };
