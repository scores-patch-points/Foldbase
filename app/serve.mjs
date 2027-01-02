// serve.mjs: the app and its blind relay on ONE origin, so a single HTTPS tunnel (ngrok, tailscale serve, …)
// reaches both. Serves the static page and speaks the same three calls as relay.mjs (list / get / create-only put),
// on the same host:port. The relay stores sealed bytes and never reads them. It ALSO proxies an OpenCode server at
// /oc/* so a phone driving the app reaches opencode through this one origin (server holds the password; no CORS issue).
//
// WHO MAY USE THE BRIDGES (/oc/*, /mail/*, /tts/*, /term/* when EODB_TERMINAL=1). They act with this computer's own passwords, so they ask for a key, wherever the request seems to come from:
// a browser that was given it once (at /pair/bridge, which keeps it as a cookie), or a program that sends `Authorization: Bearer <key>`. The key is
// EODB_BRIDGE_TOKEN, else made once and kept in ~/.foldbase/bridge-token (delete that file and restart to make a new one).
//   FOLDBASE_ALLOW_HOST=<name,...>     host names to answer besides localhost and bare addresses (a tunnel's name);  EODB_BRIDGE_OPEN=1 answers any name
//   FOLDBASE_ALLOW_ORIGIN=<url,...>    pages on these origins may use /oc from another host (a static copy of the app), showing the key in a header
// The page and the relay are for everyone, as before.
//
//   node app/serve.mjs [port]          -> http://127.0.0.1:<port>   (page + relay + opencode proxy); EODB_HOST=0.0.0.0 opens it to the network
//   EODB_OPENCODE_URL=http://127.0.0.1:4096 EODB_OPENCODE_PASSWORD=pw node app/serve.mjs 8852   (optional: without it the server
//   already running here is found, else the copy bundled at app/vendor/opencode/bin/opencode is started — see oc-local.mjs)
//   ngrok http <port>                  -> https://<host>.ngrok.app (all of it, over HTTPS)
//   EODB_RELAY_KEY=<secret> node app/serve.mjs    -> the relay takes new spaces only from whoever holds that secret (box.mjs)
//   EODB_NO_BRIDGES=1 node app/serve.mjs          -> the OpenCode, mail and terminal bridges answer nobody (say this behind a Tor onion service)
//   EODB_TERMINAL=1 node app/serve.mjs            -> also allow /term/*: a shell on this computer, behind the same key (off by default)
//   EODB_CODE=1 node app/serve.mjs                -> also allow /code/*: Claude codes in folders on this computer (code.html), behind the same key (off by default)
//   /tts speaks with an installed open voice; a cloud voice is refused (ai-doors.mjs)
import http from 'node:http';
import fs from 'node:fs';
import { resolveOc, discover, answers, bundledBinary, requireSealed } from './oc-local.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { helped, failed } from './cli-start.mjs';
import { buildExtension, stampOf } from '../extension/package.mjs';
import { smtpSend, imapFetch } from './mail.mjs';
import * as Tts from './tts.mjs';
import { pageGuard, same, bearer, shownKeys, cookiesWithout, pairingCookies, pairingPage, bridgeToken, bridgeTokenFile, COOKIES } from './connect/guard.mjs';
import { relayCalls } from './relay.mjs';
import { claimsFileFrom } from './relay-claims.mjs';
import { fromVars } from './limits.mjs';
import { fromVars as workFromVars } from './relay-work.mjs';
import { pageLine, piping } from './pipe/server.mjs';
import { parseAllow, allows, clientAddress } from './gate.mjs';
import { execFile } from 'node:child_process';
import os from 'node:os';
import { serialize, deserialize } from 'node:v8';
import { stay } from './local/stay.mjs';
import { traffic, watchTraffic } from './traffic.mjs';

watchTraffic();   // Heimdall's Network list

const dir = path.dirname(fileURLToPath(import.meta.url));
const relay = relayCalls({ ownerKey: process.env.EODB_RELAY_KEY || '', limits: fromVars(process.env, 'EODB_'), work: process.env.EODB_WORK === '1' ? workFromVars(process.env, 'EODB_') : null, pairWork: process.env.EODB_WORK !== '0', pairsPerSource: process.env.EODB_PAIRS_PER_SOURCE, trustProxy: process.env.EODB_TRUST_PROXY === '1', claimsFile: process.argv[1] && process.argv[1].endsWith('serve.mjs') ? claimsFileFrom(process.env, process.argv[2] || 8852) : '' });   // the same boxes, passes, pairing drops and limits (limits.mjs) as relay.mjs
const extensionZips = new Map();   // origin -> its package, each built once: the package says where it came from, so an installed copy can ask whether a newer one exists
// the OpenCode server: the one named by EODB_OPENCODE_URL, the newest answering service.json on this computer (including
// ~/.foldbase/opencode, where the Foldbase terminal starts), else the copy bundled beside the app (oc-local.mjs). Looked for
// again every few seconds, so `opencode` started in the terminal is picked up by the chat; the bundled copy starts at boot.
const OC_ENV = { ...process.env };   // read as this server loads, as its other settings are: a change to the environment later is not a change to what it uses
let OC = null, OC_AT = 0;
const OC_TTL = 3000;   // how long a look lasts before the running servers are looked at again (an `opencode` typed in the Foldbase terminal is found on the next look)
/** the OpenCode server to use. Named addresses are fixed; otherwise the newest answering service.json is preferred, so a server the
 *  person starts in the terminal on this computer (in ~/.foldbase/opencode, where terminals start) becomes the one the chat uses. */
