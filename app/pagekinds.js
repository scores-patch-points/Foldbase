// pagekinds.js: what a page is for, worked out from the page, and how you like such a page laid out. livepage.js draws it beside the page in Browse.
//
// NO KIND OF PAGE IS LISTED HERE and no word is looked for. Elinor marks each word (elinor-bridge.mjs); a few of her marks are signs (PK_SIGNS). A sign counts where it stands closer together than chance would put it on that
// same page (shuffles of the page itself). The kind is which signs do, and whether they are about the same things. A recipe, a repair and a way to set something up come out as one kind, because they are made alike.
// WHAT YOU CAN CHANGE COMES FROM THE KIND. Amounts can be made more or less where the steps use what is counted; measures can be changed where there are measures; a layout has only the parts the kind has.
// YOUR LAYOUT IS LEARNED FROM THE PAGE YOU MADE IT ON. It is used by itself on a page nearer to that one than the other pages you have read are; where that cannot be told, it is offered.
// EVERY JUDGEMENT CAN BE LOOKED AT: pkWhy gives the counts behind it, pkTrace the first stage at which a part of a page was lost. A fault is kept with its stage, to be mended there; it never becomes an exception for a site.
'use strict';

const PK_DRAWS = 1999, PK_LEVEL = 200;   // typed gap: hand-set. A page is compared with 1999 shuffles of itself, and a stretch stands out where fewer than one in 200 of them has one as close. (Having to beat each of 199 threw out one true page in four by the luck of the draw.)
/** the signs, each with what Elinor marks for it: the whole of what a kind is made from */
const PK_SIGNS = {
  do: { name: 'Something to do', from: 'A main verb whose own form names nobody who does it: a command, a bare infinitive, an impersonal.', places: (R) => R.got.asks || [] },
  count: { name: 'Something counted', from: 'A number on the thing it counts.', places: (R) => R.got.amounts || [] },
};
const pkEsc = (s) => (typeof esc === 'function' ? esc(s) : String(s));

/* ---- the stretch ---- */
const PK_XLOG = [0]; const pkX = (n) => { for (let i = PK_XLOG.length; i <= n; i++) PK_XLOG.push(i * Math.log(i)); return PK_XLOG[n]; };
/** the stretch of a row of yes and no where the yeses stand closest together, against the rest of the row: { from, to, k, n, K, N, score } (the likelihood ratio of two rates against one) */
function pkDense(row) {
  const on = []; row.forEach((x, i) => { if (x) on.push(i); }); const N = row.length, K = on.length; pkX(N); const X = PK_XLOG, part = (k, n) => X[k] + X[n - k] - X[n], flat = part(K, N); let best = { from: 0, to: -1, k: 0, n: 0, K, N, score: 0 };
  for (let a = 0; a < K; a++) for (let b = a + 1; b < K; b++) { const k = b - a + 1, n = on[b] - on[a] + 1; if (k * (N - n) <= (K - k) * n) continue; const score = part(k, n) + part(K - k, N - n) - flat; if (score > best.score) best = { from: on[a], to: on[b], k, n, K, N, score }; }
  return best;
}
/** of the shuffles of the same row, how many have a stretch as dense: { as, of, chance }. They are the same shuffles each time, so a page always gets the same answer. It stops as soon as there are too many. */
function pkChance(row, score) { let s = 1, as = 0, d = 0; const most = (PK_DRAWS + 1) / PK_LEVEL, r = () => ((s = (s * 48271) % 2147483647) / 2147483647), x = [...row]; while (d < PK_DRAWS && as + 1 <= most) { for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } d++; if (pkDense(x).score >= score - 1e-9) as++; } return { as, of: d, chance: as + 1 > most }; }

