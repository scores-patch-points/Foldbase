// term-bridge.mjs: a terminal on THIS computer, reachable from another device through serve.mjs, behind the same key as the mail
// and OpenCode bridges. It runs a real shell in a pseudo-terminal (term-pty.mjs) so full-screen programs work, and Streams bytes
// back over Server-Sent Events (downstream) with POSTs for typing, resizing and closing. Nothing is kept after a session ends.
//
// WHY A KEY AND A SWITCH. A shell can do anything this computer's user can, so it is off unless the person starting the server asks
// for it (EODB_TERMINAL=1) AND the request shows the server's bridge key (serve.mjs checks that before calling this). EODB_NO_BRIDGES=1
// shuts it with the rest. The key is stripped from the shell's environment: holding it is the right to open a terminal, not a secret
// handed to every command typed into one.
//
// THE OPENCODE LINK. Sessions start in ~/.foldbase/opencode by default (the same folder oc-local.mjs uses for the bundled server),
// and oc-local.mjs looks for a service.json there; so running `opencode` in this terminal lets the chat's Code mode find and use it.
// GET /term/status says which OpenCode server the host currently sees so the page can show it and point the chat at it.
//
// Routes (all under the bridge key; JSON in/out except the stream):
//   GET  /term/status          {enabled, cwd, shell, opencode:{url,source}|null}
//   POST /term/open            {cols?, rows?, cwd?} -> {id, cwd, shell, mode}
//   GET  /term/<id>/stream     text/event-stream: {"t":"out","d":"…"}, {"t":"exit","code":n}
//   POST /term/<id>/input      {data}            bytes to type (UTF-8 text)
//   POST /term/<id>/resize     {cols, rows}
//   POST /term/<id>/close      end the shell
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { openPty } from './term-pty.mjs';

export const TERM_ENV = 'EODB_TERMINAL';
export const isEnabled = (env = process.env) => env[TERM_ENV] === '1';

/** where a terminal starts: the folder the bundled OpenCode uses, so a server it writes service.json for is found by the chat. */
export const termWorkDir = (home = os.homedir()) => path.join(home, '.foldbase', 'opencode');

/** the environment a shell gets: this server's own, less the keys it holds for the bridges, and marked as a terminal. */
export function cleanEnv(base = process.env) {
  const env = { ...base };
  for (const k of ['EODB_BRIDGE_TOKEN', 'EODB_RELAY_KEY', 'EODB_OPENCODE_PASSWORD', 'EODB_MAIL_PASS', 'EODB_SPEECHIFY_KEY', 'EODB_GITHUB_CLIENT_SECRET', 'BRAVE_API_KEY', 'FOLDBASE_WEBHOOK_SECRET']) delete env[k];
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  env.FOLDBASE_TERMINAL = '1';
  return env;
}

const clamp = (n, lo, hi, d) => (Number.isFinite(Number(n)) ? Math.min(hi, Math.max(lo, Math.round(Number(n)))) : d);

/** read a small JSON body; null when it is not JSON or too big */
async function readJson(req, limit = 65536) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > limit) return null;
    chunks.push(c);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch { return null; }
}

const sse = (res, obj) => { try { res.write(`data: ${JSON.stringify(obj)}\n\n`); } catch { /* viewer gone */ } };

