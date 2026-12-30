// running.mjs: what is running on this computer, what is NORMAL for it, and stopping what is not wanted. Node only: the desktop app and a headless node use it; a page asks them (running-ask.mjs).
//
// THE LOOP. DEF: what is normal for a program is read from a log this computer keeps of itself, never typed in. EVA: each look is held against that. REC: what the person says (keep it, stop it, quiet it) and what
// happened next (it came back) are entries of the same log, and change what is said of the program from then on.
//
// THE LOG (`running.jsonl`, this computer's own; never synced, never in a space) is only added to:
//   { t, seen: { program: [cpu, memory] }, odd?: { program: [cpu, memory] } }      one line an hour: the most of a core, and of memory, each program used in it; what was unusual in it is kept apart
//   { t, jobs: { job: [tries, failed] } }        jobs the system keeps starting again: how often so far, and whether the last try failed. Written when that changed by enough to matter (doubling)
//   { t, say: 'keep' | 'stop' | 'quiet' | 'wake', of }    what the person decided
//
// UNUSUAL means: more than this program has EVER used in the hours logged. If nothing changed, the next of n + 1 hours is the highest one time in n + 1, so nothing is called unusual before n + 1 reaches ODDS.
// AN ODD HOUR IS NOT LEARNED AS NORMAL WHILE IT LASTS, or a program stuck at full speed would be "normal" by tomorrow (Netdata documents this of itself). It is learned once the program has come back down by itself; never when
// the person had to stop it.
// FAILING means: the system has started it again more often without success than it ever needed before a success. It fires commons-immune.mjs's startle, which names the job and never a person, and what the person keeps
// is `self` there: it never fires again.
//
// WHAT IS NEVER DONE: the words after a program's name are never shown, logged or sent (they can hold passwords); only this user's own programs are listed; the system's own parts, this program and what started it are
// never stopped; nothing is ended by itself except what tools/box-guard.mjs already calls certain.
//
// WHAT IS DONE BY ITSELF, and only while there is more to do than processors: scripts that serve nobody go to the lowest priority, so what the person is using comes first; and one that is LEFT BEHIND is also paused, a second at the
// next look, then two, four, up to most of the time between looks (Somayaji and Forrest, "Automated Response Using System-Call Delays", 2000: a delay that doubles stops a runaway and a false alarm costs little). It always goes on again,
// even if this program ends meanwhile, and loses nothing. "It's fine" ends it for good.
//
// HOW OFTEN IT LOOKS is worked out here, not typed in: the time between looks at which what the looks cost equals what being late costs, sqrt(2 x cost of a look x usual time between looks that found something); the same sum by which
// a long computation decides how often to save itself (J. W. Young, "A first order approximation to the optimum checkpoint interval", 1974). Both are measured on this computer. Quiet makes it look less and less; trouble, sooner.
// It never takes more than OWN of one processor for looking.
//
// Typed gaps, hand-set: OWN, RECENT (how many finds are remembered), that a second late costs as much as a second of looking, MOST_PAUSED, ODDS, an hour as the unit, KEEP, how long a stopped program is given to end. Windows is not read. On a Mac only the jobs of the signed-in user are looked at. A program's name is what tells it from others.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFile } from 'node:child_process';
import { makeImmune, STARTLE } from './commons-immune.mjs';

