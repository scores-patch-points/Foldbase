// The agent's hands, as a person at a keyboard has them: list, read, search, edit by exact text with undo,
// and run node in the sandbox. Everything works on a COPY of the repo inside a sandbox folder.
// An edit is one of
//   { file, find, add }          `find` must occur exactly once in the file; it is replaced by `add`.
//                                find === '' appends `add` to the file, creating the file if it is missing.
//   { file, start, end, text }   the text from `start` to `end` is replaced by `text`. Offsets are indexes
//                                into the file read as a UTF-8 string (what ts.mjs reports).
//   { edits: [edit, ...] }       a group: all applied in the order given, or none.
// Does NOT: touch the original repo, edit a test file (refused), write outside the copy, or run anything
// outside the sandbox. A timeout here is a safety stop, not a budget.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { sandbox, SANDBOX_PATH } from './deps.mjs';

const SKIP = new Set(['.git', 'node_modules']);
const WATCH = path.join(import.meta.dirname, 'vendor', 'writer', 'audrey', 'turn', 'watch.pl');
const BOX_NODE = path.join(import.meta.dirname, 'box-node.mjs');
// On Ctrl-C, TERM or HUP: end our test runs, remove our folders and stop, before anything can judge a run that
// was cut short. Ahead of any other handler (the writer's copy has one that only exits).
const running = new Set(), boxes = new Set();
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.prependListener(signal, () => {
    for (const child of running) child.kill('SIGTERM'); // the watcher then ends its whole group
    if (running.size) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    const busy = boxes.size > 0;
    for (const box of boxes) { try { reap(box, { deep: true }); sandbox.drop(box); } catch { /* as much as can be */ } }
    if (busy) fs.writeSync(1, `\nInterrupted (${signal}). Nothing was judged, and nothing was written to your repo.\n`);
    process.exit(code);
  });
}
const CODE = /\.[cm]?js$/;
/** Node's own default test file patterns, plus spec files: what is a test, by path alone. */
export const looksLikeTest = (rel) => /(^|\/)(test|tests|__tests__|spec)\//.test(rel)
  || /(^|\/)(test[-_.][^/]*|[^/]*[-_.](test|spec))\.[cm]?[jt]sx?$/.test(rel) || /(^|\/)test\.[cm]?[jt]sx?$/.test(rel);

function walk(root, dir = '', out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (SKIP.has(entry.name)) continue;
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(root, rel, out); else if (entry.isFile()) out.push(rel);
  }
  return out;
}

/**
 * The files of a repo folder as they are now: in a git work tree the tracked files and the new ones git does
 * not ignore (a test just written counts); otherwise every file but .git and node_modules. Files that
 * usually hold secrets (.env, private keys) are never listed.
 */
