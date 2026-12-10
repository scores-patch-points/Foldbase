// fetchurl.mjs: bring one web address into the space as a file, from a device that is allowed to make web requests (a browser page is not, for most
// sites). A request to fetch can be written by any device in the space, so this refuses addresses that point inside the machine or its network:
// nothing here may be used to probe the helper's own surroundings.
import dns from 'node:dns/promises';
import net from 'node:net';
import { throughTor } from './tor.mjs';
import { internalHost, isOnionHost } from './route-policy.mjs';

export const URL_MAX = 20 * 1024 * 1024, URL_MS = 30000, URL_HOPS = 5;   // typed gap: the biggest download, how long it may take, how many redirects are followed
const v4private = (a) => { const [x, y] = a.split('.').map(Number); return x === 10 || x === 127 || x === 0 || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127) || x >= 224; };
/** an address that is not on the open internet */
export function isPrivate(addr) {
  if (net.isIPv4(addr)) return v4private(addr);
  if (net.isIPv6(addr)) { const a = addr.toLowerCase(); const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a); if (m) return v4private(m[1]); return a === '::1' || a === '::' || a.startsWith('fe8') || a.startsWith('fe9') || a.startsWith('fea') || a.startsWith('feb') || a.startsWith('fc') || a.startsWith('fd'); }   // regex-ok: address framing
  return true;
}
async function check(url, allowPrivate) {
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('only web addresses (http or https)');
  if (url.username || url.password) throw new Error('an address with a sign-in in it is not followed');
  if (allowPrivate) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');   // regex-ok: address framing
  // through Tor the name is Tor's to look up: asking here would tell this network what is being fetched
  if (throughTor(host)) { if (net.isIP(host) ? isPrivate(host) : internalHost(host)) throw new Error('that address is inside a private network, so it is not fetched'); return; }
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((x) => x.address);
  if (!addrs.length || addrs.some(isPrivate)) throw new Error('that address is inside a private network, so it is not fetched');
}
const nameFrom = (url, disp) => {
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disp || '');   // regex-ok: header parameter
  let n = m ? decodeURIComponent(m[1]) : decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '');
  n = n.replace(/[\\/\r\n]/g, '_').slice(0, 160);   // regex-ok: a file name
  return n || url.hostname;
};
/** -> { bytes, name, type, url }; throws with words a person can read */
export async function fetchUrl(address, { fetch: f = globalThis.fetch, allowPrivate = false } = {}) {
  let url; try { url = new URL(address); } catch (e) { throw new Error('that is not a web address'); }
  let onion = false;
  for (let hop = 0; hop <= URL_HOPS; hop++) {
    // before anything is looked up: leaving Tor because an onion service said so would show it who asked
    if (onion && !isOnionHost(url.hostname) && !throughTor(url.hostname)) throw new Error('a .onion address pointed to the ordinary web, which would show this device\'s address, so it is not followed');
    onion ||= isOnionHost(url.hostname);
    await check(url, allowPrivate);
    const r = await f(url, { redirect: 'manual', headers: { 'user-agent': 'Foldbase', accept: '*/*' }, signal: AbortSignal.timeout(URL_MS) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = new URL(r.headers.get('location'), url); continue; }
    if (!r.ok) throw new Error(`the site answered ${r.status}`);
    if (Number(r.headers.get('content-length')) > URL_MAX) throw new Error('that file is larger than ' + URL_MAX / 1048576 + ' MB');
    const chunks = []; let n = 0; for await (const c of r.body) { n += c.length; if (n > URL_MAX) throw new Error('that file is larger than ' + URL_MAX / 1048576 + ' MB'); chunks.push(c); }
    const bytes = new Uint8Array(n); let at = 0; for (const c of chunks) { bytes.set(c, at); at += c.length; }
    let type = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), name = nameFrom(url, r.headers.get('content-disposition'));
    if (type === 'text/html' && !/\.html?$/i.test(name)) name += '.html';   // regex-ok: a file extension
    return { bytes, name, type: type || 'application/octet-stream', url: url.href };
  }
  throw new Error('too many redirects');
}
