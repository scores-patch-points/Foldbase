#!/usr/bin/env node
// eo-git.mjs: ordinary Git that also records which of the nine EO operators a commit did, and uses that when branches are merged.
//   node tools/eo-git.mjs commit -m "message" --eo CON old.js new.js [--eo ...]     commits what is staged, with one `EO:` line per record
//   node tools/eo-git.mjs merge <branch> [--dry]     merges, carrying each side's records onto the other side; commits only when nothing is in question
//   node tools/eo-git.mjs check [rev]                what must hold (DEF) and what was judged (EVA), asked of a tree
//   node tools/eo-git.mjs log [range]                what was recorded; a commit without records shows guesses, marked as guesses
// The record is a commit trailer `EO: ["OP", ...]` (a git note under refs/notes/eo with such a line is also read; notes do not travel with a clone). Plain Git ignores it.
//   NUL path why           removed on purpose: a merge that would bring it back, or that changes it on the other side, stops and says why
//   SIG path note          look here: said when the other side changed it
//   INS path               made new: said when the other side made the same thing under another name
//   SEG whole part...      one file split: the other side's changes to it go to the part that has the lines
//   CON old new            moved: the other side's changes follow
//   SYN whole part...      files combined: the other side's changes to the parts go into the whole
//   DEF name what ...      what must hold, for every later merge. what: same a b | exists p | gone p | json p
//   EVA name pass|fail p   a judgement of p as it then was (its blob is written beside it): out of date when p or the definition changes; an unchanged fail stops a merge
//   REC rename file a b    a rule changed: a JavaScript name is renamed, also in the other side's new code. REC def name what ... redefines a DEF
// Nothing recorded is ever run as a command. Typed gaps: REC rename reads .js .mjs .cjs only; SEG and SYN place a change only where its lines are found exactly once, else they stop.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const OPERATORS = ['NUL', 'SIG', 'INS', 'SEG', 'CON', 'SYN', 'DEF', 'EVA', 'REC'];
const who = { GIT_AUTHOR_NAME: 'eo-git', GIT_AUTHOR_EMAIL: 'eo-git@localhost', GIT_COMMITTER_NAME: 'eo-git', GIT_COMMITTER_EMAIL: 'eo-git@localhost' };
const gitAt = (dir) => (args, more = {}) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 29, stdio: ['pipe', 'pipe', 'pipe'], ...more });

const safe = (p) => typeof p === 'string' && p && !path.isAbsolute(p) && !p.split('/').some((s) => s === '' || s === '.' || s === '..' || s === '.git') && !p.includes('\n') && !p.includes('\t');
const WHAT = { same: 2, exists: 1, gone: 1, json: 1 };
/** why a record cannot be used, or null */
export function wrong(r) {
  if (!Array.isArray(r) || !r.length || r.some((x) => typeof x !== 'string')) return 'not a list of words';
  const [op, ...a] = r, paths = (l) => (l.every(safe) ? null : 'a path that cannot be used');
  if (!OPERATORS.includes(op)) return `no operator called ${op}`;
  if (op === 'NUL' || op === 'SIG') return a.length >= 2 ? paths([a[0]]) : 'needs a path and why';
  if (op === 'INS') return a.length === 1 ? paths(a) : 'needs a path';
  if (op === 'CON') return a.length === 2 ? paths(a) : 'needs the old and the new path';
  if (op === 'SEG' || op === 'SYN') return a.length >= 3 ? paths(a) : 'needs the whole and two parts or more';
  if (op === 'DEF') return a.length >= 2 && WHAT[a[1]] === a.length - 2 ? paths(a.slice(2)) : 'needs a name and: same a b | exists p | gone p | json p';
  if (op === 'EVA') return (a.length === 3 || a.length === 4) && ['pass', 'fail'].includes(a[1]) ? paths([a[2]]) : 'needs a name, pass or fail, and a path';
  if (a[0] === 'rename') return a.length === 4 ? paths([a[1]]) : 'needs a file, the old and the new name';
  return a[0] === 'def' ? wrong(['DEF', ...a.slice(1)]) : 'REC is rename or def';
}