async function opencode(force = false) {
  const now = Date.now();
  if (OC && !force && now - OC_AT < OC_TTL) return OC;
  const base = { env: OC_ENV, home: os.homedir(), cwd: process.cwd() };
  if (OC_ENV.EODB_OPENCODE_POCKET || OC_ENV.EODB_OPENCODE_URL) {
    if (!OC || force) OC = await resolveOc(base);
    OC_AT = now; return OC;
  }
  let found = null;
  try { found = await discover(base); if (found) requireSealed(found.url, 'the server running on this computer'); } catch { found = null; }
  if (found) {
    const same = OC && OC.source === 'found' && OC.url === found.url && OC.password === found.password;
    if (!same) { if (OC && OC.source === 'bundled') { try { OC.stop?.(); } catch { /* already gone */ } } OC = found; }
    OC_AT = now; return OC;
  }
  if (OC) {
    let live = false; try { live = await answers(OC); } catch { /* treat as gone */ }
    if (live) { OC_AT = now; return OC; }
    if (OC.source === 'bundled') { try { OC.stop?.(); } catch { /* already gone */ } }
    OC = null;
  }
  OC = await resolveOc({ ...base, env: { ...OC_ENV, EODB_OPENCODE_POCKET: '', EODB_OPENCODE_URL: '' } });
  OC_AT = now; return OC;
}
/** what OpenCode the host sees, without starting anything (for the terminal panel's status line) */
async function opencodeSeen() {
  if (OC_ENV.EODB_OPENCODE_POCKET) return { url: OC_ENV.EODB_OPENCODE_POCKET, source: 'EODB_OPENCODE_POCKET' };
  if (OC_ENV.EODB_OPENCODE_URL) return { url: OC_ENV.EODB_OPENCODE_URL, source: 'EODB_OPENCODE_URL' };
  try { const found = await discover({ env: OC_ENV, home: os.homedir(), cwd: process.cwd() }); if (found) return { url: found.url, source: 'found' }; } catch { /* none */ }
  if (OC) { try { if (await answers(OC)) return { ...OC }; } catch { /* none */ } }
  return null;
}
/** the terminal bridge (/term/*): made when first asked for, so a server that never sees a terminal starts no shell */
let TERM = null;
const termRoutes = async () => (TERM ||= import('./term-bridge.mjs').then((m) => ({ ...m.makeTermRoutes({ env: { ...process.env, FOLDBASE_OPENCODE_BIN: bundledBinary({ env: OC_ENV }) }, home: os.homedir(), opencodeStatus: opencodeSeen }), make: m })));
/** coding on this node (codenode/): off unless asked for, made when first used, so a copy without Anthropic's library still starts */
let CODE = null;
const code = async () => (CODE ||= import('./codenode/routes.mjs').then((m) => m.makeCodeRoutes()));
// email: the server holds the mail password; the browser only ever names "fetch" or "send".
const MAIL = {
  host: process.env.EODB_MAIL_HOST || '',
  imapHost: process.env.EODB_MAIL_IMAP_HOST || process.env.EODB_MAIL_HOST || '',
  user: process.env.EODB_MAIL_USER || '',
  pass: process.env.EODB_MAIL_PASS || '',
  from: process.env.EODB_MAIL_FROM || process.env.EODB_MAIL_USER || '',
};
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, PUT, OPTIONS',
  'access-control-allow-headers': '*',
  'access-control-max-age': '600',
};
const MIME = { '.html': 'text/html; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.map': 'application/json' };
const PAGE_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; connect-src * data: blob:; frame-src http: https: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
/** config.js may hold a client secret; a page reached through a tunnel gets a copy with every *_SECRET value blanked */
function redactConfig(src) {
  return String(src).split('\n').map((line) => /\b\w*SECRET\w*\s*=/.test(line) ? line.replace(/(=\s*)(['"`])(?:\\.|(?!\2).)*\2/, "$1''") : line).join('\n');   // regex-ok: a secret-named assignment in local config, not language
}
const loopbackHost = (host) => { try { const h = new URL(`http://${host}`); return ['localhost', '127.0.0.1', '[::1]'].includes(h.hostname) || h.hostname.endsWith('.localhost'); } catch { return false; } };
const send = (res, code, body, type = 'text/plain') => { res.writeHead(code, { ...CORS, 'content-type': type }); res.end(body); };
/** read a request body up to `max` bytes; rejects with status 413 over it */
const readLimited = (req, max) => new Promise((resolve, reject) => {
  const chunks = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > max) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; } chunks.push(c); });
  req.on('end', () => resolve(Buffer.concat(chunks)));
  req.on('error', reject);
});

/* ---- the door to the bridges ---- */
const guard = pageGuard({ allowHosts: String(process.env.FOLDBASE_ALLOW_HOST || '').split(','), allowOrigins: String(process.env.FOLDBASE_ALLOW_ORIGIN || '').split(','), sameOrigin: true });
/** the pages on other origins that may use these bridges (FOLDBASE_ALLOW_ORIGIN=https://a.example,https://b.example): a page opened from
 *  another host — a static copy, a hosted app — reaching a device in the pocket. It shows the key in a header, never a cookie: a cookie
 *  is the browser's, and the point of allowing the origin is that no other site can borrow one. */
