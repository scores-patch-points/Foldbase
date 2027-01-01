// mini/links.mjs: short links on a person's own site (Firebase Hosting and Firestore, their project). The record is the same form the long link carries,
// encrypted here; the key stays after the #, which is never sent, so neither Google nor whoever runs the site can read the form from the record.
import { readLink, linkFor } from '../forms-google.mjs';

export const SCOPE = 'https://www.googleapis.com/auth/datastore';   // asked only when a site is set
const CODE = /^[A-Za-z0-9_-]{8}$/, KEY = /^[A-Za-z0-9_-]{22}$/, PROJECT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;   // regex-ok: id formats
const HOST = /^(localhost:\d{2,5}|([a-z0-9-]+\.)+[a-z]{2,})$/;   // regex-ok: a host name
const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const un64 = (s) => Uint8Array.from(atob(String(s).replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const rand = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const aes = (key, use) => globalThis.crypto.subtle.importKey('raw', un64(key), 'AES-GCM', false, [use]);
const record = (project, code) => `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/links/${code}`;

/** what a person typed for their site -> its address, or '' */
export function siteOf(typed) {
  const host = String(typed || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');   // regex-ok: an address
  return HOST.test(host) ? `${host.startsWith('localhost') ? 'http' : 'https'}://${host}` : '';
}
/** ask a site which project it is: also the check that it is one of these and is up */
export async function projectOf(site, fetcher = (...a) => fetch(...a)) {
  const r = await fetcher(`${site}/site.json`);
  const project = r.ok ? (await r.json().catch(() => ({}))).project : '';
  if (!PROJECT.test(project || '')) throw new Error('No mini site answers there yet.');
  return project;
}

export const newShort = () => ({ code: b64(rand(6)), key: b64(rand(16)) });

/** put a form up under its code, or replace it there, so a link already sent stays good after the questions change. -> the short link */
export async function publishShort({ token, site, project, short, form, fetcher = (...a) => fetch(...a) }) {
  const { code, key } = short;
  if (!CODE.test(code) || !KEY.test(key) || !PROJECT.test(project)) throw new Error('not a short link');
  const long = await linkFor('', form), iv = rand(12);
  const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: un64(code) }, await aes(key, 'encrypt'), new TextEncoder().encode(long.slice(3))));
  const r = await fetcher(record(project, code), { method: 'PATCH', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ fields: { iv: { stringValue: b64(iv) }, data: { stringValue: btoa(Array.from(ct, (b) => String.fromCharCode(b)).join('')) } } }) });
  if (!r.ok) throw Object.assign(new Error(r.status === 403 ? 'Your site refused. Run the setup again, and allow the database when Google asks.' : `Your site answered ${r.status}.`), { status: r.status });
  return `${site}/f/${code}#${key}`;
}

/** the form behind a short link. A copy of the encrypted record is kept, so a link opened once opens again with no network. */
export async function openShort({ project, code, key, fetcher = (...a) => fetch(...a), store = globalThis.localStorage }) {
  if (!CODE.test(code) || !KEY.test(key)) throw new Error('This link is incomplete.');
  const slot = `foldbase-short:${code}`;
  let fields = null, gone = false;
  try {
    const r = await fetcher(record(project, code), { cache: 'no-store' });
    if (r.ok) { fields = (await r.json()).fields; try { store.setItem(slot, JSON.stringify(fields)); } catch { /* not kept */ } } else gone = r.status === 404;
  } catch { /* no network: the kept copy */ }
  if (gone) throw new Error('This form is no longer here.');
  if (!fields) { try { fields = JSON.parse(store.getItem(slot)); } catch { /* none */ } }
  if (!fields) throw new Error('Open this form once with a connection first.');
  const plain = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(fields.iv.stringValue), additionalData: un64(code) }, await aes(key, 'decrypt'), Uint8Array.from(atob(fields.data.stringValue), (c) => c.charCodeAt(0)));
  return readLink(new TextDecoder().decode(plain));
}
