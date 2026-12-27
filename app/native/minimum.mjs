// minimum.mjs: the least of an installed Elinor that still answers. PRE-REGISTERED (committed before any cut was run, 2026-12-27):
//   SAYINGS below, in this order, one talk, a fresh log each time.
//   A saying is ANSWERED under a cut when her reply is the same text as the full install's reply to it (progress lines left out). A cut is a saving only if every saying of EVERYDAY is answered
//   and the dictionary (hyperlexicon and Wiktionary) is there to answer: a cut that silences it is a FAIL, whatever the replies look like. `library` is allowed 100 s.
//   Recorded for each cut: answered, bytes on disk, peak memory of all her processes (the dictionary door among them), seconds until ready, seconds for the sayings.
// INSTANCE=<a COPY of an install that has started once> WORK=<empty folder on the same volume> node app/native/minimum.mjs [cut ...]     Never point it at the owner's own install.
import fs from 'node:fs'; import path from 'node:path'; import { spawn, execFileSync, execSync } from 'node:child_process'; import { createInterface } from 'node:readline';
export const EVERYDAY = ['Mia is a baker.', 'Is Mia a baker?', 'All bakers wake early.', 'Does Mia wake early?', 'What does harbor mean?', 'What does serendipity mean?', 'What is 7 times 8?', 'Thank you.'];
export const SAYINGS = [...EVERYDAY.map((t) => ['everyday', t]), ['story', 'Tell me a story.'], ['library', 'Who wrote Hamlet?']];

// ---- the runner ----
const INST = fs.realpathSync(process.env.INSTANCE), WORK = fs.realpathSync(process.env.WORK), PORT = process.env.PORT ?? '11476', DOOR = `http://127.0.0.1:${PORT}`;
if (/\/nexus\/elinor-whole$/.test(INST)) throw new Error('that is the install itself; give a copy');
const walk = (d, out = []) => { for (const e of fs.readdirSync(path.join(INST, d), { withFileTypes: true })) { const p = d ? `${d}/${e.name}` : e.name; if (e.name === '.git') continue; if (e.isDirectory()) walk(p, out); else if (e.isFile()) out.push(p); } return out; };
// the closed set: her own code (every part but the library's), and the data files a traced start and talk opened (NEEDED: a JSON list or object keyed by path, from a trace)
const needed = new Set(Object.keys(JSON.parse(fs.readFileSync(process.env.NEEDED, 'utf8'))));
const code = (p) => (!p.includes('/') && /\.(mjs|json|html)$/.test(p)) || (/^parts\/(Panini|janus|khora|penelope|pharos|tekne)\//.test(p) ) || /^run\/(env|instance)\.json$/.test(p) || /(^|\/)package\.json$/.test(p);
const base = [...new Set([...walk('').filter((p) => code(p)), ...[...needed].filter((p) => !p.startsWith('run/') && fs.existsSync(path.join(INST, p)))])];
const prior = (n) => (p) => p === `data/priors/${n}`, under = (d) => (p) => p.startsWith(d);
const noLib = under('data/library-index/'), also = (f) => (p) => noLib(p) || f(p);   // every cut after the second also leaves the library index out
const CUTS = { traced: () => false, 'no-library-index': under('data/library-index/'), 'no-library-index+lazy': under('data/library-index/'), 'no-stories': also(under('data/story-books/')), 'no-zenodotus': also(under('parts/Zenodotus/')),
  'no-hyperlexicon': also(under('data/hyperlexicon/')), 'no-wiktionary': also((p) => /wiktionary-slim.*\.pack$/.test(p)) };
for (const p of base) if (p.startsWith('data/priors/')) CUTS['without ' + p.slice(12)] = also(prior(p.slice(12)));
const rss = (roots) => { const rows = execSync('ps -axo pid=,ppid=,rss=', { encoding: 'utf8', maxBuffer: 1 << 26 }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number)); const all = new Set(roots); for (let n = 0; n !== all.size;) { n = all.size; for (const [p, q] of rows) if (all.has(q)) all.add(p); } return rows.reduce((s, [p, , r]) => s + (all.has(p) ? r : 0), 0) / 1024; };

