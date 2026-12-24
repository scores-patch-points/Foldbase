// livepage.js: any page open in Browse, made into a page you can click anywhere, as pageread.js does for a note or an article. Browse (browser-ui.mjs) hands over the page's words in blocks; this asks Elinor, the reader
// installed on this computer, to read them (elinor-bridge.mjs), and draws the page's text with every name where Elinor says it stands, beside a card of what the page says about the one you click.
//
// THE PAGE ITSELF IS NOT TOUCHED. Its words are drawn again here, as text and never as markup, and the page stays as it was in its tab, one press away. Pictures, frames and the page's own scripts do not come along.
// WHOSE READING IT IS is always said. Elinor's reading is shown only when Elinor made it, whole. Where Elinor is not on this computer, or not running, or refuses, that is said in words, and the small reader that comes with
// Foldbase is offered under its own name ("the simple reader").
// WHAT THE CARD SAYS is only the page's own sentences, each one a click back to where it stands: where the name is, where a word like "she" stands for it (as Elinor takes it), and what the page has it doing with another.
// NOTHING LEAVES THIS COMPUTER. Wikipedia and Wikidata are asked only from their own buttons (wikiprofile.js).
'use strict';

const LP_SENTS = 8;   // typed gap: a hand-set number of sentences listed under each heading of the card, before "Show all"
const lpEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
const LP_GAP = '\n\n';   // between blocks: the reader ends a sentence at an empty line, so a heading does not run into the next line

/** the text the reader is given: the blocks with an empty line between, and where each begins */
function lpText(blocks) { let text = ''; const at = []; for (const b of blocks) { if (text) text += LP_GAP; at.push(text.length); text += b.text; } return { text, at }; }

/** Elinor's answer as pageread.js holds a reading: { sentences, surfaces, where, admitted, why, gaps, key } and, for each sentence, `spans`: where its names stand by the reader's own places (not by a search for them),
 *  and `block`: which block of the page it is in. A form of a name that two referents share is told apart by the fuller name of the second. `stands`: ref -> sentences where a pronoun stands for it. `does`: what the page has it doing. */
