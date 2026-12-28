// edit.mjs: an edit on a drive is a small recipe file; the finished file is folded from it by whoever watches the instance's shared pharos log (Proteus). Nothing here renders,
// and no other repo is imported or called: the edit is woven on the log as `placement` entries, and what comes of it (`vfile`, or `vfile-refused`) is read back off the log.
//   recipe (name.fold.json): { "fold": 1, "clips": [ { "file": "a.mov", "from": 1.5, "to": 4 } ], "sound": [ { "file": "m.wav", "from": 0, "to": 3, "at": 0 } ] }
//   Files are beside the recipe, one after the other. `from`/`to`: seconds for video and sound; for documents pages (pdf), rows (csv, xlsx) or lines and paragraphs (md, txt, docx), counted from 0, `to` not included, left out: the whole.
//     video, and pictures held as stills: mp4 (the camera's own bytes where the clips are alike and cut on whole frames, else rendered at full size)     `sound` lays a soundtrack under it, `at` seconds in
//     sound alone: wav      pdf: pdf      csv: csv, with any xlsx among them: xlsx      md, txt, docx: a Word document
//   Handed by whoever runs this, with no default (their own names, so nothing else that reads PHAROS is moved):  FOLD_LOG_LIB  the log library's file   FOLD_LOG  the shared log's folder   PROTEUS_DOOR  where folded files are served
//   On a Mac, tools/fold-service.mjs sets them at login and keeps Proteus watching.
// The log is plain: it holds the names and places of the files an edit uses, not their contents.
// Typed gaps: one edit is of one sort; of a spreadsheet the first sheet's values; of a Word file headings, lists, bold, italic, links and pictures.
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

export const isRecipe = (name) => name.toLowerCase().endsWith('.fold.json');
const KINDS = { video: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'mxf', 'avi', 'mts'], still: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff', 'gif'], sound: ['wav', 'mp3', 'm4a', 'aac', 'flac', 'aif', 'aiff', 'ogg'], pages: ['pdf'], rows: ['csv', 'xlsx'], words: ['md', 'txt', 'docx'] };
const DOCUMENT = { pages: 'P1', rows: 'S1', words: 'D1' };
const no = (m) => { throw new Error(m); };
const kindOf = (file) => { const e = file.slice(file.lastIndexOf('.') + 1).toLowerCase(); return Object.keys(KINDS).find((k) => KINDS[k].includes(e)) || no(`${file}: there is no fold for this kind of file`); };
const beside = (file) => (typeof file === 'string' && file && !file.startsWith('/') && !file.split('/').includes('..') ? file : no(`a clip names a file beside the recipe: ${file}`));
const seconds = (c, from) => (Number.isFinite(from) && from >= 0 && Number.isFinite(c.to) && c.to > from ? { file: c.file, from, to: c.to } : no(`${c.file}: say "from" and "to" in seconds, the end after the start`));

/** -> { kind: 'picture' | 'sound' | 'pages' | 'rows' | 'words', clips, under: the soundtrack } */
export function readRecipe(r) {
  if (!r || r.fold !== 1 || !Array.isArray(r.clips) || !r.clips.length) no('a recipe is { "fold": 1, "clips": [ … ] }');
  const kinds = new Set(), clips = r.clips.map((c) => {
    const k = kindOf(beside(c.file)); kinds.add(k === 'still' || k === 'video' ? 'picture' : k);
    if (DOCUMENT[k]) { for (const x of [c.from, c.to]) if (x !== undefined && !(Number.isInteger(x) && x >= 0)) no(`${c.file}: "from" and "to" are whole numbers, from 0`); if (c.to !== undefined && c.to <= (c.from || 0)) no(`${c.file}: the end comes after the start`); return { file: c.file, from: c.from, to: c.to }; }
    return seconds(c, k === 'still' ? c.from || 0 : c.from);
  });
  if (kinds.size > 1) no('one edit is video (with stills), sound alone, pages, rows or writing');
  const kind = [...kinds][0], under = (r.sound || []).map((c) => { if (!['sound', 'video'].includes(kindOf(beside(c.file)))) no(`${c.file} has no sound`); const at = c.at || 0; return Number.isFinite(at) && at >= 0 ? { ...seconds(c, c.from), at } : no(`${c.file}: "at" is where it starts, in seconds`); });
  if (under.length && kind !== 'picture') no('a soundtrack goes under video');
  return { kind, clips, under };
}
export const checkRecipe = (r) => readRecipe(r).clips;

