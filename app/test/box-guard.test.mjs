// tools/box-guard.mjs: finds the processes that hog the machine with nobody left to stop them, and stops the ones that are certainly an abandoned experiment.
// It exists because eight busy loops ran for five hours after an experiment's cleanup silently did nothing. What would show it wrong: an experiment's orphan left alone; a long job someone may want
// stopped; a process that still has a parent stopped; the guard stopping itself, its parent, another user's process, or pid 1; an idle process called a hog; a "stopped" that is not true.
// Every test that starts a real process confines the guard to that process with --only-pid, so no test can touch anything else on the machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { seconds, parse, classify, launchdJob, stableNode } from '../../tools/box-guard.mjs';

const TOOL = fileURLToPath(new URL('../../tools/box-guard.mjs', import.meta.url));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(50); } return fn(); };
const strays = [];
test.after(() => { for (const p of strays) try { process.kill(p, 'SIGKILL'); } catch (e) { /* gone */ } });
const guard = (...args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8' });
const ppidOf = (pid) => Number(spawnSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim());
const etimeOf = (pid) => seconds(spawnSync('ps', ['-o', 'etime=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim());

/** start `cmd` in the background from a shell that then ends, so init adopts it: an orphan. Returns its pid, or null when this machine does not hand orphans to pid 1. */
async function orphan(cmd) {
  const r = spawnSync('sh', ['-c', `${cmd} >/dev/null 2>&1 & echo $!`], { encoding: 'utf8' });
  const pid = Number(r.stdout.trim()); if (!pid) return null; strays.push(pid);
  if (!(await until(() => ppidOf(pid) === 1, 3000))) return null;
  assert.ok(await until(() => etimeOf(pid) >= 2, 5000), 'it has been running a second');   // ps counts ticks of the clock: 1 can be a few hundredths after the start, before a busy loop has used anything
  return pid;
}
const BUSY = `${JSON.stringify(process.execPath)} -e "const t=Date.now()+20000;while(Date.now()<t){}"`;   // a throwaway busy loop that ends by itself

test('1. ps times are read in every form it prints them', () => {
  assert.equal(seconds('05:22:47'), 19367); assert.equal(seconds('1-02:03:04'), 93784); assert.equal(seconds('03:45'), 225);
  assert.equal(seconds('0:01.50'), 1.5); assert.equal(seconds('12:34.56'), 754.56); assert.equal(seconds('7-00:00:00'), 604800);
  assert.equal(seconds('soon'), null); assert.equal(seconds(''), null);
});

test('2. ps output becomes rows, a command with spaces stays whole, and a line that is not a process is skipped', () => {
  const rows = parse('26457     1   501 05:22:47  1:58:30.12 node -e while(true){}\n  400   399   501    10:00     0:01.00 /usr/bin/python3 -c print("a b")\nnot a line\n');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { pid: 26457, ppid: 1, uid: 501, elapsed: 19367, cpu: 7110.12, command: 'node -e while(true){}' });
  assert.equal(rows[1].command, '/usr/bin/python3 -c print("a b")');
});

test('3. the rules: only a busy, long-running orphan counts, an experiment\'s is certain, and nothing else is ever stopped', () => {
  const me = { uid: 501, pids: [900, 901] }, row = (o) => ({ pid: 5000, ppid: 1, uid: 501, elapsed: 3600, cpu: 3000, command: 'node -e while(true){}', ...o });
  const kinds = (rows, o = {}) => classify(rows, { me, ...o }).map((p) => `${p.pid}:${p.kind}`);
  assert.deepEqual(kinds([row({})]), ['5000:certain'], 'an abandoned busy loop');
  assert.deepEqual(kinds([row({ command: '/usr/bin/yes' }), row({ pid: 5001, command: 'python3 -c "while True: pass"' }), row({ pid: 5002, command: 'stress-ng --cpu 8' })]).sort(), ['5000:certain', '5001:certain', '5002:certain']);
  assert.deepEqual(kinds([row({ command: 'ffmpeg -i in.mov out.mp4' })]), ['5000:suspect'], 'a busy orphan that is anything else is only a suspect');
  assert.deepEqual(kinds([row({ ppid: 777 })]), [], 'one that still has a parent is not touched');
  assert.deepEqual(kinds([row({ ppid: 777 })], { all: true }), ['5000:attached'], 'but can be shown');
  assert.deepEqual(kinds([row({ elapsed: 300, cpu: 290 })]), [], 'under ten minutes');
  assert.deepEqual(kinds([row({ cpu: 100 })]), [], 'an idle one (3% of a core)');
  assert.deepEqual(kinds([row({ cpu: 1260 })]), ['5000:certain'], 'a busy loop on an overloaded machine, which got 35% of a core (the eight of 10 Dec 2026 got 30 to 40%): still found');
  assert.deepEqual(kinds([row({ cpu: 359 })]), [], 'just under a tenth of a core over the hour: left alone');
  assert.deepEqual(kinds([row({ cpu: 361 })]), ['5000:certain'], 'just over: found');
  assert.deepEqual(kinds([row({ uid: 0 })]), [], 'another user\'s');
  assert.deepEqual(kinds([row({ pid: 900 }), row({ pid: 901 }), row({ pid: 1 }), row({ pid: 0 })]), [], 'never itself, its parent, or pid 1');
  assert.deepEqual(kinds([row({}), row({ pid: 5001 })], { only: [5001] }), ['5001:certain'], 'only the ones asked for');
});

test('4. THE POINT: a real abandoned busy loop is found, and --kill stops it and says so truthfully', async (t) => {
  const pid = await orphan(BUSY); if (!pid) return t.skip('this machine does not give orphans to pid 1');
  const seen = JSON.parse(guard('--json', '--only-pid', String(pid), '--min-seconds', '1', '--min-cpu', '0.05').stdout);
  assert.deepEqual(seen.found.map((p) => [p.pid, p.kind]), [[pid, 'certain']]);
  assert.equal(guard('--only-pid', String(pid), '--min-seconds', '1', '--min-cpu', '0.05').status, 1, 'listing it, without stopping it, is a failing exit so a job can notice');
  assert.equal(alive(pid), true, 'listing stops nothing');
  const r = guard('--kill', '--json', '--only-pid', String(pid), '--min-seconds', '1', '--min-cpu', '0.05');
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.stopped, [pid]); assert.deepEqual(out.stillAlive, []);
  assert.equal(alive(pid), false, 'and it is really gone');
  assert.equal(r.status, 0);
});

test('5. a busy orphan that is not a throwaway shape is listed as a suspect and --kill leaves it alone', async (t) => {
  const file = path.join(os.tmpdir(), `box-guard-suspect-${process.pid}.mjs`);
  fs.writeFileSync(file, 'const t = Date.now() + 15000; while (Date.now() < t) {}\n');
  const pid = await orphan(`${JSON.stringify(process.execPath)} ${JSON.stringify(file)}`); if (!pid) return t.skip('this machine does not give orphans to pid 1');
  try {
    const found = JSON.parse(guard('--json', '--only-pid', String(pid), '--min-seconds', '1', '--min-cpu', '0.05').stdout).found;
    assert.deepEqual(found.map((p) => p.kind), ['suspect']);
    const r = guard('--kill', '--json', '--only-pid', String(pid), '--min-seconds', '1', '--min-cpu', '0.05');
    assert.equal(alive(pid), true, '--kill does not touch a suspect'); assert.equal(JSON.parse(r.stdout).stopped, undefined);
    assert.equal(r.status, 1, 'it is still reported');
    guard('--kill-suspect', '--only-pid', String(pid), '--min-seconds', '1', '--min-cpu', '0.05');
    assert.equal(alive(pid), false, 'a suspect is stopped only when named, with --kill-suspect');
  } finally { fs.rmSync(file, { force: true }); }
});

test('6. an idle orphan is not a hog, and a process that still has a parent is not stopped', async (t) => {
  const idle = await orphan('sleep 20'); if (!idle) return t.skip('this machine does not give orphans to pid 1');
  assert.deepEqual(JSON.parse(guard('--json', '--only-pid', String(idle), '--min-seconds', '1').stdout).found, []);
  const child = spawn(process.execPath, ['-e', 'const t=Date.now()+15000;while(Date.now()<t){}'], { stdio: 'ignore' }); strays.push(child.pid);
  await sleep(1500);
  const r = guard('--kill', '--json', '--only-pid', String(child.pid), '--min-seconds', '1', '--min-cpu', '0.05');
  assert.deepEqual(JSON.parse(r.stdout).found, [], 'its parent (this test) is alive: not the guard\'s to stop');
  assert.equal(alive(child.pid), true);
});

test('7. --every keeps watching: it leaves a young one alone and stops it once it has been a hog long enough', async (t) => {
  const pid = await orphan(BUSY); if (!pid) return t.skip('this machine does not give orphans to pid 1');
  const loop = spawn(process.execPath, [TOOL, '--every', '1', '--kill', '--only-pid', String(pid), '--min-seconds', '5', '--min-cpu', '0.05'], { stdio: 'ignore' }); strays.push(loop.pid);
  await sleep(1200);
  assert.equal(alive(pid), true, 'a few seconds old: not yet a hog, so the first scans leave it');
  assert.ok(await until(() => !alive(pid), 9000), 'and a later scan, once it has run five seconds, stopped it by itself');
  loop.kill();
});

test('8. it will not run on nonsense, and it can print the launchd job without installing anything', () => {
  assert.equal(guard('--min-cpu', 'lots').status, 2); assert.equal(guard('--only-pid', '1').status, 2); assert.equal(guard('--only-pid', 'x').status, 2);
  const job = guard('--print-launchd', '--every', '120').stdout;
  assert.match(job, /<string>com\.foldbase\.box-guard<\/string>/); assert.match(job, /<integer>120<\/integer>/); assert.match(job, /<string>--kill<\/string>/);
  assert.ok(job.includes(TOOL), 'it names this script');
  assert.equal(launchdJob({ node: '/n', script: '/s.mjs', every: 60 }).includes('<string>/n</string><string>/s.mjs</string><string>--kill</string><string>--quiet</string>'), true, 'it asks to be quiet when nothing is wrong');
});

test('9. a scheduled job points at a path to node that survives an upgrade, not at its versioned home', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'box-guard-node-')), versioned = path.join(dir, 'Cellar', 'node', '1.0', 'bin', 'node'), stable = path.join(dir, 'bin', 'node');
  try {
    fs.mkdirSync(path.dirname(versioned), { recursive: true }); fs.mkdirSync(path.dirname(stable), { recursive: true });
    fs.writeFileSync(versioned, '#!/bin/sh\n'); fs.symlinkSync(versioned, stable);
    assert.equal(stableNode({ execPath: versioned, candidates: [stable] }), stable, 'a link that leads to the running node is preferred');
    assert.equal(stableNode({ execPath: versioned, candidates: [path.join(dir, 'nope')] }), versioned, 'with none, the running one');
    const other = path.join(dir, 'other'); fs.writeFileSync(other, 'x');
    assert.equal(stableNode({ execPath: versioned, candidates: [other] }), versioned, 'a link to some other program is not used');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const q = guard('--quiet', '--only-pid', '2147483000');
  assert.equal(q.stdout, '', 'quiet: nothing printed when nothing is wrong'); assert.equal(q.status, 0);
  assert.match(guard('--only-pid', '2147483000').stdout, /nothing is hogging/, 'and not quiet by default');
});