/** the records of the commits in `range`, oldest first: [{ commit, record }]; lines that cannot be used are in `bad` */
export function records(git, range) {
  const out = [], bad = [], rows = git(['log', '--reverse', '--topo-order', '--notes=refs/notes/eo', '--format=%H%x00%(trailers:key=EO,valueonly,unfold)%x00%N%x00', range, '--']).split('\0');   // one git process, however long the history
  for (let i = 0; i + 2 < rows.length; i += 3) {
    const commit = rows[i].trim(), said = `${rows[i + 1]}\n${rows[i + 2].split('\n').filter((l) => l.startsWith('EO: ')).map((l) => l.slice(4)).join('\n')}`;
    for (const line of said.split('\n').map((l) => l.trim()).filter(Boolean)) {
      let record = null; try { record = JSON.parse(line); } catch { /* said below */ }
      const why = record === null ? 'not readable' : wrong(record); if (why) bad.push({ commit, line, why }); else out.push({ commit, record });
    }
  }
  return { out, bad };
}

/** a tree as name -> { mode, oid }, and back */
const readTree = (git, rev) => new Map(git(['ls-tree', '-r', '-z', '--full-tree', rev]).split('\0').filter(Boolean).map((row) => { const tab = row.indexOf('\t'), [mode, , oid] = row.slice(0, tab).split(' '); return [row.slice(tab + 1), { mode, oid }]; }));
const text = (git, oid) => git(['cat-file', 'blob', oid]);
const blob = (git, s) => git(['hash-object', '-w', '--stdin'], { input: s }).trim();
function writeTree(git, files) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eo-git-')), env = { ...process.env, GIT_INDEX_FILE: path.join(tmp, 'index') };
  try { git(['read-tree', '--empty'], { env }); if (files.size) git(['update-index', '--index-info'], { env, input: `${[...files].map(([f, { mode, oid }]) => `${mode} ${oid}\t${f}`).join('\n')}\n` }); return git(['write-tree'], { env }).trim(); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/** the changes from `before` to `after`, put into whichever of `into` (name -> text) has their lines: -> names of the changes that found no one place */
export function carry(git, before, after, into) {
  const diff = git(['diff', '--no-color', '--no-ext-diff', '-U3', blob(git, before), blob(git, after)]), hunks = []; let h = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('@@')) { hunks.push(h = []); continue; }
    if (h && (line.startsWith(' ') || line.startsWith('-') || line.startsWith('+'))) h.push(line);
  }
  const places = (s, find) => { const out = []; for (let i = s.indexOf(find); i >= 0; i = s.indexOf(find, i + 1)) if (i === 0 || s[i - 1] === '\n') out.push(i); return out; };
  const lost = [];
  for (const hunk of hunks) {
    const first = hunk.findIndex((l) => l[0] !== ' '), last = hunk.length - 1 - [...hunk].reverse().findIndex((l) => l[0] !== ' ');
    let done = false;
    for (let context = 3; context >= 0 && !done; context--) {
      const part = hunk.slice(Math.max(0, first - context), last + 1 + context), block = (skip) => part.filter((l) => l[0] !== skip).map((l) => `${l.slice(1)}\n`).join('');
      const old = block('+'); if (!old) continue;
      const found = [...into].flatMap(([name, s]) => places(s.endsWith('\n') ? s : `${s}\n`, old).map((i) => [name, i]));
      if (found.length !== 1) continue;
      const [name, i] = found[0], s = into.get(name).endsWith('\n') ? into.get(name) : `${into.get(name)}\n`;
      into.set(name, s.slice(0, i) + block('-') + s.slice(i + old.length)); done = true;
    }
    if (!done) lost.push(hunk.filter((l) => l[0] !== ' ').join(' ').slice(0, 80));
  }
  return lost;
}