function lpRead(blocks, got, K) {
  const { text, at } = lpText(blocks), sentences = [], cuts = [...at.map((a, i) => [a, a + blocks[i].text.length])];
  let bi = 0;
  for (const [a, b] of got.sentences) {   // a sentence never runs over the end of a block
    while (bi < cuts.length - 1 && cuts[bi][1] <= a) bi++;
    for (let j = bi; j < cuts.length && cuts[j][0] < b; j++) { const s = Math.max(a, cuts[j][0]), e = Math.min(b, cuts[j][1]); if (text.slice(s, e).trim()) sentences.push({ text: text.slice(s, e), offset: s, order: sentences.length, block: j }); }
  }
  const find = (p) => { let lo = 0, hi = sentences.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1, s = sentences[m]; if (p < s.offset) hi = m - 1; else if (p >= s.offset + s.text.length) lo = m + 1; else return m; } return -1; };
  const admitted = new Map(), owner = new Map(), spans = sentences.map(() => []), tally = new Map();
  for (const n of [...got.names].sort((x, y) => Number(y.settled) - Number(x.settled) || y.spans.length - x.spans.length)) for (const [a, b] of n.spans) {
    const i = find(a); if (i < 0 || b > sentences[i].offset + sentences[i].text.length) continue;
    const face = text.slice(a, b), held = owner.get(face); if (held === undefined) owner.set(face, n.ref);
    const label = held === undefined || held === n.ref ? face : face + ' (' + (n.name === face ? 'another' : n.name) + ')';
    if (n.settled) admitted.set(label, n.ref);
    spans[i].push({ start: a - sentences[i].offset, end: b - sentences[i].offset, surface: label, ref: n.ref });
    const t = tally.get(label) || { surface: label, mentions: 0, in: new Set() }; t.mentions++; t.in.add(i); tally.set(label, t);
  }
  const where = spans.map((s) => [...new Set(s.map((x) => x.surface))]);
  // drawn: where two names overlap, the longer one, with the shorter kept inside it (as pageread.js does)
  const drawn = spans.map((s) => { const kept = []; for (const x of [...s].sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start)) { const over = kept.find((k) => x.start < k.end && x.end > k.start); if (!over) kept.push({ ...x, inside: [] }); else if (x.surface !== over.surface && !over.inside.includes(x.surface)) over.inside.push(x.surface); } return kept.sort((a, b) => a.start - b.start); });
  const stands = new Map(); for (const p of got.pronouns) { const i = find(p.at[0]); if (i < 0) continue; if (!stands.has(p.ref)) stands.set(p.ref, []); stands.get(p.ref).push({ i, word: text.slice(p.at[0], p.at[1]) }); }
  const does = got.does.map((d) => ({ ref: d.ref, to: d.to, i: find(d.at[0]), text: text.slice(d.at[0], d.at[1]) })).filter((d) => d.i >= 0);
  const names = new Map(got.names.map((n) => [n.ref, n.name]));
  return { sentences, surfaces: [...tally.values()].map((t) => ({ surface: t.surface, mentions: t.mentions, sentences: [...t.in] })).sort((a, b) => b.mentions - a.mentions), where, spans: drawn, admitted, why: new Map(), gaps: [], names, stands, does, language: got.languageName, short: !!got.short, notes: got.gaps || [], blocks,
    key: (s) => String(K && K.diaNorm ? K.diaNorm(s) : s).toLowerCase() };
}
/** the simple reader's reading in the same shape, so one drawing serves both: its sentences cut at the page's blocks, its names found by pageread.js */
function lpSimple(blocks, K) {
  const { text, at } = lpText(blocks), all = [];
  blocks.forEach((b, j) => { for (const s of prCut(b.text, K.splitSentences(b.text), [])) all.push({ ...s, j }); });
  const base = prRead(text, { ...K, splitSentences: () => all.map((s, order) => ({ text: s.text, offset: at[s.j] + (Number(s.offset) || 0), order })) }), where = prAlign(text, base.sentences);
  base.sentences.forEach((s, i) => { s.block = all[i].j; s.offset = where[i] === null ? at[all[i].j] : where[i]; });
  return { ...base, blocks, spans: base.sentences.map((s, i) => prSpans(s.text, base.where[i], base.admitted)), names: new Map(), stands: new Map(), does: [], language: '', notes: [] };
}

