// archive-org.mjs: putting a page or files on archive.org, for good. Two ways, and nothing of ours is on either:
//   no account   this computer shows the page for a moment, the person presses Save on archive.org's own form (wayback.mjs, desktop app)
//   an account   the person's own keys, kept on this device, and an upload from here straight to archive.org. The account's email may show on what is uploaded
// EVERYTHING GOES THROUGH post(): the standard personal-details check has to have run (live-gate.mjs `must`), and each thing that fired has to have been allowed, before a byte leaves. There is no other way out of this file.
import { gate, textOf } from './live-gate.mjs';
import { cleanPage, contentOf, PAGE_CSS, slugOf } from './publish-site.mjs';

export const SIGNUP = 'https://archive.org/account/signup', KEYS = 'https://archive.org/account/s3.php', S3 = 'https://s3.us.archive.org';
export const MOST_FILES = 50, MOST = 200 * 1024 * 1024;   // typed gaps: hand-set
const te = new TextEncoder(), esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);   // regex-ok: HTML's own marks
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const KEY = /^[A-Za-z0-9]{8,64}$/;   // regex-ok: the characters of a key
const auth = (k) => ({ Authorization: `LOW ${k.access}:${k.secret}` });

/** a page as one file: no script, and nothing that says who made it or with what */
export const pageFile = (page) => `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(page.title || 'Page')}</title><style>${PAGE_CSS}</style></head><body>${contentOf(page)}</body></html>\n`;
const plainName = (s) => (slugOf(s) || 'page').normalize('NFKD').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'page';   // regex-ok: a name for an address

/** two keys as pasted -> { access, secret } or { error } */
export function readKeys(a, b) {
  const access = String(a || '').trim(), secret = String(b || '').trim();
  if (!access || !secret) return { error: 'Paste both keys.' }; if (!KEY.test(access) || !KEY.test(secret)) return { error: 'Those are not the keys. Copy them again.' };
  if (access === secret) return { error: 'That is the same key twice.' }; return { access, secret };
}
/** do they work? Uploads nothing -> { ok, email } or { ok: false, why: 'keys' | 'down' } */
export async function checkKeys(keys, { fetch: go = (...a) => globalThis.fetch(...a) } = {}) {
  try { const r = await go(`${S3}/?check_auth=1`, { headers: auth(keys), cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(30_000) }), j = await r.json(); return j && j.authorized === true ? { ok: true, email: String(j.username || '') } : { ok: false, why: 'keys' }; } catch { return { ok: false, why: 'down' }; }
}

/** archive.org refuses some addresses outright (many a VPN's). For somebody signed in with their own keys that is worth another way there. A refused key (an XML or JSON answer), "too often" and "a bot" (429) are answers and are kept to */
const turnedAway = (r, o) => r.status === 403 && !!(o.headers && o.headers.Authorization) && !/xml|json/i.test(r.headers.get('content-type') || '');   // regex-ok: a content type
/** straight there; where that cannot be done, by `carry(url, o)` (desktop: by-relay.mjs, sealed from here to archive.org, which the relay cannot read) */
export const eitherWay = (carry, direct = (...a) => globalThis.fetch(...a)) => async (url, o = {}) => {
  let r = null, was = null; try { r = await direct(url, o); if (!turnedAway(r, o)) return r; } catch (e) { was = e; }
  if (!carry || o.signal?.aborted) { if (r) return r; throw was; } try { return await carry(url, { ...o, signal: undefined }); } catch { if (r) return r; throw was; }
};
const isText = (bytes) => { try { const t = new TextDecoder('utf-8', { fatal: true }).decode(bytes); return t.includes('\0') ? null : t; } catch { return null; } };
/** what goes up: the page if there is one, and the files ({ name, bytes }) -> [{ name, bytes, type }] with names archive.org takes, none twice */
function parcels(page, files) {
  const out = page ? [{ name: `${plainName(page.title)}.html`, bytes: te.encode(pageFile(page)), type: 'text/html; charset=utf-8', page: true }] : [], had = new Set(out.map((f) => f.name));
  for (const f of files) {
    const clean = String(f.name).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(-120) || 'file'; let name = clean; for (let i = 2; had.has(name); i++) name = `${i}-${clean}`;   // regex-ok: a file name
    had.add(name); out.push({ name, bytes: f.bytes, type: 'application/octet-stream', from: String(f.name) });
  }
  return out;
}

/**
 * post({ state, scope, page, files, title, keys, wayback, reader, fetch, onStep }) -> { url, name, report }. With `keys` it is uploaded to the person's account; without, `wayback(name, html)` saves the one page.
 * Throws live-gate's GateError until everything that fired is allowed, and code 'nochecker' where the standard check could not run.
 */
export async function post({ state, scope, page: given = null, files = [], title = '', keys = null, wayback = null, reader, fetch: go = (...a) => globalThis.fetch(...a), onStep = () => {} }) {
  const page = given && cleanPage(given), all = parcels(page, files); if (!all.length) throw new Error('There is nothing to post.');
  if (all.length > MOST_FILES || all.reduce((n, f) => n + f.bytes.length, 0) > MOST) throw new Error('That is too much for one post.');
  if (!keys && (files.length || !page)) throw new Error('Files need an archive.org account.'); if (!keys && !wayback) throw new Error('This needs the desktop app.');
  const name = String(title || page?.title || files[0]?.name || 'Page').trim().slice(0, 200), texts = [name], unread = [];
  for (const f of all) {
    if (f.from) texts.push(f.from); const t = isText(f.bytes); if (t !== null) { texts.push(f.page || /\.(?:html?|svg|xml)$/i.test(f.name) ? textOf(t) : t); if (f.page) continue; if (/\.(?:html?|svg|xml)$/i.test(f.name)) texts.push(t); }   // regex-ok: file endings
    else unread.push(`${f.from} (${hex(await crypto.subtle.digest('SHA-256', f.bytes)).slice(0, 12)})`);   // a file changed since is another file
  }
  const report = await gate(state, scope, texts, reader, { files: unread, must: true });
  if (!keys) { onStep('Getting an address for the page'); const r = await wayback(plainName(page.title), new TextDecoder().decode(all[0].bytes)); if (!r || r.error || !r.url) throw new Error((r && r.error) || 'It was not saved.'); return { url: r.url, name, report }; }
  const item = `${plainName(name).slice(0, 50)}-${hex(crypto.getRandomValues(new Uint8Array(5)))}`, uri = (s) => `uri(${encodeURIComponent(s)})`; let sent = 0;
  for (const f of all) {
    onStep(all.length > 1 ? `Uploading ${sent + 1} of ${all.length}` : 'Uploading'); let r;
    const head = sent ? {} : { 'x-archive-auto-make-bucket': '1', 'x-archive-meta-mediatype': 'texts', 'x-archive-meta01-collection': 'opensource', 'x-archive-meta-title': uri(name) };
    try { r = await go(`${S3}/${item}/${encodeURIComponent(f.name)}`, { method: 'PUT', headers: { ...auth(keys), ...head }, body: f.bytes, credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(600_000) }); } catch { r = null; }
    if (!r || !r.ok) { const why = !r ? 'archive.org did not answer.' : r.status === 403 ? 'archive.org did not accept the keys.' : r.status === 503 ? 'archive.org is busy. Try again later.' : `archive.org would not take it (${r.status}).`; throw Object.assign(new Error(sent ? `${why} ${sent} of ${all.length} went up.` : why), { code: r && r.status === 403 ? 'keys' : '', url: sent ? `https://archive.org/details/${item}` : '' }); }
    sent++;
  }
  return { url: `https://archive.org/details/${item}`, name, report };
}
