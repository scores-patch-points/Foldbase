// reach-box.mjs: the sandboxes of the two programs that touch the outside for reach.mjs. macOS only (its own `sandbox-exec`): everything is refused but what is named here.
//   the door (reach-door.mjs): reads the app's code and the program that runs it, and answers on one socket in a private folder. No network, no other file, no program.
//   the tunnel (the computer's ssh, or the pinned cloudflared): goes out to the ports it needs, asks for names, and passes what comes back to that same socket. No file of the person's, no other port of this computer or of the network it is on.
// THERE IS NO FALLBACK. On a computer with no such sandbox (`canSeal()` says why) this computer is not made a server at all: a door that cannot be shut in is not opened.
// The two meet at a socket file and not at a port: a port that is let go can be taken by another program while a tunnel still leads to it, and a file in a folder only this person can enter cannot.
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = fs.realpathSync(path.dirname(fileURLToPath(import.meta.url))), SANDBOX = '/usr/bin/sandbox-exec', START_MS = 20_000;
export const canSeal = () => (process.platform === 'darwin' && fs.existsSync(SANDBOX) ? '' : 'this kind of computer cannot shut the server in yet, so it is not opened');
const q = (s) => JSON.stringify(s), above = (p) => { const out = []; for (let d = path.dirname(p); d !== '/'; d = path.dirname(d)) out.push(d); return out; };
const BASE = '(version 1)\n(deny default)\n(import "system.sb")\n(deny mach-lookup)\n(deny file-write*)\n(allow file-write-data (literal "/dev/null"))\n';
/** what of the program that runs this must be readable: an app's own bundle, or Node's folder and where a package manager keeps its libraries */
function programs(exec) {
  const app = /^(.*?\.app)\//.exec(exec); if (app) return [app[1]];   // regex-ok: a path's shape
  const brew = ['/opt/homebrew', '/usr/local'].find((d) => exec.startsWith(`${d}/`)); return brew ? ['Cellar', 'opt', 'lib', 'etc/openssl@3'].map((d) => path.join(brew, d)) : [path.dirname(path.dirname(exec))];
}
export function doorProfile(exec, sock) {
  const reads = [...programs(exec), HERE];
  return `${BASE}(allow process-exec (literal ${q(exec)}))\n(allow file-read* (subpath "/usr/lib") (subpath "/System/Library") ${reads.map((r) => `(subpath ${q(r)})`).join(' ')})\n`
    + `(allow file-read-metadata ${[...new Set([...reads.flatMap(above), ...above(sock)])].map((d) => `(literal ${q(d)})`).join(' ')})\n(allow sysctl-read)\n(allow network-bind network-inbound (literal ${q(sock)}))\n(allow file-write-create file-write-unlink file-write-mode file-read* (literal ${q(sock)}))\n`;
}
export function tunnelProfile(sock, dir, cmd, { ports = [22], serves = false } = {}) {
  return `${BASE}(allow process-fork)\n(allow process-exec (literal "/bin/sh") (literal "/bin/bash") (literal "/bin/cat") (literal ${q(cmd)}))\n(allow file-read* (subpath "/usr/lib") (subpath "/System/Library") (literal "/bin/sh") (literal "/bin/bash") (literal "/bin/cat") (literal ${q(cmd)}) (literal "/private/var/select/sh") (literal "/private/etc/resolv.conf") (literal "/private/var/run/resolv.conf") (literal "/private/etc/hosts") (literal "/private/etc/services") (literal "/private/etc/protocols") (literal "/dev/null") (subpath ${q(dir)}))\n`
    + `(allow file-read-metadata)\n(allow sysctl-read)\n(allow signal (target same-sandbox))\n(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.SystemConfiguration.configd") (global-name "com.apple.dnssd.service") (global-name "com.apple.trustd.agent") (global-name "com.apple.trustd"))\n`
    + `(allow file-write* (subpath ${q(dir)}))\n(allow network-outbound (literal "/private/var/run/mDNSResponder") (literal ${q(sock)}) (remote ip "*:53") ${ports.map((n) => `(remote tcp "*:${n}")`).join(' ')})\n(deny network-outbound (remote tcp "localhost:*"))\n`
    + (serves ? '(allow network-bind network-inbound (local tcp "localhost:*"))\n' : '');   // a tunnel that will not start without a page of its own figures, for this computer only
}
/** the arguments that run a tunnel command inside its sandbox, so that it ends when `stdin` does: the app may be killed, and nothing may go on leading here */
export const sealTunnel = (cmd, args, sock, dir, needs) => ({ cmd: SANDBOX, args: ['-p', tunnelProfile(sock, fs.realpathSync(dir), fs.realpathSync(cmd), needs), '/bin/sh', '-c', 'exec 3<&0; "$@" </dev/null 3<&- & p=$!; (cat <&3 >/dev/null; kill $p) 2>/dev/null & wait $p', 'tunnel', fs.realpathSync(cmd), ...args] });

/** openDoor() -> { sock, allow(boxes), close() }. Throws, with nothing left open, unless the door has shown that it is shut in. `onHere(nonce)`: that nonce arrived. `onGone()`: it ended by itself. */
export async function openDoor({ exec = process.execPath, onHere = () => {}, onGone = () => {}, profile = doorProfile, startMs = START_MS } = {}) {
  const no = canSeal(); if (no) throw new Error(no);
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fb-'))), sock = path.join(dir, 's'), priv = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fbc-'))), canary = path.join(priv, 'c'), run = fs.realpathSync(exec);
  fs.writeFileSync(canary, 'x', { mode: 0o600 }); const trap = net.createServer((c) => c.destroy()); await new Promise((r) => trap.listen(0, '127.0.0.1', r));
  let c = null, up = false, over = false; const tidy = () => { trap.close(); fs.rmSync(priv, { recursive: true, force: true }); };
  const close = () => new Promise((r) => { over = true; tidy(); const end = () => { fs.rmSync(dir, { recursive: true, force: true }); r(); }; if (!c || c.exitCode !== null || c.signalCode !== null) return end(); c.once('exit', end); c.stdin.end(); setTimeout(() => c.kill('SIGKILL'), 1000).unref(); });
  try {
    c = spawn(SANDBOX, ['-p', profile(run, sock), run, '--max-old-space-size=256', path.join(HERE, 'reach-door.mjs'), sock, canary, String(trap.address().port)], { cwd: '/', stdio: ['pipe', 'pipe', 'ignore'], env: { ELECTRON_RUN_AS_NODE: '1' } }); c.stdin.on('error', () => {});
    await new Promise((ok, bad) => {
      const t = setTimeout(() => bad(new Error('the server did not start')), startMs); let had = '';
      c.once('error', bad); c.once('exit', () => { clearTimeout(t); if (!up) bad(new Error('the server could not be shut in, so it was not opened')); else if (!over) { over = true; tidy(); fs.rmSync(dir, { recursive: true, force: true }); onGone(); } });
      c.stdout.setEncoding('utf8').on('data', (b) => { const L = (had + b).split('\n'); had = L.pop().slice(-1000); for (const l of L) { let m; try { m = JSON.parse(l); } catch { continue; }
        if (m.up === true && m.proof && ['read', 'write', 'run', 'local', 'out', 'listen'].every((k) => m.proof[k] === true)) { up = true; clearTimeout(t); ok(); } else if (up && typeof m.here === 'string') onHere(m.here); } });
    });
  } catch (e) { await close(); throw e; }
  tidy(); return { sock, allow: (boxes) => { if (!over) c.stdin.write(`${JSON.stringify({ boxes })}\n`); }, close, pid: c.pid };
}