/** one record of one side, carried onto the base and the other side (trees as maps). `at` reads the recording commit's files */
async function replay(git, { commit, record }, base, other, findings) {
  const [op, ...a] = record, at = readTree(git, commit);
  if (op === 'CON') { const [from, to] = a; for (const t of [base, other]) if (t.has(from) && !t.has(to)) { t.set(to, t.get(from)); t.delete(from); } return; }
  if (op === 'SEG' || op === 'SYN') {
    const [whole, ...parts] = a, sources = op === 'SEG' ? [whole] : parts, targets = op === 'SEG' ? parts : [whole];
    if (!sources.some((f) => base.has(f)) || !targets.every((f) => at.has(f))) return;
    const start = new Map(targets.map((f) => [f, text(git, at.get(f).oid)])), moved = new Map(start);
    for (const f of sources) if (base.has(f) && other.has(f) && base.get(f).oid !== other.get(f).oid) for (const l of carry(git, text(git, base.get(f).oid), text(git, other.get(f).oid), moved)) findings.push({ op, stop: true, say: `a change to ${f} on the other side has no one place in ${targets.join(', ')}: ${l}` });
    for (const f of sources) if (base.has(f) && !other.has(f)) findings.push({ op, stop: true, say: `${f} was removed on the other side and ${op === 'SEG' ? 'split' : 'combined'} on this one` });
    for (const f of sources) if (!targets.includes(f)) { base.delete(f); other.delete(f); }
    for (const f of targets) { const mode = at.get(f).mode; base.set(f, { mode, oid: blob(git, start.get(f)) }); if (moved.get(f) !== start.get(f) || !other.has(f)) other.set(f, { mode, oid: blob(git, moved.get(f)) }); }
    return;
  }
  if (op === 'REC' && a[0] === 'rename') {
    const [, file, from, to] = a, { applyRule, isJs } = await import('./eo-git/js.mjs');
    const sides = [base, other].map((t) => new Map([...t].filter(([f, v]) => isJs(f) && v.mode.startsWith('100') && !f.includes('/vendor/')).map(([f, v]) => [f, text(git, v.oid)])));
    const got = sides.map((files) => (files.has(file) ? applyRule(files, { file, from, to }) : { changed: new Map(), notes: [] }));
    const bad = got.flatMap((r) => r.notes).filter((n) => n.startsWith('did not apply') || n.startsWith('captured'));
    if (bad.length) { findings.push({ op, stop: true, say: `the rename of ${from} to ${to} in ${file} could not be carried over: ${bad[0]}` }); return; }
    [base, other].forEach((t, i) => { for (const [f, s] of got[i].changed) t.set(f, { mode: t.get(f).mode, oid: blob(git, s) }); });
  }
}

/** what holds and what was judged, asked of `tree` given every record that led to it, oldest first */
export function judge(git, tree, all) {
  const files = readTree(git, tree), findings = [], defs = new Map(), evas = new Map(), moves = [];
  for (const { commit, record } of all) {
    const [op, ...a] = record;
    if (op === 'DEF') defs.set(a[0], { what: a.slice(1), by: commit });
    if (op === 'REC' && a[0] === 'def') { defs.set(a[1], { what: a.slice(2), by: commit }); for (const e of evas.values()) if (e.name === a[1]) e.redefined = true; }
    if (op === 'EVA') evas.set(`${a[0]} ${a[2]}`, { name: a[0], verdict: a[1], path: a[2], oid: a[3] || readTree(git, commit).get(a[2])?.oid, redefined: false });
    if (op === 'CON') moves.push([a[0], a[1]]);
  }
  for (const [name, { what: [kind, p, q] }] of defs) {
    let held = true;
    if (kind === 'same') held = files.has(p) && files.has(q) && files.get(p).oid === files.get(q).oid;
    else if (kind === 'exists') held = files.has(p); else if (kind === 'gone') held = !files.has(p);
    else if (kind === 'json') { try { JSON.parse(text(git, files.get(p).oid)); } catch { held = false; } }
    if (!held) findings.push({ op: 'DEF', stop: true, say: `"${name}" no longer holds: ${[kind, p, q].filter(Boolean).join(' ')}` });
  }
  for (const e of evas.values()) {
    const now = moves.reduce((f, [from, to]) => (f === from && !files.has(from) ? to : f), e.path), oid = files.get(now)?.oid;
    if (e.redefined || oid !== e.oid) findings.push({ op: 'EVA', stop: false, say: `"${e.name}" (${e.verdict}) of ${e.path} is out of date: ${e.redefined ? 'what it judged against changed' : oid ? 'the file changed' : 'the file is gone'}` });
    else if (e.verdict === 'fail') findings.push({ op: 'EVA', stop: true, say: `"${e.name}" failed for ${now}, and it has not changed since` });
  }
  return findings;
}