/** a page's blocks with the signs in each: what a page says more than once ("Reply") is its furniture and has none */
function pkSeen(R) {
  if (R.seen) return R.seen; const { blocks, starts } = R, times = new Map(); for (const b of blocks) times.set(b.text, (times.get(b.text) || 0) + 1);
  const mine = (list) => { const out = blocks.map(() => []); let j = 0; for (const x of [...list].sort((a, b) => a[0] - b[0])) { while (j < blocks.length - 1 && starts[j + 1] <= x[0]) j++; out[j].push(x); } return out; };
  const signs = {}; for (const [k, s] of Object.entries(PK_SIGNS)) signs[k] = mine(s.places(R));
  return R.seen = { signs, once: blocks.map((b) => times.get(b.text) === 1), nouns: mine((R.got.words || []).filter((w) => w[2] === 'NOUN')), verbs: mine((R.got.words || []).filter((w) => w[2] === 'VERB')), told: mine((R.got.says || []).filter((c) => c.of).map((c) => c.at)) };
}
/** the kind of a page and the part of it that makes it so: { key, tied, signs: { do: { from, to, k, n, K, N, score, as, of, chance } }, from, to, parts }. `key` is '' where nothing stands out.
 *  What is counted is Elinor's sentences, not the page's boxes: five things to do in one paragraph are five. What is needed is found by the steps using it, a whole list at a time, wherever on the page the list stands. */
function pkKind(R) {
  if (R.kind) return R.kind; const { blocks, starts } = R, { signs, once, nouns, told } = pkSeen(R), own = blocks.map((_b, j) => j).filter((j) => once[j]), found = {}, none = (why) => (R.kind = { key: '', tied: false, signs: found, from: 0, to: -1, parts: [], why });
  const units = R.sentences.filter((s) => once[s.block]), has = (s, k) => signs[k][s.block].some((x) => x[0] >= s.offset && x[0] < s.offset + s.text.length);
  for (const k of Object.keys(PK_SIGNS)) { const row = units.map((s) => has(s, k)), d = pkDense(row); found[k] = { ...d, ...(d.to < 0 ? { chance: true, as: 0, of: 0 } : pkChance(row, d.score)) }; }
  if (found.do.chance) return none(found.do.to < 0 ? 'nothing on the page asks for two things to be done' : 'what it asks for is spread as chance would spread it');
  const steps = new Set(units.slice(found.do.from, found.do.to + 1).filter((s) => has(s, 'do')).map((s) => s.block)), used = new Set([...steps].flatMap((j) => nouns[j].map((w) => w[3])));
  // an amount is of a thing: how long something takes is not one. In a list a number is enough, as the page writes it ("50g"), where the item is one saying and names what the steps use.
  const lang = pkTongue(R), known = pkUnits(lang), time = (w) => (known.get(String(w).toLowerCase()) || [])[0] === 'time', names = (j) => nouns[j].some((w) => used.has(w[3]) && !time(w[3])), numbered = (j) => signs.count[j].some((x) => !(x[2] || []).some(time)) || pkNumbers(blocks[j].text, lang).some((x) => !x.unit || ['g', 'ml'].includes(x.unit[0]));
  const asked = new Set(own.filter((j) => blocks[j].kind === 'li' ? names(j) && numbered(j) && R.sentences.filter((s) => s.block === j).length === 1 : signs.count[j].some((x) => (x[2] || []).some((w) => used.has(w) && !time(w))) && signs.count[j].length >= told[j].length && signs.count[j].length * 2 > R.sentences.filter((s) => s.block === j).length)), need = new Set(), listed = new Set();
  // a list of the page's own, most of it counting what the steps use, is what is needed: all of it, "salt" too; and a list that is mostly steps is steps to its end. Where the page has no such list, what stands close to the steps joins.
  for (let a = 0; a < blocks.length; a++) { if (blocks[a].kind !== 'li') continue; let z = a; while (z + 1 < blocks.length && blocks[z + 1].kind === 'li') z++; const all = own.filter((j) => j >= a && j <= z); if (all.length > 1 && all.filter((j) => asked.has(j)).length * 2 > all.length && all.filter((j) => steps.has(j)).length * 2 < all.length) for (const j of all) { need.add(j); steps.delete(j); } else if (all.filter((j) => steps.has(j)).length * 2 > all.length) for (const j of all) { steps.add(j); listed.add(j); } a = z; }
  if (!steps.size) return none('what it asks for is a list of things, not things to do'); const near = pkDense(own.map((j) => steps.has(j) || asked.has(j))); if (!need.size) for (const j of own.slice(near.from, near.to + 1)) if (asked.has(j) && !steps.has(j)) need.add(j);
  // a step at either end that speaks of nothing the others speak of is the page going on to something else
  let from = Math.min(...steps), to = Math.max(...steps); const shares = (j) => listed.has(j) || nouns[j].some((w) => [...steps, ...need].some((k) => k !== j && (need.has(k) || (k >= from && k <= to)) && nouns[k].some((v) => v[3] === w[3])));
  for (let was = ''; was !== from + ' ' + to;) { was = from + ' ' + to; while (from < to && !(steps.has(from) && shares(from))) from++; while (to > from && !(steps.has(to) && shares(to))) to--; } if (from >= to && found.do.k < 2) return none('what it asks for is not about the same things');
  const long = (j) => R.sentences.filter((s) => s.block === j).length > 1, head = (j) => /^h[1-6]$/.test(blocks[j].kind) || (!long(j) && !told[j].length && !signs.count[j].length && !signs.do[j].length);   // regex-ok: a tag
  const take = new Set([...own.filter((j) => j >= from && j <= to), ...need]); for (const j of [...take]) if (j > 0 && !take.has(j - 1) && once[j - 1] && (need.has(j) || j === from) && head(j - 1)) take.add(j - 1);
  // between what is needed and the first thing to do, the words under the steps' own heading are of the steps, whatever Elinor made of them
  const last = Math.max(-1, ...[...need].filter((j) => j < from)), top = own.filter((j) => last >= 0 && j > last && j < from && /^h[1-6]$/.test(blocks[j].kind)).pop(); if (top !== undefined) for (const j of own) if (j >= top && j < from) take.add(j);   // regex-ok: a tag
  const kindOf = (j) => (need.has(j) ? 'need' : steps.has(j) ? 'step' : head(j) ? 'head' : 'text'), rows = (j) => { const b = blocks[j], cut = b.lines && b.lines.length > 1 ? b.lines : [0]; return cut.map((o, i) => [starts[j] + o, starts[j] + (i + 1 < cut.length ? cut[i + 1] - 1 : b.text.length)]); };
  const parts = [...take].sort((a, b) => a - b).map((j) => ({ j, kind: kindOf(j), rows: rows(j) })), tied = need.size > 0; return R.kind = { key: tied ? 'do+count' : 'do', tied, signs: found, from: parts[0].j, to: parts[parts.length - 1].j, parts, why: '' };
}

