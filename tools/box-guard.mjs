#!/usr/bin/env node
// box-guard.mjs: find, and stop, the processes that hog this machine with nobody left to answer for them.
//
//   node tools/box-guard.mjs                     list them; stop nothing
//   node tools/box-guard.mjs --kill              stop the ones that are certainly an abandoned experiment
//   node tools/box-guard.mjs --every 300 --kill  keep doing that, every 300 s, until stopped
//   node tools/box-guard.mjs --json              the same list, for a program
//   --quiet                                      say nothing when nothing is wrong (what the scheduled job uses, so its log does not grow)
//   node tools/box-guard.mjs --print-launchd     print (do not install) a launchd job that runs `--kill` every 5 minutes
//   other options: --min-seconds S (default 600), --min-cpu F (default 0.1), --only-pid N (look at that process alone; repeatable), --all (also list hogs that still have a parent)
//
// WHAT COUNTS. A process is a HOG when it has used more than --min-cpu (a tenth) of a core on average since it started (cpu time / elapsed time), and has been running for at least --min-seconds. A tenth, not a half:
// when the machine is overloaded, which is exactly when this matters, a busy loop gets only its share of the CPU (the eight loops of 10 Dec 2026 showed 30 to 40% each), so half a core would miss the very
// case this exists for. The first end-to-end run of the installed job did: it let a real abandoned loop run for 20 minutes on a loaded machine. What keeps a low bar safe is the next rule: only a throwaway shape is ever stopped. It is an ORPHAN when
// its parent is gone and init (pid 1) adopted it: whoever started it can no longer stop it. A hog that is an orphan and whose command is a throwaway load (a `node -e` busy loop, `yes`, `stress`, a
// `python -c` loop) is CERTAIN: `--kill` stops it. A hog that is an orphan and is anything else is a SUSPECT: it is listed and never stopped without `--only-pid N --kill-suspect`, because it may be a
// long job someone wants. A hog that still has a parent is left alone and shown only with --all.
//
// WHY THIS EXISTS. Eight `node -e "while(true){}"` loops started by an experiment ran for five hours (10 Dec 2026) because the experiment's cleanup (`kill $pids`, in zsh) did nothing and said it did:
// see tools/cpu-load.mjs, which runs a load experiment safely. This is the second layer: whatever strands a hog, it is found and, if it is certain, stopped.
//
// A tenth of a core, for ten minutes, from something whose parent is gone, is not an accident for a `node -e` busy loop; for anything else it is only listed.
// It only looks at the current user's processes, never stops itself or its parent, and tells the truth about what it stopped: it checks afterwards and says which are still alive.
// Typed gaps (ours, not measured): ten minutes, a tenth of a core, and the list of throwaway shapes below. Memory hogs are not looked for.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

/** the shapes of a throwaway load: what an experiment starts to make the machine busy, and nothing else */
const THROWAWAY = [
  /^(\S*\/)?node(\.exe)? (-e|--eval|-p|--print)\b.*\bwhile\b/,          // node -e "while (true) {}" and its bounded kin
  /^(\S*\/)?python3?(\.exe)? -c\b.*\bwhile\b/,                          // python -c "while True: pass"
  /^(\S*\/)?perl -e\b.*\bwhile\b/,
  /^(\S*\/)?yes( |$)/, /^(\S*\/)?stress(-ng)?( |$)/, /^(\S*\/)?cpuburn/, /^cat \/dev\/(zero|urandom)/,
];   // regex-ok: matching process command lines against known throwaway shapes

/** "[[dd-]hh:]mm:ss[.cc]" in seconds, the form ps prints for elapsed and cpu time; null when it is not that form */
export function seconds(text) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(String(text).trim());   // regex-ok: a time in ps's own format
  if (!m) return null;
  return (Number(m[1] || 0) * 86400) + (Number(m[2] || 0) * 3600) + (Number(m[3]) * 60) + Number(m[4]);
}

/** rows from `ps -axo pid=,ppid=,uid=,etime=,time=,command=` */
export function parse(text) {
  const rows = [];
  for (const line of String(text).split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(line);   // regex-ok: one line of ps output
    if (!m) continue;
    const elapsed = seconds(m[4]), cpu = seconds(m[5]);
    if (elapsed === null || cpu === null) continue;
    rows.push({ pid: Number(m[1]), ppid: Number(m[2]), uid: Number(m[3]), elapsed, cpu, command: m[6] });
  }
  return rows;
}

/**
 * sort the rows into what is certain, what is only suspected, and (with `all`) the hogs that still have a parent.
 * `me` is { uid, pids: [pids never to touch] }.
 */
