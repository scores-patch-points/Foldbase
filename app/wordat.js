// wordat.js: click a word in anything of yours and the side panel says what it is about: what is said of it where you clicked, each statement a click back to its place, what else is with it, where else it is in your things, and
// what the dictionary has. The card is livepage.js's, the reader is Elinor, the panel is explore.js's: here is only which word was clicked, in what, and how to go back to it.
//
// HOW IT IS ASKED FOR. In text that is only to be read (a file, a PDF, a mail, a chat message, a document you look at) a click does it. Where a click already means something (a note or document being written, a table's cells, a form,
// anything else) it is Alt with the click, or Alt with Enter for the word the caret is on. On a touch screen the word is held, as to select it, and "About" is pressed. Escape closes. In Explore every click does it.
// A click that selects, a second click, a link and a button are left alone.
//
// WHAT IS READ is taken from the thing itself, not from the screen: a document's blocks, a record's fields, a file's text, a PDF's own words. A long one is read in parts, the one around the word first, and the card says so.
//
// NOTHING OF YOURS LEAVES THIS COMPUTER. The text goes to the reader on it (livepage.js hands text to no other host) and the word to its dictionary. Readings are kept sealed in the Foldbase's own store (readings.mjs) and let go when
// the thing they are of is gone; those of a mail that was opened with a key, and of a note that fades, are never kept. What this device was not given is not in `D`, and nothing is taken from anywhere else.
'use strict';

const WA_PART = 4000;    // typed gap: a hand-set number of characters read at once, so the first answer does not wait for a whole book
const WA_WAIT = 280;     // typed gap: how long a click in text to be read waits, in ms, to see whether it is the first of two
const WA_FEW = 6, WA_EACH = 2, WA_SENSES = 3;   // typed gap: hand-set numbers of things, places in each, and senses shown before "more"
const waEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
const waBlock = (text, o = {}) => ({ kind: o.kind || 'p', text: String(text), ...o });

/* ---- your things, as text: [{ id, title, kind, blocks, keep, record? }] ---- */
const waDoc = (d) => ({ id: 'doc:' + d.id, title: d.title || 'Untitled', kind: d.kind === 'note' ? 'Note' : 'Document', keep: !d.scribble && !d.vanish, blocks: [...(d.title ? [waBlock(d.title, { kind: 'h1', key: 'title' })] : []), ...d.blocks.filter((b) => b.x).map((b) => waBlock(b.x, { kind: b.t === 'todo' || b.t === 'ul' || b.t === 'ol' ? 'li' : 'p', key: b.id }))] });
const WA_WORDS = new Set(['text', 'longtext', 'single', 'multi', 'link', 'formula', 'lookup', 'name']);   // the kinds of field whose value is words
/** a record: its fields as they are shown, and those that are words as blocks to read */
function waRecord(t, r, vals) {
  const show = (f, v) => (v == null || v === '' || typeof v === 'object' && !Array.isArray(v) ? '' : Array.isArray(v) ? v.join(', ') : String(v)), record = t.f.map((f, i) => ({ key: f.id, name: f.n, text: show(f, vals[i]), words: WA_WORDS.has(f.t) && typeof vals[i] !== 'number' })).filter((x) => x.text);
  return { id: 'tb:' + t.id + '/' + r.id, title: (record[0] || {}).text || t.name, kind: t.name, keep: true, record, blocks: record.filter((x) => x.words).map((x) => waBlock(x.text, { key: x.key })) };
}
const waFlow = (text, lines = false) => { const out = []; let at = 0; for (const p of String(text).split(lines ? '\n' : /\n[^\S\n]*\n/)) { const from = String(text).indexOf(p, at); at = from + p.length; const f = mkFlat([{ value: p, block: 0, ref: null, from }]); if (f.text) out.push(waBlock(f.text, { map: f.map })); } return out; };   // regex-ok: an empty line, not language. A single line end is a space, as a paragraph wrapped by hand is written; with `lines` each line is a paragraph of its own
/** the words taken out of a Word file, slides or a grid have a line for each paragraph or row; those of a text file or a PDF are lines as they were set */
const waLines = (f) => { const t = String(f.type || ''), n = String(f.name || '').toLowerCase(); return n.endsWith('.csv') || (!!t && !t.startsWith('text/') && t !== 'application/pdf') || t === 'text/csv'; };
const waFile = (f, text) => ({ id: 'file:' + f.hash, title: typeof shownName === 'function' ? shownName(f.name) : f.name, kind: 'File', keep: true, blocks: waFlow(text, waLines(f)) });
const waFileText = (f) => { try { return chatFileText(f) || plainText(f) || ''; } catch (e) { return ''; } };
const waMail = (m) => { const shown = typeof SHOWN !== 'undefined' && SHOWN[m.id], text = shown ? shown.text : wordsOf(m); return { id: 'mail:' + m.id, title: m.subj || '(no subject)', kind: 'Mail', keep: !shown && !armoredMail(m), blocks: waFlow(text || '') }; };
/** everything of yours that is on this device and that words can be looked for in, one at a time. Mail that is sealed is not opened for it. */
function* waThings() {
  for (const d of D.docs) if (d.kind !== 'sheet' && !d.archived) yield waDoc(d);
  for (const t of D.tb) { const vals = computeTable(t); for (let i = 0; i < t.r.length; i++) yield waRecord(t, t.r[i], vals[i]); }
  for (const f of D.files) { const x = waFileText(f); if (x) yield waFile(f, x); }
  try { for (const m of PIM().mail) if (!armoredMail(m) && wordsOf(m)) yield waMail(m); } catch (e) { /* no mail here */ }
}
/** one of them, by its id, as it is now; null when it is gone or not on this device */
function waThing(id) {
  const [k, rest] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
  if (k === 'doc') { const d = D.docs.find((x) => x.id === rest); return d ? waDoc(d) : null; }
  if (k === 'tb') { const [tb, rid] = rest.split('/'), t = D.tb.find((x) => x.id === tb), i = t ? t.r.findIndex((r) => r.id === rid) : -1; return i < 0 ? null : waRecord(t, t.r[i], computeTable(t)[i]); }
  if (k === 'file') { const f = D.files.find((x) => x.hash === rest), x = f && waFileText(f); return x ? waFile(f, x) : null; }
  if (k === 'mail') { const m = PIM().mail.find((x) => x.id === rest); return m ? waMail(m) : null; }
  return null;
}

