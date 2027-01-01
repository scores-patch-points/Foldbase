// livepage.js: any page open in Browse, made into a page you can click anywhere, as pageread.js does for a note or an article. Browse (browser-ui.mjs) hands over the page's words in blocks; this asks Elinor, the reader
// installed on this computer, to read them (elinor-bridge.mjs), and draws the page's text with every name where Elinor says it stands, beside a card of what the page says about the word you click. The card (lpCardHtml) is
// the one card there is: wordat.js shows it for a word in your own notes, tables, files and mail.
//
// THE PAGE ITSELF IS NOT TOUCHED. In Browse it stays on the screen as its own site drew it, with the names marked on it by the host (desktop/page-live.cjs) and only the card drawn here, beside it. A text with no page of its
// own (a file, an article) is drawn here, as text and never as markup.
// WHAT A PAGE IS FOR. Where that can be told (pagekinds.js) the card opens with it, in the page's own words, laid out as you like that kind of page.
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
function lpCardHtml(pr, pick) { return (pr.job && pr.job.jump ? '<p><button class="b" onclick="lpBack()">\u2039 Back</button></p>' : '') + lpCountHtml(pr, pick.v) + lpWordCard(pr, pick); }
/** a number clicked on a page whose amounts can change: say what you want it to be, and the rest follows ("serves 8", "makes 12", "3 eggs"). Which number that is, is yours to say: no word for serving is looked for. */
function lpCountHtml(pr, at) { const R = pr.read, x = R && pr.job && pr.job.jump && typeof at === 'number' && pkCan(R).times && pkNumberAt(R, at); return x ? '<p><label>Make this <input type="number" class="lp-to" min="0.1" step="any" value="' + Number((x.lo * lpSet(pr).times).toFixed(3)) + '" onchange="lpBase(' + at + ',this.value)"> and change the amounts to match</label></p>' : ''; }
function lpWordCard(pr, pick) {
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
/** what the page is for (pagekinds.js), in its own words, laid out as you like its kind: the controls its kind has, then its parts. Each step is a click back to where it stands. */
function lpOfferHtml(pr) {
  const R = pr.read, K = pkKind(R); if (!K.key) return ''; const job = pr.job || {}, S = lpSet(pr), L = S.layout, can = pkCan(R), ticks = job.ticks || new Set();
  const say = (p, r) => pkAmounts(R, p, r, { times: S.times, measure: L.measure, every: true }).map((x) => (x.was === undefined && x.now === undefined ? lpEsc(x.text) : x.now === undefined ? '<span class="lp-changed" title="The page says ' + lpEsc(x.was) + '">' + lpEsc(x.text) + '</span>' : lpAmountHtml(x))).join('');
  let n = 0; const go = (r) => ' role="button" tabindex="0" onclick="prJump(' + Math.max(0, R.find(r[0])) + ')"', tick = (p, r) => '<label class="lp-need"><input type="checkbox" onchange="lpTick(' + r[0] + ',this.checked)"' + (ticks.has(r[0]) ? ' checked' : '') + '><span>' + say(p, r) + '</span></label>';
  const row = (p) => { if (p.kind === 'head') { n = 0; return '<h4>' + say(p, p.rows[0]) + '</h4>'; } return p.look === 'ticks' ? p.rows.map((r) => tick(p, r)).join('') : '<div class="lp-look-' + p.look + '">' + p.rows.map((r) => '<div class="pr-q lp-' + p.kind + '-row"' + go(r) + '>' + (p.look === 'numbered' ? '<b>' + ++n + '.</b> ' : '') + say(p, r) + '</div>').join('') + '</div>'; };
  const bar = (S.base ? '<span class="lp-base">' + lpBaseHtml(R, S) + '</span>' : '') + (can.times ? '<span class="lp-times" role="group" aria-label="How much"><button class="b" aria-label="Less" onclick="lpTimes(-1)">\u2212</button><input type="number" min="0.1" step="any" aria-label="Times as much" value="' + Number(S.times.toFixed(3)) + '" onchange="lpTimes(0,this.value)"><span aria-hidden="true">\u00d7</span><button class="b" aria-label="More" onclick="lpTimes(1)">+</button></span>' : '')
    + (can.measure ? '<select aria-label="Measures" onchange="lpChange({measure:this.value})">' + [['page', 'Page\u2019s measures'], ['metric', 'Metric'], ['us', 'US']].map(([v, t]) => '<option value="' + v + '"' + (L.measure === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>' : '') + '<button class="b" aria-expanded="' + !!job.making + '" onclick="lpMaking()">Layout</button>';
  const offer = S.offered ? '<p class="note">You made a layout that may suit this page. <button class="b" onclick="lpUse(this.dataset.id)" data-id="' + lpEsc(S.offered.id) + '">Use \u201c' + lpEsc(S.offered.name) + '\u201d</button></p>' : L.id ? '<p class="note">Your layout \u201c' + lpEsc(L.name) + '\u201d. <button class="b" onclick="lpNotHere()">Not for this page</button></p>' : '';
  return '<section class="lp-offer lp-size-' + L.size + '"><div class="lp-bar">' + bar + '</div>' + (job.making ? lpMakerHtml(pr, S, can) : '') + offer + pkLaid(R, L).map(row).join('') + '</section><p class="note">Elinor took this to be what the page is for. <button class="b" onclick="lpWhyOpen()">Why, and what is wrong</button></p>';
}
/** your own layout, made by changing this one: only what the page's kind has */
const LP_PART = { need: 'What is needed', step: 'The steps', head: 'Headings', text: 'Other words' }, LP_LOOK = { ticks: 'Boxes to tick', plain: 'Plain', columns: 'Two columns', numbered: 'Numbered', small: 'Small' };
function lpMakerHtml(pr, S, can) {
  const L = S.layout, pick = (label, on, list, v) => '<label class="lp-opt"><span>' + label + '</span><select onchange="' + on + '">' + list.map(([k, t]) => '<option value="' + k + '"' + (k === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label>';
  return '<div class="lp-maker">' + (can.parts.includes('need') ? pick('Order', 'lpChange({order:this.value})', [['page', 'As on the page'], ['needs-first', 'What is needed first'], ['steps-first', 'Steps first']], L.order) : '')
    + can.parts.map((k) => pick(LP_PART[k], "lpLook('" + k + "',this.value)", [...PK_LOOKS[k].map((x) => [x, LP_LOOK[x]]), ['hide', 'Leave out']], L.hide.includes(k) ? 'hide' : L.looks[k] || 'plain')).join('') + pick('Size', 'lpChange({size:this.value})', [['normal', 'Normal'], ['large', 'Large, to read from afar']], L.size)
    + '<label class="lp-opt"><span>Name</span><input id="lp-name" maxlength="60" value="' + lpEsc(L.id ? L.name : '') + '" placeholder="My layout"></label><p><button class="b" onclick="lpSave()">' + (L.id ? 'Save' : 'Save for pages like this') + '</button>' + (S.all.length ? pick('Others', 'lpUse(this.value)', [['', 'As on the page'], ...S.all.map((l) => [lpEsc(l.id), lpEsc(l.name)])], L.id) : '') + '</p></div>';
}
/** what is set for this page: how much, and which layout. Found once, then kept with the page's tab. */
function lpSet(pr) {
  const job = pr.job || {}; if (job.set) return job.set; const all = lpLayouts().filter((l) => l.kind === pkKind(pr.read).key), c = pkChoose(pr.read, all, lpRead0('pages', []));
  return job.set = { times: 1, all, layout: c.sure ? c.layout : pkLayout(PK_PLAIN), offered: c.sure ? null : c.layout, why: c.why };
}
// kept with the browser's own settings (browser-ui.mjs hands over where): your layouts, the word-forms of the pages of a kind you read, and the faults you found
let LP_KEEP = null; const lpRead0 = (k, d) => { try { return (LP_KEEP && JSON.parse(LP_KEEP.get('bz-elinor-' + k) || 'null')) || d; } catch { return d; } }, lpPut = (k, v) => { if (LP_KEEP) LP_KEEP.set('bz-elinor-' + k, JSON.stringify(v)); };
const lpLayouts = () => lpRead0('layouts', []).map(pkLayout);
const lpHere1 = (pr) => ({ title: pr.title, words: pkWords(pr.read) });
/** an amount you can click and type over: everything else changes with it */
const lpAmountHtml = (x) => '<button class="lp-amount' + (x.was === undefined ? '' : ' lp-changed') + '" title="' + (x.was === undefined ? '' : 'The page says ' + lpEsc(x.was) + '. ') + 'Click to change" onclick="lpAmount(event,' + x.now + ')">' + lpEsc(x.text) + '</button>';
/** the number on the page you go by, in its own words, as it is now */
function lpBaseHtml(R, S) { const { j, lo, start, end } = S.base, t = R.blocks[j].text, now = lo * S.times, a = Math.max(0, start - 30), z = Math.min(t.length, end + 30); return lpEsc((a ? '\u2026' : '') + t.slice(a, start)) + lpAmountHtml({ now, text: pkWrite(now, false, pkTongue(R)), ...(S.times === 1 ? {} : { was: t.slice(start, end) }) }) + lpEsc(t.slice(end, z) + (z < t.length ? '\u2026' : '')); }   // typed gap: a hand-set width of the words round it
function lpAmount(e, now) { e.preventDefault(); e.stopPropagation(); const b = e.currentTarget, i = document.createElement('input'); i.type = 'number'; i.min = '0.1'; i.step = 'any'; i.className = 'lp-to'; i.value = Number(now.toFixed(3)); i.setAttribute('aria-label', 'How much'); let done = false; const end = (ok) => { if (done) return; done = true; if (ok && Number(i.value) !== Number(now.toFixed(3))) lpTimes(0, lpSet(PR).times * Number(i.value) / now); else prRepaint(); }; i.onclick = (x) => { x.preventDefault(); x.stopPropagation(); }; i.onkeydown = (x) => { x.stopPropagation(); if (x.key === 'Enter') end(true); if (x.key === 'Escape') end(false); }; i.onblur = () => end(true); b.replaceWith(i); i.focus(); i.select(); }
function lpBase(at, to) { const S = lpSet(PR), x = pkNumberAt(PR.read, at); if (!x || !(Number(to) > 0)) return; if (!pkKind(PR.read).parts.some((p) => p.j === x.j)) S.base = x; S.times = Number(to) / x.lo; lpBack(); }
function lpTimes(by, to) { const S = lpSet(PR), v = by ? (S.times < 1 || (by < 0 && S.times <= 1) ? S.times * (by > 0 ? 2 : .5) : S.times + by) : Number(to); if (v > 0 && v < 1000) S.times = v; prRepaint(); }
function lpChange(x) { const S = lpSet(PR); S.layout = pkLayout({ ...S.layout, kind: pkKind(PR.read).key, ...x }); S.why = 'you are changing it'; S.offered = null; prRepaint(); }
function lpLook(k, v) { const L = lpSet(PR).layout, hide = L.hide.filter((x) => x !== k); lpChange(v === 'hide' ? { hide: [...hide, k] } : { hide, looks: { ...L.looks, [k]: v } }); }
function lpMaking() { PR.job.making = !PR.job.making; prRepaint(); }
function lpUse(id) { const S = lpSet(PR), l = lpLayouts().find((x) => x.id === id); S.layout = l || pkLayout(PK_PLAIN); S.why = 'you chose it'; S.offered = null; if (l) lpKeep({ ...l, pages: [...l.pages, lpHere1(PR)], not: l.not.filter((p) => p.words.join() !== pkWords(PR.read).join()) }); prRepaint(); }
function lpNotHere() { const S = lpSet(PR), l = lpLayouts().find((x) => x.id === S.layout.id), me = pkWords(PR.read).join(); if (l) lpKeep({ ...l, not: [...l.not, lpHere1(PR)], pages: l.pages.filter((p) => p.words.join() !== me) }); S.layout = pkLayout(PK_PLAIN); S.why = 'you said your layout is not for this page'; S.offered = null; prRepaint(); }
/** keep a layout. What a page that is not to be remembered is made of is not kept with it. */
function lpKeep(l) { const open = PR && PR.job && PR.job.remember, me = open || !PR || !PR.read ? '' : pkWords(PR.read).join(), x = pkLayout({ ...l, pages: me ? l.pages.filter((p) => p.words.join() !== me) : l.pages, not: me ? l.not.filter((p) => p.words.join() !== me) : l.not }); lpPut('layouts', [...lpRead0('layouts', []).filter((y) => y.id !== x.id), x]); return x; }
function lpSave() { const S = lpSet(PR), name = (document.getElementById('lp-name') || {}).value, L = S.layout, me = lpHere1(PR), had = L.pages.some((p) => p.words.join() === me.words.join()); S.layout = lpKeep({ ...L, kind: pkKind(PR.read).key, id: L.id || 'l' + Date.now().toString(36), name: (name || '').trim() || 'My layout', pages: had ? L.pages : [...L.pages, me] }); S.all = lpLayouts().filter((l) => l.kind === S.layout.kind); S.why = 'made on this page'; S.offered = null; PR.job.making = false; prRepaint(); }
/** a part of the page is pointed at as wrong: how far it got, stage by stage, kept with the first stage that lost it. Nothing is changed for that page: the stage is what is mended. */
function lpFault(job, j) {
  if (!job.pr || !job.read || !job.read.blocks[j]) return null; PR = job.pr; const R = job.read, steps = pkTrace(R, j), lost = steps.find((s) => !s.ok), K = pkKind(R);
  const f = { at: new Date().toISOString(), title: job.remember ? job.page.title : '', url: job.remember ? job.page.url : '', part: job.remember ? R.blocks[j].text.slice(0, 200) : '', kind: K.key, stage: lost ? lost.stage : 'kept in', steps, why: pkWhy(R).map((w) => w.text) };
  lpPut('faults', [...lpRead0('faults', []), f].slice(-500)); job.fault = f; const pane = prPane(); if (pane) { pane.innerHTML = '<p><button class="b" onclick="lpBack()">\u2039 Back</button></p><h3>' + (lost ? 'Where it was lost' : 'It was kept in') + '</h3><p class="lp-around">' + lpEsc(lpShort(R.blocks[j].text)) + '</p>' + steps.map((s) => '<p class="lp-stage' + (s.ok ? '' : ' is-lost') + '">' + (s.ok ? '\u2713 ' : '\u2717 ') + lpEsc(s.text) + '</p>').join('') + '<p class="note">Written down with the other faults. <button class="b" onclick="lpWhyOpen()">See them</button></p>'; pane.scrollTop = 0; }   // typed gap: a hand-set number of faults kept
  return f;
}
function lpWhyOpen() { if (PR && PR.job && PR.job.why_) PR.job.why_(); }
/** the page's kind is remembered by its word-forms only, so that a layout can be told to suit one page better than the rest; never for a page that is not to be remembered */
function lpSeenKind(job) { if (!job.read || !job.remember) return; const K = pkKind(job.read); if (!K.key) return; const words = pkWords(job.read), all = lpRead0('pages', []).filter((p) => p.words.join() !== words.join()); lpPut('pages', [...all, { kind: K.key, words }].slice(-200)); }   // typed gap: a hand-set number of pages remembered
function lpTick(at, on) { if (!PR || !PR.job) return; const t = (PR.job.ticks ||= new Set()); if (on) t.add(at); else t.delete(at); }
/** the card's first view, when nothing in the text is picked */
function lpOverHtml(pr) {
  const R = pr.read, rec = typeof waRecordHtml === 'function' ? waRecordHtml(pr) : ''; if (!R) return '<h3>' + lpEsc(pr.title) + '</h3>' + rec + lpStateHtml(pr);
  const top = lpBeings(R).filter((o) => o.named).sort((a, b) => b.places.length - a.places.length).slice(0, 14), rest = lpBeings(R).filter((o) => !o.named && o.places.length > 1).sort((a, b) => b.places.length - a.places.length).slice(0, 8);
  const offer = pr.page ? lpOfferHtml(pr) : '', names = (top.length ? '<h4>Names</h4>' + top.map((o) => lpBtn(o.spans[0][0], o.name, o.places.length)).join(' ') : '') + (rest.length ? '<h4>Things</h4>' + rest.map((o) => lpBtn(o.spans[0][0], o.name, o.places.length)).join(' ') : '') + (typeof cnButtonHtml === 'function' ? '<p>' + cnButtonHtml(R) + '</p>' : '');
  return '<h3>' + lpEsc(pr.title) + '</h3>' + rec + (pr.page ? '<p class="note">Click any word.</p>' : '') + (offer ? offer + '<details><summary>Names and things</summary>' + names + '</details>' : names) + lpStateHtml(pr);
}
/** where the reading has got to, or whose it is */
function lpStateHtml(pr) {
  if (pr.read) return '<div class="lp-foot">' + lpFootHtml(pr) + (pr.part ? '<p class="note">Read: the part around your word, ' + pr.part.n + ' of ' + pr.part.of + '. ' + (pr.part.whole ? '<button class="b" onclick="waWhole()">Read all of it</button>' : '') + '</p>' : '') + '</div>';
  if (pr.state === 'no' && pr.why) return '<div class="lp-no"><b>' + lpEsc(pr.why.title) + '</b>' + (pr.why.text ? '<p class="note">' + lpEsc(pr.why.text) + '</p>' : '') + (pr.why.how ? '<pre>' + lpEsc(pr.why.how) + '</pre>' : '') + (pr.again ? '<button class="b" onclick="PR.again()">Try again</button>' : '') + '</div>';
  if (pr.state === 'reading') return loading('Elinor is reading on this computer.');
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
  const { page, read } = job, beside = !!job.jump; let host = page.url || page.source || ''; try { host = new URL(page.url).host; } catch (e) { /* shown as it is */ }
  const was = PR && PR.job && PR.job.page === page ? PR : null;   // the reading came while a word was open: the card stays on it
  PR = { title: page.title || host, source: host, url: page.url || '', read, picked: job.picked || null, out: !!(page.url || page.out), page: true, id: page.id || prId(page.url || page.title), live: job.by || 'elinor', job, part: null, state: read ? 'ready' : job.state || 'reading', began: job.began || Date.now(), why: job.why || null, all: !!(was && was.all) };
  const mine = PR; PR.el = el; for (const t of ['pointerdown', 'focusin']) el.addEventListener(t, () => { if (PR !== mine && mine.el.contains(beside ? el.querySelector('#pr-panel') : art)) PR = mine; }, true);   // a word opened elsewhere has the card until this page is touched again
  PR.mentions = read ? lpMentions(read) : []; PR.blocks = page.blocks.map((b, j) => ({ ...b, j, from: 0 }));
  job.pr = mine; if (beside) { el.innerHTML = '<div class="pr-body is-beside"><aside id="pr-panel" aria-live="polite">' + prPanelHtml(PR.picked) + '</aside></div>'; return; }
  el.innerHTML = '<div class="pr-body"><article id="pr-text" class="lp-text">' + lpHtml(page.blocks, read) + '</article><aside id="pr-panel" aria-live="polite">' + prPanelHtml(PR.picked) + '</aside></div>';
  const art = el.querySelector('#pr-text'); art.scrollTop = job.scroll || 0; art.addEventListener('scroll', () => { job.scroll = art.scrollTop; }, { passive: true });
  const { at } = lpText(page.blocks);
  art.addEventListener('click', (e) => { const sel = window.getSelection && String(window.getSelection()); if (sel || typeof waCaret !== 'function') return; const c = waCaret(e.clientX, e.clientY), b = c && c.node.parentElement && c.node.parentElement.closest('[data-j]'); if (!b || !art.contains(b)) return; const r = document.createRange(); r.setStart(b, 0); r.setEnd(c.node, c.offset); const span = lpWordSpan(lpText(page.blocks).text, at[Number(b.dataset.j)] + r.toString().length); if (span) prPick('w', span[0]); });
  art.addEventListener('keydown', (e) => { const m = e.target.closest && e.target.closest('.pr-m'); if ((e.key === 'Enter' || e.key === ' ') && m) { prPick('n', m.dataset.n); e.preventDefault(); } });
 
}
/** a word clicked on the page itself: block `j`, character `o` of it */
function lpPick(job, j, o) { if (!job.pr || !job.page.blocks[j]) return; PR = job.pr; const { text, at } = lpText(job.page.blocks), span = lpWordSpan(text, at[j] + o); if (span) prPick('w', span[0]); }
/** the card goes back to what the page is for */
function lpBack() { if (!PR) return; PR.picked = null; if (PR.job) PR.job.picked = null; prRepaint(); const pane = prPane(); if (pane) pane.scrollTop = 0; }
/** the names of a reading as places in its blocks, for the host to mark: [[j, from, to]] */
const lpMarks = (R) => R.spans.flatMap((l, i) => { const s = R.sentences[i], o = s.offset - R.starts[s.block]; return l.filter((x) => R.admitted.has(x.surface)).map((x) => [s.block, o + x.start, o + x.end]); });
/** the names of a reading by where they stand, as marks.js and mentions.js take them */
function lpMentions(R) { return R.spans.flatMap((l, i) => l.map((x) => ({ surface: x.surface, start: R.sentences[i].offset + x.start, end: R.sentences[i].offset + x.end, referent: R.admitted.get(x.surface) || null, sentence: i, inside: x.inside || [] }))); }
/** the reading is put away: the card belongs to nothing on the screen */
function lpHide(el) { el.innerHTML = ''; if (typeof PR !== 'undefined' && PR && PR.page) PR = null; }
/** remember the names of a page, so another page can say it has them too; never for a page that is not to be remembered */
function lpRemember(job) { if (job.remember && job.read) { let host = job.page.url; try { host = new URL(job.page.url).host; } catch (e) { /* as it is */ } prRemember(job.page.title || host, host, job.read, false, job.page.url); } }
/** forget the pages read in Browse: here, and in the reader's own log */
async function lpForget() { prForget((p) => !!p.url); const k = prKept(); if (k) await k.forget((of) => of === 'web').catch(() => {}); await lpAsk('forget', {}); }
if (typeof window !== 'undefined') window.LivePage = { fault: lpFault, set: (job) => (job.pr && job.read ? lpSet(job.pr) : null),  keepIn: (k) => { LP_KEEP = k; }, seen: lpSeenKind, layouts: lpLayouts, faults: () => lpRead0('faults', []), setFaults: (v) => lpPut('faults', v), pages: () => lpRead0('pages', []), dropPages: () => lpPut('pages', []), dropLayout: (id) => lpPut('layouts', lpRead0('layouts', []).filter((l) => l.id !== id)), text: lpText, read: (b, g) => lpRead(b, g, window.KhoraText), html: lpHtml, elinor: lpElinor, show: lpShow, hide: lpHide, remember: lpRemember, forget: lpForget, pick: lpPick, marks: lpMarks, kept: async (b) => { const k = await waKept(b); return k && k.asks ? k : null; }, keep: (b, g) => waKeepWeb(b, g), };
