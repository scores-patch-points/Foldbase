// elinor-follow.mjs: the page /elinor/ kept at the latest Elinor that works. node tools/elinor-follow.mjs --from <an installed Elinor> --published <folder> --work <folder> [--sizes small,medium] [--part name=folder] [--again] [--check]
//   1 the newest main of each part is looked up; the same as last time, and the run ends there   2 a fresh install is put together from them: no log, no talk, nothing anybody said   3 it is started once, so that what is slow to make is made here and not on
//   somebody's phone   4 it is packed (app/native/pack.mjs)   5 the page is used in a real Chrome with exactly those files (app/e2e/elinor-page.mjs)   6 only where all of that held does it take the place of the last one, which is kept as the one to go back to
// A newest that does not work changes nothing: what is given out stays the last that did, and failed.json names the parts it was made of.
// --from       only its data is read (dictionary, encyclopedia, reading data, settings): never its log, home, or what it was told
// --published  what the library's releases hold: MANIFEST.json and NOTICE.md of priors-v1, assets.tsv (every release file's sha256), and under files/ the published version of a reading file the install has another of
// --part       a part from a folder of its own, to try a change before it is on main. --check looks only whether there is something newer
// It publishes nothing. What it leaves in <work>/place is what the release `elinor-files` is made from (one tar of that folder; .github/workflows/pages.yml).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync, spawn, spawnSync } from 'node:child_process'; import { createHash } from 'node:crypto'; import { fileURLToPath } from 'node:url';
const HERE = path.dirname(path.dirname(fileURLToPath(import.meta.url))), arg = (n) => { const i = process.argv.indexOf('--' + n); return i < 0 ? null : process.argv[i + 1]; }, has = (n) => process.argv.includes('--' + n);
export const PARTS = ['Panini', 'Zenodotus', 'khora', 'janus', 'penelope', 'pharos', 'tekne', 'heimdall', 'scores-patch-points', 'Foldbase'], ORG = process.env.ELINOR_FROM ?? 'https://github.com/scores-patch-points';
const SAY = ['Mia is a baker.', 'Is Mia a baker?', 'Hi', 'What does harbor mean?', 'Who painted the Mona Lisa?', 'What is 7 times 8?'], DOOR = 11476, CHAT = 8876;
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }).trim(), json = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }, sha = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const copy = (a, b) => { fs.mkdirSync(path.dirname(b), { recursive: true }); execFileSync('cp', [process.platform === 'darwin' ? '-cRp' : '-Rp', a, b]); };   // on a Mac a copy takes no room until it is changed
const quiet = async () => { while (os.loadavg()[0] > 8) await new Promise((ok) => setTimeout(ok, 10000)); };

/** the newest commit of each part, or what the folder given for it holds */
export function newest(own = {}) { return Object.fromEntries(PARTS.map((p) => [p, own[p] ? git(own[p], 'rev-parse', 'HEAD') + (git(own[p], 'status', '--porcelain') ? '+' : '') : execFileSync('git', ['ls-remote', `${ORG}/${p}.git`, 'refs/heads/main'], { encoding: 'utf8' }).slice(0, 40)])); }

