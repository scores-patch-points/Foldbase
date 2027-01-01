// route-policy.mjs: which routes a node may dial. Two origins:
//   'link'  the share link or the owner's own call: the person chose it, so it is dialed as given.
//   'log'   a locator entry read from the shared log: anyone who can write could have put it there, so it is vetted before it is dialed
//           (and the engine only offers it here if its author is verified and not a guest, see engine.mjs `learned`).
// A vetted route is never "safe", only "not a way to make this node reach somewhere it did not mean to": no private or loopback address
// reachable from a log entry, no local-bridge or raw-socket scheme unless it names loopback, no scheme this node has no adapter for.
// Not covered: DNS that resolves a public name to a private address later (rebinding); resolve-and-pin belongs in the carrier.
//
// A program that runs a node may also say what THIS node can reach: `{ onion, torOnly }` (headless.mjs --tor / --tor-only, tor.mjs). Only the program
// says it, from its own command line and files; nothing in the log, a link or another device does. It narrows both origins (unreachableHere). The page
// says nothing, and what it dials is as above: a browser resolves names itself (Tor Browser reaches .onion without being told).

const LOGGABLE = new Set(['relay', 'http', 'mailbox', 'lora', 'reticulum', 'nostr', 'nostrbox', 'ap', 'atproto', 'outlook', 'jmap', 'gdrive', 'others']);   // schemes a log entry may add
import { parseRoute as outlookRoute } from './outlook.mjs';
import { parseRoute as driveRoute } from './gdrive.mjs';
import { HOSTS as JMAP_HOSTS } from './jmap.mjs';
const HEX32 = /^[0-9a-f]{32}$/;                                               // regex-ok: a destination hash, not language
const ONION_V3 = /^([a-z0-9-]+\.)*[a-z2-7]{56}\.onion\.?$/;                   // regex-ok: onion address format

const v4 = (h) => { const p = h.split('.'); return p.length === 4 && p.every((x) => x !== '' && String(Number(x)) === x && Number(x) < 256) ? p.map(Number) : null; };
const v4private = (a) => a[0] === 10 || a[0] === 127 || a[0] === 0 || (a[0] === 169 && a[1] === 254) || (a[0] === 172 && a[1] >= 16 && a[1] <= 31) || (a[0] === 192 && a[1] === 168) || (a[0] === 100 && a[1] >= 64 && a[1] <= 127) || (a[0] === 198 && (a[1] === 18 || a[1] === 19)) || (a[0] === 192 && a[1] === 0 && a[2] === 0) || a[0] >= 224;
/** an IPv6 address as a 128-bit integer, or null */
function v6int(addr) {
  let s = String(addr).toLowerCase(); const z = s.indexOf('%'); if (z >= 0) s = s.slice(0, z);
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);   // regex-ok: address framing
  if (m) { const p = m[1].split('.').map(Number); return (0xffffn << 32n) | (BigInt(p[0]) << 24n) | (BigInt(p[1]) << 16n) | (BigInt(p[2]) << 8n) | BigInt(p[3]); }
  const halves = s.split('::'); if (halves.length > 2) return null;
  const side = (x) => (x === '' ? [] : x.split(':'));
  const head = side(halves[0]), tail = halves.length === 2 ? side(halves[1]) : [];
  if (halves.length === 1 ? head.length !== 8 : head.length + tail.length > 7) return null;
  const groups = halves.length === 1 ? head : [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail];
  let n = 0n; for (const g of groups) { if (g === '' || g.length > 4 || !/^[0-9a-f]+$/.test(g)) return null; n = (n << 16n) | BigInt(parseInt(g, 16)); }   // regex-ok: hex group
  return n;
}
/** true when a host is a loopback, private, link-local, metadata or otherwise internal address or name */
export function internalHost(host) {
  let h = String(host).toLowerCase().replace(/^\[|\]$/g, '');
  // normalize numeric IPv4 (octal/hex/shorthand/integer) and IPv6 the way a URL parser will dial them
  if (h.includes(':') || /^[0-9a-fx.]+$/.test(h)) {   // regex-ok: numeric-host characters, not language
    try { const u = h.includes(':') ? new URL(`http://[${h}]/`) : new URL(`http://${h}/`); h = u.hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch { /* keep as written */ }
  }
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.') && !h.includes(':')) return true;
  const a = v4(h);
  if (a) return v4private(a);
  if (h.includes(':')) {
    const n = v6int(h); if (n === null) return true;
    if (n >> 32n === 0xffffn) { const v = Number(n & 0xffffffffn); return v4private([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]); }
    if (n === 0n || n === 1n || (n >> 96n) === 0n) return true;
    const top = Number(n >> 112n);
    return (top & 0xffc0) === 0xfe80 || (top & 0xfe00) === 0xfc00 || (top & 0xffc0) === 0xfec0 || (top & 0xff00) === 0xff00;
  }
  return /^\d+$/.test(h) || /^0x/.test(h);   // regex-ok: numeric-host spellings (decimal/hex IPv4), not language
}

/** is this route an address on THIS computer, and so one only this device can use? Only a mailbox, relay or http route to 127.0.0.1, localhost or [::1] counts. Such a route is never announced or shared (engine.mjs addLocalRoute). */
export function isLoopbackRoute(uri) {
  const m = /^(mailbox|relay|http):(.*)$/s.exec(String(uri)); if (!m) return false;   // regex-ok: a route's scheme, not language
  let u; try { u = new URL(m[2].split('#')[0]); } catch { return false; }
  return (u.protocol === 'http:' || u.protocol === 'https:') && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) && !u.username && !u.password;
}

