// pageread.js: a page you can click anywhere, the way an encyclopedia page is. Every sentence of the text is clickable; every name the reader found in it is marked; a click opens a panel beside the text with
// what is known about it: where else on the page it appears, what it appears with, the pages read before that also have it, and what the reader says it cannot yet do.
//
// WHO READS. A text opened as a page (openRead), a page in Browse and a word you click anywhere are read by Elinor on this computer (livepage.js), and the card is hers. The functions here that take the vendored reader (prRead,
// prBegin) are not behind any button: Wikipedia's candidates are compared with its names (wikiprofile.js), and the marks, sayings and map are tested over it.
//
// THE READING IS THE READER'S. Sentences, names and referents come from the vendored reader (vendor/khora-text.js, loaded as window.KhoraText), the same one the rest of the suite uses; nothing here decides what a
// name or a referent is. The reader is careful: it admits a referent only on evidence, and it says what it did not do (pronouns and descriptions are not yet bound to anything). The panel shows both, so a name that
// is marked but not admitted is shown as "a name seen N times", never as more. This page adds only the aligning of the reader's strings with the text they came from (a plain search for a string the reader gave),
// and the remembering of what was read, on this device.
//
// WHAT IT READS FROM. A document or note of yours, or the text of a Wikipedia article (asked for by title, so that title is sent to wikipedia.org when you press Enter on it, once: the answer is kept on this device
// by webcache.js, so reading it again asks nothing, and an article read stays available to Ask, which can then answer from it and cite it). The text of any other web page can
// only come from a host that can read a page: in the desktop app's Browse it does (livepage.js), and that page is read by Elinor and shown with this same card.
//
// The reading, the marking and the remembering are plain functions of what they are given and are tested without a page; the glue reads the page's own names when called.
'use strict';

const PR_ASK = 3;    // typed gap: a hand-set number of the pages read most recently that a question can be asked of
const PR_NAMES = 12;   // typed gap: a hand-set number of names listed in the panel's first view
const PR_SENTS = 8;    // typed gap: a hand-set number of sentences listed there
const PR_KEEP = 60;   // typed gap: a hand-set number of pages remembered, so the store cannot grow without end