const allowedOrigins = () => String(process.env.FOLDBASE_ALLOW_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
const originOf = (o) => { try { return new URL(o).origin; } catch { return null; } };
/** the CORS answer for this request: given only to a page whose origin was named, and only as far as it needs */
function corsFor(req) {
  const origin = originOf(req.headers.origin);
  if (!origin || !allowedOrigins().some((o) => originOf(o) === origin)) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type, accept, last-event-id, ngrok-skip-browser-warning',
    'access-control-max-age': '600',
    vary: 'origin',
  };
}
let kept = '';
/** Foldbase kept in the Mac's vault: a key made for this run, in memory only, so no program finds it in a file (desktop/main.cjs) */
export const useKey = (key) => { kept = key; };
const theKey = () => (kept ||= bridgeToken());   // read when first needed, so a server nobody asks for a bridge writes nothing
const COOKIE = COOKIES.bridge;
/** null when the bridges may act for this request, else [status, why] */
function bridgeRefusal(req) {
  const host = req.headers.host;
  if (!(process.env.EODB_BRIDGE_OPEN === '1' ? host : guard.hostAllowed(host))) return [403, 'this bridge does not answer to that host name. If the name is yours, start the server with FOLDBASE_ALLOW_HOST=<name>'];
  if (guard.fromAnotherPage(req)) return [403, 'this bridge does not answer another web page'];
  if (!shownKeys(req, COOKIE).some((s) => same(s, theKey()))) return [401, 'the bridges (mail, OpenCode, terminal) ask for the server\'s key: open /pair/bridge at this address once in this browser'];
  return null;
}
/** an answer from a bridge: never kept, and never readable by another page */
const say = (res, code, body, more = {}) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...more }); res.end(JSON.stringify(body)); };

/** Panini's reader, made when it is first asked for (the page asks nothing of it unless it is set up): answers are kept in ~/.foldbase/panini-cache, or where FOLDBASE_PANINI_CACHE says */
let PANINI = null;
/** loaded when first asked for, so a copy of this server that was installed without it still starts: it answers /panini/* with "not here" */
const panini = async () => (PANINI ||= import('./panini-bridge.mjs').then((m) => ({ ...m, one: m.makePanini({ cacheDir: process.env.FOLDBASE_PANINI_CACHE === 'none' ? '' : process.env.FOLDBASE_PANINI_CACHE || path.join(os.homedir(), '.foldbase', 'panini-cache') }) })));
/** Elinor, the reader installed on this computer, asked to read a page (elinor-bridge.mjs); made when first asked for, so a copy installed without it still starts */
let ELINOR = null;
const elinor = async () => (ELINOR ||= import('./elinor-bridge.mjs').then((m) => { const one = m.makeElinor(process.env.FOLDBASE_ELINOR_DIR ? { dir: process.env.FOLDBASE_ELINOR_DIR } : {}); process.once('exit', () => one.close()); return { ...m, one }; }));
/** AI Chat's reader is Elinor too (elinor-chat.mjs): her own chat door, carried to the page at ./reader/ */
let TALK = null;
const talk = async () => (TALK ||= import('./elinor-chat.mjs').then((m) => { const one = m.makeElinorChat(); process.once('exit', () => one.close()); return { ...m, one }; }));
/** web search for the results page, over BRAVE_API_KEY or SEARXNG_URL when this server has one (the key stays here); made when first asked for, so a copy installed without it still starts */
let SEARCH = null;
const search = async () => (SEARCH ||= import('./search-bridge.mjs').then((m) => ({ ...m, one: m.makeSearch() })));
/** where else a name appears in the canonical repositories' documents (the folders named by CANON_DIRS); made when first asked for, so a copy installed without it still starts */
let CANON = null;
const canon = async () => (CANON ||= import('./canon-bridge.mjs').then((m) => ({ ...m, one: m.makeCanon() })));
/** preparing a video the page hands over (a copy to prepare in the background, kept for a player to use too); made when first asked for, so a copy installed without it still starts: it answers /prepare/* with "not here" */
let PREPARE = null;
const prepareRoutes = async () => (PREPARE ||= import('./prepare-routes.mjs').then((m) => m.makePrepareRoutes({ env: process.env })));
/** a watch link: one video shown to whoever holds the link (/w/<token>), by the token alone and nothing else of this server; made when first asked for, so a copy installed without it still starts */
let WATCH = null;
const watchPublic = async () => (WATCH ||= import('./watch-serve.mjs').then((m) => m.makeWatchPublic({ env: process.env })));
/** VLC as the player (the file is copied once to a private cache and VLC is started on it, then controlled through its remote-control socket); made when first asked for, so a copy installed without it still starts */
let VLC = null;
const vlc = async () => (VLC ||= import('./vlc-bridge.mjs').then((m) => ({ ...m, one: m.makeVlc() })));
/** other people's apps in containers, set up and run on this computer (box-run.mjs); made when first asked for. FOLDBASE_DOCKER: the docker program to use, where it is not in a usual place */
let BOXES = null;
const boxes = async () => (BOXES ||= import('./box-run.mjs').then((m) => ({ ...m, one: m.makeBox({ bin: process.env.FOLDBASE_DOCKER || null }) })));
/** before this program ends: the apps are stopped as they ask to be, and their files closed. They go on when it is opened again. At most `ms`: a power cut must be safe anyway (box-files.mjs) */
export const restBoxes = (ms = 20_000) => (BOXES ? Promise.race([BOXES.then((m) => m.one.rest()).catch((e) => console.error('apps: ' + e.message)), new Promise((r) => setTimeout(r, ms))]) : Promise.resolve());
/** reading a scanned page: a local service that runs pdftoppm and tesseract and Alhazen's looks (scan-bridge.mjs); made when first asked for, so a copy installed without the tools still starts */
let SCAN = null;
const scan = async () => (SCAN ||= import('./scan-bridge.mjs').then((m) => ({ ...m, one: m.makeScan() })));
/** what an open app compares itself against: the stamped commit when deployed (app/version.json, written by the deploy workflow
 *  from GITHUB_SHA), else this checkout's own commit read from git — GitHub is the source either way, EODB_VERSION_SHA wins when
 *  set. Public: knowing a version exists names nothing. Computed once; a new deploy is a new process. */