/* ---- amounts: more or less, and in which measure ---- */
// typed gap: the household measures by their English names and US sizes. The rest (grams, litres, pounds) are named by the browser itself in the page's own language (pkUnits), and no list of them is kept.
const PK_HOME = { cup: ['ml', 236.588], cups: ['ml', 236.588], tablespoon: ['ml', 14.787], tablespoons: ['ml', 14.787], tbsp: ['ml', 14.787], teaspoon: ['ml', 4.929], teaspoons: ['ml', 4.929], tsp: ['ml', 4.929], pint: ['ml', 473.176], pints: ['ml', 473.176], quart: ['ml', 946.353], quarts: ['ml', 946.353] };
const PK_SIZE = { gram: ['g', 1, 'metric'], kilogram: ['g', 1000, 'metric'], ounce: ['g', 28.3495, 'us'], pound: ['g', 453.592, 'us'], milliliter: ['ml', 1, 'metric'], liter: ['ml', 1000, 'metric'], 'fluid-ounce': ['ml', 29.5735, 'us'], gallon: ['ml', 3785.41, 'us'], celsius: ['deg', 1, 'metric'], fahrenheit: ['deg', 1, 'us'],
  second: ['time', 1, ''], minute: ['time', 60, ''], hour: ['time', 3600, ''], day: ['time', 86400, ''], inch: ['long', 2.54, ''], centimeter: ['long', 1, ''], millimeter: ['long', .1, ''] };   // time and length are known so that they are left as they are
