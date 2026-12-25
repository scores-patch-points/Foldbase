// dav.mjs: calendars and contacts over CalDAV and CardDAV (iCloud, Fastmail, Yahoo, Nextcloud and others), with a service password. Plain HTTPS
// requests, so this runs on the helper device, not in a page (a page is not allowed to make them). Dependency-free.
// Text patterns here are on the file formats (XML, iCalendar, vCard), not on language.   // regex-ok: file formats

/* ---- a small, tolerant XML reader: element name (prefix dropped), attributes, children, text ---- */
function xmlTree(src) {
  const root = { name: '#', kids: [], text: '' }; const stack = [root]; const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g;   // regex-ok: XML
  let m;
  const un = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (a, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (a, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');   // regex-ok: XML entities
  while ((m = re.exec(src))) {
    if (m[1] !== undefined) stack[stack.length - 1].text += m[1];
    else if (m[3]) {
      const name = m[3].replace(/^.*:/, '').toLowerCase();   // regex-ok: XML prefix
      if (m[2]) { if (stack.length > 1) stack.pop(); }
      else { const e = { name, kids: [], text: '', attr: m[4] || '' }; stack[stack.length - 1].kids.push(e); if (!m[5]) stack.push(e); }
    } else if (m[6] !== undefined) stack[stack.length - 1].text += un(m[6]);
  }
  return root;
}
const find = (e, name) => { for (const k of e.kids) { if (k.name === name) return k; const d = find(k, name); if (d) return d; } return null; };
const all = (e, name, out = []) => { for (const k of e.kids) { if (k.name === name) out.push(k); all(k, name, out); } return out; };
const textOf = (e) => (e ? e.text.trim() : '');

/* ---- iCalendar ---- */
const unfoldLines = (t) => t.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);   // regex-ok: iCalendar folding
const unesc = (s) => String(s).replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');   // regex-ok: iCalendar escapes
const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');   // regex-ok: iCalendar escapes
function prop(line) {   // NAME;PARAM=x:value
  const i = line.indexOf(':'); if (i < 0) return null; const head = line.slice(0, i).split(';'), params = {};
  for (const p of head.slice(1)) { const [k, ...v] = p.split('='); params[k.toUpperCase()] = v.join('=').replace(/^"|"$/g, ''); }   // regex-ok: iCalendar parameter
  return { name: head[0].toUpperCase(), params, value: line.slice(i + 1) };
}
/** wall-clock time in a named zone as a UTC instant */
function zoned(y, mo, d, h, mi, s, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s); let t = guess;
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    for (let i = 0; i < 2; i++) { const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, +x.value])); t += guess - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second); }
  } catch (e) { /* an unknown zone name is read as UTC */ }
  return new Date(t);
}
function when(p) {
  if (!p) return null; const v = p.value.trim(), m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/.exec(v); if (!m) return null;   // regex-ok: iCalendar date
  if (m[4] === undefined) return { day: `${m[1]}-${m[2]}-${m[3]}`, allDay: true };
  const at = m[7] ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : zoned(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6], p.params.TZID || 'UTC');
  return { at: at.toISOString(), allDay: false };
}
export function parseEvents(ics) {
  const out = []; let cur = null, depth = 0;
  for (const line of unfoldLines(String(ics))) {
    if (line === 'BEGIN:VEVENT') { cur = []; depth = 0; continue; }
    if (line === 'END:VEVENT') { if (cur) { const p = Object.fromEntries(cur.map((x) => [x.name, x])), s = when(p.DTSTART), e = when(p.DTEND);
      if (p.UID && s) out.push({ uid: p.UID.value.trim(), title: unesc(p.SUMMARY ? p.SUMMARY.value : '') || '(no title)', start: s.allDay ? s.day : s.at, end: e ? (e.allDay ? e.day : e.at) : '', allDay: s.allDay, place: unesc(p.LOCATION ? p.LOCATION.value : ''), notes: unesc(p.DESCRIPTION ? p.DESCRIPTION.value : '').slice(0, 4000), repeats: p.RRULE ? p.RRULE.value : '', cancelled: !!p.STATUS && p.STATUS.value.trim().toUpperCase() === 'CANCELLED' }); } cur = null; continue; }
    if (cur) { if (/^BEGIN:/.test(line)) depth++; else if (/^END:/.test(line)) depth--; else if (!depth) { const p = prop(line); if (p) cur.push(p); } }   // regex-ok: iCalendar block
  }
  return out;
}
/** at most `max` of a calendar's events, and how many there were: what repeats is kept first (one entry stands for years), then the latest. The order they came in stays. */
export function keepNewest(events, max) {
  if (events.length <= max) return { kept: events, found: events.length };
  const at = (e) => Date.parse(e.start) || 0, chosen = new Set([...events].sort((a, b) => (b.repeats ? 1 : 0) - (a.repeats ? 1 : 0) || at(b) - at(a)).slice(0, max));
  return { kept: events.filter((e) => chosen.has(e)), found: events.length };
}
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');   // regex-ok: iCalendar date
export function buildEvent({ uid, title, start, end, allDay, place, notes }) {
  const day = (s) => s.replace(/-/g, '').slice(0, 8);
  const dt = (k, v) => (allDay ? `${k};VALUE=DATE:${day(v)}` : `${k}:${stamp(new Date(v))}`);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Foldbase//EN', 'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp(new Date())}`, dt('DTSTART', start)];
  if (end) lines.push(dt('DTEND', end)); lines.push(`SUMMARY:${esc(title)}`); if (place) lines.push(`LOCATION:${esc(place)}`); if (notes) lines.push(`DESCRIPTION:${esc(notes)}`);
  lines.push('END:VEVENT', 'END:VCALENDAR'); return lines.join('\r\n') + '\r\n';
}

