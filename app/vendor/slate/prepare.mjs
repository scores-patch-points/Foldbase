// prepare.mjs: `slate prepare`: prepare a video once so it can be streamed on a narrow pipe and talked about without moving it. Method note, results and typed gaps: docs/PREPARE.md.
//   1. local CV once (Apple Vision: faces with landmarks, an accurate person matte) -> an importance map per macroblock per frame (3 speech, 2 face, 1 body, 0 background)
//   2. a LADDER of importance-coded renditions (a normal x264 encoder told what matters), quarter size, octave steps; the original serves above the top rung
//   3. every rung MEASURED as the viewer sees it (8x8 luma windows per macroblock, per segment: people, face, background), so playback can choose by measured quality
//   4. a BINARY, difference-only file (lib/fbs.mjs) holding what a chat or a player needs: maps, face tracks, words and labels when supplied, cuts
// It works SEGMENT BY SEGMENT and writes manifest.json after each one, so playback of the original never waits for it and prepared segments become usable as they finish.
// It runs at the lowest priority (nice 19) and can be paused: create the pause file and every child is stopped within half a second; remove it and they continue.
// This file depends on node built-ins only; tool locations are passed in (`tools`), so it can be vendored (Foldbase vendors it byte-identical, see docs/PREPARE.md).
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { spawn, spawnSync } from "node:child_process"; import { createHash } from "node:crypto";
import { encodeFbs, dmdFilter, FBS_FORMAT } from "./fbs.mjs";

/** the version of THIS PROCESS. Change it whenever a declared choice or the algorithm changes: results under different versions are different rows, never the same number under the same name. */
export const PREPARE_VERSION = "prepare/1";
export const DECLARED = Object.freeze({      // typed gaps: declared, not measured on every video (see docs/PREPARE.md for where each came from)
  segmentSeconds: 4, rungs: 4, topKbpsAt1080p: 1000, preset: "veryfast", offsetsQp: { body: 12, background: 24 }, facesEvery: 2, matteEvery: 6, holdFrames: 10, mapGapFrames: 12, measureEvery: 6,
  facePad: 0.2, speechPadPx: 8, bodyBlockCoverage: 0.5, shotCutMeanAbsDiff: 25, trackMinDetections: 3, trackMinIou: 0.25, trackMaxGapDetections: 3, cvSize: [640, 360], encodeScale: "half (quarter of the pixels)", threads: 1,
});
export class PrepareError extends Error { constructor(code, m) { super(m); this.name = "PrepareError"; this.code = code; } }

// ---------- tools and child processes ----------
const TIME = fs.existsSync("/usr/bin/time") ? "/usr/bin/time" : null, NICE = fs.existsSync("/usr/bin/nice") ? "/usr/bin/nice" : null;
/** which tools a prepare needs, and which are missing (a typed gap, never a silent downgrade) */
export function toolsMissing(tools) { const need = ["ffmpeg", "ffprobe", "faces", "roienc"]; return need.filter((k) => !tools?.[k] || !fs.existsSync(tools[k])); }
let LIVE = new Set(), PAUSED = false;
function wrap(cmd, args) { let c = cmd, a = args; if (TIME) { a = ["-p", c, ...a]; c = TIME; } if (NICE) { a = ["-n", "19", c, ...a]; c = NICE; } return [c, a]; }
const parseTime = (err) => { const m = /user\s+([\d.]+)\s*\n\s*sys\s+([\d.]+)/.exec(err.slice(-400)); return m ? +m[1] + +m[2] : 0; };
/** start a child at the lowest priority, in its own process group (so a pause stops the whole group) */
function start(cmd, args, opts = {}) {
  if (path.basename(cmd).startsWith("ffmpeg") && !args.includes("-nostdin")) args = ["-nostdin", ...args];
  const [c, a] = wrap(cmd, args); const p = spawn(c, a, { stdio: opts.stdio || ["pipe", "pipe", "pipe"], detached: true, env: { ...process.env, ...(opts.env || {}) } });
  p.cpu = 0; p.errText = ""; p.stderr?.on("data", (d) => { p.errText += d; if (p.errText.length > 4000) p.errText = p.errText.slice(-2000); });
  LIVE.add(p); p.done = new Promise((res) => p.on("close", (code) => { LIVE.delete(p); p.cpu = parseTime(p.errText); res(code); })); p.on("error", () => LIVE.delete(p));
  if (PAUSED) { try { process.kill(-p.pid, "SIGSTOP"); } catch {} } return p;
}
function signalAll(sig) { for (const p of LIVE) { try { process.kill(-p.pid, sig); } catch {} } }
async function run(cmd, args, opts = {}) {      // run to completion; returns { code, stdout (Buffer), cpu }
  const p = start(cmd, args, opts); const out = []; p.stdout?.on("data", (d) => out.push(d)); if (opts.stdinFile) fs.createReadStream(opts.stdinFile).pipe(p.stdin); else p.stdin?.end();
  const code = await p.done; return { code, stdout: Buffer.concat(out), cpu: p.cpu, err: p.errText };
}

