// prepare.mjs: this app's seam to `prepare/1`, the way a video is prepared on the device that holds it, so it can be streamed on a narrow pipe and talked about without moving it.
// The process is Slate's: vendor/slate/prepare.mjs and vendor/slate/fbs.mjs are byte-identical copies pinned in vendor/VENDOR.sha256 (change it in Slate, bump its PREPARE_VERSION, re-vendor; never edit them here).
// What lives here is only what is this app's: where the prepared data is kept, whether it runs at all, and where its tools are.
//   * ON unless the owner turned it off: the setting `ingest` in <home>/prepare-settings.json (prepare-settings.mjs), or FOLDBASE_PREPARE=0 for whoever runs the server. "On" only means it may run: it does nothing without its tools
//     (a typed gap that says how to get them), and nothing here starts by itself: a caller asks (the page after an import, or the folder watcher).
//   * Kept on THIS device only: <home>/prepared/<sha256 of the video>/<process version>/. Never a row in the log (every log row goes to every device of the space), never synced; another device asks the one that holds the video.
//     A newer process version writes a new folder beside the old one; nothing is overwritten.
//   * It never holds up playback: the vendored process works segment by segment at the lowest priority, rewrites manifest.json after each segment, and stops when the pause file appears.
//   * Tools are a typed gap, not a silent downgrade: ffmpeg, ffprobe and Slate's two helpers (slate-faces, slate-roienc; build them in a Slate checkout with `slate doctor --build`, then set FOLDBASE_PREPARE_TOOLS to its bin folder).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { fileURLToPath, pathToFileURL } from 'node:url';
import { prepare, readManifest, toolsMissing, PREPARE_VERSION, PrepareError } from './vendor/slate/prepare.mjs';
import { parseLog, serializeLog } from './captions.mjs'; import { readSettings } from './prepare-settings.mjs';
export { PREPARE_VERSION, PrepareError };