/* ---- the word under a click ---- */
/** where in the page's text a point is: { node, offset } */
function waCaret(x, y) { const d = document; if (d.caretPositionFromPoint) { const p = d.caretPositionFromPoint(x, y); return p && p.offsetNode && p.offsetNode.nodeType === 3 ? { node: p.offsetNode, offset: p.offset } : null; } const r = d.caretRangeFromPoint && d.caretRangeFromPoint(x, y); return r && r.startContainer.nodeType === 3 ? { node: r.startContainer, offset: r.startOffset } : null; }
/** the word at a place in a text node, and only when the point is on it: { node, a, b, word } */
function waHit(c, x, y) {
  if (!c) return null; const s = lpWordSpan(c.node.nodeValue, c.offset); if (!s) return null;
  if (x !== undefined) { const r = document.createRange(); r.setStart(c.node, s[0]); r.setEnd(c.node, s[1]); if (![...r.getClientRects()].some((q) => x >= q.left - 3 && x <= q.right + 3 && y >= q.top - 3 && y <= q.bottom + 3)) return null; }
  return { node: c.node, a: s[0], b: s[1], word: c.node.nodeValue.slice(s[0], s[1]) };
}
/** the same word in the text of a block, given which one it is in the element that shows the block: by how much text is before it, else by its count */
function waSame(text, el, hit) {
  const r = document.createRange(); r.setStart(el, 0); r.setEnd(hit.node, hit.a); const before = r.toString(); if (text.startsWith(hit.word, before.length)) return before.length;
  let n = 0; for (let i = before.indexOf(hit.word); i >= 0; i = before.indexOf(hit.word, i + 1)) n++;
  let at = text.indexOf(hit.word); while (n-- > 0 && at >= 0) { const next = text.indexOf(hit.word, at + 1); if (next < 0) break; at = next; }
  return at;
}
const waKeyed = (src, key, at) => { const j = src.blocks.findIndex((b) => b.key === key); return j < 0 || at < 0 ? null : { j, at }; };
/** what a hit in the page belongs to: { src, place: { j, at } | null }. `place` is null for a value that is not words (a number, a date): it has a card of its own word only. */
function waSource(hit) {
  const el = hit.node.parentElement; let e;
  if ((e = el.closest('.pdfwords'))) { const v = VW, w = v && v.words; const f = v && D.files.find((x) => x.hash === v.hash); if (w && f) { const src = { id: 'file:' + f.hash, title: shownName(f.name), kind: 'PDF', keep: true, blocks: w.blocks.map((b) => waBlock(b.text, b)) }, i = Number(el.closest('[data-i]').dataset.i), page = Number(e.dataset.page); const j = src.blocks.findIndex((b) => b.page === page && b.pieces.some((p) => p.i === i)); if (j >= 0) { const p = src.blocks[j].pieces.find((x) => x.i === i); return { src, place: { j, at: p.at + Math.max(0, hit.a - p.skip) } }; } } }
  if ((e = el.closest('.viewer.v-text pre')) && VW) { const f = D.files.find((x) => x.hash === VW.hash); const src = waFile(f, hit.node.nodeValue), j = src.blocks.findIndex((b) => b.map[0].offset <= hit.a && b.map.at(-1).offset >= hit.a); return j < 0 ? null : { src, place: { j, at: src.blocks[j].map.findLastIndex((m) => m.offset <= hit.a) } }; }
  if ((e = el.closest('pre.mbody'))) { const m = PIM().mail.find((x) => x.id === U.mid), src = m && !el.closest('[data-gmail]') && (SHOWN[m.id] ? SHOWN[m.id].text : wordsOf(m)) === hit.node.nodeValue ? waMail(m) : { id: '', title: 'This message', kind: 'Mail', keep: false, blocks: waFlow(hit.node.nodeValue) }; const j = src.blocks.findIndex((b) => b.map[0].offset <= hit.a && b.map.at(-1).offset >= hit.a); return j < 0 ? null : { src, place: { j, at: src.blocks[j].map.findLastIndex((m2) => m2.offset <= hit.a) } }; }
  if ((e = el.closest('[data-c]'))) { const [tb, rid, fid] = e.dataset.c.split('|'), src = waThing('tb:' + tb + '/' + rid); if (src) { const b = src.blocks.find((x) => x.key === fid); return { src, place: b ? waKeyed(src, fid, waSame(b.text, e, hit)) : null }; } }
  const doc = el.closest('#edhost[data-doc]'), blk = doc ? el.closest('[data-id]') : el.closest('.be[data-b]');
  if (blk) { const src = waThing('doc:' + (doc ? doc.dataset.doc : blk.dataset.d)); if (src) { const key = doc ? blk.dataset.id : blk.dataset.b, b = src.blocks.find((x) => x.key === key); if (b) { const p = waKeyed(src, key, waSame(b.text, blk, hit)); if (p) return { src, place: p }; } } }
  // anything else on the screen: the block of text it is in, as it is shown
  const said = el.closest('.ithread .ib > span'), box = said || el.closest('.cbody') || el.closest('.v-md') || el.closest('.pdfwords') || el.closest(EX_BLOCK) || el, flat = mkFlatten(box); if (!flat.text) return null;
  const at = flat.map.findLastIndex((m) => m.ref === hit.node && m.offset <= hit.a), cuts = [0, ...flat.breaks.map((b) => b + 1), flat.text.length + 1], blocks = cuts.slice(1).map((c, i) => waBlock(flat.text.slice(cuts[i], c - 1), { flat, root: box, from: cuts[i] })), j = blocks.findIndex((b) => at >= b.from && at < b.from + b.text.length);
  const file = box.classList.contains('v-md') && VW, f = file && D.files.find((x) => x.hash === VW.hash);
  return j < 0 ? null : { src: { id: f ? 'file:' + f.hash : '', title: f ? shownName(f.name) : said || box.classList.contains('cbody') ? 'This message' : 'This text', kind: f ? 'File' : said ? 'Messages' : box.classList.contains('cbody') ? 'Chat' : 'On this screen', keep: !!f, blocks }, place: { j, at: at - blocks[j].from } };
}
/** the word a text box's caret is on: { src, place, word } */
function waBox(el) {
  const v = String(el.value || ''); let at = 0; try { at = el.selectionStart ?? 0; } catch (e) { /* a box that has no caret: a number, a date */ }
  const s = lpWordSpan(v, at), word = s ? v.slice(s[0], s[1]) : ''; if (!word) return null;
  const note = el.closest('.ned[data-doc]'), row = el.closest('[data-b]'), cell = el.closest('[data-c]');
  if (cell) { const [tb, rid, fid] = cell.dataset.c.split('|'), src = waThing('tb:' + tb + '/' + rid); if (src) { const b = src.blocks.find((x) => x.key === fid); if (b) b.text = v; const j = src.blocks.indexOf(b); return { src, word, place: b ? { j, at: s[0] } : null }; } }
  if (note) { const src = waThing('doc:' + note.dataset.doc), key = el.classList.contains('ned-title') ? 'title' : row && row.dataset.b, b = src && src.blocks.find((x) => x.key === key); if (b) { b.text = v; return { src, word, place: { j: src.blocks.indexOf(b), at: s[0] } }; } if (src && v) { src.blocks.push(waBlock(v, { key })); return { src, word, place: { j: src.blocks.length - 1, at: s[0] } }; } }
  if (el.type === 'password') return null;
  return { src: { id: '', title: 'This text', kind: 'On this screen', keep: false, blocks: [waBlock(v, { box: el })] }, word, place: { j: 0, at: s[0] } };
}

