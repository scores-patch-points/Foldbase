// compare.mjs: how two documents that talk about the same transactions differ, in a way that can be checked.
// A row is a line that holds a money amount. Nothing is read by its words' meaning: an amount, a date and a reference number are recognised by their SHAPE (digits and
// separators), rows are paired only by what they visibly share, each pair says which fields agree, and every row keeps where it came from (page and line).
// Month names are not read (that would be language); a date written with one is simply not seen as a date, and the row says it has none.

/** declared numbers: how strongly each shared thing counts when two rows are paired, and how much sharing a pair needs */
export const WEIGHTS = { reference: 5, amount: 4, date: 2, words: 3, need: 4 };

const AMOUNT = /(?<![\w.,])(\()?(-)?\s?([$€£])?\s?(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})(\))?(\s?(?:CR|DR)\b)?(?![\w.])/g;   // regex-ok: shape of a money figure
const DATE_YMD = /(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/;   // regex-ok: shape of a date
const DATE_SLASH = /(?<![\d/.-])(\d{1,2})([/.-])(\d{1,2})\2(\d{2}|\d{4})(?![\d/.-])/;   // regex-ok: shape of a date
const REF = /(?<![\w])(?=[A-Za-z0-9#-]*\d)(?:#\s?\d{3,}|[A-Za-z]{1,6}-?\d{3,}[A-Za-z0-9-]*|\d{6,})(?![\w])/g;   // regex-ok: shape of a reference number

const pad = (n) => String(n).padStart(2, '0');
const cents = (m) => (m[1] && m[6] ? -1 : m[2] ? -1 : 1) * (Number(m[4].replaceAll(',', '')) * 100 + Number(m[5]));
export const money = (c) => (c < 0 ? '-' : '') + (Math.floor(Math.abs(c) / 100)).toLocaleString('en-US') + '.' + pad(Math.abs(c) % 100);

/** whether a document writes day first or month first, read from its own dates: any first part over 12 means day first. null when no date settles it. */
function dayFirst(lines) {
  let df = false, mf = false;
  for (const l of lines) { const m = l.match(DATE_SLASH); if (!m) continue; if (+m[1] > 12) df = true; if (+m[3] > 12) mf = true; }
  return df && !mf ? true : mf && !df ? false : null;
}

/**
 * text -> { rows, assumed }. Pages are separated by a form feed (or by `pages`: an array of page texts). A row: { page, line, raw, date, cents:[], refs:[], words:Set }.
 * cents[0] is the row's amount: the first figure on the line (a running balance usually follows it). `assumed` names what had to be assumed.
 */
export function readRows(text, { pages = null } = {}) {
  const list = pages || String(text).split('\f');
  const all = list.flatMap((p) => String(p).split('\n'));
  const order = dayFirst(all), assumed = [];
  const rows = [];
  list.forEach((p, pi) => String(p).split('\n').forEach((line, li) => {
    const raw = line.replace(/\s+/g, ' ').trim(); if (!raw) return;
    const found = [...raw.matchAll(AMOUNT)]; if (!found.length) return;
    let rest = raw, date = null;
    let m = rest.match(DATE_YMD);
    if (m) { date = `${m[1]}-${pad(m[2])}-${pad(m[3])}`; rest = rest.replace(m[0], ' '); }
    else if ((m = rest.match(DATE_SLASH))) {
      const d1 = order === true, y = m[4].length === 2 ? '20' + m[4] : m[4], mo = d1 ? m[3] : m[1], da = d1 ? m[1] : m[3];
      if (+mo >= 1 && +mo <= 12 && +da >= 1 && +da <= 31) { date = `${y}-${pad(mo)}-${pad(da)}`; rest = rest.replace(m[0], ' '); if (order === null && +m[1] <= 12 && +m[3] <= 12 && m[1] !== m[3] && !assumed.length) assumed.push('dates read month first: nothing in the file settles it'); }
    }
    for (const f of found) rest = rest.replace(f[0], ' ');
    const refs = [...rest.matchAll(REF)].map((x) => x[0].replace(/[#\s-]/g, '').toUpperCase());
    for (const x of rest.matchAll(REF)) rest = rest.replace(x[0], ' ');
    const words = new Set(rest.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1));   // regex-ok: splitting into letters and digits
    rows.push({ page: pi + 1, line: li + 1, raw, date, cents: found.map(cents), refs, words });
  }));
  return { rows, assumed };
}

const jaccard = (a, b) => { if (!a.size && !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };

/** what two rows share, as a score and as the reasons for it */
export function why(a, b) {
  const ref = a.refs.find((r) => b.refs.includes(r)), amount = a.cents[0] === b.cents[0], date = a.date != null && a.date === b.date, w = jaccard(a.words, b.words);
  const score = (ref ? WEIGHTS.reference : 0) + (amount ? WEIGHTS.amount : 0) + (date ? WEIGHTS.date : 0) + WEIGHTS.words * w;
  const reasons = [];
  if (ref) reasons.push('same reference ' + ref);
  if (amount) reasons.push('same amount ' + money(a.cents[0]));
  if (date) reasons.push('same date ' + a.date);
  if (w) reasons.push(Math.round(w * 100) + '% of words shared');
  return { score, reasons, amount, date, ref: !!ref, words: w };
}

const differences = (a, b) => {
  const out = [];
  if (a.cents[0] !== b.cents[0]) out.push({ field: 'amount', a: money(a.cents[0]), b: money(b.cents[0]), by: money(b.cents[0] - a.cents[0]) });
  if (a.date !== b.date) out.push({ field: 'date', a: a.date || '—', b: b.date || '—' });
  const ra = a.refs.join(' '), rb = b.refs.join(' '); if (ra !== rb) out.push({ field: 'reference', a: ra || '—', b: rb || '—' });
  const onlyA = [...a.words].filter((x) => !b.words.has(x)), onlyB = [...b.words].filter((x) => !a.words.has(x));
  if (onlyA.length || onlyB.length) out.push({ field: 'description', a: onlyA.join(' ') || '—', b: onlyB.join(' ') || '—' });
  return out;
};

/** rows that appear more than once within one document with the same amount, date and reference */
function repeats(rows) {
  const by = new Map();
  rows.forEach((r) => { const k = r.cents[0] + '|' + r.date + '|' + r.refs.join(' ') + '|' + [...r.words].sort().join(' '); (by.get(k) || by.set(k, []).get(k)).push(r); });
  return [...by.values()].filter((v) => v.length > 1);
}

/**
 * compare(A, B) -> { pairs, onlyA, onlyB, repeatsA, repeatsB, totals, assumed }.
 * Rows are paired one to one, strongest first; a pair needs a score of at least WEIGHTS.need (a shared reference, a shared amount, or a shared date with most words).
 * A pair is 'same' when amount, date and reference agree, else 'differs', with the fields that differ. What is left over is only in one document.
 */
export function compare(textA, textB, { pagesA = null, pagesB = null } = {}) {
  const A = readRows(textA, { pages: pagesA }), B = readRows(textB, { pages: pagesB });
  const cand = [];
  A.rows.forEach((a, i) => B.rows.forEach((b, j) => { const y = why(a, b); if (y.score >= WEIGHTS.need) cand.push({ i, j, y, gap: Math.abs(i / (A.rows.length || 1) - j / (B.rows.length || 1)) }); }));
  cand.sort((x, y) => y.y.score - x.y.score || x.gap - y.gap);
  const usedA = new Set(), usedB = new Set(), pairs = [];
  for (const c of cand) {
    if (usedA.has(c.i) || usedB.has(c.j)) continue;
    usedA.add(c.i); usedB.add(c.j);
    const a = A.rows[c.i], b = B.rows[c.j], diff = differences(a, b);
    pairs.push({ a, b, reasons: c.y.reasons, diff, verdict: diff.some((d) => d.field !== 'description') ? 'differs' : 'same' });
  }
  pairs.sort((x, y) => x.a.page - y.a.page || x.a.line - y.a.line);
  const onlyA = A.rows.filter((_, i) => !usedA.has(i)), onlyB = B.rows.filter((_, i) => !usedB.has(i));
  const sum = (rows) => rows.reduce((n, r) => n + r.cents[0], 0);
  return { pairs, onlyA, onlyB, repeatsA: repeats(A.rows), repeatsB: repeats(B.rows), assumed: [...new Set([...A.assumed, ...B.assumed])],
    totals: { a: sum(A.rows), b: sum(B.rows), difference: sum(B.rows) - sum(A.rows), rowsA: A.rows.length, rowsB: B.rows.length } };
}

/** the comparison as a table anyone can check against the two files */
export function auditCsv(r, nameA, nameB) {
  const q = (s) => '"' + String(s ?? '').replaceAll('"', '""') + '"';
  const out = [['verdict', 'why paired', 'differences', nameA + ' page', nameA + ' line', nameA + ' text', nameB + ' page', nameB + ' line', nameB + ' text']];
  for (const p of r.pairs) out.push([p.verdict, p.reasons.join('; '), p.diff.map((d) => `${d.field}: ${d.a} -> ${d.b}`).join('; '), p.a.page, p.a.line, p.a.raw, p.b.page, p.b.line, p.b.raw]);
  for (const a of r.onlyA) out.push(['only in first', '', '', a.page, a.line, a.raw, '', '', '']);
  for (const b of r.onlyB) out.push(['only in second', '', '', '', '', '', b.page, b.line, b.raw]);
  return out.map((row) => row.map(q).join(',')).join('\n');
}