// ---------- the persistent CV servers ----------
class Server {
  constructor(bin, mode) { this.p = start(bin, [mode]); this.buf = Buffer.alloc(0); this.waiters = []; this.p.stdout.on("data", (d) => { this.buf = Buffer.concat([this.buf, d]); this.pump(); }); this.mode = mode; }
  pump() { for (;;) { const w = this.waiters[0]; if (!w) return; const r = w.parse(this.buf); if (!r) return; this.buf = this.buf.subarray(r.used); this.waiters.shift(); w.resolve(r.value); } }
  ask(id, payload) {
    const h = Buffer.alloc(4); h.writeUInt32LE(id); this.p.stdin.write(Buffer.concat([h, payload]));
    const parse = this.mode === "faces" ? (b) => { if (b.length < 8) return null; const n = b.readUInt32LE(4); if (b.length < 8 + n) return null; return { used: 8 + n, value: n ? JSON.parse(b.subarray(8, 8 + n).toString()) : [] }; }
      : (b) => (b.length < 4 + 640 * 360 ? null : { used: 4 + 640 * 360, value: Uint8Array.from(b.subarray(4, 4 + 640 * 360)) });
    return new Promise((resolve) => { this.waiters.push({ parse, resolve }); this.pump(); });
  }
  async close() { this.p.stdin.end(); await this.p.done; return this.p.cpu; }
}

// ---------- the importance map ----------
/** person coverage of each 16x16 macroblock of the encode picture, from a 640x360 matte, by block sums; true where at least `cov` of the block is person */
export function matteBlocks(matte, rows, cols, encW, encH, cov = DECLARED.bodyBlockCoverage) {
  const out = new Uint8Array(rows * cols), sx = encW / 640, sy = encH / 360;
  for (let r = 0; r < rows; r++) { const y0 = Math.min(360, Math.round(r * 16 / sy)), y1 = Math.min(360, Math.max(y0 + 1, Math.round((r + 1) * 16 / sy)));
    for (let c = 0; c < cols; c++) { const x0 = Math.min(640, Math.round(c * 16 / sx)), x1 = Math.min(640, Math.max(x0 + 1, Math.round((c + 1) * 16 / sx))); let s = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += matte[y * 640 + x]; out[r * cols + c] = s / ((y1 - y0) * (x1 - x0)) >= cov ? 1 : 0; } }
  return out;
}
const unionBox = (bs) => { const x0 = Math.min(...bs.map((b) => b[0])), y0 = Math.min(...bs.map((b) => b[1])), x1 = Math.max(...bs.map((b) => b[0] + b[2])), y1 = Math.max(...bs.map((b) => b[1] + b[3])); return [x0, y0, x1 - x0, y1 - y0]; };
/** one frame's map: body where the matte says person, face where a face box is (padded), speech where the eyes-to-lips box meets a face block; when no face was found the person is the most important thing there is */
export function frameTiers(faces, matteMask, rows, cols, encW, encH, d = DECLARED) {
  const t = new Uint8Array(rows * cols), s = encW / 640, sy = encH / 360, face = new Uint8Array(rows * cols), speech = new Uint8Array(rows * cols);
  if (matteMask) for (let i = 0; i < t.length; i++) t[i] = matteMask[i] ? 1 : 0;
  const blocks = (box, pad, frac, center, out) => { const [x, y, w, h] = box, px = frac ? pad * w : pad, py = frac ? pad * h : pad, x0 = x - px, y0 = y - py, x1 = x + w + px, y1 = y + h + py;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const bx = c * 16, by = r * 16; const hit = center ? (bx + 8 >= x0 && bx + 8 <= x1 && by + 8 >= y0 && by + 8 <= y1) : (bx + 16 > x0 && bx < x1 && by + 16 > y0 && by < y1); if (hit) out[r * cols + c] = 1; } };
  for (const f of faces || []) {
    const lm = f.landmarks || {}, parts = [f.bbox, ...["faceContour", "leftEye", "rightEye", "nose", "outerLips"].filter((k) => lm[k]).map((k) => lm[k])];
    const fb = unionBox(parts).map((v, i) => v * (i % 2 === 0 ? s : sy)); blocks(fb, d.facePad, true, true, face);
    const sp = ["leftEye", "rightEye", "outerLips"].filter((k) => lm[k]).map((k) => lm[k].map((v, i) => v * (i % 2 === 0 ? s : sy)));
    if (sp.length) { const tmp = new Uint8Array(rows * cols); blocks(unionBox(sp), d.speechPadPx * s, false, false, tmp); for (let i = 0; i < tmp.length; i++) if (tmp[i] && face[i]) speech[i] = 1; }
  }
  const any = face.some((v) => v);
  if (any) { for (let i = 0; i < t.length; i++) { if (face[i]) t[i] = 2; if (speech[i]) t[i] = 3; } } else for (let i = 0; i < t.length; i++) if (t[i] === 1) t[i] = 2;
  return t;
}
/** the faces a frame takes: its own detection if it was looked at, otherwise the NEAREST detection in time within `hold` frames (offline, so before or after) */
export function nearestDetection(frames, t, hold) { if (frames[t]?.length) return frames[t]; for (let k = 1; k <= hold; k++) { if (frames[t - k]?.length) return frames[t - k]; if (frames[t + k]?.length) return frames[t + k]; } return []; }
export function nearestIndex(sorted, t) { let best = -1, bd = Infinity; for (const i of sorted) { const d = Math.abs(i - t); if (d < bd) { bd = d; best = i; } } return best; }

