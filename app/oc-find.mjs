// oc-find.mjs: finding an OpenCode server from a page that has no server of its own — browser-safe, no files and no processes.
//
// In a browser alone nothing can be started and no service.json can be read, so discovery is only a question put to a few addresses:
// this page's own /oc (when a server at this origin holds the password, serve.mjs), then where `opencode serve` is usually started.
// The answers are told apart as far as a browser can tell them:
//
//   open     2xx: here, and answering; its info is returned
//   locked   401: here, and asking for a password or a pairing code — the page asks for one instead of saying "not found"
//   refused  the fetch threw: nothing the page may read. Usually the server was started without --cors <this page's origin>, or
//            the browser's private-network rule held the request, and sometimes the port is simply closed. A browser cannot tell
//            those apart, so the page says all three at once rather than guessing one.
//   404/other: a server answers but not as OpenCode (another program on that port), and is passed over.
//
// Nothing here is trusted: a candidate is used only after it answers /api/info.
export const isBridgeUrl = isBridge;

export const CANDIDATES = [
  '/oc',                              // this page's own server, when it is serve.mjs (it holds the password)
  'http://127.0.0.1:4096',            // opencode serve's default
  'http://localhost:4096',
  'http://127.0.0.1:49374',           // the Foldcode/OpenCode dev app's service port, and the desktop app's
  'http://127.0.0.1:49385',
];

const tidy = (u) => String(u || '').replace(/\/+$/, '');
const basic = (user, pass) => 'Basic ' + btoa(`${user}:${pass}`);
/** a /oc address is Foldbase's own server (serve.mjs), not OpenCode itself: it takes the key as a Bearer token. Declared as a function
 *  so it is usable above, where the candidate list is written. */
function isBridge(u) { return /\/oc\/?$/.test(String(u || '').replace(/\/+$/, '')); }

/** ask one address what it is. Never throws: an address that cannot be asked is 'refused'. */
export async function probe(url, { fetchImpl = fetch, timeoutMs = 1500, username = 'opencode', password = '' } = {}) {
  const headers = { 'ngrok-skip-browser-warning': '1' };
  if (password) headers.authorization = isBridge(url) ? 'Bearer ' + password : basic(username, password);
  const stop = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined;
  try {
    const r = await fetchImpl(tidy(url) + '/api/info', { headers, signal: stop });
    if (r.status === 401) return { url: tidy(url), state: 'locked' };
    if (!r.ok) return { url: tidy(url), state: 'absent', status: r.status };
    const info = await r.json().catch(() => ({}));
    return { url: tidy(url), state: 'open', info };
  } catch (e) { return { url: tidy(url), state: 'refused', why: String((e && e.message) || e) }; }
}

/** the first address that answers, in the order given — a device in the pocket first when one is named — and what every address
 *  said, so the page can explain a failure. A plain-http address on another machine is never asked: it is reported as
 *  'unencrypted' and passed over, because nothing said to it is secret. */
export async function findOc({ fetchImpl = fetch, urls = CANDIDATES, pocket = '', timeoutMs = 1500, username = 'opencode', password = '', base } = {}) {
  const order = [...new Set([...(pocket ? [pocket] : []), ...urls])];
  const where = order.map((u) => ({ url: u, ...place(u, base) }));
  const asked = where.filter((w) => w.encrypted);
  const tried = await Promise.all(asked.map((w) => probe(w.abs, { fetchImpl, timeoutMs, username, password }).then((t) => ({ ...t, kind: w.kind }))));
  const unencrypted = where.filter((w) => !w.encrypted).map((w) => w.url);
  const open = tried.find((t) => t.state === 'open');
  if (open) return { found: { url: open.url, username, password, info: open.info, kind: open.kind, encrypted: true }, tried, unencrypted };
  const locked = tried.filter((t) => t.state === 'locked');
  return { found: null, locked: locked.map((t) => t.url), tried, unencrypted };
}

/* ---- where a server is, and whether reaching it keeps what is said out of anyone else's hands ----
 * Three places, in the order they are preferred: a device in the pocket (reached end to end); this computer (nothing leaves it);
 * and anything else, which is used only when it is encrypted. A plain-http address on another machine is never used: the prompts,
 * the code it reads and the answer all travel in the clear, and the point of the pocket is that nobody else has them. */
export const loopback = (host) => host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '0.0.0.0' || /^127\./.test(host);

/** what an address is, absolutely: this computer (loopback), encrypted (https or an onion service), or plain. A relative path is
 *  judged by the page it is on — /oc from an https page is encrypted, from an http one on a LAN it is not. */
export function place(url, base) {
  let abs;
  try { abs = new URL(String(url), base || (typeof location !== 'undefined' ? location.href : 'http://localhost')).href; } catch { return { abs: null, host: null, kind: 'unreadable', encrypted: false }; }
  const u = new URL(abs), host = u.hostname.replace(/^\[|\]$/g, '');
  if (loopback(host)) return { abs, host, kind: 'this computer', encrypted: true };
  if (u.protocol === 'https:' || /\.onion$/i.test(host)) return { abs, host, kind: 'encrypted', encrypted: true };
  return { abs, host, kind: 'plain', encrypted: false };
}

/** a pocket device hands out its address and a one-use code through the space: #oc=<url>#<code>, #oc=<code>,<url>, or #oc=<code> alone. */
export function handoff(hash = '') {
  const m = /(?:^|[#&])oc=([^&]+)/.exec(String(hash).startsWith('#') ? String(hash) : '#' + String(hash));
  if (!m) return null;
  let raw = m[1]; try { raw = decodeURIComponent(raw); } catch { /* kept as written */ }
  if (/^https?:\/\//i.test(raw)) { const at = raw.lastIndexOf('#'); return at > 0 ? { url: raw.slice(0, at), code: raw.slice(at + 1) } : { url: raw, code: '' }; }
  const comma = raw.lastIndexOf(',');
  if (/^https?:/i.test(raw.slice(comma + 1))) return { url: raw.slice(comma + 1), code: raw.slice(0, comma) };
  return { url: '', code: raw };
}