export const homeDir = (env = process.env) => env.FOLDBASE_HOME || path.join(os.homedir(), '.foldbase');
/** why preparing is off, in words for a screen: null when it may run. FOLDBASE_PREPARE=0 is the operator's off; the setting is the owner's; a settings file that cannot be read is off, never "on". */
export function offBecause(env = process.env) {
  if (env.FOLDBASE_PREPARE === '0') return 'turned off by FOLDBASE_PREPARE=0 on the computer that runs this';
  const s = readSettings(homeDir(env)); if (s.damaged) return `preparing is off because its settings file ${s.damaged}`; return s.ingest ? null : 'turned off in Settings';
}
export const enabled = (env = process.env) => offBecause(env) === null;
const HASH = /^[0-9a-f]{64}$/i;   // regex-ok: a sha256 is not language
const safe = (v) => v.replace('/', '-');
export function preparedDir(sha256, { version = PREPARE_VERSION, env = process.env } = {}) {
  if (!HASH.test(sha256)) throw new Error('the video is named by its sha256 (64 hex characters)');
  return path.join(homeDir(env), 'prepared', sha256.toLowerCase(), safe(version));
}
function which(cmd, env) { for (const d of (env.PATH || '').split(path.delimiter)) { const f = path.join(d, cmd); try { if (fs.statSync(f).isFile()) return f; } catch { /* next */ } } return null; }
/** where the tools are: FOLDBASE_FFMPEG / FOLDBASE_FFPROBE / FOLDBASE_FACES / FOLDBASE_ROIENC, else FOLDBASE_PREPARE_TOOLS or the folder saved in the settings (a Slate bin folder), else the PATH for ffmpeg and ffprobe */
export function toolPaths(env = process.env) {
  const d = env.FOLDBASE_PREPARE_TOOLS || readSettings(homeDir(env)).tools, inDir = (n) => (d && fs.existsSync(path.join(d, n)) ? path.join(d, n) : null);
  return { ffmpeg: env.FOLDBASE_FFMPEG || which('ffmpeg', env), ffprobe: env.FOLDBASE_FFPROBE || which('ffprobe', env), faces: env.FOLDBASE_FACES || inDir('slate-faces'), roienc: env.FOLDBASE_ROIENC || inDir('slate-roienc') };
}
// ---------- the transcript: the machine words (Slate's word-level transcription, vendored) and the people's edits ----------
// These are NOT under prepared/: prepared data is derived and can be removed and made again; a transcript, and above all a person's edits to it, must survive "Remove prepared data".
//   <home>/transcripts/<sha256>/words.json    the machine words as heard: { words:[{w,t0,t1}], whisper:{model,lang}, at }
//   <home>/transcripts/<sha256>/edits.jsonl   the append-only caption log (captions.mjs): every edit and revert, none erased
export const transcriptDir = (sha256, { env = process.env } = {}) => { if (!HASH.test(sha256)) throw new Error('the video is named by its sha256 (64 hex characters)'); return path.join(homeDir(env), 'transcripts', sha256.toLowerCase()); };
/** whisper.cpp and a model, from FOLDBASE_WHISPER_BIN / FOLDBASE_WHISPER_MODEL, else whisper-cli on the PATH and a ggml model in ~/.cache/whisper or <home>/models (small before base) */
export function whisperPaths(env = process.env) {
  const bin = env.FOLDBASE_WHISPER_BIN || which('whisper-cli', env) || which('whisper-cpp', env); let model = env.FOLDBASE_WHISPER_MODEL && fs.existsSync(env.FOLDBASE_WHISPER_MODEL) ? env.FOLDBASE_WHISPER_MODEL : null;
  const pref = (n) => (n.includes('small') ? 0 : n.includes('base') ? 1 : 2);
  if (!model) for (const d of [env.FOLDBASE_WHISPER_MODELS, path.join(os.homedir(), '.cache', 'whisper'), path.join(homeDir(env), 'models')].filter(Boolean)) {
    try { const m = fs.readdirSync(d).filter((f) => f.startsWith('ggml-') && f.endsWith('.bin')).sort((a, b) => pref(a) - pref(b)); if (m.length) { model = path.join(d, m[0]); break; } } catch { /* next folder */ } }
  return { bin: bin && model ? bin : null, model: bin && model ? model : null };
}
export const loadWords = (sha256, { env = process.env } = {}) => { try { return JSON.parse(fs.readFileSync(path.join(transcriptDir(sha256, { env }), 'words.json'), 'utf8')); } catch { return null; } };
/**
 * make the machine words of a video, off the event loop (a child at the lowest priority: Slate's transcription runs whisper.cpp synchronously, which would stall every other request of this process).
 * Returns { state: 'made', words, whisper } or { state: 'not-made', reason } (a typed gap: whisper.cpp or a model is not here); nothing is guessed. Written to <home>/transcripts/<sha256>/words.json.
 */