let VERSIONSTAMP;
// a copy kept current by update.mjs (the Mac app) says in VERSION which it is; read as this starts, because the file changes when a newer copy is put in place
const INSTALLED = (() => { try { const sha = fs.readFileSync(path.join(dir, '..', 'VERSION'), 'utf8').trim(); return /^[0-9a-f]{40}$/.test(sha) && fs.existsSync(path.join(dir, '..', 'update.mjs')) ? { sha, at: '', installed: true } : null; } catch { return null; } })();   // regex-ok: commit id
async function versionStamp() {
  if (VERSIONSTAMP !== undefined) return VERSIONSTAMP;
  if (INSTALLED) return (VERSIONSTAMP = INSTALLED);
  const stamped = await fs.promises.readFile(path.join(dir, 'version.json'), 'utf8').then((s) => { try { return JSON.parse(s); } catch { return null; } }).catch(() => null);
  if (stamped && /^[0-9a-f]{40}$/.test(stamped.sha || '')) VERSIONSTAMP = { sha: stamped.sha, at: stamped.at || '' };
  else if (/^[0-9a-f]{40}$/.test((process.env.EODB_VERSION_SHA || '').trim())) VERSIONSTAMP = { sha: process.env.EODB_VERSION_SHA.trim(), at: process.env.EODB_VERSION_AT || '' };
  else {
    const git = (a) => new Promise((r) => execFile('git', ['-C', dir, ...a], (e, so) => r(e ? '' : String(so || '').trim())));
    const sha = await git(['rev-parse', 'HEAD']);
    VERSIONSTAMP = /^[0-9a-f]{40}$/.test(sha) ? { sha, at: await git(['log', '-1', '--format=%cI']) } : null;
  }
  return VERSIONSTAMP;
}
/** /pair/bridge, /oc/*, /mail/*, /tts/*, /panini/*, /elinor/*, /reader/*, /search/*, /canon/*, /prepare/*, /scan/* and /vlc/*: everything that is behind the key */
function bridges(req, res, u) {
  // a page on another origin asks first without its key; the answer says which origins are welcome, and nothing else
  const cors = corsFor(req);
  for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'cache-control': 'no-store' }); return res.end(); }
  // EODB_NO_BRIDGES=1 shuts them whatever key is held: behind a Tor onion service every visitor is handed on from this machine, so the bridges are better not there at all
  if (process.env.EODB_NO_BRIDGES === '1') return say(res, 403, { error: 'the bridges are shut on this server (EODB_NO_BRIDGES=1)' });
  if (u.pathname === '/pair/bridge' && req.method === 'GET') {
    return pairingPage(res, { endpoint: '/pair/bridge', title: 'Mail, OpenCode and Terminal', done: 'This browser can now use mail, OpenCode and the terminal here.', where: 'in the file ~/.foldbase/bridge-token on the computer that runs it, or its EODB_BRIDGE_TOKEN', links: [['/', 'Open Foldbase'], ['/?dev', 'Open it with OpenCode']] });
  }
  // why the key could not be read names this computer's folders: said here, not to whoever asked
  let no; try { no = bridgeRefusal(req); } catch (e) { console.error(`bridge key: ${e.message}`); no = [500, 'the server could not read its key']; }
  if (no) return say(res, no[0], { error: no[1] }, no[0] === 401 ? { 'www-authenticate': 'Bearer' } : {});
  if (u.pathname === '/pair/bridge') {
    if (req.method !== 'POST') return say(res, 405, { error: 'method' });
    // sent only with the bridges' own addresses
    res.writeHead(204, { 'cache-control': 'no-store', 'set-cookie': pairingCookies(req, COOKIE, theKey(), ['/oc', '/mail', '/tts', '/panini', '/elinor', '/reader', '/search', '/canon', '/prepare', '/scan', '/vlc', '/box', '/ai-record', '/term', ...(process.env.EODB_CODE === '1' ? ['/code'] : [])]) });
    return res.end();
  }
  if (u.pathname === '/ai-record' || u.pathname.startsWith('/ai-record/')) return aiRecord(req, res, u.pathname.slice('/ai-record/'.length));
  if (u.pathname.startsWith('/code/')) return process.env.EODB_CODE === '1' ? code().then((c) => c.route(req, res, u, say)).catch((e) => say(res, 503, { error: 'code: ' + e.message })) : say(res, 403, { error: 'coding is off on this server (start it with EODB_CODE=1)' });
  if (u.pathname === '/term' || u.pathname.startsWith('/term/')) return termRoutes().then((t) => t.route(req, res, u, say)).catch((e) => say(res, 503, { error: 'terminal: ' + e.message }));
  if (u.pathname.startsWith('/oc/')) return opencode().then((oc) => proxyOc(req, res, oc, u)).catch((e) => say(res, 503, { error: 'no OpenCode server: ' + e.message }));
  if (u.pathname === '/mail/send' || u.pathname === '/mail/fetch') return mail(req, res, u);
  if (u.pathname.startsWith('/tts/')) return ttsRoute(req, res, u);
  if (u.pathname.startsWith('/prepare/')) return prepareRoutes().then((route) => route(req, res, u, say)).then((done) => { if (!done) say(res, 404, { error: 'not found' }); }, () => say(res, 404, { error: 'this copy of the server has no video preparing' }));
  if (u.pathname.startsWith('/scan/')) return scan().then((m) => m.scanRoute(req, res, u, m.one, say)).then((done) => { if (!done) say(res, 404, { error: 'not found' }); }, () => say(res, 404, { error: 'this copy of the server has no scan bridge' }));
  if (u.pathname.startsWith('/vlc/')) return vlc().then((m) => m.vlcRoute(req, res, u, m.one, say)).then((done) => { if (!done) say(res, 404, { error: 'not found' }); }, () => say(res, 404, { error: 'this copy of the server has no VLC bridge' }));
  if (u.pathname.startsWith('/box/')) return boxes().then((m) => m.boxRoute(req, res, u, m.one, say)).then((done) => { if (!done) say(res, 404, { error: 'not found' }); }, () => say(res, 404, { error: 'this copy of the server cannot run apps' }));
  if (u.pathname.startsWith('/canon/')) return canon().then((m) => m.canonRoute(req, res, u, m.one, say)).then((done) => { if (!done) say(res, 404, { error: 'not found' }); }, () => say(res, 404, { error: 'this copy of the server has no canon bridge' }));
  if (u.pathname.startsWith('/search/')) return search().then((m) => m.searchRoute(req, res, u, m.one, say)).then((done) => { if (!done) say(res, 404, { error: 'not found' }); }, () => say(res, 404, { error: 'this copy of the server has no search bridge' }));
  if (u.pathname.startsWith('/reader/')) return talk().then((m) => m.readerRoute(req, res, u, m.one, say)).then((done) => { if (!done) say(res, 404, { error: 'not found' }); }, () => say(res, 404, { error: 'this copy of the server has no Elinor chat' }));
  if (u.pathname.startsWith('/elinor/')) return elinor().then((m) => m.elinorRoute(req, res, u, m.one, say)).then((done) => { if (!done) say(res, 404, { error: 'not found' }); }, () => say(res, 404, { error: 'this copy of the server has no Elinor bridge' }));
  if (u.pathname.startsWith('/panini/')) return panini().then((m) => m.paniniRoute(req, res, u, m.one, say)).then((done) => { if (!done) say(res, 404, { error: 'not found' }); }, () => say(res, 404, { error: 'this copy of the server has no Panini bridge' }));
  return say(res, 404, { error: 'not found' });
}

