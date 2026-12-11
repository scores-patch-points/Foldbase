// prepare-queue.mjs: what makes preparing happen when a video arrives. A Node body that can see the video FILES (a page cannot: its file picker hands it handles, never paths) watches the folders
// the owner names and prepares every new video there, one at a time, in the background. It is "if it can": with no folders, no tools, or not turned on, it starts nothing and says why.
//   * a file is prepared only once it has stopped growing (a copy in progress is not touched), and only if this device does not already hold it ready for this process version
//   * one at a time, at the lowest priority (the vendored process nices its children), pausable: create <home>/prepare.pause and everything stops within half a second, remove it and it goes on
//   * a failure of one video never stops the others; it is recorded and the file is tried again only if it changes
//   * nothing leaves the device and nothing is written to the log: prepared data and transcripts are kept under <home>/ (see prepare.mjs)
//   * the original is only ever read. Playback of it never waits for this.
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto';
import { offBecause, homeDir, toolPaths, status, prepareFile, remove, PREPARE_VERSION } from './prepare.mjs'; import { readSettings, isSkipped } from './prepare-settings.mjs';
import { toolsMissing } from './vendor/slate/prepare.mjs';

const VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi)$/i;   // regex-ok: file extension
export const videoDirs = (env = process.env) => (env.FOLDBASE_VIDEO_DIRS || '').split(path.delimiter).map((d) => d.trim()).filter(Boolean).map((d) => path.resolve(d));
export const pauseFile = (env = process.env) => path.join(homeDir(env), 'prepare.pause');
/** can this machine prepare FILES it is handed (no folders needed), and if not why not */
export function canPrepareFiles(env = process.env) {
  const off = offBecause(env); if (off) return { ok: false, off: true, why: off };
  const miss = toolsMissing(toolPaths(env)); if (miss.length) return { ok: false, why: `missing ${miss.join(', ')}: build Slate's helpers (slate doctor --build) and set FOLDBASE_PREPARE_TOOLS to its bin folder, or save that folder in the settings` };
  return { ok: true };
}
/** can this machine prepare, and if not why not: a typed gap, never a silent no */
export function canPrepare(env = process.env) {
  const off = offBecause(env); if (off) return { ok: false, off: true, why: off };
  const dirs = videoDirs(env); if (!dirs.length) return { ok: false, why: 'no folders: set FOLDBASE_VIDEO_DIRS to the folders your videos are in (separated by ' + path.delimiter + ')' };
  const miss = toolsMissing(toolPaths(env)); if (miss.length) return { ok: false, why: `missing ${miss.join(', ')}: build Slate's helpers (slate doctor --build) and set FOLDBASE_PREPARE_TOOLS to its bin folder` };
  return { ok: true, dirs };
}
/** every video file under a folder (depth at most 8), skipping anything whose name starts with a dot */
export function scanDir(dir, depth = 8) {
  const out = []; let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) { if (e.name.startsWith('.')) continue; const f = path.join(dir, e.name); if (e.isDirectory()) { if (depth > 0) out.push(...scanDir(f, depth - 1)); } else if (e.isFile() && VIDEO.test(e.name)) out.push(f); }
  return out;
}
export async function sha256File(file) { const h = createHash('sha256'); await new Promise((res, rej) => fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', res).on('error', rej)); return h.digest('hex'); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class PrepareQueue {
  /** opts: env, onEvent(e), settleMs (how long a file must stay the same size), rescanMs, prepare/hash (injectable for tests) */
  constructor({ env = process.env, onEvent = () => {}, settleMs = 3000, rescanMs = 300000, prepare = prepareFile, hash = sha256File } = {}) {
    Object.assign(this, { env, onEvent, settleMs, rescanMs, prepareFn: prepare, hash }); this.queue = []; this.known = new Map(); this.shaOf = new Map(); this.shaQueued = new Set(); this.verdicts = new Map(); this.running = null; this.stopped = false; this.watchers = []; this.timers = []; this.results = [];
  }
  key(f, st) { return `${f}|${st.size}|${Math.round(st.mtimeMs)}`; }
  start() {
    const c = canPrepare(this.env); if (!c.ok) return { started: false, reason: c.why };
    this.stopped = false; for (const d of c.dirs) this.watch(d); this.scanAll(); this.timers.push(setInterval(() => this.scanAll(), this.rescanMs)); return { started: true, dirs: c.dirs };
  }
  watch(dir) {      // recursive watching where the platform has it; the periodic scan covers the rest
    try { const w = fs.watch(dir, { recursive: true }, () => { clearTimeout(this.deb); this.deb = setTimeout(() => this.scanAll(), Math.max(200, Math.min(3000, this.settleMs))); }); w.on('error', () => {}); this.watchers.push(w); } catch { /* no recursive watch here: the periodic scan finds new files */ }
  }
  scanAll() { if (offBecause(this.env)) return; for (const d of videoDirs(this.env)) for (const f of scanDir(d)) this.enqueue(f); }
  /** opts.sha256: the hash is already known (an upload hashed it as it arrived). opts.temp: a copy made for preparing; it is deleted when the video has been dealt with, whatever the outcome. A hash already waiting or running is not queued twice. */
  enqueue(file, { sha256, temp = false } = {}) {
    if (sha256 && this.leftOut(sha256)) { if (temp) fs.rmSync(file, { force: true }); return false; }
    if (sha256 && (this.shaQueued.has(sha256) || this.verdicts.has(sha256))) { if (temp) fs.rmSync(file, { force: true }); return false; }      // waiting or running already, or this exact video failed: not tried again until it is forgotten or this server restarts
    let st; try { st = fs.statSync(file); } catch { return false; } const k = this.key(file, st); if (this.known.has(k)) { if (temp) fs.rmSync(file, { force: true }); return false; }
    for (const old of [...this.known.keys()]) if (old.startsWith(file + '|')) this.known.delete(old);      // the file changed: it is a new thing
    this.known.set(k, 'queued'); if (sha256) this.shaQueued.add(sha256); this.queue.push({ file, k, sha256, temp }); this.run(); return true;
  }
  has(sha256) { return this.shaQueued.has(sha256); }
  /** what became of this video when it was last tried here, if it failed: { state: 'failed', error } */
  verdictOf(sha256) { return this.verdicts.get(sha256) || null; }
  /** let a video be tried again (what "remove" does for a video: nothing is remembered about it) */
  forget(sha256) { this.verdicts.delete(sha256); for (const [k, v] of [...this.known]) if (v === 'failed' && this.shaOf.get(k) === sha256) this.known.delete(k); }
  async settle(file) {      // wait until the size stops changing; false if the file went away
    let last = -1; for (let i = 0; i < 600 && !this.stopped; i++) { let st; try { st = fs.statSync(file); } catch { return false; } if (st.size === last && st.size > 0) return true; last = st.size; await sleep(this.settleMs); } return false;
  }
  async run() {
    if (this.running) return; this.running = (async () => {
      while (this.queue.length && !this.stopped) {
        if (offBecause(this.env)) { this.dropWaiting(); break; }      // turned off while videos were waiting: they are not prepared (a copy kept for one stays kept, and is picked up again when it is turned on)
        const { file, k, sha256: given, temp } = this.queue.shift(); const rec = { file, process: PREPARE_VERSION }; let sha = null;
        try {
          if (!(await this.settle(file))) { this.known.delete(k); continue; }
          const st = fs.statSync(file); const nk = this.key(file, st); if (nk !== k) { this.known.delete(k); this.known.set(nk, 'queued'); }
          sha = given || this.shaOf.get(nk); if (!sha) { sha = await this.hash(file); this.shaOf.set(nk, sha); } rec.sha256 = sha;
          const s = status(sha, { env: this.env }); if (s.state === 'ready') { rec.state = 'skipped'; rec.why = 'already prepared'; this.known.set(nk, 'done'); this.finish(rec); continue; }
          if (this.leftOut(sha)) { rec.state = 'skipped'; rec.why = 'left out for this video'; this.known.set(nk, 'done'); this.finish(rec); continue; }
          const ac = new AbortController(); this.current = { sha, ac };
          this.onEvent({ type: 'start', file, sha256: sha }); const m = await this.prepareFn({ file, sha256: sha, env: this.env, pauseFile: pauseFile(this.env), signal: ac.signal, onProgress: (e) => { this.watchSettings(sha, ac); this.onEvent({ ...e, file }); } });
          rec.state = m?.state === 'off' ? 'off' : 'prepared'; this.known.set(nk, 'done');
        } catch (e) {
          if (e?.code === 'aborted') { rec.state = 'cancelled'; for (const old of [...this.known.keys()]) if (old.startsWith(file + '|')) this.known.delete(old); if (sha && this.leftOut(sha)) remove(sha, { env: this.env }); }      // stopped because it was turned off or this video was left out: not a failure, nothing is held against it
          else { /* where the copy was kept is this computer's business, not the page's: its path is left out of the reason */ rec.state = 'failed'; rec.error = (e?.code ? `${e.code}: ${e.message}` : String(e?.message || e)).split(file).join('this video'); rec.code = e?.code; this.known.set(k, 'failed'); }
        }
        finally { this.current = null; if (temp) fs.rmSync(file, { force: true }); if (given) this.shaQueued.delete(given); }
        if (rec.sha256) { if (rec.state === 'failed' && rec.code !== 'tools-missing') this.verdicts.set(rec.sha256, { state: 'failed', error: rec.error }); else this.verdicts.delete(rec.sha256); }      // a missing tool says nothing about the video: it is tried again once the tool is here
        this.finish(rec);
      }
    })().finally(() => { this.running = null; if (this.queue.length && !this.stopped) this.run(); });
  }
  /** is this video left out by the owner (the settings file is read each time: another process may have changed it) */
  leftOut(sha256) { return isSkipped(readSettings(homeDir(this.env)), { sha256 }); }
  /** between segments: if it was turned off, or this video was left out, stop the one that is running */
  watchSettings(sha256, ac) { if (!ac.signal.aborted && (offBecause(this.env) || this.leftOut(sha256))) ac.abort(); }
  dropWaiting() { for (const w of this.queue) { if (w.temp) fs.rmSync(w.file, { force: true }); if (w.sha256) this.shaQueued.delete(w.sha256); this.known.delete(w.k); } this.queue = []; }
  /** stop everything: what waits is dropped and the one that runs is stopped (what it made so far is kept) */
  stopAll() { this.dropWaiting(); this.current?.ac.abort(); }
  /** stop one video: it is taken out of the line, or stopped if it is the one running */
  cancel(sha256) {
    const keep = []; for (const w of this.queue) { if (w.sha256 === sha256) { if (w.temp) fs.rmSync(w.file, { force: true }); this.shaQueued.delete(sha256); this.known.delete(w.k); } else keep.push(w); } this.queue = keep;
    if (this.current?.sha === sha256) this.current.ac.abort();
  }
  finish(rec) { this.results.push(rec); this.onEvent({ type: 'result', ...rec }); }
  async idle() { while (this.running || this.queue.length) { await (this.running || sleep(20)); } }
  stop() { this.stopped = true; for (const w of this.watchers) { try { w.close(); } catch { /* closed */ } } for (const t of this.timers) clearInterval(t); clearTimeout(this.deb); this.watchers = []; this.timers = []; }
  summary() { const c = {}; for (const r of this.results) c[r.state] = (c[r.state] || 0) + 1; return { queued: this.queue.length, running: !!this.running, ...c }; }
}