// ---------- face tracks (continuity in time is the witness; nothing is linked across gaps) ----------
const iouBox = (a, b) => { const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]), x1 = Math.min(a[0] + a[2], b[0] + b[2]), y1 = Math.min(a[1] + a[3], b[1] + b[3]), i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0); return i / (a[2] * a[3] + b[2] * b[3] - i + 1e-9); };
/** link detections (frame, box in macroblock units) that overlap in time into tracks; a track needs at least `minDet` detections; boxes are kept only when they move by a whole macroblock */
export function trackFaces(dets, d = DECLARED) {
  const tracks = []; const last = new Map(); let order = 0;
  for (const det of dets.slice().sort((a, b) => a.frame - b.frame || a.box[0] - b.box[0])) {
    let best = d.trackMinIou, bi = -1;
    for (const [ti, lt] of last) { if (lt.frame >= det.frame || det.frame - lt.frame > d.trackMaxGapDetections * d.facesEvery) continue; if (tracks[ti].some((x) => x.frame === det.frame)) continue; const o = iouBox(det.box, lt.box); if (o > best) { best = o; bi = ti; } }
    if (bi < 0) { tracks.push([]); bi = tracks.length - 1; }
    tracks[bi].push(det); last.set(bi, det); order++;
  }
  return tracks.filter((t) => t.length >= d.trackMinDetections).map((t) => { const keep = []; let lb = null; for (const x of t) if (!lb || x.box.some((v, i) => Math.abs(Math.round(v) - Math.round(lb[i])) >= 1)) { keep.push([x.frame, ...x.box.map(Math.round)]); lb = x.box; }
    const l = t[t.length - 1]; if (keep[keep.length - 1][0] !== l.frame) keep.push([l.frame, ...l.box.map(Math.round)]); return { boxes: keep, n: t.length }; });
}