/** the terminal host: sessions, their bytes, and the HTTP routes over them. */
export function makeTerm({
  env = process.env,
  home = os.homedir(),
  workDir = termWorkDir(home),
  shell = env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh'),
  maxSessions = 8,
  ringBytes = 262144,
  idleMs = 2 * 60 * 60 * 1000,
  opencodeStatus = null,
} = {}) {
  const sessions = new Map();

  const remember = (s, text) => {
    if (s.bytes + Buffer.byteLength(text) > ringBytes) {
      while (s.chunks.length && s.bytes + Buffer.byteLength(text) > ringBytes) s.bytes -= Buffer.byteLength(s.chunks.shift().d);
      if (Buffer.byteLength(text) > ringBytes) text = text.slice(-ringBytes);
    }
    s.chunks.push({ d: text });
    s.bytes += Buffer.byteLength(text);
  };
  const sendOut = (s, text) => {
    if (!text) return;
    remember(s, text);
    for (const v of s.viewers) sse(v, { t: 'out', d: text });
  };
  const endSession = (s, code) => {
    if (s.closed) return;
    s.closed = true;
    s.exitCode = code;
    for (const v of s.viewers) { sse(v, { t: 'exit', code }); try { v.end(); } catch { /* gone */ } }
    s.viewers.clear();
    const t = setTimeout(() => sessions.delete(s.id), 60000);
    if (t.unref) t.unref();
  };

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const s of sessions.values()) {
      if (s.closed && now - s.lastAt > 60000) sessions.delete(s.id);
      else if (!s.closed && now - s.lastAt > idleMs) { try { s.pty.kill('SIGTERM'); } catch { /* gone */ } s.lastAt = now; }
    }
  }, 30000);
  if (sweep.unref) sweep.unref();

  async function open({ cols, rows, cwd } = {}) {
    if (sessions.size >= maxSessions) {
      const err = new Error(`this computer already has ${maxSessions} terminals open; close one first`);
      err.status = 429; throw err;
    }
    fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
    let at = workDir;
    if (typeof cwd === 'string' && cwd.trim()) {
      const abs = path.resolve(cwd.trim().startsWith('~') ? cwd.trim().replace(/^~(?=$|[\\/])/, home) : cwd.trim());
      let st = null; try { st = fs.statSync(abs); } catch { /* missing */ }
      if (!st || !st.isDirectory()) { const err = new Error('no such folder: ' + abs); err.status = 400; throw err; }
      at = abs;
    }
    const id = randomBytes(8).toString('hex');
    const s = { id, cwd: at, shell, createdAt: Date.now(), lastAt: Date.now(), chunks: [], bytes: 0, viewers: new Set(), closed: false, exitCode: null, pty: null };
    sessions.set(id, s);
    s.pty = await openPty({
      shell, cwd: at, env: cleanEnv({ ...env, HOME: env.HOME || home }), cols: clamp(cols, 20, 400, 80), rows: clamp(rows, 5, 200, 24),
      onData: (text) => sendOut(s, text),
      onExit: (code) => endSession(s, code),
    });
    if (!s.pty) { sessions.delete(id); const err = new Error('no shell could be started on this computer'); err.status = 500; throw err; }
    return { id, cwd: at, shell, mode: s.pty.mode, cols: clamp(cols, 20, 400, 80), rows: clamp(rows, 5, 200, 24) };
  }

  function stream(req, res, s) {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write(': terminal\n\n');
    sse(res, { t: 'hello', id: s.id, cwd: s.cwd, mode: s.pty.mode, closed: s.closed });
    for (const c of s.chunks) sse(res, { t: 'out', d: c.d });
    if (s.closed) { sse(res, { t: 'exit', code: s.exitCode }); try { res.end(); } catch { /* gone */ } return; }
    s.viewers.add(res);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* gone */ } }, 15000);
    if (ping.unref) ping.unref();
    const done = () => { clearInterval(ping); s.viewers.delete(res); };
    req.on('close', done); res.on('close', done);
  }

  async function route(req, res, u, say) {
    if (!isEnabled(env)) return say(res, 403, { error: `the terminal is off on this server: start it with ${TERM_ENV}=1 to allow it` });
    const parts = u.pathname.split('/').filter(Boolean);   // ['term', ...]
    const rest = parts.slice(1);
    if (!rest.length || (rest.length === 1 && rest[0] === 'status')) {
      if (req.method !== 'GET') return say(res, 405, { error: 'method' });
      let oc = null;
      if (typeof opencodeStatus === 'function') { try { oc = await opencodeStatus(); } catch { oc = null; } }
      return say(res, 200, { enabled: true, cwd: workDir, shell, sessions: sessions.size, opencode: oc ? { url: oc.url, source: oc.source || null } : null });
    }
    if (rest.length === 1 && rest[0] === 'open') {
      if (req.method !== 'POST') return say(res, 405, { error: 'method' });
      const b = (await readJson(req)) || {};
      try { return say(res, 200, await open({ cols: b.cols, rows: b.rows, cwd: b.cwd })); }
      catch (e) { return say(res, e.status || 500, { error: String((e && e.message) || e) }); }
    }
    const s = sessions.get(rest[0]);
    if (rest.length === 2 && rest[1] === 'stream' && req.method === 'GET') {
      if (!s) return say(res, 404, { error: 'no such terminal (it may have been closed)' });
      return stream(req, res, s);
    }
    if (rest.length === 2 && req.method === 'POST') {
      if (!s) return say(res, 404, { error: 'no such terminal (it may have been closed)' });
      if (rest[1] === 'input') {
        const b = (await readJson(req)) || {};
        if (typeof b.data !== 'string' || !b.data) return say(res, 400, { error: 'need data: a string to type' });
        if (Buffer.byteLength(b.data) > 65536) return say(res, 413, { error: 'too much at once' });
        s.lastAt = Date.now();
        if (!s.closed) s.pty.write(b.data);
        return say(res, 200, { ok: true });
      }
      if (rest[1] === 'resize') {
        const b = (await readJson(req)) || {};
        const cols = clamp(b.cols, 20, 400, 80), rows = clamp(b.rows, 5, 200, 24);
        if (!s.closed) s.pty.resize(cols, rows);
        return say(res, 200, { ok: true, cols, rows });
      }
      if (rest[1] === 'close') {
        s.lastAt = Date.now();
        if (!s.closed) s.pty.kill('SIGTERM');
        return say(res, 200, { ok: true });
      }
    }
    return say(res, 404, { error: 'not found' });
  }

  function closeAll() {
    clearInterval(sweep);
    for (const s of sessions.values()) { try { if (!s.closed) s.pty.kill('SIGTERM'); } catch { /* gone */ } }
  }

  return { route, open, sessions, closeAll, workDir, shell };
}

/** one terminal host for serve.mjs: made when first asked for, so a server that never sees a terminal starts none. */
export function makeTermRoutes(opts = {}) {
  const term = makeTerm(opts);
  return { term, route: (req, res, u, say) => term.route(req, res, u, say) };
}
