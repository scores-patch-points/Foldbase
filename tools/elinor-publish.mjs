// elinor-publish.mjs: what elinor-follow.mjs left in <work>/place, given out on foldbase.org/elinor. node tools/elinor-publish.mjs --work <folder> [--check]
//   1 the same as what the site serves, or what was already tried and did not hold there: the run ends   2 it is unpacked and looked through for this computer's own paths and every line of <work>/private.txt (which stays here); one found, and nothing is published
//   3 it is uploaded beside the release's file and only then takes its name (the last is kept as elinor-files-before.tar), so the site never builds without files   4 the site is built (.github/workflows/pages.yml)
//   5 the page is used over the network in a real Chrome (AT, app/e2e/elinor-page.mjs)   6 where that does not hold, the one before takes its place again and the site is built once more
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync, spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const HERE = path.dirname(path.dirname(fileURLToPath(import.meta.url))), arg = (n) => { const i = process.argv.indexOf('--' + n); return i < 0 ? null : process.argv[i + 1]; };
const REPO = process.env.ELINOR_REPO ?? 'scores-patch-points/Foldbase', SITE = process.env.ELINOR_SITE ?? 'https://foldbase.org/', TAG = 'elinor-files', NOW = 'elinor-files.tar', NEXT = 'elinor-files-next.tar', BEFORE = 'elinor-files-before.tar', MOST = 950e6;   // GitHub Pages: about 1 GB a site
const json = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }, run = (c, ...a) => execFileSync(c, a, { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** the renames, in order, that put `next` in the place of `now` (or, going back, `before`), given the files a release holds ([{ id, name }]): the one given out is without a name for one step only */
export function swap(held, comes = NEXT, leaves = BEFORE) {
  const of = (n) => held.find((a) => a.name === n)?.id, c = of(comes), now = of(NOW), old = of(leaves); if (!c) throw new Error(`the release has no ${comes}`);
  return [...(old && old !== c ? [['delete', old]] : []), ...(now ? [['name', now, leaves]] : []), ['name', c, NOW]];
}
/** the words that must not be in what is given out: this computer's home, its account's addresses */
export function own(env = {}) { const mail = env.mail ?? [], home = env.home ?? os.homedir(); return [...new Set([home, `/Users/${path.basename(home)}`, ...mail])].filter((w) => w && w.length > 5); }
/** the files under `dir` that hold one of `words` */
export function holding(dir, words) { const r = spawnSync('grep', ['-rlFi', '-a', ...words.flatMap((w) => ['-e', w]), dir], { encoding: 'utf8', maxBuffer: 1 << 26 }); if (r.status > 1 || r.status === null) throw new Error(`the look for private words failed: ${r.stderr}`); return r.stdout.split('\n').filter(Boolean); }

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const work = arg('work'); if (!work) { console.error('node tools/elinor-publish.mjs --work <folder>'); process.exit(2); }
  const at = (...p) => path.join(path.resolve(work), ...p), say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a), nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const served = async () => { const r = await fetch(new URL(`elinor-files/sizes.json?${Date.now()}`, SITE), { cache: 'no-store' }); return r.ok ? (await r.text()).trim() : ''; };
  const here = fs.readFileSync(at('place/sizes.json'), 'utf8').trim(), tried = json(at('published.json'));
  if ((await served()) === here) { say('the site has it already'); process.exit(0); } if (tried?.what === here && !tried.good) { say('it was tried and did not hold on the site:', tried.why); process.exit(0); } if (process.argv.includes('--check')) { say('there is something to publish'); process.exit(0); }
  const assets = () => JSON.parse(run('gh', 'api', `repos/${REPO}/releases/tags/${TAG}`)).assets.map(({ id, name, size }) => ({ id, name, size }));
  const take = (...a) => { for (const [what, id, name] of swap(assets(), ...a)) { if (what === 'delete') run('gh', 'api', '-X', 'DELETE', `repos/${REPO}/releases/assets/${id}`); else run('gh', 'api', '-X', 'PATCH', `repos/${REPO}/releases/assets/${id}`, '-f', `name=${name}`); } };
  const site = async (want) => { run('gh', 'workflow', 'run', 'pages.yml', '-R', REPO, '--ref', 'main'); for (const end = Date.now() + 30 * 60000; Date.now() < end; await nap(20000)) if ((await served().catch(() => '')) === want) return; throw new Error('the site did not change within 30 minutes'); };
  const end = (good, why, more = {}) => { fs.writeFileSync(at('published.json'), JSON.stringify({ what: here, good, why, at: new Date().toISOString(), ...more }, null, 1)); say(good ? 'published' : `NOT published: ${why}`); process.exitCode = good ? 0 : 1; };
  const look = path.join(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'elinor-look-')), 'x'), tar = at(NEXT);   /* not under this computer's home: unpacking writes the folder it unpacks to into three settings files */ let was = null;
  try {
    fs.rmSync(look, { recursive: true, force: true }); execFileSync(process.execPath, [path.join(HERE, 'tools/elinor-unpack.mjs'), at('place'), look], { stdio: 'ignore' });
    let mail = []; try { mail = fs.readFileSync(at('private.txt'), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean); } catch { /* none written down */ } const found = [...holding(look, own({ mail })), ...holding(at('place'), own({ mail }))]; fs.rmSync(look, { recursive: true, force: true });
    if (found.length) throw new Error(`this computer's own paths or addresses are in ${found.length} files, the first ${path.basename(found[0])}`);
    run('tar', '--no-xattrs', '-cf', tar, '-C', at('place'), '.'); const size = fs.statSync(tar).size; if (size > MOST) throw new Error(`${Math.round(size / 1e6)} MB is more than the site may hold`);
    say('uploading', Math.round(size / 1e6), 'MB'); run('gh', 'release', 'upload', TAG, tar, '--clobber', '-R', REPO); if (assets().find((a) => a.name === NEXT)?.size !== size) throw new Error('not all of it was uploaded');
    was = await served(); take(); await site(here); say('the site serves it');
    const r = spawnSync('nice', ['-n', '15', process.execPath, path.join(HERE, 'app/e2e/elinor-page.mjs')], { env: { ...process.env, AT: new URL('elinor/', SITE).href }, encoding: 'utf8', maxBuffer: 1 << 26 }); let ran; try { ran = JSON.parse(r.stdout.trim().split('\n').at(-1)); } catch { ran = { good: false, error: 'the check said nothing' }; }
    if (!ran.good) { const why = ran.error ?? Object.entries(ran.held ?? {}).filter(([, v]) => v === false).map(([n]) => n).join('; '); if (was) { take(BEFORE, NEXT); await site(was); } end(false, `${why}${was ? ' (the one before is back)' : ''}`, { ran }); } else end(true, ran.of, { ran });
  } catch (e) { end(false, String(e.stderr || e.message || e).slice(0, 400)); } finally { for (const f of [path.dirname(look), tar]) fs.rmSync(f, { recursive: true, force: true }); }
}