async function run(name) {
  const full = name === 'full', dir = full ? INST : path.join(WORK, 'cut'), out = CUTS[name] ?? (() => false);
  let kept = null;
  if (!full) { fs.rmSync(dir, { recursive: true, force: true }); kept = base.filter((p) => !out(p)); for (const p of kept) { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.copyFileSync(path.join(INST, p), path.join(dir, p), fs.constants.COPYFILE_FICLONE); }
    for (const f of ['run/env.json']) fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(dir, f), 'utf8').replaceAll(INST, dir));
    if (name !== 'traced' && name !== 'no-library-index') { const c = path.join(dir, 'chat.mjs'), s = fs.readFileSync(c, 'utf8'), a = 'L = openLibrary(env.LIBRARY_INDEX, env.ZENODOTUS)'; if (s.includes(a)) fs.writeFileSync(c, s.replace(a, "L = fs.existsSync(path.join(env.LIBRARY_INDEX, 'texts.json')) ? openLibrary(env.LIBRARY_INDEX, env.ZENODOTUS) : null")); } }
  if (name.startsWith('english-wiktionary')) { const p = path.join(dir, kept.find((x) => /\.pack$/.test(x))); fs.rmSync(p); fs.copyFileSync(process.env.EN_PACK, p); }
  const bytes = full ? +execSync(`du -sk "${dir}"`).toString().split('\t')[0] * 1024 : kept.reduce((s, p) => s + fs.statSync(path.join(dir, p)).size, 0);
  fs.rmSync(path.join(dir, 'run/hub'), { recursive: true, force: true }); fs.mkdirSync(path.join(dir, 'run/hub/chatter'), { recursive: true });
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR ?? '/tmp', ELINOR_DOOR: DOOR, INSTANCE_ROOT: dir };
  const envf = path.join(dir, 'run/env.json'), ej = fs.readFileSync(envf, 'utf8'); fs.writeFileSync(envf, ej.replace(/"HL_DOOR": "[^"]*"/, `"HL_DOOR": "${DOOR}"`));
  const t0 = Date.now(), pids = []; let peak = 0, err = ''; const watch = setInterval(() => { peak = Math.max(peak, rss(pids)); }, 250);
  const door = spawn(process.execPath, [path.join(dir, 'parts/janus/native/organs/hyperlexicon/door.mjs'), '--bin', path.join(dir, 'data/hyperlexicon'), '--layer', path.join(dir, 'wiktionary/layer.jsonl'), '--port', PORT], { env, stdio: 'ignore' });
  let doorUp = false; for (let i = 0; i < 120 && !doorUp && door.exitCode === null; i++) { await new Promise((r) => setTimeout(r, 250)); doorUp = await fetch(DOOR + '/v1/hyperlexicon').then((r) => r.ok).catch(() => false); }
  if (doorUp) pids.push(door.pid);
  const chat = spawn(process.execPath, [path.join(dir, 'chat.mjs'), '--turns'], { env, stdio: ['pipe', 'pipe', 'pipe'] }); pids.push(chat.pid);
  chat.stderr.on('data', (d) => { err += d; }); chat.stdin.on('error', () => {});
  const replies = [], times = []; let ready = null, i = 0, t = t0, cur = [], timer;
  const say = () => { if (i >= SAYINGS.length) return chat.stdin.end(); const [kind, text] = SAYINGS[i]; timer = setTimeout(() => chat.kill(), kind === 'everyday' ? 120000 : 100000); chat.stdin.write(JSON.stringify({ id: 'm', text }) + '\n'); };
  for await (const l of createInterface({ input: chat.stdout })) { let x; try { x = JSON.parse(l); } catch { continue; }
    if (x.ready) { ready = (Date.now() - t0) / 1000; t = Date.now(); say(); } else if (x.end) { clearTimeout(timer); replies.push(cur); times.push((Date.now() - t) / 1000); t = Date.now(); cur = []; i++; say(); } else if (!x.looking && !x.reading) cur.push(x); }
  clearTimeout(timer); clearInterval(watch); door.kill(); await new Promise((r) => setTimeout(r, 800));
  const why = ready === null || replies.length < SAYINGS.length ? (err.split('\n').find((l) => /Error|refused|ENOENT/.test(l)) ?? err.slice(-200)).replaceAll(dir, '').slice(0, 220) : '';
  return { name, mb: Math.round(bytes / 1e6), peakMB: Math.round(peak), ready, sayings: times.reduce((a, b) => a + b, 0), doorUp, replies, why };
}
// EN_PACK: a Wiktionary pack cut to English, put in place of the pinned one for this cut (a measurement only: a cut dictionary is the owner's call)
if (process.env.EN_PACK) CUTS['english-wiktionary+no-library-index'] = also(() => false);
const resFile = path.join(WORK, 'results.json'), results = fs.existsSync(resFile) ? JSON.parse(fs.readFileSync(resFile, 'utf8')) : {};
const names = process.argv.slice(2).length ? process.argv.slice(2) : ['full', ...Object.keys(CUTS)];
for (const n of names) {
  const r = await run(n); results[n] = r; fs.writeFileSync(resFile, JSON.stringify(results, null, 1));
  const F = results.full, same = F ? r.replies.filter((x, i) => JSON.stringify(x) === JSON.stringify(F.replies[i])).length : NaN, every = F ? EVERYDAY.filter((_, i) => r.replies[i] && JSON.stringify(r.replies[i]) === JSON.stringify(F.replies[i])).length : NaN;
  console.log(`${n.padEnd(48)} ${String(r.mb).padStart(6)} MB  peak ${String(r.peakMB).padStart(5)} MB  ready ${r.ready ?? '-'} s  sayings ${r.sayings.toFixed(0)} s  everyday ${every}/${EVERYDAY.length}  all ${same}/${SAYINGS.length}  door ${r.doorUp ? 'up' : 'DOWN'} ${r.why}`);
}
fs.rmSync(path.join(WORK, 'cut'), { recursive: true, force: true });
