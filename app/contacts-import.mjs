// contacts-import.mjs: an address book from a file (many vCards in one .vcf, or the CSV Google and others write), from the phone's own picker, or from
// who this person already writes with. Nothing is sent anywhere. The same person twice is one contact.
import { parseContact } from './dav.mjs';

export const MOST = 5000;   // typed gap: hand-set
const has = (s, w) => s.toLowerCase().includes(w);

/** vCards as Apple, Google and older phones write them: a group before the name (item1.EMAIL), and quoted-printable text */
function plainCard(card) {
  const lines = card.replaceAll('\r\n', '\n').split('\n'), out = [];
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i]; const c = l.indexOf(':'); if (c < 0) { out.push(l); continue; }
    let head = l.slice(0, c), value = l.slice(c + 1);
    if (has(head, 'quoted-printable')) {
      while (value.endsWith('=') && i + 1 < lines.length) value = value.slice(0, -1) + lines[++i];
      const bytes = []; for (let k = 0; k < value.length; k++) { const n = value[k] === '=' ? parseInt(value.slice(k + 1, k + 3), 16) : NaN; if (Number.isNaN(n)) bytes.push(...new TextEncoder().encode(value[k])); else { bytes.push(n); k += 2; } }
      value = new TextDecoder().decode(Uint8Array.from(bytes)).replaceAll('\n', '\\n');
    }
    const name = head.split(';')[0], dot = name.indexOf('.'); if (dot >= 0) head = head.slice(dot + 1);
    out.push(head + ':' + value);
  }
  return out.join('\n');
}
export function fromVcf(text) {
  const out = []; let rest = String(text);
  for (let a; (a = rest.toUpperCase().indexOf('BEGIN:VCARD')) >= 0 && out.length < MOST;) {
    const end = rest.toUpperCase().indexOf('END:VCARD', a); if (end < 0) break;
    const c = parseContact(plainCard(rest.slice(a, end))); if (c && (c.name || c.emails.length || c.phones.length)) out.push(c);
    rest = rest.slice(end + 9);
  }
  return out;
}

