#!/usr/bin/env node
// git-drive.mjs: a sealed drive made from the history of a git repository. Each branch is a line of time, each merge is lines brought together, each file is the real one, at the time git says.
//   node tools/git-drive.mjs <repository> <new folder> --from <commit> [--main ref] [--open ref]...      asks for a passphrase
// The main line is main's own commits from `from` on (`git log --first-parent`). A branch is taken when it split off after that, holds more than one commit and had nothing merged into it on the way, or from where main was last merged into it: the lines here join only as they are at that moment, and an older state of main merged in would be told wrongly. What is left out is counted, never drawn otherwise. A merge puts on the main line what git has there, with what was settled by hand.
// Not taken: the words of commits and who wrote them; files git points to elsewhere (submodules).
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { cutAt, MAX } from '../app/hyphae/pieces.mjs';
import { backup, withStore } from './seal-drive.mjs';

/** the bytes of git's objects, by name, one after the other */
function blobs(repo) {
  const p = spawn('git', ['-C', repo, 'cat-file', '--batch'], { stdio: ['pipe', 'pipe', 'inherit'] }); let have = Buffer.alloc(0), wake = null, ended = false;
  p.stdout.on('data', (d) => { have = have.length ? Buffer.concat([have, d]) : d; wake?.(); }); p.on('close', () => { ended = true; wake?.(); });
  const until = async (ok) => { while (!ok()) { if (ended) throw new Error('git stopped'); await new Promise((r) => { wake = r; }); wake = null; } };
  return { async get(oid) { p.stdin.write(`${oid}\n`); let nl; await until(() => (nl = have.indexOf(10)) >= 0); const size = Number(have.subarray(0, nl).toString().split(' ')[2]); if (!Number.isInteger(size)) throw new Error(`git has no ${oid}`); await until(() => have.length >= nl + size + 2); const b = Buffer.from(have.subarray(nl + 1, nl + 1 + size)); have = have.subarray(nl + size + 2); return b; }, close: () => p.stdin.end() };
}