/** where each sentence begins in `text`: a plain search for the sentence the reader gave, starting at the reader's own offset (never before the end of the one found before it; the offset can stand a character early after white space), then from that end. null where it is not found. */
function prAlign(text, sentences) {
  const t = String(text || ''); let end = 0; const out = [];
  for (const s of sentences) {
    const w = String(s.text || ''); let i = w ? t.indexOf(w, Math.max(end, Number(s.offset) || 0)) : -1;
    if (i < 0 && w) i = t.indexOf(w, end);
    if (i < 0) { out.push(null); continue; }
    out.push(i); end = i + w.length;
  }
  return out;
}
/** the sentences cut again at the page's own block boundaries (`breaks`: the offsets in the text where one block of the screen ended and the next began). TYPED GAP, upstream: the reader's splitSentences does not end a sentence at a line break or a block boundary, so a heading with no full stop runs into the next line and the names come out glued ("Sets Sail Some"); the page knows where its blocks end, so it says so here, until the reader does. */
function prCut(text, sentences, breaks) {
  if (!breaks || !breaks.length) return sentences;
  const at = prAlign(text, sentences), out = [];
  sentences.forEach((s, i) => {
    if (at[i] === null) { out.push({ ...s, order: out.length }); return; }
    let from = at[i]; const end = at[i] + s.text.length;
    for (const c of [...breaks.filter((b) => b > from && b < end), end]) { const piece = text.slice(from, c); if (piece.trim()) out.push({ text: piece, offset: from, order: out.length }); from = c + 1; }
  });
  return out;
}
/** read a text through the reader: { sentences [{ text, offset, order }], surfaces [{ surface, mentions, sentences }], where (for each sentence, the surfaces in it), admitted (surface -> referent id), gaps } */
function prRead(text, K, breaks) {
  const sentences = prCut(String(text || ''), K.splitSentences(String(text || '')), breaks), surfaces = K.extractSurfaces(sentences), found = surfaces.map((s) => s.surface);
  const where = sentences.map((s) => found.filter((f) => prHas(s.text, f)));
  const d = K.discoverReferents(surfaces), admitted = new Map();
  for (const e of d.events || []) if (e.type === 'DEF.admit') admitted.set(e.surface, e.referent_id);
  for (const e of d.events || []) if (e.type !== 'DEF.admit' && e.surface && e.referent_id) admitted.set(e.surface, e.referent_id);   // other names the reader bound to a referent
  const why = new Map(); for (const e of d.events || []) if (e.surface && e.provenance) why.set(e.surface, { basis: e.provenance.basis || '', tier: e.provenance.tier || '', giver: e.provenance.giver || '' });   // what the reader gave as its reason for each binding
  return { sentences, surfaces, where, admitted, why, gaps: (d.gaps || []).map((g) => ({ reason: g.reason, referent: g.referent, detail: g.detail })), key: (s) => String(K.diaNorm ? K.diaNorm(s) : s).toLowerCase() };
}
/** whether a surface the reader gave is in a sentence, as a whole word or phrase: a plain search, with a letter on either side ruling it out */
function prAt(sentence, surface, from = 0) {
  if (!surface) return -1;   // nothing is nowhere: a sign that is no letter has an empty normal form
  for (let i = sentence.indexOf(surface, from); i >= 0; i = sentence.indexOf(surface, i + 1)) {
    const before = sentence[i - 1], after = sentence[i + surface.length], letter = (c) => c !== undefined && c.toLowerCase() !== c.toUpperCase();   // a letter is a character with two cases or a digit
    const digit = (c) => c !== undefined && c >= '0' && c <= '9';
    if (!(letter(before) || digit(before)) && !(letter(after) || digit(after))) return i;
  }
  return -1;
}
const prHas = (sentence, surface) => prAt(sentence, surface) >= 0;
/** the places in a sentence where the surfaces the reader gave stand, none overlapping another: [{ start, end, surface, inside }]. Where two overlap, a name the reader admitted as a referent wins over one it did not, and then the longer wins; a shorter name wholly inside the winner is kept in `inside`, so it is not lost. */
function prSpans(sentence, surfaces, admitted) {
  const rank = (s) => (admitted && admitted.has && admitted.has(s) ? 1 : 0), all = [];
  for (const s of surfaces) for (let i = prAt(sentence, s); i >= 0; i = prAt(sentence, s, i + s.length)) all.push({ start: i, end: i + s.length, surface: s });
  all.sort((a, b) => rank(b.surface) - rank(a.surface) || (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const kept = [];
  for (const x of all) { if (!kept.some((k) => x.start < k.end && x.end > k.start)) kept.push({ ...x, inside: [] }); }
  for (const x of all) { const w = kept.find((k) => k !== x && x.start >= k.start && x.end <= k.end && (x.start !== k.start || x.end !== k.end) && x.surface !== k.surface); if (w && !w.inside.includes(x.surface)) w.inside.push(x.surface); }
  return kept.sort((a, b) => a.start - b.start);
}
/** a sentence cut into plain and marked parts: [{ text, surface? }]. Which name wins where two overlap is prSpans's rule. */
function prMarks(sentence, surfaces, admitted) {
  const out = []; let at = 0;
  for (const x of prSpans(sentence, surfaces, admitted)) { if (x.start > at) out.push({ text: sentence.slice(at, x.start) }); out.push({ text: sentence.slice(x.start, x.end), surface: x.surface }); at = x.end; }
  if (at < sentence.length) out.push({ text: sentence.slice(at) });
  return out;
}
/** the panel's first view when no page is beside it (explore): the names the reader found, the ones it admitted as referents first, and the sentences, each one a click */
function prFirstView(R) {
  const adm = R.surfaces.filter((x) => R.admitted.has(x.surface)), rest = R.surfaces.filter((x) => !R.admitted.has(x.surface)).sort((a, b) => b.mentions - a.mentions);
  const chip = (x) => '<button class="b" onclick="prPick(\'n\',this.dataset.n)" data-n="' + prEsc(x.surface) + '">' + prEsc(x.surface) + (x.mentions > 1 ? ' <small>' + x.mentions + '</small>' : '') + '</button>';
  return (adm.length ? '<h4>Referents the reader admitted</h4>' + adm.slice(0, PR_NAMES).map(chip).join(' ') : '') + (rest.length ? '<h4>Other names</h4>' + rest.slice(0, PR_NAMES).map(chip).join(' ') : '')
    + (R.sentences.length ? '<h4>Sentences</h4>' + R.sentences.slice(0, PR_SENTS).map((x, i) => '<div class="pr-q" role="button" tabindex="0" onclick="prPick(\'s\',' + i + ')">' + prEsc(x.text.slice(0, 160)) + '</div>').join('') + (R.sentences.length > PR_SENTS ? '<p class="note">and ' + (R.sentences.length - PR_SENTS) + ' more</p>' : '') : '<p class="note">Nothing here to read.</p>');
}
/** everything the panel says about one surface: how the reader treats it, where it is, what it is with, and the reader's own gaps */
function prProfile(read, surface, others = [], apart = new Set()) {
  const k = read.key(surface), id = read.admitted.get(surface) || null, boundId = typeof wpBound === 'function' && wpBound(k) ? wpBound(k).id : null;   // an item you confirmed this name is
  const bound = id ? [...read.admitted].filter(([, v]) => v === id).map(([s]) => s) : [surface];   // every name the reader bound to this referent
  const isApart = (s) => !!id && s !== surface && apart.has(id + '|' + read.key(s)), names = bound.filter((s) => !isApart(s));   // less the ones you said are not the same (mentions.js keeps those entries)
  const nameSet = new Set(names), at = []; read.sentences.forEach((s, i) => { if (read.where[i].some((f) => nameSet.has(f))) at.push(i); });
  const withCount = new Map(); for (const i of at) for (const f of read.where[i]) if (!nameSet.has(f)) withCount.set(f, (withCount.get(f) || 0) + 1);
  const seen = (read.surfaces.find((s) => s.surface === surface) || {}).mentions || at.length;
  return {
    surface, referent: id, names, apart: bound.filter(isApart), mentions: seen, sentences: at, with: [...withCount].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, n]) => ({ name, n })),
    elsewhere: others.filter((p) => p.keys.includes(k) || (boundId && (p.bound || []).includes(boundId))).map((p) => ({ title: p.title, source: p.source, ...(p.url ? { url: p.url } : {}), via: p.keys.includes(k) ? 'name' : 'confirmed' })), gaps: id ? read.gaps.filter((g) => g.referent === id) : [],
  };
}