const LP_TAG = { h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h5', h6: 'h6', li: 'li', blockquote: 'blockquote', pre: 'pre' };
/** the page's text. With no reading yet, only its blocks; with one, every sentence a click and every name marked. All of it text: nothing a page says can become markup. */
function lpHtml(blocks, read) {
  const { at } = lpText(blocks), bySent = new Map(); if (read) read.sentences.forEach((s, i) => { if (!bySent.has(s.block)) bySent.set(s.block, []); bySent.get(s.block).push(i); });
  const sent = (i) => { const s = read.sentences[i]; let h = '', p = 0; for (const x of read.spans[i]) { h += lpEsc(s.text.slice(p, x.start)) + '<mark class="pr-m' + (read.admitted.has(x.surface) ? ' ref' : '') + '" role="button" tabindex="0" data-n="' + lpEsc(x.surface) + '">' + lpEsc(s.text.slice(x.start, x.end)) + '</mark>'; p = x.end; } return '<span class="pr-s" data-i="' + i + '">' + h + lpEsc(s.text.slice(p)) + '</span>'; };
  let out = '', list = false;
  blocks.forEach((b, j) => {
    const tag = LP_TAG[b.kind] || 'p'; if ((tag === 'li') !== list) { out += list ? '</ul>' : '<ul>'; list = !list; }
    let inner = '', p = 0; for (const i of bySent.get(j) || []) { const s = read.sentences[i], a = s.offset - at[j]; inner += lpEsc(b.text.slice(p, a)) + sent(i); p = a + s.text.length; }
    out += '<' + tag + (['td', 'th', 'dt', 'dd', 'figcaption'].includes(b.kind) ? ' class="lp-small"' : '') + '>' + inner + lpEsc(b.text.slice(p)) + '</' + tag + '>';
  });
  return out + (list ? '</ul>' : '');
}

/** the card's own parts for a name, under its sentences: who it is with in one statement, and where a pronoun stands for it */
function lpNameHtml(P, R) {
  const refs = new Set(P.names.map((n) => R.admitted.get(n)).filter(Boolean)); if (!refs.size) return '';
  const row = (i, text) => '<div class="pr-q" role="button" tabindex="0" onclick="prJump(' + i + ')">' + lpEsc(text) + '</div>';
  const ties = R.does.filter((d) => d.to && (refs.has(d.ref) !== refs.has(d.to))), others = new Map();
  for (const d of ties) { const o = refs.has(d.ref) ? d.to : d.ref; if (!others.has(o)) others.set(o, []); others.get(o).push(d); }
  const stands = [...refs].flatMap((r) => R.stands.get(r) || []), seen = new Set(P.sentences), more = stands.filter((s) => !seen.has(s.i) && seen.add(s.i)), words = [...new Set(more.map((s) => s.word.toLowerCase()))].slice(0, 4);
  // on a long page the reader often keeps the forms of one name apart ("Ada", "Lovelace", "Ada Lovelace"): the ones that hold this name, or are held in it, are offered beside it and not joined
  const near = R.surfaces.filter((s) => R.admitted.has(s.surface) && !refs.has(R.admitted.get(s.surface)) && P.names.some((n) => prHas(s.surface, n) || prHas(n, s.surface))).slice(0, LP_SENTS);
  return (near.length ? '<h4>Close to this name</h4><p class="note">Elinor keeps these apart. They may be the same or not.</p>' + near.map((s) => '<button class="b" onclick="prPick(\'n\',this.dataset.n)" data-n="' + lpEsc(s.surface) + '">' + lpEsc(s.surface) + ' <small>' + s.mentions + '</small></button>').join(' ') : '')
    + (others.size ? '<h4>In one statement with</h4>' + [...others].map(([o, l]) => '<div class="lp-tie"><button class="b" onclick="prPick(\'n\',this.dataset.n)" data-n="' + lpEsc(R.names.get(o) || '') + '">' + lpEsc(R.names.get(o) || '') + '</button>' + l.slice(0, 3).map((d) => row(d.i, R.sentences[d.i].text)).join('') + '</div>').join('') : '')
    + (more.length ? '<h4>Where \u201c' + lpEsc(words.join('\u201d, \u201c')) + '\u201d stands for it (' + more.length + ')</h4><p class="note">As Elinor takes it. It can be wrong.</p>' + more.slice(0, LP_SENTS).map((s) => row(s.i, R.sentences[s.i].text)).join('') + (more.length > LP_SENTS ? '<p class="note">and ' + (more.length - LP_SENTS) + ' more</p>' : '') : '');
}
/** your own notes and documents that have the name in them, by the same whole-word rule as everywhere here: [{ id, title, text }] */
function lpNotes(names, docs) {
  const out = [];
  for (const d of docs || []) { if (d.archived) continue; for (const b of d.blocks || []) { const x = String(b.x || ''), n = names.find((m) => prHas(x, m)); if (n) { const i = prAt(x, n); out.push({ id: d.id, title: d.title || 'Untitled', text: (i > 60 ? '\u2026' : '') + x.slice(Math.max(0, i - 60), i + 100) }); break; } } }
  return out;
}
function lpNotesHtml(P) {
  let docs = []; try { docs = D.docs; } catch (e) { return ''; }
  const l = lpNotes(P.names, docs); if (!l.length) return '';
  return '<h4>In your notes and documents</h4>' + l.slice(0, LP_SENTS).map((x) => '<div class="pr-q" role="button" tabindex="0" data-a="doc:' + lpEsc(x.id) + '" onclick="openSrc(this.dataset.a)"><b>' + lpEsc(x.title) + '</b><br>' + lpEsc(x.text) + '</div>').join('') + (l.length > LP_SENTS ? '<p class="note">and ' + (l.length - LP_SENTS) + ' more</p>' : '');
}
/** what is said of the reading as a whole, at the foot of the card's first view */
function lpFootHtml(pr) {
  const R = pr.read; if (pr.live !== 'elinor') return '<p class="note"><b>Read by the simple reader</b>, not by Elinor. It finds names by how they are written, and misses and mistakes more.</p>';
  const said = { language_not_as_read: 'Some lines are in another language than the page and were read as if they were in the page\u2019s.', one_stem_for_names: 'More than one language is on this page; names were read in the main one only.' }, less = ['no_morphology', 'no_dotted_prior', 'no_punctuation_prior'];
  return '<p class="note"><b>Read by Elinor</b> on this computer' + (R.language ? ', in ' + lpEsc(R.language) : '') + '.</p>' + (R.short ? '<p class="note">The page is too short for Elinor to tell its names.</p>' : '')
    + (R.notes.some((g) => less.includes(g.gap)) ? '<p class="note">Elinor has less to go on in this language than in English, so expect more names missed.</p>' : '') + R.notes.filter((g) => !less.includes(g.gap)).map((g) => '<p class="note">' + lpEsc(said[g.gap] || 'Not done: ' + g.gap.split('_').join(' ')) + '</p>').join('');
}

/** why a page was not read, in words: { title, text, how } from the bridge's own code. `how`: the command that gets or starts Elinor, where that is what is missing. */
function lpWhy(e) {
  const g = e.gap || '', here = e.home ? ' (' + e.home + ')' : '';
  if (g === 'nobridge') return { title: 'Elinor cannot be asked from here', text: 'This part of Foldbase\u2019s own server is not answering. Close Foldbase and open it again.', how: '' };
  if (g === 'none') return { title: 'Elinor is not on this computer', text: 'Elinor is the reader that finds the names on a page and what is said of them. It is a separate program, and it cannot be downloaded yet.', how: '' };
  if (g === 'not_started') return { title: 'Elinor is not running', text: 'It is installed' + here + '. Start it in Terminal, then try again:', how: 'node start.mjs' };
  if (g === 'dictionary') return { title: 'Elinor\u2019s dictionary is not answering', text: 'Elinor reads nothing without its dictionary: ' + (e.why || e.error || '') + '. Start Elinor again' + here + ', then try again:', how: 'node start.mjs' };
  if (g === 'broken') return { title: 'Elinor could not be used', text: 'There is an install' + here + ', but ' + (e.why || e.error || '') + '.', how: '' };
  return { TOO_LONG: { title: 'This page is too long', text: 'It is longer than one reading takes, and a part of a page is not read as if it were the whole.' }, LANGUAGE: { title: 'Elinor could not tell the language', text: 'It does not read a page as English because it does not know better.' },
    TOO_SLOW: { title: 'It took too long', text: 'The reading was stopped. This computer may be busy.' }, EMPTY: { title: 'There is no text here to read', text: 'The page has no text in it that can be taken: it may be pictures, or drawn by an app.' } }[e.code] || { title: 'Elinor did not read this page', text: String(e.error || 'It gave no reason.') };
}
const lpTime = (ms) => { const s = Math.max(1, Math.round(ms / 1000)); return s < 90 ? s + (s === 1 ? ' second' : ' seconds') : Math.round(s / 60) + ' minutes'; };

/* ---- asking ---- */
async function lpAsk(path, body, signal) {
  let r; try { r = await fetch('./elinor/' + path, body === undefined ? { cache: 'no-store', signal } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }); } catch (e) { if (signal && signal.aborted) throw e; return { ok: false, body: { gap: 'nobridge' } }; }
  let j = {}; try { j = await r.json(); } catch (e) { /* not an answer of ours */ }
  return { ok: r.ok, body: r.status === 404 || r.status === 401 || r.status === 403 ? { gap: 'nobridge' } : j };
}
/** read a page through Elinor: { ok: true, got } or { ok: false, why }. The state is asked first, so what is missing is said before any text is handed over. */
async function lpElinor(blocks, { remember, signal, onState } = {}) {
  const st = (await lpAsk('state', undefined, signal)).body; if (!st.ready) return { ok: false, why: lpWhy(st) };
  if (onState) onState(st);
  const r = await lpAsk('read', { text: lpText(blocks).text, remember: !!remember }, signal);
  return r.ok ? { ok: true, got: r.body.read, from: r.body.from } : { ok: false, why: lpWhy({ ...st, ...r.body }) };
}