/** a Tor onion service name: only Tor can find it, and asking DNS for it only tells the network it was wanted */
export const isOnionHost = (host) => String(host).toLowerCase().replace(/\.+$/, '').endsWith('.onion');   // regex-ok: a trailing dot on a host name

/** the host a route would dial, for the schemes whose address is a URL; null for the others (or an address that does not parse) */
export function routeHost(uri) {
  const at = String(uri).indexOf(':'), scheme = String(uri).slice(0, at), rest = String(uri).slice(at + 1);
  if (!['relay', 'http', 'mailbox', 'lora', 'direct', 'ap', 'atproto'].includes(scheme)) return null;
  try { return new URL(rest.split('#')[0]).hostname || null; } catch { return null; }
}

const NOT_OVER_TOR = {
  direct: 'a direct connection to another device is not made over Tor',
  webrtc: 'browser to browser connections show each side the other\'s network address',
  others: 'other people\'s devices are connected to straight, and see this one\'s network address',
  nearby: 'a phone beside this one is reached by radio, not through Tor',
  reticulum: 'the Reticulum bridge sends over its own networks, not through Tor',
  lxmf: 'the LXMF daemon sends over its own networks, not through Tor',
};
const OVER_TOR = new Set(['relay', 'http', 'mailbox', 'lora', 'ap', 'atproto', 'outlook', 'jmap', 'file']);   // web requests (fetch), or a file carried by hand. nostr (a WebSocket) is not in it: not known to go through Tor

/** why THIS node will not use a route at all, whoever named it; null when it may. `reach` is `{ onion, torOnly }`, or nothing for a node that says nothing. */
export function unreachableHere(uri, reach) {
  if (!reach) return null;
  const scheme = String(uri).split(':')[0];
  if (reach.directOnly && uri !== 'webrtc:peers') return 'Direct only: this goes from one of your devices straight to another, and is kept nowhere else';
  if (reach.torOnly) {
    if (Object.hasOwn(NOT_OVER_TOR, scheme)) return `Tor only: ${NOT_OVER_TOR[scheme]}`;
    if (!OVER_TOR.has(scheme)) return `Tor only: "${scheme}" is not known to go through Tor`;
  }
  const host = routeHost(uri);
  if (host === null) return null;
  if (!reach.onion && isOnionHost(host)) return 'a .onion address needs Tor, and this node does not use it';
  if (reach.torOnly && internalHost(host)) return 'Tor only: Tor cannot reach an address on this computer or this network, and it is not connected to directly';
  return null;
}

/** vet one route. Returns { ok: true } or { ok: false, why }. `trusted` are hosts already named by the share link (a log entry may repeat them).
 *  `onion` is true on a node that can use Tor, false on one that cannot, and left out where the browser decides. */
