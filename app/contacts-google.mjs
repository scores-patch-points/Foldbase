// contacts-google.mjs: a person's Google contacts, brought here and kept up to date, for those signed in to Google with their own app (Full access, own-app.mjs).
// Reads only: nothing is written to Google. A contact from Google carries `gid` (Google's name for it) and is changed there, not here. One that was already kept here
// and matches by email or phone is `adopted`: it gains what Google has, loses nothing, and stays here if Google's is deleted.
import { phoneKey } from './contacts-import.mjs';

const PAGE = 1000, MOST_PAGES = 30;
export const listPath = (token = '') => `/v1/people/me/connections?pageSize=${PAGE}&personFields=names,emailAddresses,phoneNumbers,organizations,biographies${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`;
/** the only thing ever asked of Google's contacts: a page of the list. Returns the path, or null. */
export const peoplePath = (token) => (token === undefined || token === '' || (typeof token === 'string' && token.length < 2048) ? listPath(token || '') : null);

const list = (a, f) => [...new Set((a || []).map((x) => String(f(x) || '').trim()).filter(Boolean))];
export function fromPeople(p) {
  const emails = list(p.emailAddresses, (x) => x.value).map((x) => x.toLowerCase()), phones = list(p.phoneNumbers, (x) => x.value), org = (p.organizations || [])[0] || {};
  return { gid: String(p.resourceName || ''), name: String(((p.names || [])[0] || {}).displayName || '').trim(), emails, phones, org: String(org.name || ''), notes: String(((p.biographies || [])[0] || {}).value || '').slice(0, 2000) };
}

/** every contact, or an error: half a list is never acted on. `get(token)` answers { status, body } for one page. */
export async function pull(get) {
  const out = [];
  for (let token = '', n = 0; ; n++) {
    if (n >= MOST_PAGES) throw new Error('That is more contacts than Foldbase brings in.');
    const { status, body } = await get(token);
    if (status === 401) throw Object.assign(new Error('Sign in to Google again.'), { code: 'signed-out' });
    if (status === 403) throw new Error((body && body.error && body.error.message) || 'Google did not allow reading contacts. Sign in again and choose Select all.');
    if (status !== 200 || !body) throw new Error(`Google could not be read (${status}).`);
    for (const p of body.connections || []) { const c = fromPeople(p); if (c.gid && (c.name || c.emails.length || c.phones.length)) out.push(c); }
    token = body.nextPageToken || '';
    if (!token) return out;
  }
}

const keys = (c) => [...(c.emails || []).map((e) => `e${String(e).toLowerCase()}`), ...(c.phones || []).map(phoneKey).filter(Boolean).map((p) => `p${p}`)];
const same = (a, b) => JSON.stringify([a.name, a.emails || [], a.phones || [], a.org || '', a.notes || '']) === JSON.stringify([b.name, b.emails || [], b.phones || [], b.org || '', b.notes || '']);
const gain = (a, b, key) => { const seen = new Set((a || []).map(key)); return [...(a || []), ...(b || []).filter((x) => !seen.has(key(x)) && seen.add(key(x)))]; };
const adopt = (c, g) => ({ ...c, gid: g.gid, adopted: true, acct: 'google', name: c.name || g.name, emails: gain(c.emails, g.emails, (x) => String(x).toLowerCase()), phones: gain(c.phones, g.phones, (x) => phoneKey(x) || x), org: c.org || g.org, notes: c.notes || g.notes });

/** what to do so that `have` (the contacts shown) agrees with Google's list: { add, change, drop } */
export function plan(have, incoming) {
  const mine = new Map(have.filter((c) => c.gid).map((c) => [c.gid, c])), by = new Map(), add = [], change = [], seen = new Set();
  for (const c of have) if (!c.gid) for (const k of keys(c)) if (!by.has(k)) by.set(k, c);
  const used = new Set();
  for (const g of incoming) {
    if (seen.has(g.gid)) continue; seen.add(g.gid);
    const c = mine.get(g.gid);
    if (c) { const next = c.adopted ? adopt(c, g) : { ...c, name: g.name, emails: g.emails, phones: g.phones, org: g.org, notes: g.notes }; if (!same(c, next)) change.push(next); continue; }
    const hit = keys(g).map((k) => by.get(k)).find(Boolean);
    if (hit && !hit.pending) continue;   // already here from a connected mail account
    if (hit && !used.has(hit.id)) { used.add(hit.id); change.push(adopt(hit, g)); } else add.push({ ...g, id: `ctg-${g.gid.split('/').pop()}`, acct: 'google' });
  }
  const drop = [];
  for (const c of mine.values()) if (!seen.has(c.gid)) { if (c.adopted) change.push({ ...c, gid: '', adopted: false, acct: 'here' }); else drop.push(c); }
  return { add, change, drop };
}