export function classify(rows, { minSeconds = 600, minCpu = 0.1, me = { uid: -1, pids: [] }, only = null, all = false } = {}) {
  const out = [];
  for (const r of rows) {
    if (r.pid <= 1 || r.uid !== me.uid || me.pids.includes(r.pid)) continue;
    if (only && !only.includes(r.pid)) continue;
    if (r.elapsed < minSeconds || r.elapsed <= 0 || r.cpu / r.elapsed < minCpu) continue;
    const orphan = r.ppid === 1, throwaway = THROWAWAY.some((re) => re.test(r.command));
    const kind = orphan ? (throwaway ? 'certain' : 'suspect') : 'attached';
    if (kind === 'attached' && !all) continue;
    out.push({ ...r, avgCpu: r.cpu / r.elapsed, orphan, kind });
  }
  return out.sort((a, b) => b.avgCpu - a.avgCpu);
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const snapshot = () => parse(spawnSync('ps', ['-axo', 'pid=,ppid=,uid=,etime=,time=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout);

/** stop these processes: SIGTERM, a moment to end, then SIGKILL; and say honestly which are still alive */
export async function stop(list, { graceMs = 2000 } = {}) {
  for (const p of list) try { process.kill(p.pid, 'SIGTERM'); } catch (e) { /* gone already */ }
  const t = Date.now(); while (Date.now() - t < graceMs && list.some((p) => alive(p.pid))) await sleep(100);
  for (const p of list) if (alive(p.pid)) try { process.kill(p.pid, 'SIGKILL'); } catch (e) { /* gone */ }
  await sleep(200);
  return { stopped: list.filter((p) => !alive(p.pid)).map((p) => p.pid), stillAlive: list.filter((p) => alive(p.pid)).map((p) => p.pid) };
}

const age = (s) => (s >= 86400 ? `${Math.floor(s / 86400)}d${Math.floor((s % 86400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m${Math.floor(s % 60)}s`);
const line = (p) => `${String(p.pid).padStart(7)}  ${age(p.elapsed).padStart(7)}  ${(p.avgCpu * 100).toFixed(0).padStart(4)}%  ${p.kind.padEnd(8)}  ${p.command.slice(0, 80)}`;

/** the path to node a scheduled job should use: a stable link to the one running now (Homebrew's /opt/homebrew/bin/node) rather than its versioned home (…/Cellar/node/24.10.0/bin/node), which a later upgrade removes */
export function stableNode({ execPath = process.execPath, candidates = ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node'] } = {}) {
  const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return null; } };
  const me = real(execPath);
  return candidates.find((c) => me && real(c) === me) || execPath;
}

export function launchdJob({ node = stableNode(), script = fileURLToPath(import.meta.url), every = 300 } = {}) {
  const log = `${os.homedir()}/Library/Logs/box-guard.log`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.foldbase.box-guard</string>
  <key>ProgramArguments</key><array><string>${node}</string><string>${script}</string><string>--kill</string><string>--quiet</string></array>
  <key>StartInterval</key><integer>${every}</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${log}</string>
  <key>StandardErrorPath</key><string>${log}</string>
</dict></plist>
`;
}

async function main() {
  const a = process.argv.slice(2), has = (f) => a.includes(f), val = (f, d) => { const i = a.indexOf(f); if (i < 0) return d; const v = Number(a[i + 1]); if (!Number.isFinite(v) || v <= 0) { console.error(`box-guard: ${f} needs a positive number`); process.exit(2); } return v; };
  if (has('--print-launchd')) { process.stdout.write(launchdJob({ every: val('--every', 300) })); return; }
  const only = a.flatMap((x, i) => (x === '--only-pid' ? [Number(a[i + 1])] : []));
  if (only.some((n) => !Number.isInteger(n) || n <= 1)) { console.error('box-guard: --only-pid needs a process id'); process.exit(2); }
  const opts = { minSeconds: val('--min-seconds', 600), minCpu: val('--min-cpu', 0.1), me: { uid: process.getuid(), pids: [process.pid, process.ppid] }, only: only.length ? only : null, all: has('--all') };
  const every = has('--every') ? val('--every', 300) : 0;
  for (;;) {
    const found = classify(snapshot(), opts), certain = found.filter((p) => p.kind === 'certain');
    const victims = has('--kill-suspect') && only.length ? found.filter((p) => p.kind !== 'attached') : has('--kill') ? certain : [];
    if (has('--json')) console.log(JSON.stringify({ at: new Date().toISOString(), found, ...(victims.length ? await stop(victims) : {}) }));
    else {
      const stamp = every ? `${new Date().toISOString()} ` : '';
      if (!found.length) { if (!has('--quiet')) console.log(`${stamp}box-guard: nothing is hogging this machine`); }
      else { console.log(`${stamp}box-guard: ${found.length} hogging process${found.length === 1 ? '' : 'es'} (pid, age, average cpu, kind, command)`); for (const p of found) console.log(line(p)); }
      if (victims.length) { const r = await stop(victims); console.log(`${stamp}box-guard: stopped ${r.stopped.length} (${r.stopped.join(' ')})${r.stillAlive.length ? `; STILL ALIVE: ${r.stillAlive.join(' ')}` : ''}`); }
      else if (found.some((p) => p.kind === 'certain')) console.log(`${stamp}box-guard: run with --kill to stop the certain ones`);
    }
    if (!every) process.exit(found.some((p) => !victims.includes(p)) ? 1 : 0);
    await sleep(every * 1000);
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