const PK_FRACTIONS = { '\u00bc': .25, '\u00bd': .5, '\u00be': .75, '\u2153': 1 / 3, '\u2154': 2 / 3, '\u215b': .125, '\u215c': .375, '\u215d': .625, '\u215e': .875 };
const PK_UNITS = new Map();
/** the names of the measures in a language, as the browser writes them: word -> [what it measures, how much, whose, unit] */
function pkUnits(lang) {
  if (PK_UNITS.has(lang)) return PK_UNITS.get(lang); const out = new Map(Object.entries(PK_HOME).map(([w, [d, n]]) => [w, [d, n, 'us', w]]));
  for (const l of [lang, 'en', 'en-GB']) for (const [unit, [d, n, whose]] of Object.entries(PK_SIZE)) for (const unitDisplay of ['long', 'short', 'narrow']) for (const v of [1, 2, 7]) { try { const w = new Intl.NumberFormat(l || 'en', { style: 'unit', unit, unitDisplay }).formatToParts(v).filter((p) => p.type === 'unit').map((p) => p.value.trim().toLowerCase().split('.').join('')).join(' '); if (w && !out.has(w) && !['"', '\u2033'].includes(w)) out.set(w, [d, n, whose, unit]); } catch { /* a language the browser has no names for */ } }
  if (out.get('\u00b0') || out.get('c') === undefined) { out.delete('\u00b0'); out.set('c', PK_SIZE.celsius.concat('celsius')); out.set('f', PK_SIZE.fahrenheit.concat('fahrenheit')); }
  PK_UNITS.set(lang, out); return out;
}
const pkOne = (s) => { const t = s.trim(); if (PK_FRACTIONS[t]) return PK_FRACTIONS[t]; if (t.includes('/')) { const [a, b] = t.split('/').map(Number); return b ? a / b : NaN; } return Number(t.replace(',', '.')); };
/** the numbers written in a row: [{ start, end, lo, hi, unit: [what, size, whose, name] | null, word, unitEnd, gap }], "2 1/4", "2-4" and "149g" each as one */
function pkNumbers(text, lang) {
  const units = pkUnits(lang), one = '(?:\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+\\s*[\\u00bc-\\u00be\\u2153-\\u215e]|[\\u00bc-\\u00be\\u2153-\\u215e]|\\d+(?:[.,]\\d+)?)', find = new RegExp(`(${one})(?:\\s*[-\\u2013]\\s*(${one})(?![\\p{L}-]*-\\p{L}))?`, 'gu'), out = [];   // regex-ok: the way a number is written, in any language
  const value = (s) => { const bits = s.trim().split(/\s+/u); if (bits.length === 2) return pkOne(bits[0]) + pkOne(bits[1]); const tail = s.trim().slice(-1); return PK_FRACTIONS[tail] && s.trim().length > 1 ? Number(s.trim().slice(0, -1)) + PK_FRACTIONS[tail] : pkOne(s); };   // regex-ok: white space
  for (const m of text.matchAll(find)) { const end = m.index + m[0].length, rest = text.slice(end), w = /^(\s*\u00b0?\s*)(\p{L}+)/u.exec(rest), word = w ? w[2] : '', unit = (w && units.get(word.toLowerCase())) || null, lo = value(m[1]), hi = m[2] ? value(m[2]) : null; if (!Number.isFinite(lo) || (hi !== null && !Number.isFinite(hi))) continue;   // regex-ok: the word right after a number
    out.push({ start: m.index, end, lo, hi, unit, word, gap: w ? w[1] : '', unitEnd: unit ? end + w[0].length : end, joined: rest[0] === '-' }); }
  return out;
}
/** a number as a cook or a maker writes it: a plain fraction where it is one, else three figures */
function pkWrite(v, whole, lang) {
  if (!whole) { const n = Math.floor(v + 1e-9), f = v - n, near = [[0, ''], [1 / 8, '1/8'], [1 / 4, '1/4'], [1 / 3, '1/3'], [3 / 8, '3/8'], [1 / 2, '1/2'], [5 / 8, '5/8'], [2 / 3, '2/3'], [3 / 4, '3/4'], [7 / 8, '7/8'], [1, '']].map(([x, s]) => [Math.abs(f - x), x, s]).sort((a, b) => a[0] - b[0])[0]; if (near[0] <= .02) { const up = near[1] === 1 ? n + 1 : n; return [up || !near[2] ? String(up) : '', near[2]].filter(Boolean).join(' '); } }   // typed gap: a hand-set nearness for a fraction
  const r = Number(v.toPrecision(3)); try { return new Intl.NumberFormat(lang || undefined, { maximumFractionDigits: 2, useGrouping: false }).format(r); } catch { return String(r); }
}
/** a measure as the other system has it: [value(s), unit name as written in the language] */
function pkTurn(x, to, lang) {
  const [d, size, whose] = x.unit; if (to === 'page' || !whose || whose === to) return null;
  const name = (unit, v) => { try { return new Intl.NumberFormat(lang || 'en', { style: 'unit', unit, unitDisplay: 'short' }).formatToParts(v).filter((p) => p.type === 'unit').map((p) => p.value.trim()).join(''); } catch { return unit; } };
  if (d === 'deg') { const f = to === 'us' ? (v) => Math.round(v * 9 / 5 + 32) : (v) => Math.round((v - 32) * 5 / 9 / 5) * 5; return { lo: f(x.lo), hi: x.hi === null ? null : f(x.hi), unit: to === 'us' ? '\u00b0F' : '\u00b0C', whole: true }; }
  if (to === 'metric' && d === 'ml' && size < 20) return null;   // a spoon is a spoon in both
  const most = (x.hi ?? x.lo) * size, pick = to === 'metric' ? (most >= 1000 ? (d === 'g' ? 'kilogram' : 'liter') : d === 'g' ? 'gram' : 'milliliter') : d === 'g' ? (most >= 453 ? 'pound' : 'ounce') : most >= 59 ? 'cup' : most >= 14 ? 'tbsp' : 'tsp';
  const by = PK_SIZE[pick] ? PK_SIZE[pick][1] : PK_HOME[pick][1], near = (v) => (pick === 'gram' || pick === 'milliliter' ? (v >= 50 ? Math.round(v / 5) * 5 : Math.round(v)) : v); return { lo: near(x.lo * size / by), hi: x.hi === null ? null : near(x.hi * size / by), unit: PK_SIZE[pick] ? name(pick, 2) : pick, whole: to === 'metric' };
}
/** a row of a page with its amounts made `times` as much and put in the measure asked for: [{ text, was }], `was` what the page has where it was changed. Which numbers are amounts is the kind's: what is needed is counted by the
 *  first number of its row, by any measure of weight or volume after it, and by any other number Elinor finds on a thing; in a step only what is measured so, or counts a thing that is needed. Minutes, degrees, sizes and the number of a step stay. */
