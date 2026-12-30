// load.mjs: hyphae's say over how much this device does at once. Everything heavy that asks here waits in one line; what is next starts when the person at the device would not notice it. Foldbase only shows it. Node only.
//   node app/hyphae/load.mjs -- 'node --test big.test.mjs'      wait for a turn, run it at the lowest priority, end as it ended
//   node app/hyphae/load.mjs --show                             what runs, what waits
//
// WOULD IT BE NOTICED. A small piece of work is timed at ordinary priority, as the person's own programs would be served. The same piece is timed while nothing from the line runs and the device is calm
// (fewer programs want a processor than there are processors; else a crowded hour would be learned as usual): that is this device's own usual, kept in the folder. Slower than all but one in ODDS of those is a difference, and then nothing more is started. So the limit is this device's, today, and not a number of processors.
// Until there are LEARNED such timings, a quarter of the processors is the limit, and one when the device is not calm.
//
// One always runs, however crowded the device: else a line behind other people's work would never move. Nothing that has begun is paused or ended: a test paused by us would fail by the clock.
//
// THE LINE is files, so that nothing has to be left running to keep it: `line/<when>-<pid>` waits, `running/<when>-<pid>` runs. The first in line, and only that one, may start itself. One whose program is gone is cleared away
// by whoever looks. The folder is this user's only (mode 700). A file holds the first two words of the command, never the rest, which can hold a password.
//
// Typed gaps, hand-set: ODDS, LEARNED, KEPT, the quarter, OWN and that a second late costs a second of looking (gapOf). Memory is not weighed. Windows gives no count of waiting programs, so there it always passes for calm. What does not ask here is not managed. A number of a gone program that another
// program was given keeps its place until that one ends.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HOUR = 3600_000, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const ODDS = 20, LEARNED = 20, KEPT = 200, OWN = 0.01;
/** ms until the next look: where what looking costs equals what being late costs, sqrt(2 x cost of a look x usual time between finds) (J. W. Young, 1974), and never more than OWN of a processor */
export const gapOf = ({ cost, usual }) => Math.min(HOUR, Math.max(cost / OWN, Math.sqrt(2 * cost * Math.max(cost, usual))));

/** how this device serves an ordinary program just now: ms for ten small pieces of work, each after a short wait, as a program that answers a person does */
export async function feel() {
  const b = Buffer.alloc(200_000, 7); let sum = 0;
  for (let i = 0; i < 10; i++) { const t = performance.now(); await sleep(2); createHash('sha256').update(b).digest(); sum += performance.now() - t; } return sum;
}
/** is it slower than usual here? usual: timings with nothing of ours running. null: not known yet */
export function noticed(now, usual) { if (usual.length < LEARNED) return null; const s = [...usual].sort((a, b) => a - b); return now > s[Math.min(s.length - 1, Math.ceil(s.length * (1 - 1 / ODDS)) - 1)]; }

export const homeOf = () => process.env.HYPHAE_LOAD_DIR || path.join(os.homedir(), '.hyphae', 'load');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
export function makeLoad({ dir = homeOf(), sense = feel, cores = os.cpus().length, pid = process.pid, now = Date.now, live = alive, wait = sleep, calm = () => os.loadavg()[0] < cores } = {}) {
  const at = (...p) => path.join(dir, ...p); for (const d of ['line', 'running']) fs.mkdirSync(at(d), { recursive: true, mode: 0o700 });
  const read = (f, or) => { try { return JSON.parse(fs.readFileSync(at(f), 'utf8')); } catch { return or; } }, write = (f, v) => { const t = at(`${f}.${pid}~`); fs.writeFileSync(t, JSON.stringify(v), { mode: 0o600 }); fs.renameSync(t, at(f)); };
  const names = (d) => fs.readdirSync(at(d)).sort().filter((n) => { if (live(Number(n.split('-')[1]))) return true; fs.rmSync(at(d, n), { force: true }); return false; });
  const show = () => Object.fromEntries(['running', 'line'].map((d) => [d, names(d).map((n) => ({ pid: Number(n.split('-')[1]), ...read(path.join(d, n), {}) }))]));
  /** may one more start? `running`: how many of ours do */
  async function room(running) {
    if (!running) { const t = await sense(); if (calm() && !names('running').length) write('usual.json', [...read('usual.json', []), Math.round(t * 100) / 100].slice(-KEPT)); return true; }
    if (running >= cores - 1) return false; const usual = read('usual.json', []); if (usual.length < LEARNED) return calm() && running < Math.max(1, Math.floor(cores / 4)); return !noticed(await sense(), usual);
  }
  /** wait for a turn. -> done(): give the place back */
  async function turn(what = '') {
    const name = `${String(now()).padStart(14, '0')}-${pid}-${Math.random().toString(36).slice(2, 8)}`, said = { what: what.trim().split(/\s+/).slice(0, 2).join(' ').slice(0, 60), since: now() }; fs.writeFileSync(at('line', name), JSON.stringify(said), { mode: 0o600 });   // regex-ok: a command's words, not language
    let full = 0;
    for (;;) {
      const t = performance.now(), line = names('line'), running = names('running'); const cost = performance.now() - t, usual = read('took.json', []).reduce((a, x, _, l) => a + x / l.length, 0) || 60_000;
      if (line[0] === name && performance.now() >= full) { const a = performance.now(); if (await room(running.length)) break; full = performance.now() + gapOf({ cost: performance.now() - a, usual }); }
      await wait(gapOf({ cost, usual: usual / Math.max(1, running.length) }));
    }
    const began = now(); fs.writeFileSync(at('line', name), JSON.stringify({ ...said, began }), { mode: 0o600 }); fs.renameSync(at('line', name), at('running', name));
    return () => { fs.rmSync(at('running', name), { force: true }); write('took.json', [...read('took.json', []), now() - began].slice(-ODDS)); };
  }
  return { turn, show, room };
}
/** run a command in its turn, at the lowest priority: its exit code. Inside one that has its turn, at once */
export async function runInTurn(command, { load = null } = {}) {
  const inside = process.env.HYPHAE_TURN === '1', done = inside ? () => {} : await (load || makeLoad()).turn(command);
  try {
    return await new Promise((ok, no) => {
      const c = spawn('/bin/sh', ['-c', command], { stdio: 'inherit', env: { ...process.env, HYPHAE_TURN: '1' } }), pass = (s) => c.kill(s); for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, pass);
      c.on('spawn', () => { if (!inside) try { os.setPriority(c.pid, os.constants.priority.PRIORITY_LOW); } catch { /* it is over already */ } }); c.on('error', no); c.on('close', (code, s) => ok(code ?? 128 + (os.constants.signals[s] || 0)));
    });
  } finally { done(); }
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), cut = a.indexOf('--');
  if (a[0] === '--show') { const s = makeLoad().show(), ago = (t) => `${Math.round((Date.now() - t) / 1000)} s`; for (const x of s.running) console.log(`runs   ${x.what} (${x.pid}), ${ago(x.began)}`); for (const x of s.line) console.log(`waits  ${x.what} (${x.pid}), ${ago(x.since)}`); if (!s.running.length && !s.line.length) console.log('nothing runs or waits here'); }
  else if (cut === 0 && a.length > 1) process.exitCode = await runInTurn(a.slice(1).join(' '));
  else { console.error("node app/hyphae/load.mjs -- 'command'    or    --show"); process.exitCode = 2; }
}
