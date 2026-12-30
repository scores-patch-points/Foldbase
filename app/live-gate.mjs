// live-gate.mjs: what is about to be public is read for personal details first, and nothing that fired goes out until the person has allowed that very thing.
//   shapes   secrets, bank and card numbers, ID numbers, emails, phone numbers, network addresses (hyphae/ai-shapes.mjs), with disguises taken off
//   judge    THE STANDARD CHECK: Microsoft Presidio as published, on this computer (pii-check.py, which anybody can run by hand on the same text). It reads English. Everything else here is an extra of ours:
//            it can add a finding and never takes one of Presidio's away. Each finding says what caught it (`by`), and `report` holds the rest: the version, the rules, and what Presidio thought too weak to ask about
//   people   the names in the person's own contacts, whole or in part, however they are written
// Where the judge cannot read (no reader here, another language), that itself is a finding to allow: the gate never says "clean" of what it did not read.
// It does not find what is private only by its meaning (somebody's illness, who left whom), nor anything inside a picture. The person still has to read the page.
//
// WHAT IS ALLOWED is remembered by a salted hash, for one page or form only (`scope`), with the website's secrets on this device. A new value fires again, wherever it is.
import { shapesIn, plainForm } from './hyphae/ai-shapes.mjs';
import { CLEARED } from './hyphae/ai-cleared.mjs';

const te = new TextEncoder(), hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const NAMES = { privkey: 'Private key', jwt: 'Sign-in token', apikey: 'API key', fblink: 'Foldbase link', secret: 'Password or key', iban: 'Bank account', card: 'Card number', idnum: 'ID number', email: 'Email', ip: 'Network address', mac: 'Network address', number: 'Phone or number',
  EMAIL_ADDRESS: 'Email', IP_ADDRESS: 'Network address', MAC_ADDRESS: 'Network address', PHONE_NUMBER: 'Phone number', CREDIT_CARD: 'Card number', US_BANK_NUMBER: 'Bank account', IBAN_CODE: 'Bank account', US_SSN: 'ID number', US_ITIN: 'ID number', US_PASSPORT: 'ID number', US_DRIVER_LICENSE: 'ID number', UK_NHS: 'ID number', MEDICAL_LICENSE: 'ID number', CRYPTO: 'Crypto wallet', UUID: 'ID number', AGE: 'Age', ORGANIZATION: 'Organization',
  PERSON: 'Name', NAME: 'Possible name', LOCATION: 'Place', ADDRESS: 'Street address', HANDLE: 'Handle', NRP: 'Nationality, religion or politics', unread: 'Not checked' };
const SKIP = new Set(['DATE_TIME', 'URL']);   // a date or a web address alone names nobody: in the report, not asked about
const WEAK = 0.35;   // typed gap: below this score Presidio's finding is in the report and is not asked about
const OURS = 'Foldbase extra check';
// ours: a handle, and a street with its number (from the Fold's scripts/pii/engine.py)
const EXTRAS = [['HANDLE', /(?<![\w.])@[A-Za-z0-9_.]{2,}/g], ['ADDRESS', /\b\d{1,5}\s+(?:[A-Za-z]+\s+){1,2}(?:st|street|ave|avenue|rd|road|blvd|lane|ln|dr|drive|way|ct|court)\b/gi]];   // regex-ok: the shapes of a handle and a street address
/** what pii-check.py answered for one text -> spans */
export const spansOf = (a) => (Array.isArray(a) ? a : [...a.presidio.map((s) => ({ ...s, by: `Presidio ${s.rule} ${s.score.toFixed(2)}` })), ...a.nouns.map(([start, end]) => ({ start, end, kind: 'NAME' }))]);
const DAY = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})$/;   // regex-ok: a date written in digits
const LEAST = 7;   // typed gap: how many digits could be a phone number, hand-set
const WORD = /[\p{L}\p{M}]+/gu;   // regex-ok: letters, in any script