/** where the log and the door are, or a refusal that says how to give them */
export function handed(env = process.env) {
  const missing = ['FOLD_LOG_LIB', 'FOLD_LOG', 'PROTEUS_DOOR'].filter((k) => !env[k]); if (missing.length) no(`folding needs a shared pharos log and Proteus watching it: start it with ${missing.join(', ')} set`);
  return { lib: env.FOLD_LOG_LIB, dir: path.resolve(env.FOLD_LOG), door: env.PROTEUS_DOOR.endsWith('/') ? env.PROTEUS_DOOR.slice(0, -1) : env.PROTEUS_DOOR };
}

/** weave the edit (only when it differs from what stands) and wait for what Proteus says of it -> { url, recipe, kind } */
export async function fold(recipe, { folder, project, sequence }, { lib, dir, door }, { wait = 600000, every = 150, P = null } = {}) {
  const { kind, clips, under } = readRecipe(recipe); P ||= await import(pathToFileURL(path.resolve(lib)).href);
  const name = path.basename(dir), h = P.open(name, { dir, writer: 'hyphae' }), read = () => P.open(name, { dir, writer: 'hyphae-reader', frame: false }), all = (k) => P.fold(read(), { kind: k }).entries;
  // each file's size and time go with it, so a file that changed under the same name is folded again
  const stamp = async (file) => { const st = await fs.stat(path.join(folder, file)).catch(() => null); return st ? `${st.size}-${Math.round(st.mtimeMs)}` : ''; };
  const body = async (c, track, s, e, i) => ({ project, sequence, track, s, e, in: c.from ?? 0, out: c.to ?? null, clip: `${track}-${i}`, source: c.file, path: path.join(folder, c.file), stamp: await stamp(c.file) });
  const want = []; let at = 0;
  for (const [i, c] of clips.entries()) { const long = DOCUMENT[kind] ? 1 : c.to - c.from; want.push(await body(c, DOCUMENT[kind] || (kind === 'sound' ? 'A1' : 'V1'), at, at + long, i)); at += long; }
  for (const [i, c] of under.entries()) want.push(await body(c, 'A1', c.at, c.at + c.to - c.from, i));
  if (!P.ground(h).kinds.some((x) => x.name === 'placement')) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: 'kind:placement', body: { name: 'placement', cell: 'INS·Figure' }, basis: {} });
  const stands = all('placement').filter((e) => e.body?.project === project && e.body?.sequence === sequence), key = (b) => JSON.stringify([b.track, b.s, b.e, b.in, b.out, b.clip, b.path, b.stamp]);
  let ids = stands.map((e) => e.id); const ours = (e) => e.body?.project === project && e.body?.sequence === sequence && ids.some((id) => e.of?.includes(id));
  const failed = ids.length && !all('vfile').some(ours) && all('vfile-refused').some(ours);   // it failed before (a drive not there, say): ask again
  if (failed || stands.map((e) => key(e.body)).sort().join() !== want.map(key).sort().join()) {
    if (ids.length) P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: `retract:${ids[0].slice(0, 16)}`, body: { why: 'the edit changed' }, of: ids, basis: {} });
    ids = want.map((b) => P.weave(h, { cell: 'INS·Figure', kind: 'placement', addr: `placement:${project}:${sequence}:${b.clip}`, body: b, of: [], basis: {} }).id);
  }
  const ext = kind === 'picture' ? 'mp4' : kind === 'sound' ? 'wav' : kind === 'pages' ? 'pdf' : kind === 'words' ? 'docx' : clips.some((c) => c.file.toLowerCase().endsWith('.xlsx')) ? 'xlsx' : 'csv';
  for (const until = Date.now() + wait; Date.now() < until; await new Promise((r) => setTimeout(r, every))) {
    const made = all('vfile').filter(ours).at(-1); if (made) return { url: `${door}/v/${made.body.recipe.slice(0, 16)}.${ext}`, recipe: made.body.recipe, kind };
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
