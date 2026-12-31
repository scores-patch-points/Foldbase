// Runs the tests with one temp folder of their own, then removes it, with whatever still holds it: pass, fail or interrupted.
// (`node --test` alone leaves what the tests make behind: whole installs, gigabytes a run.)
//   node tools/test.mjs                               every app, hyphae and extension test
//   node tools/test.mjs app/test/disk.test.mjs        some of them; flags go to node --test too
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
if (!args.some((a) => !a.startsWith('-'))) args.push('app/test/*.test.mjs', 'app/hyphae/test/*.test.mjs', 'extension/*.test.mjs');
const share = Number(process.env.HYPHAE_SHARE);   // in the line of heavy work (app/hyphae/load.mjs) a job is told how many processors it may use; node would take all of them
if (share > 0 && !args.some((a) => a.startsWith('--test-concurrency'))) args.unshift(`--test-concurrency=${share}`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fbt-'));
const real = fs.realpathSync(tmp);
const tests = spawn(process.execPath, ['--test', '--test-timeout=180000', ...args], { stdio: 'inherit', detached: true, env: { ...process.env, TMPDIR: tmp } });

const out = (cmd, a) => { try { return execFileSync(cmd, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 }); } catch (e) { return String(e.stdout || ''); } };
const kill = (pid) => { try { process.kill(pid, 'SIGKILL'); } catch { /* gone already */ } };

/** Processes the tests left: started with this TMPDIR or naming the folder, or with a file, socket or cwd inside it. */
function holders() {
  if (process.platform === 'win32') return [];
  const found = new Set();
  for (const line of out('ps', [process.platform === 'darwin' ? '-axEww' : 'axeww', '-o', 'pid=,command=']).split('\n'))
    if (line.includes(tmp) || line.includes(real)) found.add(parseInt(line, 10));
  let pid;
  for (const line of out('lsof', ['-w', '-n', '-P', '-u', String(process.getuid()), '-Fpn']).split('\n'))
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n' && (line.startsWith(`n${real}/`) || line === `n${real}` || line.startsWith(`n${tmp}/`))) found.add(pid);
  found.delete(process.pid);
  return [...found];
}

/** Disk images made inside the folder and still attached (macOS). */
function detach() {
  if (process.platform !== 'darwin') return;
  for (const image of out('hdiutil', ['info']).split(/^=+$/m)) {
    const from = /^image-path\s*:\s*(.*)$/m.exec(image)?.[1] || '';
    const dev = /^\/dev\/disk\d+/m.exec(image)?.[0];
    if (dev && (from.startsWith(`${real}/`) || from.startsWith(`${tmp}/`))) out('hdiutil', ['detach', dev, '-force']);
  }
}

function clean() {
  kill(-tests.pid);
  holders().forEach(kill);
  detach();
  const rm = () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  try { rm(); } catch {
    // a test that left something read-only or locked
    if (process.platform === 'darwin') out('chflags', ['-R', 'nouchg', tmp]);
    out('chmod', ['-R', 'u+rwX', tmp]);
    try { rm(); } catch (e) { console.error(`could not remove ${tmp}: ${e.message}`); process.exitCode = 1; }
  }
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { kill(-tests.pid); });
tests.on('error', (e) => { console.error(e.message); process.exitCode = 1; });
tests.on('close', (code) => { process.exitCode = code ?? 1; clean(); });
