// oc-local.mjs: the OpenCode server this app talks to — found before it is made.
//
// The page drives an OpenCode server over HTTP (opencode.mjs); serve.mjs proxies it at /oc/*, so a phone or another tab
// reaches it through the app's own origin and the app holds the password. Until now that server had to be started by
// hand and its address passed in EODB_OPENCODE_URL, or the page sat at "opencode unreachable". This finds one instead:
//
//   1. EODB_OPENCODE_URL says where it is (with EODB_OPENCODE_PASSWORD and EODB_OPENCODE_USERNAME): used as given.
//   2. A server already running on this computer writes service.json beside wherever it was started, and each app
//      keeps one; the first of those that answers /api/info is used, and its password comes from that file, so
//      nothing has to be typed. The chat in the page and the coding agent are then the same server: one set of
//      sessions, one model, one workspace.
//   3. Otherwise the copy bundled beside this app (app/vendor/opencode/bin/opencode, or EODB_OPENCODE_BIN) is
//      started in ~/.foldbase/opencode on a port picked and a password made here, and stopped with this server.
//      It is told where to answer rather than trusted to write a service.json: that is asked of /api/info.
//
// A service.json is never trusted: a file that cannot be read, names no address, or whose server does not answer
// with that password is skipped, and the next is tried. When nothing answers and no copy is bundled, the error names
// both ways to give it one — it never starts something at an address nobody named.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { place } from './oc-find.mjs';
import { boxed } from './project-box.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const tidy = (u) => String(u || '').replace(/\/+$/, '');

/** the files a running server may have written. EODB_OPENCODE_SERVICE names one; the rest are where this computer's servers and apps keep theirs. */
export function serviceFiles({ env = process.env, cwd = process.cwd(), home = os.homedir() } = {}) {
  return [...new Set([
    env.EODB_OPENCODE_SERVICE,
    path.join(cwd, 'service.json'),
    path.join(home, '.foldbase', 'opencode', 'service.json'),   // where the Foldbase terminal starts, so `opencode` typed there is found
    path.join(home, '.local', 'state', 'opencode', 'service.json'),
    path.join(home, '.local', 'share', 'opencode', 'service.json'),
    path.join(home, 'Library', 'Application Support', 'ai.opencode.desktop', 'opencode', 'service.json'),
    path.join(home, 'Library', 'Application Support', 'ai.opencode.desktop.dev', 'opencode', 'service.json'),
  ].filter(Boolean))];
}

