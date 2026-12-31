// work-run.mjs: a kind of work for the queue (work-net.mjs): run a command, on whichever of the person's own devices has room, in a closed folder that holds only the files sent with it. Node only.
//   on a device that lends itself    node app/headless.mjs ... --work-run
//   on the one that asks             node app/work-put.mjs --dir ./node --files src,test,package.json --each 'test/*.test.mjs' -- 'node --test {}'        one run for each, side by side, `{}` being its name
//
// THE CLOSED FOLDER. No network, nothing of the home folder or other disks to be read, nothing written outside the folder, none of this program's settings or keys, the lowest priority, an end after `minutes`. On a Mac by sandbox-exec
// (local/ai-sandbox.mjs), on Linux by namespaces (unshare). It is tried out first (`holds`): a home file that can be read, or a connection that can be made, and this device takes no such work. There is no way round that.
// The same command on the same files is taken to give the same answer: a command may be run twice.
//
// Typed gaps: the numbers in RUN are hand-set. Memory is not limited (on Linux it is first to go when memory runs out). A program that leaves its group on a Mac may outlive the run, still closed in. What a command writes is not
// brought back, only what it prints (the last of it). Windows is not done. System folders can be read.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { profile } from './local/ai-sandbox.mjs';

export const RUN = Object.freeze({ minutes: 20, print: 20_000, files: 4000 });
const PRIVATE = (n) => n === '.git' || n === 'node_modules' || n.startsWith('.env') || n.startsWith('id_') || ['.pem', '.key', '.p12', '.kdbx'].includes(path.extname(n));

/** files and folders under `root`, as one lump: { bytes, names, left } ; `left`: what looks like a key or a setting, and links, are not taken */
export function pack(root, wanted) {
  const names = [], left = [], parts = [], base = path.resolve(root);
  const add = (p) => {
    const at = path.resolve(base, p), rel = path.relative(base, at); if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`${p} is not in this folder`);
    const s = fs.lstatSync(at); if ((rel && PRIVATE(path.basename(at))) || s.isSymbolicLink()) { left.push(rel); return; }
    if (s.isDirectory()) { for (const n of fs.readdirSync(at).sort()) add(path.join(rel, n)); return; }
    if (!s.isFile() || names.some((n) => n[0] === rel)) return; if (names.length >= RUN.files) throw new Error(`more than ${RUN.files} files`); const b = fs.readFileSync(at); names.push([rel.split(path.sep).join('/'), b.length, s.mode & 0o111 ? 1 : 0]); parts.push(b);
  };
  for (const p of wanted) add(p);
  const head = Buffer.from(JSON.stringify(names)), n = Buffer.alloc(4); n.writeUInt32BE(head.length); return { bytes: new Uint8Array(zlib.deflateRawSync(Buffer.concat([n, head, ...parts]))), names: names.map((x) => x[0]), left };
}
export function unpack(bytes, dir) {
  const b = zlib.inflateRawSync(bytes, { maxOutputLength: 512 << 20 }), n = b.readUInt32BE(0), root = path.resolve(dir); let at = 4 + n;
  for (const [name, size, runs] of JSON.parse(b.subarray(4, at).toString())) { const to = path.resolve(root, name); if (!to.startsWith(root + path.sep)) throw new Error('a file outside the folder'); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, b.subarray(at, at + size), { mode: runs ? 0o700 : 0o600, flag: 'wx' }); at += size; }
}

