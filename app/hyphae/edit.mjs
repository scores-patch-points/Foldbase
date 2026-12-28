// edit.mjs: an edit on a drive is a small recipe file; the finished file is folded from it by whoever watches the instance's shared pharos log (Proteus). Nothing here renders,
// and no other repo is imported or called: the edit is woven on the log as `placement` entries, and what comes of it (`vfile`, or `vfile-refused`) is read back off the log.
//   recipe (name.fold.json): { "fold": 1, "clips": [ { "file": "a.mov", "from": 1.5, "to": 4 } ] }     files are beside the recipe, one after the other
//     video, and pictures held as stills: a video file (mp4)      sound alone: a WAV      text (md, txt; from/to are lines, from 0, left out: the whole): a Word document
//   Handed by whoever runs this, with no default (their own names, so nothing else that reads PHAROS is moved):  FOLD_LOG_LIB  the log library's file   FOLD_LOG  the shared log's folder   PROTEUS_DOOR  where folded files are served
//   On a Mac, tools/fold-service.mjs sets them at login and keeps Proteus watching.
// The log is plain on this computer: it holds the names and places of the files an edit uses, and for a document its paragraphs.
// Typed gaps: PDF, spreadsheets and word-processor files cannot be a clip; sound and video cannot be one edit unless the sound is the video's own.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

export const isRecipe = (name) => name.toLowerCase().endsWith('.fold.json');
const KINDS = { video: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'mxf', 'avi', 'mts'], still: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff', 'gif'], sound: ['wav', 'mp3', 'm4a', 'aac', 'flac', 'aif', 'aiff', 'ogg'], text: ['md', 'txt'] };
const no = (m) => { throw new Error(m); };
const kindOf = (file) => { const e = file.slice(file.lastIndexOf('.') + 1).toLowerCase(); return Object.keys(KINDS).find((k) => KINDS[k].includes(e)) || no(`${file}: there is no fold for this kind of file`); };

/** -> { kind: 'picture' | 'sound' | 'text', clips } */
export function readRecipe(r) {
  if (!r || r.fold !== 1 || !Array.isArray(r.clips) || !r.clips.length) no('a recipe is { "fold": 1, "clips": [ … ] }');
  const kinds = new Set(), clips = r.clips.map((c) => {
    if (typeof c.file !== 'string' || !c.file || c.file.startsWith('/') || c.file.split('/').includes('..')) no(`a clip names a file beside the recipe: ${c.file}`);
    const k = kindOf(c.file); kinds.add(k === 'still' || k === 'video' ? 'picture' : k);
    if (k === 'text') { for (const x of [c.from, c.to]) if (x !== undefined && !(Number.isInteger(x) && x >= 0)) no(`${c.file}: "from" and "to" are line numbers`); if (c.to !== undefined && c.to <= (c.from || 0)) no(`${c.file}: the end comes after the start`); return { file: c.file, from: c.from, to: c.to }; }
    const from = k === 'still' ? c.from || 0 : c.from; if (!(Number.isFinite(from) && from >= 0 && Number.isFinite(c.to) && c.to > from)) no(`${c.file}: say ${k === 'still' ? 'how long, with "to"' : '"from" and "to"'} in seconds, the end after the start`);
    return { file: c.file, from, to: c.to };
  });
  if (kinds.size > 1) no('one edit is video (with stills), or sound alone, or text');
  return { kind: [...kinds][0], clips };
}
export const checkRecipe = (r) => readRecipe(r).clips;

/** where the log and the door are, or a refusal that says how to give them */
export function handed(env = process.env) {
  const missing = ['FOLD_LOG_LIB', 'FOLD_LOG', 'PROTEUS_DOOR'].filter((k) => !env[k]); if (missing.length) no(`folding needs a shared pharos log and Proteus watching it: start it with ${missing.join(', ')} set`);
  return { lib: env.FOLD_LOG_LIB, dir: path.resolve(env.FOLD_LOG), door: env.PROTEUS_DOOR.endsWith('/') ? env.PROTEUS_DOOR.slice(0, -1) : env.PROTEUS_DOOR };
}