export async function transcribeFile({ file, sha256, lang = 'en', env = process.env } = {}) {
  const t = toolPaths(env), w = whisperPaths(env); if (!t.ffmpeg) return { state: 'not-made', reason: 'ffmpeg-missing' }; if (!w.bin) return { state: 'not-made', reason: 'whisper-missing' };
  const code = `import { buildWords } from ${JSON.stringify(pathToFileURL(fileURLToPath(new URL('./vendor/slate/words.mjs', import.meta.url))).href)}; const [src, ff, bin, model, lang] = process.argv.slice(1); process.stdout.write(JSON.stringify(buildWords(src, { ffmpeg: ff, whisper: { bin, model } }, { lang })));`;
  const nice = fs.existsSync('/usr/bin/nice') ? ['/usr/bin/nice', '-n', '19'] : []; const [cmd, ...pre] = [...nice, process.execPath];
  const out = await new Promise((resolve) => { const p = spawn(cmd, [...pre, '--input-type=module', '-e', code, file, t.ffmpeg, w.bin, w.model, lang], { stdio: ['ignore', 'pipe', 'pipe'] }); const b = []; let err = ''; p.stdout.on('data', (d) => b.push(d)); p.stderr.on('data', (d) => { err += d; }); p.on('close', (c) => resolve({ code: c, out: Buffer.concat(b).toString(), err })); });
  if (out.code) return { state: 'not-made', reason: 'transcription-failed', detail: out.err.slice(-300) };
  const r = JSON.parse(out.out), words = (r.words || []).map((x) => ({ w: String(x.w), t0: +x.t0, t1: +x.t1 })); const rec = { words, whisper: r.whisper || null, at: new Date().toISOString() };
  if (sha256) { const d = transcriptDir(sha256, { env }); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'words.json'), JSON.stringify(rec)); }
  return { state: 'made', words, whisper: rec.whisper };
}
export function loadEdits(sha256, { env = process.env } = {}) { try { return parseLog(fs.readFileSync(path.join(transcriptDir(sha256, { env }), 'edits.jsonl'), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } }
/** append the entries `log` has beyond what is stored (a caption log only ever grows) */
export function saveEdits(sha256, log, { env = process.env } = {}) {
  const have = loadEdits(sha256, { env }); if (log.length < have.length || have.some((e, i) => e.id !== log[i].id)) throw new Error('the stored caption log is not a prefix of this one: entries are never rewritten or dropped');
  const add = log.slice(have.length); if (!add.length) return 0; const d = transcriptDir(sha256, { env }); fs.mkdirSync(d, { recursive: true }); fs.appendFileSync(path.join(d, 'edits.jsonl'), serializeLog(add)); return add.length;
}

/** what this device holds for a video: none, partial (some segments ready, still going or stopped), or ready; and the versions of other processes that also left data */
export function status(sha256, { env = process.env } = {}) {
  const m = readManifest(preparedDir(sha256, { env })), root = path.join(homeDir(env), 'prepared', sha256.toLowerCase());
  let others = []; try { others = fs.readdirSync(root).filter((v) => v !== safe(PREPARE_VERSION)); } catch { /* none */ }
  if (!m) return { state: 'none', process: PREPARE_VERSION, readySegments: 0, otherVersions: others };
  return { state: m.complete ? 'ready' : m.ready_segments ? 'partial' : 'none', process: m.process, readySegments: m.ready_segments, otherVersions: others, manifest: m };
}
const dirSize = (d) => { let n = 0; try { for (const e of fs.readdirSync(d, { withFileTypes: true })) n += e.isDirectory() ? dirSize(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size; } catch { /* gone */ } return n; };
export const size = (sha256, { env = process.env } = {}) => dirSize(preparedDir(sha256, { env }));
/** the file of one rung of one segment, only once that segment is ready; null otherwise (never a guess) */
export function rungFile(sha256, segment, rung, { env = process.env } = {}) {
  const m = readManifest(preparedDir(sha256, { env })); const s = m?.segments?.[segment]; const r = s?.rungs?.find((x) => x.id === `q-${rung}`); if (!r || segment >= m.ready_segments) return null;
  const f = path.join(preparedDir(sha256, { env }), r.file); return fs.existsSync(f) ? f : null;
}
/** remove this version's prepared data for a video; returns the bytes freed (it can be made again) */
export function remove(sha256, { env = process.env } = {}) { const d = preparedDir(sha256, { env }), n = dirSize(d); fs.rmSync(d, { recursive: true, force: true }); return n; }
/**
 * prepare a video file on this device. { file, sha256, words, onProgress, pauseFile, signal, start, frames, rungs, env }
 * Returns { state: 'off' } when it is not turned on (and writes nothing); otherwise the manifest. A missing tool throws PrepareError code 'tools-missing' with how to fix it.
 */
export async function prepareFile({ file, sha256, words = null, transcribe = true, onProgress, pauseFile, signal, start, frames, rungs, env = process.env } = {}) {
  if (!enabled(env)) return { state: 'off' };
  const tools = toolPaths(env), miss = toolsMissing(tools);
  if (miss.length) throw new PrepareError('tools-missing', `preparing needs ${miss.join(', ')}. Build Slate's helpers in a Slate checkout (slate doctor --build) and set FOLDBASE_PREPARE_TOOLS to its bin folder, or set FOLDBASE_FFMPEG, FOLDBASE_FFPROBE, FOLDBASE_FACES and FOLDBASE_ROIENC.`);
  if (!words && transcribe) { const have = loadWords(sha256, { env }); words = have ? have.words : (await transcribeFile({ file, sha256, env })).words || null; }      // no transcript is a named gap in the result, never an empty one
  return prepare(file, { outDir: preparedDir(sha256, { env }), tools, sha256, words, onProgress, pauseFile, signal, ...(start != null ? { start } : {}), ...(frames ? { frames } : {}), ...(rungs ? { rungs } : {}) });
}
