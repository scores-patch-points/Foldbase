'use strict';
// The words of a page, for a reader on this computer: what a person sees as its text, in blocks (a heading, a paragraph, a list item), in order. Run inside the page's document from a world of its own, so the page's
// scripts neither see it nor can change what it does; it changes nothing on the page. What comes back is only strings, and it is checked again here before anything uses it (cleanPage).
//
// TAKEN: the visible text of the page's main part, as the page itself names it (main, article), else the whole body. LEFT: what the page's own markup calls menus, headers, footers, dialogs and forms, asides outside the main part, anything
// hidden, footnote marks, and everything a person can type in. Frames inside the page, closed components and pictures are not read.
const MOST = 200000;    // typed gap: a hand-set number of characters taken; a page with more says so (`cut`) and is not read in part
const KINDS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'pre', 'td', 'th', 'dt', 'dd', 'figcaption'];

/* istanbul ignore next: runs in the page */
function take(MOST, KINDS) {   // a table with no heading cell is only a way of laying a page out: what is in it is paragraphs
  const LEAVE = 'script,style,noscript,template,nav,form,button,input,select,textarea,svg,canvas,iframe,object,dialog,[role=navigation],[role=search],[role=banner],[role=contentinfo],[role=dialog],[role=menu],[role=menubar],[role=toolbar],[role=textbox],[aria-hidden=true],[hidden],[contenteditable]:not([contenteditable=false])';
  const weigh = (root) => { let n = 0; for (const p of root.querySelectorAll('p,li,blockquote,pre')) if (!p.closest('nav,aside,footer,[role=navigation]')) n += (p.textContent || '').trim().length; return n; };
  if (document.querySelector('meta[name="foldbase-reader"][content="never"]')) return { title: '', blocks: [], cut: false, never: true };   // a page that says it is never to be read (Foldbase's own: what is in a space may have come over Reticulum)
  const body = document.body; if (!body) return null;
  // the part the page itself calls its main one, all of it: an article inside it may be half of what it is about (the steps of a recipe, its ingredients in a box beside them). Without one, the article that holds most.
  const whole = weigh(body); let root = body, least = Infinity;
  for (const list of ['main,[role=main]', 'article']) { for (const c of document.querySelectorAll(list)) { const n = weigh(c), all = (c.textContent || '').length; if (n * 2 >= whole && n > 0 && all < least) { root = c; least = all; } } if (root !== body) break; }
  const edge = root === body ? 'header,footer,aside,[role=complementary]' : 'footer', shown = new Map(), blockOf = new Map();
  const see = (e) => { if (!e || e === root) return true; if (shown.has(e)) return shown.get(e); let v = see(e.parentElement); if (v) { const s = getComputedStyle(e); v = !(e.matches(LEAVE) || e.matches(edge) || s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0 || (e.tagName === 'SUP' && e.querySelector('a[href^="#"]')) || (s.position === 'absolute' && e.offsetWidth <= 1 && e.offsetHeight <= 1)); } shown.set(e, v); return v; };
  // an item of a list is one entry however many boxes it is laid out in ("3 oranges" over "peeled"), unless it holds things of its own: a heading, a paragraph, a list, a picture, a button
  const ones = new Map(), one = (li) => { if (!ones.has(li)) ones.set(li, !li.querySelector('h1,h2,h3,h4,h5,h6,p,ul,ol,dl,table,blockquote,pre,img,picture,video,button')); return ones.get(li); };
  const block = (e) => { if (e === root || !e) return root; if (blockOf.has(e)) return blockOf.get(e); const d = getComputedStyle(e).display, item = d.startsWith('inline') || d === 'contents' || d === 'ruby' ? null : e.parentElement && e.parentElement.closest('li'), b = item && root.contains(item) && item !== root && one(item) ? item : d.startsWith('inline') || d === 'contents' || d === 'ruby' ? block(e.parentElement) : e; blockOf.set(e, b); return b; };
  const inData = (e) => { const g = e.closest('table'); return !!g && g !== root && root.contains(g) && !!g.querySelector('th'); };   // in a table of facts one line break parts two entries; in running text it takes two
  // a line of its own, all of it in bold, above more lines of the same block, is a heading in all but its tag ("<strong>Dough</strong><br>4 eggs"): run into what follows it, it would be read as part of that sentence
  const bold = (n) => Number(getComputedStyle(n.parentElement).fontWeight) >= 600, lineHead = new Map();   // 600: where CSS itself puts "bold" and heavier, against "normal" and "medium"
  const heads = (b) => { const lines = [[]], t = document.createTreeWalker(b, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT); for (let n = t.nextNode(); n; n = t.nextNode()) { if (n.nodeType === 1) { if (n.tagName === 'BR') lines.push([]); } else if (n.nodeValue.trim() && see(n.parentElement) && block(n.parentElement) === b) lines[lines.length - 1].push(n); }
    const some = lines.filter((l) => l.length), is = some.map((l) => l.every(bold)); if (some.length > 1 && !is.every(Boolean)) some.forEach((l, i) => { if (is[i] && i < some.length - 1) { lineHead.set(l[0], true); if (!lineHead.has(some[i + 1][0])) lineHead.set(some[i + 1][0], false); } }); };
  const out = [], seen = new Set(); let cur = null, at = null, breaks = 0, total = 0, near = null; const nearest = (e) => { while (e !== root && getComputedStyle(e).display.startsWith('inline')) e = e.parentElement; return e; };
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.nodeType === 1) { if (n.tagName === 'BR') { breaks++; if (cur) cur.text += '\n'; } continue; }
    if (!n.nodeValue || !see(n.parentElement)) continue;
    const b = block(n.parentElement), some = n.nodeValue.trim() !== '';
    if (!some && b !== at) continue;
    if (some && !seen.has(b)) { seen.add(b); heads(b); }
    if (b !== at || lineHead.has(n) || (some && breaks > (inData(n.parentElement) ? 0 : 1))) { let k = n.parentElement.closest(KINDS.join(',')); if (k && k.tagName === 'TD' && !inData(k)) k = null; cur = { kind: lineHead.get(n) ? 'h6' : k && root.contains(k) ? k.tagName.toLowerCase() : 'p', text: '', from: [] }; out.push(cur); at = b; }
    if (some) breaks = 0;
    if (some && cur.text && near !== null && near !== nearest(n.parentElement) && !cur.text.endsWith('\n')) cur.text += ' ';   // two boxes of one item never run together
    if (some) near = nearest(n.parentElement);
    cur.from.push([n, cur.text.length]); cur.text += n.nodeValue.split('\n').join(' '); total += n.nodeValue.length; if (total > MOST * 2) return { title: document.title, blocks: [], cut: true };
  }
  globalThis.foldbaseBlocks = out;   // in this world only: which text each block came from, for page-live.cjs to mark words where they stand
  return { title: document.title, blocks: out.map(({ kind, text }) => ({ kind, text })), cut: false };
}
const PAGE_TEXT = `(${take.toString()})(${MOST},${JSON.stringify(KINDS)})`;

