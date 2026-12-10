// guard.mjs: who a server on this computer answers, for all of them: the HTTP API (api.mjs) and serve.mjs's mail and OpenCode bridges. A SECRET decides.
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

/* ---- the key to serve.mjs's mail and OpenCode bridges: EODB_BRIDGE_TOKEN, else kept beside Foldbase's other secrets, never in the served folder ---- */
export const bridgeTokenFile = () => path.join(os.homedir(), '.foldbase', 'bridge-token');
export const bridgeToken = (env = process.env) => env.EODB_BRIDGE_TOKEN || keptToken(bridgeTokenFile());

const THIS_COMPUTER = new Set(['localhost', '127.0.0.1', '[::1]']);
/** what a program on this computer shows a bridge (an automation's email node, run by a worker): the key, and only to an address on this computer, so
 *  that a flow someone else wrote into the space cannot send it away. Reads the key; never makes one. */
export function bridgeTokenFor(url, env = process.env) {
  try { return THIS_COMPUTER.has(new URL(url).hostname) ? env.EODB_BRIDGE_TOKEN || fs.readFileSync(bridgeTokenFile(), 'utf8').trim() : ''; } catch { return ''; }
}
