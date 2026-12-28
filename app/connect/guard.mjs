// guard.mjs: who a server on this computer answers, for all of them: the HTTP API (api.mjs), serve.mjs's mail and OpenCode bridges, and the facade's
// HTTP door (facade/api.mjs). A SECRET decides.
// Where a request seems to come from decides nothing: anything on the computer that forwards to a port (ssh -R, a TCP or onion tunnel, a reverse proxy)
// makes a stranger look like the computer itself. The Host and page checks are there as well, for what a browser can be tricked into sending.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const digest = (s) => createHash('sha256').update(String(s)).digest();
export const same = (a, b) => timingSafeEqual(digest(a), digest(b));
export const bearer = (req) => { const h = String(req.headers.authorization || ''); return h.startsWith('Bearer ') ? h.slice(7) : null; };
export const newToken = () => randomBytes(32).toString('base64url');

/** the secret kept in `file`: made the first time it is asked for, readable by this user only */
export function keptToken(file) {
  if (!fs.existsSync(file)) { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); try { fs.writeFileSync(file, `${newToken()}\n`, { mode: 0o600, flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; } }
  const token = fs.readFileSync(file, 'utf8').trim();
  if (token.length < 16) throw new Error(`${file} does not hold a usable token: delete it to make a new one`);
  return token;
}

const nameOf = (h) => { if (!h || h.includes('@') || h.includes('/')) return null; try { const n = new URL(`http://${h}`).hostname; return n.startsWith('[') ? n.slice(1, -1) : n; } catch { return null; } };

/** which host names and web pages a server answers. `sameOrigin`: it also serves the page that calls it, so its own pages are not "another page". */
export function pageGuard({ allowOrigins = [], allowHosts = [], sameOrigin = false } = {}) {
  const originOf = (o) => { try { return new URL(o).origin; } catch { return null; } };
  const origins = new Set(allowOrigins.map(originOf).filter((o) => o && o !== 'null'));
  const hosts = new Set(allowHosts.map((h) => nameOf(String(h).trim())).filter(Boolean));
  // this computer, a bare address, or a name that was allowed: a web site cannot point its own name here and talk to the server (DNS rebinding)
  const hostAllowed = (header) => { const n = nameOf(header); return !!n && (n === 'localhost' || n.endsWith('.localhost') || net.isIP(n) !== 0 || hosts.has(n)); };
  // a page cannot write Sec-Fetch-Site itself; where a browser leaves it out, its Origin is the host it asks
  const own = (req) => { if (req.headers['sec-fetch-site'] === 'same-origin') return true; try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; } };
  // a browser says which page is asking (Origin), or that it is another one (Sec-Fetch-Site); a program sends neither
  const fromAnotherPage = (req) => {
    if (sameOrigin && own(req)) return false;
    return req.headers.origin !== undefined ? !origins.has(req.headers.origin) : ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']);
  };
  return { hostAllowed, fromAnotherPage };
}

/* ---- a browser is given a key once and keeps it as a cookie (a page cannot send a header when it opens another page) ---- */
const cookiesOf = (req) => String(req.headers.cookie || '').split(';').map((c) => c.trim()).filter(Boolean);
const decoded = (v) => { try { return decodeURIComponent(v); } catch { return ''; } };
/** every secret a request shows: its Bearer header and the cookie called `name` */
export const shownKeys = (req, name) => [bearer(req), ...cookiesOf(req).filter((c) => c.startsWith(`${name}=`)).map((c) => decoded(c.slice(name.length + 1)))].filter(Boolean);
/** the cookies a key travels in. Browsers send a host's cookies to every port on it, so each is meant for its own server, and a proxy passes none on. */
export const COOKIES = { bridge: 'foldbase-bridge', facade: 'eodb-api' };
/** a request's Cookie header without the cookies a key travels in: what a proxy may pass on */
export const cookiesWithout = (req) => cookiesOf(req).filter((c) => !Object.values(COOKIES).some((name) => c.startsWith(`${name}=`))).join('; ');
/** the Set-Cookie lines that give a browser `token`: kept a year, no script can read it, it is not sent for another site, and only to the addresses in `paths` */
export function pairingCookies(req, name, token, paths = ['/']) {
  const secure = String(req.headers.origin || '').startsWith('https:') ? '; Secure' : '';
  return paths.map((at) => `${name}=${encodeURIComponent(token)}; Path=${at}; Max-Age=31536000; HttpOnly; SameSite=Strict${secure}`);
}
/** the page where a browser is given the key. It holds no secret: the key arrives in the address after # (which no server is sent) or is pasted in.
 *  `endpoint` is where the page posts it; `title`, `done`, `where` and `links` are the server's own words, never anything a visitor wrote. */
export function pairingPage(res, { endpoint, title, done, where, links }) {
  const nonce = randomBytes(16).toString('base64');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'` });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Foldbase: ${title}</title>
<style nonce="${nonce}">body{font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:48px auto;padding:0 20px}input{width:100%;box-sizing:border-box;font:inherit;padding:8px;margin:6px 0}button{font:inherit;padding:8px 14px}[hidden]{display:none}</style></head><body>
<h1>${title}</h1>
<p id="say" role="status"></p>
<form id="ask" hidden><label>The server's key (${where})<input id="key" type="password" autocomplete="off" required></label><button>Use it in this browser</button></form>
<p id="go" hidden>${links.map(([href, text]) => `<a href="${href}">${text}</a>`).join(' &middot; ')}</p>
<script nonce="${nonce}">
const $ = (id) => document.getElementById(id);
async function give(key) {
  const r = await fetch(${JSON.stringify(endpoint)}, { method: 'POST', headers: { authorization: 'Bearer ' + key } });
  const why = r.ok ? '' : (await r.json().catch(() => ({}))).error;
  $('say').textContent = r.ok ? ${JSON.stringify(done)} : (why && why.message) || why || 'The key was not accepted.';
  $('ask').hidden = r.ok; $('go').hidden = !r.ok;
}
const tried = (key) => give(key).catch((e) => { $('say').textContent = e.message; $('ask').hidden = false; });
$('ask').onsubmit = (e) => { e.preventDefault(); tried($('key').value.trim()); };
const key = location.hash.slice(1);
history.replaceState(null, '', location.pathname);
if (key) tried(decodeURIComponent(key)); else $('ask').hidden = false;
</script></body></html>`);
}

/* ---- the key to serve.mjs's mail and OpenCode bridges: EODB_BRIDGE_TOKEN, else kept beside Foldbase's other secrets, never in the served folder ---- */
export const bridgeTokenFile = () => path.join(os.homedir(), '.foldbase', 'bridge-token');
export const bridgeToken = (env = process.env) => env.EODB_BRIDGE_TOKEN || keptToken(bridgeTokenFile());

const THIS_COMPUTER = new Set(['localhost', '127.0.0.1', '[::1]']);
/** is this address on this computer? A key kept here is shown to no other address. */
export const onThisComputer = (url) => { try { const u = new URL(url); return THIS_COMPUTER.has(u.hostname) && !u.username && !u.password && (u.pathname === '/' || u.pathname === '') && !u.search && !u.hash; } catch { return false; } };
/** what a program on this computer shows a bridge (an automation's email node, run by a worker): the key, and only to an address on this computer, so
 *  that a flow someone else wrote into the space cannot send it away. Reads the key; never makes one. */
export function bridgeTokenFor(url, env = process.env) {
  try { return onThisComputer(url) ? env.EODB_BRIDGE_TOKEN || fs.readFileSync(bridgeTokenFile(), 'utf8').trim() : ''; } catch { return ''; }
}
