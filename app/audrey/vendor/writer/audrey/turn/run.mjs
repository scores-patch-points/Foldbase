// Copied 2026-12-25 from exam/lib/run.mjs. Added at the end: watched(), the same ending for a command of ours that is not
// in the sandbox (exam/check.mjs, which opens a sandbox itself).
// Runs a node script in the sandbox and leaves nothing behind.
// The sandbox rules are Audrey's (tekne modules/audrey/lib/sandbox.mjs, c30306e): no reading of the home folder,
// writes only in the run's own folder, no network. (Audrey's file means to allow only this machine's loopback, but its
// rule `(allow network* (local ip "localhost:*"))` also lets a connection out to the internet: tested 2026-12-25 by
// connecting to 1.1.1.1. So here the network is shut altogether.) What is new is the ending: that file
// started its child with spawnSync, whose time limit kills one process and not the ones it started. Here a small
// watcher (watch.pl) gives the script a process group of its own, and kills the whole group when the time is up, when
// the script ends, or when whoever started it is gone, even killed outright. If
// the watcher itself is killed, an alarm set before the script began still ends the script a little later.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WATCH = path.join(import.meta.dirname, 'watch.pl');
const profile = (root) => `(version 1)(allow default)
(deny network*)
(deny file-read* (subpath "${os.homedir()}"))
(deny file-write* (subpath "/"))(allow file-write* (subpath "${root}") (subpath "/dev"))`;

const live = new Set();
const end = (pid) => { try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ } }; // the watcher then ends the group
const killAll = () => live.forEach(end);
process.on('exit', killAll);
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { killAll(); process.exit(1); });

/** files: { 'a/b.mjs': text }. Runs `node ...args` in the folder that holds them.
 *  -> { status, out, err, timedOut }. seconds: wall clock, hard. */
export function run(files, args, { seconds = 60, memory = 1500, maxOut = 1 << 27 } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'exam-')));
  for (const [name, text] of Object.entries(files)) {
    const to = path.join(root, name);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, text);
  }
  return new Promise((done) => {
    const child = spawn('/usr/bin/perl', [WATCH, String(seconds), String(process.pid), '/usr/bin/sandbox-exec', '-p', profile(root), process.execPath, `--max-old-space-size=${memory}`, ...args],
    { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin', HOME: root, TMPDIR: root } });
    live.add(child.pid);
    let out = '', err = '', timedOut = false;
    child.stdout.setEncoding('utf8').on('data', (d) => { if (out.length < maxOut) out += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { if (err.length < 1 << 20) err += d; });
    const late = setTimeout(() => { timedOut = true; end(child.pid); }, (seconds + 5) * 1000); // the watcher acts first
    child.on('error', (e) => { err += e.message; });
    child.on('close', (status, signal) => {
      clearTimeout(late); live.delete(child.pid);
      fs.rmSync(root, { recursive: true, force: true });
      done({ status, signal, out, err, timedOut: timedOut || status === 124 });
    });
  });
}

/** Our own command under the same watcher, without the sandbox. -> { status, out, err, timedOut } */
export function watched(cmd, args, { seconds = 60, cwd } = {}) {
  return new Promise((done) => {
    const child = spawn('/usr/bin/perl', [WATCH, String(seconds), String(process.pid), cmd, ...args], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    live.add(child.pid);
    let out = '', err = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    child.on('error', (e) => { err += e.message; });
    child.on('close', (status, signal) => { live.delete(child.pid); done({ status, signal, out, err, timedOut: status === 124 }); });
  });
}