/** schemes that would name a hop for a person's browsing: none is taken from a link or a log, since only our relays and the person's own devices carry it (browse-hops.mjs) */
export const BROWSING = new Set(['pipe', 'wss', 'ws', 'exit', 'home', 'via']);
export function vetRoute(uri, { origin = 'log', trusted = [], onion } = {}) {
  const scheme = String(uri).split(':')[0];
  if (BROWSING.has(scheme)) return { ok: false, why: 'a link or a log entry cannot add a way for browsing: only our relays and your own devices carry it' };
  const dials = routeHost(uri);
  if (onion === false && dials !== null && isOnionHost(dials)) return { ok: false, why: 'a .onion address needs Tor, and this node does not use it' };
  if (origin === 'link') return { ok: true };
  if (!LOGGABLE.has(scheme)) return { ok: false, why: `scheme "${scheme}" cannot be added from the log (only a share link or the owner may add it)` };
  if (scheme === 'others') return uri === 'others:devices' || uri === 'others:people' ? { ok: true } : { ok: false, why: 'that is not other people\'s devices' };   // names nobody: they are found (others-meet.mjs)
  if (scheme === 'outlook') return outlookRoute(uri.slice('outlook:'.length)) ? { ok: true } : { ok: false, why: 'outlook route is not a Microsoft tenant and application id' };   // only ever talks to Microsoft
  if (scheme === 'gdrive') return driveRoute(uri.slice('gdrive:'.length)) ? { ok: true } : { ok: false, why: 'gdrive route is not a Google client id' };   // only ever talks to Google; like outlook, the id names the app a sign-in is asked of
  if (scheme === 'jmap') return JMAP_HOSTS.has(uri.slice('jmap:'.length)) ? { ok: true } : { ok: false, why: 'jmap route names a host Foldbase does not talk to' };   // only a listed mail host
  if (scheme === 'nostr' || scheme === 'nostrbox') {   // an introduction relay, which holds nothing of the space, or one that keeps its sealed changes (nostr-shelf.mjs): a log entry must not point this device at an address on its own network
    let u; try { u = new URL(uri.slice(scheme.length + 1)); } catch { return { ok: false, why: 'nostr route is not a parseable URL' }; }
    if (u.protocol !== 'wss:') return { ok: false, why: 'a nostr relay named in the log must be wss://' };
    if (u.username || u.password) return { ok: false, why: 'credentials in a route URL are not allowed from the log' };
    if (internalHost(u.hostname) && !trusted.includes(u.host)) return { ok: false, why: `internal address ${u.hostname} cannot be added from the log` };
    return { ok: true };
  }
  if (scheme === 'ap' || scheme === 'atproto') {   // an introducer, like nostr, but over plain HTTPS: it holds nothing of the space, and the server links notes to the account (no throwaway keys). A shelf is not built on either.
    let u; try { u = new URL(uri.slice(scheme.length + 1)); } catch { return { ok: false, why: `an ${scheme} route is not a parseable URL` }; }
    if (u.protocol !== 'https:') return { ok: false, why: `an ${scheme} route named in the log must be https://` };
    if (u.username || u.password) return { ok: false, why: 'credentials in a route URL are not allowed from the log' };
    if (internalHost(u.hostname) && !trusted.includes(u.host)) return { ok: false, why: `internal address ${u.hostname} cannot be added from the log` };
    if (onion && isOnionHost(u.hostname) && !ONION_V3.test(u.hostname)) return { ok: false, why: 'that is not a whole .onion address' };
    return { ok: true };
  }
  if (scheme === 'reticulum') {
    const dest = uri.slice('reticulum:'.length).split('?')[0];
    if (!HEX32.test(dest)) return { ok: false, why: 'reticulum route is not a 32-hex destination hash' };
    if (new URLSearchParams(uri.split('?')[1] || '').has('bridge')) return { ok: false, why: 'a log entry may not name the local bridge' };
    return { ok: true };
  }
  const base = scheme === 'mailbox' ? uri.slice('mailbox:'.length) : scheme === 'lora' ? uri.slice('lora:'.length) : uri.slice(scheme.length + 1);
  let u; try { u = new URL(scheme === 'relay' || scheme === 'http' || scheme === 'lora' || scheme === 'mailbox' ? base.split('#')[0] : base); } catch { return { ok: false, why: 'not a parseable URL' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, why: `protocol ${u.protocol} not allowed from the log` };
  if (u.username || u.password) return { ok: false, why: 'credentials in a route URL are not allowed from the log' };
  if (internalHost(u.hostname) && !trusted.includes(u.host)) return { ok: false, why: `internal address ${u.hostname} cannot be added from the log` };
  if (onion && isOnionHost(u.hostname) && !ONION_V3.test(u.hostname)) return { ok: false, why: 'that is not a whole .onion address' };
  return { ok: true };
}

/** the hosts a set of link routes names (so the log may repeat a private relay the person chose) */
export function hostsOf(routes) { const out = []; for (const r of routes) { try { const s = String(r).split(':')[0]; out.push(new URL(s === 'relay' || s === 'http' ? String(r).slice(s.length + 1) : String(r).replace(/^[a-z]+:/, '')).host); } catch { /* not a URL route */ } } return out; }   // regex-ok: scheme prefix of a route URI, not language