/* ---- reading ---- */
const WA_MEM = new Map();   // hash of a text -> its reading, for this page of the app
let WA_RUN = null, WA_NEXT = null;
async function waHash(text) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)); return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join(''); }
/** Elinor's reading of some blocks: { ok, read } or { ok: false, why }. One runs at a time; of those waiting only the latest is kept, the others end as { dropped }. `of`: whose it is, for letting it go; `keep`: whether it may be kept */
async function waReading(blocks, { of = '', keep = false } = {}) {
  const key = await waHash(lpText(blocks).text), store = keep && of ? prKept() : null, made = (got) => ({ ok: true, read: lpRead(blocks, got, window.KhoraText), got });
  let got = WA_MEM.get(key) || (store && await store.get(key).catch(() => null)); if (got) { WA_MEM.set(key, got); return made(got); }
  if (WA_RUN && WA_RUN.key === key) { const r = await WA_RUN.done; return r.ok ? made(r.got) : r; }
  if (WA_RUN) { if (WA_NEXT) WA_NEXT(false); const mine = await new Promise((yes) => { WA_NEXT = yes; }); if (!mine) return { ok: false, dropped: true, why: null }; if ((got = WA_MEM.get(key))) { waTurn(); return made(got); } }
  const run = { key }; run.done = lpElinor(blocks, { remember: keep }).catch((e) => ({ ok: false, why: { title: 'Elinor did not read this', text: String((e && e.message) || e) } })); WA_RUN = run;
  const r = await run.done; WA_RUN = null; waTurn();
  if (!r.ok) return r;
  WA_MEM.set(key, r.got); if (WA_MEM.size > 40) WA_MEM.delete(WA_MEM.keys().next().value);   // typed gap: a hand-set number held in memory
  if (store) store.put(key, of, r.got).catch(() => {});
  return made(r.got);
}
function waTurn() { const n = WA_NEXT; WA_NEXT = null; if (n) n(true); }
/** the kept reading of a page of the web, and keeping one: for Browse, which asks Elinor itself (browser-ui.mjs) */
const waKept = async (blocks) => { const k = prKept(); return k ? k.get(await waHash(lpText(blocks).text)).catch(() => null) : null; };
const waKeepWeb = async (blocks, got) => { const k = prKept(); if (k) await k.put(await waHash(lpText(blocks).text), 'web', got).catch(() => {}); };
/** a long thing in parts, each whole blocks (a block longer than a part is divided where its sentences end): [[{ ...block, j, from }]], where `j` and `from` say which block and where in it */
function waParts(blocks, size = WA_PART) {
  const out = []; let part = [], n = 0; const push = (b) => { if (part.length && n + b.text.length > size) { out.push(part); part = []; n = 0; } part.push(b); n += b.text.length; };
  blocks.forEach((b, j) => { if (b.text.length <= size || !Intl.Segmenter) return push({ ...b, j, from: 0 }); let from = 0, at = 0; for (const s of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(b.text)) { const end = s.index + s.segment.length; if (end - from > size && at > from) { push({ ...b, text: b.text.slice(from, at), j, from }); from = at; } at = end; } push({ ...b, text: b.text.slice(from), j, from }); });
  if (part.length) out.push(part); return out;
}