function pkAmounts(R, p, row, { times = 1, measure = 'page', every = false } = {}) {
  const text = R.text.slice(row[0], row[1]), lang = pkTongue(R), nums = pkNumbers(text, lang), { signs } = pkSeen(R), needed = pkNeeded(R), out = []; let at = 0;
  const own = (x) => measure !== 'page' && nums.some((y) => y !== x && y.unit && y.unit[2] === measure && y.unit[0] !== 'deg');   // the page gives it in that measure itself, which is truer than working it out
  nums.forEach((x, i) => {
    const bulk = x.unit && ['g', 'ml'].includes(x.unit[0]), still = x.unit && !bulk, mark = signs.count[p.j].find((m) => m[0] < row[0] + x.end && m[1] > row[0] + x.start), counts = !x.joined && !still && (bulk || (p.kind === 'need' ? i === 0 || !!mark : !!mark && (mark[2] || []).some((w) => needed.has(w))));
    const k = counts ? times : 1, turned = x.unit && !own(x) ? pkTurn({ ...x, lo: x.lo * k, hi: x.hi === null ? null : x.hi * k }, measure, lang) : null; if (k === 1 && !turned && !(every && counts)) return;
    const metric = !!(x.unit && x.unit[2] === 'metric'), lo = turned ? turned.lo : x.lo * k, hi = turned ? turned.hi : x.hi === null ? null : x.hi * k, whole = turned ? turned.whole : metric, say = pkWrite(lo, whole, lang) + (hi === null ? '' : '-' + pkWrite(hi, whole, lang)), end = turned ? x.unitEnd : x.end;
    if (x.start > at) out.push({ text: text.slice(at, x.start) }); if (k === 1 && !turned) { out.push({ text: text.slice(x.start, x.end), now: x.lo }); at = x.end; return; }
    out.push({ ...(counts ? { now: lo } : {}), text: say + (turned ? (turned.unit[0] === '\u00b0' ? '' : ' ') + turned.unit : ''), was: text.slice(x.start, end).trim() }); at = end;
  });
  if (at < text.length) out.push({ text: text.slice(at) }); return out;
}
/** the number a place in the text stands in: { j, lo, start, end } in its block, or null */
function pkNumberAt(R, at) { const j = R.starts.findLastIndex((s) => s <= at), b = R.blocks[j]; if (!b) return null; const o = at - R.starts[j], x = pkNumbers(b.text, pkTongue(R)).find((n) => o >= n.start && o < n.end); return x && x.lo > 0 ? { j, lo: x.lo, start: x.start, end: x.end } : null; }
const pkTongue = (R) => { try { return Intl.getCanonicalLocales(R.code)[0] || 'en'; } catch { return 'en'; } };
const pkNeeded = (R) => { if (R.needed) return R.needed; const { signs } = pkSeen(R); return R.needed = new Set(pkKind(R).parts.filter((p) => p.kind === 'need').flatMap((p) => signs.count[p.j].flatMap((x) => x[2] || []))); };
/** what can be changed on this page, by its kind: { times, measure, parts } */
function pkCan(R) {
  if (R.can) return R.can; const K = pkKind(R), lang = pkTongue(R), units = K.parts.flatMap((p) => p.rows.flatMap((r) => pkNumbers(R.text.slice(r[0], r[1]), lang))).filter((x) => x.unit);
  return R.can = { times: K.tied, measure: units.some((x) => x.unit[2]), parts: ['need', 'step', 'head', 'text'].filter((k) => K.parts.some((p) => p.kind === k)) };
}