/** the words a visitor or a search engine could read in a built page: its text, and what its links and pictures say */
export function textOf(html) {
  const un = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');   // regex-ok: HTML's own marks
  const body = String(html).replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<meta (?:http-equiv|name="viewport")[^>]*>/gi, '');   // regex-ok: HTML's own marks
  const said = [...body.matchAll(/<!--([\s\S]*?)-->|\b(?:href|src|alt|title|content|value|placeholder|aria-label)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => m[1] ?? m[2] ?? m[3] ?? '').filter((s) => s && !s.startsWith('data:'));   // regex-ok: HTML's own marks
  return un([body.replace(/<!--[\s\S]*?-->/g, '').replace(/<\/?(?:p|div|h\d|li|ul|ol|tr|td|th|table|section|article|header|footer|main|nav|title|head|body|html|br|hr|blockquote|pre|figure|figcaption|details|summary)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, ''), ...said].join('\n'));   // regex-ok: HTML's own marks. A tag inside a word joins it, so a split address is still read whole
}
/** every piece of writing in a form's definition. `not`: ids that are the app's own */
export function textsOf(value, not = new Set(), out = []) {
  if (typeof value === 'string') { if (value.trim() && !not.has(value)) out.push(value); }
  else if (value && typeof value === 'object') for (const x of Object.values(value)) textsOf(x, not, out);
  return out;
}

const LISTS = Object.entries(CLEARED).map(([lang, words]) => [lang, new Set(words.split(' '))]);
/** can the judge read this? It knows English: enough words and few of them English small words means it does not */
function readable(text) {
  const words = [...text.matchAll(WORD)].map((m) => m[0].toLowerCase()); if (words.length < 8) return [...text].every((c) => c.codePointAt(0) < 0x250 || !/\p{L}/u.test(c));   // regex-ok: a letter of any script. typed gap: eight words
  const n = Object.fromEntries(LISTS.map(([lang, set]) => [lang, words.filter((w) => set.has(w)).length])), best = Math.max(...Object.values(n)); return n.en > 0 && n.en === best;
}

/** the words of these names, but for the small words of a language ("de", "may") */
function knownIn(people) { const out = new Set(); for (const p of people) for (const m of String(p || '').matchAll(WORD)) { const w = m[0].toLowerCase(); if ([...w].length > 1 && !LISTS.some(([, set]) => set.has(w))) out.add(w); } return out; }

