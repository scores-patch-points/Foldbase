// prepare-held.mjs: the copies of imported videos this device keeps, so that preparing them and playing them in another player (VLC) cost ONE copy and one upload, not one each.
// The page holds a video's bytes and never a path, so a copy has to be sent to this computer once; preparing needs it, and so does anything that wants to hand a real file to a player.
//   <home>/held/<sha256>.<ext>      the video as it was received (checked against the hash it arrived with); the file is the only record, there is no index to go stale
// A copy is a convenience, not the video: the owner's original is never touched, and a copy that is gone is simply sent again. So:
//   * a copy that nobody has asked for in HELD.days is removed (asking for it, heldPath(), counts as use)
//   * when a new video needs room, the oldest copies go first (before the new video is refused); a copy that is waiting to be prepared, or being prepared, is never removed
//   * the owner can remove them all at once (clearHeld), and a video that is left out, or removed, takes its copy with it
// Other server code that wants a real path for a video asks heldPath(sha256): it never goes to a page, which has no use for a path.
import fs from 'node:fs'; import path from 'node:path';
import { homeDir } from './prepare.mjs'; import { fileKey } from './prepare-settings.mjs';

export const HELD = Object.freeze({ days: 7 });      // typed gap: how long an unused copy stays. It is the same 7 days the VLC bridge's own cache uses; the owner's policy, not derived from anything
const NAME = /^([0-9a-f]{64})\.[a-z0-9]+$/;   // regex-ok: a file name made of a sha256 and an extension, not language
const DAY = 86400000;

export const heldDir = (env = process.env) => path.join(homeDir(env), 'held');
export function listHeld(env = process.env) {
  const dir = heldDir(env); let names; try { names = fs.readdirSync(dir); } catch { return []; }
  const out = []; for (const n of names) { const m = NAME.exec(n); if (!m) continue; const file = path.join(dir, n); try { const st = fs.statSync(file); if (st.isFile()) out.push({ sha256: m[1], file, bytes: st.size, mtimeMs: st.mtimeMs }); } catch { /* gone */ } }
  return out;
}
export const heldSummary = (env = process.env) => { const l = listHeld(env); return { count: l.length, bytes: l.reduce((a, x) => a + x.bytes, 0), days: HELD.days }; };
/** the real path of the kept copy of a video, or null. Asking for it counts as use: the copy stays another HELD.days. */
export function heldPath(sha256, { env = process.env, touch = true } = {}) {
  const h = listHeld(env).find((x) => x.sha256 === String(sha256).toLowerCase()); if (!h) return null;
  if (touch) { try { const t = new Date(); fs.utimesSync(h.file, t, t); } catch { /* read-only: it is still the copy */ } } return h.file;
}
export function dropHeld(sha256, { env = process.env } = {}) { let freed = 0; for (const h of listHeld(env)) if (h.sha256 === String(sha256).toLowerCase()) { freed += h.bytes; fs.rmSync(h.file, { force: true }); } return freed; }
/** remove copies unused for HELD.days; then, if needBytes > 0, the oldest of the rest until that many bytes have been freed. keep(sha256) protects a copy that is still wanted. Returns the bytes freed. */
export function pruneHeld(env = process.env, { now = Date.now(), needBytes = 0, keep = () => false } = {}) {
  let freed = 0; const all = listHeld(env).sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const h of all) { if (keep(h.sha256) || now - h.mtimeMs < HELD.days * DAY) continue; fs.rmSync(h.file, { force: true }); freed += h.bytes; h.gone = true; }
  for (const h of all) { if (freed >= needBytes) break; if (h.gone || keep(h.sha256)) continue; fs.rmSync(h.file, { force: true }); freed += h.bytes; }
  return freed;
}
export function clearHeld(env = process.env, { keep = () => false } = {}) { let freed = 0; for (const h of listHeld(env)) { if (keep(h.sha256)) continue; fs.rmSync(h.file, { force: true }); freed += h.bytes; } return freed; }

// ---------- what was received, by the name, size and time the page knew it by (so a file is not sent twice, and a player can ask for the copy of a file it is shown) ----------
const indexFile = (env) => path.join(homeDir(env), 'prepared', '.uploads.json');
export const uploadKey = fileKey;
export const loadIndex = (env = process.env) => { try { return JSON.parse(fs.readFileSync(indexFile(env), 'utf8')); } catch { return {}; } };
export function saveIndex(env, key, sha256) { const i = loadIndex(env); i[key] = sha256; const keys = Object.keys(i); for (const old of keys.slice(0, Math.max(0, keys.length - 5000))) delete i[old]; fs.mkdirSync(path.dirname(indexFile(env)), { recursive: true }); fs.writeFileSync(indexFile(env), JSON.stringify(i)); }
/** the kept copy of a file the page knows by name, size and modified time, or null */
export const heldFor = (env, { name, size, mtime }, opts = {}) => { const sha = loadIndex(env)[uploadKey(name, size, mtime)]; return sha ? heldPath(sha, { env, ...opts }) : null; };
