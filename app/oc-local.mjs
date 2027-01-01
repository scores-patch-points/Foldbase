// oc-local.mjs: the OpenCode server this app talks to, which is always one it starts itself.
//
// The page drives an OpenCode server over HTTP (opencode.mjs); serve.mjs proxies it at /oc/*, so a phone or another tab reaches it
// through the app's own origin and the app holds the password. A coding agent gets a project's files and nothing else of the
// person's, and only a program started inside the box can be held to that (project-box.mjs). So a server already running on this
// computer is not looked for, and none can be named: the OpenCode installed here (or bundled, or named by EODB_OPENCODE_BIN) is
// started in ~/.foldbase/opencode, on a port picked and with a password made here, and stopped with this server.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boxed, real } from './project-box.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const tidy = (u) => String(u || '').replace(/\/+$/, '');

/** does the server at this address answer with this password? A wrong password or a closed port is a no, not an error. */
export async function answers(server, { fetchImpl = fetch, timeoutMs = 1500 } = {}) {
  const headers = { 'ngrok-skip-browser-warning': '1' };
  if (server.password) headers.authorization = 'Basic ' + Buffer.from(`${server.user || 'opencode'}:${server.password}`).toString('base64');
  try {
    const r = await fetchImpl(tidy(server.url) + '/api/info', { headers, signal: AbortSignal.timeout(timeoutMs) });
    return r.ok;
  } catch { return false; }
}

/** the OpenCode program to start: the one named, the copy bundled beside this app, else the one installed on this computer. null when there is none. */
export function opencodeBinary({ env = process.env, home = os.homedir() } = {}) {
  if (env.EODB_OPENCODE_BIN) return env.EODB_OPENCODE_BIN;
  const name = process.platform === 'win32' ? 'opencode.exe' : 'opencode';
  const dirs = [path.join(here, 'vendor', 'opencode', 'bin'), ...String(env.PATH || '').split(path.delimiter), path.join(home, '.opencode', 'bin'), path.join(home, '.local', 'bin')];
  return dirs.filter(Boolean).map((d) => path.join(d, name)).find((f) => fs.existsSync(f)) || null;
}

/** a port nothing is listening on, asked of the system and then let go: the copy is told exactly where to answer */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

/** start it once, in its own folder and in the box, and wait for it to say where it is. */
export async function startOpencode({ env = process.env, home = os.homedir(), fetchImpl = fetch, spawnImpl = spawn, waitMs = 20000, stepMs = 250, port } = {}) {
  const named = opencodeBinary({ env: { ...process.env, ...env }, home });
  if (!named || !fs.existsSync(named)) throw new Error(`there is no OpenCode to start${named ? ` at ${named}` : ' on this computer'}: install it, or name one in EODB_OPENCODE_BIN`);
  const bin = real(named);   // the system judges real paths, and an installed one is often a link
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
  const oc = { url, user: 'opencode', password, source: 'own', child, stop };
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (await answers(oc, { fetchImpl })) return oc;
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  stop();
  throw new Error(`OpenCode did not come up in ${Math.round(waitMs / 1000)} s${last ? `: ${last}` : ''}`);
}