/* ---- the panel ---- */
let WA_TURN = 0;
/** open the panel about a word (`place`) of a thing (`src`), or about the thing itself. `whole`: read all of it and not only the part around the word */
async function waAbout(src, place, word = '', whole = false) {
  const me = ++WA_TURN, was = document.activeElement; if (!waHereAlready()) WA_BACK = was;
  const parts = waParts(src.blocks), n = whole || !place ? 0 : Math.max(0, parts.findIndex((p) => p.some((b) => b.j === place.j && place.at >= b.from && place.at < b.from + b.text.length))), blocks = whole ? src.blocks.map((b, j) => ({ ...b, j, from: 0 })) : parts[n] || [];
  const { at } = lpText(blocks), k = place ? blocks.findIndex((b) => b.j === place.j && place.at >= b.from && place.at < b.from + b.text.length) : -1, off = k < 0 ? null : at[k] + place.at - blocks[k].from;
  const pick = place || word ? { k: 'w', v: off, word, around: off === null ? '' : waAround(blocks[k].text, place.at - blocks[k].from) } : null;
  PR = { title: src.title, source: src.kind, url: '', out: false, page: false, live: 'elinor', id: src.id || 'screen', read: null, picked: pick, own: true, src, blocks, place, state: '', part: parts.length > 1 && !whole ? { n: n + 1, of: parts.length, whole: src.blocks.reduce((s, b) => s + b.text.length, 0) < 120000 } : null };   // typed gap: the size the reader takes (elinor-bridge.mjs MAX_CHARS)
  const pr = PR; waPanel(); waFlash(pr, off === null ? null : [off, off + word.length], false);
  if (blocks.length && (off !== null || !word)) {
    const ask = async () => {
      pr.state = 'reading'; pr.began = Date.now(); pr.why = null; if (PR === pr) { waPaint(); lpClock(); }
      const r = await waReading(blocks, { of: src.id, keep: src.keep }); if (r.dropped) return; pr.read = r.ok ? r.read : null; pr.why = r.why || null; pr.state = r.ok ? 'ready' : 'no'; if (r.ok) { pr.mentions = lpMentions(r.read); pr.took = Date.now() - pr.began; waMarks(pr); } if (PR === pr) waPaint();
    };
    pr.again = ask; await ask();
  }
  return me === WA_TURN;
}
/** in Explore, the names of the text clicked are marked where they stand on the screen (marks.js) */
function waMarks(pr) {
  const f = pr.blocks[0] && pr.blocks[0].flat; if (PR !== pr || !f || typeof mkShow !== 'function' || typeof EX_ON === 'undefined' || !EX_ON) return; const { at } = lpText(pr.blocks);
  mkShow(pr.blocks[0].root, f, pr.mentions.map((m) => { let k = at.length - 1; while (k > 0 && at[k] > m.start) k--; const d = pr.src.blocks[pr.blocks[k].j].from + pr.blocks[k].from - at[k]; return { ...m, start: m.start + d, end: m.end + d }; }));
}
const waAround = (text, at) => { if (!Intl.Segmenter) return ''; let hit = ''; for (const s of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(text)) if (at >= s.index && at < s.index + s.segment.length) hit = s.segment.trim(); return hit; };
function waWhole() { if (PR && PR.src) waAbout(PR.src, PR.place, PR.picked ? PR.picked.word : '', true); }
let WA_BACK = null;
const waHereAlready = () => { const p = document.getElementById('ex-panel'); return p && !p.hidden; };
/** a sheet has been opened over the panel: Escape is the sheet's */
const waUnder = () => { const m = document.getElementById('modal'); return !!(m && m.classList.contains('on')) && !document.getElementById('ex-panel').classList.contains('over'); };
function waPanel() {
  const p = exPanel(); p.hidden = false; document.body.classList.add('ex-open'); const m = document.getElementById('modal'); p.classList.toggle('over', !!(m && m.classList.contains('on')));
  p.innerHTML = '<div class="ex-head"><b></b><small></small><button type="button" class="b g" aria-label="Close" onclick="exClose()">' + exIcon('x') + '</button></div><aside id="pr-panel" aria-live="polite" tabindex="-1"></aside>';
  p.querySelector('b').textContent = PR.title; p.querySelector('small').textContent = PR.source; waPaint(); if (typeof browserPlace === 'function') browserPlace();
}
function waPaint() { prRepaint(); }
/** the record's own fields, at the top of a card about something in a table */
function waRecordHtml(pr) { return pr.src && pr.src.record ? '<h4>In this record</h4><dl class="wa-rec">' + pr.src.record.map((x) => '<dt>' + waEsc(x.name) + '</dt><dd>' + waEsc(x.text.length > 240 ? x.text.slice(0, 238) + '\u2026' : x.text) + '</dd>').join('') + '</dl>' : ''; }

