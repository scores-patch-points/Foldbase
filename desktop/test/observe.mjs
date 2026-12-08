// Start the test build of the Mac app and watch it from outside while it runs:
//   - every socket its processes have, sampled with lsof;
//   - every name any of them asks the system resolver for, from the resolver's own log (lsof cannot see this: the asking is done by a system daemon).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';

export const TEST_ID = 'app.foldbase.tor.test';
export const EXE = 'FoldbaseTorTest';
const library = path.join(os.homedir(), 'Library');
export const modeFile = path.join(library, 'Application Support', TEST_ID, 'connections.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** remove everything the TEST build keeps (its own id: the real app's data is somewhere else) */
export function wipe() {
  for (const p of [['Application Support', TEST_ID], ['WebKit', TEST_ID], ['Caches', TEST_ID], ['HTTPStorages', TEST_ID], ['HTTPStorages', `${TEST_ID}.binarycookies`],
    ['Preferences', `${TEST_ID}.plist`], ['Saved Application State', `${TEST_ID}.savedState`]]) fs.rmSync(path.join(library, ...p), { recursive: true, force: true });
}
export function choose(mode) { fs.mkdirSync(path.dirname(modeFile), { recursive: true }); fs.writeFileSync(modeFile, JSON.stringify(mode)); }

const running = () => spawnSync('pgrep', ['-x', EXE], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number);
export function killAll() { for (const pid of running()) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }

/** one socket per line of lsof: { pid, proto, local, remote, state } */
function sockets(pids) {
  const out = spawnSync('lsof', ['-a', '-nP', '-i', '-p', pids.join(',')], { encoding: 'utf8' }).stdout || '';
  return out.split('\n').slice(1).filter(Boolean).map((line) => {
    const f = line.trim().split(/\s+/), at = f.findIndex((x) => x === 'TCP' || x === 'UDP');   // regex-ok: columns of lsof
    const [local, remote] = (f[at + 1] || '').split('->');
    return { pid: Number(f[1]), proto: f[at], local, remote: remote || null, state: (f[at + 2] || '').replace(/[()]/g, '') };   // regex-ok: lsof's brackets
  });
}

/**
 * Run the app once. `app` is the .app, `helper` the compiled pids.swift, `env` what the test hook reads. The app quits by itself when its script
 * is done; without one it is stopped after `forMs`. Returns what was seen.
 */
export async function run({ app, helper, env = {}, forMs, timeoutMs = 90_000 }) {
  killAll();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foldbase-observe-'));
  const files = { PROBE_LOG: path.join(dir, 'log'), PROBE_OUT: path.join(dir, 'out.json'), PROBE_DIR: dir };
  fs.writeFileSync(files.PROBE_LOG, '');
  const resolverLog = path.join(dir, 'resolver.log'), fd = fs.openSync(resolverLog, 'w');
  const resolver = spawn('/usr/bin/log', ['stream', '--style', 'compact', '--info', '--debug', '--predicate', 'process == "mDNSResponder"'], { stdio: ['ignore', fd, fd] });
  try {
    await sleep(1500);
    execFileSync('open', ['-n', ...Object.entries({ ...files, ...env }).flatMap(([k, v]) => ['--env', `${k}=${v}`]), app]);
    let main = null; const seen = new Map(), pids = new Set(); const began = Date.now();
    for (;;) {
      const alive = running();
      if (main === null && alive.length) main = alive[0];
      if (main !== null && !alive.includes(main)) break;
      if (main !== null) {
        for (const p of (spawnSync(helper, [String(main)], { encoding: 'utf8' }).stdout || '').split('\n').filter(Boolean)) pids.add(Number(p));
        for (const s of sockets([...pids])) seen.set(`${s.proto} ${s.local} ${s.remote} ${s.state}`, s);
      }
      const late = Date.now() - began;
      if (forMs && late > forMs) break;
      if (late > timeoutMs) throw new Error(`the app did not finish in ${timeoutMs} ms\n${fs.readFileSync(files.PROBE_LOG, 'utf8')}`);
      await sleep(40);
    }
    killAll();
    await sleep(2000);   // the resolver's log arrives a little late
    const ids = [...pids].join('|');
    const asked = ids ? fs.readFileSync(resolverLog, 'utf8').split('\n').filter((l) => new RegExp(`(client pid: (${ids}) |delegator pid: (${ids}) |PID\\[(${ids})\\])`).test(l) && / start|START/.test(l)) : [];   // regex-ok: the resolver's log format
    const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
    const out = read(files.PROBE_OUT);
    return { ran: main !== null, pids: [...pids], sockets: [...seen.values()], lookups: asked.length, log: read(files.PROBE_LOG).split('\n').filter(Boolean), result: out ? JSON.parse(out) : null, dir };
  } finally {
    resolver.kill(); fs.closeSync(fd); killAll();
  }
}