// ---------- measuring a rung as the viewer sees it ----------
/** mean SSIM of one 8x8 luma window at the centre of every 16x16 macroblock; returns per-macroblock values */
export function windowSsim(ref, dec, w, h, rows, cols) {
  const out = new Float64Array(rows * cols);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0; const y0 = Math.min(h - 8, r * 16 + 4), x0 = Math.min(w - 8, c * 16 + 4);
    for (let y = 0; y < 8; y++) { const o = (y0 + y) * w + x0; for (let x = 0; x < 8; x++) { const a = ref[o + x], b = dec[o + x]; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; } }
    const ma = sa / 64, mb = sb / 64, va = (saa - 64 * ma * ma) / 63, vb = (sbb - 64 * mb * mb) / 63, cab = (sab - 64 * ma * mb) / 63;
    out[r * cols + c] = ((2 * ma * mb + 6.5025) * (2 * cab + 58.5225)) / ((ma * ma + mb * mb + 6.5025) * (va + vb + 58.5225));
  }
  return out;
}
export function classMeans(ssim, tiers) { let a = 0, p = 0, np = 0, f = 0, nf = 0, b = 0, nb = 0; for (let i = 0; i < ssim.length; i++) { a += ssim[i]; if (tiers[i] >= 1) { p += ssim[i]; np++; } if (tiers[i] >= 2) { f += ssim[i]; nf++; } if (tiers[i] === 0) { b += ssim[i]; nb++; } }
  return { all: a / ssim.length, people: np ? p / np : a / ssim.length, face: nf ? f / nf : null, background: nb ? b / nb : null }; }