/* ---- layouts: how you like a kind laid out ---- */
const PK_LOOKS = { need: ['ticks', 'plain', 'columns'], step: ['plain', 'numbered', 'ticks'], head: ['plain'], text: ['plain', 'small'] };
const PK_PLAIN = { id: '', name: 'As on the page', order: 'page', looks: {}, hide: [], measure: 'page', size: 'normal' };
/** what a layout is made of, cleaned: anything kept or sent can be handed in */
function pkLayout(l) {
  const o = l && typeof l === 'object' ? l : {}, one = (v, list, d) => (list.includes(v) ? v : d), looks = {}; for (const [k, list] of Object.entries(PK_LOOKS)) looks[k] = one(o.looks && o.looks[k], list, list[0]);
  return { id: String(o.id || ''), name: String(o.name || 'My layout').slice(0, 60), kind: String(o.kind || ''), order: one(o.order, ['page', 'needs-first', 'steps-first'], 'page'), looks, hide: (Array.isArray(o.hide) ? o.hide : []).filter((k) => PK_LOOKS[k]), measure: one(o.measure, ['page', 'metric', 'us'], 'page'), size: one(o.size, ['normal', 'large'], 'normal'), pages: (Array.isArray(o.pages) ? o.pages : []).map(pkPrint).slice(-20), not: (Array.isArray(o.not) ? o.not : []).map(pkPrint).slice(-20) };   // typed gap: a hand-set number of pages a layout remembers
}
const pkPrint = (p) => ({ title: String((p && p.title) || '').slice(0, 120), words: (Array.isArray(p && p.words) ? p.words : []).map(String).slice(0, 400) });
/** what a page is made of, for telling which pages are alike: what is done in it and what is counted, by Elinor's own base forms */
function pkWords(R) { const K = pkKind(R), { signs, verbs } = pkSeen(R), out = new Set(); for (const p of K.parts) { for (const v of verbs[p.j]) out.add('do ' + v[3]); for (const x of signs.count[p.j]) for (const w of x[2] || []) out.add('of ' + w); } return [...out].sort(); }
/** how alike two pages are, 0 to 1. It is nearness and no more: it says which of your layouts to try, never what a page means. */
const pkAlike = (a, b) => { if (!a.length || !b.length) return 0; const B = new Set(b); return a.filter((w) => B.has(w)).length / Math.sqrt(a.length * b.length); };
/** which of your layouts a page gets: { layout, sure, why }. Sure only where the page is nearer to those the layout was made on than every other page you have read of its kind, and than every one you said it was not for. */
function pkChoose(R, layouts, read = []) {
  const K = pkKind(R), mine = pkWords(R), fit = layouts.map(pkLayout).filter((l) => l.kind === K.key && l.pages.length).map((l) => { const near = Math.max(...l.pages.map((p) => pkAlike(mine, p.words))), wrong = Math.max(0, ...l.not.map((p) => pkAlike(mine, p.words))), same = new Set(l.pages.map((p) => p.words.join())), rest = read.filter((p) => p.kind === K.key && !same.has(p.words.join()) && p.words.join() !== mine.join()), other = rest.length ? Math.max(...rest.map((p) => Math.max(...l.pages.map((q) => pkAlike(p.words, q.words))))) : null; return { l, near, wrong, other }; }).filter((x) => x.near > x.wrong).sort((a, b) => b.near - a.near);
  const top = fit[0]; if (!top || !top.near) return { layout: pkLayout(PK_PLAIN), sure: true, why: 'none of your layouts was made on a page like this' };
  const sure = top.near === 1 || (top.other !== null && top.near > top.other); return { layout: top.l, sure, near: top.near, other: top.other, why: sure ? 'nearer to the page it was made on than any other you have read' : top.other === null ? 'you have read too few pages of this kind to tell' : 'another page you have read is as near' };
}
/** the parts of a page in the order and with the looks of a layout */
function pkLaid(R, l) {
  const K = pkKind(R), groups = []; for (const p of K.parts) { const g = groups[groups.length - 1]; if (p.kind === 'head') groups.push({ head: p, parts: [] }); else if (g) g.parts.push(p); else groups.push({ head: null, parts: [p] }); }
  const first = l.order === 'needs-first' ? 'need' : l.order === 'steps-first' ? 'step' : ''; const has = (g) => g.parts.some((p) => p.kind === first) || (!g.parts.length && groups.slice(groups.indexOf(g) + 1).find((x) => x.parts.length)?.parts.some((p) => p.kind === first));
  const sorted = first ? [...groups.filter(has), ...groups.filter((g) => !has(g))] : groups; return sorted.flatMap((g) => [g.head, ...(first ? [...g.parts.filter((p) => p.kind === first), ...g.parts.filter((p) => p.kind !== first)] : g.parts)]).filter((p) => p && !l.hide.includes(p.kind)).map((p) => ({ ...p, look: l.looks[p.kind] || 'plain' }));
}