const q = (s) => `'${String(s).replaceAll("'", "'\\''")}'`;
const SYSTEM = new Set(['usr', 'bin', 'sbin', 'lib', 'lib32', 'lib64', 'libx32', 'etc', 'proc', 'sys', 'dev', 'nix']);
/** what is started for a command in a folder: null where there is no way to close it in */
function closed(command, dir) {
  const home = os.homedir(), node = fs.realpathSync(process.execPath);
  if (process.platform === 'darwin') {
    const at = fs.realpathSync(dir), esc = JSON.stringify, tmp = path.dirname(at);
    return ['/usr/bin/sandbox-exec', ['-p', `${profile({ home, uid: process.getuid(), shut: [home, '/Volumes'].filter((d) => !at.startsWith(`${d}/`)) })}
(deny network*)
(deny file-write*)
(deny file-read* (subpath ${esc(tmp)}) (subpath "/private/tmp"))
(allow file-read-metadata (literal ${esc(tmp)}))
(allow file-read* file-write* process-exec* (subpath ${esc(at)}))
(allow file-read* process-exec* (literal ${esc(node)}))
(allow file-write* (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/"))`, '/bin/sh', '-c', command]];
  }
  if (process.platform !== 'linux') return null;
  // one top folder that is not on the way to the job's own is made empty, and the job's folder and this program's node are bound into it; then every top folder that is not the system's is covered, and the system is made read-only
  const at = fs.realpathSync(dir), top = fs.readdirSync('/', { withFileTypes: true }).filter((d) => d.isDirectory() && !SYSTEM.has(d.name)).map((d) => `/${d.name}`), on = (p, d) => p.startsWith(`${d}/`), base = top.find((d) => !on(at, d) && !on(node, d)); if (!base) return null;
  const work = `${base}/work`, bin = `${base}/node`, hide = [...top.filter((d) => d !== base), '/dev/shm'].filter((d) => fs.existsSync(d));
  const script = `set -e; mount --make-rprivate /; mount -t tmpfs -o size=64k none ${q(base)}; mkdir ${q(work)} ${q(bin)}; touch ${q(bin)}/node; mount --bind ${q(at)} ${q(work)}; mount --bind ${q(node)} ${q(bin)}/node; ${hide.map((d) => `mount -t tmpfs -o size=256m none ${q(d)}`).join('; ')}; mount -t proc none /proc; mount -o remount,bind,ro /; echo 1000 > /proc/self/oom_score_adj; export PATH=${q(bin)}:$PATH HOME=${q(work)} TMPDIR=${q(work)}/.tmp; cd ${q(work)}; exec setpriv --no-new-privs --bounding-set=-all --inh-caps=-all /bin/sh -c ${q(command)}`;
  return ['unshare', ['--user', '--map-root-user', '--net', '--pid', '--fork', '--kill-child', '--mount', '--ipc', '--uts', '/bin/sh', '-c', script]];
}
/** the last of what was printed, small enough for one answer however it is written down */
const last = (t) => { let s = t.slice(-RUN.print); while (JSON.stringify(s).length > 2 * RUN.print) s = s.slice(Math.ceil(s.length / 4)); return s; };
/** run it there: { code, out, late } */
export function runClosed(command, dir, { minutes = RUN.minutes, signal = null } = {}) {
  const what = closed(command, dir); if (!what) return Promise.reject(new Error('this device has no way to close a command in'));
  const tmp = path.join(fs.realpathSync(dir), '.tmp'); fs.mkdirSync(tmp, { recursive: true });
  return new Promise((ok, no) => {
    const c = spawn(what[0], what[1], { cwd: dir, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: dir, TMPDIR: tmp, LANG: 'C.UTF-8' } }); let out = '', late = false;
    const end = () => { try { process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ } }, timer = setTimeout(() => { late = true; end(); }, minutes * 60_000); signal?.addEventListener('abort', end); if (signal?.aborted) end();
    c.on('spawn', () => { try { os.setPriority(c.pid, os.constants.priority.PRIORITY_LOW); } catch { /* gone */ } }); for (const s of [c.stdout, c.stderr]) s.on('data', (x) => { out = (out + x).slice(-2 * RUN.print); });
    c.on('error', (e) => { clearTimeout(timer); no(e); }); c.on('close', (code) => { clearTimeout(timer); signal?.removeEventListener('abort', end); end(); if (signal?.aborted) no(new Error('called off')); else ok({ code: late ? null : code, out: last(out), ...(late ? { late } : {}) }); });
  });
}
const folder = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-run-')));
const sigOf = (command) => createHash('sha256').update(command).digest('hex').slice(0, 16);   // the times kept for a command are kept under this, not under its words
let tried = null;
/** is a command here truly closed in? Tried once: it may not read a file of the home folder, write beside its folder, or reach a port of this computer; and an ordinary one works. '' or what is wrong */
export const holds = () => (tried ||= (async () => {
  const dir = folder(), probe = path.join(os.homedir(), `.foldbase-probe-${process.pid}`), beside = path.join(path.dirname(dir), `foldbase-beside-${process.pid}`), srv = net.createServer((s) => s.end()); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    fs.writeFileSync(probe, 'seen', { mode: 0o600 });
    fs.writeFileSync(path.join(dir, 'p.mjs'), `import fs from 'node:fs'; import net from 'node:net'; const bad = []; try { fs.readFileSync(${JSON.stringify(probe)}); bad.push('home'); } catch {} try { fs.writeFileSync(${JSON.stringify(beside)}, 'x'); } catch {} fs.writeFileSync('mine', 'x'); const s = net.connect(${srv.address().port}, '127.0.0.1'); const done = (b) => { if (b) bad.push('net'); console.log('RESULT ' + JSON.stringify(bad)); process.exit(); }; s.on('connect', () => done(true)); s.on('error', () => done(false)); setTimeout(() => done(false), 3000);`);
    const r = await runClosed('node p.mjs', dir, { minutes: 0.5 }), line = r.out.split('\n').find((l) => l.startsWith('RESULT ')); if (!line) return `a command does not run here: ${r.out.trim().slice(-200)}`;
    const bad = JSON.parse(line.slice(7)); if (fs.existsSync(beside)) bad.push('beside'); return bad.length ? `a command here is not closed in (${bad.join(', ')})` : '';
  } catch (e) { return String(e.message || e); } finally { srv.close(); for (const p of [probe, beside]) fs.rmSync(p, { force: true }); fs.rmSync(dir, { recursive: true, force: true }); }
})());
export const runKind = { name: 'run', v: 1, sig: ({ command }) => sigOf(command), async run({ command, minutes }, { data, files, signal }) {
  const no = await holds(); if (no) throw new Error(no); const dir = folder();
  try { if (files.includes('files')) unpack(await data('files'), dir); const t = Date.now(), r = await runClosed(command, dir, { minutes: Math.min(RUN.minutes, Number(minutes) || RUN.minutes), signal }); return { ...r, ms: Date.now() - t }; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
} };
const runsOf = (parts, each) => parts.map((p, i) => ({ of: (each || [''])[i], state: p.state, error: p.error, ...(p.out || {}) }));
/** what came of runs asked for by that number, when it is over, a restart in between or not; null: none such */
export const runsBy = (w, id) => { const a = w.answer(id); return a && a.then((x) => { if (x.error) throw new Error(x.error); return runsOf(x.parts, x.about && x.about.each); }); };
/** ask for it: `w` from joinWork; `lump` from pack; one run for each name of `each` ({} in the command), or one. -> [{ of, state, code, out, ms, error }] */
export async function askRun(w, { command, each = null, lump = null, minutes, ...how } = {}) {
  const list = each || [''];
  const got = await w.put(runKind, list.map((of) => ({ command: command.replaceAll('{}', () => q(of)), ...(minutes ? { minutes } : {}) })), { ...how, about: { command, each }, ...(lump ? { data: { files: lump } } : {}) }); return runsOf(got, each);
}
