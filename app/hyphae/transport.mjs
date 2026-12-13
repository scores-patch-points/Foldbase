// transport.mjs: what a URI is for, and whether this node dials it. Pure: no fetch, no sockets, no DNS, no app imports (seam-clean).
// A URI names a way to reach something. Its CLASS says what kind of way: direct (device to device, shows both ends), relay (a dumb pipe that holds sealed
// bytes), onion (only reachable through Tor), mailbox (a person\u2019s inbox: needs their sign-in), store (a file kept somewhere: needs its own auth).
// mayDial answers for THIS node, from what IT can do ({ onion, torOnly } or nothing said): never a verdict about anyone else.
const ONION_RE = /([a-z2-7]+\.)*([a-z2-7]{56}|[a-z2-7]{16})\.onion\.?$/i;   // regex-ok: onion address shape, not language
const v4 = (h) => { const p = h.split('.'); return p.length === 4 && p.every((x) => x !== '' && String(Number(x)) === x && Number(x) < 256) ? p.map(Number) : null; };   // regex-ok: dotted quads, not language
/** true when a host is loopback, private, link-local, metadata or otherwise internal (same rule as the app's route policy; duplicated here because hyphae may not import app code). */
const INTERNAL = (h) => {
  const s = String(h || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!s || s === 'localhost' || s.endsWith('.localhost') || s.endsWith('.local') || s.endsWith('.internal') || (!s.includes('.') && !s.includes(':'))) return true;
  const a = v4(s);
  if (a) return a[0] === 10 || a[0] === 127 || a[0] === 0 || (a[0] === 169 && a[1] === 254) || (a[0] === 172 && a[1] >= 16 && a[1] <= 31) || (a[0] === 192 && a[1] === 168) || (a[0] === 100 && a[1] >= 64 && a[1] <= 127) || a[0] >= 224;
  if (s.includes(':')) return s === '::1' || s === '::' || s.startsWith('fe80') || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('::ffff:');
  return /^\d+$/.test(s) || /^0x/.test(s);
};

/** the class of a route URI: direct | relay | onion | mailbox | store | null (not a route we name). Onion wins over scheme: an onion relay is reached as onion, not as relay. */
export function classOf(uri) {
  const s = String(uri || ''), m = /^([a-z][a-z0-9+.-]*):(.*)$/si.exec(s);   // regex-ok: scheme of a route URI
  if (!m) return null;
  const scheme = m[1].toLowerCase(), rest = m[2];
  let host = null;
  try { const u = new URL(scheme === 'relay' || scheme === 'http' ? rest : rest.replace(/^[a-z][a-z0-9+.-]*:/i, '')); host = u.hostname || null; } catch { host = null; }
  if (!host) { try { const u = new URL(`http://${rest.split('#')[0]}`); host = u.hostname || null; } catch { host = null; } }
  if (host && ONION_RE.test(host)) return 'onion';
  if (scheme === 'webrtc' || scheme === 'direct' || scheme === 'd') return 'direct';
  if (scheme === 'relay' || scheme === 'http' || scheme === 'lora') return 'relay';
  if (scheme === 'mailbox' || scheme === 'gmail' || scheme === 'outlook' || scheme === 'jmap') return 'mailbox';
  if (scheme === 'gdrive' || scheme === 'filen' || scheme === 'file') return 'store';
  return null;
}

/** may this node dial this URI? { ok: true } or { no: reason }. `reach` is { onion, torOnly } or nothing said (a node that states no limits dials anything its scheme handler knows). */
export function mayDial(uri, reach) {
  if (!reach) return { ok: true };
  const c = classOf(uri);
  if (c === null) return { no: 'unknown-route' };
  let host = null;
  try {
    const s = String(uri).split('#')[0];
    try { host = new URL(s).hostname || null; } catch { host = null; }
    if (!host) { const at = s.indexOf(':'); const rest = at < 0 ? '' : s.slice(at + 1); try { host = new URL(rest).hostname || null; } catch { host = null; } }
  } catch { host = null; }
  if (reach.torOnly) {
    if (c === 'direct') return { no: 'tor-only-direct' };
    if (host && INTERNAL(host)) return { no: 'tor-only-local' };
    if (c !== 'onion') return { no: 'tor-only-clearnet' };
  }
  if (host && ONION_RE.test(host) && !reach.onion && !reach.torOnly) return { no: 'needs-tor' };
  return { ok: true };
}