/* ---- the word elsewhere: your things, and the dictionary on this computer ---- */
const waSlice = () => new Promise((r) => setTimeout(r, 0));
const waLow = (t) => { const l = t.toLowerCase(); return l.length === t.length ? l : t; };
const waLetter = (c) => c !== undefined && /[\p{L}\p{N}\p{M}]/u.test(c);   // regex-ok: a letter, mark or digit of any script
/** the places a form stands in a text as a whole word: where a letter touches it, the script's own word breaks decide (Thai and Chinese have no spaces) */
function waFind(text, form) {
  const t = waLow(text), f = waLow(form), out = []; if (!f) return out;
  for (let i = t.indexOf(f); i >= 0; i = t.indexOf(f, i + f.length)) {
    const b = i + f.length; if (waLetter(t[i - 1]) || waLetter(t[b])) { if (typeof Intl === 'undefined' || !Intl.Segmenter) continue; const from = Math.max(0, i - 40), cuts = new Set([...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(t.slice(from, b + 40))].flatMap((s) => [from + s.index, from + s.index + s.segment.length])); if (!cuts.has(i) || !cuts.has(b)) continue; }
    out.push(i);
  }
  return out;
}
let WA_MORE = null;   // what the card's word has elsewhere: { key, things, done, dict, why }
async function waLook(key, word, names, here) {
  const me = WA_MORE = { key, things: [], done: false, dict: null, why: '', all: false }, on = () => WA_MORE === me, paint = () => { if (on()) prRepaint(); };
  waDictionary(word, names).then((d) => { if (!on()) return; me.dict = d; paint(); });
  let t = performance.now();
  for (const x of waThings()) {
    if (x.id === here.id && here.src) x.blocks = here.src.blocks;   // as the card has it: a PDF's words are divided by its own page
    const hits = []; x.blocks.forEach((b, j) => { for (const n of names) for (const at of waFind(b.text, n)) if (!hits.some((h) => h.j === j && at < h.at + h.n && h.at < at + n.length)) hits.push({ j, at, n: n.length }); });
    const mine = x.id === here.id ? hits.filter((h) => !here.blocks.some((b) => b.j === h.j && h.at >= b.from && h.at < b.from + b.text.length)) : hits;   // of the thing the card is of, only the parts not read for it
    if (mine.length) me.things.push({ id: x.id, title: x.title, kind: x.kind, own: x.id === here.id, n: mine.length, hits: mine.filter((h, i) => mine.findIndex((o) => o.j === h.j) === i).slice(0, WA_EACH).map((h) => ({ ...h, text: x.blocks[h.j].text, said: '' })), x });
    if (performance.now() - t > 8) { await waSlice(); if (!on()) return; t = performance.now(); }
  }
  // where Elinor has read one of them already, what she took the word to be there
  for (const th of me.things.slice(0, WA_FEW)) { const kept = prKept(); if (!kept || !on()) break; for (const part of waParts(th.x.blocks)) { if (!th.hits.some((h) => part.some((b) => b.j === h.j))) continue; const text = lpText(part), got = WA_MEM.get(await waHash(text.text)) || (await kept.get(await waHash(text.text)).catch(() => null)); if (!got) continue; const R = lpRead(part, got, window.KhoraText); for (const h of th.hits) { const k = part.findIndex((b) => b.j === h.j && h.at >= b.from && h.at < b.from + b.text.length); if (k < 0) continue; const w = lpWho(R, text.at[k] + h.at - part[k].from, ''); if (w.being && w.being.name.length > h.n) h.said = w.being.name; } } }
  for (const th of me.things) delete th.x; me.done = true; paint();
}
/** what the dictionary has for a word: { entries, giver, dated } or { why } */
async function waDictionary(word, names) {
  const ask = (forms) => lpAsk('word', { forms: [...new Set(forms)].filter(Boolean).slice(0, 6) }).catch(() => ({ ok: false, body: {} })), r = await ask([word, word.toLowerCase(), ...names]); if (!r.ok) return { why: lpWhy(r.body).title };
  const got = r.body, have = new Set(got.entries.map((e) => e.code + e.word)), only = got.entries.filter((e) => e.senses.length && e.senses.every((s) => s.of)), of = only.flatMap((e) => e.senses.map((s) => s.of)); if (!of.length) return got;   // "passengers" says only that it is of "passenger": that one's senses come too
  const more = await ask(of); if (more.ok) got.entries = got.entries.concat(more.body.entries.filter((e) => !have.has(e.code + e.word) && only.some((o) => o.code === e.code && o.senses.some((s) => s.of === e.word)))); return got;
}
/** the card's last parts, for its word: drawn as they come */
function waMoreHtml(pr, word, names, R) {
  names = [...new Set(names.filter(Boolean))]; if (!word) word = names[0] || ''; if (!word) return waRecordHtml(pr); const key = pr.id + '|' + word + '|' + names.join('|') + '|' + (pr.part ? pr.part.n : 0);
  if (!WA_MORE || WA_MORE.key !== key) waLook(key, word, names, { id: pr.id, blocks: pr.blocks || [], src: pr.src });
  const small = R && names.length === 1 && waSmall(R, word);   // a word that only joins others is everywhere, and says nothing by it
  return waRecordHtml(pr) + (small ? '' : waElseHtml(WA_MORE)) + waDictHtml(WA_MORE.dict, word, R ? R.code : '');
}
const WA_JOINS = new Set(['DET', 'ADP', 'AUX', 'CCONJ', 'SCONJ', 'PART', 'PRON', 'PUNCT']);   // the reader's own sorts of word (Universal Dependencies) that are a closed set in any language
const waSmall = (R, word) => { const mine = (R.got.words || []).filter((x) => R.text.slice(x[0], x[1]) === word); return mine.length > 0 && mine.every((x) => WA_JOINS.has(x[2])); };
function waElseHtml(m) {
  if (!m.things.length) return m.done ? '' : '<h4>Elsewhere in your things</h4><p class="note" role="status">Looking\u2026</p>';
  const cut = (h) => { const a = Math.max(0, h.at - 60), b = Math.min(h.text.length, h.at + h.n + 90); return (a ? '\u2026' : '') + waEsc(h.text.slice(a, h.at)) + '<b>' + waEsc(h.text.slice(h.at, h.at + h.n)) + '</b>' + waEsc(h.text.slice(h.at + h.n, b)) + (b < h.text.length ? '\u2026' : ''); };
  const list = m.all ? m.things : m.things.slice(0, WA_FEW);
  return '<h4>Elsewhere in your things (' + m.things.length + ')</h4><p class="note">The same word. It may mean something else there.</p>' + list.map((t) => '<div class="wa-t"><b>' + waEsc(t.own ? 'Further on here' : t.title) + '</b> <small>' + waEsc(t.kind) + (t.n > t.hits.length ? ' \u00b7 ' + t.n + ' places' : '') + '</small>' + t.hits.map((h) => '<div class="pr-q" role="button" tabindex="0" data-a="' + waEsc(t.id) + '" onclick="waGo(this.dataset.a,' + h.j + ',' + h.at + ',' + h.n + ')">' + cut(h) + (h.said ? ' <small>there: ' + waEsc(h.said) + '</small>' : '') + '</div>').join('') + '</div>').join('') + (m.things.length > list.length ? '<button class="b" onclick="WA_MORE.all=true;prRepaint()">Show all ' + m.things.length + '</button>' : '');
}
function waDictHtml(d, word, code) {
  const head = '<h4>In the dictionary</h4>'; if (!d) return head + '<p class="note" role="status">Looking\u2026</p>'; if (d.why) return head + '<p class="note">' + waEsc(d.why) + '.</p>';
  if (!d.entries.length) return head + '<p class="note">Nothing for \u201c' + waEsc(word) + '\u201d.</p>';
  const known = d.entries.map((e) => ({ ...e, senses: e.senses.filter((x) => x.of || (x.says || []).some((t) => [...t].some(waLetter))) })).filter((e) => e.senses.length); if (!known.length) return head + '<p class="note">Nothing for \u201c' + waEsc(word) + '\u201d.</p>';
  let own = code; try { own = Intl.getCanonicalLocales(code)[0] || code; } catch (e) { /* as it is */ }   // the reader says "spa", the dictionary "es"
  const mine = known.filter((e) => e.code === code || (own && e.code === own)), others = known.filter((e) => !mine.includes(e)), one = (s) => '<li>' + (s.says || []).map(waEsc).join(' \u203a ') + (s.of ? ' <small>of ' + waEsc(s.of) + '</small>' : '') + '</li>';
  const entry = (e) => '<div class="wa-d"><b>' + waEsc(e.word) + '</b> <small>' + waEsc([e.kind, e.language].filter(Boolean).join(', ')) + '</small><ol>' + e.senses.slice(0, WA_SENSES).map(one).join('') + '</ol>' + (e.senses.length > WA_SENSES ? '<details><summary>' + (e.senses.length - WA_SENSES) + ' more</summary><ol start="' + (WA_SENSES + 1) + '">' + e.senses.slice(WA_SENSES).map(one).join('') + '</ol></details>' : '') + '</div>';
  const first = mine.length ? mine : others, rest = mine.length ? others : [];
  return head + first.map(entry).join('') + (rest.length ? '<details><summary>In other languages (' + rest.length + ')</summary>' + rest.map(entry).join('') + '</details>' : '') + '<p class="note">' + waEsc(d.giver || '') + (d.dated ? ', ' + waEsc(d.dated) : '') + ', kept on this computer.</p>';
}

