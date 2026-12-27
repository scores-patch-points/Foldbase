// pack.mjs: an installed Elinor made into a download place's folder: node app/native/pack.mjs <a COPY of an install, started once> <out>. Only her own files go: no log, no home but what was compiled from them.
import fs from 'node:fs'; import path from 'node:path'; import {  } from 'node:child_process'; import { pathToFileURL } from 'node:url'; import { PORT } from './store.mjs';
export function pack(inst, out) {
  const env0 = JSON.parse(fs.readFileSync(path.join(inst, 'run/env.json'), 'utf8')); if (!env0.PANINI_HOME.startsWith(inst)) throw new Error('run/env.json names another folder: start the copy first');
  const files = {}, times = {};
  const add = (p, from = path.join(inst, p)) => { const to = path.join(out, 'f', p); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE); const st = fs.statSync(from); files['/inst/' + p] = st.size; times['/inst/' + p] = st.mtimeMs; };
  const walk = (d) => { if (!fs.existsSync(path.join(inst, d))) return; for (const e of fs.readdirSync(path.join(inst, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.name === '.git' || /^parts\/Zenodotus\/\d\d-/.test(p)) continue; if (e.isDirectory()) walk(p); else if (e.isFile()) add(p); } };
  for (const d of ['parts', 'data/hyperlexicon', 'data/priors', 'data/story-books', 'wiktionary', 'kept', 'home/.khora/compiled']) walk(d);
  for (const f of fs.readdirSync(inst)) if (/\.(mjs|json|html)$/.test(f)) add(f);
  add('run/instance.json');
  const env = Object.fromEntries(Object.entries(env0).map(([k, v]) => [k, String(v).replaceAll(pathToFileURL(inst).href, 'file:///inst').replaceAll(inst, '/inst').replace(/http:\/\/127\.0\.0\.1:\d+/, `http://127.0.0.1:${PORT}`)]));
  const envFile = path.join(out, 'f/run/env.json'); fs.writeFileSync(envFile, JSON.stringify(env)); files['/inst/run/env.json'] = fs.statSync(envFile).size;
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ files, times, env: {} }));
  return Object.values(files).reduce((a, b) => a + b, 0);
}
if (process.argv[1] && fs.existsSync(process.argv[1]) && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) { const [inst, out] = process.argv.slice(2); if (!inst || !out) { console.error('node app/native/pack.mjs <instance copy> <out>'); process.exit(2); } console.log(`${(pack(fs.realpathSync(inst), path.resolve(out)) / 1e6).toFixed(0)} MB in ${out}`); }
