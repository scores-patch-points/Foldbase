// livepage.js: any page open in Browse, made into a page you can click anywhere, as pageread.js does for a note or an article. Browse (browser-ui.mjs) hands over the page's words in blocks; this asks Elinor, the reader
// installed on this computer, to read them (elinor-bridge.mjs), and draws the page's text with every name where Elinor says it stands, beside a card of what the page says about the word you click. The card (lpCardHtml) is
// the one card there is: wordat.js shows it for a word in your own notes, tables, files and mail.
//
// THE PAGE ITSELF IS NOT TOUCHED. Its words are drawn again here, as text and never as markup, and the page stays as it was in its tab, one press away. Pictures, frames and the page's own scripts do not come along.
// WHOSE READING IT IS is always said. Where Elinor is not on this computer, or not running, or refuses, that is said in words, and no other reader stands in for it.
// WHAT A CLICK IS ON is a place in the text, not a word looked for in it: whatever Elinor says stands there is what the card is about, so two things with one name keep two cards, and "she" opens whoever she is.
// WHAT THE CARD SAYS is only the text's own sentences, each one a click back to where it stands, and what the dictionary and your own things have under that word.
// NOTHING LEAVES THIS COMPUTER. Wikipedia and Wikidata are asked only from their own buttons (wikiprofile.js).
'use strict';

const LP_SENTS = 8;   // typed gap: a hand-set number of sentences listed under each heading of the card, before "Show all"
const lpEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));
const LP_GAP = '\n\n';   // between blocks: the reader ends a sentence at an empty line, so a heading does not run into the next line

/** the text the reader is given: the blocks with an empty line between, and where each begins */
function lpText(blocks) { let text = ''; const at = []; for (const b of blocks) { if (text) text += LP_GAP; at.push(text.length); text += b.text; } return { text, at }; }

/** Elinor's answer as pageread.js holds a reading: { sentences, surfaces, where, admitted, why, gaps, key } and, for each sentence, `spans`: where its names stand by the reader's own places (not by a search for them),
 *  and `block`: which block of the page it is in. A form of a name that two referents share is told apart by the fuller name of the second. The reader's own answer is kept with it (`got`), for the card. */
function lpRead(blocks, got, K) {
  const { text, at: starts } = lpText(blocks), at = starts, sentences = [], cuts = [...at.map((a, i) => [a, a + blocks[i].text.length])];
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
  const names = new Map(got.names.map((n) => [n.ref, n.name]));
  return { sentences, surfaces: [...tally.values()].map((t) => ({ surface: t.surface, mentions: t.mentions, sentences: [...t.in] })).sort((a, b) => b.mentions - a.mentions), where, spans: drawn, admitted, why: new Map(), gaps: [], names, language: got.languageName, code: got.language || '', short: !!got.short, notes: got.gaps || [], blocks, text, starts, got, find,
    key: (s) => String(K && K.diaNorm ? K.diaNorm(s) : s).toLowerCase() };
}