const PARAGRAPHS = 5000;   // typed gap: the most paragraphs of one document
/** the recipe's lines as paragraphs: a heading or a list item is told by its mark */
async function paragraphs(clips, folder) {
  const out = [];
  for (const c of clips) {
    const lines = (await fs.readFile(path.join(folder, c.file), 'utf8')).split('\n');
    for (const raw of lines.slice(c.from || 0, c.to ?? lines.length)) { const l = raw.trim(); if (!l) continue; const style = l.startsWith('# ') ? 'h1' : l.startsWith('## ') ? 'h2' : l.startsWith('- ') ? 'li' : 'p'; out.push({ style, text: style === 'p' ? l : l.slice(l.indexOf(' ') + 1) }); }
  }
  if (!out.length) no('there is no text in these lines'); if (out.length > PARAGRAPHS) no(`more than ${PARAGRAPHS} paragraphs`);
  return out;
}

/** weave the edit (only what is not there) and wait for what Proteus says of it -> { url, recipe, kind } */
export async function fold(recipe, { folder, project, sequence }, { lib, dir, door }, { wait = 600000, every = 150, P = null } = {}) {
  const { kind, clips } = readRecipe(recipe); P ||= await import(pathToFileURL(path.resolve(lib)).href);
  const name = path.basename(dir), h = P.open(name, { dir, writer: 'hyphae' }), read = () => P.open(name, { dir, writer: 'hyphae-reader', frame: false }), all = (k) => P.fold(read(), { kind: k }).entries;
  const declare = (k, cell) => { if (!P.ground(h).kinds.some((x) => x.name === k)) P.weave(h, { cell: 'DEF·Figure', kind: 'kind', addr: `kind:${k}`, body: { name: k, cell }, basis: {} }); };
  const weave = (k, addr, body) => P.weave(h, { cell: 'INS·Figure', kind: k, addr, body, of: [], basis: {} }).id;
  let ids, ours;
  if (kind === 'text') {
    // a document is named by what it says: a changed recipe is another document, so nothing has to be struck out of the old one
    const said = await paragraphs(clips, folder), doc = `${project}/${sequence}@${crypto.createHash('sha256').update(JSON.stringify(said)).digest('hex').slice(0, 12)}`;
    declare('doc-block', 'INS·Figure'); ids = all('doc-block').filter((e) => e.body?.doc === doc).map((e) => e.id); ours = (e) => e.body?.project === doc && ids.some((id) => e.of?.includes(id));
    const failed = ids.length && !all('vfile').some(ours) && all('vfile-refused').some(ours);
    if (!ids.length || failed) ids = said.map((p, i) => weave('doc-block', `doc:${doc}:${i}`, { doc, id: `${doc}:${i}${failed ? ':again' : ''}`, after: i ? `${doc}:${i - 1}${failed ? ':again' : ''}` : null, style: p.style, text: p.text, lc: i }));
  } else {
    const track = kind === 'sound' ? 'A1' : 'V1'; let at = 0; const want = clips.map((c, i) => { const s = at; at += c.to - c.from; return { project, sequence, track, s, e: at, in: c.from, out: c.to, clip: String(i), source: c.file, path: path.join(folder, c.file) }; });
    declare('placement', 'INS·Figure');
    const stands = all('placement').filter((e) => e.body?.project === project && e.body?.sequence === sequence), key = (b) => JSON.stringify([b.track, b.s, b.e, b.in, b.out, b.clip, b.path]);
    ids = stands.map((e) => e.id); ours = (e) => e.body?.project === project && e.body?.sequence === sequence && ids.some((id) => e.of?.includes(id));
    const failed = ids.length && !all('vfile').some(ours) && all('vfile-refused').some(ours);   // it failed before (a drive not there, say): ask again
    if (failed || stands.map((e) => key(e.body)).sort().join() !== want.map(key).sort().join()) {
      if (ids.length) P.weave(h, { cell: 'NUL·Figure', kind: 'retract', addr: `retract:${ids[0].slice(0, 16)}`, body: { why: 'the edit changed' }, of: ids, basis: {} });
      ids = want.map((body) => weave('placement', `placement:${project}:${sequence}:${body.clip}`, body));
    }
  }
  const ext = kind === 'picture' ? 'mp4' : kind === 'sound' ? 'wav' : 'docx';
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
