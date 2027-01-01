// update.mjs: the local app updates itself from GitHub each time it is opened.
//
// What a person sees: they open Foldbase. If GitHub's main branch has moved since the copy on this computer was made, the copy is replaced with the new one, then Foldbase opens. If there is no
// network, or GitHub does not answer within a few seconds, or anything about the download looks wrong, nothing changes and the copy that was already here opens. An update never stops the app
// from opening, and never leaves it half replaced.
//
// How: ask GitHub for the newest commit id on main (one small request, no login: the repository is public), compare it with the id in VERSION, and only if they differ download that exact commit
// as an archive. The archive is checked before anything is replaced: every name inside must sit under the commit's own folder with no `..`, and every entry must be a plain file or folder (no
// links, so nothing in it can point outside). It is unpacked beside the app, must hold the files the app needs, and must pass a syntax check. Only then do `app` and `extension` change places with
// the new ones, by renaming, and the old ones stay as `app.prev` / `extension.prev`, so a copy that will not start can be put back (`--rollback`). A commit that was put back is remembered in BAD
// and not tried again until main moves on.
//
// Stopped in the middle (the computer switched off, the app ended): `.swapping` says that the folders were changing places, and the next run first finishes or undoes that (`recover`), before it
// asks anybody anything, so that also works with no network. A version that keeps failing is tried again ever less often (FAILED): the archive is large.
//
// What stays on this computer: `config.js` in the install folder (where this computer's routes are set) is copied into every new copy. Nothing else is carried over, and the person's data is not
// here at all: it lives in the browser window's own storage, which an update never touches.
//
// NOT covered (typed gap): nothing here proves who wrote the commit. Updating from GitHub trusts GitHub, the TLS connection and whoever can write to main; there is no signature check.
// Typed gap too: the waits and the size limit below are hand-set, not measured.
//
//   node update.mjs <install folder>            update if main moved; prints one line of JSON and always exits 0
//   node update.mjs <install folder> --rollback put the previous copy back
// Tests point it at a stand-in for GitHub with FOLDBASE_UPDATE_API, FOLDBASE_UPDATE_CODELOAD, FOLDBASE_UPDATE_REPO and FOLDBASE_UPDATE_BRANCH.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);

export const SOURCE = { repo: 'scores-patch-points/Foldbase', branch: 'main', api: 'https://api.github.com', codeload: 'https://codeload.github.com' };
export const LIMITS = { askMs: 4000, downloadMs: 120_000, archiveBytes: 300 * 1024 * 1024, staleLockMs: 15 * 60 * 1000 };   // typed gap: hand-set
const PARTS = ['app', 'extension', 'desktop'];   // desktop: the Electron app; its node_modules (Electron itself) is not in the archive and is kept across a swap
const NEEDED = ['app/engine.mjs', 'app/serve.mjs', 'app/index.html', 'extension/package.mjs'];
const AGENT = 'foldbase-local-app';
const isSha = (s) => /^[0-9a-f]{40}$/.test(s);   // regex-ok: a commit id, not language
const exists = (p) => fs.existsSync(p);
/** sha256 of a file, streamed so a large archive is never held in memory */
const hashFile = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256'), s = fs.createReadStream(file);
  s.on('error', reject); s.on('data', (c) => h.update(c)); s.on('end', () => resolve(h.digest('hex')));
});
/** does an updater source text export `name`? (text check, so checking never runs downloaded code) */
const offers = (src, name) => new RegExp(`\\bexport\\s+(?:async\\s+)?function\\s+${name}\\b|\\bexport\\s+(?:const|let|var)\\s+${name}\\b|\\bexport\\s*\\{[^}]*\\b${name}\\b`).test(src);   // regex-ok: updater exports, not language
const loopbackUrl = (url) => { try { const u = new URL(url); return (u.protocol === 'http:' || u.protocol === 'https:') && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname); } catch { return false; } };
const readTrim = (p) => (exists(p) ? fs.readFileSync(p, 'utf8').trim() : null);
const say = (e) => String((e && e.message) || e).split('\n')[0].slice(0, 200);