/* ---- what was read before, on this device ---- */
/** a short name for a page's address in Ask's sources (letters and digits only, so a citation of it can be written and read back): from the title, the same on every device */
function prId(title) { let h = 0x811c9dc5; for (const c of String(title)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return 'p' + h.toString(36); }
const PR_TEXT = new Map();   // id -> { title, text }: the text of pages read from outside, held so that Ask, which asks in a moment and not later, can have it
/** the pages read from outside, as passages Ask can answer from and cite: one passage for each line, addressed page:<id>.<line> */
function prAskPassages() {
  const out = [];
  for (const [id, p] of [...PR_TEXT].slice(-PR_ASK)) String(p.text).split('\n').map((t) => t.trim()).filter(Boolean).slice(0, 400).forEach((t, i) => out.push({ addr: 'page:' + id + '.' + (i + 1), kind: 'page', title: p.title, text: t }));   // a line is where the text's own layout ends a paragraph
  return out;
}
/** after a reload: bring back the text of the pages read from outside, from what is kept, so Ask has them again */
async function prWarm() { await prLoad(); for (const p of prStoreRead().filter((x) => x.out && x.id).slice(-PR_ASK)) { if (PR_TEXT.has(p.id)) continue; const text = await webKept('page:' + p.id); if (text) PR_TEXT.set(p.id, { title: p.title, text }); } }
let PR_MEM = [];   // the pages remembered: kept in this Foldbase's own sealed store (readings.mjs), and only for this page of the app where there is none
function prStoreRead() { return PR_MEM; }
const prKept = () => (typeof ENGINE !== 'undefined' && ENGINE && ENGINE.readings) || null;
function prSave(all) { PR_MEM = all; const k = prKept(); if (k) k.keepNote('pages', all).catch(() => {}); }
/** bring back what was remembered; the plain copy an older version kept in the browser is removed */
async function prLoad() { try { localStorage.removeItem('eodb-reads'); localStorage.removeItem('eodb-binds'); } catch (e) { /* no storage */ } const k = prKept(); if (!k) return; const v = await k.note('pages').catch(() => null); if (Array.isArray(v)) PR_MEM = v; if (typeof wpLoad === 'function') await wpLoad(k); if (typeof waPrune === 'function') waPrune(); }
/** remember a page's names (their normal forms) so another page can say it has them too; the same page again replaces itself, and the oldest go past the cap */
function prRemember(title, source, read, out = false, url = '') {
  const keys = [...new Set(read.surfaces.map((s) => read.key(s.surface)))], all = prStoreRead().filter((p) => (url ? p.url !== url : !(p.title === title && p.source === source)));
  all.push({ title: String(title).slice(0, 120), source: String(source).slice(0, 120), keys, at: Date.now(), id: prId(title), out: !!out, bound: typeof wpBoundIds === 'function' ? wpBoundIds(keys) : [], ...(url ? { url: String(url) } : {}) }); while (all.length > PR_KEEP) all.shift();
  prSave(all);
}

/** forget the remembered pages that `which` says yes to */
function prForget(which) { prSave(prStoreRead().filter((p) => !which(p))); }

/* ---- the page ---- */
let PR = null;   // { title, source, read, picked }
const prEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
function prHtml(read) {
  return read.sentences.map((s, i) => '<span class="pr-s" data-i="' + i + '" tabindex="0" role="button" onclick="prPick(\'s\',' + i + ')" onkeydown="if(event.key===\'Enter\')prPick(\'s\',' + i + ')">'
    + prMarks(s.text, read.where[i], read.admitted).map((p) => (p.surface ? '<mark class="pr-m' + (read.admitted.has(p.surface) ? ' ref' : '') + '" onclick="event.stopPropagation();prPick(\'n\',this.dataset.n)" data-n="' + prEsc(p.surface) + '">' + prEsc(p.text) + '</mark>' : prEsc(p.text))).join('') + '</span> ').join('');
}
function prPanelHtml(pick) {
  if (PR.live) {   // Elinor's card (livepage.js)
    if (!pick) return lpOverHtml(PR);
    if (pick.k === 'w') return lpCardHtml(PR, pick);
    if (pick.k === 'n') { const at = prPlaceOf(pick.v); return at === null ? lpOverHtml(PR) : lpCardHtml(PR, { k: 'w', v: at }); }
    return lpCardHtml(PR, { k: 'w', v: PR.read.sentences[pick.v].offset });
  }
  const R = PR.read, others = prStoreRead().filter((p) => (PR.url ? p.url !== PR.url : !(p.title === PR.title && p.source === PR.source)));
  if (!pick) return '<h3>' + prEsc(PR.title) + '</h3>' + (PR.page ? '<p class="note">Click any sentence, or a marked name, to see what is known about it.</p>' : prFirstView(R)) + '<p class="note">'+ R.sentences.length + ' sentences, ' + R.surfaces.length + ' names seen.</p>' + (typeof cnButtonHtml === 'function' ? cnButtonHtml(R) : '') + (typeof pnStatusHtml === 'function' ? pnStatusHtml(PR) : '') + prGaps(R.gaps);
  if (pick.k === 's') {
    const i = pick.v, names = R.where[i], s = R.sentences[i];
    return '<h3>Sentence ' + (i + 1) + '</h3><p>' + prEsc(s.text) + '</p>' + (names.length ? '<h4>Names in it</h4>' + names.map((n) => '<button class="b" onclick="prPick(\'n\',this.dataset.n)" data-n="' + prEsc(n) + '">' + prEsc(n) + '</button>').join(' ') : '<p class="note">The reader found no name in this sentence.</p>') + (typeof pnSentenceHtml === 'function' ? pnSentenceHtml(PR, i) : '');
  }
  const P = prProfile(R, pick.v, others, typeof mnApart === 'function' ? mnApart() : new Set());
  return '<h3>' + prEsc(P.surface) + '</h3><p class="note">' + (P.referent ? 'A referent the reader admitted: ' + prEsc(P.names.join(', ')) : 'A name seen ' + P.mentions + (P.mentions === 1 ? ' time' : ' times') + '. The reader has not admitted it as a referent yet.') + '</p>'
    + (typeof mnFoldHtml === 'function' ? mnFoldHtml(P, R) : '')
    + '<h4>On this page (' + P.sentences.length + ')</h4>' + P.sentences.slice(0, PR.all ? undefined : 8).map((i) => '<div class="pr-q" role="button" tabindex="0" onclick="prJump(' + i + ')">' + prEsc(R.sentences[i].text.slice(0, 160)) + prAddr(i, P.names) + '</div>').join('') + (P.sentences.length > 8 && !PR.all ? '<button class="b" onclick="PR.all=true;prRepaint()">Show all ' + P.sentences.length + '</button>' : '')
    + (P.with.length ? '<h4>Seen with</h4>' + P.with.slice(0, 10).map((w) => '<button class="b" onclick="prPick(\'n\',this.dataset.n)" data-n="' + prEsc(w.name) + '">' + prEsc(w.name) + ' <small>' + w.n + '</small></button>').join(' ') : '')
    + (typeof cnButtonHtml === 'function' ? cnButtonHtml(R) : '')
    + (typeof wpSectionHtml === 'function' ? wpSectionHtml(P, R) : '')
    + (typeof canonHtml === 'function' ? canonHtml(P) : '')
    + (P.elsewhere.length ? '<h4>Also in pages you read before</h4>' + P.elsewhere.map((p) => '<div class="pr-q"' + (p.url ? ' role="button" tabindex="0" data-u="' + prEsc(p.url) + '" onclick="webGo(this.dataset.u)"' : '') + '>' + prEsc(p.title) + ' <small>' + prEsc(p.source) + (p.via === 'confirmed' ? ' \u00b7 same item, as you confirmed' : '') + '</small></div>').join('') : '')
    + prGaps(P.gaps);
}
/** where a name the reading marks first stands in the text, or null; and the name marked at a place */
const prPlaceOf = (name) => { const i = PR.read ? PR.read.spans.findIndex((l) => l.some((x) => x.surface === name)) : -1; return i < 0 ? null : PR.read.sentences[i].offset + PR.read.spans[i].find((x) => x.surface === name).start; };
const prNameAt = (at) => { if (!PR.read || at === null) return null; const h = lpAt(PR.read, at); return h && h.being.named ? [...PR.read.admitted].find(([, r]) => r === h.being.ref)?.[0] || null : null; };
/** the name the card is about, whichever way it was picked */
const prPicked = () => (!PR || !PR.picked ? null : PR.picked.k === 'n' ? PR.picked.v : PR.picked.k === 'w' ? prNameAt(PR.picked.v) : null);
/** the address of the first mention of any of these names in sentence i, as a small tag (nothing where the sentence has no span): source:start-end in the text it was read from */
const prAddr = (i, names) => { const m = ((PR && PR.mentions) || []).find((x) => x.sentence === i && (names.includes(x.surface) || (x.inside || []).some((n) => names.includes(n)))); return m && typeof mnAddr === 'function' ? ' <small class="pr-addr">' + prEsc(mnAddr(m)) + '</small>' : ''; };
const prGaps = (gaps) => (gaps.length ? '<h4>What the reader cannot do yet</h4>' + [...new Set(gaps.map((g) => String(g.reason || '').split('_').join(' ')))].map((g) => '<p class="note">' + prEsc(g) + '</p>').join('') : '');
/** open the reading of a text as a page. `source` says where the text came from, shown beside the title. */
/** read a text and make it what the panel is about (PR): the reader, the remembered page, Panini's reading where this computer has it. False when it cannot be read. It is behind no button: Elinor reads what is opened. */
function prBegin(title, text, source, { out = false, page = false, id = '', breaks = null } = {}) {
  if (!window.KhoraText) { alert('The reader is not loaded in this page, so nothing can be read.'); return false; }
  let read; try { read = prRead(text, window.KhoraText, breaks); } catch (e) { alert('The reader could not read this: ' + (e && e.message || e)); return false; }
  PR = { title, source, read, picked: null, out, page, id: String(id || prId(title)) }; prRemember(title, source, read, out);
  PR.mentions = typeof mnMentions === 'function' ? mnMentions(read, String(text), PR.id) : [];   // where each name stands in this text (mentions.js)
  if (typeof prPaniniStart === 'function') prPaniniStart(PR, String(text));   // Panini's reading, where this computer has it
  if (out) { PR_TEXT.set(prId(title), { title, text: String(text) }); webKeep('page:' + prId(title), text); }
  return true;
}
/** open a text as a page you can click anywhere, read by Elinor. `source` says where the text came from, shown beside the title; `out`: it came from outside, so it may be looked up there and is remembered. */
let PR_JOB = null;
async function openRead(title, text, source, { out = false, id = '', blocks = null, keep = true } = {}) {
  let layer = document.getElementById('pr-layer'); if (!layer) { layer = document.createElement('div'); layer.id = 'pr-layer'; document.body.append(layer); }
  layer.hidden = false;
  layer.innerHTML = '<div class="pr-head"><button class="b g" aria-label="Close" onclick="closeRead()">' + ic('arrow-left') + '</button><b>' + prEsc(title) + '</b><small>' + prEsc(source) + '</small></div><div id="pr-hold"></div>';
  if (out) { PR_TEXT.set(prId(title), { title, text: String(text) }); webKeep('page:' + prId(title), text); }
  const page = { title, source, out, url: '', id: String(id || prId(title)), blocks: (blocks || String(text).split('\n').map((t) => ({ kind: 'p', text: t.trim() }))).filter((b) => b.text) };
  const job = PR_JOB = { page, read: null, by: 'elinor', state: 'reading', began: Date.now(), why: null }, draw = () => { const h = document.getElementById('pr-hold'); if (!h || PR_JOB !== job || layer.hidden) return; lpShow(h, job); PR.again = go; };
  const go = async () => { Object.assign(job, { state: 'reading', began: Date.now(), why: null }); draw(); const r = await waReading(page.blocks, { of: out ? 'web' : page.id, keep }); job.read = r.ok ? r.read : null; job.why = r.why || null; job.state = r.ok ? 'ready' : 'no'; if (out && r.ok) prRemember(title, source, r.read, true); draw(); };
  return go();
}
/** the card's own place: beside the page it is of, or in the side panel */
const prPane = () => (PR && PR.live && !PR.page ? document.querySelector('#ex-panel #pr-panel') : PR && PR.el ? PR.el.querySelector('#pr-panel') : document.getElementById('pr-panel'));
/** draw the panel again for what is picked: after something asynchronous finishes */
function prRepaint() { const e = prPane(); if (e && PR) { const at = e.scrollTop; e.innerHTML = prPanelHtml(PR.picked); e.scrollTop = at; } if (typeof cnSync === 'function') cnSync(); }
function closeRead() { PR_JOB = null; const l = document.getElementById('pr-layer'); if (l) { l.hidden = true; l.innerHTML = ''; } }
function prPick(kind, v) { if (!PR) return; PR.all = false; PR.picked = { k: kind, v: kind === 'n' ? v : Number(v) }; if (PR.job) PR.job.picked = PR.picked; const pane = prPane(); if (pane) { pane.innerHTML = prPanelHtml(PR.picked); pane.scrollTop = 0; } document.querySelectorAll('#pr-text .pr-s.on').forEach((e) => e.classList.remove('on')); if (kind === 's') { const e = document.querySelector('#pr-text .pr-s[data-i="' + v + '"]'); if (e) e.classList.add('on'); } if (typeof mkSync === 'function') mkSync(); if (typeof cnSync === 'function') cnSync(); }
function prJump(i) {
  if (PR && PR.live) { if (PR.job && PR.job.jump) return PR.job.jump(PR.read.sentences[i]); if (!PR.page) return waJump(i); document.querySelectorAll('#pr-text .pr-s.on').forEach((x) => x.classList.remove('on')); const at = document.querySelector('#pr-text .pr-s[data-i="' + Number(i) + '"]'); if (at) { at.classList.add('on'); at.scrollIntoView({ block: 'center' }); } return; }   // the card stays as it is
  const e = document.querySelector('#pr-text .pr-s[data-i="' + i + '"]'); if (e) { e.scrollIntoView({ block: 'center' }); prPick('s', i); } else prPick('s', i); }   // with no page beside the panel (explore), the sentence is shown in the panel
/** the plain text of a Wikipedia article, asked for by title through the cache (the API allows a page to ask: no proxy, nothing else sent) */
async function prWikipedia(title) {
  const u = 'https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exsectionformat=plain&redirects=1&format=json&origin=*&titles=' + encodeURIComponent(title);
  const got = await webGet(u, { as: 'json', age: WEB_AGE.article }), j = got.data, page = Object.values((j.query && j.query.pages) || {})[0];
  if (!page || page.missing !== undefined || !page.extract) throw new Error('there is no article called "' + title + '"');
  return { title: page.title, text: page.extract, from: got.from, at: got.at };
}
async function readWikipedia(title) { try { const a = await prWikipedia(title); openRead(a.title, a.text, 'en.wikipedia.org' + (a.from === 'cache-older' ? ', a copy kept on this device from ' + new Date(a.at).toLocaleDateString() : a.from === 'cache' ? ', kept on this device' : ''), { out: true }); } catch (e) { alert('Could not read it: ' + (e && e.message || e)); } }