/* ---- vCard ---- */
export function parseContact(vcf) {
  const c = { uid: '', name: '', emails: [], phones: [], org: '', notes: '' };
  for (const line of unfoldLines(String(vcf))) {
    const p = prop(line); if (!p) continue; const v = unesc(p.value).trim();
    if (p.name === 'UID') c.uid = v; else if (p.name === 'FN') c.name = v; else if (p.name === 'EMAIL' && v) c.emails.push(v.toLowerCase()); else if (p.name === 'TEL' && v) c.phones.push(v);
    else if (p.name === 'ORG') c.org = v.split(';').filter(Boolean).join(', '); else if (p.name === 'NOTE') c.notes = v.slice(0, 2000);
    else if (p.name === 'N' && !c.name) c.name = p.value.split(';').slice(0, 2).reverse().filter(Boolean).join(' ');
  }
  return c.uid || c.name || c.emails.length ? c : null;
}
export const buildContact = ({ uid, name, emails = [], phones = [], org, notes }) => ['BEGIN:VCARD', 'VERSION:3.0', `UID:${uid}`, `FN:${esc(name)}`, `N:${esc(name)};;;;`, ...emails.map((e) => `EMAIL:${esc(e)}`), ...phones.map((t) => `TEL:${esc(t)}`), ...(org ? [`ORG:${esc(org)}`] : []), ...(notes ? [`NOTE:${esc(notes)}`] : []), 'END:VCARD'].join('\r\n') + '\r\n';