/** the newest commit id on the branch */
export async function latest(source = SOURCE, { fetch = globalThis.fetch, timeoutMs = LIMITS.askMs } = {}) {
  const res = await fetch(`${source.api}/repos/${source.repo}/commits/${source.branch}`, { headers: { accept: 'application/vnd.github.sha', 'user-agent': AGENT }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const sha = (await res.text()).trim();
  if (!isSha(sha)) throw new Error('GitHub did not answer with a commit id');
  return sha;
}

async function download(source, sha, file, { fetch, timeoutMs, maxBytes }) {
  const res = await fetch(`${source.codeload}/${source.repo}/tar.gz/${sha}`, { headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok || !res.body) throw new Error(`the download answered ${res.status}`);
  const body = Readable.fromWeb(res.body); let n = 0;
  body.on('data', (c) => { n += c.length; if (n > maxBytes) body.destroy(new Error('the archive is larger than allowed')); });
  await pipeline(body, fs.createWriteStream(file));
}

/** the archive may unpack only plain files and folders, all inside its own top folder */
async function inspect(file, top) {
  const big = { maxBuffer: 512 * 1024 * 1024 };
  const names = (await exec('tar', ['-tzf', file], big)).stdout.split('\n').filter(Boolean);
  if (!names.length) throw new Error('the archive is empty');
  for (const n of names) { const parts = n.split('/'); if (n.startsWith('/') || parts.includes('..') || parts[0] !== top) throw new Error(`the archive holds a name outside its own folder: ${n.slice(0, 80)}`); }
  for (const l of (await exec('tar', ['-tvzf', file], big)).stdout.split('\n').filter(Boolean)) if (l[0] !== '-' && l[0] !== 'd') throw new Error('the archive holds something that is not a plain file or a folder');
  return names;
}

async function smoke(stage) {
  for (const f of NEEDED) if (!exists(path.join(stage, f))) throw new Error(`the download has no ${f}`);
  for (const f of ['app/serve.mjs', 'app/engine.mjs']) await exec(process.execPath, ['--check', path.join(stage, f)]);
}

async function swap(dir, stage, sha) {
  // this computer's settings go with it into the new copy
  const own = path.join(dir, 'config.js'), old = path.join(dir, 'app', 'config.js'), keep = exists(own) ? own : exists(old) ? old : null;
  if (keep) await fsp.copyFile(keep, path.join(stage, 'app', 'config.js'));
  // the desktop app's Electron (node_modules) was installed once and is not in the archive: it is set aside and put back
  const deps = path.join(dir, 'desktop', 'node_modules'), depsAs = path.join(dir, '.desktop-node_modules.swap');
  if (exists(deps)) { await fsp.rm(depsAs, { recursive: true, force: true }); await fsp.rename(deps, depsAs); }
  const parts = PARTS.filter((p) => p !== 'desktop' || exists(path.join(stage, p)));   // an older archive may have no desktop/
  for (const p of parts) await fsp.rm(path.join(dir, `${p}.prev`), { recursive: true, force: true });
  const before = readTrim(path.join(dir, 'VERSION'));
  if (before) await fsp.writeFile(path.join(dir, 'VERSION.prev'), `${before}\n`); else await fsp.rm(path.join(dir, 'VERSION.prev'), { force: true });
  await put(dir, '.swapping', `${sha}\n`);
  try {
    for (const p of parts) {
      if (exists(path.join(dir, p))) await fsp.rename(path.join(dir, p), path.join(dir, `${p}.prev`));
      await fsp.rename(path.join(stage, p), path.join(dir, p));
    }
    await putDepsBack(dir);
    await put(dir, 'VERSION', `${sha}\n`);
  } catch (e) { await recover(dir); throw e; }
  await fsp.rm(path.join(dir, '.swapping'), { force: true });
}
/** written whole or not at all */
async function put(dir, name, text) { const tmp = path.join(dir, `.${name}.${process.pid}`); await fsp.writeFile(tmp, text); await fsp.rename(tmp, path.join(dir, name)); }
/** before desktop/ is taken out: what was installed in it once goes to the one that comes back */
async function depsAside(dir) {
  const deps = path.join(dir, 'desktop', 'node_modules'), depsAs = path.join(dir, '.desktop-node_modules.swap');
  if (exists(path.join(dir, 'desktop.prev')) && exists(deps) && !exists(depsAs)) await fsp.rename(deps, depsAs);
}
async function putDepsBack(dir) {
  const depsAs = path.join(dir, '.desktop-node_modules.swap'); if (!exists(depsAs) || !exists(path.join(dir, 'desktop'))) return;
  await fsp.rm(path.join(dir, 'desktop', 'node_modules'), { recursive: true, force: true }).catch(() => {}); await fsp.rename(depsAs, path.join(dir, 'desktop', 'node_modules')).catch(() => {});
}
/** finish or undo what an update or a rollback was cut off in. Every `.prev` that is there while `.swapping` is was made by that update. */
async function recover(dir) {
  const mark = path.join(dir, '.swapping'), [to, back] = (readTrim(mark) || '').split(' ');
  if (back) await goBack(dir, to);
  else if (to && to !== readTrim(path.join(dir, 'VERSION'))) {
    await depsAside(dir);
    for (const p of PARTS) if (exists(path.join(dir, `${p}.prev`))) { await fsp.rm(path.join(dir, p), { recursive: true, force: true }); await fsp.rename(path.join(dir, `${p}.prev`), path.join(dir, p)); }
    const was = readTrim(path.join(dir, 'VERSION.prev')); if (was) await put(dir, 'VERSION', `${was}\n`);
  }
  await putDepsBack(dir);
  await fsp.rm(mark, { force: true });
  // an older updater was cut off, and left no mark
  for (const p of PARTS) if (!exists(path.join(dir, p)) && exists(path.join(dir, `${p}.prev`))) await fsp.rename(path.join(dir, `${p}.prev`), path.join(dir, p));
}

/** keep the updater itself current: the new copy may carry a newer one */
async function selfUpdate(dir) {
  const fresh = path.join(dir, 'app', 'local', 'update.mjs'), mine = path.join(dir, 'update.mjs');
  if (!exists(fresh)) return false;
  const bytes = await fsp.readFile(fresh);
  if (exists(mine) && bytes.equals(await fsp.readFile(mine))) return false;
  // a syntax check is not enough: an empty or wrong file parses, and would end all later updates. It must offer what the launcher calls —
  // checked as text, and syntax-checked in a subprocess, so checking never executes the downloaded file.
  const src = bytes.toString('utf8');
  if (!offers(src, 'updateOnce') || !offers(src, 'rollback')) throw new Error('the new updater does not offer updateOnce and rollback');
  const tmp = `${mine}.${process.pid}.check.mjs`;
  try {
    await fsp.writeFile(tmp, bytes);
    await exec(process.execPath, ['--check', tmp]);
    await fsp.rename(tmp, mine);
  } catch (e) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw e; }
  return true;
}

/** one run at a time. The lock names its process: one whose process is gone (killed, or the computer was switched off) is taken over at once, else only after `staleMs` */
async function takeLock(dir, staleMs) {
  const lock = path.join(dir, '.update.lock');
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  for (let i = 0; i < 2; i++) {
    try { await fsp.mkdir(lock); await fsp.writeFile(path.join(lock, 'pid'), String(process.pid)).catch(() => {}); return lock; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let age, pid; try { age = Date.now() - fs.statSync(lock).mtimeMs; pid = Number(readTrim(path.join(lock, 'pid'))) || 0; } catch { continue; }
      if (age < staleMs && (!pid || alive(pid))) return null;
      // two may find it at once: it is moved aside, which only one can do, and looked at again there
      const aside = `${lock}.${process.pid}`; try { await fsp.rename(lock, aside); } catch { continue; }
      if ((Number(readTrim(path.join(aside, 'pid'))) || 0) !== pid) { await fsp.rename(aside, lock).catch(() => {}); return null; }
      await fsp.rm(aside, { recursive: true, force: true });
    }
  }
  return null;
}

const bads = (dir) => (readTrim(path.join(dir, 'BAD')) || '').split('\n').filter(Boolean);
/** a version that did not stay up is not tried again; the last few are remembered, because main may go back to one */
export async function markBad(dir, sha) { if (isSha(sha || '')) await put(dir, 'BAD', `${[sha, ...bads(dir).filter((x) => x !== sha)].slice(0, 20).join('\n')}\n`); }
export const isBad = (dir, sha) => bads(dir).includes(sha);

/** one update attempt. Always answers, never throws: { status: 'current' | 'updated' | 'offline' | 'failed' | 'skipped' | 'busy', from, to, why } */
export async function updateOnce({ dir, source = SOURCE, fetch = globalThis.fetch, limits = LIMITS, have: known } = {}) {
  await fsp.mkdir(dir, { recursive: true });
  const lock = await takeLock(dir, limits.staleLockMs);
  if (!lock) return { status: 'busy', why: 'another update is running' };
  await recover(dir).catch(() => {});
  const have = readTrim(path.join(dir, 'VERSION')) || known || null;   // `known`: what is running now, when it is not in this folder (stay.mjs)
  let sha = null, stage = null, archive = null;
  try {
    try { sha = await latest(source, { fetch, timeoutMs: limits.askMs }); } catch (e) { return { status: 'offline', from: have, why: say(e) }; }
    if (sha === have) { await selfUpdate(dir).catch(() => {}); return { status: 'current', from: have, to: sha }; }
    if (isBad(dir, sha)) return { status: 'skipped', from: have, to: sha, why: 'this version did not start last time; waiting for a newer one' };
    const [failed, times, at] = (readTrim(path.join(dir, 'FAILED')) || '').split(' ');
    if (failed === sha && times > 1 && Date.now() - at < Math.min(2 ** times * 10 * 60 * 1000, 24 * 3600 * 1000) && at <= Date.now()) return { status: 'skipped', from: have, to: sha, why: 'it could not be fetched; trying again later' };
    for (const f of await fsp.readdir(dir)) if (/^\.(stage|download)-/.test(f)) await fsp.rm(path.join(dir, f), { recursive: true, force: true });   // regex-ok: our own file names, left by a run that was killed
    stage = path.join(dir, `.stage-${sha.slice(0, 12)}`); archive = path.join(dir, `.download-${sha.slice(0, 12)}.tgz`);
    await fsp.rm(stage, { recursive: true, force: true }); await fsp.mkdir(stage, { recursive: true });
    const top = `${source.repo.split('/')[1]}-${sha}`;
    await download(source, sha, archive, { fetch, timeoutMs: limits.downloadMs, maxBytes: limits.archiveBytes });
    const archiveHash = await hashFile(archive);
    const names = await inspect(archive, top);
    if (await hashFile(archive) !== archiveHash) throw new Error('the downloaded archive changed before it was unpacked');
    // only the parts this archive really holds: an older one may have no desktop/, and tar fails on a name it was given that is not there
    const wanted = PARTS.map((p) => `${top}/${p}`).filter((n) => names.some((x) => x === n || x.startsWith(n + '/')));
    await exec('tar', ['-xzf', archive, '-C', stage, '--strip-components=1', '--no-same-owner', ...wanted]);
    await smoke(stage);
    await swap(dir, stage, sha);
    await selfUpdate(dir).catch(() => {});
    await fsp.rm(path.join(dir, 'FAILED'), { force: true });
    return { status: 'updated', from: have, to: sha };
  } catch (e) {
    const [failed, times] = (readTrim(path.join(dir, 'FAILED')) || '').split(' ');
    await put(dir, 'FAILED', `${sha} ${failed === sha ? Number(times) + 1 : 1} ${Date.now()}\n`).catch(() => {});
    return { status: 'failed', from: have, to: sha, why: say(e) };
  } finally {
    if (stage) await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
    if (archive) await fsp.rm(archive, { force: true }).catch(() => {});
    await fsp.rm(lock, { recursive: true, force: true }).catch(() => {});
  }
}

/** put the previous copy back, and remember the one taken out so it is not fetched again until main moves on */
export async function rollback(dir) {
  const had = PARTS.filter((p) => exists(path.join(dir, `${p}.prev`)));
  if (!had.length) return { status: 'nothing', why: 'there is no earlier copy' };
  const bad = readTrim(path.join(dir, 'VERSION'));
  if (bad) await markBad(dir, bad);
  await put(dir, '.swapping', `${bad || 'unknown'} back\n`);
  await goBack(dir, bad);
  await fsp.rm(path.join(dir, '.swapping'), { force: true });
  return { status: 'rolled back', from: bad, to: readTrim(path.join(dir, 'VERSION')) };
}
/** each step may be done already: it is also how a rollback that was cut off is finished */
async function goBack(dir, bad) {
  await depsAside(dir);
  for (const p of PARTS) {
    if (!exists(path.join(dir, `${p}.prev`))) continue;
    if (exists(path.join(dir, p))) { await fsp.rm(path.join(dir, `${p}.bad`), { recursive: true, force: true }); await fsp.rename(path.join(dir, p), path.join(dir, `${p}.bad`)); }
    await fsp.rename(path.join(dir, `${p}.prev`), path.join(dir, p));
  }
  await putDepsBack(dir);
  const prev = readTrim(path.join(dir, 'VERSION.prev'));
  if (prev && readTrim(path.join(dir, 'VERSION')) === bad) await put(dir, 'VERSION', `${prev}\n`);
}

export function sourceFromEnv(env) {
  // the test stand-in is local; honour overrides only when both addresses are loopback, never a remote mirror set by environment alone
  if (!loopbackUrl(env.FOLDBASE_UPDATE_API) || !loopbackUrl(env.FOLDBASE_UPDATE_CODELOAD)) return { ...SOURCE };
  return { repo: env.FOLDBASE_UPDATE_REPO || SOURCE.repo, branch: env.FOLDBASE_UPDATE_BRANCH || SOURCE.branch, api: env.FOLDBASE_UPDATE_API, codeload: env.FOLDBASE_UPDATE_CODELOAD };
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {   // real paths: the system may spell the same folder two ways (/var and /private/var)
  const dir = process.argv[2];
  if (!dir) { console.error('usage: node update.mjs <install folder> [--rollback]'); process.exit(0); }
  const asked = [];
  const result = process.argv.includes('--rollback') ? await rollback(dir).catch((e) => ({ status: 'failed', why: say(e) })) : await updateOnce({ dir, source: sourceFromEnv(process.env), fetch: (url, o) => { asked.push(new URL(url).hostname); return fetch(url, o); } });
  console.log(JSON.stringify({ ...result, ...(asked.length ? { asked } : {}) }));   // whom it asked, for Heimdall: it is over too soon to be seen running
  process.exit(0);
}