/* ---- back to the place ---- */
/** the screen's own place for a span of a block of a thing: { range } or { box, a, b }, null when it is not on the screen */
function waWhere(id, b, a, z) {
  const range = (n1, o1, n2, o2) => { const r = document.createRange(); r.setStart(n1, o1); r.setEnd(n2, o2); return { range: r }; }, inEl = (el) => { const f = mkFlatten(el), i = f.text.indexOf(b.text.slice(a, z)), p = f.text.startsWith(b.text.slice(a, z), a) ? a : i; return p < 0 || z <= a ? null : range(f.map[p].ref, f.map[p].offset, f.map[p + z - a - 1].ref, f.map[p + z - a - 1].offset + 1); };
  if (b.box) return b.box.isConnected ? { box: b.box, a, b: z } : null;
  if (b.flat) { const m = b.flat.map, p = m[b.from0 + a], q = m[b.from0 + z - 1]; if (p && q && p.ref.isConnected && q.ref.isConnected) return range(p.ref, p.offset, q.ref, q.offset + 1); if (!id) return null; }
  if (id.startsWith('doc:')) {
    const d = CSS.escape(id.slice(4)), k = CSS.escape(b.key || ''), box = b.key === 'title' ? document.querySelector('.modal.on .ned[data-doc="' + d + '"] .ned-title') : document.querySelector('.modal.on .ned[data-doc="' + d + '"] :is(textarea[data-b="' + k + '"],[data-b="' + k + '"] textarea)');
    if (box) return { box, a, b: z }; const el = document.querySelector('#edhost[data-doc="' + d + '"] [data-id="' + k + '"], .be[data-d="' + d + '"][data-b="' + k + '"]'); return el ? inEl(el) : null;
  }
  if (id.startsWith('tb:')) { const el = document.querySelector('.modal.on [data-c="' + CSS.escape(id.slice(3).split('/').join('|') + '|' + b.key) + '"]') || document.querySelector('[data-c="' + CSS.escape(id.slice(3).split('/').join('|') + '|' + b.key) + '"]'); if (!el) return null; const box = el.querySelector('input,textarea'); return box ? { box, a, b: z } : inEl(el); }
  if (b.pieces) { const box = [...document.querySelectorAll('.pdfpage')].find((p) => Number(p.dataset.i) === b.page); if (!box) return null; const layer = box.querySelector('.pdfwords'); if (!layer) return { box, page: true }; const at = (n) => { const p = [...b.pieces].reverse().find((x) => x.at <= n), s = p && layer.querySelector('[data-i="' + p.i + '"]'); return s && s.firstChild ? [s.firstChild, Math.min(s.firstChild.length, p.skip + n - p.at)] : null; }; const p = at(a), q = at(z - 1); return p && q ? range(p[0], p[1], q[0], Math.min(q[0].length, q[1] + 1)) : null; }
  const md = id.startsWith('file:') && VW && 'file:' + VW.hash === id && document.querySelector('.viewer.v-md'); if (md) { const f = mkFlatten(md), p = f.text.indexOf(b.text.slice(a, z)); return p < 0 || !f.map[p + z - a - 1] ? null : range(f.map[p].ref, f.map[p].offset, f.map[p + z - a - 1].ref, f.map[p + z - a - 1].offset + 1); }
  if (b.map) { const pre = document.querySelector(id.startsWith('file:') ? '.viewer.v-text pre' : 'pre.mbody'), n = pre && pre.firstChild; if (id.startsWith('file:') && (!VW || 'file:' + VW.hash !== id)) return null; return n && b.map[z - 1] && b.map[z - 1].offset < n.length ? range(n, b.map[a].offset, n, b.map[z - 1].offset + 1) : null; }
  return null;
}
/** show a span of the text read, in place: brought into view when `go`, and marked for a moment */
function waFlash(pr, span, go = true) {
  if (!span || !pr.blocks) return false; const { at } = lpText(pr.blocks); let k = at.length - 1; while (k > 0 && at[k] > span[0]) k--; const b = pr.blocks[k]; if (!b) return false;
  const a = span[0] - at[k] + b.from, z = Math.min(b.from + b.text.length, span[1] - at[k] + b.from), whole = pr.src.blocks[b.j];
  return waShow(waWhere(pr.id, { ...whole, from0: whole.from || 0 }, a, z), go);
}
let WA_FADE = 0;
function waShow(w, go) {
  if (!w) return false; const low = matchMedia('(max-width:800px),(max-height:500px) and (pointer:coarse)').matches, el = w.box || w.range.startContainer.parentElement;
  if (w.box) { if (go) el.scrollIntoView({ block: low ? 'start' : 'center' }); if (!w.page && go && !matchMedia('(pointer:coarse)').matches) { try { el.focus({ preventScroll: true }); el.setSelectionRange(w.a, w.b); } catch (e) { /* a box with no selection */ } } if (go) { el.classList.add('wa-on'); setTimeout(() => el.classList.remove('wa-on'), 2600); } return !w.page; }
  if (go) { const r = w.range.getBoundingClientRect(), s = waScroller(el), box = s === document.scrollingElement ? { top: 0, height: innerHeight } : s.getBoundingClientRect(); s.scrollTop += r.top - box.top - box.height * (low ? .12 : .4); }
  if (typeof CSS === 'undefined' || !CSS.highlights) return true;
  CSS.highlights.set('wa-on', new Highlight(w.range)); clearTimeout(WA_FADE); if (go) WA_FADE = setTimeout(() => CSS.highlights.delete('wa-on'), 4000); return true;
}
function waScroller(el) { for (let e = el; e && e !== document.body; e = e.parentElement) { const o = getComputedStyle(e).overflowY; if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight + 2) return e; } return document.scrollingElement; }
/** a statement on the card was pressed: go to its sentence */
async function waJump(i) { const pr = PR, s = pr && pr.read && pr.read.sentences[i]; if (!s) return; const span = [s.offset, s.offset + s.text.length]; if (waFlash(pr, span)) return; if (!pr.src.id || pr.src.kind === 'PDF' && waFlash(pr, span)) return; const b = lpText(pr.blocks).at; let k = b.length - 1; while (k > 0 && b[k] > span[0]) k--; const own = pr.blocks[k]; return waGo(pr.src.id, own.j, own.from + span[0] - b[k], s.text.length, pr.src.blocks[own.j]); }
/** open a thing of yours at a place in it. The card stays. */
async function waGo(id, j, at, n, block) {
  if (PR && PR.page && document.getElementById('pr-layer')?.contains(PR.el)) closeRead();   // a page read over the screen gives way to where you are going
  const pr = PR, src = waThing(id), b = block || (src && src.blocks[j]); if (!b) return;
  const words = b.text.slice(at, at + n), look = () => { let x = b, a = at; if (id.startsWith('file:') && !b.pieces && VW && VW.words) { x = VW.words.blocks.find((w) => w.text.includes(words)); if (!x) return null; a = x.text.indexOf(words); } return waWhere(id, x, a, a + n); };
  if (!waShow(look(), true)) {
    if (id.startsWith('file:') && VW && 'file:' + VW.hash === id) { /* it is open: its page is being drawn */ } else if (id.startsWith('tb:')) { const [tb] = id.slice(3).split('/'); openSrc('tb:' + tb); } else openSrc(id);
    for (let t = 0; t < 60; t++) { await new Promise((r) => setTimeout(r, 100)); if (waShow(look(), true)) break; if (t === 8 && id.startsWith('tb:')) { const [tb, rid] = id.slice(3).split('/'); if (!look()) recordSheet(tb, rid); } }
  }
  if (PR === pr && waHereAlready()) { const m = document.getElementById('modal'); document.getElementById('ex-panel').classList.toggle('over', !!(m && m.classList.contains('on'))); }
}