export function repoFiles(repo) {
  const from = path.resolve(repo);
  const got = spawnSync('git', ['-C', from, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const known = got.status === 0 ? [...new Set(got.stdout.split('\0').filter(Boolean))].sort() : [];
  return (known.length ? known : walk(from)).filter((rel) => {
    if (SECRET.test(rel) || rel.split('/').includes('node_modules')) return false;
    try { return fs.statSync(path.join(from, rel)).isFile(); } catch { return false; }
  });
}
const SECRET = /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|\.npmrc|\.netrc|id_[a-z0-9]+|[^/]*\.(pem|key|p12))$/;

/**
 * Copy a repo into a new sandbox folder. `commit` given: the tracked files at that commit (git archive,
 * which only reads). No commit: repoFiles as they are now. `modules`: also the folder's own node_modules,
 * as a clone that shares disk blocks where the disk can. Returns { box, root } (root = box/repo).
 */
export function copyRepo(repo, { commit = null, modules = false } = {}) {
  const from = path.resolve(repo), box = sandbox.folder(), root = path.join(box, 'repo');
  boxes.add(box);
  if (commit) {
    const tar = spawnSync('git', ['-C', from, 'archive', '--format=tar', commit], { maxBuffer: 1 << 28 });
    if (tar.status !== 0) { sandbox.drop(box); throw new Error(`git archive ${commit} failed: ${String(tar.stderr).slice(0, 200)}`); }
    const un = spawnSync('tar', ['-x', '-C', root], { input: tar.stdout });
    if (un.status !== 0) { sandbox.drop(box); throw new Error('tar -x failed'); }
  } else for (const rel of repoFiles(from)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.copyFileSync(path.join(from, rel), path.join(root, rel));
  }
  if (modules && fs.existsSync(path.join(from, 'node_modules'))) spawnSync('cp', ['-Rc', path.join(from, 'node_modules'), path.join(root, 'node_modules')]);
  return { box, root };
}

/** Kill what a run left behind: processes whose command line or working folder is inside the box. Only ours. */
export function reap(box, { deep = false } = {}) {
  const pids = new Set();
  const found = spawnSync('pgrep', ['-f', box.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')], { encoding: 'utf8' });
  for (const p of (found.stdout ?? '').split('\n')) if (/^\d+$/.test(p)) pids.add(Number(p));
  if (deep) { // a process that gave no path on its command line still has its working folder in the box
    const open = spawnSync('lsof', ['-a', '-d', 'cwd', '-u', String(process.getuid()), '-Fpn'], { encoding: 'utf8', maxBuffer: 1 << 26 });
    let pid = 0;
    for (const line of (open.stdout ?? '').split('\n')) {
      if (line[0] === 'p') pid = Number(line.slice(1));
      else if (line[0] === 'n' && (line.slice(1) === box || line.slice(1).startsWith(box + '/'))) pids.add(pid);
    }
  }
  pids.delete(process.pid); pids.delete(0);
  for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
  return [...pids];
}

/** The tools over one copy. `tests` are repo-relative test files; they and anything that looks like a test are read-only. */
export function makeTools({ box, root, tests = [] }) {
  const testSet = new Set(tests);
  const undoStack = [];
  const abs = (file) => {
    if (typeof file !== 'string' || !file || path.isAbsolute(file)) throw new Error(`not a repo-relative path: ${file}`);
    const full = path.resolve(root, file);
    if (full !== root && !full.startsWith(root + path.sep)) throw new Error(`outside the repo: ${file}`);
    return full;
  };
  const rel = (file) => path.relative(root, abs(file)).split(path.sep).join('/');
  const isTest = (file) => { const r = rel(file); return testSet.has(r) || looksLikeTest(r); };
  const list = () => walk(root);
  const read = (file) => { try { return fs.readFileSync(abs(file), 'utf8'); } catch { return null; } };
  /** Lines that hold a string (exact) or match a RegExp, in code files or the files given. */
  const search = (pattern, { files = null, max = 200 } = {}) => {
    const out = [], hit = typeof pattern === 'string' ? (l) => l.includes(pattern) : (l) => { pattern.lastIndex = 0; return pattern.test(l); };
    for (const file of files ?? list().filter((f) => CODE.test(f))) {
      const text = read(file); if (text == null) continue;
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) if (hit(lines[i])) { out.push({ file, line: i + 1, text: lines[i] }); if (out.length >= max) return out; }
    }
    return out;
  };

  const applyOne = (e) => {
    if (!e || typeof e.file !== 'string') return 'no file';
    let full; try { full = abs(e.file); } catch (err) { return err.message; }
    if (isTest(e.file)) return 'refused: a test file';
    const exists = fs.existsSync(full);
    let before = null;
    if (exists) {
      const bytes = fs.readFileSync(full); before = bytes.toString('utf8');
      if (!Buffer.from(before, 'utf8').equals(bytes)) return 'refused: not UTF-8 text';
    }
    let after;
    if (typeof e.find === 'string' && typeof e.add === 'string') {
      if (e.find === '') after = (before ?? '') + e.add;
      else {
        if (before == null) return 'no such file';
        const at = before.indexOf(e.find);
        if (at < 0) return 'find: not in the file';
        if (before.indexOf(e.find, at + 1) >= 0) return 'find: more than one place';
        after = before.slice(0, at) + e.add + before.slice(at + e.find.length);
      }
    } else if (Number.isInteger(e.start) && Number.isInteger(e.end) && typeof e.text === 'string') {
      if (before == null) return 'no such file';
      if (e.start < 0 || e.end < e.start || e.end > before.length) return 'range: outside the file';
      after = before.slice(0, e.start) + e.text + before.slice(e.end);
    } else return 'not an edit: needs {file, find, add} or {file, start, end, text}';
    if (after === before) return 'changes nothing';
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, after);
    return { file: rel(e.file), before };
  };
  const restore = (changes) => {
    for (const c of [...changes].reverse()) { if (c.before == null) fs.rmSync(abs(c.file), { force: true }); else fs.writeFileSync(abs(c.file), c.before); }
  };
  /** Apply one candidate (an edit or a group). All or nothing. Returns { ok, reason?, files? }. */
  const edit = (candidate) => {
    const parts = Array.isArray(candidate?.edits) ? candidate.edits : [candidate];
    if (!parts.length) return { ok: false, reason: 'empty group' };
    const done = [];
    for (const part of parts) {
      const r = applyOne(part);
      if (typeof r === 'string') { restore(done); return { ok: false, reason: r }; }
      done.push(r);
    }
    undoStack.push(done);
    return { ok: true, files: [...new Set(done.map((d) => d.file))] };
  };
  /** Take back the last applied candidate. Returns false when there is nothing to take back. */
  const undo = () => { const last = undoStack.pop(); if (!last) return false; restore(last); return true; };

  /** Run node in the sandbox with these arguments, then make sure nothing is left running. */
  const run = (args, { timeout = 60_000 } = {}) => {
    const started = Date.now();
    const r = sandbox.node(box, args, { cwd: root, timeout });
    const timedOut = r.error?.code === 'ETIMEDOUT' || (r.signal === 'SIGKILL' && Date.now() - started >= timeout);
    const reaped = reap(box, { deep: timedOut || r.status === null });
    return { status: r.status, signal: r.signal ?? null, stdout: r.stdout ?? '', stderr: r.stderr ?? '', timedOut, reaped: reaped.length, ms: Date.now() - started };
  };

  /** The same, without blocking: signals are heard while it runs, and it dies if this process does. */
  const runAsync = (args, { timeout = 60_000 } = {}) => new Promise((done) => {
    listen();
    const started = Date.now();
    const child = spawn('/usr/bin/perl', [WATCH, String(Math.ceil(timeout / 1000) + 15), String(process.pid), process.execPath, BOX_NODE, SANDBOX_PATH, JSON.stringify({ box, args, cwd: root, timeout })],
      { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    const out = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.resume();
    child.on('close', (code) => {
      running.delete(child);
      let r; try { r = JSON.parse(Buffer.concat(out).toString('utf8')); } catch { r = { status: null, signal: null, stdout: '', stderr: '', error: 'ETIMEDOUT' }; } // no answer: not measured
      const timedOut = code === 124 || r.error === 'ETIMEDOUT' || (r.signal === 'SIGKILL' && Date.now() - started >= timeout);
      const reaped = reap(box, { deep: timedOut || r.status === null });
      done({ status: r.status, signal: r.signal, stdout: r.stdout, stderr: r.stderr, timedOut, reaped: reaped.length, ms: Date.now() - started });
    });
  });

  return { box, root, list, read, search, isTest, edit, undo, run, runAsync, depth: () => undoStack.length,
    /** What a proposer is given: looking only. */
    view: { root, list, read, search, isTest } };
}

export const dropBox = (box) => { reap(box, { deep: true }); sandbox.drop(box); boxes.delete(box); };