function csvRows(text) {
  const rows = []; let row = [], cell = '', q = false; const t = String(text).replace('\uFEFF', '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace('\r', '')); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
export function fromCsv(text) {
  const [head, ...rows] = csvRows(text); if (!head) return [];
  const h = head.map((x) => x.trim().toLowerCase()), at = (...names) => names.map((n) => h.indexOf(n)).find((i) => i >= 0) ?? -1;
  const full = at('name', 'full name', 'display name'), first = at('first name', 'given name'), mid = at('middle name', 'additional name'), last = at('last name', 'family name', 'surname'), org = at('organization name', 'organization 1 - name', 'company', 'organization'), notes = at('notes');
  const cols = (what) => h.map((n, i) => [n, i]).filter(([n]) => has(n, what) && !has(n, 'label') && !has(n, 'type') && !has(n, 'display name')).map(([, i]) => i), mails = cols('e-mail').concat(cols('email')), tels = cols('phone');
  const get = (r, i) => (i >= 0 ? String(r[i] || '').trim() : ''), many = (r, is) => is.flatMap((i) => get(r, i).split(' ::: ')).map((x) => x.trim()).filter(Boolean);
  return rows.slice(0, MOST).map((r) => ({ uid: '', name: get(r, full) || [first, mid, last].map((i) => get(r, i)).filter(Boolean).join(' '), emails: many(r, mails).map((x) => x.toLowerCase()).filter((x) => x.includes('@')), phones: many(r, tels), org: get(r, org), notes: get(r, notes).slice(0, 2000) }))
    .filter((c) => c.name || c.emails.length || c.phones.length);
}
/** a file from a phone or a computer: UTF-8, or the UTF-16 some programs write */
export function textOf(bytes) { const u = new Uint8Array(bytes); return new TextDecoder(u[0] === 0xff && u[1] === 0xfe ? 'utf-16le' : u[0] === 0xfe && u[1] === 0xff ? 'utf-16be' : 'utf-8').decode(u); }
export const fromFile = (text) => (String(text).toUpperCase().includes('BEGIN:VCARD') ? fromVcf(text) : fromCsv(text));
/** what the phone's picker gives (navigator.contacts.select) */
export const fromPicker = (list) => (list || []).map((c) => ({ uid: '', name: ((c.name || [])[0] || '').trim(), emails: (c.email || []).map((x) => x.toLowerCase()), phones: c.tel || [], org: '', notes: '' })).filter((c) => c.name || c.emails.length || c.phones.length);

/** the last nine digits: the same number with and without its country. Shorter ones are compared whole. */
export const phoneKey = (t) => { const d = [...String(t)].filter((c) => c >= '0' && c <= '9').join(''); return d.length >= 7 ? d.slice(-9) : ''; };
const keysOf = (c) => [...(c.emails || []).map((e) => 'e' + String(e).toLowerCase()), ...(c.phones || []).map(phoneKey).filter(Boolean).map((p) => 'p' + p)];
const union = (a = [], b = [], key) => { const seen = new Set(a.map(key)); return [...a, ...b.filter((x) => !seen.has(key(x)) && seen.add(key(x)))]; };
const merged = (a, b) => ({ ...a, name: a.name || b.name, emails: union(a.emails, b.emails, (x) => String(x).toLowerCase()), phones: union(a.phones, b.phones, (x) => phoneKey(x) || x), org: a.org || b.org || '', notes: a.notes || b.notes || '' });
/** { add, change }: people who are new, and ones kept here (`pending`: not from a server) who gain something. By email or phone; with neither, by the same name. */
export function sortOut(have, incoming) {
  const by = new Map(), rows = [], put = (r) => { for (const k of keysOf(r.c)) if (!by.has(k)) by.set(k, r); const n = 'n' + String(r.c.name).trim().toLowerCase(); if (r.c.name && !by.has(n)) by.set(n, r); };
  for (const c of have) { const r = { c, was: c }; rows.push(r); put(r); }
  for (const c of incoming) {
    const ks = keysOf(c), hit = ks.map((k) => by.get(k)).find(Boolean) || (ks.length ? null : by.get('n' + String(c.name).trim().toLowerCase()));
    if (hit) { hit.c = merged(hit.c, c); put(hit); } else { const r = { c: merged({ emails: [], phones: [] }, c), was: null }; rows.push(r); put(r); }
  }
  const size = (c) => [c.name, c.org, c.notes, ...(c.emails || []), ...(c.phones || [])].join('|');
  return { add: rows.filter((r) => !r.was).map((r) => r.c), change: rows.filter((r) => r.was && r.was.pending && size(r.c) !== size(r.was)).map((r) => r.c) };
}
/** people written to, or heard from twice, who are not contacts yet; the most mail first */
export function fromMail(mail, have, own = []) {
  const known = new Set([...have.flatMap((c) => c.emails || []), ...own].map((x) => String(x).toLowerCase())), n = new Map();
  const parts = (a) => { const s = String(a), i = s.lastIndexOf('<'); return i < 0 ? { mail: s.trim().toLowerCase(), name: '' } : { mail: s.slice(i + 1).split('>')[0].trim().toLowerCase(), name: s.slice(0, i).replaceAll('"', '').trim() }; };
  for (const m of mail) for (const [who, w] of m.box === 'sent' ? [].concat(m.to || []).map((t) => [t, 2]) : [[m.from, 1]]) {
    const p = parts(who); if (!p.mail.includes('@') || known.has(p.mail) || ['noreply', 'no-reply', 'donotreply', 'do-not-reply', 'notification', 'mailer-daemon', 'newsletter'].some((x) => p.mail.includes(x))) continue;
    const r = n.get(p.mail) || { name: '', emails: [p.mail], phones: [], n: 0 }; r.n += w; r.name = r.name || p.name; n.set(p.mail, r);
  }
  return [...n.values()].filter((r) => r.n >= 2).sort((a, b) => b.n - a.n).slice(0, 50).map((r) => ({ ...r, name: r.name || r.emails[0] }));
}