/** /ai-record: what was asked of a model in the page, handed to the Foldbase unlocked on this computer, for `foldbase audit`. Rows only go in; nothing comes back but how many.
 *  /ai-record/traffic (a list) and /traffic-record (Zeek's conn.log, to save): the connections of this process and of the desktop window (traffic.mjs): addresses and sizes, in memory only.
 *  /ai-record/watch, /look and /end: Heimdall's screen. The words are handed on to that Foldbase, which checks them, and are kept nowhere here. */
const HEIMDALL = { watch: ({ words }) => ({ words: String(words) }), look: ({ view, since }) => ({ view: String(view), since }), end: ({ view, which }) => ({ view: String(view), which: String(which) }) };
async function aiRecord(req, res, what = '') {
  if (what === 'traffic' || what === 'traffic-record') return req.method === 'POST' ? say(res, 200, what === 'traffic' ? traffic.snapshot() : { record: traffic.record() }) : say(res, 405, { error: 'method' });
  if (what.startsWith('mac-')) return import('./hyphae/flows.mjs').then((m) => m.macRoute(req, res, what, say)).catch((e) => say(res, 503, { error: 'This Mac could not be watched: ' + e.message }));   // other programs' traffic, for Heimdall
  if (what && !Object.hasOwn(HEIMDALL, what)) return say(res, 404, { error: 'not found' });
  if (req.method !== 'POST') return say(res, 405, { error: 'method' });
  let body; try { let all = ''; for await (const c of req) { all += c; if (all.length > 512 * 1024) return say(res, 413, { error: 'too many at once' }); } const j = JSON.parse(all); body = what ? { op: what, ...HEIMDALL[what](j) } : { op: 'app', rows: j.rows }; } catch { return say(res, 400, { error: 'need rows as JSON' }); }   // typed gap: 512 KB
  try { const [{ askKeeper, doorOf }, { Session }] = await Promise.all([import('./connect/keeper.mjs'), import('./connect/session.mjs')]); return say(res, 200, await askKeeper(doorOf(new Session({ dir: process.env.FOLDBASE_DIR }).dir), body)); }
  catch (e) { return say(res, e.status === 410 ? 410 : 503, { error: e.name === 'Refused' ? e.message : 'the record could not be reached' }); }
}

/** proxy /oc/* to the OpenCode server (found or bundled), injecting Basic auth and streaming (SSE) responses through unchanged. */
function proxyOc(req, res, oc, u) {
  const target = oc.url.replace(/\/+$/, '') + u.pathname.slice(3) + u.search;
  const headers = { ...req.headers, host: new URL(oc.url).host };
  // the key opens this server only: what it forwards to never sees it
  if (bearer(req) !== null && same(bearer(req), theKey())) delete headers.authorization;
  const others = cookiesWithout(req);
  if (others) headers.cookie = others; else delete headers.cookie;
  if (oc.password) headers.authorization = 'Basic ' + Buffer.from(`${oc.user || 'opencode'}:${oc.password}`).toString('base64');
  delete headers['content-length'];
  const preq = http.request(target, { method: req.method, headers }, (pres) => {
    const back = Object.fromEntries(Object.entries(pres.headers).filter(([k]) => !k.startsWith('access-control-')));
    res.writeHead(pres.statusCode || 502, { ...back, connection: 'close' });
    pres.pipe(res);
  });
  preq.on('error', () => { if (!res.headersSent) say(res, 502, { error: 'opencode unreachable' }); });
  req.pipe(preq);
}