/* ---- what stands at a place ---- */
const lpOver = (a, b) => a[0] < b[1] && b[0] < a[1];
/** everything the text speaks of, as one list: [{ key, ref, name, spans, places, settled }]. `places` has the words that stand for it as well ("she"), each with the word. */
function lpBeings(R) {
  if (R.beings) return R.beings; const g = R.got, by = new Map();
  for (const n of g.names) by.set(n.ref, { key: 'n:' + n.ref, ref: n.ref, name: n.name, named: true, settled: n.settled, spans: n.spans, places: n.spans.map((s) => ({ s })) });
  for (const p of g.pronouns || []) { const o = by.get(p.ref); if (o) o.places.push({ s: p.at, via: R.text.slice(p.at[0], p.at[1]) }); }
  return R.beings = [...by.values(), ...(g.things || []).map((t) => ({ key: 't:' + t.id, ref: null, name: t.word, named: false, settled: true, spans: t.spans, places: t.spans.map((s) => ({ s })) }))];
}
/** the being whose own place is over `at`, the closest-fitting one where there are several: a name before a common word, then the longest */
function lpAt(R, at) {
  let best = null, len = 0, via = '';
  for (const o of lpBeings(R)) for (const p of o.places) if (at >= p.s[0] && at < p.s[1]) { const l = (o.named ? 1e6 : 0) + p.s[1] - p.s[0]; if (l > len) { best = o; len = l; via = p.via || ''; } }
  return best ? { being: best, via } : null;
}
/** what a place is about: { being, via } or, where Elinor leaves a pointing word open, { open: [{ being, belief }], none, word }, or { word } */
function lpWho(R, at, word) {
  const hit = lpAt(R, at); if (hit) return { ...hit, word };
  const m = (R.got.maybe || []).find((x) => at >= x.at[0] && at < x.at[1]); if (!m) return { word };
  const open = []; for (const c of m.could) { const h = lpAt(R, c.at[0]); if (h && !open.some((o) => o.being === h.being)) open.push({ being: h.being, belief: c.belief }); }
  return { word, open, none: m.none };
}
/** the sentences that speak of a being: `said` where a statement is made of it or done to it ({ i, parts: [[from, to]], via }), `also` the others it stands in */
function lpSaid(R, o) {
  const mine = (span) => span && o.places.find((p) => lpOver(p.s, span)), said = new Map();
  for (const role of ['of', 'to']) for (const c of R.got.says || []) { const p = mine(c[role]); if (!p) continue; const i = R.find(p.s[0]); if (i < 0) continue; if (!said.has(i)) said.set(i, { i, of: false, parts: [], via: '' }); const x = said.get(i); if (role === 'of') x.of = true; if (!x.parts.some((q) => q[0] === c.at[0] && q[1] === c.at[1])) x.parts.push(c.at); if (p.via) x.via = p.via; }
  const also = new Map(); for (const p of o.places) { const i = R.find(p.s[0]); if (i >= 0 && !said.has(i) && !also.has(i)) also.set(i, { i, parts: [p.s], via: p.via || '' }); }
  return { said: [...said.values()].sort((a, b) => Number(b.of) - Number(a.of) || a.i - b.i), also: [...also.values()].sort((a, b) => a.i - b.i) };
}
/** what else is with it: first those in one statement with it, then the other names in its sentences: [{ being, n, tied }] */
function lpWith(R, o, rows) {
  const out = new Map(), add = (b, tied) => { if (!b || b === o) return; const x = out.get(b) || { being: b, n: 0, tied: false }; x.n++; x.tied ||= tied; out.set(b, x); };
  for (const c of R.got.says || []) { if (!c.of || !c.to) continue; const a = lpAt(R, c.of[0]), b = lpAt(R, c.to[0]); if (a && b && a.being === o) add(b.being, true); else if (a && b && b.being === o) add(a.being, true); }
  const here = new Set(rows.map((r) => r.i)); for (const b of lpBeings(R)) if (b.named && b !== o) for (const i of new Set(b.places.map((p) => R.find(p.s[0])))) if (here.has(i)) add(b, false);
  return [...out.values()].sort((a, b) => Number(b.tied) - Number(a.tied) || b.n - a.n);
}
/** those Elinor keeps apart from it though a word of theirs is the same: "Ada" and "Ada Lovelace", or two things called by one word, or "Ada" and the "Lovelace" right after it */
function lpNear(R, o) {
  const proper = (s) => (R.got.words || []).some((x) => x[2] === 'PROPN' && lpOver(x, s)), beside = (a, b) => a[1] <= b[0] && a[1] + 2 > b[0] && !R.text.slice(a[1], b[0]).trim() && proper(a) && proper(b);   // two names with nothing between them
  const names = [...new Set([o.name, ...o.spans.map((s) => R.text.slice(s[0], s[1]))])].map(R.key); return lpBeings(R).filter((b) => b !== o && b.spans.some((s) => { const f = R.key(R.text.slice(s[0], s[1])); return names.some((n) => prHas(f, n) || prHas(n, f)) || o.spans.some((m) => beside(s, m) || beside(m, s)); }));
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
    out += '<' + tag + ' data-j="' + j + '"' + (['td', 'th', 'dt', 'dd', 'figcaption'].includes(b.kind) ? ' class="lp-small"' : '') + '>' + inner + lpEsc(b.text.slice(p)) + '</' + tag + '>';
  });
  return out + (list ? '</ul>' : '');
}

