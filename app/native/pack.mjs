// pack.mjs: an installed Elinor made into a download place: node app/native/pack.mjs <a COPY of an install, started once> <out>.
// Only named things go: program files git tracks (no tests, no evals, no notes), her language data, what was compiled from it, and the licences. No log, no home, no kept record.
// Each file is cut into pieces of at most PIECE, pressed with gzip and named by what it holds, so a download stopped anywhere goes on from the last whole piece. Every file is scanned first: a path or a name of the maker's computer stops the packing.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import os from 'node:os'; import { createHash } from 'node:crypto'; import { execFileSync } from 'node:child_process'; import { pathToFileURL } from 'node:url';
import { PORT } from './store.mjs';
import { SIZES, inSize } from './sizes.mjs';
import { cut } from './cut-dictionary.mjs';
export const PIECE = 8 << 20;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const NOT_CODE = /(^|\/)(\.github|eval|evals|experiments|tests?|fixtures|demo|docs)\/|\.test\.|\.(md|py|pyc|html|pdf|wav|mid|png|jpg)$|STAMP|PREREG|RESULT/i, KEEP = /(^|\/)(LICEN[CS]E[^/]*|NOTICE[^/]*)$|^app\/elinor\/chat\/[^/]+\.html$/;   // the chat's own page is part of the program
// of the library: the program files she runs and the tables she reads with no library on the device
const LIBRARY = /^(LICENSE|DATA-LICENCES\.tsv|holon\.json|antistrauss-physics\.txt|(scripts\/(library|wiktionary)|native|identity\/givers|derived-priors\/(reader-held-back|identity-priors|case-priors))\/)/;
// old workshop programs of the library that she does not run
const WORKSHOP = /Zenodotus\/native\/organs\/(language-training\.js|school-runner\.mjs|ground-cite\.js)$/;
// held in the library but not cleared to be given out (derived-priors/reader-held-back/README.md)
const NOT_CLEARED = /derived-priors\/reader-held-back\/marker-table-(gle|man|mlt|pan|pbu|ron)\.json$/;
const DATA = ['data/hyperlexicon', 'data/priors', 'data/story-books', 'data/overviews', 'wiktionary', 'run/derived'];   // not run/pieces: what stands there is made again for every new log (pharos lib/pieces.mjs)
// what the instance's own start wrote, in which its folder is named
const SETTINGS = ['run/config.json', 'run/offers.json', 'run/parts-env.json'];
// of this repo: her chat and what it is made with; of the map and of Heimdall, what a chat runs
const DOOR = /^(LICENSE|app\/(elinor\/|tabular\.mjs$|styles\/00-tokens\.css$))/;
// her reading data goes only where the very bytes are already in a release of the library: an install may hold a reader its owner may use and not give out (data/reader-shipped/README.txt). The releases' own lists lie beside the notice and beside the data
const PAPER = /^data\/priors\/(MANIFEST|NOTICE|SHA256SUMS)[^/]*$/;
export function published(inst, notice) {
  const ours = path.join(inst, 'data/priors'), from = [...fs.readdirSync(path.dirname(notice)).filter((f) => /^(MANIFEST\.json|SHA256SUMS.*|assets\.tsv)$/.test(f)).map((f) => path.join(path.dirname(notice), f)), ...fs.readdirSync(ours).filter((f) => f.startsWith('SHA256SUMS')).map((f) => path.join(ours, f))];
  return new Set(from.flatMap((f) => fs.readFileSync(f, 'utf8').match(/\b[0-9a-f]{64}\b/g) ?? []));
}
/** the index made from a reader carries its size and time in its name: one made from another reader than the one here is left behind */
export const ofThisReader = (inst, name) => { const m = /^(ud-parser-.*\.json\.gz)\.(\d+)-(\d+)\.ud-index-/.exec(name); if (!m) return true; const f = path.join(inst, 'data/priors', m[1]); if (!fs.existsSync(f)) return false; const t = fs.statSync(f); return t.size === +m[2] && Math.trunc(t.mtimeMs) === +m[3]; };
// of the maker of things, only what a chat runs: its repo is private, so nothing else of it goes out
const MAKES = /^(LICENSE|NOTICE|instance\.json$|instance\/|lib\/|modules\/(meaning|overviews|research|story|wikidata)\/)/;
// the maker's own computer and person: a home folder, or whatever the maker names in PACK_REFUSE (words split by commas)
const refused = () => [os.homedir(), '/Users/' + os.userInfo().username, ...(process.env.PACK_REFUSE ?? '').split(',').filter(Boolean)].map((t) => Buffer.from(t));