/** /mail/send + /mail/fetch: the server's own email bridge (the service password lives in env, never in the browser). */
async function mail(req, res, u) {
  if (!MAIL.user || !MAIL.pass || !MAIL.host || !MAIL.imapHost) return say(res, 503, { error: 'email not configured (set EODB_MAIL_USER, EODB_MAIL_PASS, EODB_MAIL_HOST and EODB_MAIL_IMAP_HOST)' });
  if (u.pathname === '/mail/fetch' && req.method === 'GET') {
    const folder = (u.searchParams.get('folder') || 'INBOX');
    const limit = Number(u.searchParams.get('limit') || '20');
    return imapFetch({ host: MAIL.imapHost, user: MAIL.user, pass: MAIL.pass, folder, limit })
      .then(({ messages }) => say(res, 200, { messages }))
      .catch((e) => say(res, 502, { error: String(e && e.message || e) }));
  }
  if (u.pathname === '/mail/send' && req.method === 'POST') {
    let raw; try { raw = await readLimited(req, 1024 * 1024); } catch (e) { return say(res, e.status || 400, { error: e.message || 'could not read the request' }); }
    let p = {}; try { p = JSON.parse(raw.toString('utf8') || '{}'); } catch { /* bad json */ }
    if (!p.to || (!p.subject && !p.body)) return say(res, 400, { error: 'need to, subject/body' });
    return smtpSend({ host: MAIL.host, user: MAIL.user, pass: MAIL.pass, from: MAIL.from, to: p.to, subject: p.subject, body: p.body })
      .then((r) => say(res, 200, { sent: r.accepted }))
      .catch((e) => say(res, 502, { error: String(e && e.message || e) }));
  }
  return say(res, 405, { error: 'method' });
}

/** open voices, spoken here: sherpa-onnx is native and installed per machine, so a copy without it still starts */
let TTSLOCAL = null;
const ttsLocal = async () => (TTSLOCAL ||= import('./tts-local.mjs'));
/** /tts/speak: read text aloud. an installed open voice
 *  (node app/vendor/tts/install.mjs). Audio back, nothing kept. */
async function ttsRoute(req, res, u) {
  if (u.pathname !== '/tts/speak' || req.method !== 'POST') return say(res, 404, { error: 'not found' });
  let p = {};
  try {
    p = JSON.parse((await readLimited(req, 1024 * 1024)).toString('utf8') || '{}');
  } catch { return say(res, 400, { error: 'need provider, voice, text as JSON' }); }
  const provider = String(p.provider || 'kokoro'), voice = String(p.voice || '');
  const text = Tts.speakable(p.text || '');
  if (!text) return say(res, 400, { error: 'nothing to read aloud' });
  if (provider === 'speechify') return say(res, 403, { error: 'Speechify reads in its own cloud, and what is stored here is not sent off your devices' });   // ai-doors.mjs
  if (provider === 'kokoro' || provider === 'piper') {
    try {
      const out = await (await ttsLocal()).speakLocal({ provider, voice, text });
      res.writeHead(200, { 'content-type': 'audio/wav', 'cache-control': 'no-store', 'content-length': out.audio.length });
      return res.end(out.audio);
    } catch (e) { return say(res, 503, { error: String((e && e.message) || e) }); }
  }
  return say(res, 400, { error: 'no voice called ' + provider + ': speechify (your key), kokoro and piper (installed here)' });
}

