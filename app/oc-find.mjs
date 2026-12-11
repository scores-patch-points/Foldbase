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
export const CANDIDATES = [
  '/oc',                              // this page's own server, when it is serve.mjs (it holds the password)
  'http://127.0.0.1:4096',            // opencode serve's default
  'http://localhost:4096',
  'http://127.0.0.1:49374',           // the Foldcode/OpenCode dev app's service port, and the desktop app's
  'http://127.0.0.1:49385',
];

const tidy = (u) => String(u || '').replace(/\/+$/, '');
const basic = (user, pass) => 'Basic ' + btoa(`${user}:${pass}`);

/** ask one address what it is. Never throws: an address that cannot be asked is 'refused'. */
export async function probe(url, { fetchImpl = fetch, timeoutMs = 1500, username = 'opencode', password = '' } = {}) {
  const headers = { 'ngrok-skip-browser-warning': '1' };
  if (password) headers.authorization = basic(username, password);
  const stop = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined;
  try {
    const r = await fetchImpl(tidy(url) + '/api/info', { headers, signal: stop });
    if (r.status === 401) return { url: tidy(url), state: 'locked' };
    if (!r.ok) return { url: tidy(url), state: 'absent', status: r.status };
    const info = await r.json().catch(() => ({}));
    return { url: tidy(url), state: 'open', info };
  } catch (e) { return { url: tidy(url), state: 'refused', why: String((e && e.message) || e) }; }
}

/** the first address that answers, in the order given; and what every address said, so the page can explain a failure. */
export async function findOc({ fetchImpl = fetch, urls = CANDIDATES, timeoutMs = 1500, username = 'opencode', password = '' } = {}) {
  const tried = await Promise.all(urls.map((u) => probe(u, { fetchImpl, timeoutMs, username, password })));
  const open = tried.find((t) => t.state === 'open');
  if (open) return { found: { url: open.url, username, password, info: open.info }, tried };
  const locked = tried.filter((t) => t.state === 'locked');
  return { found: null, locked: locked.map((t) => t.url), tried };
}