/* ---- the card ---- */
const lpBtn = (at, name, n) => '<button class="b" onclick="prPick(\'w\',' + at + ')">' + lpEsc(name) + (n > 1 ? ' <small>' + n + '</small>' : '') + '</button>';
/** a sentence as a row, with the part that is said set off, and the word that stands for the thing named where it is not its name */
function lpRow(R, r) {
  const s = R.sentences[r.i], cuts = r.parts.map(([a, b]) => [Math.max(0, a - s.offset), Math.min(s.text.length, b - s.offset)]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]); let h = '', p = 0;
  for (const [a, b] of cuts) { if (b <= p) continue; const from = Math.max(a, p); h += lpEsc(s.text.slice(p, from)) + '<mark class="lp-said">' + lpEsc(s.text.slice(from, b)) + '</mark>'; p = b; }
  return '<div class="pr-q" role="button" tabindex="0" onclick="prJump(' + r.i + ')">' + h + lpEsc(s.text.slice(p)) + (r.via ? ' <small>\u201c' + lpEsc(r.via) + '\u201d, as Elinor takes it</small>' : '') + '</div>';
}
function lpRows(R, title, rows, k) {
  if (!rows.length) return ''; const all = PR && PR.all, few = all ? rows : rows.slice(0, LP_SENTS);
  return '<h4>' + title + (rows.length > 1 ? ' (' + rows.length + ')' : '') + '</h4>' + few.map((r) => lpRow(R, r)).join('') + (rows.length > few.length ? '<button class="b" onclick="PR.all=true;prRepaint()">Show all ' + rows.length + '</button>' : '');
}
/** the card for a place in the text of `pr`: what stands there, what is said of it, what it is with, what it is kept apart from; then what the dictionary and your own things have (wordat.js) */
function lpCardHtml(pr, pick) {
  const R = pr.read, at = pick.v, all = R ? R.text : pr.blocks ? lpText(pr.blocks).text : '', word = (at !== null && lpWordAt(all, at)) || pick.word || '', around = pick.around || (!R && at !== null && typeof waAround === 'function' ? waAround(all, at) : ''), more = (names) => (typeof waMoreHtml === 'function' ? waMoreHtml(pr, word, names, R) : '');
  if (!R || at === null) return '<h3>' + lpEsc(word) + '</h3>' + (around ? '<p class="lp-around">' + lpEsc(around) + '</p>' : '') + lpStateHtml(pr) + more([word]);
  const w = lpWho(R, at, word), i = R.find(at);
  if (!w.being) {
    const mine = R.key(word), lemma = ((R.got.words || []).find((x) => at >= x[0] && at < x[1]) || [])[3], same = [...new Set((R.got.words || []).filter((x) => R.key(R.text.slice(x[0], x[1])) === mine || (lemma && x[3] === lemma)).map((x) => R.find(x[0])))].filter((n) => n >= 0).map((n) => ({ i: n, parts: (R.got.words || []).filter((x) => R.find(x[0]) === n && (R.key(R.text.slice(x[0], x[1])) === mine || (lemma && x[3] === lemma))).map((x) => [x[0], x[1]]) }));
    const cand = w.open ? (w.open.length ? '<h4>Who or what this could be</h4><p class="note">Elinor has not settled it.</p>' + w.open.map((o) => '<div class="lp-tie">' + lpBtn(o.being.spans[0][0], o.being.name, 0) + ' <small>' + (o.belief >= .5 ? 'likely' : o.belief >= .15 ? 'perhaps' : 'less likely') + '</small></div>').join('') : '<p class="note">Elinor cannot say who or what this is.</p>') : '';   // typed gap: hand-set words for how likely
    return '<h3>' + lpEsc(word) + '</h3>' + cand + lpRows(R, 'Here', same.length && !(typeof waSmall === 'function' && waSmall(R, word)) ? same : i >= 0 ? [{ i, parts: [] }] : []) + more([word]) + lpStateHtml(pr);
  }
  const o = w.being, faces = [...new Set(o.spans.map((s) => R.text.slice(s[0], s[1])))], other = faces.filter((f) => R.key(f) !== R.key(o.name)), { said, also } = lpSaid(R, o), rel = lpWith(R, o, [...said, ...also]), near = lpNear(R, o);
  const label = o.named ? (R.surfaces.find((x) => R.admitted.get(x.surface) === o.ref) || {}).surface : null, P = label ? prProfile(R, label, pr.url ? prStoreRead().filter((p) => p.url !== pr.url) : [], typeof mnApart === 'function' ? mnApart() : new Set()) : null;
  return '<h3>' + lpEsc(o.name) + '</h3>' + (w.via ? '<p class="note">\u201c' + lpEsc(w.via) + '\u201d here, as Elinor takes it. It can be wrong.</p>' : '') + (other.length ? '<p class="note">Also here as ' + lpEsc(other.slice(0, 6).join(', ')) + '</p>' : '') + (o.settled ? '' : '<p class="note">Elinor is not sure this is a name of something.</p>')
    + lpRows(R, 'What is said of it', said) + lpRows(R, said.length ? 'Also mentioned' : 'Where it is mentioned', also)
    + (rel.length ? '<h4>Related</h4>' + rel.slice(0, 12).map((r) => lpBtn(r.being.spans[0][0], r.being.name, 0)).join(' ') : '')
    + (near.length ? '<h4>Kept apart</h4><p class="note">Elinor does not take these to be the same. They may be.</p>' + near.slice(0, LP_SENTS).map((b) => { const n = R.find(b.spans[0][0]); return '<div class="lp-tie">' + lpBtn(b.spans[0][0], b.name, 0) + (n >= 0 ? ' <small>' + lpEsc(lpShort(R.sentences[n].text)) + '</small>' : '') + '</div>'; }).join('') : '')
    + (P && typeof mnFoldHtml === 'function' && o.settled ? mnFoldHtml(P, R) : '') + more([o.name, ...faces])
    + (P && P.elsewhere.length ? '<h4>Also in pages you read before</h4>' + P.elsewhere.map((p) => '<div class="pr-q"' + (p.url ? ' role="button" tabindex="0" data-u="' + lpEsc(p.url) + '" onclick="webGo(this.dataset.u)"' : '') + '>' + lpEsc(p.title) + ' <small>' + lpEsc(p.source) + '</small></div>').join('') : '')
    + (P && typeof canonHtml === 'function' ? lpCanon(P) : '') + (P && pr.out && typeof wpSectionHtml === 'function' ? wpSectionHtml(P, R) : '') + lpStateHtml(pr);
}
/** the repositories on this computer that have the name (explore.js), only where they do */
const lpCanon = (P) => { const h = canonHtml(P), e = EX_CANON.get(exNorm(P.surface)); return e && e.data && e.data.hits.length ? h : ''; };
const lpShort = (t) => (t.length > 90 ? t.slice(0, 88) + '\u2026' : t);
/** the word at a place, by the script's own way of dividing words (Intl.Segmenter), so it holds where words have no spaces between them */
function lpWordSpan(text, at) {
  const from = Math.max(0, at - 80), piece = text.slice(from, at + 80); let last = null;   // typed gap: a hand-set window, longer than any word
  if (typeof Intl === 'undefined' || !Intl.Segmenter) return null;
  for (const x of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(piece)) { const a = from + x.index, b = a + x.segment.length; if (x.isWordLike && at >= a && at < b) return [a, b]; if (x.isWordLike && at === b) last = [a, b]; }
  return last;
}
const lpWordAt = (text, at) => { const s = lpWordSpan(text, at); return s ? text.slice(s[0], s[1]) : ''; };
/** the card's first view, when nothing in the text is picked */
function lpOverHtml(pr) {
  const R = pr.read, rec = typeof waRecordHtml === 'function' ? waRecordHtml(pr) : ''; if (!R) return '<h3>' + lpEsc(pr.title) + '</h3>' + rec + lpStateHtml(pr);
  const top = lpBeings(R).filter((o) => o.named).sort((a, b) => b.places.length - a.places.length).slice(0, 14), rest = lpBeings(R).filter((o) => !o.named && o.places.length > 1).sort((a, b) => b.places.length - a.places.length).slice(0, 8);
  return '<h3>' + lpEsc(pr.title) + '</h3>' + rec + (pr.page ? '<p class="note">Click any word.</p>' : '') + (top.length ? '<h4>Names</h4>' + top.map((o) => lpBtn(o.spans[0][0], o.name, o.places.length)).join(' ') : '') + (rest.length ? '<h4>Things</h4>' + rest.map((o) => lpBtn(o.spans[0][0], o.name, o.places.length)).join(' ') : '') + (typeof cnButtonHtml === 'function' ? '<p>' + cnButtonHtml(R) + '</p>' : '') + lpStateHtml(pr);
}
/** where the reading has got to, or whose it is */
function lpStateHtml(pr) {
  if (pr.read) return '<div class="lp-foot">' + lpFootHtml(pr) + (pr.part ? '<p class="note">Read: the part around your word, ' + pr.part.n + ' of ' + pr.part.of + '. ' + (pr.part.whole ? '<button class="b" onclick="waWhole()">Read all of it</button>' : '') + '</p>' : '') + '</div>';
  if (pr.state === 'no' && pr.why) return '<div class="lp-no"><b>' + lpEsc(pr.why.title) + '</b>' + (pr.why.text ? '<p class="note">' + lpEsc(pr.why.text) + '</p>' : '') + (pr.why.how ? '<pre>' + lpEsc(pr.why.how) + '</pre>' : '') + (pr.again ? '<button class="b" onclick="PR.again()">Try again</button>' : '') + '</div>';
  if (pr.state === 'reading') return '<p class="note lp-wait" role="status"><span class="lp-spin" aria-hidden="true"></span>Elinor is reading. <span id="lp-secs">' + lpTime(Date.now() - pr.began) + '</span></p>';
  return '';
}
/** what is said of the reading as a whole, at the foot of the card's first view */
function lpFootHtml(pr) {
  const R = pr.read;
  const said = { no_word_sorts: 'Elinor could not tell what sort each word is here.', pronoun_presence_no_register: 'Words like \u201cshe\u201d are not followed in this language.', language_not_as_read: 'Some lines are in another language than the page and were read as if they were in the page\u2019s.', one_stem_for_names: 'More than one language is on this page; names were read in the main one only.' }, less = ['no_morphology', 'no_dotted_prior', 'no_punctuation_prior'];
  return '<p class="note"><b>Read by Elinor</b> on this computer' + (R.language ? ' as ' + lpEsc(R.language) : '') + '.</p>' + (R.short ? '<p class="note">There is too little text here for Elinor to tell what is what.</p>' : '')
    + (R.notes.some((g) => less.includes(g.gap)) ? '<p class="note">Elinor has less to go on in this language than in English, so expect more to be missed.</p>' : '') + R.notes.filter((g) => !less.includes(g.gap)).map((g) => '<p class="note">' + lpEsc(said[g.gap] || 'Not done: ' + g.gap.split('_').join(' ')) + '</p>').join('');
}

