// prepare.mjs: this app's seam to `prepare/1`, the way a video is prepared on the device that holds it, so it can be streamed on a narrow pipe and talked about without moving it.
// The process is Slate's: vendor/slate/prepare.mjs and vendor/slate/fbs.mjs are byte-identical copies pinned in vendor/VENDOR.sha256 (change it in Slate, bump its PREPARE_VERSION, re-vendor; never edit them here).
// What lives here is only what is this app's: where the prepared data is kept, whether it runs at all, and where its tools are.
//   * OFF by default. FOLDBASE_PREPARE=1 turns it on. Nothing here runs by itself: a caller asks (a "Prepare for slow connections" row, later).
//   * Kept on THIS device only: <home>/prepared/<sha256 of the video>/<process version>/. Never a row in the log (every log row goes to every device of the space), never synced; another device asks the one that holds the video.
//     A newer process version writes a new folder beside the old one; nothing is overwritten.
//   * It never holds up playback: the vendored process works segment by segment at the lowest priority, rewrites manifest.json after each segment, and stops when the pause file appears.
//   * Tools are a typed gap, not a silent downgrade: ffmpeg, ffprobe and Slate's two helpers (slate-faces, slate-roienc; build them in a Slate checkout with `slate doctor --build`, then set FOLDBASE_PREPARE_TOOLS to its bin folder).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { prepare, readManifest, toolsMissing, PREPARE_VERSION, PrepareError } from './vendor/slate/prepare.mjs';
export { PREPARE_VERSION, PrepareError };

export const enabled = (env = process.env) => env.FOLDBASE_PREPARE === '1';
export const homeDir = (env = process.env) => env.FOLDBASE_HOME || path.join(os.homedir(), '.foldbase');
const HASH = /^[0-9a-f]{64}$/i;   // regex-ok: a sha256 is not language
const safe = (v) => v.replace('/', '-');
export function preparedDir(sha256, { version = PREPARE_VERSION, env = process.env } = {}) {
  if (!HASH.test(sha256)) throw new Error('the video is named by its sha256 (64 hex characters)');
  return path.join(homeDir(env), 'prepared', sha256.toLowerCase(), safe(version));
}
function which(cmd, env) { for (const d of (env.PATH || '').split(path.delimiter)) { const f = path.join(d, cmd); try { if (fs.statSync(f).isFile()) return f; } catch { /* next */ } } return null; }
/** where the tools are: FOLDBASE_FFMPEG / FOLDBASE_FFPROBE / FOLDBASE_FACES / FOLDBASE_ROIENC, else FOLDBASE_PREPARE_TOOLS (a Slate bin folder), else the PATH for ffmpeg and ffprobe */
export function toolPaths(env = process.env) {
  const d = env.FOLDBASE_PREPARE_TOOLS, inDir = (n) => (d && fs.existsSync(path.join(d, n)) ? path.join(d, n) : null);
  return { ffmpeg: env.FOLDBASE_FFMPEG || which('ffmpeg', env), ffprobe: env.FOLDBASE_FFPROBE || which('ffprobe', env), faces: env.FOLDBASE_FACES || inDir('slate-faces'), roienc: env.FOLDBASE_ROIENC || inDir('slate-roienc') };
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
export async function prepareFile({ file, sha256, words = null, onProgress, pauseFile, signal, start, frames, rungs, env = process.env } = {}) {
  if (!enabled(env)) return { state: 'off' };
  const tools = toolPaths(env), miss = toolsMissing(tools);
  if (miss.length) throw new PrepareError('tools-missing', `preparing needs ${miss.join(', ')}. Build Slate's helpers in a Slate checkout (slate doctor --build) and set FOLDBASE_PREPARE_TOOLS to its bin folder, or set FOLDBASE_FFMPEG, FOLDBASE_FFPROBE, FOLDBASE_FACES and FOLDBASE_ROIENC.`);
  return prepare(file, { outDir: preparedDir(sha256, { env }), tools, sha256, words, onProgress, pauseFile, signal, ...(start != null ? { start } : {}), ...(frames ? { frames } : {}), ...(rungs ? { rungs } : {}) });
}
