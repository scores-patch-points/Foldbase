// ai-reader.mjs: `foldbase reader install`: the name reader the AI gate's judge needs (hyphae/ai-judge.py): Presidio, spaCy and spaCy's large English model, about 560 MB to download.
// Every file is named by version and sha256 in ai-reader.lock and comes from pypi.org or spaCy's own releases; pip refuses anything else, and builds nothing.
// It goes in a folder of its own for this login, never in the repository. A reader counts as here only once it has found a made-up name, and only while the list is the one it was made from.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startJudge } from '../hyphae/ai-judge.mjs';

export const LOCK = fileURLToPath(new URL('./ai-reader.lock', import.meta.url)), SIZE = 'about 560 MB to download, 620 MB on disk';
const PYTHONS = ['3.12', '3.13', '3.14'];   // those the list has files for
const digest = () => createHash('sha256').update(fs.readFileSync(LOCK)).digest('hex');
const DONE = 'ready.json';

export const readerDir = (env = process.env, platform = process.platform) => (!env.HOME ? null : platform === 'darwin' ? path.join(env.HOME, 'Library', 'Application Support', 'Foldbase Reader') : path.join(env.HOME, '.local', 'share', 'foldbase-reader'));
const pythonIn = (dir) => path.join(dir, 'bin', 'python');
/** the Python of the reader installed here, or null */
export function readerPython(env = process.env) {
  const dir = readerDir(env); if (!dir) return null;
  try { return JSON.parse(fs.readFileSync(path.join(dir, DONE), 'utf8')).list === digest() && fs.existsSync(pythonIn(dir)) ? pythonIn(dir) : null; } catch { return null; }
}
export function findPython(run = spawnSync) {
  for (const v of PYTHONS) for (const at of [`/opt/homebrew/bin/python${v}`, `/usr/local/bin/python${v}`, `/Library/Frameworks/Python.framework/Versions/${v}/bin/python${v}`, `/usr/bin/python${v}`]) {
    const r = run(at, ['-I', '-c', 'import sys, venv, ensurepip; print("%d.%d" % sys.version_info[:2])'], { encoding: 'utf8', timeout: 20_000 });
    if (r.status === 0 && r.stdout.trim() === v) return at;
  }
  return null;
}
/** what is run, in order: nothing of the person's pip settings, one index, no builds, every file by its hash */
export const steps = (python, dir, lock = LOCK) => [
  [python, ['-I', '-m', 'venv', '--clear', dir]],
  [pythonIn(dir), ['-I', '-m', 'pip', 'install', '--isolated', '--disable-pip-version-check', '--no-input', '--no-cache-dir', '--index-url', 'https://pypi.org/simple', '--only-binary', ':all:', '--no-deps', '--require-hashes', '-r', lock]],
];
const go = (file, args, env) => new Promise((ok, no) => { const c = spawn(file, args, { stdio: ['ignore', 'ignore', 'pipe'], env: { PATH: '/usr/bin:/bin', HOME: env.HOME } }); let said = ''; c.stderr.on('data', (d) => { said = (said + d).slice(-2000); }); c.on('error', no); c.on('exit', (code) => (code === 0 ? ok() : no(new Error(said.trim().split('\n').pop() || `stopped with ${code}`)))); });
/** does it find a name nobody told it of? */
export async function tryReader(python) {
  const judge = startJudge({ python }), text = 'yesterday Harriet Lindqvist came by';
  try { const [spans] = await judge([text]), at = text.indexOf('Harriet'); return spans.some((s) => s.start <= at && s.end >= at + 'Harriet Lindqvist'.length) || (spans.some((s) => s.start === at) && spans.some((s) => s.start === text.indexOf('Lindqvist'))); }
  finally { judge.close(); }
}
export async function installReader({ env = process.env, python = findPython(), run = go, attempt = tryReader } = {}) {
  const dir = readerDir(env); if (!dir) throw new Error('there is no home folder to put it in');
  if (readerPython(env)) return { reader: dir, here: true };
  if (!python) throw new Error('it needs Python 3.12, 3.13 or 3.14. Get one from python.org, then do this again');
  if (fs.existsSync(dir) && !fs.existsSync(path.join(dir, 'pyvenv.cfg')) && fs.readdirSync(dir).length) throw new Error(`${dir} holds something else`);
  fs.rmSync(path.join(dir, DONE), { force: true }); fs.mkdirSync(path.dirname(dir), { recursive: true });
  for (const [file, args] of steps(python, dir)) await run(file, args, env);
  if (!await attempt(pythonIn(dir))) throw new Error('it was installed but did not find a made-up name, so it is not used');
  fs.writeFileSync(path.join(dir, DONE), JSON.stringify({ list: digest(), at: new Date().toISOString() }));
  return { reader: dir };
}
export function removeReader({ env = process.env } = {}) {
  const dir = readerDir(env); if (!dir || !fs.existsSync(dir)) return { removed: null };
  if (!fs.existsSync(path.join(dir, 'pyvenv.cfg'))) throw new Error(`${dir} holds something else`);
  fs.rmSync(dir, { recursive: true, force: true }); return { removed: dir };
}