/** what a service.json says, or null when it says nothing usable. The password may be empty: a server on a private address may ask for none. */
export function readService(file) {
  let s;
  try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  if (!s || typeof s.url !== 'string' || !/^https?:\/\//.test(s.url)) return null;
  return { url: tidy(s.url), user: 'opencode', password: typeof s.password === 'string' ? s.password : '', version: s.version, id: s.id, where: file };
}

/** does the server at this address answer with this password? A wrong password or a closed port is a no, not an error. */
export async function answers(server, { fetchImpl = fetch, timeoutMs = 1500 } = {}) {
  const headers = { 'ngrok-skip-browser-warning': '1' };
  if (server.password) headers.authorization = 'Basic ' + Buffer.from(`${server.user || 'opencode'}:${server.password}`).toString('base64');
  try {
    const r = await fetchImpl(tidy(server.url) + '/api/info', { headers, signal: AbortSignal.timeout(timeoutMs) });
    return r.ok;
  } catch { return false; }
}

const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

/** the running server that answers, with its password from its own file. When several answer, the file written last wins: that is
 *  the server started most recently, and so the one a person is most likely looking at. */
export async function discover(opts = {}) {
  const answering = [];
  for (const file of serviceFiles(opts)) {
    const s = readService(file);
    if (s && await answers(s, opts)) answering.push(s);
  }
  if (!answering.length) return null;
  answering.sort((a, b) => mtime(b.where) - mtime(a.where));
  return { ...answering[0], source: 'found' };
}

/** where a copy of OpenCode bundled with this app would be. */
export const bundledBinary = ({ env = process.env } = {}) => env.EODB_OPENCODE_BIN || path.join(here, 'vendor', 'opencode', 'bin', 'opencode');

/** start the bundled copy once, in its own folder, and wait for it to say where it is. */
/** a port nothing is listening on, asked of the system and then let go: the copy is told exactly where to answer */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

export async function startBundled({ env = process.env, home = os.homedir(), fetchImpl = fetch, spawnImpl = spawn, waitMs = 20000, stepMs = 250, port } = {}) {
  const bin = bundledBinary({ env });
  if (!fs.existsSync(bin)) throw new Error(`no OpenCode server answers on this computer, and none is bundled at ${bin}: put a copy there or set EODB_OPENCODE_BIN, or start one and set EODB_OPENCODE_URL`);
  const work = path.join(home, '.foldbase', 'opencode');
  fs.mkdirSync(work, { recursive: true, mode: 0o700 });
  // told where to answer, rather than left to write a service.json somewhere of its own choosing: a copy started with --service
  // in a fresh folder can attach to something else, or write nothing at all. A port we chose and a password we made are read back
  // by asking /api/info, which is the only thing that proves a server is there.
  const at = port || await freePort();
  const password = randomBytes(24).toString('base64url');
  const url = `http://127.0.0.1:${at}`;
  // env is what this process has plus what was asked: a bundled copy still needs PATH and HOME to run at all
  // its own process group: the copy starts a server of its own, and stopping the one we launched has to stop that one too
  const own = process.platform !== 'win32';
  // it is a coding agent with its own model: it gets its own folder, and any named in EODB_OPENCODE_DIRS, never Foldbase's data
  const state = ['.config', '.local/share', '.local/state', '.cache'].map((d) => path.join(home, d, 'opencode'));
  for (const d of state) fs.mkdirSync(d, { recursive: true });   // it cannot make them itself: their parents are outside its box
  const more = String(env.EODB_OPENCODE_DIRS || '').split(path.delimiter).filter(Boolean);
  const child = spawnImpl(...boxed(bin, ['serve', '--hostname', '127.0.0.1', '--port', String(at)], { keep: [work, ...state, ...more], see: [path.dirname(bin)], home, env: { ...process.env, ...env } }), { cwd: work, env: { ...process.env, ...env, OPENCODE_SERVER_PASSWORD: password }, stdio: ['ignore', 'pipe', 'pipe'], detached: own });
  let last = '';   // the last thing it said, for the error if it never comes up
  const note = (b) => { last = String(b).trim().split('\n').pop() || last; };
  child.stdout?.on('data', note); child.stderr?.on('data', note);
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try { if (own && child.pid) process.kill(-child.pid, 'SIGTERM'); else child.kill('SIGTERM'); } catch { /* already gone */ }
  };
  const oc = { url, user: 'opencode', password, source: 'bundled', child, stop };
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (await answers(oc, { fetchImpl })) return oc;
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  stop();
  throw new Error(`the bundled OpenCode server did not come up in ${Math.round(waitMs / 1000)} s${last ? `: ${last}` : ''}`);
}

/** an address reached from another machine carries the prompts, the files read and the answers: it is used only encrypted. */
export function requireSealed(url, what) {
  const p = place(url);
  if (!p.encrypted) throw new Error(`${what} names ${url}, which is not encrypted: what is said to it would be readable on the way. Use https, an .onion address, or a server on this computer`);
}

/** the server this app will use: a device in the pocket first (EODB_OPENCODE_POCKET), then the one named, then the one already
 *  running here, else the one bundled. A pocket device is reached end to end, so it is preferred: the prompts never touch this
 *  computer, and nothing here is kept. */
export async function resolveOc(opts = {}) {
  const env = opts.env || process.env;
  for (const [url, source] of [[env.EODB_OPENCODE_POCKET, 'EODB_OPENCODE_POCKET'], [env.EODB_OPENCODE_URL, 'EODB_OPENCODE_URL']]) {
    if (!url) continue;
    requireSealed(url, source);
    return { url: tidy(url), user: env.EODB_OPENCODE_USERNAME || 'opencode', password: env.EODB_OPENCODE_PASSWORD || '', source };
  }
  const found = await discover(opts);
  if (found) { requireSealed(found.url, 'the server running on this computer'); return found; }
  return startBundled(opts);
}