/* ---- the server ---- */
export function dav({ url, user, pass, fetch: f = globalThis.fetch, allowInsecure = false }) {
  const base = new URL(url);
  if (base.protocol !== 'https:' && !allowInsecure) throw new Error('a calendar or contacts address must start with https://');
  const auth = 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
  const abs = (href) => { const u = new URL(href, base); if (u.origin !== base.origin) throw new Error('the server pointed to another address; not followed'); return u.href; };
  async function call(method, href, { depth, body, headers = {} } = {}) {
    const r = await f(abs(href), { method, redirect: 'follow', headers: { authorization: auth, ...(depth != null ? { depth: String(depth) } : {}), ...(body ? { 'content-type': 'application/xml; charset=utf-8' } : {}), ...headers }, body, signal: AbortSignal.timeout(30000) });
    if (r.status === 401 || r.status === 403) throw new Error('the server refused the sign-in');
    if (r.status >= 400 && r.status !== 404) throw new Error(`the server answered ${r.status} to ${method}`);
    return r;
  }
  const multi = async (method, href, body, depth) => { const r = await call(method, href, { depth, body }); const t = await r.text(); return all(xmlTree(t), 'response'); };
  const hrefOf = (resp) => textOf(find(resp, 'href'));
  const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:card="urn:ietf:params:xml:ns:carddav"';
  async function homes() {
    let start = base.pathname;
    const first = await multi('PROPFIND', start, `<d:propfind ${NS}><d:prop><d:current-user-principal/><c:calendar-home-set/><card:addressbook-home-set/></d:prop></d:propfind>`, 0);
    let cal = textOf(find(first[0] || { kids: [] }, 'calendar-home-set') && find(find(first[0], 'calendar-home-set'), 'href')), book = textOf(find(first[0] || { kids: [] }, 'addressbook-home-set') && find(find(first[0], 'addressbook-home-set'), 'href'));
    if (!cal || !book) {
      const principal = first[0] && find(first[0], 'current-user-principal'); const p = principal ? textOf(find(principal, 'href')) : '';
      if (p) { const second = await multi('PROPFIND', p, `<d:propfind ${NS}><d:prop><c:calendar-home-set/><card:addressbook-home-set/></d:prop></d:propfind>`, 0); const a = second[0] && find(second[0], 'calendar-home-set'), b = second[0] && find(second[0], 'addressbook-home-set'); cal ||= a ? textOf(find(a, 'href')) : ''; book ||= b ? textOf(find(b, 'href')) : ''; }
    }
    return { cal, book };
  }
  async function collections(home, kind) {
    if (!home) return [];
    const rs = await multi('PROPFIND', home, `<d:propfind ${NS}><d:prop><d:resourcetype/><d:displayname/></d:prop></d:propfind>`, 1);
    return rs.filter((r) => { const t = find(r, 'resourcetype'); return t && find(t, kind); }).map((r) => ({ href: hrefOf(r), name: textOf(find(r, 'displayname')) || 'Untitled' }));
  }
  return {
    /** everything: { calendars, events: [{...event, href, etag, calendar}], books, contacts: [{...contact, href, etag, book}] } */
    async pull({ from = new Date(Date.now() - 31 * 864e5), to = new Date(Date.now() + 366 * 864e5), limit = 2000 } = {}) {
      const { cal, book } = await homes(); const out = { calendars: await collections(cal, 'calendar'), books: await collections(book, 'addressbook'), events: [], contacts: [] };
      for (const c of out.calendars) {
        const rs = await multi('REPORT', c.href, `<c:calendar-query ${NS}><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${stamp(from)}" end="${stamp(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`, 1);
        for (const r of rs) for (const e of parseEvents(textOf(find(r, 'calendar-data')))) { if (out.events.length < limit) out.events.push({ ...e, href: hrefOf(r), etag: textOf(find(r, 'getetag')), calendar: c.name }); }
      }
      for (const b of out.books) {
        const rs = await multi('REPORT', b.href, `<card:addressbook-query ${NS}><d:prop><d:getetag/><card:address-data/></d:prop></card:addressbook-query>`, 1);
        for (const r of rs) { const c = parseContact(textOf(find(r, 'address-data'))); if (c && out.contacts.length < limit) out.contacts.push({ ...c, href: hrefOf(r), etag: textOf(find(r, 'getetag')), book: b.name }); }
      }
      return out;
    },
    /** can this address and password sign in, and is there a calendar or address book to find? (nothing is read) */
    async check() { const { cal, book } = await homes(); if (!cal && !book) throw new Error('the server did not offer a calendar or address book to this sign-in'); return true; },
    /** a new event in a calendar, never over an existing one */
    async addEvent(calendarHref, ev) { const href = calendarHref.replace(/\/?$/, '/') + encodeURIComponent(ev.uid) + '.ics'; const r = await call('PUT', href, { body: buildEvent(ev), headers: { 'content-type': 'text/calendar; charset=utf-8', 'if-none-match': '*' } }); if (r.status >= 300) throw new Error(`the server answered ${r.status} to the new event`); return href; },   // regex-ok: path
    async addContact(bookHref, c) { const href = bookHref.replace(/\/?$/, '/') + encodeURIComponent(c.uid) + '.vcf'; const r = await call('PUT', href, { body: buildContact(c), headers: { 'content-type': 'text/vcard; charset=utf-8', 'if-none-match': '*' } }); if (r.status >= 300) throw new Error(`the server answered ${r.status} to the new contact`); return href; },   // regex-ok: path
  };
}