export const HOUR = 3600_000, ODDS = 20, KEEP = 24 * 60, MOST_PAUSED = 0.9, OWN = 0.01, RECENT = 8;
/** ms until the next look. cost: ms one look takes; finds: when looks found something, oldest first; from: when looking began */
export function gapOf({ cost, finds, from, now }) {
  const seen = finds.slice(-RECENT), since = seen.length === RECENT ? seen[0] : from, usual = Math.max(cost, now - since) / (seen.length + 1);
  return Math.min(HOUR, Math.max(cost / OWN, Math.sqrt(2 * cost * usual)));
}
const SYSTEM = ['/System/', '/usr/libexec/', '/usr/sbin/', '/sbin/', '/Library/Apple/', '/lib/systemd/', '/usr/lib/systemd/'];
const RUNS_OTHERS = new Set(['node', 'python', 'python3', 'Python', 'ruby', 'perl', 'sh', 'bash', 'zsh', 'deno', 'bun', 'java']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- reading the list ----
/** "[[dd-]hh:]mm:ss[.cc]" in seconds, the form ps prints for elapsed and cpu time; null when it is not that form */
export function seconds(text) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(String(text).trim());   // regex-ok: a time in ps's own format
  return m ? (Number(m[1] || 0) * 86400) + (Number(m[2] || 0) * 3600) + (Number(m[3]) * 60) + Number(m[4]) : null;
}
/** a program's name without anything it was told: the app it is part of, or its file; for one that runs others (node, python) also the file it runs */
export function programOf(command) {
  const c = String(command), app = c.indexOf('.app/');
  if (app > 0 && c.startsWith('/')) return c.slice(c.lastIndexOf('/', app) + 1, app);
  const [first, ...rest] = c.split(' '), name = path.basename(first) || first, runs = RUNS_OTHERS.has(name) && rest.find((a) => !a.startsWith('-'));
  // only a file's own name, and only of what looks like a program: text handed over with -c or -e is not one
  const file = runs && !rest.slice(0, rest.indexOf(runs)).some((a) => ['-c', '-e', '-p', '--eval', '--print'].includes(a)) && ['.js', '.mjs', '.cjs', '.ts', '.py', '.rb', '.pl', '.sh', '.jar'].includes(path.extname(runs)) ? path.basename(runs) : '';
  return (file ? `${name} ${file}` : name).slice(0, 80);
}
/** rows from `ps -axo pid=,ppid=,uid=,etime=,time=,rss=,command=` */
export function rowsOf(text) {
  const rows = [];
  for (const line of String(text).split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+(.*)$/.exec(line); if (!m) continue;   // regex-ok: one line of ps output
    const elapsed = seconds(m[4]), cpu = seconds(m[5]); if (elapsed === null || cpu === null) continue;
    rows.push({ pid: +m[1], ppid: +m[2], uid: +m[3], elapsed, cpu, memory: +m[6] * 1024, program: programOf(m[7]), system: SYSTEM.some((d) => m[7].startsWith(d)) });
  }
  return rows;
}
function look() {
  const rows = rowsOf(spawnSync('ps', ['-axo', 'pid=,ppid=,uid=,etime=,time=,rss=,command='], { encoding: 'utf8', maxBuffer: 64 << 20 }).stdout || '');
  if (process.platform === 'linux') for (const r of rows) try { const s = fs.readFileSync(`/proc/${r.pid}/stat`, 'utf8'), f = s.slice(s.lastIndexOf(')') + 2).split(' '); r.cpu = (+f[11] + +f[12]) / 100; } catch { /* it ended */ }   // ps there counts whole seconds
  return { at: Date.now(), rows };
}
/** the programs that offer something to others here (they wait for connections): with no parent they are services, not left behind. null: it could not be told, and then nothing is said to be left */
async function offering() {
  if (process.platform === 'darwin') { const out = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fp']); return out ? new Set(out.split('\n').filter((l) => l[0] === 'p').map((l) => Number(l.slice(1)))) : null; }
  if (process.platform === 'linux') { const out = await run('ss', ['-Hltnp']); return out ? new Set(out.split('pid=').slice(1).map((x) => parseInt(x, 10))) : null; }
  return null;
}
/** how much of a core each used between two looks */
export function between(a, b) {
  const was = new Map(a.rows.map((r) => [r.pid, r])), s = Math.max(0.001, (b.at - a.at) / 1000);
  return b.rows.map((r) => { const w = was.get(r.pid); return { ...r, started: b.at - r.elapsed * 1000, now: w && w.program === r.program && r.cpu >= w.cpu ? (r.cpu - w.cpu) / s : r.elapsed ? r.cpu / r.elapsed : 0 }; });
}

/** the jobs the system starts again by itself: [{ job, pid, tries, failed }] */
const run = (cmd, args) => new Promise((ok) => execFile(cmd, args, { encoding: 'utf8', maxBuffer: 8 << 20, timeout: 20_000 }, (e, out) => ok(e && !out ? '' : String(out))));
const after = (text, word) => { const l = text.split('\n').find((x) => x.trim().startsWith(word)); return l ? l.trim().slice(word.length).trim() : ''; };
async function jobsHere() {
  if (process.platform === 'darwin') {
    const list = (await run('launchctl', ['list'])).split('\n').slice(1).map((l) => l.split('\t')).filter((f) => f.length === 3 && !f[2].startsWith('com.apple.') && !f[2].startsWith('application.')), out = [];
    for (const [pid, status, job] of list) { const said = await run('launchctl', ['print', `gui/${process.getuid()}/${job}`]); out.push({ job, pid: Number(pid) || 0, tries: Number(after(said, 'runs =')) || 0, failed: !Number(pid) && Number(status) !== 0 }); }
    return out;
  }
  if (process.platform === 'linux') return (await run('systemctl', ['--user', 'show', '*.service', '-p', 'Id,MainPID,NRestarts,Result'])).split('\n\n').filter(Boolean).map((b) => ({ job: after(b, 'Id='), pid: Number(after(b, 'MainPID=')) || 0, tries: Number(after(b, 'NRestarts=')) || 0, failed: !['success', ''].includes(after(b, 'Result=')) }));
  return [];
}

// ---- the log of what is normal ----
/** what the log says: program -> { n, cpu, memory } over the hours before `now`; job -> { needed }; and what the person said */
export function normalOf(entries) {
  const programs = new Map(), jobs = new Map(), said = new Map(), stopped = new Map(), back = new Set(), odd = new Map();
  const most = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  for (const e of entries) {
    for (const [p, x] of Object.entries(e.odd || {})) odd.set(p, most(odd.get(p) || [0, 0], x));
    if (e.seen) for (const [p, x] of Object.entries(e.seen)) {
      const w = programs.get(p) || { n: 0, cpu: 0, memory: 0 }, over = !(e.odd && Object.hasOwn(e.odd, p)) && odd.get(p); if (over) odd.delete(p);   // it came down by itself: such an hour is part of what it does
      const [cpu, memory] = most([w.cpu, w.memory], over ? most(x, over) : x); programs.set(p, { n: w.n + 1, cpu, memory });
      if (stopped.has(p) && e.t - stopped.get(p) > HOUR) back.add(p);   // the hour it was stopped in still holds it
    }
    if (e.jobs) for (const [j, [tries, failed]] of Object.entries(e.jobs)) { const w = jobs.get(j) || { from: 0, needed: 0, tries: 0 }; if (tries < w.tries) w.from = 0; if (!failed) { w.needed = Math.max(w.needed, tries - w.from); w.from = tries; } w.tries = tries; jobs.set(j, w); }
    if (e.say) { said.set(e.of, e.say); if (e.say === 'stop') { stopped.set(e.of, e.t); back.delete(e.of); odd.delete(e.of); } }
  }
  return { programs, jobs, said, back };
}
/** is this more than ever before, over enough hours to say so? */
export const unusual = (was, now, kind) => !!was && was.n + 1 >= ODDS && now > was[kind];

const RECEPTORS = [{ id: 'never-works', kind: 'job', all: [{ fact: 'failed', gte: 1 }, { fact: 'over', gte: STARTLE.ticks }] }];
/**
 * one look, judged. -> { programs: [{ program, now, memory, usual, why, parts: [{ pid, started }] }], jobs: [{ job, tries, why }] }
 * why: 'unusual' (more than ever), 'left' (what started it is gone and nothing keeps it), 'back' (stopped before, and here again), 'new' (too little known), 'fails', '' (normal), 'kept' (the person said so)
 */
export function judge(rows, jobs, normal, { uid, spare = [], offers = null }) {
  const held = new Map(jobs.filter((j) => j.pid).map((j) => [j.pid, j.job])), byPid = new Map(rows.map((r) => [r.pid, r])), groups = new Map();
  for (const r of rows) {
    if (r.uid !== uid || r.pid <= 1) continue;
    const up = byPid.get(r.ppid), program = RUNS_OTHERS.has(r.program) && up && up.pid > 1 ? `${r.program} (${up.program})`.slice(0, 80) : r.program;   // a bare `node` says nothing: what runs it tells one from another, so that a stop ends no stranger
    const g = groups.get(program) || { program, now: 0, memory: 0, left: false, by: null, fixed: false, job: '', scripts: [], parts: [] }; groups.set(program, g);
    g.now += r.now; g.memory += r.memory; g.fixed ||= r.system || spare.includes(r.pid); g.parts.push({ pid: r.pid, started: Math.round(r.started) });
    if (held.has(r.pid)) g.job = held.get(r.pid);
    const script = RUNS_OTHERS.has(r.program.split(' ')[0]) && !held.has(r.pid) && offers && !offers.has(r.pid);   // no job holds it, and it serves nobody. A shell somebody types in runs no file: it is not made to wait, or all that is started from it would
    if (script && (r.program.includes(' ') || r.ppid === 1)) g.scripts.push({ pid: r.pid, now: r.now, left: r.ppid === 1 }); if (script && r.ppid === 1) g.left = true;
    const p = up; if (p && p.program !== r.program) { const by = p.pid > 1 ? p.program : ''; g.by = g.by === null || g.by === by ? by : ''; }   // said only when every part of it agrees
  }
  const programs = [...groups.values()].map(({ left, ...g }) => {
    const was = normal.programs.get(g.program), kept = normal.said.get(g.program) === 'keep';
    const why = kept ? 'kept' : normal.back.has(g.program) ? 'back' : unusual(was, g.now, 'cpu') || unusual(was, g.memory, 'memory') ? 'unusual' : left ? 'left' : !was || was.n + 1 < ODDS ? 'new' : '';
    return { ...g, by: g.by || '', now: Math.round(g.now * 100) / 100, usual: was ? { hours: was.n, cpu: was.cpu, memory: was.memory } : null, why };
  }).sort((a, b) => b.now - a.now || b.memory - a.memory);
  const immune = makeImmune({ receptors: RECEPTORS, self: new Set([...normal.said].filter(([, s]) => s === 'keep').map(([j]) => j)) });
  const failing = jobs.map((j) => { const w = normal.jobs.get(j.job) || { from: 0, needed: 0, tries: 0 }, from = j.tries < w.tries ? 0 : w.from; return { ...j, over: j.tries - from - w.needed }; })
    .filter((j) => immune.startle({ kind: 'job', subject: j.job, facts: { failed: j.failed ? 1 : 0, over: j.over } }).fire).map(({ job, tries }) => ({ job, tries, why: 'fails' })).sort((a, b) => b.tries - a.tries);
  return { programs, jobs: failing };
}

// ---- stopping ----
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/** ask each to end, give it a moment, then end it; and say which are truly gone */
export async function stop(list, { graceMs = 2000 } = {}) {
  for (const p of list) try { process.kill(p.pid, 'SIGTERM'); process.kill(p.pid, 'SIGCONT'); } catch { /* gone already */ }   // a paused one hears nothing until it goes on
  const t = Date.now(); while (Date.now() - t < graceMs && list.some((p) => alive(p.pid))) await sleep(100);
  for (const p of list) if (alive(p.pid)) try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ }
  await sleep(200);
  return { stopped: list.filter((p) => !alive(p.pid)).map((p) => p.pid), stillAlive: list.filter((p) => alive(p.pid)).map((p) => p.pid) };
}

