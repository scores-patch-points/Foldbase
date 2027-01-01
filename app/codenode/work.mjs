// work.mjs: the project folders on this node, and what may be done in them. Every path is held inside its project.
// Versions are Proteus's shape: a record of path, number, size and hash; the bytes by hash, sealed at rest (the key is on
// this node too, so that protects a copied folder or backup, not this computer).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { seal, open } from '../keys/seg-figure/sealed.mjs';
import { boxed, canBox } from '../project-box.mjs';

export const LIMIT = 1_000_000;   // typed gap: bytes of one file versioned, shown or read
const OUT = 30_000;               // typed gap: characters of command output kept
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;   // regex-ok: a folder name
const sha = (b) => createHash('sha256').update(b).digest('hex');
const sealName = (what) => `codenode:${what}`;

/** what a child program is given: none of this server's keys */
export const childEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('ANTHROPIC_') && !k.startsWith('EODB_') && !k.startsWith('FOLDBASE_')));   // the GitHub login stays: gh needs it

export function run(cmd, args, cwd, { timeout = 120_000, env = childEnv() } = {}) {
  return new Promise((resolve) => execFile(cmd, args, { cwd, env: { ...env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0', GH_PAGER: 'cat', GIT_PAGER: 'cat' }, timeout, maxBuffer: 8 << 20 }, (e, so, se) => {
    const text = `${so || ''}${se || ''}`;
    resolve({ ok: !e, text: (text.length > OUT ? text.slice(0, OUT) + '\n[cut]' : text) || (e ? e.message : '') });
  }));
}

export function makeWork({ dir = process.env.EODB_CODE_DIR || path.join(os.homedir(), '.foldbase', 'code') } = {}) {
  const projects = path.join(dir, 'projects'), kept = path.join(dir, 'kept');
  for (const d of [projects, kept]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  const keyFile = path.join(dir, 'seal.key');
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: 'wx' });
  const key = new Uint8Array(fs.readFileSync(keyFile));
  const sealTo = async (name, bytes) => Buffer.from(await seal(bytes, key, sealName(name)));
  const openFrom = async (name, bytes) => { const b = await open(new Uint8Array(bytes), key, sealName(name)); if (!b) throw new Error('that record does not open'); return Buffer.from(b); };

  const rootOf = (project) => {
    if (!NAME.test(String(project))) throw new Error('not a project name');
    const root = path.join(projects, project);
    if (!fs.existsSync(root)) throw new Error('no such project');
    return fs.realpathSync(root);
  };
  /** the real path of a file inside the project; links that lead out are refused, and git's own folder is not a file of the project */
  const inside = (project, rel) => {
    const root = rootOf(project), full = path.resolve(root, String(rel));
    let at = full;
    while (!fs.existsSync(at) && !isLink(at)) at = path.dirname(at);
    let real; try { real = fs.realpathSync(at); } catch { throw new Error('a link that leads nowhere'); }
    const target = path.join(real, path.relative(at, full));
    const r = path.relative(root, target);
    if (!r || r.startsWith('..') || path.isAbsolute(r)) throw new Error('outside the project');
    if (r.split(path.sep).some((s) => s.toLowerCase() === '.git')) throw new Error('git\'s own folder is not edited');
    return target;
  };
  const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

  /** a program run for a project, kept to that project's files (project-box.mjs). Git runs here too: a project's own settings can name
   *  programs for it to start. Where there is no box a command is refused; git still runs, since no command could have changed them. */
  const box = (project, cmd, args) => boxed(cmd, args, { keep: [rootOf(project)], hide: [dir] });
  const runIn = async (project, cmd, args) => run(...box(project, cmd, args), rootOf(project));
  const git = (project, args) => (canBox() ? box(project, 'git', args) : ['git', args]);

  const list = () => fs.readdirSync(projects, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();

  /** a new empty project, or a clone of a GitHub repository named owner/name */
  async function create({ name = '', repo = '' }) {
    if (repo) {
      const [owner, short, ...more] = String(repo).split('/');
      if (more.length || !NAME.test(owner || '') || !NAME.test(short || '')) throw new Error('a repository is owner/name');
      name ||= short;
    }
    if (!NAME.test(name)) throw new Error('not a project name');
    const root = path.join(projects, name);
    if (fs.existsSync(root)) throw new Error('that project is already here');
    if (repo) { const r = await run('gh', ['repo', 'clone', repo, root], projects); if (!r.ok) throw new Error(r.text.trim()); }
    else { fs.mkdirSync(root); const r = await run('git', ['init', '-q'], root); if (!r.ok) throw new Error(r.text.trim()); }
    return name;
  }

  async function files(project) {
    const root = rootOf(project);
    const r = await new Promise((res) => execFile(...git(project, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']), { cwd: root, env: childEnv(), maxBuffer: 16 << 20 }, (e, so) => res(e ? '' : so)));
    return [...new Set(r.split('\0').filter(Boolean))].filter((f) => fs.existsSync(path.join(root, f))).sort();
  }
  const read = (project, rel) => {
    const f = inside(project, rel), st = fs.statSync(f);
    if (!st.isFile()) throw new Error('not a file');
    if (st.size > LIMIT) throw new Error('too large to open here');
    return fs.readFileSync(f);
  };
  const write = (project, rel, bytes) => { const f = inside(project, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes); };

  const ledgerFile = (project) => { rootOf(project); return path.join(kept, `${project}.versions`); };
  const versions = (project, rel) => {
    let text = ''; try { text = fs.readFileSync(ledgerFile(project), 'utf8'); } catch { return []; }
    const all = text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return rel === undefined ? all : all.filter((v) => v.path === rel);
  };
  const changed = async (project) => {
    const root = rootOf(project);
    const out = await new Promise((res) => execFile(...git(project, ['status', '--porcelain', '-z', '-uall', '--no-renames']), { cwd: root, env: childEnv(), maxBuffer: 16 << 20 }, (e, so) => res(e ? '' : so)));
    return out.split('\0').filter(Boolean).map((l) => l.slice(3));
  };
  /** record every changed file whose bytes are not its newest version. `also`: paths to record as they are now (before a first edit) */
  async function record(project, { also = [], by = '' } = {}) {
    const last = new Map(versions(project).map((v) => [v.path, v]));
    const made = [];
    for (const rel of new Set([...(await changed(project)), ...also])) {
      let bytes; try { bytes = read(project, rel); } catch { continue; }
      const h = sha(bytes), prev = last.get(rel);
      if (prev && prev.sha256 === h) continue;
      const blob = path.join(kept, h);
      if (!fs.existsSync(blob)) fs.writeFileSync(blob, await sealTo(h, bytes), { mode: 0o600 });
      const v = { kind: 'vfile', project, path: rel, n: (prev?.n || 0) + 1, size: bytes.length, sha256: h, by, at: new Date().toISOString() };
      fs.appendFileSync(ledgerFile(project), JSON.stringify(v) + '\n', { mode: 0o600 });
      made.push(v);
    }
    return made;
  }
  async function bytesOf(project, rel, n) {
    const v = versions(project, rel).find((x) => x.n === n);
    if (!v) throw new Error('no such version');
    const bytes = await openFrom(v.sha256, fs.readFileSync(path.join(kept, v.sha256)));
    if (sha(bytes) !== v.sha256) throw new Error('the kept bytes do not match their hash');
    return bytes;
  }
  /** put an earlier version back: what is there now is recorded first, and the return is a new version, so nothing is erased */
  async function restore(project, rel, n) {
    const bytes = await bytesOf(project, rel, n);
    await record(project, { also: [rel], by: 'before restore' });
    write(project, rel, bytes);
    return record(project, { also: [rel], by: `restore ${n}` });
  }

  /** a file's lines holding a fixed string, across the project */
  const search = async (project, pattern) => (await run(...git(project, ['grep', '-n', '-I', '--untracked', '-F', '-e', String(pattern)]), rootOf(project))).text.split('\n').slice(0, 80).map((l) => l.slice(0, 240)).join('\n') || 'no matches';
  /** the file as last committed, or null */
  const committed = (project, rel) => new Promise((res) => execFile(...git(project, ['show', `HEAD:${path.relative(rootOf(project), inside(project, rel))}`]), { cwd: rootOf(project), env: childEnv(), encoding: 'buffer', maxBuffer: 8 << 20 }, (e, so) => res(e ? null : so)));
  /** what a turn's change to a file started from: a kept version, else the commit, else nothing (a new file) */
  const before = async (project, rel, n) => (n ? bytesOf(project, rel, n) : committed(project, rel));
  async function undo(project, changes) {
    for (const c of changes) {
      await record(project, { also: [c.path], by: 'before undo' });
      const was = await before(project, c.path, c.from);
      if (was === null) fs.rmSync(inside(project, c.path), { force: true });   // its versions are kept
      else write(project, c.path, was);
      await record(project, { also: [c.path], by: 'undo' });
    }
  }

  // a project's logs: plan notes Claude leaves, and predictions (predict.mjs). Appended, sealed, never rewritten.
  const logFile = (project, kind) => { rootOf(project); return path.join(kept, `${project}.${kind}s`); };
  async function entries(project, kind) {
    let lines = []; try { lines = fs.readFileSync(logFile(project, kind), 'utf8').split('\n').filter(Boolean); } catch { return []; }
    return Promise.all(lines.map(async (l) => { const e = JSON.parse(l); return { n: e.n, at: e.at, text: (await openFrom(`${kind}:${project}:${e.n}`, Buffer.from(e.sealed, 'base64'))).toString('utf8') }; }));
  }
  async function enter(project, kind, text) {
    const n = (await entries(project, kind)).length + 1;
    fs.appendFileSync(logFile(project, kind), JSON.stringify({ kind, project, n, at: new Date().toISOString(), sealed: (await sealTo(`${kind}:${project}:${n}`, Buffer.from(String(text)))).toString('base64') }) + '\n', { mode: 0o600 });
    return n;
  }
  const notes = (project) => entries(project, 'note');   // the latest note is the one that holds
  const note = (project, text) => enter(project, 'note', text);

  return { note, notes, entries, enter, search, before, undo, dir, kept, list, create, rootOf, inside, files, read, write, versions, record, bytesOf, restore, sealTo, openFrom, runIn, git };
}