/** what came back, made safe to hold (a page marked never-read gives back nothing, and says so): strings only, one line each with its spaces closed up, known kinds only, no empty blocks, and never part of a page passed off as all of it */
function cleanPage(got) {
  const blocks = []; let n = 0;
  for (const b of Array.isArray(got && got.blocks) ? got.blocks : []) {
    const rows = String((b && b.text) || '').split('\n').map((l) => l.split(/\s+/u).filter(Boolean).join(' ').normalize('NFC')).filter(Boolean), text = rows.join(' ');   // regex-ok: white space
    if (!/[\p{L}\p{N}]/u.test(text)) continue;   // regex-ok: a letter or a digit of any script: a block of marks alone is nothing to read
    const lines = []; let o = 0; for (const r of rows) { lines.push(o); o += r.length + 1; }   // where the page's own lines begin
    n += text.length + 2; blocks.push({ kind: KINDS.includes(b.kind) ? b.kind : 'p', text, ...(lines.length > 1 ? { lines } : {}) });
  }
  if (got && got.never === true) return { title: '', blocks: [], cut: false, never: true };
  const cut = !!(got && got.cut) || n > MOST;
  return { title: String((got && got.title) || '').slice(0, 200), blocks: cut ? [] : blocks, cut };
}
module.exports = { PAGE_TEXT, cleanPage, MOST, KINDS };