const lowest = (pid) => { try { os.setPriority(pid, os.constants.priority.PRIORITY_LOW); } catch { /* it ended */ } };
/** hold a program for some seconds. What lets it go on is a program of its own, started first: it does so even if this one ends */
export function pause(pid, secs) {
  if (!Number.isInteger(pid) || pid <= 1 || !(secs > 0)) return;
  const c = spawn('/bin/sh', ['-c', 'sleep "$1"; kill -CONT "$2"', 'goes-on', String(secs), String(pid)], { detached: true, stdio: 'ignore' });
  c.on('error', () => {}); if (!c.pid) return; c.unref(); try { process.kill(pid, 'SIGSTOP'); } catch { /* it ended */ }
}

/** this computer's watcher. `dir`: where its log is. `lookMs`: a fixed time between looks (tests; 0: only when asked); without it, gapOf's */
export function makeRunning({ dir, lookMs = null, see = look, jobsOf = jobsHere, switchJob = quiet, offersOf = offering, uid = process.getuid?.() ?? -1, now = Date.now, load = () => os.loadavg()[0] / os.cpus().length, lower = lowest, hold = pause } = {}) {
  const file = path.join(dir, 'running.jsonl'), readable = process.platform !== 'win32';
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let entries = []; try { entries = fs.readFileSync(file, 'utf8').split('\n').flatMap((l) => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } }); } catch { /* the first time */ }
  const add = (e) => { const x = { t: now(), ...e }; entries.push(x); fs.appendFileSync(file, `${JSON.stringify(x)}\n`, { mode: 0o600 }); };
  // the oldest hours go once there are twice as many as are used; what the person said, and the jobs, stay
  if (entries.filter((e) => e.seen).length > 2 * KEEP) { const hours = entries.filter((e) => e.seen), from = hours[hours.length - KEEP].t; entries = entries.filter((e) => !e.seen || e.t >= from); fs.writeFileSync(`${file}~`, entries.map((e) => `${JSON.stringify(e)}\n`).join(''), { mode: 0o600 }); fs.renameSync(`${file}~`, file); }
  let last = null, hour = null, most = {}, odd = {}, jobs = [], jobsAt = -Infinity; const eased = new Set(), paused = new Map();
  const spare = () => [process.pid, process.ppid], from = now(), finds = [], costs = []; let crowded = null, acted = false;
  const gap = () => lookMs ?? gapOf({ cost: [...costs].sort((a, b) => a - b)[costs.length >> 1] || 100, finds, from, now: now() });   // before the first look is timed, as if one took a tenth of a second
  async function pass() {
    const began = performance.now(), next = see(); costs.push(performance.now() - began); if (costs.length > RECENT) costs.shift(); const rows = last ? between(last, next) : null; last = next; if (!rows) return null;
    if (now() - jobsAt >= HOUR || jobsAt === -Infinity) {
      jobs = await jobsOf(); jobsAt = now(); const known = normalOf(entries).jobs, news = {};
      for (const j of jobs) { const w = known.get(j.job); if (!w || j.tries >= 2 * Math.max(1, w.tries) || j.tries < w.tries || (!j.failed && j.tries > w.from && w.from === 0)) news[j.job] = [j.tries, j.failed ? 1 : 0]; }
      if (Object.keys(news).length) add({ jobs: news });
    }
    const h = Math.floor(now() / HOUR); if (hour !== null && h !== hour && Object.keys(most).length) { add({ seen: most, ...(Object.keys(odd).length ? { odd } : {}) }); most = {}; odd = {}; } hour = h;
    const j = judge(rows, jobs, normalOf(entries), { uid, spare: spare(), offers: await offersOf() });
    for (const p of j.programs) {
      const more = (o, x) => { const w = o[p.program] || [0, 0]; o[p.program] = [Math.max(w[0], x[0]), Math.max(w[1], x[1])]; };
      if (p.why === 'unusual') { more(odd, [p.now, p.memory]); more(most, [Math.min(p.now, p.usual.cpu), Math.min(p.memory, p.usual.memory)]); } else more(most, [p.now, p.memory]);
    }
    return j;
  }
  /** while there is more to do than processors, scripts nobody is served by give way, and what is left behind is paused longer each time; when there is room again, shorter */
  function ease(j) {
    const is = load() > 1; acted = crowded !== null && is !== crowded; crowded = is;   // it became crowded, or stopped being: a find
    if (load() <= 1) { for (const [pid, n] of paused) if (n > 1) paused.set(pid, n - 1); else paused.delete(pid); return; }
    const all = j.programs.flatMap((p) => (p.why === 'kept' || p.fixed ? [] : p.scripts)).sort((a, b) => b.now - a.now), here = new Set(all.map((x) => x.pid));
    let over = (load() - 1) * os.cpus().length;   // how many processors' worth of work is waiting: the largest first, and no more of them than make that up
    for (const x of all) {
      if (over <= 0 || !(x.now > 0)) break; over -= x.now;
      if (!eased.has(x.pid)) { eased.add(x.pid); lower(x.pid); acted = true; continue; }   // the gentlest first
      if (x.left) { const n = (paused.get(x.pid) || 0) + 1; paused.set(x.pid, n); hold(x.pid, Math.min(2 ** (n - 1), MOST_PAUSED * gap() / 1000)); acted = true; }
    }
    for (const m of [eased, paused]) for (const pid of m.keys()) if (!here.has(pid)) m.delete(pid);   // it ended, and its number may be another's
  }
  const offNow = () => [...normalOf(entries).said].filter(([, x]) => x === 'quiet').map(([j]) => j);   // turned off from here, and not on again
  let line = Promise.resolve(); const turn = (f) => { const p = line.then(f, f); line = p.catch(() => {}); return p; };
  const tick = () => turn(pass).then((j) => { if (!j) return; ease(j); if (acted || j.programs.some((p) => p.why === 'unusual')) { finds.push(now()); if (finds.length > RECENT) finds.shift(); } }).catch((e) => console.warn('running:', e && e.message || e));
  let timer = null, over = false; const again = () => { if (over) return; timer = setTimeout(() => tick().then(again), gap()); timer.unref?.(); }; if (readable && lookMs !== 0) tick().then(again);
  const fresh = async () => { last = see(); await sleep(lookMs === 0 ? 0 : 1000); return pass(); };
  return {
    /** the one door: { do: 'list' } | { do: 'stop', program, parts } | { do: 'keep', of } | { do: 'quiet', job } | { do: 'wake', job } */
    ask: (q) => turn(async () => {
      if (!readable) return { error: 'cannot-look' };
      const what = q && q.do;
      if (what === 'list') { const j = await fresh(); return { at: now(), cores: os.cpus().length, load: load(), hours: entries.filter((e) => e.seen).length, ...j, programs: j.programs.slice(0, 120).map(({ scripts, ...p }) => p), off: offNow() }; }
      if (what === 'stop') {
        const j = await fresh(), p = j.programs.find((x) => x.program === q.program); if (!p) return { stopped: 0, left: 0 };
        if (p.fixed) return { error: 'not-this' };
        // a number is used again by another program: only what is still the same program, started at the same moment, is stopped
        const mine = p.parts.filter((x) => (Array.isArray(q.parts) ? q.parts : []).some((y) => y && y.pid === x.pid && Math.abs(y.started - x.started) < 3000));
        const r = await stop(mine); if (r.stopped.length) add({ say: 'stop', of: p.program }); return { stopped: r.stopped.length, left: r.stillAlive.length };
      }
      if (what === 'keep') { if (typeof q.of !== 'string' || !q.of || q.of.length > 200) return { error: 'not-this' }; add({ say: 'keep', of: q.of }); return { kept: true }; }
      if (what === 'quiet' || what === 'wake') {
        const j = what === 'wake' ? offNow().includes(q.job) && { job: q.job } : jobs.find((x) => x.job === q.job); if (!j) return { error: 'not-this' };   // only a job this computer itself listed
        const ok = await switchJob(j.job, what === 'quiet'); if (ok) { add({ say: what, of: j.job }); jobsAt = -Infinity; } return ok ? { done: true } : { error: 'refused' };
      }
      return { error: 'not-this' };
    }),
    pass: () => turn(pass), tick, entries: () => entries, gap, stop: () => { over = true; clearTimeout(timer); },
  };
}
/** the system stops starting this job (its file stays where it is), or may again */
async function quiet(job, off) {
  const tell = (cmd, args) => new Promise((ok) => execFile(cmd, args, { timeout: 20_000 }, (e) => ok(!e)));
  if (process.platform === 'darwin') {
    const me = `gui/${process.getuid()}`; if (!await tell('launchctl', [off ? 'disable' : 'enable', `${me}/${job}`])) return false;
    if (off) { await tell('launchctl', ['bootout', `${me}/${job}`]); return true; }
    return tell('launchctl', ['bootstrap', me, path.join(os.homedir(), 'Library', 'LaunchAgents', `${job}.plist`)]);
  }
  return process.platform === 'linux' ? tell('systemctl', ['--user', off ? 'disable' : 'enable', '--now', job]) : false;
}
