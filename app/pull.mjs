// pull.mjs: opening a shared link THROUGH a relay.
//
// A person can share a sealed file by putting it on a platform that gives a link (Google Drive, OneDrive, Dropbox) and sending the link and the password by different ways. If the recipient's
// browser fetches the link itself, the platform sees who they are and when. If a relay fetches it for them, the platform sees only the relay. What the relay sees is that someone asked for that
// link; it cannot read the file (it is sealed and the password is not sent), and it cannot change it without the password's check failing.
//
// A relay that fetches addresses for anyone is a danger of its own (it can be made to reach into a private network, or to carry a stranger's traffic), so it fetches ONLY from a short
// list of named platforms, over https, with no sign-in details in the address, with no cookies, a few redirects each checked against the same list, and a size limit.
//
// Typed gaps: the list of platforms, the size limit and the number of redirects are stated, not measured.
export const HOSTS = new Set(['drive.google.com', 'drive.usercontent.google.com', 'www.dropbox.com', 'dl.dropboxusercontent.com', '1drv.ms', 'onedrive.live.com']);
export const MAX_BYTES = 25 * 1024 * 1024, MAX_HOPS = 4;
const isAddress = (h) => h.includes(':') || h.split('.').every((p) => p !== '' && !Number.isNaN(Number(p)));

/** the address as a URL, or null if a relay must not fetch it */
export function pullable(text, { hosts = HOSTS, secure = true } = {}) {
  let u; try { u = new URL(String(text)); } catch (e) { return null; }
  if (String(text).length > 2048 || u.username || u.password) return null;
  if (secure && u.protocol !== 'https:') return null; if (!secure && u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (!hosts.has(u.hostname) || (secure && (u.port || isAddress(u.hostname)))) return null;
  return u;
}
/** a link as a person copies it from the platform, turned into the one that downloads the file itself */
export function directLink(text) {
  const u = pullable(text); if (!u) return null;
  if (u.hostname === 'drive.google.com') {
    const m = u.pathname.split('/'), at = m.indexOf('d'), id = at >= 0 && m[at + 1] ? m[at + 1] : u.searchParams.get('id');
    if (id && [...id].every((c) => /[A-Za-z0-9_-]/.test(c))) return `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;   // regex-ok: characters of an id
  }
  if (u.hostname === 'www.dropbox.com') { u.searchParams.delete('dl'); u.searchParams.set('dl', '1'); return u.toString(); }
  return u.toString();
}
/** the address to ask a relay for */
export const viaRelay = (relayBase, link) => `${String(relayBase).replace(/\/+$/, '')}/pull?u=${encodeURIComponent(directLink(link) || link)}`;

/** fetch `text` the way a relay may: only listed hosts, every redirect checked, no cookies, a size limit. Returns { ok, status, bytes } (bytes is a Uint8Array) or { ok: false, status, why }. */
export async function pull(text, { fetcher = fetch, hosts = HOSTS, secure = true, maxBytes = MAX_BYTES, hops = MAX_HOPS, ms = 15000 } = {}) {
  let u = pullable(text, { hosts, secure }); if (!u) return { ok: false, status: 400, why: 'That address is not one this relay opens.' };
  for (let i = 0; i <= hops; i++) {
    let r; try { r = await fetcher(u.toString(), { redirect: 'manual', credentials: 'omit', headers: { accept: 'application/octet-stream', 'user-agent': 'Foldbase-relay' }, signal: AbortSignal.timeout(ms) }); } catch (e) { return { ok: false, status: 502, why: 'The platform did not answer.' }; }
    if (r.status >= 300 && r.status < 400) { const next = pullable(new URL(r.headers.get('location') || '', u).toString(), { hosts, secure }); if (!next) return { ok: false, status: 502, why: 'The platform sent it somewhere this relay does not open.' }; u = next; continue; }
    if (!r.ok) return { ok: false, status: r.status === 404 ? 404 : 502, why: r.status === 404 ? 'There is nothing at that link.' : 'The platform refused.' };
    const chunks = []; let n = 0; const reader = r.body.getReader();
    for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > maxBytes) { try { await reader.cancel(); } catch (e) { /* stopped */ } return { ok: false, status: 413, why: 'That file is bigger than this relay carries.' }; } chunks.push(value); }
    const bytes = new Uint8Array(n); let o = 0; for (const c of chunks) { bytes.set(c, o); o += c.length; }
    return { ok: true, status: 200, bytes };
  }
  return { ok: false, status: 508, why: 'Too many redirects.' };
}