/** what merging `theirs` into `ours` gives: { tree, conflicts: [path], findings: [{ op, stop, say }] }. Writes objects only; no ref and no file is touched */
export async function mergeTrees(dir, ours, theirs) {
  const git = gitAt(dir), rev = (r) => git(['rev-parse', '--verify', `${r}^{commit}`]).trim(), o = rev(ours), t = rev(theirs), bases = git(['merge-base', '--all', o, t]).split('\n').filter(Boolean);
  if (!bases.length) throw new Error('the two have no history in common');
  const b = bases[0], A = records(git, `${b}..${o}`), B = records(git, `${b}..${t}`), findings = [...A.bad, ...B.bad].map((x) => ({ op: '?', stop: false, say: `a record in ${x.commit.slice(0, 7)} was not used (${x.why}): ${x.line}` }));
  const base = readTree(git, b), left = readTree(git, o), right = readTree(git, t), was = readTree(git, b);
  // what each side means for the other, asked before anything is moved
  for (const [mine, theirsNow, other] of [[A, right, 'the other side'], [B, left, 'this side']]) for (const { record: [op, ...a] } of mine.out) {
    const changed = (p) => was.get(p)?.oid !== theirsNow.get(p)?.oid;
    if (op === 'NUL' && theirsNow.has(a[0]) && changed(a[0])) findings.push({ op, stop: true, say: `${a[0]} was removed on purpose (${a.slice(1).join(' ')}), and ${other} ${was.has(a[0]) ? 'changed it' : 'makes it again'}` });
    if (op === 'SIG' && changed(a[0])) findings.push({ op, stop: false, say: `${other} changed ${a[0]}, which was flagged: ${a.slice(1).join(' ')}` });
    if (op === 'INS') { const mineTree = mine === A ? readTree(git, o) : readTree(git, t), id = mineTree.get(a[0])?.oid; for (const [p, v] of theirsNow) if (id && v.oid === id && p !== a[0] && !was.has(p)) findings.push({ op, stop: false, say: `${a[0]} and ${p} are the same new thing, made twice` }); }
  }
  for (const r of A.out) await replay(git, r, base, right, findings);
  for (const r of B.out) await replay(git, r, base, left, findings);
  const commit = (tree, parents) => git(['commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-m', 'eo-git'], { env: { ...process.env, ...who } }).trim();
  // only a record that reshapes needs copies made ready; without one git merges the two commits themselves, exactly as it always would
  let x = o, y = t;
  if ([...A.out, ...B.out].some(({ record: [op, first] }) => op === 'CON' || op === 'SEG' || op === 'SYN' || (op === 'REC' && first === 'rename'))) { const root = commit(writeTree(git, base), []); x = commit(writeTree(git, left), [root]); y = commit(writeTree(git, right), [root]); }
  let tree, stages = [];   // stages: what git keeps for a file in conflict, as 'mode oid stage<TAB>path'
  try { tree = git(['merge-tree', '--write-tree', x, y]).split('\n')[0]; } catch (e) { if (e.status !== 1) throw e; const l = e.stdout.split('\n'), end = l.indexOf('', 1); tree = l[0]; stages = l.slice(1, end < 0 ? undefined : end).filter(Boolean); }
  const conflicts = [...new Set(stages.map((row) => row.slice(row.indexOf('\t') + 1)))];
  const before = records(git, b).out, order = [...before, ...A.out, ...B.out];
  findings.push(...judge(git, tree, order));
  return { tree, conflicts, stages, findings, ours: o, theirs: t };
}

