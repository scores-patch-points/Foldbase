#!/usr/bin/env node
// cpu-load.mjs: make this machine busy for an experiment (does a test flake when the CPU is shared?), and never leave it that way.
//
//   node tools/cpu-load.mjs [--cores N] [--seconds S] -- <command> [args...]
//
// It starts N busy workers (one per core by default), runs the command with its own output, and stops the workers when the command ends, when this process gets SIGINT, SIGTERM or SIGHUP, and in any
// case once S seconds have passed: each worker watches the clock itself, so a worker stops on time even if this process is killed outright (kill -9) and nothing is left to clean up.
// It exits with the command's own exit code. It prints one line to stderr naming the workers' pids.
//
// WHY THIS EXISTS. An experiment that started eight `node -e "while(true){}" &` loops and ended with `kill $pids` left all eight running for over five hours (10 Dec 2026), slowing every test on the
// machine. In zsh, an unquoted `$pids` is ONE word, so `kill $pids` is `kill " 123 124 125"`: an illegal pid, whose error `2>/dev/null` hid; and the check that followed (`ps -p ,123,124`, with a comma
// first) could not see them, so it printed "0 left running". Both failures were silent. Use this tool, not a shell idiom, to put load on a machine.
//
// Typed gap: the ceiling (300 s unless --seconds says otherwise) is hand-set. It is a ceiling for a forgotten run, not a measure of anything.
import { spawn } from 'node:child_process';
import os from 'node:os';

const argv = process.argv.slice(2), cut = argv.indexOf('--');
const flags = cut < 0 ? argv : argv.slice(0, cut), command = cut < 0 ? [] : argv.slice(cut + 1);
const flag = (name, dflt) => { const i = flags.indexOf(name); if (i < 0) return dflt; const v = Number(flags[i + 1]); if (!Number.isFinite(v) || v <= 0) { console.error(`cpu-load: ${name} needs a positive number`); process.exit(2); } return v; };
const cores = Math.min(Math.floor(flag('--cores', os.availableParallelism())), 256), seconds = flag('--seconds', 300);
if (!command.length) { console.error('usage: node tools/cpu-load.mjs [--cores N] [--seconds S] -- <command> [args...]'); process.exit(2); }

// a worker spins until a time it was given, so it ends by itself whatever happens to the process that started it
const until = Date.now() + seconds * 1000;
const workers = Array.from({ length: cores }, () => spawn(process.execPath, ['-e', 'const t = Number(process.argv[1]); while (Date.now() < t) {}', String(until)], { stdio: 'ignore' }));
console.error(`cpu-load: ${workers.length} busy workers (pids ${workers.map((w) => w.pid).join(' ')}), at most ${seconds} s`);
let stopped = false, child = null;
const stop = () => { if (stopped) return; stopped = true; for (const w of workers) { try { w.kill('SIGKILL'); } catch (e) { /* already gone */ } } };
process.on('exit', stop);
// a signal to this process is meant for the whole experiment: the workers stop, and the command is told too
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { stop(); try { if (child) child.kill(sig); } catch (e) { /* already gone */ } process.exit(128 + ({ SIGINT: 2, SIGTERM: 15, SIGHUP: 1 })[sig]); });

child = spawn(command[0], command.slice(1), { stdio: 'inherit' });
child.on('error', (e) => { console.error(`cpu-load: could not run ${command[0]}: ${e.message}`); stop(); process.exit(127); });
child.on('exit', (code, signal) => { stop(); process.exit(code ?? (signal ? 128 + (os.constants.signals[signal] || 0) : 1)); });
