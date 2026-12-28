// edit.mjs: an edit on a drive is a small recipe file; the finished media is folded from it by whoever watches the instance's shared pharos log (Proteus does video with sound). Nothing here renders,
// and no other repo is imported or called: the edit is woven on the log as `placement` entries, and what comes of it (`vfile`, or `vfile-refused`) is read back off the log.
//   recipe (name.fold.json): { "fold": 1, "clips": [ { "file": "a.mov", "from": 1.5, "to": 4 } ] }     files are beside the recipe; times in seconds, one after the other
//   Handed by whoever runs this, with no default (their own names, so nothing else that reads PHAROS is moved):  FOLD_LOG_LIB  the log library's file   FOLD_LOG  the shared log's folder   PROTEUS_DOOR  where folded files are served
//   On a Mac, tools/fold-service.mjs sets them at login and keeps Proteus watching.
// The log is plain on this computer: it holds the names and places of the files an edit uses, not their bytes. Typed gaps: pictures, documents and sound alone have no fold here yet.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

export const isRecipe = (name) => name.toLowerCase().endsWith('.fold.json');
const PICTURE = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'mxf', 'avi', 'mts'];
const no = (m) => { throw new Error(m); };
export function checkRecipe(r) {
  if (!r || r.fold !== 1 || !Array.isArray(r.clips) || !r.clips.length) no('a recipe is { "fold": 1, "clips": [ … ] }');
  return r.clips.map((c) => {
    if (typeof c.file !== 'string' || !c.file || c.file.startsWith('/') || c.file.split('/').includes('..')) no(`a clip names a file beside the recipe: ${c.file}`);
    if (!PICTURE.includes(c.file.slice(c.file.lastIndexOf('.') + 1).toLowerCase())) no(`${c.file}: only video can be folded so far`);
    if (!(Number.isFinite(c.from) && c.from >= 0 && Number.isFinite(c.to) && c.to > c.from)) no(`${c.file}: say "from" and "to" in seconds, the end after the start`);
    return { file: c.file, from: c.from, to: c.to };
  });
}

/** where the log and the door are, or a refusal that says how to give them */
export function handed(env = process.env) {
  const missing = ['FOLD_LOG_LIB', 'FOLD_LOG', 'PROTEUS_DOOR'].filter((k) => !env[k]); if (missing.length) no(`folding needs a shared pharos log and Proteus watching it: start it with ${missing.join(', ')} set`);
  return { lib: env.FOLD_LOG_LIB, dir: path.resolve(env.FOLD_LOG), door: env.PROTEUS_DOOR.endsWith('/') ? env.PROTEUS_DOOR.slice(0, -1) : env.PROTEUS_DOOR };
}

/** weave the edit (only if it differs from what stands) and wait for what Proteus says of it -> { url, recipe } */
export async function fold(recipe, { folder, project, sequence }, { lib, dir, door }, { wait = 600000, every = 150, P = null } = {}) {
  const clips = checkRecipe(recipe); P ||= await import(pathToFileURL(path.resolve(lib)).href);
  const name = path.basename(dir), h = P.open(name, { dir, writer: 'hyphae' }), read = () => P.open(name, { dir, writer: 'hyphae-reader', frame: false }), all = (kind) => P.fold(read(), { kind }).entries;
  if (!P.ground(h).kinds.some((k) => k.name === 'placement')) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:placement', body: { name: 'placement', cell: 'INS·Figure' }, basis: {} });
  let at = 0; const want = clips.map((c, i) => { const s = at; at += c.to - c.from; return { project, sequence, track: 'V1', s, e: at, in: c.from, out: c.to, clip: String(i), source: c.file, path: path.join(folder, c.file) }; });
  const mine = () => all('placement').filter((e) => e.body?.project === project && e.body?.sequence === sequence), stands = mine(), key = (b) => JSON.stringify([b.s, b.e, b.in, b.out, b.clip, b.path]);
  let ids = stands.map((e) => e.id);
  const of = (kind, l) => all(kind).filter((e) => e.body?.project === project && e.body?.sequence === sequence && l.some((id) => e.of?.includes(id))), failed = ids.length && !of('vfile', ids).length && of('vfile-refused', ids).length;   // it failed before (a drive not there, say): ask again
  if (failed || stands.map((e) => key(e.body)).sort().join() !== want.map(key).sort().join()) {
    if (ids.length) P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: `retract:${ids[0].slice(0, 16)}`, body: { why: 'the edit changed' }, of: ids, basis: {} });
    ids = want.map((body) => P.weave(h, { cell: 'INS·Figure', kind: 'placement', addr: `placement:${project}:${sequence}:${body.clip}`, body, of: [], basis: {} }).id);
  }
  const ours = (e) => e.body?.project === project && e.body?.sequence === sequence && ids.some((id) => e.of?.includes(id));
  for (const until = Date.now() + wait; Date.now() < until; await new Promise((r) => setTimeout(r, every))) {
    const made = all('vfile').filter(ours).at(-1); if (made) return { url: `${door}/v/${made.body.recipe.slice(0, 16)}.mp4`, recipe: made.body.recipe };
    const refused = all('vfile-refused').filter(ours).at(-1); if (refused) no(`it could not be folded: ${refused.body.why}`);
  }
  return no('nothing took up the edit: is Proteus watching this log? (proteus watch --pharos <the same folder>)');
}

/** the same, on a thread of its own: the log may lie on a disk that this very program is serving, and the log library reads it with calls that wait. On this thread the serving goes on */
export const foldApart = (recipe, at, door, how = {}) => new Promise((ok, fail) => {
  const w = new Worker(new URL(import.meta.url), { workerData: { eoFold: [recipe, at, door, how] } });
  w.once('message', (m) => { if (m.error) fail(new Error(m.error)); else ok(m.made); w.terminate(); }); w.once('error', fail); w.once('exit', () => fail(new Error('the fold stopped')));
});
if (!isMainThread && workerData?.eoFold) fold(...workerData.eoFold).then((made) => parentPort.postMessage({ made }), (e) => parentPort.postMessage({ error: e.message }));