/** merge `theirs` into the checked-out branch: a merge commit when nothing is in question, else nothing is changed */
export async function merge(dir, theirs, { dry = false } = {}) {
  const git = gitAt(dir);
  if (git(['status', '--porcelain', '--untracked-files=no']).trim()) throw new Error('commit or set aside what is changed first');
  const r = await mergeTrees(dir, 'HEAD', theirs), stopped = r.conflicts.length || r.findings.some((f) => f.stop);
  if (stopped || dry) return { ...r, merged: false };
  const commit = git(['commit-tree', r.tree, '-p', r.ours, '-p', r.theirs, '-m', `Merge ${theirs}`]).trim();
  git(['merge', '--ff-only', '-q', commit]);
  return { ...r, merged: commit };
}

/** commit what is staged, with these records. An EVA is given the blob it judged */
export function commit(dir, message, list) {
  const git = gitAt(dir), lines = list.map((r) => {
    const why = wrong(r); if (why) throw new Error(`${r.join(' ')}: ${why}`);
    if (r[0] === 'EVA' && r.length === 4) { const oid = git(['ls-files', '-s', '--', r[3]]).split(' ')[1]; if (!oid) throw new Error(`${r[3]} is not staged or kept: there is nothing to judge`); return [...r, oid]; }
    return r;
  });
  git(['commit', '--allow-empty', '-q', '-m', message, ...lines.flatMap((r) => ['--trailer', `EO: ${JSON.stringify(r)}`])]);
  return git(['rev-parse', 'HEAD']).trim();
}

/** the records of a range; a commit with none gets guesses from what it changed, each marked */
export function history(dir, range = 'HEAD', most = 50) {
  const git = gitAt(dir);
  return git(['rev-list', '--topo-order', `--max-count=${most}`, range, '--']).split('\n').filter(Boolean).map((c) => {
    const recorded = records(git, `${c}^!`).out.map((x) => x.record), subject = git(['log', '-1', '--format=%s', c]).trim();
    if (recorded.length) return { commit: c, subject, recorded, guessed: [] };
    const rows = git(['diff-tree', '--root', '-r', '-M', '--name-status', '--no-commit-id', '-z', c]).split('\0').filter(Boolean), guessed = [];
    for (let i = 0; i < rows.length;) { const s = rows[i++][0]; if (s === 'R' || s === 'C') { guessed.push(['CON', rows[i], rows[i + 1]]); i += 2; } else guessed.push([s === 'A' ? 'INS' : s === 'D' ? 'NUL' : 'DEF', rows[i++]]); }
    return { commit: c, subject, recorded: [], guessed };
  });
}

/** git's own merge asking us (git-merge-eo <base>... -- <head> <other>): the result goes into the index and the files; git makes the commit. -> 0 merged, 1 left for the person, 2 not ours to do */
export async function strategy(dir, args) {
  const split = args.indexOf('--'), heads = args.slice(split + 1), git = gitAt(dir);
  if (split < 0 || heads.length !== 2) { console.error('eo merges two branches at a time'); return 2; }
  const r = await mergeTrees(dir, heads[0], heads[1]);
  git(['read-tree', '-m', '-u', r.ours, r.tree]);
  if (r.stages.length) git(['update-index', '--index-info'], { input: `${[...r.conflicts.map((p) => `0 ${'0'.repeat(r.ours.length)}\t${p}`), ...r.stages].join('\n')}\n` });
  for (const c of r.conflicts) console.log(`eo: conflict  ${c}`); for (const f of r.findings) console.log(`eo: ${f.stop ? 'stops' : 'note '}  ${f.op}  ${f.say}`);
  return r.conflicts.length || r.findings.some((f) => f.stop) ? 1 : 0;
}