/** what git holds, as lines: { start, commits: [{ id, line, when, base?, merges? }] in the order they are told, lines, left } */
export function readLines(repo, { from, main = 'HEAD', open = [] }) {
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 1 << 28 }).trim(), rows = (s) => s.split('\n').filter(Boolean), start = git('rev-parse', `${from}^{commit}`);
  const trunk = [start, ...rows(git('rev-list', '--first-parent', '--reverse', `${start}..${main}`))], on = new Set(trunk), of = new Map(), lines = [], left = [];
  if (trunk.length > 1 && git('rev-parse', `${trunk[1]}^1`) !== start) throw new Error(`${from} is not on the main line of ${main}`);
  const look = (tip, name, into) => {
    let base; try { base = git('merge-base', into ? `${into}^1` : trunk.at(-1), tip); } catch { base = ''; } if (!on.has(base)) { left.push(`${name}: it split off before, or not from the main line`); return; }
    let l = rows(git('rev-list', '--first-parent', '--reverse', '--parents', `${base}..${tip}`)).map((x) => x.split(' ')); const k = l.findLastIndex((x) => x.length > 2), late = k >= 0 && l[k].length === 3 && l[k][2] === base; if (late) l = l.slice(k); if (into && l.length < 2) { left.push(`${name}: one commit`); return; }
    if (!l.length || l.some((x, i) => x.length > 2 && !(late && !i)) || l.some(([c]) => of.has(c))) { left.push(`${name}: something was merged into it on the way, or it is here already`); return; }
    const id = crypto.createHash('sha256').update(tip).digest('hex').slice(0, 12); for (const [c] of l) of.set(c, id); lines.push({ id, name, base, into, commits: l.map(([c]) => c) }); if (late) left.push(`${name}: what came before main was last merged into it is one change here`);
  };
  for (const c of trunk.slice(1)) { const [, a, b] = git('rev-list', '--parents', '-n1', c).split(' '); if (b && a) { const s = git('log', '-1', '--format=%s', c); look(b, (/^Merge (?:pull request \S+ from [^/\s]+\/|remote-tracking branch |branch )?'?([^\s':]+)/.exec(s)?.[1] || s).slice(0, 60), c); } }   // regex-ok: git's own merge line
  for (const r of open) look(git('rev-parse', `${r}^{commit}`), r.replace(/^origin\//, ''), null);   // regex-ok: a ref
  const when = (c) => Number(git('log', '-1', '--format=%ct', c)) * 1000, all = new Map(); trunk.forEach((id, i) => all.set(id, { id, line: '', when: when(id), after: i ? [trunk[i - 1]] : [], merges: null }));
  for (const l of lines) { l.commits.forEach((id, i) => all.set(id, { id, line: l.id, when: when(id), after: [i ? l.commits[i - 1] : l.base], merges: null })); if (l.into) { const m = all.get(l.into); m.merges = l.id; m.after.push(l.commits.at(-1)); } }
  const told = new Set(), commits = []; while (all.size) { const [next] = [...all.values()].filter((c) => c.after.every((a) => told.has(a))).sort((a, b) => a.when - b.when); all.delete(next.id); told.add(next.id); commits.push(next); }
  return { start, commits, lines, left };
}

/** the files of a commit: name -> { mode, oid } */
export const treeOf = (repo, c) => new Map(execFileSync('git', ['-C', repo, 'ls-tree', '-r', '-z', c], { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean).map((r) => { const t = r.indexOf('\t'), [mode, , oid] = r.slice(0, t).split(' '); return [r.slice(t + 1), { mode, oid }]; }).filter(([, f]) => f.mode !== '160000'));

export async function gitDrive(repo, out, passphrase, { from, main, open, ...opts } = {}) {
  if (fs.existsSync(out) && fs.readdirSync(out).length) throw new Error(`${out} is not empty`);
  const h = readLines(repo, { from, main, open }), none = fs.mkdtempSync(path.join(os.tmpdir(), 'git-drive-')), git = blobs(repo);
  try {
    await backup(none, out, passphrase, opts);
    await withStore(out, passphrase, opts, async (store) => {
      const known = new Map(), at = new Map(); let last = 0;   // oid -> what it is made of; line -> the files it holds
      const made = async ({ mode, oid }, mtime) => {
        if (!known.has(oid)) { const b = await git.get(oid), recipe = []; for (let i = 0; i < b.length;) { const p = b.subarray(i, i + MAX), n = cutAt(p); recipe.push(await store.keep(p.subarray(0, n))); i += n; } known.set(oid, { size: b.length, hash: crypto.createHash('sha256').update(b).digest('base64'), recipe, link: mode === '120000' ? b.toString() : undefined }); }
        const { link, ...k } = known.get(oid); return link !== undefined ? { size: 0, hash: '', recipe: [], note: { t: 'l', mtime, mode: 0o777, link } } : { ...k, note: { t: 'f', mtime, mode: mode === '100755' ? 0o755 : 0o644 } };
      };
      const dirs = (names) => { const d = new Set(); for (const n of names) for (let i = n.lastIndexOf('/'); i > 0; i = n.lastIndexOf('/', i - 1)) d.add(n.slice(0, i)); return d; };
      for (const c of h.commits) {
        last = Math.max(c.when, last + 1); store.say(['at', new Date(last).toISOString(), true]); const was = at.get(c.line) || new Map(), now = treeOf(repo, c.id), say = store.on(c.line).say, had = dirs(was.keys()), has = dirs(now.keys());
        for (const n of was.keys()) if (!now.has(n)) say(['gone', n]); for (const d of [...had].sort().reverse()) if (!has.has(d)) say(['gone', d]);
        for (const d of [...has].sort()) if (!had.has(d)) say(['made', d, { size: 0, hash: '', recipe: [], note: { t: 'd', mtime: last, mode: 0o755 } }]);
        for (const [n, f] of now) { const w = was.get(n); if (w?.oid !== f.oid || w.mode !== f.mode) say(['made', n, await made(f, last)]); }
        at.set(c.line, now); if (c.merges) store.say(['merged', c.merges, '']);
        for (const l of h.lines) if (l.base === c.id) { store.say(['line+', l.id, { name: l.name, from: '', at: null, in: '' }]); at.set(l.id, now); }
        await store.flush(); c.at = last;
      }
      store.say(['at', new Date().toISOString(), true]); const r = await store.check(true, () => {}); if (r.bad.length) throw new Error(`${r.bad.length} pieces did not come back as they were`); await store.flush();
    });
    return h;
  } finally { git.close(); fs.rmSync(none, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const { ask } = await import('./devices.mjs'), a = process.argv.slice(2), said = { open: [] }, rest = []; while (a.length) { const x = a.shift(); if (x === '--open') said.open.push(a.shift()); else if (x === '--from' || x === '--main') said[x.slice(2)] = a.shift(); else rest.push(x); }
  if (rest.length !== 2 || !said.from) { console.error('node git-drive.mjs <repository> <new folder> --from <commit> [--main ref] [--open ref]'); process.exit(2); }
  const pass = ask('A passphrase for the new drive'), h = await gitDrive(rest[0], rest[1], pass, said); console.log(`${h.commits.length} commits, ${h.lines.length} branches`); for (const l of h.left) console.log(`left out: ${l}`);
}