/** what fired, once for each value: [{ kind, name, value, near, times, by }]. `report` is filled with { about, weak }. `reader`: { judge, people }, or the judge alone. `judge(texts)` -> spans with a kind, or null where there is no reader */
export async function review(texts, reader = null, report = {}) {
  const { judge = null, people = [], about = null } = typeof reader === 'function' ? { judge: reader } : reader || {}, known = knownIn(people);
  const plain = texts.map((t) => plainForm(t)).filter((t) => t.trim()), found = new Map();
  const add = (kind, value, near, by = [OURS]) => { const v = value.replace(/\s+/g, ' ').trim(); if (!v) return; const k = `${kind}|${v.toLowerCase()}`, had = found.get(k); if (had) { had.times++; for (const b of by) if (!had.by.includes(b)) had.by.push(b); } else found.set(k, { kind, name: NAMES[kind] || 'Personal detail', value: v, near, times: 1, by: [...by] }); };   // regex-ok: spaces
  const around = (t, a, b) => `${a > 30 ? '…' : ''}${t.slice(Math.max(0, a - 30), b + 30)}${b + 30 < t.length ? '…' : ''}`.replace(/\s+/g, ' ');   // regex-ok: spaces
  let judged = null, why = 'no name reader on this device';
  if (judge && plain.length) try { judged = await judge(plain); if (judged && (!Array.isArray(judged) || judged.length !== plain.length)) judged = null; } catch (e) { why = 'the name reader stopped'; }
  if (judged) judged = judged.map(spansOf);
  Object.assign(report, { checked: !!judged || !plain.length, about: about ? about() : null, weak: [] });
  if (plain.length && !judged) add('unread', `Names and places: ${why}`, '');
  plain.forEach((t, i) => {
    const shapes = shapesIn(t).filter((s) => { const v = t.slice(s.start, s.end); return s.kind !== 'url' && (s.kind !== 'number' || (v.replace(/\D/g, '').length >= LEAST && !DAY.test(v.trim()))); });   // regex-ok: digits
    for (const m of known.size ? t.matchAll(WORD) : []) if (known.has(m[0].toLowerCase())) add('PERSON', m[0], around(t, m.index, m.index + m[0].length));
    const theirs = judged ? judged[i] || [] : [], byOf = (a, b) => [...new Set(theirs.filter((s) => s.by && s.start < b && s.end > a && !SKIP.has(s.kind)).map((s) => s.by))];
    for (const s of shapes) { const by = byOf(s.start, s.end); add(s.kind, t.slice(s.start, s.end), around(t, s.start, s.end), by.length ? by : undefined); }
    const extra = EXTRAS.flatMap(([kind, re]) => [...t.matchAll(re)].map((m) => ({ start: m.index, end: m.index + m[0].length, kind }))).filter((s) => !shapes.some((x) => s.start < x.end && s.end > x.start));
    for (const s of theirs) if (s.by && (SKIP.has(s.kind) || s.score < WEAK)) report.weak.push({ kind: s.kind, value: t.slice(s.start, s.end), by: s.by });
    if (!judged) { for (const s of extra) add(s.kind, t.slice(s.start, s.end), around(t, s.start, s.end)); return; }
    const read = readable(t); if (!read) add('unread', 'Names and places in text that is not English', around(t, 0, 40));
    const spans = [...theirs, ...extra].filter((s) => (read || !['LOCATION', 'NRP'].includes(s.kind)) && !SKIP.has(s.kind) && !(s.score < WEAK) && !shapes.some((x) => s.start >= x.start && s.end <= x.end)).sort((a, b) => a.start - b.start || b.end - a.end), one = [];
    const dates = (judged[i] || []).filter((s) => s.kind === 'DATE_TIME');
    for (const s of spans) {   // overlapping or neighbouring pieces of one name are one finding; a word the reader calls a date and only a "proper noun" is a date
      if (s.kind === 'NAME' && dates.some((d) => s.start >= d.start && s.end <= d.end)) continue;
      const last = one.at(-1), meets = last && (s.start < last.end || (s.kind === 'NAME' && last.kind === 'NAME' && /^ $/.test(t.slice(last.end, s.start))));   // regex-ok: one space
      if (!meets) { one.push({ ...s, by: [s.by || OURS] }); continue; }
      if (s.by && !last.by.includes(s.by)) last.by = [...last.by.filter((b) => b !== OURS), s.by];
      if (last.kind === 'NAME' || s.kind === 'ADDRESS') last.kind = s.kind; last.end = Math.max(last.end, s.end);
    }
    for (const s of one) add(s.kind, t.slice(s.start, s.end), around(t, s.start, s.end), s.by);
  });
  return [...found.values()];
}

/* ---- allowing ---- */
const markOf = async (salt, scope, f) => hex(await crypto.subtle.digest('SHA-256', te.encode(`foldbase-live-allow/1|${salt}|${scope}|${f.kind}|${f.value.toLowerCase()}`))).slice(0, 32);
/** nothing goes out while this is thrown. `findings`: what has not been allowed */
export class GateError extends Error { constructor(scope, findings, report = null) { super('It has personal details that have not been allowed.'); this.name = 'GateError'; this.code = 'gate'; this.scope = scope; this.findings = findings; this.report = report; } }
/** read `texts`, and throw unless everything that fired was allowed for this scope; -> the report. `state` is where the website's secrets are kept (site-publish.mjs)
 *  `files`: names of files nothing here can read, each to be allowed. `must`: the standard check has to have run; without it this throws and there is nothing to allow */
export async function gate(state, scope, texts, reader, { files = [], must = false } = {}) {
  const a = state.allowed || { salt: '', marks: [] }, left = [], report = {}, fired = await review(texts, reader, report);
  if (must && !report.checked) throw Object.assign(new Error('This needs the personal-details checker.'), { code: 'nochecker' });
  for (const f of [...fired, ...files.map((value) => ({ kind: 'unread', name: 'File not checked', value, near: '', times: 1, by: [] }))]) if (!a.salt || !a.marks.includes(await markOf(a.salt, scope, f))) left.push(f);
  report.fired = fired; if (left.length) throw new GateError(scope, left, report); return report;
}
/** the person allowed exactly these. The caller keeps `state` */
export async function allow(state, scope, findings) {
  const a = state.allowed || { salt: hex(crypto.getRandomValues(new Uint8Array(16))), marks: [] };
  for (const f of findings) { const m = await markOf(a.salt, scope, f); if (!a.marks.includes(m)) a.marks.push(m); }
  state.allowed = a; return state;
}