/** put `git eo` and the merge strategy where git finds them: a copy of this tool in `home`, two small launchers in `bin`. Nothing of git's settings is changed */
export function install({ home = path.join(os.homedir(), '.local', 'share', 'eo-git'), bin }) {
  if (!bin) throw new Error('say which folder on PATH: install <folder>');
  const here = path.dirname(fileURLToPath(import.meta.url));
  fs.mkdirSync(path.join(home, 'eo-git'), { recursive: true }); fs.mkdirSync(bin, { recursive: true });
  for (const f of ['eo-git.mjs', path.join('eo-git', 'js.mjs')]) fs.copyFileSync(path.join(here, f), path.join(home, f));
  const quoted = (s) => `'${s.split("'").join("'\\''")}'`;
  return [['git-eo', ''], ['git-merge-eo', ' --strategy']].map(([name, extra]) => { const at = path.join(bin, name); fs.writeFileSync(at, `#!/bin/sh\nexec node --expose-internals ${quoted(path.join(home, 'eo-git.mjs'))}${extra} "$@"\n`, { mode: 0o755 }); fs.chmodSync(at, 0o755); return at; });
}

async function main(argv) {
  const [cmd, ...rest] = argv, dir = process.cwd();
  const say = (r) => { for (const c of r.conflicts) console.log(`conflict  ${c}`); for (const f of r.findings) console.log(`${f.stop ? 'stops' : 'note '}  ${f.op}  ${f.say}`); };
  if (cmd === '--strategy') { process.exitCode = await strategy(dir, rest); return; }
  if (cmd === 'install') { for (const at of install({ bin: rest[0] && path.resolve(rest[0]) })) console.log(at); console.log('in a repository, to have plain `git merge` use it:  git config pull.twohead eo'); return; }
  if (cmd === 'commit') {
    let message = null; const list = [];
    for (let i = 0; i < rest.length; i++) { if (rest[i] === '-m') message = rest[++i]; else if (rest[i] === '--eo') { const r = []; while (i + 1 < rest.length && rest[i + 1] !== '--eo' && rest[i + 1] !== '-m') r.push(rest[++i]); list.push(r); } else throw new Error(`not understood: ${rest[i]}`); }
    if (!message) throw new Error('say the message: -m "..."');
    console.log(commit(dir, message, list).slice(0, 10));
  } else if (cmd === 'merge' && rest[0]) {
    const r = await merge(dir, rest[0], { dry: rest.includes('--dry') }); say(r);
    console.log(r.merged ? `merged: ${r.merged.slice(0, 10)}` : rest.includes('--dry') ? 'nothing changed (--dry)' : 'not merged: nothing was changed'); if (!r.merged && !rest.includes('--dry')) process.exitCode = 1;
  } else if (cmd === 'check') {
    const git = gitAt(dir), rev = rest[0] || 'HEAD', found = judge(git, rev, records(git, rev).out); say({ conflicts: [], findings: found }); if (found.some((f) => f.stop)) process.exitCode = 1; else console.log('nothing stops');
  } else if (cmd === 'log') {
    for (const h of history(dir, rest[0] || 'HEAD')) { console.log(`${h.commit.slice(0, 10)} ${h.subject}`); for (const r of h.recorded) console.log(`    ${r.join(' ')}`); for (const r of h.guessed) console.log(`    ${r.join(' ')}   (guess)`); }
  } else { console.log('git eo commit -m "message" --eo OP ... | merge <branch> [--dry] | check [rev] | log [range] | install <folder on PATH>\n  plain git: git merge -s eo <branch>, or once per repository: git config pull.twohead eo'); process.exitCode = 2; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  if (!process.execArgv.includes('--expose-internals')) process.exit(spawnSync(process.execPath, ['--expose-internals', fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: 'inherit' }).status ?? 1);   // the JavaScript parser that comes inside Node
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