// ---------- the process ----------
const atomicWrite = (file, data) => { const t = `${file}.${process.pid}.tmp`; fs.writeFileSync(t, data); fs.renameSync(t, file); };
async function probe(tools, file) {
  const r = await run(tools.ffprobe, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate,duration,nb_frames", "-show_entries", "format=duration", "-of", "json", file]);
  if (r.code) throw new PrepareError("unreadable", `ffprobe could not read ${file}`); const j = JSON.parse(r.stdout.toString()), s = (j.streams || [])[0]; if (!s) throw new PrepareError("no-video", "no video stream");
  const [fn, fd] = s.r_frame_rate.split("/").map(Number), dur = parseFloat(s.duration || j.format?.duration || "0"); return { width: s.width, height: s.height, fpsNum: fn, fpsDen: fd || 1, fps: fn / (fd || 1), duration: dur, frames: parseInt(s.nb_frames) || Math.floor(dur * fn / (fd || 1)) };
}
async function sha256File(file) { const h = createHash("sha256"); await new Promise((res, rej) => fs.createReadStream(file).on("data", (d) => h.update(d)).on("end", res).on("error", rej)); return h.digest("hex"); }

/**
 * prepare(file, opts) -> manifest
 *   opts.outDir (required) · opts.tools {ffmpeg, ffprobe, faces, roienc} (required; a missing one is a typed gap, PrepareError code "tools-missing")
 *   opts.start (seconds) and opts.frames limit the part prepared · opts.sha256 (skips hashing) · opts.words [{w,t0,t1}] and opts.labels [{t,labels:[{label,conf}],text}] and opts.cuts [frame...] are stored when supplied, never invented
 *   opts.rungs, opts.preset, opts.topKbps, opts.segmentSeconds override the declared values (and are recorded as such) · opts.pauseFile · opts.signal · opts.onProgress(event)
 */
export async function prepare(file, opts = {}) {
  const tools = opts.tools; const miss = toolsMissing(tools); if (miss.length) throw new PrepareError("tools-missing", `prepare is unavailable: missing ${miss.join(", ")} (typed gap; on macOS run: slate doctor --build)`);
  if (!opts.outDir) throw new PrepareError("usage", "outDir is required"); const out = path.resolve(opts.outDir); fs.mkdirSync(out, { recursive: true });
  const D = { ...DECLARED, ...(opts.rungs ? { rungs: opts.rungs } : {}), ...(opts.preset ? { preset: opts.preset } : {}), ...(opts.topKbps ? { topKbpsAt1080p: opts.topKbps } : {}), ...(opts.segmentSeconds ? { segmentSeconds: opts.segmentSeconds } : {}) };
  const info = await probe(tools, file), startSec = opts.start || 0, startFrame = Math.round(startSec * info.fps), N = Math.min(opts.frames || info.frames - startFrame, info.frames - startFrame); if (N < 1) throw new PrepareError("empty", "nothing to prepare");
  const sha = opts.sha256 || (await sha256File(file)), SEG = Math.max(1, Math.round(D.segmentSeconds * info.fps)), NSEG = Math.ceil(N / SEG);
  const encW = Math.max(2, (info.width >> 1) & ~1), encH = Math.max(2, (info.height >> 1) & ~1), rows = Math.ceil(encH / 16), cols = Math.ceil(encW / 16), top = D.topKbpsAt1080p * (info.width * info.height) / (1920 * 1080);
  const stat = { cpu: { decode: 0, cv: 0, tiers: 0, encode: 0, measure: 0 }, wall: { decode: 0, cv: 0, tiers: 0, encode: 0, measure: 0 } }; const clock = async (k, fn) => { const t = Date.now(); const r = await fn(); stat.wall[k] += (Date.now() - t) / 1000; return r; };
  const manifest = { format: "prepare-manifest/1", process: PREPARE_VERSION, fbsFormat: FBS_FORMAT, source: { file: path.basename(file), sha256: sha, width: info.width, height: info.height, fps: info.fps, fpsNum: info.fpsNum, fpsDen: info.fpsDen, startFrame, frames: N, durationS: N / info.fps },
    encode: { width: encW, height: encH, rows, cols, segmentFrames: SEG, rungKbps: Array.from({ length: D.rungs }, (_, r) => Math.round(top / 2 ** r)) }, declared: D, ready_segments: 0, segments: [], complete: false, tools: Object.fromEntries(Object.entries(tools).filter(([k]) => ["ffmpeg", "faces", "roienc"].includes(k)).map(([k, v]) => [k, path.basename(v)])) };
  const flush = () => atomicWrite(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 1)); flush();
  const faceSrv = new Server(tools.faces, "faces"), matteSrv = new Server(tools.faces, "matte"); const detections = [], candidates = [], cutsFound = [], mapErr = { p: 0, f: 0, n: 0 }; let prevGray = null, cvId = 0;
  // pause and abort
  const pauseTimer = opts.pauseFile ? setInterval(() => { const want = fs.existsSync(opts.pauseFile); if (want !== PAUSED) { PAUSED = want; signalAll(want ? "SIGSTOP" : "SIGCONT"); opts.onProgress?.({ type: want ? "paused" : "resumed" }); } }, 500) : null;
  const onAbort = () => { signalAll("SIGKILL"); }; opts.signal?.addEventListener("abort", onAbort);
  try {
    for (let s = 0; s < NSEG; s++) {
      if (opts.signal?.aborted) throw new PrepareError("aborted", "aborted");
      const f0 = s * SEG, n = Math.min(SEG, N - f0), segDir = path.join(out, `seg-${String(s).padStart(4, "0")}`); fs.mkdirSync(segDir, { recursive: true }); const yuv = path.join(segDir, "q.yuv.tmp"), fsz = encW * encH * 3 / 2;
      const t0 = (startFrame + f0) * info.fpsDen / info.fpsNum;
      await clock("decode", async () => { const r = await run(tools.ffmpeg, ["-hide_banner", "-loglevel", "error", "-threads", "2", "-ss", t0.toFixed(6), "-i", file, "-frames:v", String(n), "-an", "-vf", `scale=${encW}:${encH}:flags=area,format=yuv420p`, "-f", "rawvideo", "-y", yuv]); stat.cpu.decode += r.cpu; if (r.code) throw new PrepareError("decode", `decoding segment ${s} failed`); });
      const got = Math.floor(fs.statSync(yuv).size / fsz); const nf = Math.min(n, got); if (nf < 1) throw new PrepareError("decode", `segment ${s} decoded no frames`);
      // CV: faces every facesEvery frames, the person matte every matteEvery frames, shot cuts on every frame
      const faceFrames = new Array(nf).fill(null), matteAt = [];
      await clock("cv", async () => {
        const p = start(tools.ffmpeg, ["-hide_banner", "-loglevel", "error", "-threads", "1", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", `${encW}x${encH}`, "-i", yuv, "-frames:v", String(nf), "-vf", "scale=640:360:flags=area,format=rgb24", "-f", "rawvideo", "-"]);
        const fsz3 = 640 * 360 * 3; let buf = Buffer.alloc(0), i = 0; const frames = []; await new Promise((res) => { p.stdout.on("data", (d) => { buf = Buffer.concat([buf, d]); while (buf.length >= fsz3) { frames.push(buf.subarray(0, fsz3)); buf = buf.subarray(fsz3); } }); p.stdout.on("end", res); });
        stat.cpu.cv += (await p.done, p.cpu);
        for (i = 0; i < frames.length; i++) {
          const rgb = frames[i], gray = Buffer.alloc(640 * 360); for (let k = 0, j = 0; k < gray.length; k++, j += 3) gray[k] = (rgb[j] * 77 + rgb[j + 1] * 150 + rgb[j + 2] * 29) >> 8;
          if (prevGray && opts.cuts == null) { let sum = 0; for (let k = 0; k < gray.length; k += 7) sum += Math.abs(gray[k] - prevGray[k]); if (sum / (gray.length / 7) > D.shotCutMeanAbsDiff) cutsFound.push(f0 + i); } prevGray = gray;
          if (i % D.facesEvery === 0) faceFrames[i] = await faceSrv.ask(cvId++, gray); if (i % D.matteEvery === 0) matteAt[i] = await matteSrv.ask(cvId++, rgb);
        }
      });
      // the importance map of every frame of the segment
      const tiers = await clock("tiers", async () => {
        const mIdx = matteAt.map((m, i) => (m ? i : -1)).filter((i) => i >= 0), mBlocks = new Map(), all = new Uint8Array(nf * rows * cols);
        for (let i = 0; i < nf; i++) { const mi = nearestIndex(mIdx, i); if (!mBlocks.has(mi)) mBlocks.set(mi, matteBlocks(matteAt[mi], rows, cols, encW, encH)); all.set(frameTiers(nearestDetection(faceFrames, i, D.holdFrames), mBlocks.get(mi), rows, cols, encW, encH, D), i * rows * cols); }
        return all;
      });
      for (let i = 0; i < nf; i += D.facesEvery) for (const f of faceFrames[i] || []) { const b = f.bbox, sx = encW / 640 / 16, sy = encH / 360 / 16; detections.push({ frame: f0 + i, box: [b[0] * sx, b[1] * sy, b[2] * sx, b[3] * sy] }); }
      // candidate maps for the file (every mapGapFrames frames from the segment start) and the map error of that gap on this video
      const cIdx = []; for (let i = 0; i < nf; i += D.mapGapFrames) { cIdx.push(i); candidates.push({ frame: f0 + i, tiers: tiers.slice(i * rows * cols, (i + 1) * rows * cols) }); }
      for (let i = 0; i < nf; i++) { const c = nearestIndex(cIdx, i), a = tiers.subarray(i * rows * cols, (i + 1) * rows * cols), b = tiers.subarray(c * rows * cols, (c + 1) * rows * cols); let ip = 0, up = 0, ifc = 0, uf = 0; for (let k = 0; k < a.length; k++) { const pa = a[k] >= 1, pb = b[k] >= 1, fa = a[k] >= 2, fb = b[k] >= 2; if (pa && pb) ip++; if (pa || pb) up++; if (fa && fb) ifc++; if (fa || fb) uf++; } mapErr.p += up ? 1 - ip / up : 0; mapErr.f += uf ? 1 - ifc / uf : 0; mapErr.n++; }
      // the ladder for this segment
      const tfile = path.join(segDir, "tiers.tmp"); fs.writeFileSync(tfile, tiers); const rungRecs = [];
      await clock("encode", async () => { for (let r = 0; r < D.rungs; r++) {
        const target = Math.max(8, Math.round(top / 2 ** r)), outFile = path.join(segDir, `q-${r}.h264`);
        const e = await run(tools.roienc, [String(encW), String(encH), String(info.fpsNum), String(info.fpsDen), tfile, String(rows), String(cols), "-1", String(target), String(D.offsetsQp.body), String(D.offsetsQp.background), D.preset, "-", outFile], { stdinFile: yuv, env: { ROI_KEYINT: String(SEG), ROI_THREADS: String(D.threads) } });
        stat.cpu.encode += e.cpu; if (e.code) throw new PrepareError("encode", `the encoder failed on segment ${s} rung ${r} (code ${e.code})`); const [frames, bytes] = e.stdout.toString().trim().split(/\s+/).map(Number);
        rungRecs.push({ id: `q-${r}`, file: `seg-${String(s).padStart(4, "0")}/q-${r}.h264`, targetKbps: target, bytes, frames, kbps: Math.round(bytes * 8 / (frames / info.fps) / 1000) }); } });
      await clock("measure", async () => { const yb = fs.readFileSync(yuv);
        for (const rec of rungRecs) { const d = await run(tools.ffmpeg, ["-hide_banner", "-loglevel", "error", "-threads", "1", "-f", "h264", "-r", `${info.fpsNum}/${info.fpsDen}`, "-i", path.join(out, rec.file), "-vf", `select=not(mod(n\\,${D.measureEvery}))`, "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"]); stat.cpu.measure += d.cpu;
          const sum = { all: 0, people: 0, face: 0, nf: 0, background: 0, nb: 0, n: 0 }; const cnt = Math.floor(d.stdout.length / fsz);
          for (let k = 0; k < cnt; k++) { const fi = k * D.measureEvery; if (fi >= nf) break; const ref = yb.subarray(fi * fsz, fi * fsz + encW * encH), dec = d.stdout.subarray(k * fsz, k * fsz + encW * encH), m = classMeans(windowSsim(ref, dec, encW, encH, rows, cols), tiers.subarray(fi * rows * cols, (fi + 1) * rows * cols)); sum.n++; sum.all += m.all; sum.people += m.people; if (m.face != null) { sum.face += m.face; sum.nf++; } if (m.background != null) { sum.background += m.background; sum.nb++; } }
          rec.ssim = sum.n ? { all: sum.all / sum.n, people: sum.people / sum.n, face: sum.nf ? sum.face / sum.nf : null, background: sum.nb ? sum.background / sum.nb : null, frames: sum.n } : null; } });
      fs.rmSync(yuv, { force: true }); fs.rmSync(tfile, { force: true });
      manifest.segments.push({ i: s, frame0: f0, frames: nf, t0: f0 / info.fps, t1: (f0 + nf) / info.fps, rungs: rungRecs }); manifest.ready_segments = s + 1; flush(); opts.onProgress?.({ type: "segment", segment: s, of: NSEG, rungs: rungRecs.length });
    }
    stat.cpu.cv += await faceSrv.close() + await matteSrv.close();
    // the binary file
    const tol = { people: mapErr.p / Math.max(1, mapErr.n), face: mapErr.f / Math.max(1, mapErr.n) }, tracks = trackFaces(detections, D);
    const referents = tracks.map((t, i) => ({ id: i, status: "witnessed", tracklets: [{ boxes: t.boxes }] }));
    const fbs = encodeFbs({ process: PREPARE_VERSION, sha256: sha, fpsNum: info.fpsNum, fpsDen: info.fpsDen, frames: N, rows, cols, gap: D.mapGapFrames, tolerance: tol, candidates, referents, words: opts.words || null, labels: opts.labels || null, cuts: opts.cuts ?? cutsFound });
    atomicWrite(path.join(out, "prepared.fbs"), fbs);
    manifest.file = { name: "prepared.fbs", bytes: fbs.length, mapsStored: dmdFilter(candidates, tol).length, mapCandidates: candidates.length, tolerance: tol, faceTracks: tracks.length, wordsPresent: !!opts.words, labelsPresent: !!opts.labels, cuts: (opts.cuts ?? cutsFound).length };
    manifest.cpu = { byStage: Object.fromEntries(Object.entries(stat.cpu).map(([k, v]) => [k, +v.toFixed(2)])), wallByStage: Object.fromEntries(Object.entries(stat.wall).map(([k, v]) => [k, +v.toFixed(2)])), cpuPerVideoSecond: +(Object.values(stat.cpu).reduce((a, b) => a + b, 0) / (N / info.fps)).toFixed(3), measured: !!TIME };
    manifest.typedGaps = ["the map gap (every 12 frames) was learned on one 12 s clip and is not re-learned per video", "face tracks are continuity only: nothing is linked across gaps (the cues measured 0.61 to 0.65 against 0.50 chance)", "words, labels and cuts are stored only when supplied (cuts fall back to a declared mean-difference threshold)", "the small-box line (at most 1.0 CPU-second per video-second) was missed in the preregistered test: see docs/PREPARE.md", "on-screen text and speaker attribution are not part of this version"];
    manifest.complete = true; flush(); opts.onProgress?.({ type: "done" });
  } finally { if (pauseTimer) clearInterval(pauseTimer); opts.signal?.removeEventListener("abort", onAbort); for (const srv of [faceSrv, matteSrv]) { try { srv.p.stdin.end(); } catch {} } PAUSED = false; }
  return manifest;
}

/** read a manifest written by prepare; null when there is none (never a guess) */
export function readManifest(outDir) { try { return JSON.parse(fs.readFileSync(path.join(outDir, "manifest.json"), "utf8")); } catch { return null; } }