/* ---- the view: one at a time, in the element Browse gives ---- */
/** make this reading the one the card is about (PR) and draw it. `job`: { page: { title, url, blocks }, read, by: 'elinor' | 'simple', remember, picked, scroll } */
function lpShow(el, job) {
  const old = document.getElementById('pr-layer'); if (old) { old.hidden = true; old.innerHTML = ''; }   // one card on the screen, whichever way it was opened
  const { page, read } = job; let host = page.url; try { host = new URL(page.url).host; } catch (e) { /* shown as it is */ }
  if (!read) { PR = null; el.innerHTML = '<div class="pr-body"><article id="pr-text" class="lp-text">' + lpHtml(page.blocks, null) + '</article><aside id="pr-panel"><h3>' + lpEsc(page.title || host) + '</h3><p class="note">The page\u2019s own words are here to read now. The names become clickable when the reading is done.</p></aside></div>'; const a = el.querySelector('#pr-text'); a.scrollTop = job.scroll || 0; a.addEventListener('scroll', () => { job.scroll = a.scrollTop; }, { passive: true }); return; }
  PR = { title: page.title || host, source: host, url: page.url, read, picked: job.picked || null, out: false, page: true, id: prId(page.url), live: job.by, job };
  PR.mentions = [];
  el.innerHTML = '<div class="pr-body"><article id="pr-text" class="lp-text">' + lpHtml(page.blocks, read) + '</article><aside id="pr-panel" aria-live="polite">' + prPanelHtml(PR.picked) + '</aside></div>';
  const art = el.querySelector('#pr-text'); art.scrollTop = job.scroll || 0; art.addEventListener('scroll', () => { job.scroll = art.scrollTop; }, { passive: true });
  const pick = (t) => { const m = t.closest && t.closest('.pr-m'); if (m) { prPick('n', m.dataset.n); return true; } const s = t.closest && t.closest('.pr-s'); if (s) { prPick('s', s.dataset.i); return true; } return false; };
  art.addEventListener('click', (e) => { const sel = window.getSelection && String(window.getSelection()); if (!sel) pick(e.target); });
  art.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && pick(e.target)) e.preventDefault(); });
}
/** the reading is put away: the card belongs to nothing on the screen */
function lpHide(el) { el.innerHTML = ''; if (typeof PR !== 'undefined' && PR && PR.live) PR = null; }
/** remember the names of a page, so another page can say it has them too; never for a page that is not to be remembered */
function lpRemember(job) { if (job.remember && job.read) { let host = job.page.url; try { host = new URL(job.page.url).host; } catch (e) { /* as it is */ } prRemember(job.page.title || host, host, job.read, false, job.page.url); } }
/** forget the pages read in Browse: here, and in the reader's own log */
async function lpForget() { prForget((p) => !!p.url); await lpAsk('forget', {}); }
if (typeof window !== 'undefined') window.LivePage = { text: lpText, read: (b, g) => lpRead(b, g, window.KhoraText), simple: (b) => (window.KhoraText ? lpSimple(b, window.KhoraText) : null), html: lpHtml, elinor: lpElinor, show: lpShow, hide: lpHide, remember: lpRemember, forget: lpForget, time: lpTime };
