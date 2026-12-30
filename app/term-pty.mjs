// term-pty.mjs: one shell on this computer, behind a pseudo-terminal, as a thing the terminal bridge can talk to.
// Node has no pty of its own; the stdlib-only Python helper beside this file (term-pty.py) makes one and shuttles bytes over
// newline-framed JSON. Where Python is not installed, the shell still starts with plain pipes (a fallback that runs simple
// commands, though full-screen programs may refuse it); on Linux `script` allocates a tty without Python when it is there.
//
//   await openPty({ shell, cwd, env, cols, rows, onData(text), onExit(code) }) -> { pid, mode, write(text), resize(cols,rows), kill(sig) }
//
// The shell's own process group is the unit that is stopped: ending this handle hangs the shell up with it.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const HELPER = path.join(here, 'term-pty.py');
export const PYTHON = (env = process.env) => env.EODB_TERM_PYTHON || 'python3';

/** a handle over the Python pty helper (JSON frames, base64 bytes) */
function viaHelper({ python, helper, shell, args, cwd, env, cols, rows, onData, onExit }) {
  const child = spawn(python, ['-u', helper, String(cols), String(rows), cwd, shell, ...(args || [])], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let dead = false, ended = false, started = false, stderr = '';
  const decoder = new StringDecoder('utf8');
  const finish = (code) => { if (ended) return; ended = true; dead = true; try { onExit && onExit(code); } catch { /* the caller's callback */ } };
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (text) => {
    buf += text;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (typeof m.d === 'string') {
        try { const s = decoder.write(Buffer.from(m.d, 'base64')); if (s && onData) onData(s); } catch { /* one bad frame does not end the shell */ }
      }
      if (typeof m.exit === 'number') { const tail = decoder.end(); if (tail && onData) onData(tail); finish(m.exit); }
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-400); });
  child.once('spawn', () => { started = true; });
  child.on('error', (e) => { if (started) finish(-1); });
  child.on('close', (code) => { if (started) finish(code == null ? 0 : code); });
  const handle = {
    mode: 'pty', pid: child.pid, child,
    write(data) {
      if (dead || !child.stdin.writable) return;
      const b = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
      try { child.stdin.write(JSON.stringify({ d: b.toString('base64') }) + '\n'); } catch { /* shell gone */ }
    },
    resize(c, r) {
      if (dead || !child.stdin.writable) return;
      try { child.stdin.write(JSON.stringify({ sz: [Number(c) || 80, Number(r) || 24] }) + '\n'); } catch { /* shell gone */ }
    },
    kill(sig = 'SIGTERM') {
      if (dead) return;
      try { child.stdin.write(JSON.stringify({ kill: true }) + '\n'); } catch { /* already gone */ }
      try { child.kill(sig); } catch { /* already gone */ }
      const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* already gone */ } }, 1000);
      if (t.unref) t.unref();
    },
  };
  return handle;
}

/** Linux's script(1) can allocate a pty with no Python; its flags differ from macOS's, and Node's pipes are sockets on macOS. */
function viaScript({ shell, cwd, env, cols, rows, onData, onExit }) {
  const child = spawn('script', ['-qfec', `${shell} -i`, '/dev/null'], { cwd, env: { ...env, TERM: env.TERM || 'xterm-256color', COLUMNS: String(cols || 80), LINES: String(rows || 24) }, stdio: ['pipe', 'pipe', 'pipe'] });
  let ended = false;
  const finish = (code) => { if (ended) return; ended = true; try { onExit && onExit(code); } catch { /* the caller's callback */ } };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => onData && onData(d));
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => onData && onData(d));
  child.on('error', () => finish(-1));
  child.on('close', (code) => finish(code == null ? 0 : code));
  return {
    mode: 'pty', pid: child.pid, child,
    write(data) { if (!ended && child.stdin.writable) { try { child.stdin.write(data); } catch { /* gone */ } } },
    resize() { /* script(1) has no resize channel without a tty on this side */ },
    kill(sig = 'SIGTERM') { try { child.kill(sig); } catch { /* gone */ } },
  };
}

/** no pty available: the shell still runs, with pipes (line-buffered, no full-screen programs) */
function viaPipes({ shell, cwd, env, onData, onExit }) {
  const child = spawn(shell, ['-i'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let ended = false;
  const finish = (code) => { if (ended) return; ended = true; try { onExit && onExit(code); } catch { /* the caller's callback */ } };
  child.stdout.setEncoding('utf8'); child.stdout.on('data', (d) => onData && onData(d));
  child.stderr.setEncoding('utf8'); child.stderr.on('data', (d) => onData && onData(d));
  child.on('error', () => finish(-1));
  child.on('close', (code) => finish(code == null ? 0 : code));
  return {
    mode: 'pipe', pid: child.pid, child,
    write(data) { if (!ended && child.stdin.writable) { try { child.stdin.write(data); } catch { /* gone */ } } },
    resize() { /* no terminal to resize */ },
    kill(sig = 'SIGTERM') { try { child.kill(sig); } catch { /* gone */ } },
  };
}

/** start a shell in a terminal. Tries the pty helper first; falls back rather than failing outright. */
export function openPty({ shell = process.env.SHELL || '/bin/sh', args = null, cwd = process.cwd(), env = process.env, cols = 80, rows = 24, onData, onExit, python, helper, force = null } = {}) {
  return new Promise((resolve) => {
    const done = (h) => { if (h && h.child) h.child.on('error', () => {}); resolve(h); };
    const fallback = (why) => {
      if (args) return done(null);   // a program with arguments of its own needs the real terminal: never a plain shell in its place
      if (process.platform !== 'darwin') {
        try { return done(viaScript({ shell, cwd, env, cols, rows, onData, onExit })); } catch { /* next */ }
      }
      try { return done(viaPipes({ shell, cwd, env, onData, onExit })); } catch { return done(null); }
    };
    if (force === 'pipes') return fallback('asked');
    if (force === 'script') return fallback('asked');
    const py = python || PYTHON(env), file = helper || HELPER;
    if (!fs.existsSync(file)) return fallback('no helper');
    const h = viaHelper({ python: py, helper: file, shell, args, cwd, env, cols, rows, onData, onExit });
    let settled = false;
    const settle = (ok) => { if (settled) return; settled = true; if (ok) done(h); else fallback('python missing'); };
    h.child.once('spawn', () => settle(true));
    h.child.once('error', () => settle(false));
    setTimeout(() => settle(true), 500).unref?.();
  });
}
