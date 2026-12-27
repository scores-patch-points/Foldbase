// pack.mjs: an installed Elinor made into a download place: node app/native/pack.mjs <a COPY of an install, started once> <out>.
// Only named things go: program files git tracks (no tests, no evals, no notes), her language data, what was compiled from it, and the licences. No log, no home, no kept record.
// Each file is cut into pieces of at most PIECE, pressed with gzip and named by what it holds, so a download stopped anywhere goes on from the last whole piece. Every file is scanned first: a path or a name of the maker's computer stops the packing.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import os from 'node:os'; import { createHash } from 'node:crypto'; import { execFileSync } from 'node:child_process'; import { pathToFileURL } from 'node:url';
import { PORT } from './store.mjs';
export const PIECE = 8 << 20;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const NOT_CODE = /(^|\/)(\.github|eval|evals|experiments|tests?|fixtures|demo|docs)\/|\.test\.|\.(md|py|pyc|html|pdf|wav|mid|png|jpg)$|STAMP|PREREG|RESULT/i, KEEP = /(^|\/)(LICEN[CS]E[^/]*|NOTICE[^/]*)$/;
// of the library: the program files she runs and the tables she reads with no library on the device
const LIBRARY = /^(LICENSE|DATA-LICENCES\.tsv|holon\.json|antistrauss-physics\.txt|(scripts\/(library|wiktionary)|native|identity\/givers|derived-priors\/(reader-held-back|identity-priors|case-priors))\/)/;
// old workshop programs of the library that she does not run
const WORKSHOP = /Zenodotus\/native\/organs\/(language-training\.js|school-runner\.mjs|ground-cite\.js)$/;
// held in the library but not cleared to be given out (derived-priors/reader-held-back/README.md)
const NOT_CLEARED = /derived-priors\/reader-held-back\/marker-table-(gle|man|mlt|pan|pbu|ron)\.json$/;
const DATA = ['data/hyperlexicon', 'data/priors', 'data/story-books', 'wiktionary'];
// the maker's own computer and person: a home folder, or whatever the maker names in PACK_REFUSE (words split by commas)
const refused = () => [os.homedir(), '/Users/' + os.userInfo().username, ...(process.env.PACK_REFUSE ?? '').split(',').filter(Boolean)].map((t) => Buffer.from(t));

// the dictionary's pack names the file on the maker's disk it was built from: the same number of bytes, saying nothing of the disk
export const scrubbed = (p, b) => { if (!p.endsWith('.pack')) return b; const at = b.indexOf('"source":"/'); if (at < 0) return b; const from = at + 10, to = b.indexOf('"', from), out = Buffer.from(b); out.write('Wiktionary'.padEnd(to - from), from, 'latin1'); return out; };

export function list(inst) {
  const out = [], tracked = (dir) => execFileSync('git', ['-C', path.join(inst, dir), 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
  const code = (dir, only) => { for (const f of tracked(dir)) if ((!only || only.test(f)) && (KEEP.test(f) || !NOT_CODE.test(f)) && !NOT_CLEARED.test(f) && !WORKSHOP.test(`${dir}/${f}`)) out.push(dir === '.' ? f : `${dir}/${f}`); };
  code('.'); for (const p of ['Panini', 'khora', 'janus', 'penelope', 'pharos', 'tekne']) code(`parts/${p}`); code('parts/Zenodotus', LIBRARY);
  const walk = (d) => { for (const e of fs.readdirSync(path.join(inst, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) walk(p); else if (e.isFile() && !/\.py$/.test(p)) out.push(p); } };
  DATA.forEach(walk);
  const compiled = 'home/.khora/compiled'; if (fs.existsSync(path.join(inst, compiled))) for (const f of fs.readdirSync(path.join(inst, compiled))) if (/^(language-loop-counts|ud-parser-eng-ewt\..*\.ud-index-2)/.test(f)) out.push(`${compiled}/${f}`);
  return out.filter((p) => fs.existsSync(path.join(inst, p)) && fs.statSync(path.join(inst, p)).isFile());
}

export function pack(inst, out, { level = 9, say = () => {}, priorsNotice = null } = {}) {
  const env0 = JSON.parse(fs.readFileSync(path.join(inst, 'run/env.json'), 'utf8')); if (!env0.PANINI_HOME.startsWith(inst)) throw new Error('run/env.json names another folder: start the copy first');
  const env = Object.fromEntries(Object.entries(env0).map(([k, v]) => [k, String(v).replaceAll(pathToFileURL(inst).href, 'file:///inst').replaceAll(inst, '/inst').replace(/http:\/\/127\.0\.0\.1:\d+/, `http://127.0.0.1:${PORT}`)]));
  const words = refused(), files = {}, seen = new Set(); let raw = 0, packed = 0;
  fs.mkdirSync(path.join(out, 'p'), { recursive: true });
  const put = (p, bytes, time) => {
    const bad = words.find((w) => bytes.includes(w)); if (bad) throw new Error(`${p} holds “${bad}”: not packed`);
    const pieces = [];
    for (let at = 0; at < bytes.length; at += PIECE) {
      const b = bytes.subarray(at, at + PIECE), z = zlib.gzipSync(b, { level }), name = sha(z).slice(0, 40);
      if (!seen.has(name)) { seen.add(name); fs.writeFileSync(path.join(out, 'p', name + '.gz'), z); packed += z.length; }
      pieces.push(name);
    }
    files['/inst/' + p] = { size: bytes.length, time, pieces }; raw += bytes.length;
  };
  const all = list(inst); let n = 0;
  for (const p of all) { put(p, scrubbed(p, fs.readFileSync(path.join(inst, p))), fs.statSync(path.join(inst, p)).mtimeMs); if (++n % 200 === 0) say(n, all.length); }
  const ours = fs.readFileSync(new URL('./NOTICE-DOWNLOAD.md', import.meta.url)); put('NOTICE-DOWNLOAD.md', ours, 0); fs.writeFileSync(path.join(out, 'NOTICE.md'), ours);
  if (priorsNotice) put('data/priors/NOTICE-priors-v1.md', fs.readFileSync(priorsNotice), 0);
  put('run/env.json', Buffer.from(JSON.stringify(env)), 0);
  put('run/instance.json', fs.readFileSync(path.join(inst, 'run/instance.json')), 0);
  const body = { v: 2, piece: PIECE, bytes: raw, packed, files };
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ version: sha(JSON.stringify(files)).slice(0, 16), ...body }));
  return body;
}
if (process.argv[1] && fs.existsSync(process.argv[1]) && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const [inst, out, priorsNotice] = process.argv.slice(2); if (!inst || !out || !priorsNotice) { console.error('node app/native/pack.mjs <instance copy> <out> <NOTICE.md of the priors-v1 release>'); process.exit(2); }
  const m = pack(fs.realpathSync(inst), path.resolve(out), { priorsNotice, say: (n, of) => process.stdout.write(`${n}/${of} `) });
  console.log(`\n${Object.keys(m.files).length} files, ${(m.bytes / 1e6).toFixed(0)} MB; to fetch ${(m.packed / 1e6).toFixed(0)} MB`);
}
