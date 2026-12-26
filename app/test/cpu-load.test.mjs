// tools/cpu-load.mjs: busy workers for an experiment that cannot be left running. It exists because a shell cleanup (`kill $pids`, in zsh) did nothing, said it did, and left eight busy loops
// running for five hours. What would show it wrong: a worker alive after the command ended; after the tool was signalled; or after the tool was killed with SIGKILL and its ceiling had passed;
// the command's exit code or output lost; an experiment with no command starting workers anyway.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOOL = fileURLToPath(new URL('../../tools/cpu-load.mjs', import.meta.url));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const pidsOf = (stderr) => { const m = /pids ([0-9 ]+)\)/.exec(stderr); return m ? m[1].trim().split(' ').map(Number) : []; };   // regex-ok: reading the tool's own status line
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return fn(); };
// a `sleep` of this run's own: `sleep 60` alone also matches other programs on the machine (a shell loop that sleeps a minute made test 2 fail, and test 3's pkill would have stopped it)
const NAP = `60.${process.pid}`;
const strays = [];   // whatever a failing test leaves, so the test run itself never strands one
test.after(() => { for (const p of strays) try { process.kill(p, 'SIGKILL'); } catch (e) { /* gone */ } });

test('1. the workers are gone when the command ends, and its output and exit code come through', async () => {
  const r = spawnSync(process.execPath, [TOOL, '--cores', '2', '--seconds', '30', '--', process.execPath, '-e', "process.stdout.write('hello'); process.exit(7)"], { encoding: 'utf8' });
  const pids = pidsOf(r.stderr); strays.push(...pids);
  assert.equal(pids.length, 2); assert.equal(r.stdout, 'hello'); assert.equal(r.status, 7);
  // polled, not looked at once: on Linux a process that was just killed is a zombie until it is reaped, and `kill -0` still finds it (found by the first CI run, on Node 20)
  assert.ok(await until(() => pids.every((p) => !alive(p)), 3000), `the workers are gone: ${pids.filter(alive).join(', ')} still there`);
});

test('2. a signal to the tool stops the workers and the command at once', async () => {
  const t = spawn(process.execPath, [TOOL, '--cores', '2', '--seconds', '60', '--', 'sleep', NAP], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; t.stderr.on('data', (d) => { err += d; });
  assert.ok(await until(() => pidsOf(err).length === 2), 'the workers started'); const pids = pidsOf(err); strays.push(...pids);
  assert.ok(pids.every(alive), 'and they are running');
  const exited = new Promise((r) => t.on('exit', (c) => r(c)));          // waited for before the signal: the exit can come first
  t.kill('SIGTERM');
  assert.ok(await until(() => pids.every((p) => !alive(p))), 'the workers were stopped by the signal');
  assert.equal(await exited, 143);
  assert.equal(spawnSync('pgrep', ['-f', `^sleep ${NAP}$`]).stdout.toString().trim(), '', 'and the command it started was told too: no sleep is left');
});

test('3. THE POINT: killed outright, the tool leaves nothing behind that outlives its ceiling', async () => {
  const t = spawn(process.execPath, [TOOL, '--cores', '2', '--seconds', '2', '--', 'sleep', NAP], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; t.stderr.on('data', (d) => { err += d; });
  assert.ok(await until(() => pidsOf(err).length === 2)); const pids = pidsOf(err); strays.push(...pids);
  t.kill('SIGKILL');                                                     // no handler can run: nothing stops the workers but their own clock
  await new Promise((r) => t.on('exit', r));
  assert.ok(await until(() => pids.every((p) => !alive(p)), 6000), 'and by the ceiling (2 s) every one has stopped by itself');
  spawnSync('pkill', ['-f', `^sleep ${NAP}$`]);                               // the orphaned `sleep`, which is the command\'s, not the tool\'s
});

test('4. no command, or a command that does not exist, starts no workers that stay', async () => {
  const a = spawnSync(process.execPath, [TOOL, '--cores', '2'], { encoding: 'utf8' });
  assert.equal(a.status, 2); assert.match(a.stderr, /usage/); assert.deepEqual(pidsOf(a.stderr), []);
  const b = spawnSync(process.execPath, [TOOL, '--cores', '2', '--seconds', '30', '--', '/no/such/command'], { encoding: 'utf8' });
  const pids = pidsOf(b.stderr); strays.push(...pids);
  assert.equal(b.status, 127);
  // polled, not looked at once: on Linux a process that was just killed is a zombie until it is reaped, and `kill -0` still finds it (found by the first CI run, on Node 20)
  assert.ok(await until(() => pids.every((p) => !alive(p)), 3000), `the workers are gone: ${pids.filter(alive).join(', ')} still there`);
  assert.equal(spawnSync(process.execPath, [TOOL, '--seconds', 'soon', '--', 'true'], { encoding: 'utf8' }).status, 2, 'a ceiling that is not a number is refused');
});
