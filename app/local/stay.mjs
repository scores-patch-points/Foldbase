// stay.mjs: a node left running keeps itself at the newest version. Used by headless.mjs, server.mjs, `foldbase serve`, and serve.mjs in the Mac app's folder.
//
// The program that was started becomes the keeper: it runs the real work in a child, looks for a newer version now and then (update.mjs, the same updater as the Mac app), and when there is one asks the
// child to end, which first puts away what it holds, then starts the new one. A new version that does not stay up is put back, and is not tried again until a newer one is out. The new code goes in a folder of
// the node's own (<dir>/code), never into the folder it was started from; a copy the Mac app installed is updated in place.
//
// It does nothing, and the program runs as before, when: the person said --no-update (or FOLDBASE_UPDATE=off); it is a working copy with a branch or changes of its own; it is a test.
// NOT covered, as in update.mjs: nothing proves who wrote a commit. The keeper itself is as old as the folder it was started from.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { updateOnce, rollback, sourceFromEnv } from './update.mjs';

export const TIMES = { lookMs: 10 * 60 * 1000, againMs: 60 * 1000, endMs: 60 * 1000, proveMs: 30 * 1000 };   // typed gap: hand-set
const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
const has = (f) => fs.existsSync(f);

/** where the newest code is kept for a program at `root`/app: its own folder when it was installed there, `dir`/code for a node run from a download or an unchanged main, null when it is somebody's working copy */
export function codeFor(root, dir) {
  if (has(path.join(root, 'VERSION')) && has(path.join(root, 'update.mjs'))) return root;
  if (!dir) return null;
  if (has(path.join(root, '.git'))) {
    let said; try { said = execFileSync('git', ['-C', root, 'status', '--porcelain', '--branch'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n'); } catch { return null; }
    if (said.length > 1 || !(said[0] === '## main' || said[0].startsWith('## main...')) || said[0].includes('[ahead')) return null;
  }
  return path.join(path.resolve(dir), 'code');
}

/**
 * Called first by a program that is left running. Resolves false in the one that does the work (it goes on); in the keeper it does not come back: it ends the process when the work has ended.
 * `script` is the program under app/ (as 'headless.mjs'), `root` the folder that holds app/, `dir` the node's own folder.
 */
export async function stay({ script, root, dir = '', args = process.argv.slice(2), env = process.env, say = (s) => process.stderr.write(`${s}\n`), times = TIMES, exit = (c) => process.exit(c) }) {
  if (env.FOLDBASE_KEPT) { process.on('disconnect', () => process.kill(process.pid, 'SIGTERM')); return false; }   // the keeper is gone: so is this
  if (args.includes('--no-update') || env.FOLDBASE_UPDATE === 'off' || env.NODE_TEST_CONTEXT) return false;
  const code = codeFor(root, dir); if (!code) return false;
  // the copy in `code`, unless it is one that did not start
  const inCode = () => { const v = read(path.join(code, 'VERSION')); return has(path.join(code, 'app', script)) && !!v && v !== read(path.join(code, 'BAD')); };
  let child = null, ending = false, before = false;
  const start = () => new Promise((up) => {
    const own = inCode(), at = path.join(own ? code : root, 'app'), t = Date.now();
    const c = child = spawn(process.execPath, [path.join(at, script), ...args], { cwd: script === 'serve.mjs' ? at : process.cwd(), stdio: ['inherit', 'inherit', 'inherit', 'ipc'], env: { ...env, FOLDBASE_KEPT: '1', FOLDBASE_HOLD: path.join(code, '.hold'), ...(before ? { FOLDBASE_AGAIN: '1' } : {}) } });
    c.since = t; c.version = own ? read(path.join(code, 'VERSION')) : ''; before = true;
    const proved = setTimeout(() => up(true), times.proveMs);
    c.once('exit', (n, signal) => { clearTimeout(proved); c.over = true; if (c.asked) return; if (Date.now() - t < times.proveMs) up(false); if (!c.trial) exit(signal ? 1 : n ?? 1); });
    c.once('error', () => { c.over = true; clearTimeout(proved); up(false); if (!c.trial) exit(1); });
  });
  const end = async (c) => { if (c.over) return; c.asked = true; c.kill('SIGTERM'); const late = setTimeout(() => c.kill('SIGKILL'), times.endMs); await new Promise((r) => c.once('exit', r)); clearTimeout(late); };
  const swap = async () => {
    await new Promise((r) => setTimeout(r, Math.max(0, child.since + times.proveMs - Date.now())));   // one still starting has nothing ready to put anything away
    if (ending) return;
    await end(child); if (ending) return;
    const going = start(); child.trial = true; const c = child;
    if (await going) { c.trial = false; if (c.over) exit(1); return; }
    // it did not stay up: the one before it, or the one this was started from
    if (ending) return;
    const bad = read(path.join(code, 'VERSION')), back = await rollback(code).catch(() => ({}));
    if (back.status !== 'rolled back') fs.writeFileSync(path.join(code, 'BAD'), `${bad}\n`);
    say(`Foldbase: version ${bad.slice(0, 7)} did not start, so the one before it is running.`);
    start();
  };
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { if (ending) return; ending = true; await end(child); exit(0); });
  start();
  const look = async () => {
    fs.mkdirSync(code, { recursive: true });
    if (code !== root && has(path.join(root, 'app', 'config.js')) && !has(path.join(code, 'config.js'))) fs.copyFileSync(path.join(root, 'app', 'config.js'), path.join(code, 'config.js'));
    const head = !inCode() && has(path.join(root, '.git')) ? (() => { try { return execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return ''; } })() : '';
    const r = await updateOnce({ dir: code, source: sourceFromEnv(env), have: head || undefined });
    if (r.status === 'failed') say(`Foldbase: the newer version could not be put in place: ${r.why}`);
    const now = inCode() ? read(path.join(code, 'VERSION')) : '';
    if (!ending && now && now !== child.version) { say(`Foldbase: now on version ${now.slice(0, 7)}.`); await swap(); }
    return r.status === 'offline' || r.status === 'busy' ? times.againMs : 0;   // nobody answered: asked again sooner
  };
  for (;;) { const soon = await look().catch((e) => say(`Foldbase: could not look for a newer version: ${e.message}`)); await new Promise((r) => setTimeout(r, soon || times.lookMs)); }
}