/** a fresh install in `inst`: the parts at those commits, the data of `from` */
export async function build({ from, inst, repos, parts, own = {}, published }) {
  const { published: known } = await import('../app/native/pack.mjs'); fs.rmSync(inst, { recursive: true, force: true }); fs.mkdirSync(path.join(inst, 'run'), { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(inst, '.metadata_never_index'), '');
  for (const p of PARTS) { const to = path.join(inst, 'parts', p); fs.mkdirSync(path.dirname(to), { recursive: true }); if (own[p]) { fs.symlinkSync(fs.realpathSync(own[p]), to); continue; }
    const r = path.join(repos, p); if (!fs.existsSync(r)) { fs.mkdirSync(repos, { recursive: true }); execFileSync('git', ['clone', '-q', '--depth', '1', `${ORG}/${p}.git`, r]); } git(r, 'fetch', '-q', '--depth', '1', 'origin', parts[p]); git(r, 'checkout', '-q', '-f', parts[p]); git(r, 'clean', '-fdxq'); copy(r, to); }
  for (const d of ['data/hyperlexicon', 'data/priors', 'data/story-books', 'data/overviews', 'wiktionary', 'run/derived', 'instance.config.json', 'lock.json', ...['config', 'offers', 'parts-env', 'env'].map((f) => `run/${f}.json`), 'run/kit.mjs']) if (fs.existsSync(path.join(from, d))) copy(path.join(from, d), path.join(inst, d));
  const old = json(path.join(from, 'run/env.json')).PHAROS.replace(/\/run\/.*$/, ''), door = json(path.join(from, 'run/config.json')).door;
  for (const f of ['config', 'offers', 'parts-env', 'env']) { const at = path.join(inst, `run/${f}.json`); if (fs.existsSync(at)) fs.writeFileSync(at, fs.readFileSync(at, 'utf8').replaceAll(old, inst).replaceAll(door, `http://127.0.0.1:${DOOR}`)); }
  const c = path.join(inst, 'run/config.json'); fs.writeFileSync(c, JSON.stringify({ ...json(c), web: 'never' }, null, 1));
  fs.writeFileSync(path.join(inst, 'run/instance.json'), JSON.stringify({ ...json(path.join(from, 'run/instance.json')), id: 'elinor-page', at: new Date().toISOString(), parts: { ...Object.fromEntries(Object.entries(json(path.join(from, 'run/instance.json')).parts).filter(([k]) => !PARTS.includes(k.replace('.changed', '')))), ...Object.fromEntries(PARTS.flatMap((p) => [[p, parts[p].slice(0, 40)], [`${p}.changed`, parts[p].endsWith('+') ? 'yes' : 'no']])) } }, null, 1));
  // a reading file that is in no release is replaced by the published one of that name, or left out
  const k = known(inst, path.join(published, 'NOTICE.md')), P = path.join(inst, 'data/priors'), out = []; for (const e of fs.readdirSync(P, { recursive: true, withFileTypes: true })) { const f = path.join(e.parentPath, e.name); if (!e.isFile() || /^(MANIFEST|NOTICE|SHA256SUMS)/.test(e.name) || k.has(sha(f))) continue; const ours = path.join(published, 'files', e.name); fs.rmSync(f); if (fs.existsSync(ours) && k.has(sha(ours))) copy(ours, f); else out.push(e.name); }
  return { leftOut: out };
}

/** started once under Node, a few things said, and every trace of that taken away: what stays is what was compiled */
export async function warm(inst) {
  fs.mkdirSync(path.join(inst, 'home'), { recursive: true }); fs.mkdirSync(path.join(inst, 'run/hub/chatter'), { recursive: true }); fs.mkdirSync(path.join(inst, 'run/own'), { recursive: true });
  const env = { PATH: process.env.PATH, LANG: 'en_US.UTF-8', HOME: path.join(inst, 'home'), ELINOR_DOOR: `http://127.0.0.1:${DOOR}`, INSTANCE_ROOT: inst, KHORA_COMPILED_DIR: path.join(inst, 'home/.khora/compiled') }, log = fs.openSync(path.join(inst, '..', 'warm.log'), 'w'), on = (...a) => spawn(process.execPath, a, { cwd: inst, env, stdio: ['ignore', log, log] });
  const kids = [on('parts/janus/native/organs/hyperlexicon/door.mjs', '--bin', 'data/hyperlexicon', '--layer', 'wiktionary/layer.jsonl', '--port', String(DOOR))], answers = [];
  try { await new Promise((ok) => setTimeout(ok, 3000)); kids.push(on('parts/Foldbase/app/elinor/chat/chat.mjs', String(CHAT))); const at = `http://127.0.0.1:${CHAT}/`; for (const end = Date.now() + 120000; ; await new Promise((ok) => setTimeout(ok, 500))) { if (await fetch(at).then((r) => r.ok, () => false)) break; if (Date.now() > end) throw new Error('the chat did not start under Node: see warm.log'); }
    for (const text of SAY) answers.push([text, await (await fetch(at + 'say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'warm', text, locale: 'en', quick: true, always: false }), signal: AbortSignal.timeout(300000) })).text()]); }
  finally { for (const c of kids) c.kill(); await new Promise((ok) => setTimeout(ok, 1500)); fs.closeSync(log); for (const d of ['run/hub', 'run/own', 'run/pieces']) fs.rmSync(path.join(inst, d), { recursive: true, force: true }); }
  return answers;
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const from = arg('from'), published = arg('published'), work = arg('work'), sizes = (arg('sizes') ?? 'small,medium').split(','); if (!from || !published || !work) { console.error('node tools/elinor-follow.mjs --from <an installed Elinor> --published <folder> --work <folder>'); process.exit(2); }
  const own = Object.fromEntries(process.argv.flatMap((a, i) => (a === '--part' ? [process.argv[i + 1].split(/=(.*)/s).slice(0, 2)] : []))), W = path.resolve(work), at = (...p) => path.join(W, ...p), say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a); fs.mkdirSync(W, { recursive: true, mode: 0o700 });
  const parts = newest(own), words = json(path.join(from, 'run/instance.json')).parts['wiktionary.pack'], key = JSON.stringify({ parts, words, sizes }), last = json(at('last.json'));
  if (key === last?.key && !has('again')) { say(last.good ? 'nothing newer' : 'nothing newer than what did not work'); process.exit(0); } if (has('check')) { say('there is something newer'); process.exit(0); }
  const end = (good, why, more = {}) => { fs.writeFileSync(at('last.json'), JSON.stringify({ key, good, why, at: new Date().toISOString(), parts, ...more }, null, 1)); if (!good) fs.writeFileSync(at('failed.json'), JSON.stringify({ why, parts, ...more }, null, 1)); say(good ? 'in place' : `NOT in place, the last one stays: ${why}`); process.exitCode = good ? 0 : 1; };
  try {
    await quiet(); const b = await build({ from: fs.realpathSync(from), inst: at('inst'), repos: at('repos'), parts, own, published: path.resolve(published) }); say('put together', b.leftOut.length ? `without ${b.leftOut.join(', ')}` : ''); await warm(at('inst')); say('started once');
    await quiet(); fs.rmSync(at('next'), { recursive: true, force: true }); execFileSync('nice', ['-n', '15', process.execPath, path.join(HERE, 'app/native/pack.mjs'), at('inst'), at('next'), path.join(path.resolve(published), 'NOTICE.md'), sizes.join(',')], { stdio: 'inherit' });
    const ran = {}; for (const z of sizes) { await quiet(); const r = spawnSync('nice', ['-n', '15', process.execPath, path.join(fs.realpathSync(at('inst', 'parts/Foldbase')), 'app/e2e/elinor-page.mjs')], { env: { ...process.env, PLACE: at('next'), SIZE: z }, encoding: 'utf8', maxBuffer: 1 << 26 }); process.stdout.write(r.stdout ?? ''); try { ran[z] = JSON.parse((r.stdout ?? '').trim().split('\n').at(-1)); } catch { ran[z] = { good: false, error: 'the check said nothing' }; } if (!ran[z].good) end(false, `${z}: ${ran[z].error ?? Object.entries(ran[z].held ?? {}).filter(([, v]) => v === false).map(([n]) => n).join('; ')}`, { ran }); if (!ran[z].good) break; }
    if (Object.values(ran).every((r) => r.good)) {
    fs.rmSync(at('before'), { recursive: true, force: true }); if (fs.existsSync(at('place'))) fs.renameSync(at('place'), at('before')); fs.renameSync(at('next'), at('place')); end(true, 'every size held', { ran }); }
  } catch (e) { end(false, String(e.message ?? e).slice(0, 400)); } finally { fs.rmSync(at('inst'), { recursive: true, force: true }); }
}
