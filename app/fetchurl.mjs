// fetchurl.mjs: bring one web address into the space as a file, from a device that is allowed to make web requests (a browser page is not, for most
// sites). A request to fetch can be written by any device in the space, so this refuses addresses that point inside the machine or its network:
// nothing here may be used to probe the helper's own surroundings.
import dns from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { throughTor } from './tor.mjs';
import { internalHost, isOnionHost } from './route-policy.mjs';

export const URL_MAX = 20 * 1024 * 1024, URL_MS = 30000, URL_HOPS = 5;   // typed gap: the biggest download, how long it may take, how many redirects are followed
// typed gap: which ranges are not the open internet, from the IANA special-purpose registries as read on 2026-12-25
const v4private = (a) => { const [x, y, z] = a.split('.').map(Number); return x === 10 || x === 127 || x === 0 || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127) || x >= 224
  || (x === 198 && (y === 18 || y === 19)) || (x === 192 && y === 0 && (z === 0 || z === 2)) || (x === 198 && y === 51 && z === 100) || (x === 203 && y === 0 && z === 113) || (x === 192 && y === 88 && z === 99); };
/** an IPv6 address as 16 bytes, or null */
export function v6bytes(addr) {
  let a = String(addr).toLowerCase(); const pc = a.indexOf('%'); if (pc >= 0) a = a.slice(0, pc);
  if (!net.isIPv6(a)) return null;
  let tail = [];
  const last = a.lastIndexOf(':'); if (a.slice(last + 1).includes('.')) { tail = a.slice(last + 1).split('.').map(Number); a = a.slice(0, last + 1) + '0:0'; }
  const [l, r] = a.split('::'), part = (t) => (t ? t.split(':').filter((x) => x !== '') : []);
  const left = part(l), right = r === undefined ? [] : part(r), groups = [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  const out = []; for (const g of groups) { const n = parseInt(g, 16); out.push(n >> 8, n & 255); }
  if (tail.length) out.splice(12, 4, ...tail);
  return out.length === 16 ? out : null;
}
const v4of = (b, at) => b.slice(at, at + 4).join('.');
/** an address that is not on the open internet. IPv4 carried inside IPv6 (mapped, NAT64, 6to4) is judged as that IPv4. */
export function isPrivate(addr) {
  if (net.isIPv4(addr)) return v4private(addr);
  const b = v6bytes(addr); if (!b) return true;
  const zero = (from, to) => b.slice(from, to).every((x) => x === 0);
  if (zero(0, 12)) return true;                                                       // ::, ::1, and the old ::a.b.c.d
  if (zero(0, 10) && b[10] === 255 && b[11] === 255) return v4private(v4of(b, 12));     // ::ffff:a.b.c.d
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return zero(4, 12) ? v4private(v4of(b, 12)) : true;   // NAT64, and its local-use range
  if (b[0] === 0x20 && b[1] === 0x02) return v4private(v4of(b, 2));                    // 6to4
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) return true;          // Teredo
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true;    // documentation
  if (b[0] === 0x01 && zero(1, 8)) return true;                                         // discard
  return (b[0] & 0xfe) === 0xfc || (b[0] === 0xfe && (b[1] & 0xc0) !== 0) || b[0] === 0xff;   // unique local, link and site local, multicast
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
/** fetch over node:http(s), connecting only to an address that was checked at the moment of connecting: a name cannot be looked up as public and then
 *  dialled as private (DNS rebinding). Used when no fetch is given and the address does not go through Tor. No content-encoding is asked for. */
export function pinnedFetch(url, { headers = {}, signal } = {}, { allowPrivate = false, lookup = dns.lookup } = {}) {
  const guard = (host, opts, cb) => {
    lookup(host, { ...(typeof opts === 'object' ? opts : {}), all: true }).then((list) => {
      if (!list.length || (!allowPrivate && list.some((x) => isPrivate(x.address)))) return cb(Object.assign(new Error('that address is inside a private network, so it is not fetched'), { code: 'PRIVATE' }));
      if (opts && opts.all) cb(null, list); else cb(null, list[0].address, list[0].family);
    }, cb);
  };
  return new Promise((ok, no) => {
    const u = new URL(url), mod = u.protocol === 'https:' ? https : http;
    const q = mod.request(u, { method: 'GET', headers, signal, lookup: guard, agent: false }, (res) => {
      const h = new Headers(); for (const [k, v] of Object.entries(res.headers)) for (const x of [].concat(v)) h.append(k, String(x));
      ok({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, headers: h, body: res });
    });
    q.on('error', (e) => no(e.code === 'PRIVATE' ? new Error(e.message) : e)); q.end();
  });
}
const nameFrom = (url, disp) => {
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disp || '');   // regex-ok: header parameter
  let n = m ? decodeURIComponent(m[1]) : decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '');
  n = n.replace(/[\\/\r\n]/g, '_').slice(0, 160);   // regex-ok: a file name
  return n || url.hostname;
};
/** -> { bytes, name, type, url }; throws with words a person can read */
export async function fetchUrl(address, { fetch: given, allowPrivate = false, max = URL_MAX } = {}) {
  let url; try { url = new URL(address); } catch (e) { throw new Error('that is not a web address'); }
  let onion = false;
  for (let hop = 0; hop <= URL_HOPS; hop++) {
    // before anything is looked up: leaving Tor because an onion service said so would show it who asked
    if (onion && !isOnionHost(url.hostname) && !throughTor(url.hostname)) throw new Error('a .onion address pointed to the ordinary web, which would show this device\'s address, so it is not followed');
    onion ||= isOnionHost(url.hostname);
    await check(url, allowPrivate);
    const init = { redirect: 'manual', headers: { 'user-agent': 'Foldbase', accept: '*/*' }, signal: AbortSignal.timeout(URL_MS) };
    const host = url.hostname.replace(/^\[|\]$/g, '');   // regex-ok: address framing
    const r = await (given ? given(url, init) : throughTor(host) ? globalThis.fetch(url, init) : pinnedFetch(url, init, { allowPrivate }));
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { r.body?.destroy?.(); url = new URL(r.headers.get('location'), url); continue; }
    if (!r.ok) { r.body?.destroy?.(); throw new Error(`the site answered ${r.status}`); }
    const big = () => new Error('that file is larger than ' + Math.round(max / 1048576 * 10) / 10 + ' MB');
    if (Number(r.headers.get('content-length')) > max) { r.body?.destroy?.(); throw big(); }
    const chunks = []; let n = 0; for await (const c of r.body) { n += c.length; if (n > max) { r.body.destroy?.(); throw big(); } chunks.push(c); }
    const bytes = new Uint8Array(n); let at = 0; for (const c of chunks) { bytes.set(c, at); at += c.length; }
    let type = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), name = nameFrom(url, r.headers.get('content-disposition'));
    if (type === 'text/html' && !/\.html?$/i.test(name)) name += '.html';   // regex-ok: a file extension
    return { bytes, name, type: type || 'application/octet-stream', url: url.href };
  }
  throw new Error('too many redirects');
}