// EODB_ALLOW_FROM="100.64.0.0/10" (your own VPN's range): anything from elsewhere is refused before it is looked at. A typo is an error here, never a quiet hole. See gate.mjs.
const GATE = parseAllow(process.env.EODB_ALLOW_FROM || ''), TRUST_PROXY = process.env.EODB_TRUST_PROXY === '1';
// the desktop app's Google sign-in comes back to this server (desktop/gmail-signin.cjs): while one is waited for, `take` answers it
export const signInBack = { take: null };
const server = http.createServer((req, res) => {
  if (!allows(GATE, clientAddress(req, { trustProxy: TRUST_PROXY }))) return send(res, 403, 'This copy answers only on its own network.');
  let u; try { u = new URL(req.url, 'http://x'); decodeURIComponent(u.pathname); } catch { return send(res, 400, 'bad address'); }
  if (ownDoor(req, res, u)) return;
  if (u.pathname === '/pair/bridge' || u.pathname === '/ai-record' || u.pathname.startsWith('/ai-record/') || u.pathname === '/term' || u.pathname.startsWith('/term/') || u.pathname.startsWith('/oc/') || u.pathname.startsWith('/mail/') || u.pathname.startsWith('/tts/') || u.pathname.startsWith('/panini/') || u.pathname.startsWith('/elinor/') || u.pathname.startsWith('/reader/') || u.pathname.startsWith('/search/') || u.pathname.startsWith('/canon/') || u.pathname.startsWith('/vlc/') || u.pathname.startsWith('/box/') || u.pathname.startsWith('/scan/') || u.pathname.startsWith('/prepare/') || u.pathname.startsWith('/code/')) return bridges(req, res, u);
  if (u.pathname.startsWith('/view/') && process.env.EODB_CODE === '1') return code().then((c) => c.view(req, res, u)).catch(() => send(res, 404, 'not found'));
  if (u.pathname.startsWith('/w/')) return watchPublic().then((handle) => handle(req, res, u)).then((done) => { if (!done) send(res, 404, 'not found'); }, () => send(res, 404, 'not found'));
  if (req.method === 'OPTIONS') return send(res, 204, '');
  if (u.pathname === '/health') return send(res, 200, 'ok');
  if (u.pathname === '/google-callback.html' && signInBack.take?.(req, res, u)) return;
  if (u.pathname === '/version.json') return versionStamp().then((v) => (v ? send(res, 200, JSON.stringify(v), 'application/json') : send(res, 404, 'no version stamped')));
  const publicOrigin = () => {
    if (process.env.EODB_PUBLIC_ORIGIN) return process.env.EODB_PUBLIC_ORIGIN.replace(/\/+$/, '');
    const proto = String(req.headers['x-forwarded-proto'] || 'http').toLowerCase();
    const host = String(req.headers.host || '');
    if (proto !== 'http' && proto !== 'https') return null;
    if (!guard.hostAllowed(host)) return null;
    return `${proto}://${host}`;
  };
  if (u.pathname === '/extension.zip' || u.pathname === '/extension-firefox.zip') {   // build + serve the downloadable extension, once per browser and address it is asked at
    const origin = publicOrigin();
    if (!origin || !/^https?:\/\//i.test(origin)) return send(res, 403, 'this server does not know an address to build the extension for');
    const browser = u.pathname === '/extension.zip' ? 'chromium' : 'firefox', made = `${browser} ${origin}`;
    if (!extensionZips.has(made)) {
      if (extensionZips.size >= 16) extensionZips.delete(extensionZips.keys().next().value);
      const r = buildExtension(path.join(dir, '..', 'extension', 'dist'), { origin, browser }); extensionZips.set(made, fs.readFileSync(r.file));
    }
    const zip = extensionZips.get(made);
    res.writeHead(200, { ...CORS, 'content-type': 'application/zip', 'content-length': zip.length, 'content-disposition': `attachment; filename="${browser === 'firefox' ? 'eodb-extension-firefox' : 'eodb-extension'}.zip"` });
    return res.end(zip);
  }
  if (u.pathname === '/extension.json') return send(res, 200, JSON.stringify({ stamp: stampOf() }), 'application/json');   // what an installed copy compares itself with; read fresh, so it is current as the app's files change
  if (relay.handle(req, res, u, (code, body, type) => send(res, code, body, type))) return;
  if (u.pathname === '/config.js') {   // local settings: secrets are blanked unless the page is opened on this computer itself
    const local = loopbackHost(String(req.headers.host || ''));
    return fs.readFile(path.join(dir, 'config.js'), 'utf8', (err, src) => {
      if (err) return send(res, 404, 'not found');
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', vary: 'host' });
      res.end(local ? src : redactConfig(src));
    });
  }
  // static: stay inside app/, and never serve the mailbox data dir (case-insensitively: macOS filesystems ignore case)
  const p = u.pathname === '/' ? '/index.html' : u.pathname;
  let dec; try { dec = decodeURIComponent(p); } catch { return send(res, 400, 'bad address'); }
  const f = path.normalize(path.join(dir, dec));
  const rel = path.relative(dir, f), segs = rel.split(path.sep);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || segs.some((s) => s.toLowerCase() === 'mailbox' || s.startsWith('.'))) return send(res, 403, 'forbidden');
  fs.readFile(f, (err, data) => {
    if (err) return send(res, 404, 'not found');
    const type = MIME[path.extname(f).toLowerCase()] || 'application/octet-stream';
    const headers = { 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
    if (type.startsWith('text/html')) headers['content-security-policy'] = PAGE_CSP;
    res.writeHead(200, headers);
    res.end(data);
  });
});

// the bundled OpenCode server is this server's child, so it goes when this one does; a found one is not ours to stop. Terminals go too.
// started again on a newer version (local/stay.mjs), what the relay holds, all of it sealed, is handed on: it is in memory only
const HOLD = process.env.FOLDBASE_HOLD || '';
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => {
  try { TERM?.term?.closeAll?.(); } catch { /* gone */ }
  OC?.stop?.();
  CODE?.then((c) => c.stop(), () => {});
  if (HOLD) try { const held = relay.held(); if (held) fs.writeFileSync(HOLD, serialize(held), { mode: 0o600 }); } catch (e) { console.error(`the relay's contents could not be handed on: ${e.message}`); }
  if (!BOXES) process.exit(0); restBoxes().finally(() => process.exit(0));
});

