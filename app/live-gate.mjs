// live-gate.mjs: what is about to be public is read for personal details first, and nothing that fired goes out until the person has allowed that very thing.
//   shapes   secrets, bank and card numbers, ID numbers, emails, phone numbers, network addresses (hyphae/ai-shapes.mjs), with disguises taken off
//   judge    names, places, street addresses and handles: the reader on this computer (hyphae/ai-judge.py: Presidio and spaCy). It reads English
//   people   the names in the person's own contacts, whole or in part, however they are written
// Where the judge cannot read (no reader here, another language), that itself is a finding to allow: the gate never says "clean" of what it did not read.
// It does not find what is private only by its meaning (somebody's illness, who left whom), nor anything inside a picture. The person still has to read the page.
//
// WHAT IS ALLOWED is remembered by a salted hash, for one page or form only (`scope`), with the website's secrets on this device. A new value fires again, wherever it is.
import { shapesIn, plainForm } from './hyphae/ai-shapes.mjs';
import { CLEARED } from './hyphae/ai-cleared.mjs';

const te = new TextEncoder(), hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const NAMES = { privkey: 'Private key', jwt: 'Sign-in token', apikey: 'API key', fblink: 'Foldbase link', secret: 'Password or key', iban: 'Bank account', card: 'Card number', idnum: 'ID number', email: 'Email', ip: 'Network address', mac: 'Network address', number: 'Phone or number',
  PERSON: 'Name', NAME: 'Possible name', LOCATION: 'Place', ADDRESS: 'Street address', HANDLE: 'Handle', NRP: 'Nationality, religion or politics', unread: 'Not checked' };
const SKIP = new Set(['DATE_TIME', 'URL', 'EMAIL_ADDRESS', 'IP_ADDRESS']);   // a date alone names nobody; the others are found by their shape
const DAY = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})$/;   // regex-ok: a date written in digits
const LEAST = 7;   // typed gap: how many digits could be a phone number, hand-set
const WORD = /[\p{L}\p{M}]+/gu;   // regex-ok: letters, in any script

/** the words a visitor or a search engine could read in a built page: its text, and what its links and pictures say */
export function textOf(html) {
  const un = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');   // regex-ok: HTML's own marks
  const body = String(html).replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<meta http-equiv[^>]*>/gi, '');   // regex-ok: HTML's own marks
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

/** what fired, once for each value: [{ kind, name, value, near, times }]. `reader`: { judge, people }, or the judge alone. `judge(texts)` -> spans with a kind, or null where there is no reader */
export async function review(texts, reader = null) {
  const { judge = null, people = [] } = typeof reader === 'function' ? { judge: reader } : reader || {}, known = knownIn(people);
  const plain = texts.map((t) => plainForm(t)).filter((t) => t.trim()), found = new Map();
  const add = (kind, value, near) => { const v = value.replace(/\s+/g, ' ').trim(); if (!v) return; const k = `${kind}|${v.toLowerCase()}`, had = found.get(k); if (had) had.times++; else found.set(k, { kind, name: NAMES[kind] || 'Personal detail', value: v, near, times: 1 }); };   // regex-ok: spaces
  const around = (t, a, b) => `${a > 30 ? '…' : ''}${t.slice(Math.max(0, a - 30), b + 30)}${b + 30 < t.length ? '…' : ''}`.replace(/\s+/g, ' ');   // regex-ok: spaces
  let judged = null, why = 'no name reader on this device';
  if (judge && plain.length) try { judged = await judge(plain); if (judged && (!Array.isArray(judged) || judged.length !== plain.length)) judged = null; } catch (e) { why = 'the name reader stopped'; }
  if (plain.length && !judged) add('unread', `Names and places: ${why}`, '');
  plain.forEach((t, i) => {
    const shapes = shapesIn(t).filter((s) => { const v = t.slice(s.start, s.end); return s.kind !== 'url' && (s.kind !== 'number' || (v.replace(/\D/g, '').length >= LEAST && !DAY.test(v.trim()))); });   // regex-ok: digits
    for (const m of known.size ? t.matchAll(WORD) : []) if (known.has(m[0].toLowerCase())) add('PERSON', m[0], around(t, m.index, m.index + m[0].length));
    for (const s of shapes) add(s.kind, t.slice(s.start, s.end), around(t, s.start, s.end));
    if (!judged) return;
    const read = readable(t); if (!read) add('unread', 'Names and places in text that is not English', around(t, 0, 40));
    const spans = (judged[i] || []).filter((s) => (read || ['PERSON', 'NAME', 'ADDRESS', 'HANDLE'].includes(s.kind)) && !SKIP.has(s.kind) && !shapes.some((x) => s.start < x.end && s.end > x.start)).sort((a, b) => a.start - b.start || b.end - a.end), one = [];
    const dates = (judged[i] || []).filter((s) => s.kind === 'DATE_TIME');
    for (const s of spans) {   // overlapping or neighbouring pieces of one name are one finding; a word the reader calls a date and only a "proper noun" is a date
      if (s.kind === 'NAME' && dates.some((d) => s.start >= d.start && s.end <= d.end)) continue;
      const last = one.at(-1), meets = last && (s.start < last.end || (s.kind === 'NAME' && last.kind === 'NAME' && /^ $/.test(t.slice(last.end, s.start))));   // regex-ok: one space
      if (!meets) { one.push({ ...s }); continue; }
      if (last.kind === 'NAME' || s.kind === 'ADDRESS') last.kind = s.kind; last.end = Math.max(last.end, s.end);
    }
    for (const s of one) add(s.kind, t.slice(s.start, s.end), around(t, s.start, s.end));
  });
  return [...found.values()];
}

/* ---- allowing ---- */
const markOf = async (salt, scope, f) => hex(await crypto.subtle.digest('SHA-256', te.encode(`foldbase-live-allow/1|${salt}|${scope}|${f.kind}|${f.value.toLowerCase()}`))).slice(0, 32);
/** nothing goes out while this is thrown. `findings`: what has not been allowed */
export class GateError extends Error { constructor(scope, findings) { super('It has personal details that have not been allowed.'); this.name = 'GateError'; this.code = 'gate'; this.scope = scope; this.findings = findings; } }
/** read `texts`, and throw unless everything that fired was allowed for this scope. `state` is where the website's secrets are kept (site-publish.mjs) */
export async function gate(state, scope, texts, reader) {
  const a = state.allowed || { salt: '', marks: [] }, left = [];
  for (const f of await review(texts, reader)) if (!a.salt || !a.marks.includes(await markOf(a.salt, scope, f))) left.push(f);
  if (left.length) throw new GateError(scope, left);
}
/** the person allowed exactly these. The caller keeps `state` */
export async function allow(state, scope, findings) {
  const a = state.allowed || { salt: hex(crypto.getRandomValues(new Uint8Array(16))), marks: [] };
  for (const f of findings) { const m = await markOf(a.salt, scope, f); if (!a.marks.includes(m)) a.marks.push(m); }
  state.allowed = a; return state;
}