/** why a page was not read, in words: { title, text, how } from the bridge's own code. `how`: the command that gets or starts Elinor, where that is what is missing. */
function lpWhy(e) {
  const g = e.gap || '', here = e.home ? ' (' + e.home + ')' : '';
  if (g === 'away') return { title: 'Elinor reads on your computer', text: 'Open Foldbase on the computer she is installed on to see what is said of this. Nothing was sent.', how: '' };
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
/** whether the server behind this page is on this computer. Text is handed to nothing else. */
const lpHere = () => typeof location === 'undefined' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
async function lpAsk(path, body, signal) {
  if (!lpHere()) return { ok: false, body: { gap: 'away' } };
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
/** make this reading the one the card is about (PR) and draw it. `job`: { page: { title, url, blocks }, read, by: 'elinor', remember, picked, scroll } */
function lpShow(el, job) {
  const old = document.getElementById('pr-layer'); if (old && !old.contains(el)) { old.hidden = true; old.innerHTML = ''; } const side = document.getElementById('ex-panel'); if (side && !side.hidden) { exClose(); side.innerHTML = ''; }   // one card on the screen, whichever way it was opened
  const { page, read } = job; let host = page.url || page.source || ''; try { host = new URL(page.url).host; } catch (e) { /* shown as it is */ }
  const was = PR && PR.job && PR.job.page === page ? PR : null;   // the reading came while a word was open: the card stays on it
  PR = { title: page.title || host, source: host, url: page.url || '', read, picked: job.picked || null, out: !!(page.url || page.out), page: true, id: page.id || prId(page.url || page.title), live: job.by || 'elinor', job, part: null, state: read ? 'ready' : job.state || 'reading', began: job.began || Date.now(), why: job.why || null, all: !!(was && was.all) };
  const mine = PR; PR.el = el; for (const t of ['pointerdown', 'focusin']) el.addEventListener(t, () => { if (PR !== mine && mine.el.contains(art)) PR = mine; }, true);   // a word opened elsewhere has the card until this page is touched again
  PR.mentions = read ? lpMentions(read) : []; PR.blocks = page.blocks.map((b, j) => ({ ...b, j, from: 0 }));
  el.innerHTML = '<div class="pr-body"><article id="pr-text" class="lp-text">' + lpHtml(page.blocks, read) + '</article><aside id="pr-panel" aria-live="polite">' + prPanelHtml(PR.picked) + '</aside></div>';
  const art = el.querySelector('#pr-text'); art.scrollTop = job.scroll || 0; art.addEventListener('scroll', () => { job.scroll = art.scrollTop; }, { passive: true });
  const { at } = lpText(page.blocks);
  art.addEventListener('click', (e) => { const sel = window.getSelection && String(window.getSelection()); if (sel || typeof waCaret !== 'function') return; const c = waCaret(e.clientX, e.clientY), b = c && c.node.parentElement && c.node.parentElement.closest('[data-j]'); if (!b || !art.contains(b)) return; const r = document.createRange(); r.setStart(b, 0); r.setEnd(c.node, c.offset); const span = lpWordSpan(lpText(page.blocks).text, at[Number(b.dataset.j)] + r.toString().length); if (span) prPick('w', span[0]); });
  art.addEventListener('keydown', (e) => { const m = e.target.closest && e.target.closest('.pr-m'); if ((e.key === 'Enter' || e.key === ' ') && m) { prPick('n', m.dataset.n); e.preventDefault(); } });
  if (!read && PR.state === 'reading') lpClock();
}
/** the seconds of a reading under way, counted on the card without drawing it again */
let LP_CLOCK = 0;
function lpClock() { clearInterval(LP_CLOCK); LP_CLOCK = setInterval(() => { if (!PR || PR.state !== 'reading') return clearInterval(LP_CLOCK); const s = document.getElementById('lp-secs'); if (s) s.textContent = lpTime(Date.now() - PR.began); }, 1000); }
/** the names of a reading by where they stand, as marks.js and mentions.js take them */
function lpMentions(R) { return R.spans.flatMap((l, i) => l.map((x) => ({ surface: x.surface, start: R.sentences[i].offset + x.start, end: R.sentences[i].offset + x.end, referent: R.admitted.get(x.surface) || null, sentence: i, inside: x.inside || [] }))); }
/** the reading is put away: the card belongs to nothing on the screen */
function lpHide(el) { el.innerHTML = ''; if (typeof PR !== 'undefined' && PR && PR.page) PR = null; }
/** remember the names of a page, so another page can say it has them too; never for a page that is not to be remembered */
function lpRemember(job) { if (job.remember && job.read) { let host = job.page.url; try { host = new URL(job.page.url).host; } catch (e) { /* as it is */ } prRemember(job.page.title || host, host, job.read, false, job.page.url); } }
/** forget the pages read in Browse: here, and in the reader's own log */
async function lpForget() { prForget((p) => !!p.url); const k = prKept(); if (k) await k.forget((of) => of === 'web').catch(() => {}); await lpAsk('forget', {}); }
if (typeof window !== 'undefined') window.LivePage = { text: lpText, read: (b, g) => lpRead(b, g, window.KhoraText), html: lpHtml, elinor: lpElinor, show: lpShow, hide: lpHide, remember: lpRemember, forget: lpForget, kept: (b) => waKept(b), keep: (b, g) => waKeepWeb(b, g), time: lpTime };