// The page's own sealed lines (Gmail by app password, feeds from sites that refuse a browser) leave from this computer, not through anybody's pipe: only for a page opened on this computer, from this address.
const LINES = piping({ sites: true });
/** the address of an app that runs on another of the person's devices, for this computer's own pages: <app>.localhost. Only the three files of appdoor/ are here; the worker answers for the rest */
function ownDoor(req, res, u) {
  const name = String(req.headers.host || '').split(':')[0]; if (!/^[a-z0-9-]+\.localhost$/.test(name)) return false;   // regex-ok: a host name
  const f = { '/__foldbase/': ['index.html', 'text/html'], '/__foldbase/door.js': ['door.js', 'text/javascript'], '/__foldbase/worker.js': ['worker.js', 'text/javascript'], '/__foldbase/in.js': ['in.js', 'text/javascript'] }[u.pathname];
  if (!f || req.method !== 'GET') { res.writeHead(f ? 405 : 503, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); res.end('Open this app from Foldbase.'); return true; }
  res.writeHead(200, { 'content-type': f[1] + '; charset=utf-8', 'cache-control': 'no-cache', 'service-worker-allowed': '/', 'x-content-type-options': 'nosniff' }); res.end(fs.readFileSync(path.join(dir, 'appdoor', f[0]))); return true;
}
/** the apps here, asked for by this computer's own page for another of the person's devices (box-host.mjs): the page holds the account's key, so it holds the line and checks who asks */
export function ownBoxLine(req, socket) {
  if (String(req.url || '').split('?')[0] !== '/box/line') return false; let no; try { no = bridgeRefusal(req); } catch { no = [500]; }
  if (no || !req.headers['sec-websocket-key'] || req.headers.origin !== `http://${req.headers.host}`) { socket.destroy(); return true; }
  Promise.all([boxes(), import('./box-host.mjs')]).then(([m, { boxHost }]) => { let H = null; const line = pageLine(req, socket, (b) => H.take(b), () => H?.close()); H = boxHost(m.one, line.send); }).catch(() => socket.destroy()); return true;
}
export function ownLine(req, socket, lines = LINES) {
  const where = String(req.url || '').split('?')[0]; if (!where.startsWith('/pipe/')) return false;
  const host = String(req.headers.host || ''), name = host.replace(/:\d+$/, ''), near = /^(::1|127\.|::ffff:127\.)/.test(req.socket?.remoteAddress || '');   // regex-ok: a port, a loopback address
  if (!near || req.headers['x-forwarded-for'] || !['localhost', '127.0.0.1', '[::1]'].includes(name) || req.headers.origin !== `http://${host}`) socket.destroy(); else lines.upgrade(req, socket, where.slice('/pipe/'.length));
  return true;
}
relay.push.attach(server, { gate: GATE, trustProxy: TRUST_PROXY, other: (req, socket, ...more) => ownBoxLine(req, socket) || ownLine(req, socket, ...more) });

export { server };
if (process.platform === 'darwin') server.once('listening', () => { if (fs.existsSync(path.join(os.homedir(), '.hyphae', 'traffic', 'on'))) import('./hyphae/flows.mjs').then((m) => m.theWatch().resume()).catch((e) => console.error('flows: ' + e.message)); });   // only if the person had turned it on

if (process.argv[1] && process.argv[1].endsWith('serve.mjs')) helped('usage: node serve.mjs [port 8852]   (EODB_HOST=0.0.0.0 opens it to the network)');
if (process.argv[1] && process.argv[1].endsWith('serve.mjs') && !(await stay({ script: 'serve.mjs', root: path.join(dir, '..'), dir: process.env.FOLDBASE_CODE || '' }))) {
  if (HOLD && fs.existsSync(HOLD)) try { relay.hold(deserialize(fs.readFileSync(HOLD))); } catch (e) { console.error(`the relay's contents could not be taken over: ${e.message}`); } finally { fs.rmSync(HOLD, { force: true }); }
  const port = Number(process.argv[2] || 8852);
  const host = process.env.EODB_HOST || '127.0.0.1';   // this computer only, unless asked: EODB_HOST=0.0.0.0 opens it to the network
  if (!(Number.isInteger(port) && port >= 0 && port <= 65535)) failed('serve')({ code: 'ERR_SOCKET_BAD_PORT' });
  const early = failed('serve'); server.once('error', early);
  server.listen(port, host, () => {
    server.off('error', early);
    const at = `http://${host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host}:${server.address().port}`;
    console.log(`eodb (page + blind relay + opencode proxy) on http://${host}:${server.address().port} — tunnel this one port for HTTPS`);
    // the link carries the key, so it is shown only to a person at a terminal; a log file gets where the key is kept
    try {
      const key = theKey(), where = process.env.EODB_BRIDGE_TOKEN ? 'EODB_BRIDGE_TOKEN' : bridgeTokenFile();
      console.log(process.stdout.isTTY ? `mail and OpenCode ask for a key. Once in each browser that should use them, open (at the address you use for Foldbase):\n  ${at}/pair/bridge#${encodeURIComponent(key)}`
        : `mail and OpenCode ask for a key (${where}): once in each browser that should use them, open ${at}/pair/bridge and paste it`);
      // a browser given this device's own address and key: the link a page on another host opens (FOLDBASE_ALLOW_ORIGIN there names its origin)
      const pub = (process.env.EODB_PUBLIC_ORIGIN || '').replace(/\/+$/, '');
      if (process.stdout.isTTY && /^https:/i.test(pub)) console.log(`  a page on another host can reach this device with: #oc=${encodeURIComponent(pub + '/oc')}#${encodeURIComponent(key)}`);
      if (process.env.FOLDBASE_ALLOW_ORIGIN) console.log(`  pages on ${process.env.FOLDBASE_ALLOW_ORIGIN} may use /oc from another host`);
    } catch (e) { console.log(`mail and OpenCode are off: the key could not be made (${e.message})`); }
    // where OpenCode came from, said once at start; the bundled one is started now rather than at the first request
    opencode().then((oc) => console.log(`OpenCode: ${oc.source === 'found' ? 'the server already running on this computer' : oc.source === 'bundled' ? 'the copy bundled with this app' : 'EODB_OPENCODE_URL'}, at ${oc.url}`))
      .catch((e) => console.log(`OpenCode is off until one can be reached: ${e.message}`));
  });
}