/* ---- looking at a judgement ---- */
/** the evidence behind a page's kind, as rows a person can read: [{ name, from, text, holds }] */
function pkWhy(R) {
  const K = pkKind(R), pct = (k, n) => (n ? Math.round(100 * k / n) + '%' : '0%');
  return Object.entries(PK_SIGNS).map(([k, s]) => { const d = K.signs[k]; return { sign: k, name: s.name, from: s.from, holds: !d.chance || (k === 'count' && K.tied), text: d.to < 0 ? `In ${d.K} of ${d.N} sentences: no stretch of it.` : `At its closest: ${d.k} of ${d.n} sentences (${pct(d.k, d.n)}). On the rest of the page: ${d.K - d.k} of ${d.N - d.n} (${pct(d.K - d.k, d.N - d.n)}). ` + (d.chance ? (k === 'count' && K.tied ? `Shuffled, they come as close, so they say nothing by themselves. ${K.parts.filter((p) => p.kind === 'need').length} parts count because what they count is used in the steps.` : 'The same marks shuffled come as close too often, so it is taken for chance.') : `The same marks shuffled come as close ${d.as} times in ${d.of}.`) }; });
}
/** how far a part of the page got, stage by stage: [{ stage, ok, text }]. The first that is not ok is where it was lost, and where it has to be mended. */
function pkTrace(R, j) {
  const K = pkKind(R), { signs, once } = pkSeen(R), b = R.blocks[j], out = [], add = (stage, ok, text) => { out.push({ stage, ok, text }); return ok; }; if (!add('words', !!b, b ? 'Its words were taken from the page.' : 'Its words were not taken from the page (desktop/page-text.cjs).')) return out;
  const [s, e] = [R.starts[j], R.starts[j] + b.text.length], words = (R.got.words || []).filter((w) => w[0] >= s && w[1] <= e); if (!add('reading', words.length > 0, words.length ? `Elinor read ${words.length} words in it.` : 'Elinor has no words for it.')) return out;
  const has = Object.keys(PK_SIGNS).filter((k) => signs[k][j].length); if (!add('marks', has.length > 0, has.length ? `It has: ${has.map((k) => PK_SIGNS[k].name.toLowerCase()).join(', ')}.` : 'Elinor marked nothing in it as asked for or counted. If it is, her reading of it is at fault (Panini).')) return out;
  if (!add('once', once[j], once[j] ? 'The page says it once.' : 'The page says it more than once, so it is taken for a part of the page\u2019s furniture.')) return out;
  if (!add('stretch', !!K.key, K.key ? 'Something on this page stands out.' : `Nothing stands out on this page: ${K.why}.`)) return out;
  const inside = K.parts.some((p) => p.j === j); add('part', inside, inside ? 'It is in the part that stands out.' : 'It is outside the part that stands out.'); return out;
}
if (typeof window !== 'undefined') window.PageKinds = { SIGNS: PK_SIGNS, kind: pkKind, why: pkWhy, trace: pkTrace, layout: pkLayout, choose: pkChoose, words: pkWords };
