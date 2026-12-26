// stay.mjs: a node left running keeps itself at the newest version. Used by headless.mjs, server.mjs, `foldbase serve`, and serve.mjs in the Mac app's folder.
//
// The program that was started becomes the keeper: it runs the real work in a child, looks for a newer version now and then (update.mjs, the same updater as the Mac app), and when there is one asks the
// child to end, which first puts away what it holds, then starts the new one. A new version that ends by itself, or stops answering, in its first hour is put back and is not tried again; if the one before it does
// not stay up either, the one this was started from runs. The new code goes in a folder of the node's own (<dir>/.foldbase-code; one that is there already and is not ours is left alone), never into the folder it was started from; a copy the Mac app installed is updated in place.
//
// It does nothing, and the program runs as before, when: the person said --no-update (or FOLDBASE_UPDATE=off); it is a working copy with a branch or changes of its own; it is a test.
// NOT covered, as in update.mjs: nothing proves who wrote a commit. The keeper itself is as old as the folder it was started from.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { updateOnce, rollback, markBad, isBad, sourceFromEnv } from './update.mjs';

export const TIMES = { lookMs: 10 * 60 * 1000, againMs: 60 * 1000, endMs: 60 * 1000, proveMs: 30 * 1000, trustMs: 60 * 60 * 1000, silentMs: 3 * 60 * 1000 };   // typed gap: hand-set
const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
const has = (f) => fs.existsSync(f);

/** where the newest code is kept for a program at `root`/app: its own folder when it was installed there, `dir`/code for a node run from a download or an unchanged main, null when it is somebody's working copy */
export function codeFor(root, dir) {
  if (has(path.join(root, 'VERSION')) && has(path.join(root, 'update.mjs'))) return root;
  if (!dir) return null;
  if (has(path.join(root, '.git'))) {
    let said; try { said = execFileSync('git', ['-C', root, 'status', '--porcelain', '--branch', '--', 'app'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n'); } catch { return null; }
    if (said.length > 1 || !(said[0] === '## main' || said[0].startsWith('## main...')) || said[0].includes('[ahead')) return null;
  }
  const code = path.join(path.resolve(dir), '.foldbase-code');
  try { if (fs.readdirSync(code).length && !has(path.join(code, 'OURS'))) return null; } catch { /* not there yet */ }
  return code;
}

/**
 * Called first by a program that is left running. Resolves false in the one that does the work (it goes on); in the keeper it does not come back: it ends the process when the work has ended.
 * `script` is the program under app/ (as 'headless.mjs'), `root` the folder that holds app/, `dir` the node's own folder.
 */
export async function stay({ script, root, dir = '', args = process.argv.slice(2), env = process.env, say = (s) => process.stderr.write(`${s}\n`), times = TIMES, exit = (c) => process.exit(c) }) {
  if (env.FOLDBASE_KEPT) {   // the keeper is gone: so is this. And it asks now and then whether this still answers
    process.on('disconnect', () => process.kill(process.pid, 'SIGTERM')); process.on('message', (m) => { if (m === 'there?' && process.connected) process.send('here', () => {}); }); process.channel?.unref(); return false;
  }
  times = { ...TIMES, ...times };
  if (args.includes('--no-update') || env.FOLDBASE_UPDATE === 'off' || env.NODE_TEST_CONTEXT) return false;
  const code = codeFor(root, dir); if (!code) return false;
  // the copy in `code`, unless it is one that did not stay up
  const inCode = () => { const v = read(path.join(code, 'VERSION')); return has(path.join(code, 'app', script)) && !!v && !isBad(code, v); };
  const trusted = (v) => v === read(path.join(code, 'TRUSTED'));
  const hold = path.join(code, '.hold');
  let child = null, ending = false, before = false;
  const start = () => {
    const own = inCode(), at = path.join(own ? code : root, 'app');
    const c = child = spawn(process.execPath, [...process.execArgv, path.join(at, script), ...args], { cwd: script === 'serve.mjs' ? at : process.cwd(), stdio: ['inherit', 'inherit', 'inherit', 'ipc'], env: { ...env, FOLDBASE_KEPT: '1', FOLDBASE_HOLD: hold, ...(before ? { FOLDBASE_AGAIN: '1' } : {}) } });
    c.since = c.heard = Date.now(); c.version = own ? read(path.join(code, 'VERSION')) : ''; before = true;
    c.on('message', () => { c.heard = Date.now(); });
    // silent: it is running and answers nothing. Counted in asks, not by the clock, so that a computer that slept is not taken for one
    const answers = read(path.join(at, 'local', 'stay.mjs')).includes('there?');   // an older version does not know the question
    let asks = 0; const every = times.silentMs / 6, ask = setInterval(() => { if (!answers || c.over || !c.connected || c.asked) return; asks = c.heard >= (c.askedAt || 0) ? 1 : asks + 1; if (asks === 1) c.askedAt = Date.now(); c.send('there?', () => {}); if (asks > 6 && c.version && !trusted(c.version)) { c.silent = true; c.kill('SIGKILL'); } }, every);
    const trust = c.version && !trusted(c.version) ? setTimeout(() => { if (!c.over && !c.asked) try { fs.writeFileSync(path.join(code, 'TRUSTED'), `${c.version}\n`); } catch { /* asked again after the next start */ } }, times.trustMs) : null;
    let gone = false; const over = async (n, signal) => {
      if (gone) return; gone = true; c.over = true; clearInterval(ask); clearTimeout(trust);
      if (c.asked || ending) return;
      const meant = !c.silent && (n === 0 || signal === 'SIGTERM' || signal === 'SIGINT');
      if (meant || !c.version || trusted(c.version)) return exit(signal ? 1 : n ?? 1);
      // new, and it did not stay up: the one before it, and if that is no better the one this was started from
      const back = await rollback(code).catch(() => ({})); if (back.status !== 'rolled back') await markBad(code, c.version).catch(() => {});
      if (ending) return exit(0);
      if (code === root && back.status !== 'rolled back') return exit(1);
      say(`Foldbase: version ${c.version.slice(0, 7)} ${Date.now() - c.since < times.proveMs ? 'did not start' : 'did not stay up'}, so the one before it is running.`);
      start();
    };
    c.once('exit', over); c.once('error', () => over(1));
  };
  const end = async (c) => { if (c.over) return; c.asked = true; c.kill('SIGTERM'); const late = setTimeout(() => c.kill('SIGKILL'), times.endMs); await new Promise((r) => c.once('exit', r)); clearTimeout(late); };
  const swap = async () => {
    await new Promise((r) => setTimeout(r, Math.max(0, child.since + times.proveMs - Date.now())));   // one still starting has nothing ready to put anything away
    if (ending) return;
    await end(child); if (!ending) start();
  };
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { if (ending) return; ending = true; await end(child); fs.rmSync(hold, { force: true }); exit(0); });   // stopped for good: what was in memory only does not stay on the disk
  start();
  const look = async () => {
    fs.mkdirSync(code, { recursive: true }); if (code !== root) fs.writeFileSync(path.join(code, 'OURS'), 'Foldbase keeps its newest version here.\n');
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
