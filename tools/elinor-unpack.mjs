// elinor-unpack.mjs: a download place (made by app/native/pack.mjs) laid out as a folder Node runs: node tools/elinor-unpack.mjs <folder or address of the place> <new folder> [small|medium|full]
// The same pieces the page fetches, each checked against its name. What is there already with the same size and time is not fetched again. Then: node tools/elinor-unpack.mjs --run <folder> [port]
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { createHash } from 'node:crypto'; import { spawn } from 'node:child_process'; import { pathToFileURL } from 'node:url';
const SETTINGS = ['run/env.json', 'run/config.json', 'run/offers.json', 'run/parts-env.json'];
export async function unpack(from, to, size = null, say = () => {}) {
  const far = /^https?:/.test(from), get = async (p) => { if (!far) return fs.readFileSync(path.join(from, p)); const r = await fetch(new URL(p, from.replace(/\/?$/, '/'))); if (!r.ok) throw new Error(`${p}: the place answered ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
  const m = JSON.parse(await get(size ? `manifest-${size}.json` : 'manifest.json')), all = Object.entries(m.files); let n = 0, done = 0;
  const one = async ([p, f]) => {
    const rel = p.replace(/^\/inst\//, ''), at = path.join(to, rel); if (path.relative(to, at).startsWith('..')) throw new Error(`${p} lies outside the folder`);
    const s = fs.statSync(at, { throwIfNoEntry: false }); if (!SETTINGS.includes(rel) && s?.size === f.size && f.time && Math.trunc(s.mtimeMs) === Math.trunc(f.time)) return;
    fs.mkdirSync(path.dirname(at), { recursive: true }); const fd = fs.openSync(at + '.part', 'w');
    for (const name of f.pieces) { const z = await get(`p/${name}.gz`); if (!createHash('sha256').update(z).digest('hex').startsWith(name)) throw new Error(`${p}: a piece came wrong`); const b = zlib.gunzipSync(z); fs.writeSync(fd, b); done += b.length; }
    fs.closeSync(fd); if (fs.statSync(at + '.part').size !== f.size) throw new Error(`${p}: not all of it came`); if (f.time) fs.utimesSync(at + '.part', f.time / 1000, f.time / 1000); fs.renameSync(at + '.part', at); if (++n % 200 === 0) say(n, all.length);
  };
  let next = 0; await Promise.all(Array.from({ length: far ? 6 : 1 }, async () => { while (next < all.length) await one(all[next++]); }));
  for (const f of SETTINGS) { const at = path.join(to, f); if (fs.existsSync(at)) fs.writeFileSync(at, fs.readFileSync(at, 'utf8').replaceAll('file:///inst', pathToFileURL(to).href).replaceAll('"/inst', `"${to}`).replace(/(?<=[:,= ])\/inst(?=\/)/g, to)); }
  return { version: m.version, files: all.length, fetched: done };
}
/** her dictionary's door and her chat, on this computer only. Resolves when both can be asked */
export async function run(to, port = 8797, door = port + 1) {
  for (const f of SETTINGS) { const at = path.join(to, f); if (fs.existsSync(at)) fs.writeFileSync(at, fs.readFileSync(at, 'utf8').replace(/http:\/\/127\.0\.0\.1:\d+/g, `http://127.0.0.1:${door}`)); }   // where the dictionary is asked: a number of its own for each folder
  const env = { ...process.env, ...JSON.parse(fs.readFileSync(path.join(to, 'run/env.json'), 'utf8')), HOME: path.join(to, 'home'), ELINOR_DOOR: `http://127.0.0.1:${door}`, INSTANCE_ROOT: to, KHORA_COMPILED_DIR: path.join(to, 'home/.khora/compiled'), ELINOR_WARM: process.env.ELINOR_WARM ?? '0' }; for (const d of ['home', 'run/hub/chatter', 'run/own']) fs.mkdirSync(path.join(to, d), { recursive: true });
  const go = (name, ...a) => { const log = fs.openSync(path.join(to, `run/${name}.log`), 'a'); return spawn(process.execPath, a, { cwd: to, env, stdio: ['ignore', log, log] }); };
  const all = [go('door', 'parts/janus/native/organs/hyperlexicon/door.mjs', '--bin', 'data/hyperlexicon', '--layer', 'wiktionary/layer.jsonl', '--port', String(door)), go('chat', 'parts/Foldbase/app/elinor/chat/chat.mjs', String(port))], close = () => all.forEach((p) => p.kill());
  const up = async (at) => { for (const end = Date.now() + 180000; Date.now() < end; await new Promise((ok) => setTimeout(ok, 200))) { if (all.some((p) => p.exitCode !== null)) break; if (await fetch(at).then(() => true, () => false)) return; } close(); throw new Error(`${at} did not open: see ${to}/run/*.log`); };
  await up(`http://127.0.0.1:${door}/`); await up(`http://127.0.0.1:${port}/`); return { at: `http://127.0.0.1:${port}/`, close };
}
if (process.argv[1] && fs.existsSync(process.argv[1]) && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const [a, b, c] = process.argv.slice(2); if (!b) { console.error('node tools/elinor-unpack.mjs <place> <folder> [size]   |   --run <folder> [port]'); process.exit(2); }
  if (a === '--run') { const r = await run(path.resolve(b), +(c ?? 8797)); console.log('Elinor: ' + r.at); for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { r.close(); process.exit(0); }); }
  else { const r = await unpack(a, path.resolve(b), c, (n, of) => process.stdout.write(`${n}/${of} `)); console.log(`\n${r.version}: ${r.files} files, ${(r.fetched / 1e6).toFixed(0)} MB laid out`); }
}