/* ---- the gestures ---- */
const WA_READ = '.viewer.v-text pre, .viewer.v-md, .pdfwords, pre.mbody, .cmsg .cbody, .ithread .ib > span, .be[contenteditable="false"], .edroot.ed-doc.preview, td.ro[data-c], .fro[data-c]';   // text that is only to be read: a click asks about the word
const WA_LEAVE = 'a, button, summary, label, select, video, audio, [role="button"], #ex-panel, #pr-layer, #bz-layer, #side, #tabbar, #snack';
let WA_TIMER = 0, WA_TOUCH = false;
/** the word at a click, wherever it is: { src, place, word } or null */
function waFrom(e) {
  const el = e.target; if (!el || !el.closest) return null; const box = el.closest('input, textarea'); if (box) return waBox(box);
  const hit = waHit(waCaret(e.clientX, e.clientY), e.clientX, e.clientY); if (!hit) return null; const s = waSource(hit); return s ? { ...s, word: hit.word } : null;
}
function waOpen(f) { if (f) waAbout(f.src, f.place, f.word); }
function waClick(e) {
  if (typeof EX_ON !== 'undefined' && EX_ON) return; clearTimeout(WA_TIMER); if (e.button || !e.target.closest) return;
  if (e.altKey && !e.target.closest('#ex-panel, #pr-layer, #bz-layer')) { const f = waFrom(e); if (f) { e.preventDefault(); e.stopPropagation(); waOpen(f); } return; }
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.detail > 1 || !e.target.closest(WA_READ) || e.target.closest(WA_LEAVE) || String(getSelection())) return;
  const at = { target: e.target, clientX: e.clientX, clientY: e.clientY }; WA_TIMER = setTimeout(() => { if (!String(getSelection()) && at.target.isConnected) waOpen(waFrom(at)); }, WA_WAIT);
}
/** the word the caret or the selection is on, for the keys and for a held word */
function waAtCaret() {
  const a = document.activeElement; if (a && a.matches && a.matches('input, textarea')) return waBox(a);
  const s = getSelection(); if (!s || !s.rangeCount) return null; const r = s.getRangeAt(0); if (r.startContainer.nodeType !== 3 || r.startContainer.parentElement.closest('#ex-panel')) return null;
  const hit = waHit({ node: r.startContainer, offset: r.startOffset }); if (!hit) return null; const f = waSource(hit); return f ? { ...f, word: hit.word } : null;
}
function waKey(e) {
  if (e.key === 'Enter' && e.altKey && !e.ctrlKey && !e.metaKey && !(e.target.closest && e.target.closest('.monaco-editor'))) { const f = waAtCaret(); if (f) { e.preventDefault(); e.stopPropagation(); waOpen(f); const p = document.getElementById('pr-panel'); if (p) p.focus({ preventScroll: true }); } return; }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('#ex-panel, #pr-panel') && e.target.matches('.pr-q[role="button"]')) { e.preventDefault(); e.target.click(); return; }
  if (e.key === 'Escape' && waHereAlready() && !waUnder()) { e.preventDefault(); e.stopPropagation(); exClose(); }
}
/** on a touch screen: a word that is held is selected by the system; a small "About" stands by it */
function waHeld() {
  let c = document.getElementById('wa-about'); const a = document.activeElement, box = a && a.matches && a.matches('textarea, input') && a.selectionStart !== a.selectionEnd, s = getSelection(), f = WA_TOUCH && (box || (s && !s.isCollapsed)) ? waAtCaret() : null;
  if (!f) { if (c) c.hidden = true; return; }
  if (!c) { c = document.createElement('button'); c.id = 'wa-about'; c.type = 'button'; c.className = 'b p'; c.addEventListener('pointerdown', (e) => e.preventDefault()); c.addEventListener('click', () => { const g = c.about; c.hidden = true; if (getSelection()) getSelection().removeAllRanges(); if (document.activeElement) document.activeElement.blur(); waOpen(g); }); document.body.appendChild(c); }
  const q = box ? a.getBoundingClientRect() : s.getRangeAt(0).getBoundingClientRect(); c.about = f; c.textContent = 'About \u201c' + (f.word.length > 24 ? f.word.slice(0, 23) + '\u2026' : f.word) + '\u201d'; c.hidden = false;
  c.style.left = Math.max(8, Math.min(innerWidth - c.offsetWidth - 8, q.left)) + 'px'; c.style.top = Math.min(innerHeight - 60, (box ? Math.min(q.bottom, q.top + 80) : q.bottom) + 14) + 'px';
}
/** readings of things that are no longer here are let go */
function waPrune() { const k = prKept(); if (!k || !D) return; const here = new Set(D.docs.map((d) => 'doc:' + d.id).concat(D.files.map((f) => 'file:' + f.hash))); k.forget((of) => (of.startsWith('doc:') || of.startsWith('file:')) && !here.has(of) || of.startsWith('tb:') && !waThingHere(of)).catch(() => {}); }
const waThingHere = (of) => { const [tb, rid] = of.slice(3).split('/'), t = D.tb.find((x) => x.id === tb); return !!(t && t.r.some((r) => r.id === rid)); };
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('click', waClick, true); document.addEventListener('dblclick', () => clearTimeout(WA_TIMER), true); document.addEventListener('keydown', waKey, true);
  document.addEventListener('pointerdown', (e) => { WA_TOUCH = e.pointerType === 'touch'; }, true); let t = 0; document.addEventListener('selectionchange', () => { if (!WA_TOUCH) return; clearTimeout(t); t = setTimeout(waHeld, 250); });
}