// the dictionary's pack names the file on the maker's disk it was built from: the same number of bytes, saying nothing of the disk
export const scrubbed = (p, b) => { if (!p.endsWith('.pack')) return b; const at = b.indexOf('"source":"/'); if (at < 0) return b; const from = at + 10, to = b.indexOf('"', from), out = Buffer.from(b); out.write('Wiktionary'.padEnd(to - from), from, 'latin1'); return out; };

export function list(inst) {
  const out = [], tracked = (dir) => execFileSync('git', ['-C', path.join(inst, dir), 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
  const code = (dir, only) => { for (const f of tracked(dir)) if ((!only || only.test(f)) && (KEEP.test(f) || !NOT_CODE.test(f)) && !NOT_CLEARED.test(f) && !WORKSHOP.test(`${dir}/${f}`)) out.push(dir === '.' ? f : `${dir}/${f}`); };
  if (fs.existsSync(path.join(inst, '.git'))) code('.'); for (const p of ['Panini', 'khora', 'janus', 'penelope', 'pharos', 'heimdall', 'scores-patch-points']) code(`parts/${p}`); code('parts/tekne', MAKES); code('parts/Foldbase', DOOR); code('parts/Zenodotus', LIBRARY);
  const walk = (d) => { for (const e of fs.readdirSync(path.join(inst, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) walk(p); else if (e.isFile() && !/\.(py|pid|part)$/.test(p)) out.push(p); } };
  DATA.filter((d) => fs.existsSync(path.join(inst, d))).forEach(walk);
  const compiled = 'home/.khora/compiled'; if (fs.existsSync(path.join(inst, compiled))) for (const f of fs.readdirSync(path.join(inst, compiled))) if (/^(language-loop-counts|letters|word-weights|ud-parser-[^/]*\.ud-index-\d)/.test(f) && ofThisReader(inst, f)) out.push(`${compiled}/${f}`);
  return out.filter((p) => fs.existsSync(path.join(inst, p)) && fs.statSync(path.join(inst, p)).isFile());
}

export function pack(inst, out, { level = 9, say = () => {}, priorsNotice = null, sizes = null, usual = 'medium' } = {}) {
  const env0 = JSON.parse(fs.readFileSync(path.join(inst, 'run/env.json'), 'utf8')); if (!env0.PANINI_HOME.startsWith(inst)) throw new Error('run/env.json names another folder: start the copy first');
  const moved = (v) => v.replaceAll(pathToFileURL(inst).href, 'file:///inst').replaceAll(inst, '/inst').replace(/http:\/\/127\.0\.0\.1:\d+/g, `http://127.0.0.1:${PORT}`);
  const given = priorsNotice && fs.existsSync(path.join(inst, 'data/priors')) ? published(inst, priorsNotice) : null, words = refused(), files = {}, seen = new Set(), sizeOf = new Map(); let raw = 0, packed = 0;
  fs.mkdirSync(path.join(out, 'p'), { recursive: true });
  const put = (p, bytes, time) => {
    const bad = words.find((w) => bytes.includes(w)); if (bad) throw new Error(`${p} holds “${bad}”: not packed`);
    const pieces = [];
    for (let at = 0; at < bytes.length; at += PIECE) {
      const b = bytes.subarray(at, at + PIECE), z = zlib.gzipSync(b, { level }), name = sha(z).slice(0, 40);
      if (!seen.has(name)) { seen.add(name); fs.writeFileSync(path.join(out, 'p', name + '.gz'), z); packed += z.length; sizeOf.set(name, z.length); }
      pieces.push(name);
    }
    files['/inst/' + p] = { size: bytes.length, time, pieces }; raw += bytes.length;
  };
  const all = list(inst), want = sizes ?? Object.keys(SIZES); let n = 0;
  for (const p of all) { if (!want.some((z) => inSize(z, p))) continue; if (/\.pack$/.test(p) && !want.includes('full')) continue; if (given && p.startsWith('data/priors/') && !PAPER.test(p) && !given.has(sha(fs.readFileSync(path.join(inst, p))))) throw new Error(`${p} is in no release of the library: not packed`); put(p, scrubbed(p, fs.readFileSync(path.join(inst, p))), fs.statSync(path.join(inst, p)).mtimeMs); if (++n % 200 === 0) say(n, all.length); }
  const ours = fs.readFileSync(new URL('./NOTICE-DOWNLOAD.md', import.meta.url)); put('NOTICE-DOWNLOAD.md', ours, 0); fs.writeFileSync(path.join(out, 'NOTICE.md'), ours);
  if (priorsNotice) put('data/priors/NOTICE-priors-v1.md', fs.readFileSync(priorsNotice), 0);
  put('run/env.json', Buffer.from(moved(JSON.stringify(env0))), 0);
  for (const f of SETTINGS) if (fs.existsSync(path.join(inst, f))) put(f, Buffer.from(moved(fs.readFileSync(path.join(inst, f), 'utf8'))), 0);
  put('run/instance.json', fs.readFileSync(path.join(inst, 'run/instance.json')), 0);
  // one list for each size. The dictionary of a smaller size is its own file under the same name, cut by language
  const pack_ = all.find((p) => /\.pack$/.test(p)), made = {}, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'elinor-pack-'));
  try {
    for (const z of want) {
      let mine = Object.entries(files).filter(([p]) => inSize(z, p.slice(6)));
      if (pack_ && SIZES[z].dictionary) { const f = path.join(tmp, z); cut(path.join(inst, pack_), f, SIZES[z].dictionary); const whole = files['/inst/' + pack_]; put(pack_, scrubbed(pack_, fs.readFileSync(f)), fs.statSync(path.join(inst, pack_)).mtimeMs); mine = [...mine.filter(([p]) => p !== '/inst/' + pack_), ['/inst/' + pack_, files['/inst/' + pack_]]]; if (whole) files['/inst/' + pack_] = whole; else delete files['/inst/' + pack_]; fs.rmSync(f); }
      const F = Object.fromEntries(mine.sort((a, b) => (a[0] < b[0] ? -1 : 1))), names = new Set(mine.flatMap(([, f]) => f.pieces)), version = sha(JSON.stringify(F)).slice(0, 16);
      made[z] = { version, name: SIZES[z].name, says: SIZES[z].says, bytes: mine.reduce((s, [, f]) => s + f.size, 0), packed: [...names].reduce((s, x) => s + sizeOf.get(x), 0) };
      fs.writeFileSync(path.join(out, `manifest-${z}.json`), JSON.stringify({ version, v: 2, size: z, piece: PIECE, bytes: made[z].bytes, packed: made[z].packed, files: F }));
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  // manifest.json is the size somebody gets who does not choose
  const first = want.includes(usual) ? usual : want[0]; fs.copyFileSync(path.join(out, `manifest-${first}.json`), path.join(out, 'manifest.json'));
  const parts = JSON.parse(fs.readFileSync(path.join(inst, 'run/instance.json'), 'utf8')).parts ?? {}; fs.writeFileSync(path.join(out, 'sizes.json'), JSON.stringify({ usual: first, parts: Object.fromEntries(Object.entries(parts).filter(([k]) => !k.endsWith('.changed'))), sizes: made }, null, 1));
  return { ...made[first], files: JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8')).files, sizes: made, all: packed };
}
if (process.argv[1] && fs.existsSync(process.argv[1]) && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const [inst, out, priorsNotice, sizes] = process.argv.slice(2); if (!inst || !out || !priorsNotice) { console.error('node app/native/pack.mjs <instance copy> <out> <NOTICE.md of the priors-v1 release> [small,medium,full]'); process.exit(2); }
  const m = pack(fs.realpathSync(inst), path.resolve(out), { priorsNotice, sizes: sizes?.split(',') ?? null, level: +(process.env.LEVEL ?? 9), say: (n, of) => process.stdout.write(`${n}/${of} `) });
  for (const [z, s] of Object.entries(m.sizes)) console.log(`\n${z}: ${(s.packed / 1e6).toFixed(0)} MB to fetch, ${(s.bytes / 1e6).toFixed(0)} MB on the device`);
  console.log(`all sizes together: ${(m.all / 1e6).toFixed(0)} MB`);
}
